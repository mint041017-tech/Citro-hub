//! misc: home layout, todo, calendar, ledger, mbti, kei, moyu, history.
//!
//! Ported 1:1 from `trash/trash.js` (routes at trash.js:4934-5143,
//! trash.js:5429-5469 and trash.js:5493-5534; the astro bridge used by
//! `/api/history/today` mirrors trash.js:2637-2805). See
//! `server-rust/CONTRACT.md` for the handler contract; this file is owned by a
//! single agent at a time.
//!
//! The four "blob" routes (`home/layout`, `todo`, `calendar`, `ledger`) and the
//! two "list" routes (`mbti`, `kei`) are opaque per-account pass-throughs: the
//! client owns the schema, the server only validates the envelope, the JSON size
//! and the per-IP rate limit.

use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

use axum::{
    body::Bytes,
    extract::State,
    http::{header, HeaderValue, Method, StatusCode},
    response::{IntoResponse, Response},
    routing::any,
    Router,
};
use serde_json::{json, Map, Value};

use crate::{
    api::users,
    auth::{Auth, Me},
    error::{ApiError, ApiResult},
    http::{self, ClientIp, Qs},
    state::AppState,
    time,
};

const LOGIN_MSG: &str = "请先登录后再操作";
const NO_USER_MSG: &str = "账号不存在";
const TOO_MANY_MSG: &str = "操作太频繁";
const TOO_MANY_SOON: &str = "操作太频繁，稍后再试";
const WINDOW_MS: i64 = 60_000;
/// `readJsonOrEmpty(req)` without an explicit limit: 16 KB.
const BODY_MAX: usize = 16_384;

/// Routes owned by this module. The lead wires the returned router into
/// `crate::api::router()`.
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/home/layout", any(home_layout))
        .route("/api/todo", any(todo))
        .route("/api/calendar", any(calendar))
        .route("/api/ledger", any(ledger))
        .route("/api/mbti", any(mbti))
        .route("/api/kei", any(kei))
        .route("/api/moyu/config", any(moyu_config))
        .route("/api/history/today", any(history_today))
}

/* ------------------------------- handlers ------------------------------- */

/// `GET|POST /api/home/layout` — the home-screen widget layout.
async fn home_layout(
    State(state): State<AppState>,
    Auth(session): Auth,
    ip: ClientIp,
    method: Method,
    body: Bytes,
) -> ApiResult<Response> {
    if method != Method::GET && method != Method::POST {
        return Ok(not_found());
    }
    let me = require(&session)?;
    blob(
        &state,
        me,
        &ip,
        &method,
        &body,
        &BlobSpec {
            key: "layout",
            store: "homeLayout",
            at: "homeLayoutAt",
            scope: "home-layout",
            body_max: 64 * 1024,
            json_max: 24_000,
            invalid: "布局数据无效",
            too_large: "布局数据过大",
            echo_at: false,
        },
    )
}

/// `GET|POST /api/todo` — tasks / lists / categories / reviews / moods.
async fn todo(
    State(state): State<AppState>,
    Auth(session): Auth,
    ip: ClientIp,
    method: Method,
    body: Bytes,
) -> ApiResult<Response> {
    if method != Method::GET && method != Method::POST {
        return Ok(not_found());
    }
    let me = require(&session)?;
    blob(&state, me, &ip, &method, &body, &TODO_SPEC)
}

/// `GET|POST /api/calendar` — countdowns and anniversaries.
async fn calendar(
    State(state): State<AppState>,
    Auth(session): Auth,
    ip: ClientIp,
    method: Method,
    body: Bytes,
) -> ApiResult<Response> {
    if method != Method::GET && method != Method::POST {
        return Ok(not_found());
    }
    let me = require(&session)?;
    blob(&state, me, &ip, &method, &body, &CALENDAR_SPEC)
}

/// `GET|POST /api/ledger` — bills / categories / monthly budgets.
async fn ledger(
    State(state): State<AppState>,
    Auth(session): Auth,
    ip: ClientIp,
    method: Method,
    body: Bytes,
) -> ApiResult<Response> {
    if method != Method::GET && method != Method::POST {
        return Ok(not_found());
    }
    let me = require(&session)?;
    blob(&state, me, &ip, &method, &body, &LEDGER_SPEC)
}

/// `GET|POST /api/mbti` — test history (max 30 rows).
async fn mbti(
    State(state): State<AppState>,
    Auth(session): Auth,
    ip: ClientIp,
    method: Method,
    body: Bytes,
) -> ApiResult<Response> {
    if method != Method::GET && method != Method::POST {
        return Ok(not_found());
    }
    let me = require(&session)?;
    list(&state, me, &ip, &method, &body, &MBTI_SPEC)
}

/// `GET|POST /api/kei` — twelve-archetype relationship profiles (max 20 rows).
async fn kei(
    State(state): State<AppState>,
    Auth(session): Auth,
    ip: ClientIp,
    method: Method,
    body: Bytes,
) -> ApiResult<Response> {
    if method != Method::GET && method != Method::POST {
        return Ok(not_found());
    }
    let me = require(&session)?;
    list(&state, me, &ip, &method, &body, &KEI_SPEC)
}

