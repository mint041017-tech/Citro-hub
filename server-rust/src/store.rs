//! Document store. Files stay `data/*.json` by default (same files the Node
//! server wrote); when `CITRO_DB_URL` (or `DATABASE_URL`) is set, documents are
//! stored in a MySQL/MariaDB `docs(name, body, updated_at)` table instead.
//! Uploads always live under `data/{avatars,postimgs,voices,cookimgs}` on disk.
//!
//! Design notes (see docs/DECISIONS.md, ADR-0002):
//! * Files stay JSON so the Rust process can be rolled back to Node at any time
//!   and read the exact same state — no migration window, no downtime.
//! * Every mutation is persisted with write-temp-then-rename, so a crash never
//!   leaves a half-written database (the Node server did the same).
//! * Documents are cached in memory behind one mutex. Citro's data volume is
//!   small (a few MB); this keeps handlers synchronous, simple and deadlock-free:
//!   never hold the guard across an `.await`.

use std::{
    collections::HashMap,
    env, fmt,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
};

use mysql::{prelude::Queryable, Pool};
use serde_json::Value;

use crate::error::{ApiError, ApiResult};

const DOCS_TABLE_SQL: &str = "CREATE TABLE IF NOT EXISTS docs (\
    name VARCHAR(64) NOT NULL PRIMARY KEY, \
    body LONGTEXT NOT NULL, \
    updated_at BIGINT NOT NULL\
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";

/// A named document collection, e.g. `"posts"` -> `data/posts.json`.
pub struct DataStore {
    root: PathBuf,
    docs: Mutex<HashMap<String, Value>>,
    /// Serialises disk writes. Without it two handlers that persisted the same
    /// document concurrently could rename each other's temp file away and one
    /// of them would fail with `ENOENT` (seen in production as a 500).
    writes: Mutex<()>,
    /// MySQL/MariaDB pool; `None` means the JSON file backend.
    db: Option<Pool>,
}

impl fmt::Debug for DataStore {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("DataStore")
            .field("root", &self.root)
            .field("mysql", &self.db.is_some())
            .finish()
    }
}

impl DataStore {
    /// Open the store: JSON files under `root`, or MySQL when `CITRO_DB_URL`
    /// / `DATABASE_URL` is configured (e.g. `mysql://user:pass@127.0.0.1:3306/citro`).
    pub fn open(root: impl Into<PathBuf>) -> ApiResult<Self> {
        let root = root.into();
        fs::create_dir_all(&root)?;
        for sub in ["avatars", "postimgs", "voices", "cookimgs"] {
            fs::create_dir_all(root.join(sub))?;
        }
        let db_url = env::var("CITRO_DB_URL")
            .ok()
            .filter(|value| !value.trim().is_empty())
            .or_else(|| {
                env::var("DATABASE_URL")
                    .ok()
                    .filter(|value| !value.trim().is_empty())
            });
        let db = match db_url {
            Some(url) => {
                let opts = mysql::Opts::from_url(url.trim())
                    .map_err(|err| db_failure("解析数据库连接串", err))?;
                let pool = Pool::new(opts).map_err(|err| db_failure("连接数据库", err))?;
                let mut conn = pool
                    .get_conn()
                    .map_err(|err| db_failure("获取数据库连接", err))?;
                conn.query_drop(DOCS_TABLE_SQL)
                    .map_err(|err| db_failure("初始化 docs 表", err))?;
                tracing::info!("document store backend: mysql (docs table)");
                Some(pool)
            }
            None => {
                tracing::info!("document store backend: json files");
                None
            }
        };
        Ok(Self {
            root,
            docs: Mutex::new(HashMap::new()),
            writes: Mutex::new(()),
            db,
        })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Upload directory for avatars / post images / voices / cook images.
    pub fn upload_dir(&self, kind: UploadKind) -> PathBuf {
        self.root.join(kind.dir_name())
    }

    fn path_of(&self, name: &str) -> PathBuf {
        self.root.join(format!("{name}.json"))
    }

    /// Read a whole document, loading it from disk/MySQL on first use.
    /// A missing or corrupt document yields `Value::Null` (callers apply their default).
    pub fn get(&self, name: &str) -> Value {
        if let Ok(guard) = self.docs.lock() {
            if let Some(doc) = guard.get(name) {
                return doc.clone();
            }
        }
        let value = self.load_document(name);
        if let Ok(mut guard) = self.docs.lock() {
            guard.insert(name.to_owned(), value.clone());
        }
        value
    }

    /// Replace a whole document and persist it atomically.
    pub fn put(&self, name: &str, value: Value) -> ApiResult<()> {
        self.persist(name, &value)?;
        if let Ok(mut guard) = self.docs.lock() {
            guard.insert(name.to_owned(), value);
        }
        Ok(())
    }

    /// Mutate a document in place, then persist it.
    ///
    /// The closure must be cheap and must not `.await`; it runs while the store
    /// lock is held. Returns the updated document.
    pub fn update<F>(&self, name: &str, mutate: F) -> ApiResult<Value>
    where
        F: FnOnce(&mut Value),
    {
        let mut guard = self
            .docs
            .lock()
            .map_err(|_| ApiError::internal("服务器内部错误"))?;
        let doc = guard
            .entry(name.to_owned())
            .or_insert_with(|| self.load_document(name));
        mutate(doc);
        let snapshot = doc.clone();
        drop(guard);
        self.persist(name, &snapshot)?;
        Ok(snapshot)
    }

    /// Persist without touching the cache (used by background pruners).
    pub fn persist(&self, name: &str, value: &Value) -> ApiResult<()> {
        let body = serde_json::to_vec_pretty(value)?;
        let _write = self
            .writes
            .lock()
            .map_err(|_| ApiError::internal("服务器内部错误"))?;
        if let Some(pool) = &self.db {
            let body_text = std::str::from_utf8(&body)
                .map_err(|_| ApiError::internal("服务器内部错误"))?;
            let mut conn = pool
                .get_conn()
                .map_err(|err| db_failure("获取数据库连接", err))?;
            conn.exec_drop(
                "REPLACE INTO docs (name, body, updated_at) VALUES (?, ?, ?)",
                (name, body_text, now_ms()),
            )
            .map_err(|err| db_failure("写入 docs 表", err))?;
            return Ok(());
        }
        let path = self.path_of(name);
        write_atomic(&path, &body)?;
        // Node writes the device registry with `mode: 0o600`; keep the token file
        // private on POSIX hosts (Windows has no equivalent bit).
        #[cfg(unix)]
        if name == "push-devices" {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&path, fs::Permissions::from_mode(0o600))?;
        }
        Ok(())
    }

