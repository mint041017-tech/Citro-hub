//! AI / ASR / weather / play proxies, ported 1:1 from `trash/trash.js`.
//!
//! Routes: `POST /api/ai` (GLM chat, SSE optional), `POST /api/asr`,
//! `GET /api/weather`, `GET /api/weather/geocode`, `GET /api/play`,
//! `POST /api/play`, `OPTIONS /api/play`, `GET /api/play/puns`.
//!
//! Every user-facing message, limit and status code is copied from the Node
//! implementation; the data files shared with it (`play.json`) keep the same
//! `{records, cooldowns, history}` shape.

use std::{
    collections::{HashMap, HashSet, VecDeque},
    sync::{Mutex, OnceLock},
    time::Duration,
};

use axum::{
    body::Body,
    extract::State,
    http::{header, HeaderMap, HeaderName, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Router,
};
use bytes::Bytes;
use futures_util::stream;
use percent_encoding::{AsciiSet, NON_ALPHANUMERIC};
use rand::Rng;
use serde_json::{json, Map, Value};

use crate::{
    auth::Auth,
    error::{ApiError, ApiResult},
    http::{self, ClientIp, Qs},
    state::AppState,
    time,
};

pub(crate) const GLM_CHAT_URL: &str = "https://open.bigmodel.cn/api/paas/v4/chat/completions";
const GLM_ASR_URL: &str = "https://open.bigmodel.cn/api/paas/v4/audio/transcriptions";
const WEATHER_URL: &str = "https://api.open-meteo.com/v1/forecast";
const GEOCODE_URL: &str = "https://geocoding-api.open-meteo.com/v1/search";
const WEATHER_UA: &str = "CitroWeatherProxy/1.0";

const AI_BODY_MAX: usize = 6 * 1024 * 1024;
const AI_RESPONSE_MAX: usize = 4 * 1024 * 1024;
const AI_TEXT_MAX: usize = 32_000;
/// `3.2 * 1024 * 1024` compared against a (UTF-16) string length.
const IMAGE_MAX: usize = 3_355_443;
/// `4.5 * 1024 * 1024` compared against the summed image length.
const IMAGE_TOTAL_MAX: usize = 4_718_592;
const ASR_BODY_MAX: usize = 8 * 1024 * 1024;
const ASR_RESPONSE_MAX: usize = 2 * 1024 * 1024;
const ASR_AUDIO_MAX: usize = 7 * 1024 * 1024;
const UPSTREAM_BODY_MAX: usize = 2 * 1024 * 1024;

const AI_TIMEOUT: Duration = Duration::from_secs(65);
const ASR_TIMEOUT: Duration = Duration::from_secs(45);
const WEATHER_TIMEOUT: Duration = Duration::from_secs(12);
const GEOCODE_TIMEOUT: Duration = Duration::from_secs(10);
/// The shared `reqwest::Client` carries a total request timeout, so an SSE body
/// cannot live forever; Node only enforces a per-socket 65s idle timeout. Keep a
/// generous total budget and enforce the same 65s idle window per chunk.
const SSE_TOTAL: Duration = Duration::from_secs(300);
const SSE_IDLE: Duration = Duration::from_secs(65);

const WEATHER_TTL_MS: i64 = 60_000;
const WEATHER_CACHE_MAX: usize = 200;

const PLAY_CD_MS: i64 = 0;
const PLAY_KEEP: usize = 400;
const PLAY_REPEAT_WINDOW_MS: i64 = 6 * 60 * 60 * 1000;

/// `encodeURIComponent` leaves these characters unescaped.
const URI_COMPONENT: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'_')
    .remove(b'.')
    .remove(b'!')
    .remove(b'~')
    .remove(b'*')
    .remove(b'\'')
    .remove(b'(')
    .remove(b')');

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/ai", post(ai))
        .route("/api/asr", post(asr))
        .route("/api/weather", get(weather))
        .route("/api/weather/geocode", get(weather_geocode))
        .route(
            "/api/play",
            get(play_list).post(play_draw).options(play_options),
        )
        .route("/api/play/puns", get(play_puns).options(play_options))
}

/* ------------------------------- GLM chat ------------------------------- */

async fn ai(
    State(state): State<AppState>,
    ip: ClientIp,
    headers: HeaderMap,
    body: Bytes,
) -> ApiResult<Response> {
    if !state.cfg.ai_enabled() {
        return Err(ApiError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "AI 服务暂未配置",
        ));
    }
    if state.rate.limited(&ip.0, "ai", 30, 60_000) {
        return Err(ApiError::too_many("AI 请求太频繁，请稍后再试"));
    }

    let parsed = parse_json_lenient(&body, AI_BODY_MAX)?;
    let messages = sanitize_messages(&parsed)?;
    if messages.is_empty() {
        return Err(ApiError::bad("缺少对话内容"));
    }

    let max_tokens =
        js_or_default(js_number_opt(parsed.get("max_tokens")), 1024.0).clamp(64.0, 2048.0);
    let temperature = js_or_default(js_number_opt(parsed.get("temperature")), 0.6).clamp(0.0, 1.5);
    let wants_stream = parsed.get("stream") == Some(&Value::Bool(true));

    let payload = json!({
        "model": state.cfg.glm_model,
        "messages": messages,
        "thinking": {"type": "enabled"},
        "reasoning_effort": "low",
        "temperature": js_number_value(temperature),
        "max_tokens": js_number_value(max_tokens),
        "stream": wants_stream,
    });

    if wants_stream {
        return glm_stream(&state, &headers, &payload).await;
    }

    match glm_completion(&state, &payload).await {
        Ok(reply) => Ok(http::ok(&reply)),
        Err(message) => {
            tracing::warn!(error = %message, "AI upstream failed");
            Err(ApiError::bad_gateway(message))
        }
    }
}