/// `GET|PUT|POST /api/moyu/config` — work/break schedule for the "slack off"
/// calendar. Unlike the other routes the rate limit runs before the user lookup
/// and an unknown account answers 401 (not 404), exactly like Node.
async fn moyu_config(
    State(state): State<AppState>,
    Auth(session): Auth,
    ip: ClientIp,
    method: Method,
    body: Bytes,
) -> ApiResult<Response> {
    let me = require(&session)?;
    if state.rate.limited(&ip.0, "moyu_cfg", 30, WINDOW_MS) {
        return Err(ApiError::too_many(TOO_MANY_SOON));
    }
    let user = users::find_user(&state.data, &me.name)
        .ok_or_else(|| ApiError::unauthorized(NO_USER_MSG))?;

    if method == Method::GET {
        return Ok(http::ok(&json!({
            "ok": true,
            "config": or_null(user.get("moyuConfig")),
            "updated": or_zero(user.get("moyuUpdated")),
        })));
    }
    if method != Method::PUT && method != Method::POST {
        return Err(ApiError::new(
            StatusCode::METHOD_NOT_ALLOWED,
            "支持 GET / PUT / POST",
        ));
    }

    let body = read_json_or_empty(&body, BODY_MAX);
    let cfg = body
        .get("config")
        .cloned()
        .filter(|value| value.is_object())
        .unwrap_or(Value::Null);
    let rest = match cfg.get("rest") {
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(js_number)
            .filter(|day| (0.0..=6.0).contains(day))
            .map(js_num_value)
            .collect::<Vec<Value>>(),
        _ => return Err(ApiError::bad("摸鱼配置格式不正确")),
    };
    let start = js_string(cfg.get("start"));
    let end = js_string(cfg.get("end"));
    if !is_hhmm(&start) || !is_hhmm(&end) {
        return Err(ApiError::bad("摸鱼配置格式不正确"));
    }

    /* Lunch break is optional, but when present it must be a valid window. */
    let break_start = cfg.get("breakStart");
    let break_end = cfg.get("breakEnd");
    let (brk_s, brk_e) = if js_truthy(break_start) || js_truthy(break_end) {
        let bs = js_string(break_start);
        let be = js_string(break_end);
        if !is_hhmm(&bs) || !is_hhmm(&be) || bs >= be {
            return Err(ApiError::bad("中途休息时间不正确"));
        }
        (Value::String(bs), Value::String(be))
    } else {
        (Value::Null, Value::Null)
    };

    let mut out = Map::new();
    out.insert("rest".to_owned(), Value::Array(rest));
    out.insert("start".to_owned(), Value::String(start));
    out.insert("end".to_owned(), Value::String(end));
    out.insert("breakStart".to_owned(), brk_s);
    out.insert("breakEnd".to_owned(), brk_e);
    let config = Value::Object(out);
    let updated = time::now_ms();
    set_fields(
        &state,
        &me.name,
        &[
            ("moyuConfig", config.clone()),
            ("moyuUpdated", json!(updated)),
        ],
    )?;
    Ok(http::ok(&json!({
        "ok": true,
        "config": config,
        "updated": updated,
    })))
}

/// `GET /api/history/today?force=1` — "this day in history", cached per day.
/// Public (no login); 10 refreshes per minute per IP when the cache misses.
async fn history_today(
    State(state): State<AppState>,
    ip: ClientIp,
    method: Method,
    qs: Qs,
) -> ApiResult<Response> {
    if method != Method::GET {
        return Ok(not_found());
    }
    let force = qs.get("force") == Some("1");
    let today = time::day_str();

    if !force {
        if let Some(hit) = history_cache_hit(&state.data.get("history-today"), &today) {
            return Ok(http::ok(&hit));
        }
    }

    if state.rate.limited(&ip.0, "history", 10, WINDOW_MS) {
        return Err(ApiError::too_many("刷新太快啦，稍后再试"));
    }

    let month = today
        .get(5..7)
        .and_then(|part| part.parse::<i64>().ok())
        .unwrap_or(0);
    let day_of_month = today
        .get(8..10)
        .and_then(|part| part.parse::<i64>().ok())
        .unwrap_or(0);

    match run_astro("history", json!({ "month": month, "day": day_of_month })).await {
        Ok(result) => {
            let items = result.get("items").and_then(Value::as_array);
            let usable =
                js_truthy(result.get("ok")) && items.map(|list| !list.is_empty()).unwrap_or(false);
            if !usable {
                let message = js_string(result.get("err"));
                let message = if message.is_empty() {
                    "历史上的今天生成失败".to_owned()
                } else {
                    message
                };
                return Err(ApiError::bad_gateway(message));
            }
            let items = result
                .get("items")
                .cloned()
                .unwrap_or_else(|| Value::Array(Vec::new()));
            let source = or_default(result.get("source"), "ai");
            let ts = time::now_ms();
            state.data.put(
                "history-today",
                json!({
                    "date": today,
                    "items": items,
                    "source": source,
                    "ts": ts,
                }),
            )?;
            Ok(http::ok(&json!({
                "ok": true,
                "cached": false,
                "date": today,
                "items": items,
                "source": source,
                "ts": ts,
            })))
        }
        Err(err) => Err(ApiError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            truncate(&err.message, 400),
        )),
    }
}

/* --------------------------- shared blob / list --------------------------- */

struct BlobSpec {
    /// Request / response key (`layout`, `todo`, ...).
    key: &'static str,
    /// Field stored on the user record (`homeLayout`, `todo`, ...).
    store: &'static str,
    /// Field holding the last-write timestamp on the user record.
    at: &'static str,
    scope: &'static str,
    body_max: usize,
    /// `JSON.stringify(value).length` ceiling (UTF-16 units, like JS).
    json_max: usize,
    invalid: &'static str,
    too_large: &'static str,
    /// Whether the POST reply echoes `at` (calendar/ledger do, todo/layout do not).
    echo_at: bool,
}

const TODO_SPEC: BlobSpec = BlobSpec {
    key: "todo",
    store: "todo",
    at: "todoAt",
    scope: "todo",
    body_max: 260 * 1024,
    json_max: 200_000,
    invalid: "待办数据无效",
    too_large: "待办数据过大",
    echo_at: false,
};

const CALENDAR_SPEC: BlobSpec = BlobSpec {
    key: "calendar",
    store: "calendar",
    at: "calendarAt",
    scope: "calendar",
    body_max: 260 * 1024,
    json_max: 200_000,
    invalid: "日历数据无效",
    too_large: "日历数据过大",
    echo_at: true,
};

const LEDGER_SPEC: BlobSpec = BlobSpec {
    key: "ledger",
    store: "ledger",
    at: "ledgerAt",
    scope: "ledger",
    body_max: 1100 * 1024,
    json_max: 1_000_000,
    invalid: "账本数据无效",
    too_large: "账本数据过大",
    echo_at: true,
};

struct ListSpec {
    key: &'static str,
    store: &'static str,
    at: &'static str,
    scope: &'static str,
    body_max: usize,
    cap: usize,
    invalid: &'static str,
    too_large: &'static str,
}

