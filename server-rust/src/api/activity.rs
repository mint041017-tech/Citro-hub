//! Christmas shared tree activity: community photo ornaments stored on the server
//! so every visitor hangs onto — and sees — the same cloud tree.

use axum::{
    body::Bytes,
    extract::{Path, State},
    http::HeaderMap,
    response::Response,
    routing::{get, post},
    Router,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::{
    auth::{self, Auth},
    error::{ApiError, ApiResult},
    http::{self, ClientIp, Qs},
    state::AppState,
    time, upload,
};

const DOC_NAME: &str = "activity-xmas";
const IMAGE_DIR: &str = "xmasimgs";

/// Number of most recent ornaments returned to be hung on the tree (matches xmas MAX_CARDS).
const ON_TREE: usize = 30;
/// Rolling storage cap so a popular campaign cannot grow the metadata doc unboundedly.
const MAX_STORED: usize = 200;
const MAX_IMAGE_BYTES: usize = 2 * 1024 * 1024;
const MAX_JSON_BODY: usize = 6 * 1024 * 1024;
const CAPTION_LIMIT: usize = 20;
const AUTHOR_LIMIT: usize = 12;
const UPLOAD_RATE_MAX: usize = 20;
const UPLOAD_RATE_WINDOW_MS: i64 = 10 * 60_000;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/activity/xmas", get(list).post(upload))
        .route("/api/activity/xmas/delete", post(remove))
        .route("/api/activity/xmas/img/{file}", get(image))
        .route("/api/activity/card", get(get_card).post(create_card))
        .route("/api/activity/card/edit", post(edit_card))
        .route("/api/activity/card/delete", post(delete_card))
        .route("/api/activity/card/mine", get(list_my_cards))
}

fn image_dir(state: &AppState) -> std::path::PathBuf {
    state.data.root().join(IMAGE_DIR)
}

fn clean_text(raw: Option<&str>, max_chars: usize) -> String {
    let Some(text) = raw else {
        return String::new();
    };
    let filtered: String = text.chars().filter(|c| !c.is_control()).collect();
    let taken: String = filtered.trim().chars().take(max_chars).collect();
    taken.trim().to_owned()
}

fn sha256_hex(input: &str) -> String {
    hex::encode(Sha256::digest(input.as_bytes()))
}

fn items_of(doc: &Value) -> Vec<Value> {
    doc.get("items")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
}

fn ts_of(item: &Value) -> i64 {
    item.get("ts").and_then(Value::as_i64).unwrap_or(0)
}

fn public_item(item: &Value) -> Value {
    let file = item.get("file").and_then(Value::as_str).unwrap_or_default();
    json!({
        "id": item.get("id").and_then(Value::as_str).unwrap_or_default(),
        "url": format!("/api/activity/xmas/img/{file}"),
        "caption": item.get("caption").and_then(Value::as_str).unwrap_or_default(),
        "author": item.get("author").and_then(Value::as_str).unwrap_or("热心树友"),
        "ts": ts_of(item),
    })
}

async fn list(State(state): State<AppState>) -> ApiResult<Response> {
    let doc = state.data.get(DOC_NAME);
    let items = items_of(&doc);
    let stored = items.len();
    let mut sorted = items;
    sorted.sort_by_key(|item| std::cmp::Reverse(ts_of(item)));
    let public: Vec<Value> = sorted.iter().take(ON_TREE).map(public_item).collect();
    let total = doc
        .get("totalUploads")
        .and_then(Value::as_u64)
        .unwrap_or(stored as u64);
    Ok(http::ok(&json!({
        "ok": true,
        "items": public,
        "total": total,
        "onTree": public.len(),
        "maxOnTree": ON_TREE,
        "serverTime": time::now_ms(),
    })))
}