/// Chat completion against the configured GLM endpoint (65 s, 4 MB response cap).
///
/// `url` is a parameter so background assistants (CiCi) can be exercised against a
/// local stub in tests; production always passes [`GLM_CHAT_URL`].
pub(crate) async fn glm_completion_at(
    state: &AppState,
    url: &str,
    payload: &Value,
) -> Result<Value, String> {
    let request = match glm_request(state, url, payload, AI_TIMEOUT) {
        Ok(request) => request,
        Err(_) => return Err("AI 服务暂不可用".to_owned()),
    };
    let response = match request.send().await {
        Ok(response) => response,
        Err(err) => return Err(transport_message(&err, "AI 响应超时", "AI 服务暂不可用")),
    };

    let status = response.status();
    let raw = match read_capped(response, AI_RESPONSE_MAX).await {
        Ok(raw) => raw,
        Err(ReadError::TooLarge) => return Err("AI 响应过大".to_owned()),
        Err(ReadError::Timeout) => return Err("AI 响应超时".to_owned()),
        Err(ReadError::Transport(message)) => {
            tracing::warn!(error = %message, "AI response read failed");
            return Err("AI 服务暂不可用".to_owned());
        }
    };

    let parsed: Option<Value> = serde_json::from_slice(&raw).ok();
    if !status.is_success() {
        let message = parsed
            .as_ref()
            .and_then(upstream_message)
            .filter(|message| !message.is_empty());
        return Err(message.unwrap_or_else(|| format!("AI 服务返回 {}", status.as_u16())));
    }
    parsed.ok_or_else(|| "AI 返回格式异常".to_owned())
}

/// Same call against the production GLM endpoint.
pub(crate) async fn glm_completion(state: &AppState, payload: &Value) -> Result<Value, String> {
    glm_completion_at(state, GLM_CHAT_URL, payload).await
}

async fn glm_stream(state: &AppState, headers: &HeaderMap, payload: &Value) -> ApiResult<Response> {
    let request = glm_request(state, GLM_CHAT_URL, payload, SSE_TOTAL)
        .map_err(|_| ApiError::bad_gateway("AI 服务暂不可用"))?
        .header(header::ACCEPT, "text/event-stream");

    let upstream = match request.send().await {
        Ok(upstream) => upstream,
        Err(err) => {
            let message = transport_message(&err, "AI 响应超时", "AI 服务暂不可用");
            return Err(ApiError::bad_gateway(message));
        }
    };

    let status = upstream.status();
    if !status.is_success() {
        let parsed: Option<Value> = match read_capped(upstream, AI_RESPONSE_MAX).await {
            Ok(raw) => serde_json::from_slice(&raw).ok(),
            Err(_) => None,
        };
        let message = parsed
            .as_ref()
            .and_then(upstream_message)
            .filter(|message| !message.is_empty());
        return Err(ApiError::bad_gateway(
            message.unwrap_or_else(|| format!("AI 服务返回 {}", status.as_u16())),
        ));
    }

    let body_stream = stream::unfold((upstream, false), |(mut upstream, finished)| async move {
        if finished {
            return None;
        }
        match tokio::time::timeout(SSE_IDLE, upstream.chunk()).await {
            Ok(Ok(Some(chunk))) => Some((Ok::<Bytes, std::io::Error>(chunk), (upstream, false))),
            Ok(Ok(None)) => None,
            Ok(Err(err)) => Some((Err(std::io::Error::other(err)), (upstream, true))),
            Err(_) => Some((
                Err(std::io::Error::new(
                    std::io::ErrorKind::TimedOut,
                    "AI stream idle timeout",
                )),
                (upstream, true),
            )),
        }
    });

    let mut response = Response::new(Body::from_stream(body_stream));
    let out = response.headers_mut();
    out.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/event-stream; charset=utf-8"),
    );
    out.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-cache, no-transform"),
    );
    out.insert(header::CONNECTION, HeaderValue::from_static("keep-alive"));
    out.insert(header::VARY, HeaderValue::from_static("Origin"));
    out.insert(
        HeaderName::from_static("x-accel-buffering"),
        HeaderValue::from_static("no"),
    );
    if let Some(origin) = headers
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
        .and_then(http::allowed_origin)
    {
        if let Ok(value) = HeaderValue::from_bytes(origin.as_bytes()) {
            out.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, value);
        }
        out.insert(
            header::ACCESS_CONTROL_ALLOW_CREDENTIALS,
            HeaderValue::from_static("true"),
        );
    }
    Ok(response)
}

fn glm_request(
    state: &AppState,
    url: &str,
    payload: &Value,
    timeout: Duration,
) -> Result<reqwest::RequestBuilder, String> {
    let body = serde_json::to_vec(payload).map_err(|err| err.to_string())?;
    Ok(state
        .http
        .post(url)
        .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
        .header(
            header::AUTHORIZATION,
            format!("Bearer {}", state.cfg.glm_api_key),
        )
        .timeout(timeout)
        .body(body))
}

/// Normalize `messages` exactly like the Node handler, including every limit
/// that produces a 400 before any upstream call happens.
fn sanitize_messages(body: &Value) -> ApiResult<Vec<Value>> {
    let raw = body.get("messages").and_then(Value::as_array);
    let mut out: Vec<Value> = Vec::new();
    let mut chars: usize = 0;
    let mut image_bytes: usize = 0;

    for item in raw.into_iter().flatten().take(30) {
        let Some(item) = item.as_object() else {
            continue;
        };
        let role = js_text(item.get("role"));
        if !matches!(role.as_str(), "system" | "user" | "assistant") {
            continue;
        }

        match item.get("content") {
            Some(Value::String(text)) => {
                if text.is_empty() {
                    continue;
                }
                chars += js_len(text);
                if chars > AI_TEXT_MAX {
                    return Err(ApiError::bad("对话内容过长"));
                }
                out.push(json!({"role": role, "content": text}));
            }
            Some(Value::Array(raw_parts)) => {
                let mut parts: Vec<Value> = Vec::new();
                let mut text_len: usize = 0;
                for part in raw_parts.iter().take(4) {
                    let Some(part) = part.as_object() else {
                        continue;
                    };
                    let kind = js_text(part.get("type"));
                    if kind == "text" {
                        let text = js_text(part.get("text"));
                        if text.is_empty() {
                            continue;
                        }
                        text_len += js_len(&text);
                        parts.push(json!({"type": "text", "text": text}));
                    } else if kind == "image_url" && role == "user" {
                        let url = part
                            .get("image_url")
                            .and_then(Value::as_object)
                            .map(|image| js_text(image.get("url")))
                            .unwrap_or_default();
                        if !valid_image_url(&url) {
                            return Err(ApiError::bad("图片格式不支持"));
                        }
                        let url_len = js_len(&url);
                        if url_len > IMAGE_MAX {
                            return Err(ApiError::bad("图片过大"));
                        }
                        image_bytes += url_len;
                        if image_bytes > IMAGE_TOTAL_MAX {
                            return Err(ApiError::bad("图片总量过大"));
                        }
                        parts.push(json!({"type": "image_url", "image_url": {"url": url}}));
                    }
                }
                if parts.is_empty() {
                    continue;
                }
                chars += text_len;
                if chars > AI_TEXT_MAX {
                    return Err(ApiError::bad("对话内容过长"));
                }
                out.push(json!({"role": role, "content": parts}));
            }
            _ => continue,
        }
    }

    Ok(out)
}