const MBTI_SPEC: ListSpec = ListSpec {
    key: "history",
    store: "mbtiHistory",
    at: "mbtiAt",
    scope: "mbti",
    body_max: 240 * 1024,
    cap: 30,
    invalid: "测试历史数据无效",
    too_large: "测试历史数据过大",
};

const KEI_SPEC: ListSpec = ListSpec {
    key: "history",
    store: "keiHistory",
    at: "keiAt",
    scope: "kei",
    body_max: 240 * 1024,
    cap: 20,
    invalid: "测试档案数据无效",
    too_large: "测试档案数据过大",
};

/// `GET` returns `{<key>: <blob>|null, at: <ms>|0}`; `POST` validates, stores and
/// answers `{ok:true}` (plus `at` for calendar/ledger).
fn blob(
    state: &AppState,
    me: &Me,
    ip: &ClientIp,
    method: &Method,
    body: &Bytes,
    spec: &BlobSpec,
) -> ApiResult<Response> {
    let user = find_user(state, me)?;
    if *method == Method::GET {
        let mut payload = Map::new();
        payload.insert(spec.key.to_owned(), or_null(user.get(spec.store)));
        payload.insert("at".to_owned(), or_zero(user.get(spec.at)));
        return Ok(http::ok(&Value::Object(payload)));
    }
    if state.rate.limited(&ip.0, spec.scope, 60, WINDOW_MS) {
        return Err(ApiError::too_many(TOO_MANY_MSG));
    }
    let parsed = read_json_or_empty(body, spec.body_max);
    let Some(value) = parsed.get(spec.key).filter(|value| is_object_like(value)) else {
        return Err(ApiError::bad(spec.invalid));
    };
    /* Arrays pass Node's `typeof === 'object'` check, so they pass here too. */
    if js_len(value) > spec.json_max {
        return Err(ApiError::bad(spec.too_large));
    }
    let at = time::now_ms();
    set_fields(
        state,
        &me.name,
        &[(spec.store, value.clone()), (spec.at, json!(at))],
    )?;
    if spec.echo_at {
        Ok(http::ok(&json!({ "ok": true, "at": at })))
    } else {
        Ok(http::ok(&json!({ "ok": true })))
    }
}

/// `GET` returns `{history: [...], at: <ms>|0}`; `POST` keeps the plain-object
/// rows only and caps the list (`slice(0, cap)`).
fn list(
    state: &AppState,
    me: &Me,
    ip: &ClientIp,
    method: &Method,
    body: &Bytes,
    spec: &ListSpec,
) -> ApiResult<Response> {
    let user = find_user(state, me)?;
    if *method == Method::GET {
        let history = match user.get(spec.store) {
            Some(Value::Array(rows)) => Value::Array(rows.clone()),
            _ => Value::Array(Vec::new()),
        };
        return Ok(http::ok(&json!({
            "history": history,
            "at": or_zero(user.get(spec.at)),
        })));
    }
    if state.rate.limited(&ip.0, spec.scope, 60, WINDOW_MS) {
        return Err(ApiError::too_many(TOO_MANY_MSG));
    }
    let parsed = read_json_or_empty(body, spec.body_max);
    let Some(Value::Array(rows)) = parsed.get(spec.key) else {
        return Err(ApiError::bad(spec.invalid));
    };
    let rows: Vec<Value> = rows
        .iter()
        .filter(|row| row.is_object())
        .take(spec.cap)
        .cloned()
        .collect();
    let history = Value::Array(rows);
    if js_len(&history) > 200_000 {
        return Err(ApiError::bad(spec.too_large));
    }
    let at = time::now_ms();
    set_fields(
        state,
        &me.name,
        &[(spec.store, history), (spec.at, json!(at))],
    )?;
    Ok(http::ok(&json!({ "ok": true, "at": at })))
}

/// Cached `/api/history/today` payload, or `None` when the file is stale,
/// empty, or not a plain object (Node ignores array files — trash.js:1138).
fn history_cache_hit(cached: &Value, today: &str) -> Option<Value> {
    let Value::Object(map) = cached else {
        return None;
    };
    if map.get("date").and_then(Value::as_str) != Some(today) {
        return None;
    }
    let items = map.get("items")?;
    match items {
        Value::Array(rows) if rows.is_empty() => return None,
        Value::Array(_) => {}
        _ => return None,
    }
    Some(json!({
        "ok": true,
        "cached": true,
        "date": map.get("date").cloned().unwrap_or(Value::Null),
        "items": items.clone(),
        "source": or_default(map.get("source"), "ai"),
        "ts": or_zero(map.get("ts")),
    }))
}

/* ------------------------------ Node helpers ------------------------------ */

fn require(session: &Option<Me>) -> ApiResult<&Me> {
    session
        .as_ref()
        .ok_or_else(|| ApiError::unauthorized(LOGIN_MSG))
}

fn find_user(state: &AppState, me: &Me) -> ApiResult<Value> {
    users::find_user(&state.data, &me.name).ok_or_else(|| ApiError::not_found(NO_USER_MSG))
}

/// `saveUsers()` after assigning a handful of fields on the account record.
fn set_fields(state: &AppState, name: &str, fields: &[(&str, Value)]) -> ApiResult<()> {
    state.data.update("users", |doc| {
        if let Some(list) = doc.get_mut("users").and_then(Value::as_array_mut) {
            if let Some(user) = list
                .iter_mut()
                .find(|user| user.get("name").and_then(Value::as_str) == Some(name))
            {
                if let Some(map) = user.as_object_mut() {
                    for (key, value) in fields {
                        map.insert((*key).to_owned(), value.clone());
                    }
                }
            }
        }
    })?;
    Ok(())
}

/// `readJsonOrEmpty(req, max)` followed by the caller's `|| {}`: an oversized or
/// unparsable body degrades to an empty object instead of a 413.
fn read_json_or_empty(body: &Bytes, max: usize) -> Value {
    let empty = || Value::Object(Map::new());
    if body.len() > max {
        return empty();
    }
    let text = String::from_utf8_lossy(body);
    serde_json::from_str::<Value>(&text).unwrap_or_else(|_| empty())
}