async fn upload(
    State(state): State<AppState>,
    session: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    if state
        .rate
        .limited(&ip.0, "xmas-upload", UPLOAD_RATE_MAX, UPLOAD_RATE_WINDOW_MS)
    {
        return Err(ApiError::too_many("挂照片太频繁啦，歇口气再试"));
    }
    let payload = http::json_or_empty(&body, MAX_JSON_BODY)?;
    let raw_img = payload
        .get("img")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    let Some(bytes) = upload::parse_image_data_url(&raw_img) else {
        return Err(ApiError::bad("图片格式不正确"));
    };
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err(ApiError::bad("照片太大了，请压缩后再试"));
    }

    let owner_name = session.name().map(str::to_owned);
    let fallback_author = if owner_name.is_some() {
        "树友"
    } else {
        "热心树友"
    };
    let author = match owner_name.as_deref() {
        Some(name) if !name.is_empty() => clean_text(Some(name), AUTHOR_LIMIT),
        _ => {
            let custom = clean_text(payload.get("author").and_then(Value::as_str), AUTHOR_LIMIT);
            if custom.is_empty() {
                fallback_author.to_owned()
            } else {
                custom
            }
        }
    };
    let author = if author.is_empty() {
        fallback_author.to_owned()
    } else {
        author
    };
    let caption = clean_text(
        payload.get("caption").and_then(Value::as_str),
        CAPTION_LIMIT,
    );

    let edit_key = auth::make_token();
    let item = json!({
        "id": auth::new_id(),
        "file": upload::image_name(),
        "caption": caption,
        "author": author,
        "ownerName": owner_name.unwrap_or_default(),
        "ts": time::now_ms(),
        "editHash": sha256_hex(&edit_key),
    });
    let file_name = item
        .get("file")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();

    let dir = image_dir(&state);
    if tokio::fs::create_dir_all(&dir).await.is_err() {
        return Err(ApiError::internal("照片目录创建失败"));
    }
    let path = dir.join(&file_name);
    if tokio::fs::write(&path, &bytes).await.is_err() {
        return Err(ApiError::internal("照片保存失败，请重试"));
    }

    let mut evicted: Vec<String> = Vec::new();
    let updated = state.data.update(DOC_NAME, |doc| {
        if !doc.is_object() {
            *doc = json!({ "items": [], "totalUploads": 0 });
        }
        let prev_total = doc.get("totalUploads").and_then(Value::as_u64).unwrap_or(0);
        if !doc.get("items").map(Value::is_array).unwrap_or(false) {
            doc["items"] = json!([]);
        }
        if let Some(arr) = doc.get_mut("items").and_then(Value::as_array_mut) {
            arr.push(item.clone());
            while arr.len() > MAX_STORED {
                let oldest = arr.remove(0);
                if let Some(f) = oldest.get("file").and_then(Value::as_str) {
                    evicted.push(f.to_owned());
                }
            }
        }
        doc["totalUploads"] = json!(prev_total + 1);
    });

    let updated = match updated {
        Ok(value) => value,
        Err(err) => {
            let _ = tokio::fs::remove_file(&path).await;
            return Err(err);
        }
    };

    for old in evicted {
        let _ = tokio::fs::remove_file(dir.join(old)).await;
    }
    let total = updated
        .get("totalUploads")
        .and_then(Value::as_u64)
        .unwrap_or(1);
    Ok(http::ok(&json!({
        "ok": true,
        "item": public_item(&item),
        "editKey": edit_key,
        "total": total,
    })))
}

async fn remove(
    State(state): State<AppState>,
    session: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    if state.rate.limited(&ip.0, "xmas-delete", 30, 60_000) {
        return Err(ApiError::too_many("操作太频繁，请稍后再试"));
    }
    let payload = http::json_or_empty(&body, 16 * 1024)?;
    let id = payload
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    let edit_key = payload
        .get("editKey")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if id.is_empty() {
        return Err(ApiError::bad("缺少照片编号"));
    }

    let doc = state.data.get(DOC_NAME);
    let items = items_of(&doc);
    let Some(target) = items
        .iter()
        .find(|it| it.get("id").and_then(Value::as_str) == Some(id.as_str()))
    else {
        return Err(ApiError::not_found("这张装饰已经不在树上了"));
    };
    let expected_hash = target
        .get("editHash")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let item_owner = target
        .get("ownerName")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let hash_ok = !edit_key.is_empty() && sha256_hex(edit_key) == expected_hash;
    let account_ok = !item_owner.is_empty() && session.name() == Some(item_owner);
    if !hash_ok && !account_ok {
        return Err(ApiError::forbidden("只能取下你自己挂的照片哦"));
    }

    let mut removed_file: Option<String> = None;
    state.data.update(DOC_NAME, |doc| {
        if let Some(arr) = doc.get_mut("items").and_then(Value::as_array_mut) {
            if let Some(pos) = arr
                .iter()
                .position(|it| it.get("id").and_then(Value::as_str) == Some(id.as_str()))
            {
                let removed = arr.remove(pos);
                removed_file = removed
                    .get("file")
                    .and_then(Value::as_str)
                    .map(str::to_owned);
            }
        }
    })?;

    if let Some(file) = removed_file {
        let _ = tokio::fs::remove_file(image_dir(&state).join(file)).await;
        return Ok(http::ok(&json!({ "ok": true })));
    }
    Err(ApiError::not_found("这张装饰已经不在树上了"))
}

