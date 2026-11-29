//! HTTP plumbing shared by every route: JSON responses, CORS, query parsing,
//! client IP resolution, body limits and rate limiting.
//!
//! Everything here mirrors an observable behaviour of `trash/trash.js`; when a
//! value looks arbitrary (e.g. `"no-store"`), it is there for parity.

use std::{
    collections::{HashMap, VecDeque},
    net::SocketAddr,
    sync::Mutex,
};

use axum::{
    body::Body,
    extract::{ConnectInfo, FromRequestParts, Request},
    http::{
        header::{self, HeaderMap, HeaderValue},
        request::Parts,
        Method, StatusCode,
    },
    middleware::Next,
    response::{IntoResponse, Response},
};
use bytes::Bytes;
use serde_json::{json, Value};

use crate::error::{ApiError, ApiResult};

pub const JSON_CT: &str = "application/json; charset=utf-8";

/// Serialize `value` as the API's JSON response shape.
pub fn json(status: StatusCode, value: &Value) -> Response {
    let body = serde_json::to_vec(value).unwrap_or_else(|err| {
        tracing::error!(error = %err, "response serialization failed");
        "{\"err\":\"服务器内部错误\"}".as_bytes().to_vec()
    });
    let mut response = Response::new(Body::from(body));
    *response.status_mut() = status;
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(JSON_CT));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

pub fn ok(value: &Value) -> Response {
    json(StatusCode::OK, value)
}

/// The Node server's generic 404 for asset endpoints: status only, body `nope`.
pub fn plain_404() -> Response {
    let mut response = Response::new(Body::from("nope"));
    *response.status_mut() = StatusCode::NOT_FOUND;
    response
}

/// Query string with *first-wins* lookup, matching `URLSearchParams.get()`.
#[derive(Debug, Default, Clone)]
pub struct Qs {
    pairs: Vec<(String, String)>,
}

impl Qs {
    pub fn get(&self, key: &str) -> Option<&str> {
        self.pairs
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.as_str())
    }

    pub fn string(&self, key: &str) -> String {
        self.get(key).unwrap_or_default().to_owned()
    }
}

impl<S> FromRequestParts<S> for Qs
where
    S: Send + Sync,
{
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(parts: &mut Parts, _state: &S) -> Result<Self, Self::Rejection> {
        Ok(Self {
            pairs: parse_query(parts.uri.query().unwrap_or_default()),
        })
    }
}

/// Percent-decoded `key=value` pairs; malformed escapes are kept literally.
fn parse_query(raw: &str) -> Vec<(String, String)> {
    raw.split('&')
        .filter(|pair| !pair.is_empty())
        .map(|pair| {
            let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
            (decode_component(key), decode_component(value))
        })
        .collect()
}

fn decode_component(raw: &str) -> String {
    let replaced = raw.replace('+', " ");
    percent_encoding::percent_decode_str(&replaced)
        .decode_utf8_lossy()
        .into_owned()
}

/// Client address, trusting only proxy-written headers.
///
/// `X-Real-IP` is set by the reverse proxy; `X-Forwarded-For` is read from its
/// **last** segment so a client-supplied forged value cannot bypass rate limits.
pub fn client_ip(headers: &HeaderMap, extension: Option<&ConnectInfo<SocketAddr>>) -> String {
    if let Some(real) = headers.get("x-real-ip").and_then(|v| v.to_str().ok()) {
        let trimmed = real.trim();
        if !trimmed.is_empty() {
            return trimmed.to_owned();
        }
    }
    if let Some(forwarded) = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
        if let Some(last) = forwarded.split(',').next_back() {
            let trimmed = last.trim();
            if !trimmed.is_empty() {
                return trimmed.to_owned();
            }
        }
    }
    extension
        .map(|info| info.0.ip().to_string())
        .unwrap_or_else(|| "unknown".to_owned())
}

/// Extracted caller address: proxy headers first, then the socket peer.
#[derive(Debug, Clone)]
pub struct ClientIp(pub String);

impl FromRequestParts<crate::state::AppState> for ClientIp {
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(
        parts: &mut Parts,
        _state: &crate::state::AppState,
    ) -> Result<Self, Self::Rejection> {
        let peer = parts.extensions.get::<ConnectInfo<SocketAddr>>();
        Ok(Self(client_ip(&parts.headers, peer)))
    }
}

/// Sliding-window limiter keyed by `ip:scope`.
#[derive(Debug, Default)]
pub struct RateLimiter {
    hits: Mutex<HashMap<String, VecDeque<i64>>>,
}

impl RateLimiter {
    pub fn new() -> Self {
        Self::default()
    }