/* --------------------------------- ASR ---------------------------------- */

async fn asr(State(state): State<AppState>, ip: ClientIp, body: Bytes) -> ApiResult<Response> {
    if !state.cfg.ai_enabled() {
        return Err(ApiError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "AI 服务暂未配置",
        ));
    }
    if state.rate.limited(&ip.0, "asr", 80, 60_000) {
        return Err(ApiError::too_many("语音识别太频繁，请稍后再试"));
    }

    let parsed = parse_json_lenient(&body, ASR_BODY_MAX)?;
    let audio = match parsed.get("audio") {
        Some(Value::String(text)) => text.clone(),
        _ => return Err(ApiError::bad("缺少音频数据")),
    };
    if js_len(&audio) < 100 {
        return Err(ApiError::bad("缺少音频数据"));
    }
    if !is_base64_like(&audio) {
        return Err(ApiError::bad("音频格式不支持"));
    }
    if js_len(&audio) > ASR_AUDIO_MAX {
        return Err(ApiError::bad("音频过大"));
    }

    let payload = json!({"model": "glm-asr-2512", "file_base64": audio});
    match glm_transcribe(&state, &payload).await {
        Ok(text) => Ok(http::ok(&json!({"text": text}))),
        Err(message) => {
            tracing::warn!(error = %message, "ASR upstream failed");
            Err(ApiError::bad_gateway(message))
        }
    }
}

async fn glm_transcribe(state: &AppState, payload: &Value) -> Result<String, String> {
    let request = match glm_request(state, GLM_ASR_URL, payload, ASR_TIMEOUT) {
        Ok(request) => request,
        Err(_) => return Err("转写服务暂不可用".to_owned()),
    };
    let response = match request.send().await {
        Ok(response) => response,
        Err(err) => return Err(transport_message(&err, "转写超时", "转写服务暂不可用")),
    };

    let status = response.status();
    let raw = match read_capped(response, ASR_RESPONSE_MAX).await {
        Ok(raw) => raw,
        Err(ReadError::TooLarge) => return Err("转写返回格式异常".to_owned()),
        Err(ReadError::Timeout) => return Err("转写超时".to_owned()),
        Err(ReadError::Transport(message)) => {
            tracing::warn!(error = %message, "ASR response read failed");
            return Err("转写服务暂不可用".to_owned());
        }
    };

    let parsed: Option<Value> = serde_json::from_slice(&raw).ok();
    if !status.is_success() {
        let message = parsed
            .as_ref()
            .and_then(upstream_message)
            .filter(|message| !message.is_empty());
        return Err(message.unwrap_or_else(|| format!("转写服务返回 {}", status.as_u16())));
    }
    parsed
        .as_ref()
        .and_then(|value| value.get("text"))
        .and_then(Value::as_str)
        .map(str::to_owned)
        .ok_or_else(|| "转写返回格式异常".to_owned())
}

/* ------------------------------- Weather -------------------------------- */

async fn weather(State(state): State<AppState>, ip: ClientIp, qs: Qs) -> ApiResult<Response> {
    if state.rate.limited(&ip.0, "weather", 30, 60_000) {
        return Err(ApiError::too_many("查询太频繁"));
    }

    let lat = query_number(qs.get("lat"));
    let lon = query_number(qs.get("lon"));
    if !lat.is_finite() || !lon.is_finite() || lat.abs() > 90.0 || lon.abs() > 180.0 {
        return Err(ApiError::bad("坐标无效"));
    }
    // `-0` would format as "-0.000"; JS `toFixed` prints "0.000".
    let lat = if lat == 0.0 { 0.0 } else { lat };
    let lon = if lon == 0.0 { 0.0 } else { lon };

    let key = format!("{lat:.3},{lon:.3}");
    if let Some(cached) = weather_cache_get(&key) {
        return Ok(http::ok(&cached));
    }

    let url = format!(
        "{WEATHER_URL}?latitude={lat:.4}&longitude={lon:.4}\
         &current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m\
         &daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset\
         &hourly=temperature_2m,weather_code,precipitation_probability\
         &timezone=Asia%2FShanghai&forecast_days=7&forecast_hours=24"
    );
    match get_upstream_json(&state, &url, WEATHER_TIMEOUT).await {
        Ok(data) => {
            weather_cache_set(key, data.clone());
            Ok(http::ok(&data))
        }
        Err(message) => {
            tracing::warn!(error = %message, "weather upstream failed");
            Err(ApiError::bad_gateway("天气服务暂不可用"))
        }
    }
}

async fn weather_geocode(
    State(state): State<AppState>,
    ip: ClientIp,
    qs: Qs,
) -> ApiResult<Response> {
    if state.rate.limited(&ip.0, "weather", 30, 60_000) {
        return Err(ApiError::too_many("查询太频繁"));
    }

    let query = qs.get("q").unwrap_or_default().trim().to_owned();
    if query.is_empty() || js_len(&query) > 40 {
        return Err(ApiError::bad("城市名无效"));
    }

    let url = format!(
        "{GEOCODE_URL}?name={}&count=8&language=zh&format=json",
        encode_uri_component(&query)
    );
    match get_upstream_json(&state, &url, GEOCODE_TIMEOUT).await {
        Ok(data) => Ok(http::ok(&data)),
        Err(message) => {
            tracing::warn!(error = %message, "geocode upstream failed");
            Err(ApiError::bad_gateway("城市查询暂不可用"))
        }
    }
}

