//! Configuration: environment variables first, then `config.local.json`.
//!
//! Mirrors `envCfg()` in the Node server so existing deployments need no change:
//! `SHOWAPI_KEY`, `GLM_API_KEY`, `APNS_*`, `PORT`, `HOST`, `DATA_DIR`.

use std::{
    env, fs,
    net::SocketAddr,
    path::{Path, PathBuf},
};

use serde_json::Value;

pub const DEFAULT_PORT: u16 = 10003;
pub const DEFAULT_HOST: &str = "127.0.0.1";
pub const SESSION_DAYS: i64 = 30;

/// APNs credentials. Kept even though push delivery is not ported yet: the
/// Node server's `push-devices` bookkeeping is preserved, and wiring
/// `apns.js` in later must not require a config-shape change.
#[allow(dead_code)]
#[derive(Debug, Clone)]
pub struct ApnsConfig {
    pub team_id: String,
    pub key_id: String,
    pub bundle_id: String,
    pub key_file: String,
    pub key_b64: String,
}

#[allow(dead_code)]
impl ApnsConfig {
    /// Push is optional: an install without APNs credentials simply never pushes.
    pub fn enabled(&self) -> bool {
        !self.team_id.is_empty()
            && !self.key_id.is_empty()
            && (!self.key_file.is_empty() || !self.key_b64.is_empty())
    }
}

#[derive(Debug, Clone)]
pub struct Config {
    pub host: String,
    pub port: u16,
    pub data_dir: PathBuf,
    pub glm_api_key: String,
    pub glm_model: String,
    pub showapi_key: String,
    #[allow(dead_code)]
    pub apns: ApnsConfig,
}

impl Config {
    /// Load configuration from the process environment, falling back to a local
    /// JSON file (never committed). Missing optional keys degrade features, not startup.
    pub fn load() -> Self {
        let local = load_local_config();

        let host = env_cfg(&local, "HOST").unwrap_or_else(|| DEFAULT_HOST.to_owned());
        let port = env_cfg(&local, "PORT")
            .and_then(|raw| raw.parse::<u16>().ok())
            .unwrap_or(DEFAULT_PORT);

        let data_dir = env_cfg(&local, "DATA_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(default_data_dir);

        Self {
            host,
            port,
            data_dir,
            glm_api_key: env_cfg(&local, "GLM_API_KEY").unwrap_or_default(),
            glm_model: env_cfg(&local, "GLM_MODEL").unwrap_or_else(|| "glm-5.3-flash".to_owned()),
            showapi_key: env_cfg(&local, "SHOWAPI_KEY").unwrap_or_default(),
            apns: ApnsConfig {
                team_id: env_cfg(&local, "APNS_TEAM_ID").unwrap_or_default(),
                key_id: env_cfg(&local, "APNS_KEY_ID").unwrap_or_default(),
                bundle_id: env_cfg(&local, "APNS_BUNDLE_ID")
                    .unwrap_or_else(|| "com.chimu.crew".to_owned()),
                key_file: env_cfg(&local, "APNS_PRIVATE_KEY_FILE").unwrap_or_default(),
                key_b64: env_cfg(&local, "APNS_PRIVATE_KEY_B64").unwrap_or_default(),
            },
        }
    }

    pub fn bind_addr(&self) -> SocketAddr {
        let host = self.host.parse().unwrap_or_else(|_| {
            tracing::warn!(host = %self.host, "unparsable HOST, binding to loopback");
            std::net::IpAddr::from([127, 0, 0, 1])
        });
        SocketAddr::new(host, self.port)
    }

    pub fn ai_enabled(&self) -> bool {
        !self.glm_api_key.is_empty()
    }
}

/// `data/` next to the executable, or next to the source tree during `cargo run`.
fn default_data_dir() -> PathBuf {
    if let Ok(exe) = env::current_exe() {
        if let Some(dir) = exe.parent() {
            let candidate = dir.join("data");
            if candidate.is_dir() {
                return candidate;
            }
        }
    }
    PathBuf::from("data")
}

fn env_cfg(local: &Value, key: &str) -> Option<String> {
    if let Ok(value) = env::var(key) {
        if !value.is_empty() {
            return Some(value);
        }
    }
    local
        .get(key)
        .and_then(Value::as_str)
        .map(str::to_owned)
        .filter(|value| !value.is_empty())
}

/// Look for `config.local.json` in the documented places; absence is normal.
fn load_local_config() -> Value {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(explicit) = env::var("CITRO_CONFIG") {
        candidates.push(PathBuf::from(explicit));
    }
    candidates.push(PathBuf::from("config.local.json"));
    candidates.push(Path::new("..").join("trash").join("config.local.json"));
    // Sibling Node repo in this workspace (`..\Citro\trash\` from `server-rust/`).
    candidates.push(
        Path::new("..")
            .join("..")
            .join("Citro")
            .join("trash")
            .join("config.local.json"),
    );
    if let Ok(exe) = env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("config.local.json"));
        }
    }

    for path in candidates {
        match fs::read_to_string(&path) {
            Ok(raw) => match serde_json::from_str::<Value>(&raw) {
                Ok(value) if value.is_object() => {
                    tracing::info!(path = %path.display(), "loaded local config");
                    return value;
                }
                Ok(_) => tracing::warn!(path = %path.display(), "local config is not an object"),
                Err(err) => {
                    tracing::warn!(path = %path.display(), error = %err, "invalid local config")
                }
            },
            Err(_) => continue,
        }
    }
    Value::Object(serde_json::Map::new())
}