/// `typeof value === 'object'` (null excluded, arrays included).
fn is_object_like(value: &Value) -> bool {
    matches!(value, Value::Object(_) | Value::Array(_))
}

/// `value || null`.
fn or_null(value: Option<&Value>) -> Value {
    match value {
        Some(value) if js_truthy(Some(value)) => value.clone(),
        _ => Value::Null,
    }
}

/// `value || 0`.
fn or_zero(value: Option<&Value>) -> Value {
    match value {
        Some(value) if js_truthy(Some(value)) => value.clone(),
        _ => json!(0),
    }
}

/// `value || '<fallback>'`.
fn or_default(value: Option<&Value>, fallback: &str) -> Value {
    match value {
        Some(value) if js_truthy(Some(value)) => value.clone(),
        _ => Value::String(fallback.to_owned()),
    }
}

fn js_truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(flag)) => *flag,
        Some(Value::Number(number)) => number
            .as_f64()
            .map(|number| number != 0.0 && !number.is_nan())
            .unwrap_or(false),
        Some(Value::String(text)) => !text.is_empty(),
        Some(Value::Array(_)) | Some(Value::Object(_)) => true,
    }
}

/// `String(value || '')`.
fn js_string(value: Option<&Value>) -> String {
    match value {
        None | Some(Value::Null) | Some(Value::Bool(false)) => String::new(),
        Some(Value::Number(number)) if number.as_f64() == Some(0.0) => String::new(),
        Some(Value::String(text)) => text.clone(),
        Some(Value::Number(number)) => number.to_string(),
        Some(Value::Bool(true)) => "true".to_owned(),
        Some(other) => other.to_string(),
    }
}

/// `Number(value)` — `None` stands for `NaN`.
fn js_number(value: &Value) -> Option<f64> {
    match value {
        Value::Null => Some(0.0),
        Value::Bool(flag) => Some(if *flag { 1.0 } else { 0.0 }),
        Value::Number(number) => number.as_f64(),
        Value::String(text) => js_number_from_str(text),
        Value::Array(items) => match items.len() {
            0 => Some(0.0),
            1 => js_number(&items[0]),
            _ => None,
        },
        Value::Object(_) => None,
    }
}

fn js_number_from_str(text: &str) -> Option<f64> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Some(0.0);
    }
    let lower = trimmed.to_ascii_lowercase();
    if let Some(digits) = lower.strip_prefix("0x") {
        return u64::from_str_radix(digits, 16)
            .ok()
            .map(|value| value as f64);
    }
    if lower == "infinity" || lower == "+infinity" {
        return Some(f64::INFINITY);
    }
    if lower == "-infinity" {
        return Some(f64::NEG_INFINITY);
    }
    trimmed.parse::<f64>().ok()
}

/// Serialize a `Number()` result the way `JSON.stringify` would: integral values
/// print without a fractional part (`3`, not `3.0`).
fn js_num_value(number: f64) -> Value {
    if number.is_finite() && number.fract() == 0.0 && number.abs() < 9_007_199_254_740_992.0 {
        return json!(number as i64);
    }
    serde_json::Number::from_f64(number)
        .map(Value::Number)
        .unwrap_or(Value::Null)
}

/// `JSON.stringify(value).length` — JS counts UTF-16 code units.
fn js_len(value: &Value) -> usize {
    value.to_string().encode_utf16().count()
}

/// `String.prototype.slice(0, max)` for messages.
fn truncate(text: &str, max: usize) -> String {
    let mut out = String::new();
    for ch in text.chars() {
        if out.encode_utf16().count() + ch.len_utf16() > max {
            break;
        }
        out.push(ch);
    }
    out
}

/// `/^([01]\d|2[0-3]):[0-5]\d$/` — "HH:MM" in 24h time.
fn is_hhmm(text: &str) -> bool {
    let bytes = text.as_bytes();
    if bytes.len() != 5 || bytes[2] != b':' {
        return false;
    }
    if !bytes
        .iter()
        .enumerate()
        .all(|(index, byte)| index == 2 || byte.is_ascii_digit())
    {
        return false;
    }
    let hour = i32::from(bytes[0] - b'0') * 10 + i32::from(bytes[1] - b'0');
    let minute = i32::from(bytes[3] - b'0') * 10 + i32::from(bytes[4] - b'0');
    (0..=23).contains(&hour) && (0..=59).contains(&minute)
}

/// Node's catch-all for a known path with an unsupported method:
/// `cors(res, 404, 'text/plain', 'Not Found')` (trash.js:5817).
fn not_found() -> Response {
    let mut response = (StatusCode::NOT_FOUND, "Not Found").into_response();
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/plain; charset=utf-8"),
    );
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

/* ---------------------------- astro subprocess ---------------------------- */
/*
 * `/api/history/today` shells out to `astro.py history` (trash.js:5493-5534).
 * `crate::api::astro` owns its own private copy of this bridge — it does not
 * export one — so the few functions below are a minimal local port of
 * trash.js:2637-2805 / astro.rs:499-790. Candidate resolution, the `version`
 * probe and the timeout semantics are identical.
 */

const DEFAULT_TIMEOUT_MS: u64 = 30_000;
const INTERPRET_TIMEOUT_MS: u64 = 60_000;
const MAX_OUTPUT: usize = 16 * 1024 * 1024;

struct AstroError {
    message: String,
    /// Empty stdout: Node re-probes the interpreter and retries once.
    no_output: bool,
}

impl AstroError {
    fn plain(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            no_output: false,
        }
    }

    fn no_output(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            no_output: true,
        }
    }
}

#[derive(Default)]
struct AstroCache {
    script: Option<String>,
    py: Option<String>,
}

fn astro_cache() -> &'static Mutex<AstroCache> {
    static CACHE: OnceLock<Mutex<AstroCache>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(AstroCache::default()))
}

fn cache_lock() -> MutexGuard<'static, AstroCache> {
    match astro_cache().lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    }
}