struct WeatherCache {
    entries: HashMap<String, (i64, Value)>,
    order: VecDeque<String>,
}

fn weather_cache() -> &'static Mutex<WeatherCache> {
    static CACHE: OnceLock<Mutex<WeatherCache>> = OnceLock::new();
    CACHE.get_or_init(|| {
        Mutex::new(WeatherCache {
            entries: HashMap::new(),
            order: VecDeque::new(),
        })
    })
}

fn weather_cache_get(key: &str) -> Option<Value> {
    let cache = weather_cache().lock().ok()?;
    let (at, data) = cache.entries.get(key)?;
    if time::now_ms() - at < WEATHER_TTL_MS {
        Some(data.clone())
    } else {
        None
    }
}

fn weather_cache_set(key: String, data: Value) {
    let Ok(mut cache) = weather_cache().lock() else {
        return;
    };
    let is_new = cache
        .entries
        .insert(key.clone(), (time::now_ms(), data))
        .is_none();
    if is_new {
        cache.order.push_back(key);
    }
    while cache.entries.len() > WEATHER_CACHE_MAX {
        let Some(oldest) = cache.order.pop_front() else {
            break;
        };
        cache.entries.remove(&oldest);
    }
}

async fn get_upstream_json(
    state: &AppState,
    url: &str,
    timeout: Duration,
) -> Result<Value, String> {
    let response = state
        .http
        .get(url)
        .header(header::ACCEPT, "application/json")
        .header(header::USER_AGENT, WEATHER_UA)
        .timeout(timeout)
        .send()
        .await
        .map_err(|err| err.to_string())?;
    if response.status() != StatusCode::OK {
        return Err(format!("upstream status {}", response.status().as_u16()));
    }
    let raw = read_capped(response, UPSTREAM_BODY_MAX)
        .await
        .map_err(|_| "upstream body error".to_owned())?;
    serde_json::from_slice(&raw).map_err(|err| err.to_string())
}

fn encode_uri_component(text: &str) -> String {
    percent_encoding::utf8_percent_encode(text, URI_COMPONENT).to_string()
}

/* --------------------------------- Play --------------------------------- */

async fn play_puns(State(state): State<AppState>, ip: ClientIp) -> ApiResult<Response> {
    if state.rate.limited(&ip.0, "play-puns", 60, 60_000) {
        return Ok(public_json(
            StatusCode::TOO_MANY_REQUESTS,
            &json!({"err": "查询太频繁"}),
        ));
    }
    Ok(public_json(
        StatusCode::OK,
        &json!({"ok": true, "puns": PLAY_PUNS}),
    ))
}

async fn play_list(
    State(state): State<AppState>,
    ip: ClientIp,
    auth: Auth,
    qs: Qs,
) -> ApiResult<Response> {
    if state.rate.limited(&ip.0, "play", 60, 60_000) {
        return Ok(public_json(
            StatusCode::TOO_MANY_REQUESTS,
            &json!({"err": "查询太频繁"}),
        ));
    }
    let key = play_key_of(auth.name(), qs.get("deviceId"));
    let doc = state.data.get("play");
    Ok(public_json(
        StatusCode::OK,
        &play_list_payload(&doc, key.as_deref()),
    ))
}

async fn play_draw(
    State(state): State<AppState>,
    ip: ClientIp,
    auth: Auth,
    body: Bytes,
) -> ApiResult<Response> {
    if state.rate.limited(&ip.0, "playdraw", 40, 60_000) {
        return Ok(public_json(
            StatusCode::TOO_MANY_REQUESTS,
            &json!({"err": "操作太频繁"}),
        ));
    }

    let body = read_json_or_empty(&body, 16 * 1024);
    let me = auth.name().map(str::to_owned);
    let device = js_text(body.get("deviceId"));
    let Some(key) = play_key_of(me.as_deref(), Some(device.trim())) else {
        return Ok(public_json(
            StatusCode::BAD_REQUEST,
            &json!({"err": "缺少身份标识"}),
        ));
    };

    let now = time::now_ms();
    let doc = state.data.get("play");
    let cooldown = doc
        .get("cooldowns")
        .and_then(|map| map.get(&key))
        .map(js_parse_int)
        .unwrap_or(0);
    let left = (cooldown - now).max(0);
    if left > 0 {
        let mut payload = play_list_payload(&doc, Some(&key));
        payload["err"] = json!("冷却中，稍后再抽");
        return Ok(public_json(StatusCode::TOO_MANY_REQUESTS, &payload));
    }

    let guest = js_text(body.get("name"));
    let who = match &me {
        Some(name) => name.clone(),
        None => {
            let candidate = guest.trim();
            if valid_guest_name(candidate) {
                candidate.to_owned()
            } else {
                "游客".to_owned()
            }
        }
    };

    let mut chosen = String::new();
    let updated = state.data.update("play", |doc| {
        ensure_play_doc(doc);
        let picked = play_pick_text(doc, &key, now);
        if let Some(records) = doc.get_mut("records").and_then(Value::as_array_mut) {
            records.push(json!({"key": key, "name": who, "t": picked, "ts": now}));
            if records.len() > PLAY_KEEP {
                let excess = records.len() - PLAY_KEEP;
                records.drain(0..excess);
            }
        }
        if let Some(cooldowns) = doc.get_mut("cooldowns").and_then(Value::as_object_mut) {
            cooldowns.insert(key.clone(), json!(now + PLAY_CD_MS));
            let cutoff = now - 86_400_000;
            cooldowns.retain(|_, value| js_parse_int(value) >= cutoff);
        }
        play_prune_history(doc, now);
        chosen = picked;
    })?;

    let mut payload = play_list_payload(&updated, Some(&key));
    payload["t"] = json!(chosen);
    payload["ts"] = json!(now);
    Ok(public_json(StatusCode::OK, &payload))
}

async fn play_options() -> Response {
    let mut response = StatusCode::NO_CONTENT.into_response();
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/plain; charset=utf-8"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET,POST,OPTIONS"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("Content-Type,X-Trash-Token"),
    );
    headers.insert(
        header::ACCESS_CONTROL_MAX_AGE,
        HeaderValue::from_static("86400"),
    );
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