    fn load_document(&self, name: &str) -> Value {
        match &self.db {
            Some(pool) => self.load_from_mysql(pool, name),
            None => self.load_from_disk(name),
        }
    }

    fn load_from_mysql(&self, pool: &Pool, name: &str) -> Value {
        let result = (|| -> Result<Option<String>, mysql::Error> {
            let mut conn = pool.get_conn()?;
            conn.exec_first::<String, _, _>("SELECT body FROM docs WHERE name = ?", (name,))
        })();
        match result {
            Ok(Some(raw)) => match serde_json::from_str::<Value>(&raw) {
                Ok(value) => value,
                Err(err) => {
                    tracing::error!(name, error = %err, "corrupt document in mysql, serving empty");
                    Value::Null
                }
            },
            Ok(None) => Value::Null,
            Err(err) => {
                tracing::error!(name, error = %err, "cannot read document from mysql");
                Value::Null
            }
        }
    }

    fn load_from_disk(&self, name: &str) -> Value {
        let path = self.path_of(name);
        match fs::read(&path) {
            Ok(bytes) => match serde_json::from_slice::<Value>(&bytes) {
                Ok(value) => value,
                Err(err) => {
                    tracing::error!(path = %path.display(), error = %err, "corrupt document, serving empty");
                    Value::Null
                }
            },
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Value::Null,
            Err(err) => {
                tracing::error!(path = %path.display(), error = %err, "cannot read document");
                Value::Null
            }
        }
    }
}

/// Log the database error and return a generic 500 (details never reach clients).
fn db_failure(action: &str, err: impl fmt::Display) -> ApiError {
    tracing::error!(error = %err, "database failure while {action}");
    ApiError::internal("服务器内部错误")
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

/// Upload buckets, mirroring the Node server's directories.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UploadKind {
    Avatar,
    PostImage,
    Voice,
    CookImage,
}

impl UploadKind {
    pub fn dir_name(self) -> &'static str {
        match self {
            Self::Avatar => "avatars",
            Self::PostImage => "postimgs",
            Self::Voice => "voices",
            Self::CookImage => "cookimgs",
        }
    }
}

/// Write `body` to `path` via a sibling temp file + rename.
///
/// The temp name carries the pid and a sequence number: two writers must never
/// share it, otherwise one `rename` would move the other writer's file and the
/// loser would fail with `ENOENT`.
fn write_atomic(path: &Path, body: &[u8]) -> ApiResult<()> {
    static SEQ: AtomicU64 = AtomicU64::new(0);
    let seq = SEQ.fetch_add(1, Ordering::Relaxed);
    let stem = path
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .unwrap_or_else(|| "doc".to_owned());
    let tmp = path.with_file_name(format!(".{stem}.{}.{seq}.tmp", std::process::id()));
    {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(body)?;
        file.write_all(b"\n")?;
        file.sync_all()?;
    }
    fs::rename(&tmp, path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use serde_json::json;

    #[test]
    fn round_trips_documents() {
        let dir = std::env::temp_dir().join(format!("citro-store-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let store = DataStore::open(&dir).expect("open store");

        store.put("posts", json!([{ "id": "a" }])).expect("put");
        assert_eq!(store.get("posts")[0]["id"], "a");

        store
            .update("posts", |doc| {
                if let Some(arr) = doc.as_array_mut() {
                    arr.push(json!({ "id": "b" }));
                }
            })
            .expect("update");

        let reopened = DataStore::open(&dir).expect("reopen");
        assert_eq!(reopened.get("posts").as_array().map(Vec::len), Some(2));
        let _ = fs::remove_dir_all(&dir);
    }

    /// Regression: concurrent writers used to share one temp file name, so a
    /// loser's `rename` failed with `ENOENT` and the request answered 500.
    #[test]
    fn concurrent_updates_all_persist() {
        use std::sync::Arc;

        let dir = std::env::temp_dir().join(format!("citro-store-race-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let store = Arc::new(DataStore::open(&dir).expect("open store"));
        store.put("users", json!({ "users": [] })).expect("put");

        let mut handles = Vec::new();
        for index in 0..16 {
            let store = Arc::clone(&store);
            handles.push(std::thread::spawn(move || {
                store.update("users", |doc| {
                    if let Some(rows) = doc.get_mut("users").and_then(Value::as_array_mut) {
                        rows.push(json!({ "index": index }));
                    }
                })
            }));
        }
        for handle in handles {
            handle.join().expect("join").expect("update");
        }

        let reopened = DataStore::open(&dir).expect("reopen");
        assert_eq!(
            reopened.get("users")["users"].as_array().map(Vec::len),
            Some(16)
        );
        let _ = fs::remove_dir_all(&dir);
    }
}
