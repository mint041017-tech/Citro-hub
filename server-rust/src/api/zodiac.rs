//! 星座运势：锁定星座（不可更改）、AI 星象数据、每日运势。
//!
//! Ported 1:1 from `trash/trash.js` (lines 879-910, 1169-1253, 2591-2632 and
//! 4381-4440). Data files: `zodiac-signs.json {signs:{}}`,
//! `zodiac-fortunes.json {days:{}}`.

use std::{
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};

use axum::{extract::State, http::StatusCode, response::Response, routing::get, Router};
use bytes::Bytes;
use serde_json::{json, Value};

use crate::{
    auth::{Auth, Me},
    error::{ApiError, ApiResult},
    http::{self, ClientIp, Qs},
    state::AppState,
    time,
};

/// 万维易源 zodiac → star 参数。
const SIGN_STARS: [(&str, &str); 12] = [
    ("aries", "baiyang"),
    ("taurus", "jinniu"),
    ("gemini", "shuangzi"),
    ("cancer", "juxie"),
    ("leo", "shizi"),
    ("virgo", "chunv"),
    ("libra", "tiancheng"),
    ("scorpio", "tianxie"),
    ("sagittarius", "sheshou"),
    ("capricorn", "mojie"),
    ("aquarius", "shuiping"),
    ("pisces", "shuangyu"),
];

const MAX_BODY: usize = 16 * 1024;
/// Node's file is `zodiac-fortunes.json` (plural).
const FORT_DOC: &str = "zodiac-fortunes";
const UPSTREAM_TIMEOUT_MS: u64 = 15_000;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/zodiac", get(read_sign).post(lock_sign))
        .route("/api/zodiac/ai", get(ai))
        .route("/api/zodiac/fortune", get(fortune))
}

/* ------------------------------- helpers ------------------------------- */

fn js_truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(flag) => *flag,
        Value::Number(number) => number.as_f64().is_some_and(|n| n != 0.0 && !n.is_nan()),
        Value::String(text) => !text.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

fn js_number_string(number: &serde_json::Number) -> String {
    if let Some(integer) = number.as_i64() {
        return integer.to_string();
    }
    if let Some(unsigned) = number.as_u64() {
        return unsigned.to_string();
    }
    match number.as_f64() {
        Some(value) if value.fract() == 0.0 && value.abs() < 9.0e15 => format!("{}", value as i64),
        Some(value) => value.to_string(),
        None => number.to_string(),
    }
}

fn js_string(value: &Value) -> String {
    match value {
        Value::Null => "null".to_owned(),
        Value::Bool(flag) => flag.to_string(),
        Value::Number(number) => js_number_string(number),
        Value::String(text) => text.clone(),
        Value::Array(items) => items
            .iter()
            .map(|item| {
                if item.is_null() {
                    String::new()
                } else {
                    js_string(item)
                }
            })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(_) => "[object Object]".to_owned(),
    }
}

/// `String(v || '')` — falsy values collapse to the empty string.
fn text_or_empty(value: Option<&Value>) -> String {
    match value {
        Some(value) if js_truthy(value) => js_string(value),
        _ => String::new(),
    }
}

fn parse_int_value(value: &Value) -> Option<i64> {
    let raw = match value {
        Value::Number(number) => {
            return number
                .as_i64()
                .or_else(|| number.as_f64().map(|n| n.trunc() as i64));
        }
        Value::String(text) => text.clone(),
        Value::Null | Value::Bool(_) => return None,
        other => other.to_string(),
    };
    let mut chars = raw.trim_start().chars().peekable();
    let mut negative = false;
    if let Some(&first) = chars.peek() {
        if first == '-' || first == '+' {
            negative = first == '-';
            chars.next();
        }
    }
    let mut digits = String::new();
    while let Some(&ch) = chars.peek() {
        if ch.is_ascii_digit() {
            digits.push(ch);
            chars.next();
        } else {
            break;
        }
    }
    if digits.is_empty() {
        return None;
    }
    let magnitude: i64 = digits.parse().ok()?;
    Some(if negative { -magnitude } else { magnitude })
}

fn showapi_star(sign: &str) -> Option<&'static str> {
    SIGN_STARS
        .iter()
        .find(|(name, _)| *name == sign)
        .map(|(_, star)| *star)
}