fn public_json(status: StatusCode, value: &Value) -> Response {
    let mut response = http::json(status, value);
    let headers = response.headers_mut();
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET,POST,OPTIONS"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("Content-Type,X-Trash-Token"),
    );
    headers.insert(
        header::ACCESS_CONTROL_MAX_AGE,
        HeaderValue::from_static("86400"),
    );
    response
}

fn play_key_of(me: Option<&str>, device: Option<&str>) -> Option<String> {
    if let Some(name) = me {
        return Some(format!("u:{name}"));
    }
    let guest = device.unwrap_or_default().trim();
    if valid_device_id(guest) {
        Some(format!("g:{guest}"))
    } else {
        None
    }
}

fn valid_device_id(text: &str) -> bool {
    let len = js_len(text);
    (12..=40).contains(&len)
        && text
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
}

fn valid_guest_name(text: &str) -> bool {
    if js_len(text) > 12 {
        return false;
    }
    let Some(rest) = text.strip_prefix("游客·") else {
        return false;
    };
    let len = js_len(rest);
    (2..=5).contains(&len) && rest.chars().all(|c| ('\u{4e00}'..='\u{9fa5}').contains(&c))
}

fn ensure_play_doc(doc: &mut Value) {
    if !doc.is_object() {
        *doc = json!({"records": [], "cooldowns": {}, "history": {}});
    }
    if !doc.get("records").is_some_and(Value::is_array) {
        doc["records"] = json!([]);
    }
    if !doc.get("cooldowns").is_some_and(Value::is_object) {
        doc["cooldowns"] = json!({});
    }
    if !doc.get("history").is_some_and(Value::is_object) {
        doc["history"] = json!({});
    }
}

fn play_list_payload(doc: &Value, key: Option<&str>) -> Value {
    let now = time::now_ms();
    let mut records_out: Vec<Value> = Vec::new();
    let mut mine_out: Vec<Value> = Vec::new();

    if let Some(records) = doc.get("records").and_then(Value::as_array) {
        let start = records.len().saturating_sub(40);
        for record in records[start..].iter().rev() {
            let mut item = Map::new();
            copy_field(record, "t", &mut item);
            copy_field(record, "name", &mut item);
            copy_field(record, "ts", &mut item);
            let you = key.is_some_and(|key| record.get("key").and_then(Value::as_str) == Some(key));
            item.insert("you".to_owned(), Value::Bool(you));
            records_out.push(Value::Object(item));
        }

        if let Some(key) = key {
            let filtered: Vec<&Value> = records
                .iter()
                .filter(|record| record.get("key").and_then(Value::as_str) == Some(key))
                .collect();
            let start = filtered.len().saturating_sub(40);
            for record in filtered[start..].iter().rev() {
                let mut item = Map::new();
                copy_field(record, "t", &mut item);
                copy_field(record, "name", &mut item);
                copy_field(record, "ts", &mut item);
                mine_out.push(Value::Object(item));
            }
        }
    }

    let cd = match key {
        Some(key) => {
            let cooldown = doc
                .get("cooldowns")
                .and_then(|map| map.get(key))
                .map(js_parse_int)
                .unwrap_or(0);
            (cooldown - now).max(0)
        }
        None => 0,
    };

    json!({"ok": true, "cd": cd, "records": records_out, "mine": mine_out})
}

fn copy_field(from: &Value, name: &str, to: &mut Map<String, Value>) {
    if let Some(value) = from.get(name) {
        to.insert(name.to_owned(), value.clone());
    }
}

fn play_pick_text(doc: &mut Value, key: &str, now: i64) -> String {
    let cutoff = now - PLAY_REPEAT_WINDOW_MS;
    let mut history: Vec<(String, i64)> = doc
        .get("history")
        .and_then(|map| map.get(key))
        .and_then(Value::as_array)
        .map(|rows| {
            rows.iter()
                .filter_map(|row| {
                    let text = row.get("t")?.as_str()?.to_owned();
                    let ts = row.get("ts")?.as_i64()?;
                    (ts >= cutoff).then_some((text, ts))
                })
                .collect()
        })
        .unwrap_or_default();

    let seen: HashSet<&str> = history.iter().map(|(text, _)| text.as_str()).collect();
    let fresh: Vec<&str> = PLAY_PUNS
        .iter()
        .copied()
        .filter(|text| !seen.contains(text))
        .collect();

    let text = if !fresh.is_empty() {
        let index = rand::thread_rng().gen_range(0..fresh.len());
        fresh[index].to_owned()
    } else {
        let mut last_seen: HashMap<&str, i64> = HashMap::new();
        for (text, ts) in &history {
            let entry = last_seen.entry(text.as_str()).or_insert(0);
            if *ts > *entry {
                *entry = *ts;
            }
        }
        let mut pool: Vec<&str> = PLAY_PUNS.to_vec();
        pool.sort_by_key(|text| *last_seen.get(text).unwrap_or(&0));
        pool.first().copied().unwrap_or_default().to_owned()
    };

    history.push((text.clone(), now));
    if history.len() > PLAY_PUNS.len() {
        let excess = history.len() - PLAY_PUNS.len();
        history.drain(0..excess);
    }
    let rows: Vec<Value> = history
        .iter()
        .map(|(text, ts)| json!({"t": text, "ts": ts}))
        .collect();
    if let Some(map) = doc.get_mut("history").and_then(Value::as_object_mut) {
        map.insert(key.to_owned(), Value::Array(rows));
    }
    text
}

fn play_prune_history(doc: &mut Value, now: i64) {
    let Some(map) = doc.get_mut("history").and_then(Value::as_object_mut) else {
        return;
    };
    let cutoff = now - PLAY_REPEAT_WINDOW_MS;
    map.retain(|_, rows| {
        if let Some(list) = rows.as_array_mut() {
            list.retain(|row| {
                row.get("t").and_then(Value::as_str).is_some()
                    && row
                        .get("ts")
                        .and_then(Value::as_i64)
                        .is_some_and(|ts| ts >= cutoff)
            });
        }
        rows.as_array().is_some_and(|list| !list.is_empty())
    });
}

/* -------------------------------- Helpers -------------------------------- */

enum ReadError {
    TooLarge,
    Timeout,
    Transport(String),
}

