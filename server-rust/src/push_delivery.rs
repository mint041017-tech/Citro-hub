//! APNs delivery and community-push fan-out.
//!
//! Ported from `trash/apns.js` (ES256 provider token + HTTP/2 request) and the
//! `queueCommunityPush` / `interactionPayload` / `notificationTargets` /
//! `devicesForUser` / `applyApnsStatus` half of `trash/push-notifications.js`.
//!
//! Delivery is best effort and never blocks a request: `queue` spawns a task, and
//! every failure is logged at `warn` level exactly where Node would `console.error`.

use std::{
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use base64::Engine as _;
use p256::{
    ecdsa::{signature::hazmat::PrehashSigner, Signature, SigningKey},
    pkcs8::DecodePrivateKey,
    SecretKey,
};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use crate::{api::push, config::ApnsConfig, state::AppState, time};

/// APNs accepts a provider token for an hour; Node refreshes at 30 minutes.
const TOKEN_TTL_SECS: i64 = 1800;
const APNS_TIMEOUT: Duration = Duration::from_secs(5);
const THREAD_ID: &str = "citro-community";

/// One community interaction that may fan out to several devices.
pub(crate) struct CommunityPush {
    pub kind: PushKind,
    pub actor: String,
    pub owner: String,
    pub reply_to: Option<String>,
    pub nick: String,
    pub text: String,
    pub post_text: String,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum PushKind {
    Like,
    Comment,
}

/// Fire-and-forget fan-out, matching Node's `queueCommunityPush`.
pub(crate) fn queue(state: &AppState, job: CommunityPush) {
    if !state.cfg.apns.enabled() {
        return;
    }
    let state = state.clone();
    tokio::spawn(async move { deliver(&state, job).await });
}

async fn deliver(state: &AppState, job: CommunityPush) {
    let devices = push::normalize_push_state(&state.data.get("push-devices"));
    let sessions = state.data.get("sessions");
    let now = time::now_ms();

    for target in notification_targets(&job.owner, job.reply_to.as_deref(), &job.actor) {
        let kind = match job.kind {
            PushKind::Like => "like",
            PushKind::Comment => {
                if job.reply_to.as_deref() == Some(target.as_str()) {
                    "reply"
                } else {
                    "comment"
                }
            }
        };
        let payload = interaction_payload(kind, &job.nick, &job.text, &job.post_text);

        for device in devices_for_user(&devices, &target, &sessions, now) {
            match send_apns(state, &device.token, &device.environment, &payload).await {
                ApnsOutcome::Skipped(reason) => {
                    tracing::warn!(target: "apns", reason = %reason, "skipped");
                }
                ApnsOutcome::Status(status) => {
                    if status == 410 {
                        if let Some(next) = apply_apns_status(
                            &devices,
                            &device.token,
                            410,
                            Some(&device.uid),
                            Some(&device.environment),
                            Some(device.updated),
                        ) {
                            if let Err(err) = state.data.put("push-devices", next) {
                                tracing::warn!(target: "apns", error = %err, "persist failed");
                            }
                        }
                    } else if status >= 400 {
                        tracing::warn!(target: "apns", status, "HTTP error");
                    }
                }
                ApnsOutcome::Error(message) => {
                    tracing::warn!(target: "apns", error = %message, "delivery failed");
                }
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ApnsOutcome {
    Skipped(String),
    Status(u16),
    Error(String),
}

/// One device that may receive a notification.
#[derive(Debug, Clone, PartialEq, Eq)]
struct PushDevice {
    token: String,
    uid: String,
    environment: String,
    updated: i64,
}

/// Send one alert payload to one token, mirroring `sendApns` in `apns.js`.
async fn send_apns(
    state: &AppState,
    token: &str,
    environment: &str,
    payload: &Value,
) -> ApnsOutcome {
    let config = &state.cfg.apns;
    if config.team_id.is_empty()
        || config.key_id.is_empty()
        || config.bundle_id.is_empty()
        || private_key(config).is_empty()
    {
        return ApnsOutcome::Skipped("APNs is not configured".to_owned());
    }

    let bearer = match provider_token(config) {
        Ok(token) => token,
        Err(reason) => return ApnsOutcome::Skipped(reason),
    };
    let host = if environment == "sandbox" {
        "api.sandbox.push.apple.com"
    } else {
        "api.push.apple.com"
    };

    let request = state
        .http
        .post(format!("https://{host}/3/device/{token}"))
        .version(reqwest::Version::HTTP_2)
        .header(reqwest::header::AUTHORIZATION, format!("bearer {bearer}"))
        .header("apns-topic", &config.bundle_id)
        .header("apns-push-type", "alert")
        .header("apns-priority", "10")
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .body(payload.to_string())
        .timeout(APNS_TIMEOUT);

    match request.send().await {
        Ok(response) => ApnsOutcome::Status(response.status().as_u16()),
        Err(err) if err.is_timeout() => ApnsOutcome::Error("APNs request timed out".to_owned()),
        Err(err) => ApnsOutcome::Error(err.to_string()),
    }
}

/// 30-minute provider-token cache, matching the module-level cache in `apns.js`.
static TOKEN_CACHE: Mutex<Option<(String, i64)>> = Mutex::new(None);

fn provider_token(config: &ApnsConfig) -> Result<String, String> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs() as i64)
        .unwrap_or(0);
    {
        let cached = TOKEN_CACHE
            .lock()
            .map_err(|_| "APNs token cache poisoned".to_owned())?;
        if let Some((token, issued_at)) = cached.as_ref() {
            if now - issued_at < TOKEN_TTL_SECS {
                return Ok(token.clone());
            }
        }
    }

    let pem = private_key(config);
    let token = sign_token(config, &pem, now)?;
    if let Ok(mut cached) = TOKEN_CACHE.lock() {
        *cached = Some((token.clone(), now));
    }
    Ok(token)
}

fn private_key(config: &ApnsConfig) -> String {
    if !config.key_file.is_empty() {
        return std::fs::read_to_string(&config.key_file).unwrap_or_default();
    }
    if !config.key_b64.is_empty() {
        return base64::engine::general_purpose::STANDARD
            .decode(config.key_b64.trim())
            .ok()
            .and_then(|bytes| String::from_utf8(bytes).ok())
            .unwrap_or_default();
    }
    String::new()
}

/// `{alg,kid}.{iss,iat}` signed with ES256 in the fixed-width JOSE form.
fn sign_token(config: &ApnsConfig, pem: &str, now: i64) -> Result<String, String> {
    let header = format!(
        "{{\"alg\":\"ES256\",\"kid\":{}}}",
        serde_json::to_string(&config.key_id).map_err(|err| err.to_string())?
    );
    let claims = format!(
        "{{\"iss\":{},\"iat\":{now}}}",
        serde_json::to_string(&config.team_id).map_err(|err| err.to_string())?
    );
    let signing_input = format!(
        "{}.{}",
        b64url(header.as_bytes()),
        b64url(claims.as_bytes())
    );

    let secret =
        SecretKey::from_pkcs8_pem(pem).map_err(|err| format!("APNs private key invalid: {err}"))?;
    let signing_key = SigningKey::from(secret);
    let digest = Sha256::digest(signing_input.as_bytes());
    let signature: Signature = signing_key
        .sign_prehash(&digest[..])
        .map_err(|err| format!("APNs signing failed: {err}"))?;

    Ok(format!("{signing_input}.{}", b64url(&signature.to_bytes())))
}

fn b64url(raw: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(raw)
}

/// Unique, trimmed targets: the post owner plus the replied-to author, minus the actor.
fn notification_targets(owner: &str, reply_to: Option<&str>, actor: &str) -> Vec<String> {
    let mut targets: Vec<String> = Vec::new();
    for candidate in [owner, reply_to.unwrap_or("")] {
        let value = candidate.trim();
        if value.is_empty() || value == actor.trim() {
            continue;
        }
        if !targets.iter().any(|existing| existing == value) {
            targets.push(value.to_owned());
        }
    }
    targets
}

/// Live devices for `uid`: token must be bound to a session that still owns the name.
fn devices_for_user(state: &Value, uid: &str, sessions: &Value, now: i64) -> Vec<PushDevice> {
    let mut devices: Vec<PushDevice> = Vec::new();
    let Some(entries) = state.get("devices").and_then(Value::as_object) else {
        return devices;
    };
    let Some(tokens) = sessions.get("tokens").and_then(Value::as_object) else {
        return devices;
    };

    for device in entries.values() {
        let Some(token) = device.get("token").and_then(Value::as_str) else {
            continue;
        };
        if device.get("uid").and_then(Value::as_str) != Some(uid) || !valid_token(token) {
            continue;
        }
        let Some(session) = device
            .get("session")
            .and_then(Value::as_str)
            .and_then(|key| tokens.get(key))
        else {
            continue;
        };
        if session.get("name").and_then(Value::as_str) != Some(uid) {
            continue;
        }
        let exp = session.get("exp").and_then(Value::as_i64).unwrap_or(0);
        if exp < now {
            continue;
        }
        devices.push(PushDevice {
            token: token.to_owned(),
            uid: uid.to_owned(),
            environment: match device.get("environment").and_then(Value::as_str) {
                Some("sandbox") => "sandbox".to_owned(),
                _ => "production".to_owned(),
            },
            updated: device.get("updated").and_then(Value::as_i64).unwrap_or(0),
        });
    }

    devices.sort_by(|left, right| left.token.cmp(&right.token));
    devices
}

/// Drop a device only when APNs reports 410 and the stored record is unchanged.
fn apply_apns_status(
    state: &Value,
    token: &str,
    status: u16,
    expected_uid: Option<&str>,
    expected_environment: Option<&str>,
    expected_updated: Option<i64>,
) -> Option<Value> {
    if status != 410 {
        return None;
    }
    let mut next = push::normalize_push_state(state);
    let devices = next.get_mut("devices")?.as_object_mut()?;
    let current = devices.get(token)?;
    if let Some(uid) = expected_uid {
        let same_uid = current.get("uid").and_then(Value::as_str) == Some(uid);
        let same_env = current.get("environment").and_then(Value::as_str) == expected_environment;
        let same_updated = current.get("updated").and_then(Value::as_i64) == expected_updated;
        if !same_uid || !same_env || !same_updated {
            return None;
        }
    }
    devices.remove(token);
    Some(next)
}

fn valid_token(token: &str) -> bool {
    token.len() == 64 && token.bytes().all(|byte| byte.is_ascii_hexdigit())
}

/// Collapse runs of spaces and clip to `max` UTF-16 units, like `push-notifications.js`.
fn truncate(text: &str, max: usize) -> String {
    let collapsed = text
        .split(' ')
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let value = collapsed.trim();
    if utf16_len(value) > max {
        format!("{}…", utf16_slice(value, max))
    } else {
        value.to_owned()
    }
}

fn interaction_payload(kind: &str, nick: &str, text: &str, post_text: &str) -> Value {
    let name = {
        let clipped = truncate(nick, 24);
        if clipped.is_empty() {
            "有人".to_owned()
        } else {
            clipped
        }
    };
    let subtitle = truncate(post_text, 40);

    let (title, body) = match kind {
        "reply" => (
            format!("{name} 回复了你"),
            non_empty(truncate(text, 60), "给你发来了回复"),
        ),
        "comment" => (
            format!("{name} 评论了你的动态"),
            non_empty(truncate(text, 60), "给你写了评论"),
        ),
        "like" => (
            format!("{name} 赞了你的动态"),
            non_empty(truncate(text, 60), "送了你一个赞"),
        ),
        other => {
            tracing::warn!(target: "apns", kind = other, "unsupported notification type");
            (
                format!("{name} 评论了你的动态"),
                non_empty(truncate(text, 60), "给你写了评论"),
            )
        }
    };

    let mut alert = Map::new();
    alert.insert("title".to_owned(), json!(title));
    alert.insert("body".to_owned(), json!(body));
    if !subtitle.is_empty() {
        alert.insert("subtitle".to_owned(), json!(subtitle));
    }

    json!({
        "aps": {
            "alert": Value::Object(alert),
            "sound": "default",
            "thread-id": THREAD_ID,
        }
    })
}

fn non_empty(value: String, fallback: &str) -> String {
    if value.is_empty() {
        fallback.to_owned()
    } else {
        value
    }
}

fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

fn utf16_slice(text: &str, max: usize) -> String {
    let mut used = 0usize;
    let mut out = String::new();
    for ch in text.chars() {
        let width = ch.len_utf16();
        if used + width > max {
            break;
        }
        used += width;
        out.push(ch);
    }
    out
}

#[cfg(test)]
mod tests {
    use p256::{
        ecdsa::{signature::hazmat::PrehashVerifier, VerifyingKey},
        pkcs8::{EncodePrivateKey, LineEnding},
    };

    use super::*;

    fn configured() -> Result<ApnsConfig, String> {
        /* Deterministic key so the encoded token is stable across runs. */
        let secret = SecretKey::from_slice(&[7u8; 32]).map_err(|err| err.to_string())?;
        let pem = secret
            .to_pkcs8_pem(LineEnding::LF)
            .map_err(|err| err.to_string())?;
        Ok(ApnsConfig {
            team_id: "TEAM123456".to_owned(),
            key_id: "KEY1234567".to_owned(),
            bundle_id: "com.chimu.crew".to_owned(),
            key_file: String::new(),
            key_b64: base64::engine::general_purpose::STANDARD.encode(pem.as_bytes()),
        })
    }

    fn decode(segment: &str) -> Result<String, String> {
        let raw = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .decode(segment)
            .map_err(|err| err.to_string())?;
        String::from_utf8(raw).map_err(|err| err.to_string())
    }

    #[test]
    fn token_is_es256_with_p1363_signature() -> Result<(), String> {
        let config = configured()?;
        let now = 1_800_000_000;
        let token = sign_token(&config, &private_key(&config), now)?;
        let parts: Vec<&str> = token.split('.').collect();
        assert_eq!(parts.len(), 3);

        assert_eq!(decode(parts[0])?, r#"{"alg":"ES256","kid":"KEY1234567"}"#);
        assert_eq!(
            decode(parts[1])?,
            r#"{"iss":"TEAM123456","iat":1800000000}"#
        );

        let signature_bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .decode(parts[2])
            .map_err(|err| err.to_string())?;
        assert_eq!(signature_bytes.len(), 64, "JOSE needs r||s, not DER");

        let pem = private_key(&config);
        let public = SecretKey::from_pkcs8_pem(&pem)
            .map_err(|err| err.to_string())?
            .public_key();
        let digest = Sha256::digest(format!("{}.{}", parts[0], parts[1]).as_bytes());
        let signature = Signature::from_slice(&signature_bytes).map_err(|err| err.to_string())?;
        VerifyingKey::from(&public)
            .verify_prehash(&digest[..], &signature)
            .map_err(|err| err.to_string())
    }

    #[test]
    fn payload_matches_node_titles_and_fallbacks() {
        let reply = interaction_payload("reply", "小木", "谢谢你呀", "今天好累");
        assert_eq!(reply["aps"]["alert"]["title"], json!("小木 回复了你"));
        assert_eq!(reply["aps"]["alert"]["body"], json!("谢谢你呀"));
        assert_eq!(reply["aps"]["alert"]["subtitle"], json!("今天好累"));
        assert_eq!(reply["aps"]["sound"], json!("default"));
        assert_eq!(reply["aps"]["thread-id"], json!("citro-community"));

        let like = interaction_payload("like", "小木", "", "");
        assert_eq!(like["aps"]["alert"]["body"], json!("送了你一个赞"));
        assert!(like["aps"]["alert"].get("subtitle").is_none());

        let long = interaction_payload("comment", "", &"好".repeat(80), "");
        assert_eq!(long["aps"]["alert"]["title"], json!("有人 评论了你的动态"));
        assert_eq!(
            long["aps"]["alert"]["body"],
            json!(format!("{}…", "好".repeat(60)))
        );
    }

    #[test]
    fn truncate_collapses_spaces_and_keeps_ascii_words() {
        assert_eq!(truncate("  a   b  ", 10), "a b");
        assert_eq!(truncate("abcdefgh", 4), "abcd…");
        assert_eq!(utf16_len("😀"), 2);
        assert_eq!(utf16_slice("😀😀", 3), "😀");
    }

    #[test]
    fn targets_are_unique_and_skip_the_actor() {
        assert_eq!(
            notification_targets("alice", Some("bob"), "carol"),
            vec!["alice".to_owned(), "bob".to_owned()]
        );
        assert_eq!(
            notification_targets("alice", Some("alice"), "bob"),
            vec!["alice".to_owned()]
        );
        assert_eq!(
            notification_targets("bob", Some("carol"), "bob"),
            vec!["carol".to_owned()]
        );
        assert!(notification_targets("", None, "bob").is_empty());
    }

    #[test]
    fn devices_require_a_live_matching_session() {
        let token = "a".repeat(64);
        let now = time::now_ms();
        let state = json!({
            "devices": {
                token.clone(): {
                    "token": token.clone(),
                    "uid": "alice",
                    "session": "s1",
                    "environment": "sandbox",
                    "updated": 7,
                }
            }
        });
        let live = json!({"tokens": {"s1": {"name": "alice", "exp": now + 60_000}}});
        let devices = devices_for_user(&state, "alice", &live, now);
        assert_eq!(devices.len(), 1);
        assert_eq!(devices[0].environment, "sandbox");

        let expired = json!({"tokens": {"s1": {"name": "alice", "exp": now - 1}}});
        assert!(devices_for_user(&state, "alice", &expired, now).is_empty());

        let other_owner = json!({"tokens": {"s1": {"name": "carol", "exp": now + 60_000}}});
        assert!(devices_for_user(&state, "alice", &other_owner, now).is_empty());

        let bad_token = json!({
            "devices": {
                "short": {"token": "short", "uid": "alice", "session": "s1", "updated": 7}
            }
        });
        assert!(devices_for_user(&bad_token, "alice", &live, now).is_empty());
    }

    #[test]
    fn apns_status_only_drops_matching_devices_on_410() -> Result<(), String> {
        let token = "b".repeat(64);
        let state = json!({
            "devices": {
                token.clone(): {
                    "token": token.clone(),
                    "uid": "alice",
                    "session": "s1",
                    "environment": "production",
                    "updated": 9,
                }
            }
        });

        assert!(apply_apns_status(
            &state,
            &token,
            400,
            Some("alice"),
            Some("production"),
            Some(9)
        )
        .is_none());

        let stale = apply_apns_status(
            &state,
            &token,
            410,
            Some("alice"),
            Some("production"),
            Some(8),
        );
        assert!(stale.is_none(), "a newer device record must survive");

        let next = apply_apns_status(
            &state,
            &token,
            410,
            Some("alice"),
            Some("production"),
            Some(9),
        )
        .ok_or("the matching 410 must drop the device")?;
        assert!(next["devices"]
            .as_object()
            .is_some_and(|map| map.is_empty()));
        Ok(())
    }
}
