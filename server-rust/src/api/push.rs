//! Push devices and in-app notifications, ported 1:1 from `trash/trash.js`.
//!
//! Routes: `POST /api/push/devices`, `DELETE /api/push/devices`,
//! `GET /api/notifications`, `POST /api/notifications/read`.
//!
//! Shared data files keep the Node shapes: `push-devices.json`
//! (`{devices: {token: {...}}}`) and `notif-read.json` (`{marks: {name: ms}}`).

use std::collections::HashSet;

use axum::{
    extract::State,
    response::Response,
    routing::{get, post},
    Router,
};
use bytes::Bytes;
use serde_json::{json, Map, Value};

use crate::{
    auth::{self, Auth},
    error::{ApiError, ApiResult},
    http,
    state::AppState,
    time,
};

/// Node's `readJsonOrEmpty` default (`readBody(req)` limit).
const BODY_MAX: usize = 16 * 1024;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route(
            "/api/push/devices",
            post(register_device).delete(remove_device),
        )
        .route("/api/notifications", get(list_notifications))
        .route("/api/notifications/read", post(mark_read))
}

/* ----------------------------- Push devices ----------------------------- */

async fn register_device(
    State(state): State<AppState>,
    auth: Auth,
    body: Bytes,
) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    let body = read_json_or_empty(&body, BODY_MAX);

    let token = normalized_token(body.get("token"));
    if !valid_token(&token) {
        return Err(ApiError::bad("invalid APNs token"));
    }
    let Some(environment) = valid_environment(body.get("environment")) else {
        return Err(ApiError::bad("invalid APNs environment"));
    };
    let name = me.name.trim().to_owned();
    if name.is_empty() {
        return Err(ApiError::bad("invalid push account"));
    }
    let session = me.token.clone();
    if session.is_empty() {
        return Err(ApiError::bad("invalid push session"));
    }

    let now = time::now_ms();
    state.data.update("push-devices", |doc| {
        let mut next = normalize_push_state(doc);
        if let Some(devices) = next.get_mut("devices").and_then(Value::as_object_mut) {
            devices.insert(
                token.clone(),
                json!({
                    "token": token,
                    "uid": name,
                    "session": session,
                    "environment": environment,
                    "updated": number_value(now as f64),
                }),
            );
        }
        *doc = next;
    })?;

    Ok(http::ok(&json!({"ok": true})))
}

async fn remove_device(
    State(state): State<AppState>,
    auth: Auth,
    body: Bytes,
) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    let body = read_json_or_empty(&body, BODY_MAX);
    let token = normalized_token(body.get("token"));

    // Node compares the raw stored uid (`pushState.devices[value].uid === uid`),
    // before normalisation, so a non-string uid never matches.
    let current = state.data.get("push-devices");
    let owned = current
        .get("devices")
        .and_then(|devices| devices.get(token.as_str()))
        .and_then(|device| device.get("uid"))
        .and_then(Value::as_str)
        == Some(me.name.as_str());

    if owned {
        state.data.update("push-devices", |doc| {
            let mut next = normalize_push_state(doc);
            if let Some(devices) = next.get_mut("devices").and_then(Value::as_object_mut) {
                devices.remove(token.as_str());
            }
            *doc = next;
        })?;
    }

    Ok(http::ok(&json!({"ok": true})))
}

/// Rebuild `{devices}` from whatever is on disk, dropping corrupt entries and
/// keeping the newest `updated` per token (Node's `normalizePushState`).
pub(crate) fn normalize_push_state(doc: &Value) -> Value {
    let mut devices: Map<String, Value> = Map::new();
    if let Some(raw_devices) = doc.get("devices").and_then(Value::as_object) {
        for raw in raw_devices.values() {
            let Some(raw) = raw.as_object() else {
                continue;
            };
            let token = js_text(raw.get("token")).trim().to_ascii_lowercase();
            if !valid_token(&token) {
                continue;
            }
            let Some(uid) = raw.get("uid").filter(|value| js_truthy(Some(value))) else {
                continue;
            };
            let updated = raw
                .get("updated")
                .map(js_number)
                .filter(|value| value.is_finite())
                .unwrap_or(0.0);
            let existing_is_newer = devices
                .get(token.as_str())
                .and_then(|existing| existing.get("updated"))
                .map(js_number)
                .is_some_and(|existing| existing >= updated);
            if existing_is_newer {
                continue;
            }
            let environment = match raw.get("environment").and_then(Value::as_str) {
                Some("production") => "production",
                Some("sandbox") => "sandbox",
                _ => "production",
            };
            devices.insert(
                token.clone(),
                json!({
                    "token": token,
                    "uid": js_id(Some(uid)),
                    "session": js_text(raw.get("session")),
                    "environment": environment,
                    "updated": number_value(updated),
                }),
            );
        }
    }
    json!({"devices": devices})
}