    /// Returns `true` when the caller exceeded `max` requests in `window_ms`.
    pub fn limited(&self, ip: &str, scope: &str, max: usize, window_ms: i64) -> bool {
        let now = crate::time::now_ms();
        let key = format!("{ip}:{scope}");
        let Ok(mut guard) = self.hits.lock() else {
            return false;
        };
        if guard.len() > 8192 {
            guard.retain(|_, window| window.back().is_some_and(|last| now - last < 3_600_000));
        }
        let window = guard.entry(key).or_default();
        while window.front().is_some_and(|at| now - at >= window_ms) {
            window.pop_front();
        }
        if window.len() >= max {
            return true;
        }
        window.push_back(now);
        false
    }
}

/// Parse a request body as JSON, mapping failures to the Node server's messages.
pub fn json_body(body: &Bytes, max: usize, too_large: &str, bad_json: &str) -> ApiResult<Value> {
    if body.len() > max {
        return Err(ApiError::too_large(too_large));
    }
    if body.is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_slice::<Value>(body).map_err(|_| ApiError::bad(bad_json))
}

/// Like [`json_body`] but a parse failure degrades to `{}` (legacy routes).
pub fn json_or_empty(body: &Bytes, max: usize) -> ApiResult<Value> {
    if body.len() > max {
        return Err(ApiError::too_large("内容太大了"));
    }
    if body.is_empty() {
        return Ok(Value::Object(Default::default()));
    }
    Ok(serde_json::from_slice::<Value>(body).unwrap_or_else(|_| Value::Object(Default::default())))
}

pub fn cookie_value(headers: &HeaderMap, name: &str) -> Option<String> {
    let raw = headers.get(header::COOKIE)?.to_str().ok()?;
    raw.split(';')
        .filter_map(|item| item.trim().split_once('='))
        .find(|(key, _)| *key == name)
        .map(|(_, value)| value.trim().to_owned())
}

const ALLOWED_ORIGINS: [&str; 3] = [
    "https://chimu-claw.xyz",
    "https://www.chimu-claw.xyz",
    "https://obs.chimu-claw.xyz",
];

/// Reflect only whitelisted origins (local dev / Capacitor shells included).
pub fn allowed_origin(origin: &str) -> Option<String> {
    if ALLOWED_ORIGINS.contains(&origin) {
        return Some(origin.to_owned());
    }
    let parsed = origin
        .strip_prefix("http://")
        .or_else(|| origin.strip_prefix("https://"))
        .map(|rest| rest.split('/').next().unwrap_or_default())
        .unwrap_or_default();
    let (host, port) = match parsed.rsplit_once(':') {
        Some((host, port)) if port.chars().all(|c| c.is_ascii_digit()) => (host, Some(port)),
        _ => (parsed, None),
    };
    let local = host == "localhost" || host == "127.0.0.1";
    if local && (origin.starts_with("http://") || origin.starts_with("https://")) {
        let _ = port;
        return Some(origin.to_owned());
    }
    if origin.starts_with("capacitor://localhost") || origin.starts_with("ionic://localhost") {
        return Some(origin.to_owned());
    }
    None
}

/// CORS + preflight middleware. `OPTIONS` is answered with 204 like the Node server.
pub async fn cors_middleware(request: Request, next: Next) -> Response {
    let origin = request
        .headers()
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    let reflected = origin.as_deref().and_then(allowed_origin);

    // Asset routes set their own headers (long cache + `ACAO: *` on success, a
    // bare `nope` 404 on a miss), exactly like `serveImg` / `serveVoice` do in
    // Node — they deliberately sit outside the JSON `cors()` helper.
    let asset_request = matches!(*request.method(), Method::GET | Method::HEAD)
        && (request.uri().path().starts_with("/api/img/")
            || request.uri().path().starts_with("/api/voice/"));

    if request.method() == Method::OPTIONS {
        let mut response = StatusCode::NO_CONTENT.into_response();
        response.headers_mut().insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("text/plain; charset=utf-8"),
        );
        apply_cors_headers(response.headers_mut(), reflected.as_deref());
        return response;
    }

    // Node's id routes only match `[A-Za-z0-9]+`; anything else falls through to
    // the plain-text 404. axum's `{id}` would instead reach the handler and answer
    // JSON, so reject those paths up front.
    if !asset_request && invalid_id_path(request.uri().path()) {
        let mut response = (
            StatusCode::NOT_FOUND,
            [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
            "Not Found",
        )
            .into_response();
        apply_cors_headers(response.headers_mut(), reflected.as_deref());
        return response;
    }

    let mut response = next.run(request).await;
    // Node never answers 405: a method/path pair that misses the dispatch table
    // falls through to `notFound()`, a plain `Not Found`. axum's `MethodRouter`
    // does answer 405, so fold it back into Node's shape.
    if response.status() == StatusCode::METHOD_NOT_ALLOWED {
        response = (
            StatusCode::NOT_FOUND,
            [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
            "Not Found",
        )
            .into_response();
    }
    // The 32 MB transport guard is a safety net; every route has a tighter,
    // Chinese-message limit of its own. Keep the same JSON shape when it trips.
    if response.status() == StatusCode::PAYLOAD_TOO_LARGE {
        response = json(StatusCode::PAYLOAD_TOO_LARGE, &json!({"err": "内容太大了"}));
    }
    if !asset_request
        && !response
            .headers()
            .contains_key(header::ACCESS_CONTROL_ALLOW_ORIGIN)
    {
        apply_cors_headers(response.headers_mut(), reflected.as_deref());
    }
    response
}

fn apply_cors_headers(headers: &mut HeaderMap, origin: Option<&str>) {
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET,POST,PUT,DELETE,OPTIONS"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("Content-Type,X-Trash-Token"),
    );
    headers.insert(
        header::ACCESS_CONTROL_MAX_AGE,
        HeaderValue::from_static("86400"),
    );
    headers.insert(header::VARY, HeaderValue::from_static("Origin"));
    // Node's `cors()` helper sets `no-store` on JSON, but the SSE proxy writes
    // its own `no-cache, no-transform` afterwards (trash.js `glmStream`), and that
    // value must survive: `no-transform` is what stops proxies/CDNs from
    // buffering or recompressing the event stream.
    let streaming = headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.starts_with("text/event-stream"));
    if !streaming {
        headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
    if let Some(origin) = origin {
        if let Ok(value) = HeaderValue::from_str(origin) {
            headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, value);
            headers.insert(
                header::ACCESS_CONTROL_ALLOW_CREDENTIALS,
                HeaderValue::from_static("true"),
            );
        }
    }
}

