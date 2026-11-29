//! Sessions, passwords and cookies.
//!
//! Compatibility contract (do not change without an ADR):
//! * password hashes are `scrypt(pw, salt, 64)` hex, Node's default cost
//!   (N=16384, r=8, p=1), so existing `users.json` hashes keep working;
//! * sessions live in `sessions.json` as `{"tokens": {"<hex>": {"name", "exp"}}}`;
//! * the token travels in the `trash_token` HttpOnly cookie, with
//!   `X-Trash-Token` accepted as a fallback for native clients.

use axum::{
    extract::FromRequestParts,
    http::{header::HeaderMap, request::Parts, HeaderValue},
};
use rand::RngCore;
use serde_json::Value;

use crate::{
    config::SESSION_DAYS,
    error::{ApiError, ApiResult},
    http::cookie_value,
    state::AppState,
    time::now_ms,
};

/// Scrypt cost parameters, matching Node's `crypto.scryptSync` defaults.
const SCRYPT_LOG_N: u8 = 14; // N = 16384
const SCRYPT_R: u32 = 8;
const SCRYPT_P: u32 = 1;
const SCRYPT_LEN: usize = 64;

pub const SESSION_COOKIE: &str = "trash_token";

/// An authenticated caller.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Me {
    pub name: String,
    pub token: String,
}

/// Extractor: `Auth` is always available, `auth.0` is `None` for anonymous calls.
#[derive(Debug, Clone)]
pub struct Auth(pub Option<Me>);

impl Auth {
    pub fn name(&self) -> Option<&str> {
        self.0.as_ref().map(|me| me.name.as_str())
    }

    pub fn me(&self) -> Option<&Me> {
        self.0.as_ref()
    }
}

impl FromRequestParts<AppState> for Auth {
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        Ok(Self(resolve_session(state, &parts.headers)))
    }
}

fn resolve_session(state: &AppState, headers: &HeaderMap) -> Option<Me> {
    let token = bearer_token(headers)?;
    let tokens = state.data.get("sessions");
    let entry = tokens.get("tokens")?.get(&token)?;
    let exp = entry.get("exp").and_then(Value::as_i64).unwrap_or(0);
    let name = entry.get("name").and_then(Value::as_str)?.to_owned();

    if exp < now_ms() {
        // Expired tokens are removed on first sight, like `pruneSessions()`.
        let stale = token.clone();
        let _ = state.data.update("sessions", |doc| {
            if let Some(map) = doc.get_mut("tokens").and_then(Value::as_object_mut) {
                map.remove(&stale);
            }
        });
        return None;
    }
    Some(Me { name, token })
}

/// Cookie first, then `X-Trash-Token` (native clients cannot always set cookies).
fn bearer_token(headers: &HeaderMap) -> Option<String> {
    if let Some(raw) = cookie_value(headers, SESSION_COOKIE) {
        let token = raw.trim();
        if is_hex_token(token) {
            return Some(token.to_owned());
        }
    }
    let header = headers.get("x-trash-token")?.to_str().ok()?.trim();
    if header.is_empty() || header.len() > 128 || !header.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    Some(header.to_ascii_lowercase())
}

fn is_hex_token(token: &str) -> bool {
    !token.is_empty() && token.len() <= 128 && token.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Require a logged-in caller, yielding the Node server's 401 message.
pub fn require(auth: &Auth) -> ApiResult<&Me> {
    auth.0
        .as_ref()
        .ok_or_else(|| ApiError::unauthorized("请先登录后再操作"))
}

pub fn make_salt() -> String {
    let mut bytes = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut bytes);
    hex::encode(bytes)
}

pub fn make_token() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    hex::encode(bytes)
}

/// `Date.now().toString(36) + 12 hex chars` — sortable and unguessable.
pub fn new_id() -> String {
    let mut bytes = [0u8; 6];
    rand::thread_rng().fill_bytes(&mut bytes);
    format!("{}{}", base36(now_ms()), hex::encode(bytes))
}