fn env_value(key: &str) -> Option<String> {
    std::env::var(key)
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

fn current_dir() -> PathBuf {
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

fn script_candidates() -> Vec<String> {
    let mut candidates = Vec::new();
    if let Some(value) = env_value("ASTRO_SCRIPT") {
        candidates.push(value);
    }
    let cwd = current_dir();
    candidates.push(
        cwd.join("..")
            .join("zodiac-ai")
            .join("astro.py")
            .to_string_lossy()
            .into_owned(),
    );
    candidates.push("/www/zodiac-ai/astro.py".to_owned());
    candidates.push(cwd.join("astro.py").to_string_lossy().into_owned());
    candidates
}

fn py_candidates() -> Vec<String> {
    let mut candidates = Vec::new();
    if let Some(value) = env_value("ASTRO_PY") {
        candidates.push(value);
    }
    let cwd = current_dir();
    candidates.push(
        cwd.join("venv")
            .join("bin")
            .join("python3")
            .to_string_lossy()
            .into_owned(),
    );
    for venv in ["venv", ".venv"] {
        candidates.push(
            cwd.join("..")
                .join("zodiac-ai")
                .join(venv)
                .join("bin")
                .join("python3")
                .to_string_lossy()
                .into_owned(),
        );
    }
    candidates.push("/www/zodiac-ai/venv/bin/python3".to_owned());
    candidates.push("/www/zodiac-ai/.venv/bin/python3".to_owned());
    candidates.push("python3".to_owned());
    candidates.push("python".to_owned());
    candidates
}

fn timeout_ms(key: &str, fallback: u64) -> u64 {
    std::env::var(key)
        .ok()
        .and_then(|raw| raw.trim().parse::<u64>().ok())
        .filter(|value| *value > 0)
        .unwrap_or(fallback)
}

fn resolve_script() -> Option<String> {
    if let Some(script) = cache_lock().script.clone() {
        return Some(script);
    }
    let found = script_candidates()
        .into_iter()
        .find(|candidate| std::path::Path::new(candidate).exists());
    if let Some(script) = found.as_ref() {
        cache_lock().script = Some(script.clone());
    }
    found
}

fn read_capped(pipe: &mut impl Read) -> Vec<u8> {
    let mut collected = Vec::new();
    let mut buffer = [0u8; 8192];
    loop {
        match pipe.read(&mut buffer) {
            Ok(0) => break,
            Ok(read) => {
                let room = MAX_OUTPUT.saturating_sub(collected.len());
                if room > 0 {
                    collected.extend_from_slice(&buffer[..read.min(room)]);
                }
            }
            Err(_) => break,
        }
    }
    collected
}

/// Blocking `execFile`: JSON in on stdin, one JSON value out on stdout.
fn exec_astro_blocking(
    py: &str,
    script: &str,
    mode: &str,
    input: &str,
    timeout: u64,
) -> Result<Value, AstroError> {
    let mut command = Command::new(py);
    command
        .arg(script)
        .arg(mode)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW == windowsHide
    }

    let mut child = command
        .spawn()
        .map_err(|err| AstroError::no_output(format!("星盘计算未返回结果：{err} ")))?;

    if let Some(mut pipe) = child.stdin.take() {
        // Payloads are tiny (month/day); a blocked write cannot fill the pipe.
        let _ = pipe.write_all(input.as_bytes());
    }

    let stdout_reader = child
        .stdout
        .take()
        .map(|mut pipe| std::thread::spawn(move || read_capped(&mut pipe)));
    let stderr_reader = child
        .stderr
        .take()
        .map(|mut pipe| std::thread::spawn(move || read_capped(&mut pipe)));

    let deadline = Instant::now() + Duration::from_millis(timeout.max(1));
    let mut timed_out = false;
    let mut wait_error: Option<String> = None;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {}
            Err(err) => {
                wait_error = Some(err.to_string());
                let _ = child.kill();
                break;
            }
        }
        if Instant::now() >= deadline {
            timed_out = true;
            let _ = child.kill();
            let _ = child.wait();
            break;
        }
        std::thread::sleep(Duration::from_millis(10));
    }

    let stdout = stdout_reader
        .map(|handle| handle.join().unwrap_or_default())
        .unwrap_or_default();
    let stderr = stderr_reader
        .map(|handle| handle.join().unwrap_or_default())
        .unwrap_or_default();
    let text = String::from_utf8_lossy(&stdout).trim().to_owned();

    if text.is_empty() {
        let detail = if timed_out {
            /* Node surfaces `execFile`'s "Command failed: <cmd>" here. */
            format!("Command failed: {py} {script} {mode}")
        } else {
            wait_error.unwrap_or_default()
        };
        let tail = truncate_tail(&String::from_utf8_lossy(&stderr), 300);
        return Err(AstroError::no_output(format!(
            "星盘计算未返回结果：{detail} {tail}"
        )));
    }

    serde_json::from_str::<Value>(&text)
        .map_err(|_| AstroError::plain(format!("星盘输出无法解析：{}", truncate(&text, 300))))
}

async fn exec_astro(
    py: String,
    script: String,
    mode: String,
    payload: Value,
    timeout: u64,
) -> Result<Value, AstroError> {
    let input = payload.to_string();
    match tokio::task::spawn_blocking(move || {
        exec_astro_blocking(&py, &script, &mode, &input, timeout)
    })
    .await
    {
        Ok(result) => result,
        Err(err) => Err(AstroError::no_output(format!("星盘计算未返回结果：{err}"))),
    }
}

/// Probe interpreters until one reports `ok === true && kerykeion`.
async fn resolve_py(script: &str, force: bool) -> Option<String> {
    if !force {
        if let Some(py) = cache_lock().py.clone() {
            return Some(py);
        }
    }

    for candidate in py_candidates() {
        let result = exec_astro(
            candidate.clone(),
            script.to_owned(),
            "version".to_owned(),
            json!({}),
            timeout_ms("ASTRO_TIMEOUT", DEFAULT_TIMEOUT_MS),
        )
        .await;
        match result {
            Ok(value)
                if value.get("ok") == Some(&Value::Bool(true))
                    && js_truthy(value.get("kerykeion")) =>
            {
                cache_lock().py = Some(candidate.clone());
                return Some(candidate);
            }
            _ => {}
        }
    }

    cache_lock().py = None;
    None
}