fn normalized_token(value: Option<&Value>) -> String {
    js_text(value).trim().to_ascii_lowercase()
}

/// `/^[a-f0-9]{64}$/i`
fn valid_token(token: &str) -> bool {
    token.len() == 64 && token.chars().all(|c| c.is_ascii_hexdigit())
}

fn valid_environment(value: Option<&Value>) -> Option<&'static str> {
    match value.and_then(Value::as_str) {
        Some("production") => Some("production"),
        Some("sandbox") => Some("sandbox"),
        _ => None,
    }
}

/* ----------------------------- Notifications ---------------------------- */

async fn list_notifications(State(state): State<AppState>, auth: Auth) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    let name = me.name.as_str();

    let last_read = state
        .data
        .get("notif-read")
        .get("marks")
        .and_then(|marks| marks.get(name))
        .map(js_number)
        .filter(|value| value.is_finite())
        .unwrap_or(0.0);

    let posts = state.data.get("posts");
    // (sort ts, unread flag, payload) so the final ordering matches Node's
    // stable `sort((a, b) => b.ts - a.ts)`.
    let mut entries: Vec<(f64, bool, Value)> = Vec::new();

    if let Some(posts) = posts.as_array() {
        for post in posts {
            let post_id = post.get("id").cloned().unwrap_or(Value::Null);
            let post_owner = post.get("uid").and_then(Value::as_str).unwrap_or_default();
            let post_text = utf16_slice(&js_text(post.get("text")), 40);

            if let Some(comments) = post.get("comments").and_then(Value::as_array) {
                let mut my_cids: HashSet<String> = HashSet::new();
                for comment in comments {
                    if comment.get("uid").and_then(Value::as_str) == Some(name) {
                        my_cids.insert(js_id(comment.get("id")));
                    }
                }
                for comment in comments {
                    if comment.get("uid").and_then(Value::as_str) == Some(name) {
                        continue;
                    }
                    let is_reply = comment
                        .get("reply")
                        .and_then(|reply| reply.get("id"))
                        .map(|id| my_cids.contains(&js_id(Some(id))))
                        .unwrap_or(false);
                    let kind = if is_reply {
                        "reply"
                    } else if post_owner == name {
                        "comment"
                    } else {
                        continue;
                    };

                    let anon = comment
                        .get("anon")
                        .is_some_and(|value| js_truthy(Some(value)));
                    let ts = comment
                        .get("ts")
                        .map(js_number)
                        .filter(|value| value.is_finite());
                    let unread = ts.is_some_and(|ts| ts > last_read);

                    let mut entry = Map::new();
                    entry.insert(
                        "id".to_owned(),
                        json!(format!(
                            "{}-{}",
                            js_id(Some(&post_id)),
                            js_id(comment.get("id"))
                        )),
                    );
                    entry.insert("postId".to_owned(), post_id.clone());
                    entry.insert("type".to_owned(), json!(kind));
                    let nick = if anon {
                        comment.get("nick")
                    } else {
                        comment.get("uid")
                    };
                    if let Some(nick) = nick {
                        entry.insert("nick".to_owned(), nick.clone());
                    }
                    entry.insert("anon".to_owned(), Value::Bool(anon));
                    if let Some(text) = comment.get("text") {
                        entry.insert("text".to_owned(), text.clone());
                    }
                    entry.insert("postText".to_owned(), json!(post_text));
                    if let Some(ts) = comment.get("ts") {
                        entry.insert("ts".to_owned(), ts.clone());
                    }
                    entry.insert("unread".to_owned(), Value::Bool(unread));
                    entries.push((ts.unwrap_or(0.0), unread, Value::Object(entry)));
                }
            }

            // Likes only notify the author of the post.
            if post_owner == name {
                let like_ts = post.get("likeTs").filter(|value| js_truthy(Some(value)));
                if let Some(like_ts) = like_ts {
                    if let Some(likers) = post.get("likers").and_then(Value::as_array) {
                        for liker in likers {
                            let liker_name = js_id(Some(liker));
                            if liker_name == name {
                                continue;
                            }
                            let Some(ts) = like_ts
                                .get(liker_name.as_str())
                                .map(js_number)
                                .filter(|value| *value != 0.0 && value.is_finite())
                            else {
                                continue;
                            };
                            let unread = ts > last_read;
                            let mut entry = Map::new();
                            entry.insert(
                                "id".to_owned(),
                                json!(format!("{}-like-{}", js_id(Some(&post_id)), liker_name)),
                            );
                            entry.insert("postId".to_owned(), post_id.clone());
                            entry.insert("type".to_owned(), json!("like"));
                            entry.insert("nick".to_owned(), json!(liker_name));
                            entry.insert("anon".to_owned(), Value::Bool(false));
                            entry.insert("text".to_owned(), json!(""));
                            entry.insert("postText".to_owned(), json!(post_text));
                            entry.insert("ts".to_owned(), json!(ts));
                            entry.insert("unread".to_owned(), Value::Bool(unread));
                            entries.push((ts, unread, Value::Object(entry)));
                        }
                    }
                }
            }
        }
    }

    entries.sort_by(|left, right| {
        right
            .0
            .partial_cmp(&left.0)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let total = entries.len();
    let unread = entries.iter().filter(|(_, unread, _)| *unread).count();
    let notifications: Vec<Value> = entries
        .into_iter()
        .take(30)
        .map(|(_, _, payload)| payload)
        .collect();

    Ok(http::ok(&json!({
        "notifications": notifications,
        "unread": unread,
        "total": total,
    })))
}

async fn mark_read(State(state): State<AppState>, auth: Auth) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    let name = me.name.clone();
    let now = time::now_ms();

    state.data.update("notif-read", |doc| {
        if !doc.is_object() {
            *doc = json!({});
        }
        if !doc.get("marks").is_some_and(Value::is_object) {
            doc["marks"] = json!({});
        }
        if let Some(marks) = doc.get_mut("marks").and_then(Value::as_object_mut) {
            marks.insert(name.clone(), json!(now));
        }
    })?;

    Ok(http::ok(&json!({"ok": true})))
}