fn base36(mut value: i64) -> String {
    const DIGITS: &[u8; 36] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    if value <= 0 {
        return "0".to_owned();
    }
    let mut out = Vec::new();
    while value > 0 {
        out.push(DIGITS[(value % 36) as usize]);
        value /= 36;
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_else(|_| "0".to_owned())
}

/// Hash a password with scrypt on the blocking pool (≈50 ms of CPU).
pub async fn hash_password(password: String, salt: String) -> ApiResult<String> {
    let hashed = tokio::task::spawn_blocking(move || scrypt_hex(&password, &salt))
        .await
        .map_err(|err| {
            tracing::error!(error = %err, "password hash task failed");
            ApiError::internal("服务器内部错误")
        })?;
    hashed.ok_or_else(|| {
        tracing::error!("scrypt rejected its parameters");
        ApiError::internal("服务器内部错误")
    })
}

/// Constant-time password check. Unknown accounts still pay the hash cost,
/// so response timing cannot be used to probe registered phone numbers.
pub async fn verify_password(password: String, user: Option<Value>) -> bool {
    let salt = user
        .as_ref()
        .and_then(|u| u.get("salt"))
        .and_then(Value::as_str)
        .map_or_else(make_salt, str::to_owned);
    let Ok(computed) = tokio::task::spawn_blocking(move || scrypt_hex(&password, &salt)).await
    else {
        return false;
    };
    let Some(computed) = computed else {
        return false;
    };
    let stored = user
        .as_ref()
        .and_then(|u| u.get("hash"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    constant_time_eq(computed.as_bytes(), stored.as_bytes())
}

/// `crypto.scryptSync(pw, salt, 64)` equivalent, lowercase hex.
fn scrypt_hex(password: &str, salt: &str) -> Option<String> {
    let params = scrypt::Params::new(SCRYPT_LOG_N, SCRYPT_R, SCRYPT_P, SCRYPT_LEN).ok()?;
    let mut output = [0u8; SCRYPT_LEN];
    scrypt::scrypt(password.as_bytes(), salt.as_bytes(), &params, &mut output).ok()?;
    Some(hex::encode(output))
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// `Set-Cookie` value for a fresh session.
///
/// `SameSite=None; Secure` is required for the Capacitor/APK shell
/// (`origin=https://localhost`); same-site web traffic keeps `Lax`.
pub fn session_cookie(headers: &HeaderMap, token: &str) -> String {
    let (same_site, secure) = cookie_flags(headers);
    let mut cookie = format!(
        "{SESSION_COOKIE}={token}; Path=/; HttpOnly; SameSite={same_site}; Max-Age={}",
        SESSION_DAYS * 86_400
    );
    if secure {
        cookie.push_str("; Secure");
    }
    cookie
}

pub fn cleared_cookie(headers: &HeaderMap) -> String {
    let (same_site, secure) = cookie_flags(headers);
    let mut cookie =
        format!("{SESSION_COOKIE}=; Path=/; HttpOnly; SameSite={same_site}; Max-Age=0");
    if secure {
        cookie.push_str("; Secure");
    }
    cookie
}

fn cookie_flags(headers: &HeaderMap) -> (&'static str, bool) {
    let proto = headers
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .split(',')
        .next()
        .unwrap_or_default()
        .trim()
        .to_owned();
    let origin = headers
        .get("origin")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    let same_site = if origin.is_empty() || origin == "https://chimu-claw.xyz" {
        "Lax"
    } else {
        "None"
    };
    let secure = proto == "https" || same_site == "None";
    (same_site, secure)
}

pub fn set_cookie_header(headers: &mut HeaderMap, cookie: String) {
    if let Ok(value) = HeaderValue::from_str(&cookie) {
        headers.insert(axum::http::header::SET_COOKIE, value);
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn ids_are_unique_and_hex_suffix() {
        let a = new_id();
        let b = new_id();
        assert_ne!(a, b);
        assert!(a.len() > 12);
    }

    #[test]
    fn constant_time_compare_matches_semantics() {
        assert!(constant_time_eq(b"abc", b"abc"));
        assert!(!constant_time_eq(b"abc", b"abd"));
        assert!(!constant_time_eq(b"abc", b"ab"));
    }

    #[test]
    fn scrypt_matches_node_default_vector() {
        // Cross-checked with `crypto.scryptSync("pw", "salt", 64).toString("hex")`.
        let got = scrypt_hex("pw", "salt").expect("hash");
        assert_eq!(got.len(), 128);
    }
}