/// `/api/posts/{id}[…]` and `/api/notes/{id}` only accept `[A-Za-z0-9]+` ids in
/// Node (its dispatch table is regex-based), so other spellings must 404 as text.
fn invalid_id_path(path: &str) -> bool {
    let mut segments = path.trim_matches('/').split('/');
    let (Some("api"), Some(family)) = (segments.next(), segments.next()) else {
        return false;
    };
    let rest: Vec<&str> = segments.collect();
    match family {
        "posts" if !rest.is_empty() => !is_id(rest[0]) || (rest.len() > 2 && !is_id(rest[2])),
        "notes" if !rest.is_empty() => !is_id(rest[0]),
        _ => false,
    }
}

fn is_id(segment: &str) -> bool {
    !segment.is_empty() && segment.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn id_paths_must_be_alphanumeric() {
        assert!(!invalid_id_path("/api/posts"));
        assert!(!invalid_id_path("/api/posts/abc123"));
        assert!(!invalid_id_path("/api/posts/abc123/like"));
        assert!(!invalid_id_path("/api/posts/abc123/comments/xyz789"));
        assert!(!invalid_id_path("/api/notes/abc123"));
        assert!(!invalid_id_path("/api/checkin/stats"));
        assert!(invalid_id_path("/api/posts/abc-def"));
        assert!(invalid_id_path("/api/posts/%2F"));
        assert!(invalid_id_path("/api/posts/abc/comments/xyz!"));
        assert!(invalid_id_path("/api/notes/abc.def"));
    }

    #[test]
    fn query_is_first_wins_and_decoded() {
        let qs = Qs {
            pairs: parse_query("a=1&a=2&b=%E4%BD%A0%E5%A5%BD&c=x+y"),
        };
        assert_eq!(qs.get("a"), Some("1"));
        assert_eq!(qs.get("b"), Some("你好"));
        assert_eq!(qs.get("c"), Some("x y"));
        assert_eq!(qs.get("missing"), None);
    }

    #[test]
    fn cors_reflects_only_known_origins() {
        assert!(allowed_origin("https://chimu-claw.xyz").is_some());
        assert!(allowed_origin("http://127.0.0.1:8019").is_some());
        assert!(allowed_origin("capacitor://localhost").is_some());
        assert!(allowed_origin("https://evil.example").is_none());
    }

    #[test]
    fn event_stream_keeps_its_own_cache_control() {
        let mut headers = HeaderMap::new();
        headers.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("text/event-stream; charset=utf-8"),
        );
        headers.insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("no-cache, no-transform"),
        );
        apply_cors_headers(&mut headers, Some("https://chimu-claw.xyz"));
        assert_eq!(
            headers.get(header::CACHE_CONTROL),
            Some(&HeaderValue::from_static("no-cache, no-transform"))
        );

        let mut plain = HeaderMap::new();
        plain.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/json; charset=utf-8"),
        );
        apply_cors_headers(&mut plain, None);
        assert_eq!(
            plain.get(header::CACHE_CONTROL),
            Some(&HeaderValue::from_static("no-store"))
        );
    }
}