async fn read_capped(mut response: reqwest::Response, max: usize) -> Result<Vec<u8>, ReadError> {
    let mut out: Vec<u8> = Vec::new();
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) => {
                if out.len() + chunk.len() > max {
                    return Err(ReadError::TooLarge);
                }
                out.extend_from_slice(&chunk);
            }
            Ok(None) => return Ok(out),
            Err(err) => {
                return Err(if err.is_timeout() {
                    ReadError::Timeout
                } else {
                    ReadError::Transport(err.to_string())
                });
            }
        }
    }
}

fn upstream_message(value: &Value) -> Option<String> {
    value
        .get("error")
        .and_then(|error| error.get("message"))
        .and_then(Value::as_str)
        .map(str::to_owned)
}

fn transport_message(err: &reqwest::Error, timeout: &str, fallback: &str) -> String {
    tracing::warn!(error = %err, "upstream transport error");
    if err.is_timeout() {
        timeout.to_owned()
    } else {
        fallback.to_owned()
    }
}

/// Node's `readBody` + `JSON.parse` guard for these routes: an oversized or
/// empty body behaves like `null`, malformed JSON is a 400.
fn parse_json_lenient(body: &Bytes, max: usize) -> ApiResult<Value> {
    if body.len() > max || body.is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_slice(body).map_err(|_| ApiError::bad("请求格式错误"))
}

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

/// JS truthiness for JSON values (`undefined` is represented by `None`).
fn js_truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(value)) => *value,
        Some(Value::Number(number)) => number.as_f64().is_some_and(|value| value != 0.0),
        Some(Value::String(text)) => !text.is_empty(),
        Some(Value::Array(_)) | Some(Value::Object(_)) => true,
    }
}

/// `String(value || '')` as used all over the Node handlers.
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

/// `Number(value)`; `None` (missing field) is `NaN`, like `Number(undefined)`.
fn js_number_opt(value: Option<&Value>) -> f64 {
    match value {
        None => f64::NAN,
        Some(value) => js_number(value),
    }
}

fn js_number(value: &Value) -> f64 {
    match value {
        Value::Null => 0.0,
        Value::Bool(true) => 1.0,
        Value::Bool(false) => 0.0,
        Value::Number(number) => number.as_f64().unwrap_or(f64::NAN),
        Value::String(text) => js_number_str(text),
        Value::Array(items) => match items.len() {
            0 => 0.0,
            1 => items.first().map(js_number).unwrap_or(f64::NAN),
            _ => f64::NAN,
        },
        Value::Object(_) => f64::NAN,
    }
}

fn js_number_str(raw: &str) -> f64 {
    let text = raw.trim();
    if text.is_empty() {
        return 0.0;
    }
    if let Some(hex) = text.strip_prefix("0x").or_else(|| text.strip_prefix("0X")) {
        return u64::from_str_radix(hex, 16)
            .map(|value| value as f64)
            .unwrap_or(f64::NAN);
    }
    text.parse::<f64>().unwrap_or(f64::NAN)
}

/// Query numbers behave like `Number(URLSearchParams.get(...))`: a missing
/// parameter is `null` → `0`, an unparsable one is `NaN`.
fn query_number(raw: Option<&str>) -> f64 {
    match raw {
        Some(text) => js_number_str(text),
        None => 0.0,
    }
}

/// `Number(x) || fallback`.
fn js_or_default(value: f64, fallback: f64) -> f64 {
    if value == 0.0 || value.is_nan() {
        fallback
    } else {
        value
    }
}

/// Serialize a number the way `JSON.stringify` does (integers without `.0`).
fn js_number_value(value: f64) -> Value {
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

/// `parseInt(value, 10) || 0` for the play cooldown map.
fn js_parse_int(value: &Value) -> i64 {
    match value {
        Value::Number(number) => number
            .as_f64()
            .filter(|value| value.is_finite())
            .map(|value| value.trunc() as i64)
            .unwrap_or(0),
        Value::String(text) => {
            let trimmed = text.trim_start();
            let (sign, rest) = match trimmed.strip_prefix('-') {
                Some(rest) => (-1, rest),
                None => (1, trimmed.strip_prefix('+').unwrap_or(trimmed)),
            };
            let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
            if digits.is_empty() {
                0
            } else {
                sign * digits.parse::<i64>().unwrap_or(0)
            }
        }
        Value::Bool(true) => 1,
        _ => 0,
    }
}

fn valid_image_url(url: &str) -> bool {
    is_data_image_url(url) || is_obs_image_url(url)
}

/// `/^data:image\/(jpeg|jpg|png|webp);base64,[a-z0-9+/=\s]+$/i`
fn is_data_image_url(url: &str) -> bool {
    let Some(rest) = strip_prefix_ci(url, "data:image/") else {
        return false;
    };
    let Some(index) = find_ci(rest, ";base64,") else {
        return false;
    };
    let subtype = &rest[..index];
    let data = &rest[index + ";base64,".len()..];
    matches!(
        subtype.to_ascii_lowercase().as_str(),
        "jpeg" | "jpg" | "png" | "webp"
    ) && !data.is_empty()
        && data
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '/' | '=') || c.is_whitespace())
}

/// `/^https:\/\/obs\.chimu-claw\.xyz\/[^\s]+$/i`
fn is_obs_image_url(url: &str) -> bool {
    let Some(rest) = strip_prefix_ci(url, "https://obs.chimu-claw.xyz/") else {
        return false;
    };
    !rest.is_empty() && !rest.chars().any(char::is_whitespace)
}

/// `/^[a-z0-9+/=\s]+$/i` (base64 payload check for ASR).
fn is_base64_like(text: &str) -> bool {
    !text.is_empty()
        && text
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '/' | '=') || c.is_whitespace())
}

fn strip_prefix_ci<'a>(text: &'a str, prefix: &str) -> Option<&'a str> {
    let bytes = text.as_bytes();
    if bytes.len() < prefix.len() || !bytes[..prefix.len()].eq_ignore_ascii_case(prefix.as_bytes())
    {
        return None;
    }
    text.get(prefix.len()..)
}