/* -------------------------------- Helpers -------------------------------- */

fn read_json_or_empty(body: &Bytes, max: usize) -> Value {
    if body.len() > max {
        return Value::Null;
    }
    if body.is_empty() {
        return json!({});
    }
    serde_json::from_slice(body).unwrap_or_else(|_| json!({}))
}

fn js_len(text: &str) -> usize {
    text.encode_utf16().count()
}

/// JS `String.prototype.slice(0, max)` on UTF-16 code units.
fn utf16_slice(text: &str, max: usize) -> String {
    if js_len(text) <= max {
        return text.to_owned();
    }
    let mut used = 0;
    let mut out = String::new();
    for character in text.chars() {
        let width = character.len_utf16();
        if used + width > max {
            break;
        }
        used += width;
        out.push(character);
    }
    out
}

fn js_truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(value)) => *value,
        Some(Value::Number(number)) => number.as_f64().is_some_and(|value| value != 0.0),
        Some(Value::String(text)) => !text.is_empty(),
        Some(Value::Array(_)) | Some(Value::Object(_)) => true,
    }
}

/// `String(value || '')`.
fn js_text(value: Option<&Value>) -> String {
    if !js_truthy(value) {
        return String::new();
    }
    match value {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Number(number)) => number.to_string(),
        Some(Value::Bool(value)) => value.to_string(),
        _ => String::new(),
    }
}

/// Plain `String(value)` for id concatenation (`undefined`/`null` included).
fn js_id(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Number(number)) => number.to_string(),
        Some(Value::Bool(value)) => value.to_string(),
        Some(Value::Null) => "null".to_owned(),
        None => "undefined".to_owned(),
        Some(Value::Array(_)) | Some(Value::Object(_)) => String::new(),
    }
}

fn js_number(value: &Value) -> f64 {
    match value {
        Value::Null => 0.0,
        Value::Bool(true) => 1.0,
        Value::Bool(false) => 0.0,
        Value::Number(number) => number.as_f64().unwrap_or(f64::NAN),
        Value::String(text) => {
            let trimmed = text.trim();
            if trimmed.is_empty() {
                0.0
            } else {
                trimmed.parse::<f64>().unwrap_or(f64::NAN)
            }
        }
        Value::Array(items) => match items.len() {
            0 => 0.0,
            1 => items.first().map(js_number).unwrap_or(f64::NAN),
            _ => f64::NAN,
        },
        Value::Object(_) => f64::NAN,
    }
}

fn number_value(value: f64) -> Value {
    if !value.is_finite() {
        return Value::Null;
    }
    if value.fract() == 0.0 && value.abs() < 9_007_199_254_740_992.0 {
        return Value::from(value as i64);
    }
    serde_json::Number::from_f64(value)
        .map(Value::Number)
        .unwrap_or(Value::Null)
}