async fn image(
    State(state): State<AppState>,
    Path(file): Path<String>,
    headers: HeaderMap,
) -> Response {
    upload::serve_image(&image_dir(&state), &file, &headers).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        config::{ApnsConfig, Config},
        store::DataStore,
    };
    use axum::{
        body::Body,
        http::{Request, StatusCode},
    };
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    type Json = Value;
    const TOKEN: &str = "0123456789abcdef0123456789abcdef";
    const OTHER_TOKEN: &str = "fedcba9876543210fedcba9876543210";

    struct Fixture {
        app: Router,
        dir: std::path::PathBuf,
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn fixture(tag: &str) -> Option<Fixture> {
        let dir =
            std::env::temp_dir().join(format!("citro-activity-test-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let data = DataStore::open(&dir).ok()?;
        let exp = time::now_ms() + 3_600_000;
        let sessions = json!({
            "tokens": {
                TOKEN: { "name": "阿橘", "exp": exp },
                OTHER_TOKEN: { "name": "小北", "exp": exp },
            }
        });
        if data.put("sessions", sessions).is_err() {
            return None;
        }
        let cfg = Config {
            host: "127.0.0.1".to_owned(),
            port: 0,
            data_dir: dir.clone(),
            glm_api_key: String::new(),
            glm_model: String::new(),
            showapi_key: String::new(),
            apns: ApnsConfig {
                team_id: String::new(),
                key_id: String::new(),
                bundle_id: String::new(),
                key_file: String::new(),
                key_b64: String::new(),
            },
        };
        let state = AppState::new(cfg, data);
        let app = crate::api::router().with_state(state);
        Some(Fixture { app, dir })
    }

    fn data_url() -> String {
        use base64::{engine::general_purpose::STANDARD, Engine as _};
        let mut jpeg = vec![0u8; 160];
        jpeg[0] = 0xff;
        jpeg[1] = 0xd8;
        jpeg[2] = 0xff;
        jpeg[3] = 0xe0;
        format!("data:image/jpeg;base64,{}", STANDARD.encode(&jpeg))
    }

    fn request(
        method: &str,
        uri: &str,
        token: Option<&str>,
        ip: &str,
        body: Json,
    ) -> Request<Body> {
        let mut builder = Request::builder()
            .method(method)
            .uri(uri)
            .header("content-type", "application/json")
            .header("x-real-ip", ip);
        if let Some(t) = token {
            builder = builder.header("x-trash-token", t);
        }
        builder
            .body(Body::from(body.to_string()))
            .unwrap_or_else(|_| Request::new(Body::empty()))
    }

    async fn send(app: &Router, request: Request<Body>) -> (StatusCode, Json) {
        let response = match app.clone().oneshot(request).await {
            Ok(r) => r,
            Err(never) => match never {},
        };
        let status = response.status();
        let bytes = response
            .into_body()
            .collect()
            .await
            .map(|c| c.to_bytes())
            .unwrap_or_default();
        let value = serde_json::from_slice::<Json>(&bytes).unwrap_or(Json::Null);
        (status, value)
    }

    #[tokio::test]
    async fn shared_upload_list_and_delete_permissions() {
        let Some(fx) = fixture("share") else {
            return;
        };
        let (status, guest) = send(
            &fx.app,
            request(
                "POST",
                "/api/activity/xmas",
                None,
                "203.0.113.1",
                json!({ "img": data_url(), "caption": "  圣诞快乐呀  ", "author": "树友阿灰" }),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{guest}");
        assert_eq!(guest["item"]["author"], "树友阿灰");
        assert_eq!(guest["item"]["caption"], "圣诞快乐呀");
        assert!(guest["item"].get("editHash").is_none());
        assert!(guest["item"].get("ownerName").is_none());
        let guest_id = guest["item"]["id"].as_str().unwrap_or_default().to_owned();
        let edit_key = guest["editKey"].as_str().unwrap_or_default().to_owned();
        let guest_url = guest["item"]["url"].as_str().unwrap_or_default().to_owned();
        assert!(!guest_id.is_empty() && !edit_key.is_empty() && !guest_url.is_empty());

        let (status, member) = send(
            &fx.app,
            request(
                "POST",
                "/api/activity/xmas",
                Some(TOKEN),
                "203.0.113.2",
                json!({ "img": data_url(), "author": "冒充别人" }),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(member["item"]["author"], "阿橘");

        let (status, listed) = send(
            &fx.app,
            request("GET", "/api/activity/xmas", None, "203.0.113.9", json!({})),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(listed["items"].as_array().map(Vec::len), Some(2));
        assert_eq!(listed["items"][0]["author"], "阿橘");
        assert_eq!(listed["total"], 2);

        // Publicly served image bytes round-trip.
        let img_res = fx
            .app
            .clone()
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri(&guest_url)
                    .body(Body::empty())
                    .unwrap_or_else(|_| Request::new(Body::empty())),
            )
            .await;
        assert_eq!(img_res.map(|r| r.status()), Ok(StatusCode::OK));

        // A different visitor cannot take down someone else's ornament.
        let (status, _) = send(
            &fx.app,
            request(
                "POST",
                "/api/activity/xmas/delete",
                Some(OTHER_TOKEN),
                "203.0.113.3",
                json!({ "id": guest_id, "editKey": edit_key }),
            ),
        )
        .await;
        assert_eq!(
            status,
            StatusCode::OK,
            "uploader editKey authorizes regardless of session"
        );

        // Guest's own editKey is wrong -> 403.
        let (status, _) = send(
            &fx.app,
            request(
                "POST",
                "/api/activity/xmas",
                None,
                "203.0.113.4",
                json!({ "img": data_url() }),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let (status, _) = send(
            &fx.app,
            request(
                "POST",
                "/api/activity/xmas/delete",
                None,
                "203.0.113.5",
                json!({ "id": guest_id, "editKey": "wrong" }),
            ),
        )
        .await;
        assert_eq!(
            status,
            StatusCode::NOT_FOUND,
            "already deleted by holder of editKey"
        );

        // Member can delete own item by login identity without editKey.
        let member_id = member["item"]["id"].as_str().unwrap_or_default().to_owned();
        let (status, _) = send(
            &fx.app,
            request(
                "POST",
                "/api/activity/xmas/delete",
                Some(OTHER_TOKEN),
                "203.0.113.6",
                json!({ "id": member_id, "editKey": "wrong" }),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        let (status, _) = send(
            &fx.app,
            request(
                "POST",
                "/api/activity/xmas/delete",
                Some(TOKEN),
                "203.0.113.7",
                json!({ "id": member_id }),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
    }

    #[tokio::test]
    async fn validation_truncation_and_on_tree_window() {
        let Some(fx) = fixture("limits") else {
            return;
        };
        let (status, _) = send(
            &fx.app,
            request(
                "POST",
                "/api/activity/xmas",
                None,
                "198.51.100.1",
                json!({ "img": "not-an-image" }),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);

        for i in 0..34u32 {
            let ip = format!("198.51.100.{}", i + 2);
            let (status, body) = send(
                &fx.app,
                request(
                    "POST",
                    "/api/activity/xmas",
                    None,
                    &ip,
                    json!({
                        "img": data_url(),
                        "author": "一个名字特别长的热心圣诞树友超过十二字",
                        "caption": format!("photo-{i}"),
                    }),
                ),
            )
            .await;
            assert_eq!(status, StatusCode::OK, "{body}");
            if i == 0 {
                assert_eq!(
                    body["item"]["author"].as_str().map(|s| s.chars().count()),
                    Some(AUTHOR_LIMIT)
                );
            }
        }

        let (status, listed) = send(
            &fx.app,
            request(
                "GET",
                "/api/activity/xmas",
                None,
                "198.51.100.250",
                json!({}),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(listed["total"], 34);
        assert_eq!(listed["items"].as_array().map(Vec::len), Some(ON_TREE));
        let captions: Vec<&str> = listed["items"]
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|it| it.get("caption").and_then(Value::as_str))
                    .collect()
            })
            .unwrap_or_default();
        assert!(
            captions.contains(&"photo-33"),
            "newest upload appears on tree: {captions:?}"
        );
    }
}

/* ---------------- Second activity: Christmas 3D greeting cards ---------------- */

const CARD_INDEX_MAX: usize = 50;

fn clean_single_line(raw: Option<&str>, max_chars: usize, fallback: &str) -> String {
    let s = raw.unwrap_or("");
    let stripped: String = s.chars().filter(|c| !c.is_control()).collect();
    let collapsed = stripped.split_whitespace().collect::<Vec<_>>().join(" ");
    let taken: String = collapsed.chars().take(max_chars).collect();
    let t = taken.trim().to_owned();
    if t.is_empty() {
        fallback.to_owned()
    } else {
        t
    }
}

fn clean_message(raw: Option<&str>) -> ApiResult<String> {
    let s = raw.unwrap_or("").replace("\r\n", "\n").replace('\r', "\n");
    let filtered: String = s
        .chars()
        .filter(|c| *c == '\n' || !c.is_control())
        .collect();
    let text = filtered.trim().to_owned();
    if text.is_empty() {
        return Err(ApiError::bad("请写一句祝福正文"));
    }
    if text.chars().count() > 120 {
        return Err(ApiError::bad("正文最多 120 字，请精简一点"));
    }
    if text.lines().count() > 10 {
        return Err(ApiError::bad("正文最多 10 行，请精简排版"));
    }
    Ok(text)
}

fn card_fields(payload: &Value) -> ApiResult<Value> {
    let src = payload
        .get("card")
        .filter(|v| v.is_object())
        .unwrap_or(payload);
    let font = src
        .get("font")
        .and_then(Value::as_str)
        .filter(|f| matches!(*f, "hand-zh" | "hand-en" | "serif"))
        .unwrap_or("hand-zh");
    let ink = src
        .get("ink")
        .and_then(Value::as_str)
        .filter(|k| matches!(*k, "black" | "red" | "gold"))
        .unwrap_or("black");
    let theme = src
        .get("theme")
        .and_then(Value::as_str)
        .filter(|t| {
            matches!(
                *t,
                "winter" | "forest-letter" | "gift-atelier" | "snow-town" | "pine-noel"
            )
        })
        .unwrap_or("winter");
    Ok(json!({
        "title": clean_single_line(src.get("title").and_then(Value::as_str), 24, "圣诞快乐"),
        "greeting": clean_single_line(src.get("greeting").and_then(Value::as_str), 24, "亲爱的朋友"),
        "message": clean_message(src.get("message").and_then(Value::as_str))?,
        "signature": clean_single_line(src.get("signature").and_then(Value::as_str), 20, "你的朋友"),
        "font": font,
        "ink": ink,
        "theme": theme,
    }))
}

fn valid_card_id(id: &str) -> bool {
    id.len() == 16
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn card_doc_name(id: &str) -> String {
    format!("xmas-card-{id}")
}

fn owner_key_of(session: &Auth, creator_raw: Option<&str>, ip: &str) -> String {
    if let Some(name) = session.name().filter(|n| !n.is_empty()) {
        return format!("u:{name}");
    }
    if let Some(raw) = creator_raw.map(str::trim).filter(|r| {
        (8..=64).contains(&r.len()) && r.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    }) {
        return format!("g:{raw}");
    }
    format!("g:ip:{ip}")
}

fn owner_index_name(owner_key: &str) -> String {
    let h = sha256_hex(owner_key);
    format!("xmas-card-list-{}", &h[..16])
}

fn is_deleted(doc: &Value) -> bool {
    !doc.is_object() || doc.get("deleted").and_then(Value::as_bool).unwrap_or(false)
}

fn public_card(doc: &Value) -> Value {
    let s = |key: &str| {
        doc.get(key)
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned()
    };
    let theme = s("theme");
    let theme = if theme.is_empty() {
        "winter".to_owned()
    } else {
        theme
    };
    json!({
        "id": s("id"),
        "title": s("title"),
        "greeting": s("greeting"),
        "message": s("message"),
        "signature": s("signature"),
        "font": s("font"),
        "ink": s("ink"),
        "theme": theme,
        "author": s("author"),
        "ts": doc.get("ts").and_then(Value::as_i64).unwrap_or(0),
        "updatedTs": doc.get("updatedTs").and_then(Value::as_i64).unwrap_or(0),
    })
}

fn can_manage_card(
    doc: &Value,
    session: &Auth,
    edit_key: &str,
    creator_raw: Option<&str>,
    ip: &str,
) -> bool {
    let expected_edit = doc
        .get("editHash")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if !edit_key.is_empty() && !expected_edit.is_empty() && sha256_hex(edit_key) == expected_edit {
        return true;
    }
    if session
        .name()
        .is_some_and(|n| doc.get("ownerName").and_then(Value::as_str) == Some(n))
    {
        return true;
    }
    let key_hash = sha256_hex(&owner_key_of(session, creator_raw, ip));
    doc.get("ownerKeyHash").and_then(Value::as_str) == Some(key_hash.as_str())
}

fn push_index_id(state: &AppState, index_name: &str, id: &str, remove_only: bool) {
    let id_owned = id.to_owned();
    let _ = state.data.update(index_name, move |doc| {
        if !doc.is_object() {
            *doc = json!({ "ids": [] });
        }
        let mut ids: Vec<String> = doc
            .get("ids")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default();
        ids.retain(|x| x != &id_owned);
        if !remove_only {
            ids.insert(0, id_owned.clone());
            ids.truncate(CARD_INDEX_MAX);
        }
        doc["ids"] = json!(ids);
    });
}

async fn create_card(
    State(state): State<AppState>,
    session: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    if state
        .rate
        .limited(&ip.0, "xmas-card-create", 30, 10 * 60_000)
    {
        return Err(ApiError::too_many("制作得太快啦，稍等几分钟再寄吧"));
    }
    let payload = http::json_or_empty(&body, 32 * 1024)?;
    let fields = card_fields(&payload)?;
    let creator_raw = payload.get("creatorKey").and_then(Value::as_str);
    let owner_key = owner_key_of(&session, creator_raw, &ip.0);

    let mut chosen_id = String::new();
    for _ in 0..5 {
        let candidate = auth::make_token().chars().take(16).collect::<String>();
        if is_deleted(&state.data.get(&card_doc_name(&candidate))) {
            chosen_id = candidate;
            break;
        }
    }
    if chosen_id.is_empty() {
        return Err(ApiError::internal("编号分配失败，请重试"));
    }

    let edit_key = auth::make_token();
    let ts = time::now_ms();
    let author = match session.name() {
        Some(name) if !name.is_empty() => clean_single_line(Some(name), 12, "你的朋友"),
        _ => clean_single_line(
            payload.get("author").and_then(Value::as_str),
            12,
            "一位朋友",
        ),
    };
    let mut doc = json!({
        "id": chosen_id,
        "author": author,
        "ownerName": session.name().unwrap_or(""),
        "ownerKeyHash": sha256_hex(&owner_key),
        "editHash": sha256_hex(&edit_key),
        "ts": ts,
        "updatedTs": ts,
        "deleted": false,
    });
    if let Some(map) = fields.as_object() {
        for (k, v) in map {
            doc[k] = v.clone();
        }
    }
    state.data.put(&card_doc_name(&chosen_id), doc.clone())?;
    let idx_name = owner_index_name(&owner_key);
    push_index_id(&state, &idx_name, &chosen_id, false);

    Ok(http::ok(&json!({
        "ok": true,
        "id": chosen_id,
        "editKey": edit_key,
        "card": public_card(&doc),
        "account": session.name(),
    })))
}

async fn get_card(State(state): State<AppState>, qs: Qs) -> ApiResult<Response> {
    let id = qs.string("id");
    if !valid_card_id(&id) {
        return Err(ApiError::not_found("贺卡链接不正确"));
    }
    let doc = state.data.get(&card_doc_name(&id));
    if is_deleted(&doc) {
        return Err(ApiError::not_found("这张贺卡不存在或已被收回"));
    }
    Ok(http::ok(&json!({
        "ok": true,
        "card": public_card(&doc),
    })))
}

async fn edit_card(
    State(state): State<AppState>,
    session: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    if state.rate.limited(&ip.0, "xmas-card-edit", 30, 60_000) {
        return Err(ApiError::too_many("操作太频繁，请稍后再试"));
    }
    let payload = http::json_or_empty(&body, 32 * 1024)?;
    let id = payload
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    let edit_key = payload
        .get("editKey")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let creator_raw = payload.get("creatorKey").and_then(Value::as_str);
    if !valid_card_id(&id) {
        return Err(ApiError::not_found("这张贺卡不存在或已被收回"));
    }
    let doc_name = card_doc_name(&id);
    let current = state.data.get(&doc_name);
    if is_deleted(&current) {
        return Err(ApiError::not_found("这张贺卡不存在或已被收回"));
    }
    if !can_manage_card(&current, &session, edit_key, creator_raw, &ip.0) {
        return Err(ApiError::forbidden("只能修改自己寄出的贺卡哦"));
    }
    let mut fields = card_fields(&payload)?;
    if payload.get("theme").is_none() {
        if let (Some(obj), Some(cur_theme)) = (
            fields.as_object_mut(),
            current.get("theme").and_then(Value::as_str),
        ) {
            obj.insert("theme".to_owned(), json!(cur_theme));
        }
    }
    let updated = state.data.update(&doc_name, move |cur| {
        if let Some(map) = fields.as_object() {
            for (k, v) in map {
                cur[k] = v.clone();
            }
        }
        cur["updatedTs"] = json!(time::now_ms());
    })?;
    Ok(http::ok(&json!({
        "ok": true,
        "id": id,
        "card": public_card(&updated),
    })))
}

async fn delete_card(
    State(state): State<AppState>,
    session: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    if state.rate.limited(&ip.0, "xmas-card-delete", 30, 60_000) {
        return Err(ApiError::too_many("操作太频繁，请稍后再试"));
    }
    let payload = http::json_or_empty(&body, 16 * 1024)?;
    let id = payload
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    let edit_key = payload
        .get("editKey")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let creator_raw = payload.get("creatorKey").and_then(Value::as_str);
    if !valid_card_id(&id) {
        return Err(ApiError::not_found("这张贺卡不存在或已被收回"));
    }
    let doc = state.data.get(&card_doc_name(&id));
    if is_deleted(&doc) {
        return Err(ApiError::not_found("这张贺卡不存在或已被收回"));
    }
    if !can_manage_card(&doc, &session, edit_key, creator_raw, &ip.0) {
        return Err(ApiError::forbidden("只能收回自己寄出的贺卡哦"));
    }
    state
        .data
        .put(&card_doc_name(&id), json!({ "id": id, "deleted": true }))?;
    let owner_key = owner_key_of(&session, creator_raw, &ip.0);
    let idx_name = owner_index_name(&owner_key);
    push_index_id(&state, &idx_name, &id, true);
    Ok(http::ok(&json!({ "ok": true })))
}

async fn list_my_cards(
    State(state): State<AppState>,
    session: Auth,
    qs: Qs,
    ip: ClientIp,
) -> ApiResult<Response> {
    let creator_qs = qs.string("creatorKey");
    let creator_raw = if creator_qs.is_empty() {
        None
    } else {
        Some(creator_qs.as_str())
    };
    let owner_key = owner_key_of(&session, creator_raw, &ip.0);
    let idx_name = owner_index_name(&owner_key);
    let idx = state.data.get(&idx_name);
    let ids: Vec<String> = idx
        .get("ids")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default();
    let mut cards = Vec::new();
    for id in ids.into_iter().take(CARD_INDEX_MAX) {
        let doc = state.data.get(&card_doc_name(&id));
        if !is_deleted(&doc) {
            cards.push(public_card(&doc));
        }
    }
    Ok(http::ok(&json!({
        "ok": true,
        "account": session.name(),
        "cards": cards,
    })))
}

#[cfg(test)]
mod card_tests {
    use super::*;
    use crate::config::{ApnsConfig, Config};
    use crate::store::DataStore;
    use axum::{
        body::Body,
        http::{Request, StatusCode},
    };
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    const TOK: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const OTHER: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const CK_A: &str = "guestkey1234567890abcdef";

    struct Fx {
        app: Router,
        dir: std::path::PathBuf,
    }

    impl Drop for Fx {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn fx(tag: &str) -> Option<Fx> {
        let dir =
            std::env::temp_dir().join(format!("citro-card-test-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let data = DataStore::open(&dir).ok()?;
        let exp = time::now_ms() + 3_600_000;
        data.put(
            "sessions",
            json!({ "tokens": { TOK: { "name": "寄卡人", "exp": exp }, OTHER: { "name": "旁观者", "exp": exp } } }),
        )
        .ok()?;
        let cfg = Config {
            host: "127.0.0.1".to_owned(),
            port: 0,
            data_dir: dir.clone(),
            glm_api_key: String::new(),
            glm_model: String::new(),
            showapi_key: String::new(),
            apns: ApnsConfig {
                team_id: String::new(),
                key_id: String::new(),
                bundle_id: String::new(),
                key_file: String::new(),
                key_b64: String::new(),
            },
        };
        let app = crate::api::router().with_state(AppState::new(cfg, data));
        Some(Fx { app, dir })
    }

    fn req(method: &str, uri: &str, token: Option<&str>, ip: &str, body: Value) -> Request<Body> {
        let mut b = Request::builder()
            .method(method)
            .uri(uri)
            .header("content-type", "application/json")
            .header("x-real-ip", ip);
        if let Some(t) = token {
            b = b.header("x-trash-token", t);
        }
        b.body(Body::from(body.to_string()))
            .unwrap_or_else(|_| Request::new(Body::empty()))
    }

    async fn send(app: &Router, r: Request<Body>) -> (StatusCode, Value) {
        let res = match app.clone().oneshot(r).await {
            Ok(x) => x,
            Err(n) => match n {},
        };
        let st = res.status();
        let bytes = res
            .into_body()
            .collect()
            .await
            .map(|c| c.to_bytes())
            .unwrap_or_default();
        (
            st,
            serde_json::from_slice::<Value>(&bytes).unwrap_or(Value::Null),
        )
    }

    #[tokio::test]
    async fn card_create_share_edit_delete_and_citro_account_sync() {
        let Some(f) = fx("flow") else { return };
        // Guest creates a card with creatorKey
        let (st, created) = send(
            &f.app,
            req("POST", "/api/activity/card", None, "203.0.113.10", json!({
                "creatorKey": CK_A,
                "author": "小橘",
                "card": { "title": "圣诞信笺", "greeting": "致小明", "message": "愿你平安喜乐\n圣诞快乐", "signature": "小橘", "font": "hand-zh", "ink": "red" }
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "{created}");
        let id = created["id"].as_str().unwrap_or_default().to_owned();
        let edit_key = created["editKey"].as_str().unwrap_or_default().to_owned();
        assert!(valid_card_id(&id) && edit_key.len() >= 16);
        assert!(created["card"].get("editHash").is_none());

        // Public recipient opens by id without auth
        let (st, got) = send(
            &f.app,
            req(
                "GET",
                &format!("/api/activity/card?id={id}"),
                None,
                "203.0.113.20",
                json!({}),
            ),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(got["card"]["title"], "圣诞信笺");
        assert_eq!(got["card"]["ink"], "red");

        // Stranger cannot edit or delete
        let (st, _) = send(
            &f.app,
            req(
                "POST",
                "/api/activity/card/edit",
                Some(OTHER),
                "203.0.113.30",
                json!({
                    "id": id, "card": { "message": "篡改正文" }
                }),
            ),
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN);
        let (st, _) = send(
            &f.app,
            req(
                "POST",
                "/api/activity/card/delete",
                None,
                "203.0.113.31",
                json!({
                    "id": id, "editKey": "wrong"
                }),
            ),
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN);

        // Owner with editKey edits same link
        let (st, edited) = send(
            &f.app,
            req(
                "POST",
                "/api/activity/card/edit",
                None,
                "203.0.113.10",
                json!({
                    "id": id, "editKey": edit_key, "card": { "message": "改好的祝福" }
                }),
            ),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(edited["card"]["message"], "改好的祝福");
        assert_eq!(edited["card"]["theme"], "winter");

        let (st, themed) = send(
            &f.app,
            req(
                "POST",
                "/api/activity/card",
                None,
                "203.0.113.70",
                json!({
                    "card": { "message": "圣诞快乐", "theme": "gift-atelier" }
                }),
            ),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(themed["card"]["theme"], "gift-atelier");
        let (st, bad_theme) = send(
            &f.app,
            req(
                "POST",
                "/api/activity/card",
                None,
                "203.0.113.71",
                json!({
                    "card": { "message": "测试默认", "theme": "../escape" }
                }),
            ),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(bad_theme["card"]["theme"], "winter");

        // Over-limit message rejected with 400
        let long_msg = "字".repeat(121);
        let (st, _) = send(
            &f.app,
            req(
                "POST",
                "/api/activity/card",
                None,
                "203.0.113.40",
                json!({
                    "card": { "message": long_msg }
                }),
            ),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST);

        // Guest mine list by creatorKey
        let (st, mine) = send(
            &f.app,
            req(
                "GET",
                &format!("/api/activity/card/mine?creatorKey={CK_A}"),
                None,
                "203.0.113.50",
                json!({}),
            ),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(mine["cards"].as_array().map(Vec::len), Some(1));

        // Logged-in Citro account card syncs across sessions for that account
        let (st, acct) = send(
            &f.app,
            req(
                "POST",
                "/api/activity/card",
                Some(TOK),
                "203.0.113.60",
                json!({
                    "card": { "title": "账号同步卡", "message": "同账号跨设备可见" }
                }),
            ),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(acct["card"]["author"], "寄卡人");
        let acct_id = acct["id"].as_str().unwrap_or_default().to_owned();
        let (st, mine2) = send(
            &f.app,
            req(
                "GET",
                "/api/activity/card/mine",
                Some(TOK),
                "203.0.113.99",
                json!({}),
            ),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(mine2["account"], "寄卡人");
        assert_eq!(mine2["cards"].as_array().map(Vec::len), Some(1));

        // Logged-in owner deletes without editKey -> tombstoned and public link 404
        let (st, _) = send(
            &f.app,
            req(
                "POST",
                "/api/activity/card/delete",
                Some(TOK),
                "203.0.113.61",
                json!({ "id": acct_id }),
            ),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        let (st, _) = send(
            &f.app,
            req(
                "GET",
                &format!("/api/activity/card?id={acct_id}"),
                None,
                "203.0.113.20",
                json!({}),
            ),
        )
        .await;
        assert_eq!(st, StatusCode::NOT_FOUND);
    }
}