fn find_ci(haystack: &str, needle: &str) -> Option<usize> {
    let hay = haystack.as_bytes();
    let needle = needle.as_bytes();
    if needle.is_empty() || hay.len() < needle.len() {
        return None;
    }
    (0..=hay.len() - needle.len())
        .find(|&index| hay[index..index + needle.len()].eq_ignore_ascii_case(needle))
}

/* ------------------------------- Pun pool ------------------------------- */
/* Mirrors `flutter/lib/data/puns.dart` and `PLAY_PUNS` in trash.js. */

const PLAY_PUNS: &[&str] = &[
    "使用技能要说技能",
    "听到爆点拿出盘盘",
    "听到报点丢枪",
    "听到报点蹲下",
    "全程只能使用鬼魅",
    "全程禁止使用跳跃",
    "只能用英语交流",
    "全程禁止使用Q技能",
    "全程禁止使用C技能",
    "全程禁止使用E技能",
    "全程禁止使用技能",
    "不许拆包/下包",
    "不能进入爆能器部署区域",
    "只能刀人",
    "只能使用冲锋枪",
    "只能使用手枪",
    "全程必须开镜",
    "无准星",
    "不能用皮肤",
    "只能用一个弹夹",
    "只能瞄地走路",
    "只能打对面战绩垫底的",
    "全程模仿所选角色语音",
    "说话只能用成语",
    "只能用骇灵和标配",
    "只能用技能",
    "不能发枪/要枪",
    "不许起甲",
    "灵敏度最低",
    "灵敏度拉满",
    "灵敏度减半",
    "灵敏度翻倍",
    "只能用鸟狙和标配",
    "只能跑打",
    "每小局报三次自己的位置给对方",
    "当宝宝，对队内实时第一名提供情绪价值",
    "不/只能静步",
    "只能蹲下走路（半场）",
    "限喷子（半场）",
    "开枪键与跳绑一起（半场）",
    "大冒险（不过分即可）",
    "真心话（不过分即可）",
    "开一枪丢一次枪",
    "开一枪喷漆一次",
    "退弹（只能用每个弹夹最后一发）",
    "小姐（每杀一个人说：老板走好。每次被击杀说：mua+对方id）",
    "殉情（队内第一阵亡，需要跟着一起）",
    "只能前往a包点",
    "只能前往b包点",
    "所有人喊乌萨奇都得喊“到！”（开局把这个规则告知对面）",
    "螃蟹（只能AD移动）",
    "定身（只要有人释放技能定身2s）",
    "士兵（不能后退）",
    "泉水指挥官（不能对枪）",
    "走地鸡（只能选择一突且不能脱离地面和不能高速位移）",
    "唱一首歌",
    "all in（每把都花光所有的钱）",
    "队伍里任何人造成击杀喊“Banana！”",
    "只能跳着走路",
    "游戏限制30帧",
    "喵星人（本局只能喵喵喵～不能不出声）",
    "诗仙（场上人数每减一，读一句诗）",
    "纯净对局（以字为单位，每说一个脏字，局内上下蹲十个）",
    "残局高手（只在仅剩一人时可以使用枪械道具）",
    "哑巴甜双（有路人的情况下，选一位路人与其哑巴甜双互动，不打字不说话，只给枪贴图、蹲下、摇头、点头等）",
    "甜双（选一位在场的同性朋友甜双一把，可由对方选择甜双称呼）",
    "夹子音（用夹子音说一整局话）",
    "人皇双（选一个人皇双一把）",
    "不吸二手烟（只能选择烟位且只能给脚下的烟）",
    "咩啊咩啊（这局只能用粤语交流）",
    "鸡同鸭讲（这局只能用方言交流）",
    "面壁思过（杀一个人要面对墙站 2 秒）",
    "画地为牢（杀一个人原地转 2 圈）",
    "胡言乱语（必须回答所有人的问题，但回答内容不能与问题相关）",
    "白痴（别人与你说话不能回应，但不可全程闭麦）",
    "痴呆（每句话结尾都要加上“阿巴阿巴”）",
    "歌手（所有沟通内容必须以歌唱的形式唱出）",
    "妃子（随机选择一人为皇上，你扮演妃子，必须以臣妾自称）",
    "武器盲盒（本局只能使用捡到的枪械）",
    "反向报点（例如：敌人在A你需要报B）",
    "幸运之子（免受惩罚）",
    "Double（再抽两个惩罚）",
    "翻译官（指定一人本局只能喵喵喵，你要翻译他的每句话）",
    "π（本局结束战绩只能是「3/1/4或3/14/n或31/4/n」）",
    "贴贴（本局结束之前与任意一人贴贴5秒以上）",
    "复读机（所有人讲话你都要复述一遍，包括文字）",
    "老鼠（只能偷背身）",
    "快抢（必须第一个锁定英雄，否则再抽两个；开局再抽自认倒霉）",
    "自恋狂（本局必须一直夸自己）",
    "擂主（本局MVP守擂成功，否则Double；队友MVP免下局惩罚，路人MVP全员Double）",
    "无声游戏（关闭游戏声音，保留语音）",
    "赌徒（预测每回合胜负，错误则下回合你的资金由队友支配）",
    "超级赌徒（防守方预测对方打A/B/C，以下包为准，每错一次下局惩罚+1，太多可以分期）",
    "乱赌（预测自己本局ACS，误差超过正负30则Double）",
    "主仆（指定一人与其绑定主仆关系，你为仆人）",
    "鸭王（每句话都得押韵）",
    "行勿语（说话时角色不得有任何操作，包括移动、开枪、技能）",
    "敌我不分（关闭人物高光轮廓以及弹道显示）",
    "错位（技能按键分别改为O、P、K、L）",
    "反向（上半场W与S互换，下半场A与D互换）",
];