fn valid_zodiac(sign: &str) -> bool {
    showapi_star(sign).is_some()
}

/// `zodiacKeyOf(me, deviceId)`: 登录优先，其次设备号截断到 64 字符。
fn zodiac_key(me: Option<&Me>, device: Option<&str>) -> Option<String> {
    if let Some(me) = me {
        return Some(format!("u:{}", me.name));
    }
    let device = device.filter(|text| !text.is_empty())?;
    Some(format!("d:{}", device.chars().take(64).collect::<String>()))
}

fn device_id(value: Option<&Value>) -> Option<String> {
    let value = value?;
    let text = match value {
        Value::Null => return None,
        Value::String(text) => text.clone(),
        Value::Number(number) => js_number_string(number),
        Value::Bool(flag) => flag.to_string(),
        other => js_string(other),
    };
    if text.is_empty() {
        None
    } else {
        Some(text)
    }
}

fn ensure_object<'a>(parent: &'a mut Value, key: &str) -> &'a mut Value {
    if !parent.is_object() {
        *parent = json!({});
    }
    let slot = &mut parent[key];
    if !slot.is_object() {
        *slot = json!({});
    }
    slot
}

/// `encodeURIComponent` for the handful of upstream parameters.
fn encode_uri_component(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for byte in raw.as_bytes() {
        let ch = *byte as char;
        if ch.is_ascii_alphanumeric() || "-_.!~*'()".contains(ch) {
            out.push(ch);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

/// `new Date(now + 8h).getUTCMonth() + 1`
fn month_utc8(now: i64) -> i64 {
    let day = time::day_str_of(now);
    day.get(5..7)
        .and_then(|part| part.parse::<i64>().ok())
        .unwrap_or(1)
}

fn s2p(value: Option<&Value>) -> Value {
    match value.and_then(parse_int_value) {
        Some(star) if (1..=5).contains(&star) => json!(50 + star * 10),
        _ => Value::Null,
    }
}

fn map_showapi_day(day: &Value, sign: &str, date: &str) -> Option<Value> {
    let general = day.get("general_txt")?;
    if !js_truthy(general) {
        return None;
    }
    let mut text = js_string(general).trim().to_owned();
    if let Some(notice) = day.get("day_notice").filter(|value| js_truthy(value)) {
        let notice = js_string(notice).trim().to_owned();
        if text.is_empty() {
            text = notice;
        } else {
            text.push(' ');
            text.push_str(&notice);
        }
    }
    if text.is_empty() {
        return None;
    }
    let tag = match day.get("lucky_time").filter(|value| js_truthy(value)) {
        Some(lucky) => format!("开运 {}", js_string(lucky)),
        None => "今日开运".to_owned(),
    };
    let summary = day.get("summary_star");
    Some(json!({
        "source": "showapi",
        "sign": sign,
        "day": date,
        "score": s2p(summary),
        "tag": tag,
        "text": text,
        "love": s2p(day.get("love_star")),
        "work": s2p(day.get("work_star")),
        "wealth": s2p(day.get("money_star")),
        "health": s2p(summary),
        "color": nullable(day.get("lucky_color")),
        "number": nullable(day.get("lucky_num")),
        "item": nullable(day.get("lucky_direction")),
        "ts": time::now_ms(),
    }))
}

fn nullable(value: Option<&Value>) -> Value {
    match value {
        Some(value) if js_truthy(value) => value.clone(),
        _ => Value::Null,
    }
}

async fn fetch_fortune(state: &AppState, sign: &str) -> Option<Value> {
    let star = showapi_star(sign)?;
    let date = time::day_str();
    let month = month_utc8(time::now_ms());
    let url = format!(
        "https://route.showapi.com/872-1?appKey={}&star={}&month={month}",
        encode_uri_component(&state.cfg.showapi_key),
        encode_uri_component(star),
    );
    let response = state
        .http
        .get(&url)
        .timeout(Duration::from_millis(UPSTREAM_TIMEOUT_MS))
        .send()
        .await
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    let payload: Value = response.json().await.ok()?;
    if payload.get("showapi_res_code").and_then(Value::as_i64) != Some(0) {
        return None;
    }
    let body = payload.get("showapi_res_body")?;
    if body.get("ret_code").and_then(Value::as_i64) != Some(0) {
        return None;
    }
    map_showapi_day(body.get("day")?, sign, &date)
}

fn resolve_ai_path(root: &Path) -> Option<PathBuf> {
    let base = root.parent().unwrap_or(root);
    let parent = base.join("..");
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(from_env) = std::env::var("ZODIAC_AI_JSON") {
        if !from_env.is_empty() {
            candidates.push(PathBuf::from(from_env));
        }
    }
    candidates.push(parent.join("zodiac-ai.json"));
    candidates.push(base.join("zodiac-ai.json"));
    candidates.push(PathBuf::from("/www/wwwroot/chimu-claw.xyz/zodiac-ai.json"));
    for candidate in candidates {
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    let mut best: Option<(PathBuf, SystemTime)> = None;
    if let Ok(entries) = std::fs::read_dir(&parent) {
        for entry in entries.flatten() {
            let candidate = entry.path().join("zodiac-ai.json");
            let Ok(metadata) = std::fs::metadata(&candidate) else {
                continue;
            };
            if !metadata.is_file() {
                continue;
            }
            let modified = metadata.modified().unwrap_or(SystemTime::UNIX_EPOCH);
            let newer = match best.as_ref() {
                Some((_, best_time)) => modified > *best_time,
                None => true,
            };
            if newer {
                best = Some((candidate, modified));
            }
        }
    }
    best.map(|(path, _)| path)
}

/* ------------------------------- handlers ------------------------------ */

async fn read_sign(State(state): State<AppState>, auth: Auth, qs: Qs) -> ApiResult<Response> {
    let me = auth.0.as_ref();
    let device = qs.get("deviceId");
    let Some(zkey) = zodiac_key(me, device) else {
        return Ok(http::json(
            StatusCode::BAD_REQUEST,
            &json!({ "sign": null }),
        ));
    };
    let doc = state.data.get("zodiac-signs");
    let sign = doc
        .get("signs")
        .and_then(|signs| signs.get(zkey.as_str()))
        .cloned()
        .unwrap_or(Value::Null);
    let key_type = if me.is_some() { "account" } else { "device" };
    Ok(http::ok(&json!({ "sign": sign, "keyType": key_type })))
}

async fn lock_sign(
    State(state): State<AppState>,
    auth: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    if state.rate.limited(&ip.0, "zodiac-lock", 10, 60_000) {
        return Err(ApiError::too_many("操作太频繁"));
    }
    let payload = http::json_or_empty(&body, MAX_BODY).unwrap_or_else(|_| json!({}));
    let sign = text_or_empty(payload.get("sign")).trim().to_lowercase();
    if !valid_zodiac(&sign) {
        return Err(ApiError::bad("星座参数不正确"));
    }
    let me = auth.0.as_ref();
    let device = device_id(payload.get("deviceId"));
    let Some(zkey) = zodiac_key(me, device.as_deref()) else {
        return Err(ApiError::bad("缺少身份标识"));
    };
    let signed_in = me.is_some();
    let device_slot = device.map(|raw| format!("d:{}", raw.chars().take(64).collect::<String>()));

    let mut conflict: Option<String> = None;
    let zkey_write = zkey.clone();
    let sign_write = sign.clone();
    state.data.update("zodiac-signs", |doc| {
        let signs = ensure_object(doc, "signs");
        if let Some(existing) = signs.get(zkey_write.as_str()).and_then(Value::as_str) {
            if existing != sign_write {
                conflict = Some(existing.to_owned());
                return;
            }
        }
        signs[zkey_write.as_str()] = Value::String(sign_write.clone());
        if signed_in {
            if let Some(slot) = device_slot.as_deref() {
                let current = signs.get(slot).and_then(Value::as_str).map(str::to_owned);
                if current.is_none() || current.as_deref() == Some(sign_write.as_str()) {
                    signs[slot] = Value::String(sign_write.clone());
                }
            }
        }
    })?;
    if let Some(existing) = conflict {
        return Ok(http::json(
            StatusCode::FORBIDDEN,
            &json!({ "err": "星座已锁定，不可更改", "sign": existing }),
        ));
    }
    Ok(http::ok(&json!({ "ok": true, "sign": sign })))
}

async fn ai(State(state): State<AppState>, ip: ClientIp) -> ApiResult<Response> {
    if state.rate.limited(&ip.0, "zodiac-ai", 30, 60_000) {
        return Err(ApiError::too_many("查询太频繁"));
    }
    let Some(path) = resolve_ai_path(state.data.root()) else {
        return Ok(unavailable());
    };
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return Ok(unavailable());
    };
    let Ok(document) = serde_json::from_str::<Value>(&raw) else {
        return Ok(unavailable());
    };
    Ok(http::ok(&document))
}

fn unavailable() -> Response {
    http::json(
        StatusCode::SERVICE_UNAVAILABLE,
        &json!({ "err": "AI 运势数据暂不可用" }),
    )
}

async fn fortune(State(state): State<AppState>, ip: ClientIp, qs: Qs) -> ApiResult<Response> {
    if state.rate.limited(&ip.0, "zodiac-fort", 30, 60_000) {
        return Err(ApiError::too_many("查询太频繁"));
    }
    let sign = qs.get("sign").unwrap_or_default().trim().to_lowercase();
    if !valid_zodiac(&sign) {
        return Err(ApiError::bad("星座参数不正确"));
    }
    let date = time::day_str();
    let cache_key = format!("{date}:{sign}");
    let doc = state.data.get(FORT_DOC);
    let hit = doc
        .get("days")
        .and_then(|days| days.get(cache_key.as_str()))
        .cloned()
        .unwrap_or(Value::Null);
    if hit
        .get("text")
        .and_then(Value::as_str)
        .is_some_and(|text| !text.is_empty())
    {
        return Ok(http::ok(
            &json!({ "fortune": hit, "cached": true, "date": date }),
        ));
    }
    let Some(data) = fetch_fortune(&state, &sign).await else {
        return Ok(http::json(
            StatusCode::BAD_GATEWAY,
            &json!({ "err": "运势接口暂不可用，请稍后再试" }),
        ));
    };
    let key_write = cache_key.clone();
    let data_write = data.clone();
    state.data.update(FORT_DOC, move |doc| {
        let days = ensure_object(doc, "days");
        days[key_write.as_str()] = data_write;
    })?;
    Ok(http::ok(
        &json!({ "fortune": data, "cached": false, "date": date }),
    ))
}

#[cfg(test)]
mod tests {
    use std::{error::Error, path::PathBuf};

    use axum::{
        body::Body,
        http::{Request, StatusCode},
        Router,
    };
    use http_body_util::BodyExt;
    use serde_json::{json, Map, Value};
    use tower::ServiceExt;

    use crate::{
        config::{ApnsConfig, Config},
        state::AppState,
        store::DataStore,
        time,
    };

    const TOKEN: &str = "0123456789abcdef0123456789abcdef";
    const NAME: &str = "小明";

    fn temp_dir(label: &str) -> PathBuf {
        std::env::temp_dir().join(format!("citro-zodiac-{}-{label}", std::process::id()))
    }

    fn test_app(label: &str) -> Result<(Router, AppState, PathBuf), Box<dyn Error>> {
        let dir = temp_dir(label);
        let _ = std::fs::remove_dir_all(&dir);
        // The AI file resolver treats the data directory's parent as the server
        // directory, so keep the data root two levels below the scratch dir to
        // stay isolated from unrelated zodiac-ai.json files in the temp root.
        let root = dir.join("work").join("data");
        std::fs::create_dir_all(&root)?;
        let cfg = Config {
            host: "127.0.0.1".to_owned(),
            port: 0,
            data_dir: root.clone(),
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
        let data = DataStore::open(&root)?;
        let state = AppState::new(cfg, data);
        let app = crate::api::router().with_state(state.clone());
        Ok((app, state, dir))
    }

    fn seed_user(state: &AppState) -> Result<(), Box<dyn Error>> {
        state.data.put(
            "users",
            json!({"users": [{"name": NAME, "salt": "s", "hash": "h", "createdAt": 1}]}),
        )?;
        let mut tokens = Map::new();
        tokens.insert(
            TOKEN.to_owned(),
            json!({"name": NAME, "exp": time::now_ms() + 3_600_000}),
        );
        state
            .data
            .put("sessions", json!({"tokens": Value::Object(tokens)}))?;
        Ok(())
    }

    fn request(
        method: &str,
        uri: &str,
        token: Option<&str>,
        body: Option<Value>,
    ) -> Result<Request<Body>, Box<dyn Error>> {
        let mut builder = Request::builder().method(method).uri(uri);
        if let Some(token) = token {
            builder = builder.header("cookie", format!("trash_token={token}"));
        }
        let payload = match body {
            Some(value) => Body::from(serde_json::to_vec(&value)?),
            None => Body::empty(),
        };
        Ok(builder.body(payload)?)
    }

    async fn call(
        app: &Router,
        request: Request<Body>,
    ) -> Result<(StatusCode, Value), Box<dyn Error>> {
        let response = app.clone().oneshot(request).await?;
        let status = response.status();
        let bytes = response.into_body().collect().await?.to_bytes();
        let value = if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&bytes)?
        };
        Ok((status, value))
    }

    #[tokio::test]
    async fn reads_and_locks_a_device_sign() -> Result<(), Box<dyn Error>> {
        let (app, _state, dir) = test_app("device")?;
        let (status, body) = call(&app, request("GET", "/api/zodiac", None, None)?).await?;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["sign"], Value::Null);

        let (status, body) = call(
            &app,
            request("GET", "/api/zodiac?deviceId=abc", None, None)?,
        )
        .await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["sign"], Value::Null);
        assert_eq!(body["keyType"], json!("device"));

        let (status, body) = call(
            &app,
            request(
                "POST",
                "/api/zodiac",
                None,
                Some(json!({"sign": "Aries", "deviceId": "abc"})),
            )?,
        )
        .await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["ok"], json!(true));
        assert_eq!(body["sign"], json!("aries"));

        let (status, body) = call(
            &app,
            request("GET", "/api/zodiac?deviceId=abc", None, None)?,
        )
        .await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["sign"], json!("aries"));

        let (status, body) = call(
            &app,
            request(
                "POST",
                "/api/zodiac",
                None,
                Some(json!({"sign": "leo", "deviceId": "abc"})),
            )?,
        )
        .await?;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(body["err"], json!("星座已锁定，不可更改"));
        assert_eq!(body["sign"], json!("aries"));

        let (status, body) = call(
            &app,
            request(
                "POST",
                "/api/zodiac",
                None,
                Some(json!({"sign": "not-a-sign", "deviceId": "abc"})),
            )?,
        )
        .await?;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["err"], json!("星座参数不正确"));

        let (status, body) = call(
            &app,
            request("POST", "/api/zodiac", None, Some(json!({"sign": "leo"})))?,
        )
        .await?;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["err"], json!("缺少身份标识"));

        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }

    #[tokio::test]
    async fn locks_the_account_sign_and_mirrors_the_device() -> Result<(), Box<dyn Error>> {
        let (app, state, dir) = test_app("account")?;
        seed_user(&state)?;
        let (status, body) = call(
            &app,
            request(
                "POST",
                "/api/zodiac",
                Some(TOKEN),
                Some(json!({"sign": "pisces", "deviceId": "phone-1"})),
            )?,
        )
        .await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["sign"], json!("pisces"));

        let (status, body) = call(&app, request("GET", "/api/zodiac", Some(TOKEN), None)?).await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["sign"], json!("pisces"));
        assert_eq!(body["keyType"], json!("account"));

        let (status, body) = call(
            &app,
            request("GET", "/api/zodiac?deviceId=phone-1", None, None)?,
        )
        .await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["sign"], json!("pisces"));

        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }

    #[tokio::test]
    async fn serves_the_ai_file_and_rejects_bad_signs() -> Result<(), Box<dyn Error>> {
        let (app, _state, dir) = test_app("ai")?;
        let (status, body) = call(&app, request("GET", "/api/zodiac/ai", None, None)?).await?;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(body["err"], json!("AI 运势数据暂不可用"));

        std::fs::write(
            dir.join("work").join("zodiac-ai.json"),
            r#"{"date":"2026-11-30","signs":[]}"#,
        )?;
        let (status, body) = call(&app, request("GET", "/api/zodiac/ai", None, None)?).await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["date"], json!("2026-11-30"));

        let (status, body) = call(
            &app,
            request("GET", "/api/zodiac/fortune?sign=nope", None, None)?,
        )
        .await?;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["err"], json!("星座参数不正确"));

        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }
}