async fn run_astro(mode: &str, payload: Value) -> Result<Value, AstroError> {
    let Some(script) = resolve_script() else {
        let candidates = script_candidates();
        return Err(AstroError::plain(format!(
            "没找到 astro.py。已在这些位置查找：{}",
            candidates.join(" / ")
        )));
    };
    let Some(py) = resolve_py(&script, false).await else {
        let candidates = py_candidates();
        return Err(AstroError::plain(format!(
            "没有找到装了 kerykeion 的 Python。已尝试：{}",
            candidates.join(" / ")
        )));
    };

    let timeout = if mode == "interpret" || mode == "history" {
        timeout_ms("ASTRO_INTERPRET_TIMEOUT", INTERPRET_TIMEOUT_MS)
    } else {
        timeout_ms("ASTRO_TIMEOUT", DEFAULT_TIMEOUT_MS)
    };

    match exec_astro(
        py.clone(),
        script.clone(),
        mode.to_owned(),
        payload.clone(),
        timeout,
    )
    .await
    {
        Ok(value) => Ok(value),
        Err(err) => {
            if err.no_output {
                if let Some(again) = resolve_py(&script, true).await {
                    if again != py {
                        return exec_astro(again, script, mode.to_owned(), payload, timeout).await;
                    }
                }
            }
            Err(err)
        }
    }
}