/* --------------------------------- Tests -------------------------------- */

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::Body,
        http::{Method, Request},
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
        std::env::temp_dir().join(format!("citro-ai-{tag}-{}-{nanos}", std::process::id()))
    }

    fn state_with_key(tag: &str, key: &str) -> Result<AppState, Box<dyn std::error::Error>> {
        let dir = temp_dir(tag);
        std::fs::create_dir_all(&dir)?;
        let data = DataStore::open(&dir)?;
        let cfg = Config {
            host: "127.0.0.1".to_owned(),
            port: 0,
            data_dir: dir,
            glm_api_key: key.to_owned(),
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

    fn post_request(uri: &str, body: Value) -> Result<Request<Body>, Box<dyn std::error::Error>> {
        Ok(Request::builder()
            .method(Method::POST)
            .uri(uri)
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(serde_json::to_vec(&body)?))?)
    }

    fn get_request(uri: &str) -> Result<Request<Body>, Box<dyn std::error::Error>> {
        Ok(Request::builder()
            .method(Method::GET)
            .uri(uri)
            .body(Body::empty())?)
    }

    #[tokio::test]
    async fn ai_returns_503_without_key() -> TestResult {
        let state = state_with_key("no-key", "")?;
        let response = send(
            &state,
            post_request(
                "/api/ai",
                json!({"messages": [{"role": "user", "content": "hi"}]}),
            )?,
        )
        .await?;
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(
            read_json(response).await?,
            json!({"err": "AI 服务暂未配置"})
        );
        Ok(())
    }

    #[tokio::test]
    async fn asr_returns_503_without_key() -> TestResult {
        let state = state_with_key("asr-no-key", "")?;
        let response = send(&state, post_request("/api/asr", json!({"audio": "x"}))?).await?;
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(
            read_json(response).await?,
            json!({"err": "AI 服务暂未配置"})
        );
        Ok(())
    }

    #[tokio::test]
    async fn ai_rejects_unsupported_image_url() -> TestResult {
        let state = state_with_key("image", "test-key")?;
        let body = json!({
            "messages": [{
                "role": "user",
                "content": [{"type": "image_url", "image_url": {"url": "http://example.com/a.png"}}]
            }]
        });
        let response = send(&state, post_request("/api/ai", body)?).await?;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        assert_eq!(read_json(response).await?, json!({"err": "图片格式不支持"}));
        Ok(())
    }

    #[tokio::test]
    async fn ai_rejects_oversized_dialogue() -> TestResult {
        let state = state_with_key("long", "test-key")?;
        let body = json!({
            "messages": [{"role": "user", "content": "a".repeat(AI_TEXT_MAX + 1)}]
        });
        let response = send(&state, post_request("/api/ai", body)?).await?;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        assert_eq!(read_json(response).await?, json!({"err": "对话内容过长"}));
        Ok(())
    }

    #[tokio::test]
    async fn ai_rejects_missing_messages() -> TestResult {
        let state = state_with_key("empty", "test-key")?;
        let response = send(&state, post_request("/api/ai", json!({}))?).await?;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        assert_eq!(read_json(response).await?, json!({"err": "缺少对话内容"}));
        Ok(())
    }

    #[tokio::test]
    async fn weather_rejects_invalid_coordinates() -> TestResult {
        let state = state_with_key("weather", "")?;
        let response = send(&state, get_request("/api/weather?lat=abc&lon=1")?).await?;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        assert_eq!(read_json(response).await?, json!({"err": "坐标无效"}));
        Ok(())
    }

    #[tokio::test]
    async fn geocode_rejects_invalid_city() -> TestResult {
        let state = state_with_key("geocode", "")?;
        let long_query = "a".repeat(41);
        let response = send(
            &state,
            get_request(&format!("/api/weather/geocode?q={long_query}"))?,
        )
        .await?;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        assert_eq!(read_json(response).await?, json!({"err": "城市名无效"}));

        let response = send(&state, get_request("/api/weather/geocode?q=%20")?).await?;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        Ok(())
    }

    #[tokio::test]
    async fn play_puns_use_public_cors() -> TestResult {
        let state = state_with_key("puns", "")?;
        let response = send(&state, get_request("/api/play/puns")?).await?;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response
                .headers()
                .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                .and_then(|value| value.to_str().ok()),
            Some("*")
        );
        let payload = read_json(response).await?;
        assert_eq!(payload["ok"], json!(true));
        assert_eq!(payload["puns"].as_array().map(Vec::len), Some(100));
        assert_eq!(PLAY_PUNS.len(), 100);
        Ok(())
    }

    #[tokio::test]
    async fn play_requires_identity() -> TestResult {
        let state = state_with_key("play-id", "")?;
        let response = send(&state, post_request("/api/play", json!({}))?).await?;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        assert_eq!(read_json(response).await?, json!({"err": "缺少身份标识"}));
        Ok(())
    }

    #[tokio::test]
    async fn play_list_defaults_without_identity() -> TestResult {
        let state = state_with_key("play-list", "")?;
        let response = send(&state, get_request("/api/play?deviceId=short")?).await?;
        assert_eq!(response.status(), StatusCode::OK);
        let payload = read_json(response).await?;
        assert_eq!(payload["ok"], json!(true));
        assert_eq!(payload["cd"].as_i64(), Some(0));
        assert_eq!(payload["records"].as_array().map(Vec::len), Some(0));
        assert_eq!(payload["mine"].as_array().map(Vec::len), Some(0));
        Ok(())
    }

    #[tokio::test]
    async fn play_draw_records_guest_history() -> TestResult {
        let state = state_with_key("play-guest", "")?;
        let device = "abcdefghijkl";

        let first = send(
            &state,
            post_request("/api/play", json!({"deviceId": device}))?,
        )
        .await?;
        assert_eq!(first.status(), StatusCode::OK);
        let first_payload = read_json(first).await?;
        let first_text = first_payload["t"].as_str().ok_or("missing t")?.to_owned();
        assert!(PLAY_PUNS.contains(&first_text.as_str()));
        assert_eq!(first_payload["records"].as_array().map(Vec::len), Some(1));
        assert_eq!(first_payload["mine"].as_array().map(Vec::len), Some(1));
        assert_eq!(first_payload["records"][0]["name"], json!("游客"));
        assert_eq!(first_payload["records"][0]["you"], json!(true));

        let second = send(
            &state,
            post_request("/api/play", json!({"deviceId": device}))?,
        )
        .await?;
        assert_eq!(second.status(), StatusCode::OK);
        let second_payload = read_json(second).await?;
        let second_text = second_payload["t"].as_str().ok_or("missing t")?;
        assert_ne!(first_text, second_text);

        let history = state.data.get("play");
        assert_eq!(
            history["history"][format!("g:{device}")]
                .as_array()
                .map(Vec::len),
            Some(2)
        );
        Ok(())
    }
}