/* --------------------------------- Tests -------------------------------- */

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::Body,
        http::{header, Method, Request, StatusCode},
    };
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    use crate::{
        config::{ApnsConfig, Config},
        state::AppState,
        store::DataStore,
    };

    type TestResult = Result<(), Box<dyn std::error::Error>>;

    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_nanos())
            .unwrap_or(0);
        std::env::temp_dir().join(format!("citro-push-{tag}-{}-{nanos}", std::process::id()))
    }

    fn state_with(tag: &str) -> Result<AppState, Box<dyn std::error::Error>> {
        let dir = temp_dir(tag);
        std::fs::create_dir_all(&dir)?;
        let data = DataStore::open(&dir)?;
        let cfg = Config {
            host: "127.0.0.1".to_owned(),
            port: 0,
            data_dir: dir,
            glm_api_key: String::new(),
            glm_model: "glm-5.3-flash".to_owned(),
            showapi_key: String::new(),
            apns: ApnsConfig {
                team_id: String::new(),
                key_id: String::new(),
                bundle_id: "com.chimu.crew".to_owned(),
                key_file: String::new(),
                key_b64: String::new(),
            },
        };
        Ok(AppState::new(cfg, data))
    }

    fn seed_sessions(
        state: &AppState,
        users: &[(&str, &str)],
    ) -> Result<(), Box<dyn std::error::Error>> {
        let mut tokens = Map::new();
        for (name, token) in users {
            tokens.insert(
                (*token).to_owned(),
                json!({"name": name, "exp": time::now_ms() + 3_600_000}),
            );
        }
        state.data.put("sessions", json!({"tokens": tokens}))?;
        Ok(())
    }

    fn request(
        method: Method,
        uri: &str,
        token: Option<&str>,
        body: Option<Value>,
    ) -> Result<Request<Body>, Box<dyn std::error::Error>> {
        let mut builder = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::CONTENT_TYPE, "application/json");
        if let Some(token) = token {
            builder = builder.header("x-trash-token", token);
        }
        let body = match body {
            Some(value) => Body::from(serde_json::to_vec(&value)?),
            None => Body::empty(),
        };
        Ok(builder.body(body)?)
    }

    async fn send(
        state: &AppState,
        request: Request<Body>,
    ) -> Result<Response, Box<dyn std::error::Error>> {
        Ok(crate::api::router()
            .with_state(state.clone())
            .oneshot(request)
            .await?)
    }

    async fn read_json(response: Response) -> Result<Value, Box<dyn std::error::Error>> {
        let bytes = response.into_body().collect().await?.to_bytes();
        Ok(serde_json::from_slice(&bytes)?)
    }

    #[tokio::test]
    async fn push_devices_require_auth() -> TestResult {
        let state = state_with("auth")?;
        let token = "A".repeat(64);
        let body = json!({"token": token, "environment": "sandbox"});
        let response = send(
            &state,
            request(Method::POST, "/api/push/devices", None, Some(body))?,
        )
        .await?;
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(
            read_json(response).await?,
            json!({"err": "请先登录后再操作"})
        );

        let response = send(
            &state,
            request(Method::GET, "/api/notifications", None, None)?,
        )
        .await?;
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(
            read_json(response).await?,
            json!({"err": "请先登录后再操作"})
        );
        Ok(())
    }

    #[tokio::test]
    async fn push_device_register_and_delete() -> TestResult {
        let state = state_with("device")?;
        let alice_token = "a".repeat(64);
        let bob_token = "b".repeat(64);
        seed_sessions(&state, &[("alice", &alice_token), ("bob", &bob_token)])?;

        let apns = "AB".repeat(32);
        let normalized = apns.to_ascii_lowercase();
        let body = json!({"token": apns, "environment": "sandbox", "session": "ignored"});
        let response = send(
            &state,
            request(
                Method::POST,
                "/api/push/devices",
                Some(&alice_token),
                Some(body),
            )?,
        )
        .await?;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(read_json(response).await?, json!({"ok": true}));

        let stored = state.data.get("push-devices");
        let device = stored
            .get("devices")
            .and_then(|devices| devices.get(normalized.as_str()))
            .ok_or("device not stored")?;
        assert_eq!(device["token"], json!(normalized));
        assert_eq!(device["uid"], json!("alice"));
        assert_eq!(device["session"], json!(alice_token));
        assert_eq!(device["environment"], json!("sandbox"));
        assert!(device["updated"].as_i64().is_some_and(|value| value > 0));

        // Another account cannot delete the device.
        let response = send(
            &state,
            request(
                Method::DELETE,
                "/api/push/devices",
                Some(&bob_token),
                Some(json!({"token": normalized})),
            )?,
        )
        .await?;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(read_json(response).await?, json!({"ok": true}));
        assert!(state
            .data
            .get("push-devices")
            .get("devices")
            .and_then(|devices| devices.get(normalized.as_str()))
            .is_some());

        // The owner can.
        let response = send(
            &state,
            request(
                Method::DELETE,
                "/api/push/devices",
                Some(&alice_token),
                Some(json!({"token": normalized})),
            )?,
        )
        .await?;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(read_json(response).await?, json!({"ok": true}));
        assert!(state
            .data
            .get("push-devices")
            .get("devices")
            .and_then(|devices| devices.get(normalized.as_str()))
            .is_none());
        Ok(())
    }

    #[tokio::test]
    async fn push_device_validation_messages() -> TestResult {
        let state = state_with("validation")?;
        let alice_token = "c".repeat(64);
        seed_sessions(&state, &[("alice", &alice_token)])?;

        let response = send(
            &state,
            request(
                Method::POST,
                "/api/push/devices",
                Some(&alice_token),
                Some(json!({"token": "not-a-token", "environment": "sandbox"})),
            )?,
        )
        .await?;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        assert_eq!(
            read_json(response).await?,
            json!({"err": "invalid APNs token"})
        );

        let response = send(
            &state,
            request(
                Method::POST,
                "/api/push/devices",
                Some(&alice_token),
                Some(json!({"token": "D".repeat(64), "environment": "staging"})),
            )?,
        )
        .await?;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        assert_eq!(
            read_json(response).await?,
            json!({"err": "invalid APNs environment"})
        );
        Ok(())
    }

    #[tokio::test]
    async fn notifications_list_and_mark_read() -> TestResult {
        let state = state_with("notifications")?;
        let alice_token = "d".repeat(64);
        seed_sessions(&state, &[("alice", &alice_token)])?;

        let posts = json!([
            {
                "id": "p1",
                "uid": "bob",
                "text": "今天一起打瓦吗",
                "likers": [],
                "likeTs": {},
                "comments": [
                    {"id": "c1", "uid": "carol", "text": "来", "ts": 1_000}
                ]
            },
            {
                "id": "p2",
                "uid": "alice",
                "text": "上分",
                "likers": ["carol"],
                "likeTs": {"carol": 2_000},
                "comments": [
                    {"id": "c2", "uid": "dave", "nick": "阿呆", "text": "冲", "ts": 3_000, "anon": true}
                ]
            },
            {
                "id": "p3",
                "uid": "bob",
                "text": "练习",
                "likers": [],
                "likeTs": {},
                "comments": [
                    {"id": "c0", "uid": "alice", "text": "好", "ts": 1_500},
                    {"id": "c4", "uid": "dave", "text": "+1", "ts": 4_000, "reply": {"id": "c0"}}
                ]
            }
        ]);
        state.data.put("posts", posts)?;

        let response = send(
            &state,
            request(Method::GET, "/api/notifications", Some(&alice_token), None)?,
        )
        .await?;
        assert_eq!(response.status(), StatusCode::OK);
        let payload = read_json(response).await?;
        // p1 has no notification for alice (someone else's post, no reply);
        // p2 contributes a comment and a like; p3 contributes the reply.
        assert_eq!(payload["total"].as_i64(), Some(3));
        assert_eq!(payload["unread"].as_i64(), Some(3));
        let list = payload["notifications"].as_array().ok_or("missing list")?;
        assert_eq!(list.len(), 3);
        assert_eq!(list[0]["type"], json!("reply"));
        assert_eq!(list[0]["id"], json!("p3-c4"));
        assert_eq!(list[0]["postText"], json!("练习"));
        assert_eq!(list[0]["nick"], json!("dave"));
        assert_eq!(list[0]["unread"], json!(true));

        let types: Vec<&str> = list
            .iter()
            .filter_map(|item| item["type"].as_str())
            .collect();
        assert!(types.contains(&"comment"));
        assert!(types.contains(&"like"));

        let response = send(
            &state,
            request(
                Method::POST,
                "/api/notifications/read",
                Some(&alice_token),
                None,
            )?,
        )
        .await?;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(read_json(response).await?, json!({"ok": true}));
        assert!(state
            .data
            .get("notif-read")
            .get("marks")
            .and_then(|marks| marks.get("alice"))
            .and_then(Value::as_i64)
            .is_some_and(|value| value > 0));

        let response = send(
            &state,
            request(Method::GET, "/api/notifications", Some(&alice_token), None)?,
        )
        .await?;
        let payload = read_json(response).await?;
        assert_eq!(payload["unread"].as_i64(), Some(0));
        assert_eq!(payload["total"].as_i64(), Some(3));
        Ok(())
    }
}