/// `stderr.slice(-300)`.
fn truncate_tail(text: &str, max: usize) -> String {
    let total = text.encode_utf16().count();
    if total <= max {
        return text.to_owned();
    }
    let mut skip = total - max;
    let mut out = String::new();
    for ch in text.chars() {
        if skip > 0 {
            skip = skip.saturating_sub(ch.len_utf16());
            continue;
        }
        out.push(ch);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{body::Body, http::Request};
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    const TOKEN: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const USER: &str = "mika";

    struct Resp {
        status: StatusCode,
        json: Value,
        text: String,
    }

    struct Ctx {
        dir: std::path::PathBuf,
        state: AppState,
        app: Router,
    }

    impl Ctx {
        fn new(tag: &str) -> Result<Self, String> {
            let dir = std::env::temp_dir().join(format!("citro-misc-{}-{tag}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            let store = crate::store::DataStore::open(&dir).map_err(|err| err.to_string())?;
            let cfg = crate::config::Config {
                host: "127.0.0.1".to_owned(),
                port: 0,
                data_dir: dir.clone(),
                glm_api_key: String::new(),
                glm_model: String::new(),
                showapi_key: String::new(),
                apns: crate::config::ApnsConfig {
                    team_id: String::new(),
                    key_id: String::new(),
                    bundle_id: String::new(),
                    key_file: String::new(),
                    key_b64: String::new(),
                },
            };
            let state = AppState::new(cfg, store);
            state
                .data
                .put("users", json!({ "users": [{ "name": USER }] }))
                .map_err(|err| err.to_string())?;
            state
                .data
                .put(
                    "sessions",
                    json!({ "tokens": { TOKEN: { "name": USER, "exp": time::now_ms() + 86_400_000 } } }),
                )
                .map_err(|err| err.to_string())?;
            let app = crate::api::router().with_state(state.clone());
            Ok(Self { dir, state, app })
        }

        async fn send(
            &self,
            method: Method,
            path: &str,
            token: Option<&str>,
            body: Option<Value>,
        ) -> Result<Resp, String> {
            self.send_raw(method, path, token, body.map(|value| value.to_string()))
                .await
        }

        async fn send_raw(
            &self,
            method: Method,
            path: &str,
            token: Option<&str>,
            body: Option<String>,
        ) -> Result<Resp, String> {
            let mut builder = Request::builder().method(method).uri(path);
            if let Some(token) = token {
                builder = builder.header("cookie", format!("trash_token={token}"));
            }
            let body = match body {
                Some(text) => {
                    builder = builder.header("content-type", "application/json");
                    Body::from(text)
                }
                None => Body::empty(),
            };
            let request = builder.body(body).map_err(|err| err.to_string())?;
            let response = match self.app.clone().oneshot(request).await {
                Ok(response) => response,
                Err(_) => return Err("router rejected the request".to_owned()),
            };
            let status = response.status();
            let bytes = response
                .into_body()
                .collect()
                .await
                .map(|collected| collected.to_bytes())
                .unwrap_or_default();
            let text = String::from_utf8_lossy(&bytes).into_owned();
            let json = serde_json::from_slice::<Value>(&bytes).unwrap_or(Value::Null);
            Ok(Resp { status, json, text })
        }

        /// Seed `history-today.json` with an arbitrary shape.
        fn set_history(&self, value: Value) -> Result<(), String> {
            self.state
                .data
                .put("history-today", value)
                .map_err(|err| err.to_string())
        }
    }

    impl Drop for Ctx {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    #[tokio::test]
    async fn layout_requires_login() -> Result<(), String> {
        let ctx = Ctx::new("layout-401")?;
        let resp = ctx
            .send(Method::GET, "/api/home/layout", None, None)
            .await?;
        assert_eq!(resp.status, StatusCode::UNAUTHORIZED);
        assert_eq!(resp.json["err"], "请先登录后再操作");
        Ok(())
    }

    #[tokio::test]
    async fn layout_roundtrip_and_validation() -> Result<(), String> {
        let ctx = Ctx::new("layout")?;
        let empty = ctx
            .send(Method::GET, "/api/home/layout", Some(TOKEN), None)
            .await?;
        assert_eq!(empty.status, StatusCode::OK);
        assert_eq!(empty.json["layout"], Value::Null);

        let saved = ctx
            .send(
                Method::POST,
                "/api/home/layout",
                Some(TOKEN),
                Some(json!({ "layout": { "widgets": ["todo", "calendar"] } })),
            )
            .await?;
        assert_eq!(saved.status, StatusCode::OK);
        assert_eq!(saved.json["ok"], true);

        let read = ctx
            .send(Method::GET, "/api/home/layout", Some(TOKEN), None)
            .await?;
        assert_eq!(read.json["layout"]["widgets"][1], "calendar");

        let invalid = ctx
            .send(
                Method::POST,
                "/api/home/layout",
                Some(TOKEN),
                Some(json!({ "layout": "nope" })),
            )
            .await?;
        assert_eq!(invalid.status, StatusCode::BAD_REQUEST);
        assert_eq!(invalid.json["err"], "布局数据无效");

        /* Arrays pass Node's `typeof === 'object'` check. */
        let array = ctx
            .send(
                Method::POST,
                "/api/home/layout",
                Some(TOKEN),
                Some(json!({ "layout": [] })),
            )
            .await?;
        assert_eq!(array.status, StatusCode::OK);

        let huge = ctx
            .send(
                Method::POST,
                "/api/home/layout",
                Some(TOKEN),
                Some(json!({ "layout": { "pad": "x".repeat(24_001) } })),
            )
            .await?;
        assert_eq!(huge.status, StatusCode::BAD_REQUEST);
        assert_eq!(huge.json["err"], "布局数据过大");
        Ok(())
    }

    #[tokio::test]
    async fn todo_roundtrip_and_oversize_body() -> Result<(), String> {
        let ctx = Ctx::new("todo")?;
        let empty = ctx
            .send(Method::GET, "/api/todo", Some(TOKEN), None)
            .await?;
        assert_eq!(empty.json["todo"], Value::Null);
        assert_eq!(empty.json["at"], 0);

        let saved = ctx
            .send(
                Method::POST,
                "/api/todo",
                Some(TOKEN),
                Some(json!({ "todo": { "tasks": [{ "text": "写测试" }] } })),
            )
            .await?;
        assert_eq!(saved.status, StatusCode::OK);
        assert_eq!(saved.json["ok"], true);

        let read = ctx
            .send(Method::GET, "/api/todo", Some(TOKEN), None)
            .await?;
        assert_eq!(read.json["todo"]["tasks"][0]["text"], "写测试");
        assert!(read.json["at"].as_i64().unwrap_or(0) > 0);

        let invalid = ctx
            .send(
                Method::POST,
                "/api/todo",
                Some(TOKEN),
                Some(json!({ "todo": 3 })),
            )
            .await?;
        assert_eq!(invalid.status, StatusCode::BAD_REQUEST);
        assert_eq!(invalid.json["err"], "待办数据无效");

        /* Over the 260 KB body limit Node reads `{}` and then fails validation
        with 400 — never a 413. */
        let oversized = format!("{{\"todo\":\"{}\"}}", "x".repeat(300 * 1024));
        let too_big = ctx
            .send_raw(Method::POST, "/api/todo", Some(TOKEN), Some(oversized))
            .await?;
        assert_eq!(too_big.status, StatusCode::BAD_REQUEST);
        assert_eq!(too_big.json["err"], "待办数据无效");
        Ok(())
    }

    #[tokio::test]
    async fn calendar_and_ledger_echo_at() -> Result<(), String> {
        let ctx = Ctx::new("calendar")?;
        let saved = ctx
            .send(
                Method::POST,
                "/api/calendar",
                Some(TOKEN),
                Some(json!({ "calendar": { "days": [{ "title": "生日" }] } })),
            )
            .await?;
        assert_eq!(saved.status, StatusCode::OK);
        assert_eq!(saved.json["ok"], true);
        let at = saved.json["at"].as_i64().ok_or("missing at")?;
        assert!(at > 0);

        let read = ctx
            .send(Method::GET, "/api/calendar", Some(TOKEN), None)
            .await?;
        assert_eq!(read.json["calendar"]["days"][0]["title"], "生日");
        assert_eq!(read.json["at"], json!(at));

        let ledger = ctx
            .send(
                Method::POST,
                "/api/ledger",
                Some(TOKEN),
                Some(json!({ "ledger": { "bills": [] } })),
            )
            .await?;
        assert_eq!(ledger.status, StatusCode::OK);
        assert!(ledger.json["at"].as_i64().unwrap_or(0) > 0);

        let invalid = ctx
            .send(
                Method::POST,
                "/api/ledger",
                Some(TOKEN),
                Some(json!({ "ledger": null })),
            )
            .await?;
        assert_eq!(invalid.status, StatusCode::BAD_REQUEST);
        assert_eq!(invalid.json["err"], "账本数据无效");
        Ok(())
    }

    #[tokio::test]
    async fn mbti_filters_rows_and_caps_history() -> Result<(), String> {
        let ctx = Ctx::new("mbti")?;
        let mut rows = Vec::new();
        for index in 0..35 {
            rows.push(json!({ "type": "INTJ", "index": index }));
        }
        rows.push(json!("not-a-row"));
        rows.push(Value::Null);
        rows.push(json!([1, 2]));
        let saved = ctx
            .send(
                Method::POST,
                "/api/mbti",
                Some(TOKEN),
                Some(json!({ "history": rows })),
            )
            .await?;
        assert_eq!(saved.status, StatusCode::OK);
        assert_eq!(saved.json["ok"], true);

        let read = ctx
            .send(Method::GET, "/api/mbti", Some(TOKEN), None)
            .await?;
        let history = read.json["history"].as_array().ok_or("history missing")?;
        assert_eq!(history.len(), 30);
        assert!(history.iter().all(Value::is_object));
        assert_eq!(history[0]["index"], 0);

        let invalid = ctx
            .send(
                Method::POST,
                "/api/mbti",
                Some(TOKEN),
                Some(json!({ "history": { "type": "INTJ" } })),
            )
            .await?;
        assert_eq!(invalid.status, StatusCode::BAD_REQUEST);
        assert_eq!(invalid.json["err"], "测试历史数据无效");
        Ok(())
    }

    #[tokio::test]
    async fn kei_caps_history_at_twenty() -> Result<(), String> {
        let ctx = Ctx::new("kei")?;
        let rows: Vec<Value> = (0..25).map(|index| json!({ "index": index })).collect();
        let saved = ctx
            .send(
                Method::POST,
                "/api/kei",
                Some(TOKEN),
                Some(json!({ "history": rows })),
            )
            .await?;
        assert_eq!(saved.status, StatusCode::OK);

        let read = ctx.send(Method::GET, "/api/kei", Some(TOKEN), None).await?;
        assert_eq!(
            read.json["history"].as_array().map(Vec::len).unwrap_or(0),
            20
        );

        let invalid = ctx
            .send(Method::POST, "/api/kei", Some(TOKEN), Some(json!({})))
            .await?;
        assert_eq!(invalid.json["err"], "测试档案数据无效");
        Ok(())
    }

    #[tokio::test]
    async fn moyu_validates_and_roundtrips() -> Result<(), String> {
        let ctx = Ctx::new("moyu")?;
        let anonymous = ctx
            .send(Method::GET, "/api/moyu/config", None, None)
            .await?;
        assert_eq!(anonymous.status, StatusCode::UNAUTHORIZED);
        assert_eq!(anonymous.json["err"], "请先登录后再操作");

        let empty = ctx
            .send(Method::GET, "/api/moyu/config", Some(TOKEN), None)
            .await?;
        assert_eq!(empty.status, StatusCode::OK);
        assert_eq!(empty.json["config"], Value::Null);
        assert_eq!(empty.json["updated"], 0);

        let saved = ctx
            .send(
                Method::PUT,
                "/api/moyu/config",
                Some(TOKEN),
                Some(json!({
                    "config": {
                        "rest": [0, 6, "x", 9],
                        "start": "09:30",
                        "end": "18:00",
                        "breakStart": "12:00",
                        "breakEnd": "13:30",
                    }
                })),
            )
            .await?;
        assert_eq!(saved.status, StatusCode::OK);
        assert_eq!(saved.json["config"]["rest"], json!([0, 6]));
        assert_eq!(saved.json["config"]["start"], "09:30");
        assert_eq!(saved.json["config"]["breakStart"], "12:00");
        assert!(saved.json["updated"].as_i64().unwrap_or(0) > 0);

        let bad_time = ctx
            .send(
                Method::POST,
                "/api/moyu/config",
                Some(TOKEN),
                Some(json!({ "config": { "rest": [1], "start": "24:00", "end": "18:00" } })),
            )
            .await?;
        assert_eq!(bad_time.status, StatusCode::BAD_REQUEST);
        assert_eq!(bad_time.json["err"], "摸鱼配置格式不正确");

        let bad_rest = ctx
            .send(
                Method::POST,
                "/api/moyu/config",
                Some(TOKEN),
                Some(json!({ "config": { "rest": "weekend", "start": "09:00", "end": "18:00" } })),
            )
            .await?;
        assert_eq!(bad_rest.status, StatusCode::BAD_REQUEST);
        assert_eq!(bad_rest.json["err"], "摸鱼配置格式不正确");

        let bad_break = ctx
            .send(
                Method::POST,
                "/api/moyu/config",
                Some(TOKEN),
                Some(json!({
                    "config": {
                        "rest": [0],
                        "start": "09:00",
                        "end": "18:00",
                        "breakStart": "13:00",
                        "breakEnd": "12:00",
                    }
                })),
            )
            .await?;
        assert_eq!(bad_break.status, StatusCode::BAD_REQUEST);
        assert_eq!(bad_break.json["err"], "中途休息时间不正确");

        let wrong_method = ctx
            .send(Method::DELETE, "/api/moyu/config", Some(TOKEN), None)
            .await?;
        assert_eq!(wrong_method.status, StatusCode::METHOD_NOT_ALLOWED);
        assert_eq!(wrong_method.json["err"], "支持 GET / PUT / POST");

        let read = ctx
            .send(Method::GET, "/api/moyu/config", Some(TOKEN), None)
            .await?;
        assert_eq!(read.json["config"]["end"], "18:00");
        Ok(())
    }

    #[tokio::test]
    async fn history_today_serves_cache_and_ignores_array_files() -> Result<(), String> {
        let ctx = Ctx::new("history")?;
        let today = time::day_str();

        /* Node rejects an array-shaped history file, so it must not be served. */
        ctx.set_history(json!([{ "date": today, "items": [{ "title": "x" }] }]))?;
        let array_file = ctx
            .send(Method::GET, "/api/history/today", None, None)
            .await?;
        assert!(
            array_file.status == StatusCode::SERVICE_UNAVAILABLE
                || array_file.status == StatusCode::BAD_GATEWAY
        );
        assert!(!array_file.json["err"]
            .as_str()
            .unwrap_or_default()
            .is_empty());

        ctx.set_history(json!({
            "date": today,
            "items": [{ "title": "登月" }],
            "source": "ai",
            "ts": 1_700_000_000_000_i64,
        }))?;
        let hit = ctx
            .send(Method::GET, "/api/history/today", None, None)
            .await?;
        assert_eq!(hit.status, StatusCode::OK);
        assert_eq!(hit.json["cached"], true);
        assert_eq!(hit.json["date"], json!(today));
        assert_eq!(hit.json["items"][0]["title"], "登月");
        assert_eq!(hit.json["ts"], 1_700_000_000_000_i64);

        /* `force=1` skips the cache even when it is fresh. */
        let forced = ctx
            .send(Method::GET, "/api/history/today?force=1", None, None)
            .await?;
        assert!(
            forced.status == StatusCode::SERVICE_UNAVAILABLE
                || forced.status == StatusCode::BAD_GATEWAY
        );
        Ok(())
    }

    #[tokio::test]
    async fn history_today_rejects_non_get() -> Result<(), String> {
        let ctx = Ctx::new("history-method")?;
        let resp = ctx
            .send(Method::POST, "/api/history/today", None, Some(json!({})))
            .await?;
        assert_eq!(resp.status, StatusCode::NOT_FOUND);
        assert_eq!(resp.text, "Not Found");
        Ok(())
    }

    #[tokio::test]
    async fn todo_rejects_unsupported_method() -> Result<(), String> {
        let ctx = Ctx::new("todo-method")?;
        let resp = ctx
            .send(Method::DELETE, "/api/todo", Some(TOKEN), None)
            .await?;
        assert_eq!(resp.status, StatusCode::NOT_FOUND);
        assert_eq!(resp.text, "Not Found");
        Ok(())
    }
}
