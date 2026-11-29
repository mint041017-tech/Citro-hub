//! astrology: natal chart, transits, interpretation, birth data.
//!
//! Ported 1:1 from `trash/trash.js`. Astrology itself is *not* computed here:
//! the Node server shells out to `python astro.py <mode>` with JSON on
//! stdin/stdout, and so does this port. The subprocess helpers, birth-data
//! sanitising, cache-key derivation, rate limits and every Chinese message are
//! kept byte-for-byte compatible with the reference implementation.
//!
//! See `server-rust/CONTRACT.md` for the handler contract; this file is owned
//! by a single agent at a time.

use std::{
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Mutex, MutexGuard, OnceLock},
    time::{Duration, Instant},
};

use axum::{
    extract::State,
    http::{header, HeaderValue, Method, StatusCode},
    response::Response,
    routing::any,
    Router,
};
use bytes::Bytes;
use serde::Serialize;
use serde_json::{json, Map, Value};

use crate::{
    auth::{self, Auth},
    error::{ApiError, ApiResult},
    http::{self, ClientIp, Qs},
    state::AppState,
    time,
};

/// Cache document, keyed like CONTRACT.md §6 (`astro-interprets`).
pub(crate) const INTERPRET_DOC: &str = "astro-interprets";
/// Node's `readBody` default limit; larger bodies resolve `null` (= invalid).
const BODY_LIMIT: usize = 16 * 1024;
/// `maxBuffer` in Node's `execFile`.
const MAX_OUTPUT: usize = 16 * 1024 * 1024;

const DEFAULT_TIMEOUT_MS: u64 = 30_000;
const INTERPRET_TIMEOUT_MS: u64 = 60_000;

// ---------------------------------------------------------------------------
// Data shapes
// ---------------------------------------------------------------------------

/// Sanitised birth data, field order matching the Node object literal.
#[derive(Debug, Clone, Serialize)]
pub(crate) struct Birth {
    name: String,
    year: i64,
    month: i64,
    day: i64,
    hour: i64,
    minute: i64,
    lat: f64,
    lng: f64,
    tz: String,
    city: String,
}

impl Birth {
    fn to_json(&self) -> Value {
        serde_json::to_value(self).unwrap_or(Value::Null)
    }
}

/// Transit observation point (`sanitizeObs`).
#[derive(Debug, Clone)]
struct Obs {
    lat: f64,
    lng: f64,
    tz: String,
    city: String,
}

// ---------------------------------------------------------------------------
// JavaScript value coercion helpers (the Node code is deliberately loose)
// ---------------------------------------------------------------------------

/// JS truthiness for JSON values (`null`, `false`, `0`, `""` are falsy).
fn js_truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(flag)) => *flag,
        Some(Value::Number(number)) => number
            .as_f64()
            .map(|n| n != 0.0 && !n.is_nan())
            .unwrap_or(false),
        Some(Value::String(text)) => !text.is_empty(),
        Some(Value::Array(_) | Value::Object(_)) => true,
    }
}

/// `Math.round`: ties go towards positive infinity (`-1.5 -> -1`).
fn js_round(n: f64) -> f64 {
    if !n.is_finite() {
        return n;
    }
    (n + 0.5).floor()
}

fn js_round_i64(n: f64) -> i64 {
    js_round(n) as i64
}

/// JS `Number(v)` for the subset reachable from parsed JSON.
fn js_number(value: Option<&Value>) -> Option<f64> {
    match value? {
        Value::Null => Some(0.0),
        Value::Bool(flag) => Some(if *flag { 1.0 } else { 0.0 }),
        Value::Number(number) => number.as_f64(),
        Value::String(text) => js_number_from_str(text),
        Value::Array(items) => match items.len() {
            0 => Some(0.0),
            1 => js_number(Some(&items[0])),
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
    if let Some(hex) = trimmed
        .strip_prefix("0x")
        .or_else(|| trimmed.strip_prefix("0X"))
    {
        return u64::from_str_radix(hex, 16).ok().map(|n| n as f64);
    }
    if let Some(bin) = trimmed
        .strip_prefix("0b")
        .or_else(|| trimmed.strip_prefix("0B"))
    {
        return u64::from_str_radix(bin, 2).ok().map(|n| n as f64);
    }
    if let Some(oct) = trimmed
        .strip_prefix("0o")
        .or_else(|| trimmed.strip_prefix("0O"))
    {
        return u64::from_str_radix(oct, 8).ok().map(|n| n as f64);
    }
    trimmed.parse::<f64>().ok()
}

/// JS `String(v)` for the subset reachable from parsed JSON.
fn js_string(value: Option<&Value>) -> String {
    match value {
        None | Some(Value::Null) => String::new(),
        Some(Value::Bool(flag)) => flag.to_string(),
        Some(Value::Number(number)) => js_number_to_string(number),
        Some(Value::String(text)) => text.clone(),
        Some(Value::Array(items)) => items
            .iter()
            .map(|item| js_string(Some(item)))
            .collect::<Vec<_>>()
            .join(","),
        Some(Value::Object(_)) => "[object Object]".to_owned(),
    }
}

fn js_number_to_string(number: &serde_json::Number) -> String {
    if let Some(value) = number.as_i64() {
        return value.to_string();
    }
    if let Some(value) = number.as_u64() {
        return value.to_string();
    }
    match number.as_f64() {
        Some(value) if value.fract() == 0.0 && value.abs() < 1e21 => {
            format!("{}", value as i64)
        }
        Some(value) => format!("{value}"),
        None => number.to_string(),
    }
}

/// JS `shortStr`: stringify, collapse whitespace, trim, truncate.
fn short_str(value: Option<&Value>, max: usize) -> String {
    let raw = js_string(value);
    let collapsed = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    collapsed.chars().take(max).collect()
}

/// `clampNum` from Node: `Number(v)`, finite, inclusive range.
fn clamp_num(value: Option<&Value>, min: f64, max: f64) -> Option<f64> {
    let number = js_number(value)?;
    if !number.is_finite() || number < min || number > max {
        return None;
    }
    Some(number)
}

fn truthy_or(value: Option<&Value>, fallback: Value) -> Value {
    match value {
        Some(found) if js_truthy(Some(found)) => found.clone(),
        _ => fallback,
    }
}

fn first_chars(text: &str, max: usize) -> String {
    text.chars().take(max).collect()
}

fn last_chars(text: &str, max: usize) -> String {
    let count = text.chars().count();
    text.chars().skip(count.saturating_sub(max)).collect()
}

// ---------------------------------------------------------------------------
// Birth data
// ---------------------------------------------------------------------------

/// `/^[A-Za-z][A-Za-z0-9_+/-]{1,63}$/`
fn valid_tz(tz: &str) -> bool {
    let bytes = tz.as_bytes();
    if bytes.len() < 2 || bytes.len() > 64 || !bytes[0].is_ascii_alphabetic() {
        return false;
    }
    bytes[1..]
        .iter()
        .all(|byte| byte.is_ascii_alphanumeric() || matches!(*byte, b'_' | b'+' | b'/' | b'-'))
}

/// `sanitizeBirth` — strict, because this feeds ephemeris maths.
pub(crate) fn sanitize_birth(value: &Value) -> Option<Birth> {
    if !(value.is_object() || value.is_array()) {
        return None;
    }
    let year = clamp_num(value.get("year"), 1800.0, 2200.0)?;
    let month = clamp_num(value.get("month"), 1.0, 12.0)?;
    let day = clamp_num(value.get("day"), 1.0, 31.0)?;
    let hour = clamp_num(value.get("hour"), 0.0, 23.0)?;
    let minute = clamp_num(value.get("minute"), 0.0, 59.0)?;
    let lat = clamp_num(value.get("lat"), -89.9, 89.9)?;
    let lng = clamp_num(value.get("lng"), -180.0, 180.0)?;

    let tz = short_str(value.get("tz"), 64);
    let tz = if tz.is_empty() {
        "Asia/Shanghai".to_owned()
    } else {
        tz
    };
    if !valid_tz(&tz) {
        return None;
    }

    Some(Birth {
        name: {
            let name = short_str(value.get("name"), 24);
            if name.is_empty() {
                "本人".to_owned()
            } else {
                name
            }
        },
        year: js_round_i64(year),
        month: js_round_i64(month),
        day: js_round_i64(day),
        hour: js_round_i64(hour),
        minute: js_round_i64(minute),
        lat,
        lng,
        tz,
        city: {
            let city = short_str(value.get("city"), 32);
            if city.is_empty() {
                "未知".to_owned()
            } else {
                city
            }
        },
    })
}

/// `/^[A-Za-z][A-Za-z0-9_+/-]{1,63}$/`-safe observation point.
fn sanitize_obs(value: Option<&Value>, fallback: &Birth) -> Obs {
    let fallback_obs = || Obs {
        lat: fallback.lat,
        lng: fallback.lng,
        tz: fallback.tz.clone(),
        city: fallback.city.clone(),
    };
    let Some(value) = value else {
        return fallback_obs();
    };
    if !(value.is_object() || value.is_array()) {
        return fallback_obs();
    }

    let lat = match clamp_num(value.get("lat"), -89.9, 89.9) {
        Some(found) => found,
        None => fallback.lat,
    };
    let lng = match clamp_num(value.get("lng"), -180.0, 180.0) {
        Some(found) => found,
        None => fallback.lng,
    };
    let tz = short_str(value.get("tz"), 64);
    let city = short_str(value.get("city"), 32);
    Obs {
        lat,
        lng,
        tz: if valid_tz(&tz) {
            tz
        } else {
            fallback.tz.clone()
        },
        city: if city.is_empty() {
            fallback.city.clone()
        } else {
            city
        },
    }
}

/// `new Date(Date.UTC(y, m-1, d))` round-trip check.
fn birth_date_exists(birth: &Birth) -> bool {
    chrono::NaiveDate::from_ymd_opt(birth.year as i32, birth.month as u32, birth.day as u32)
        .is_some()
}

// ---------------------------------------------------------------------------
// Cache key (SHA-1, byte-identical to `JSON.stringify(norm)`)
// ---------------------------------------------------------------------------

fn js_num(n: f64) -> String {
    if n == 0.0 {
        return "0".to_owned();
    }
    if n.fract() == 0.0 && n.abs() < 1e21 {
        return format!("{}", n as i64);
    }
    format!("{n}")
}

/// `astroInterpretKey`: SHA-1 over the normalised birth object.
pub(crate) fn astro_interpret_key(birth: &Birth, scope: &str) -> String {
    let lat = js_round(birth.lat * 100.0) / 100.0;
    let lng = js_round(birth.lng * 100.0) / 100.0;
    let mut body = format!(
        "\"y\":{},\"m\":{},\"d\":{},\"h\":{},\"mi\":{},\"lat\":{},\"lng\":{},\"tz\":\"{}\"",
        birth.year,
        birth.month,
        birth.day,
        birth.hour,
        birth.minute,
        js_num(lat),
        js_num(lng),
        birth.tz
    );
    if scope == "transit" {
        // CONTRACT: local dates are UTC+8, not the birth timezone.
        body.push_str(&format!(",\"scope\":\"transit:{}\"", time::day_str()));
    }
    sha1_hex(format!("{{{body}}}").as_bytes())
}

/// Delete cascade (`trash.js:3499-3509`): drop the cached interpretations that
/// were keyed by this account's birth data. A miss writes nothing.
pub(crate) fn forget_interpretations(
    data: &crate::store::DataStore,
    birth: &Value,
) -> ApiResult<()> {
    let Some(birth) = sanitize_birth(birth) else {
        return Ok(());
    };
    let keys: Vec<String> = ["natal", "transit"]
        .iter()
        .map(|scope| astro_interpret_key(&birth, scope))
        .collect();
    let doc = data.get(INTERPRET_DOC);
    let items = doc.get("items");
    let present = keys
        .iter()
        .any(|key| items.and_then(|items| items.get(key)).is_some());
    if !present {
        return Ok(());
    }
    data.update(INTERPRET_DOC, move |doc| {
        if let Some(items) = doc.get_mut("items").and_then(Value::as_object_mut) {
            for key in &keys {
                items.remove(key);
            }
        }
    })?;
    Ok(())
}

/// Minimal SHA-1 (no new dependencies allowed).
fn sha1_hex(data: &[u8]) -> String {
    let mut state: [u32; 5] = [
        0x6745_2301,
        0xEFCD_AB89,
        0x98BA_DCFE,
        0x1032_5476,
        0xC3D2_E1F0,
    ];
    let bit_len = (data.len() as u64).wrapping_mul(8);

    let mut message = Vec::with_capacity(data.len() + 72);
    message.extend_from_slice(data);
    message.push(0x80);
    while message.len() % 64 != 56 {
        message.push(0);
    }
    message.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in message.chunks_exact(64) {
        let mut words = [0u32; 80];
        for (index, word) in words.iter_mut().take(16).enumerate() {
            let offset = index * 4;
            *word = u32::from_be_bytes([
                chunk[offset],
                chunk[offset + 1],
                chunk[offset + 2],
                chunk[offset + 3],
            ]);
        }
        for index in 16..80 {
            words[index] =
                (words[index - 3] ^ words[index - 8] ^ words[index - 14] ^ words[index - 16])
                    .rotate_left(1);
        }

        let (mut a, mut b, mut c, mut d, mut e) =
            (state[0], state[1], state[2], state[3], state[4]);
        for (index, word) in words.iter().enumerate() {
            let (f, k) = match index {
                0..=19 => ((b & c) | ((!b) & d), 0x5A82_7999u32),
                20..=39 => (b ^ c ^ d, 0x6ED9_EBA1),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1B_BCDC),
                _ => (b ^ c ^ d, 0xCA62_C1D6),
            };
            let tmp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(*word);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = tmp;
        }

        state[0] = state[0].wrapping_add(a);
        state[1] = state[1].wrapping_add(b);
        state[2] = state[2].wrapping_add(c);
        state[3] = state[3].wrapping_add(d);
        state[4] = state[4].wrapping_add(e);
    }

    state.iter().map(|word| format!("{word:08x}")).collect()
}

// ---------------------------------------------------------------------------
// Subprocess bridge (`execAstro` / `runAstro`)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
struct AstroError {
    message: String,
    no_output: bool,
    astro_env: bool,
    tried: Option<Vec<String>>,
}

impl AstroError {
    fn plain(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            no_output: false,
            astro_env: false,
            tried: None,
        }
    }

    fn no_output(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            no_output: true,
            astro_env: false,
            tried: None,
        }
    }

    fn env(message: impl Into<String>, tried: Vec<String>) -> Self {
        Self {
            message: message.into(),
            no_output: false,
            astro_env: true,
            tried: Some(tried),
        }
    }
}

#[derive(Debug, Default)]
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

#[cfg(test)]
fn reset_cache() {
    *cache_lock() = AstroCache::default();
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
        .find(|candidate| Path::new(candidate).exists());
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
        // Payloads are small (birth data); a blocked write cannot fill the pipe.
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
            format!("Command failed: {py} {script} {mode}")
        } else {
            wait_error.unwrap_or_default()
        };
        let tail = last_chars(&String::from_utf8_lossy(&stderr), 300);
        return Err(AstroError::no_output(format!(
            "星盘计算未返回结果：{detail} {tail}"
        )));
    }

    serde_json::from_str::<Value>(&text)
        .map_err(|_| AstroError::plain(format!("星盘输出无法解析：{}", first_chars(&text, 300))))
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
    let script = match resolve_script() {
        Some(script) => script,
        None => {
            let candidates = script_candidates();
            return Err(AstroError::env(
                format!(
                    "没找到 astro.py。已在这些位置查找：{}",
                    candidates.join(" / ")
                ),
                candidates,
            ));
        }
    };

    let py = match resolve_py(&script, false).await {
        Some(py) => py,
        None => {
            let candidates = py_candidates();
            return Err(AstroError::env(
                format!(
                    "没有找到装了 kerykeion 的 Python。已尝试：{}",
                    candidates.join(" / ")
                ),
                candidates,
            ));
        }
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

// ---------------------------------------------------------------------------
// Local body reading (Node's `readJsonOrEmpty`)
// ---------------------------------------------------------------------------

fn read_json_or_empty(body: &Bytes) -> Value {
    if body.len() > BODY_LIMIT {
        return Value::Null;
    }
    if body.is_empty() {
        return Value::Object(Map::new());
    }
    serde_json::from_slice(body).unwrap_or_else(|_| Value::Object(Map::new()))
}

/// Strict `decodeURIComponent`: malformed escapes raise `URI malformed`.
fn decode_uri_component(raw: &str) -> Result<String, &'static str> {
    let bytes = raw.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            if index + 2 >= bytes.len() {
                return Err("URI malformed");
            }
            let high = hex_value(bytes[index + 1]);
            let low = hex_value(bytes[index + 2]);
            match (high, low) {
                (Some(high), Some(low)) => {
                    decoded.push(high * 16 + low);
                    index += 3;
                }
                _ => return Err("URI malformed"),
            }
        } else {
            decoded.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(decoded).map_err(|_| "URI malformed")
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

/// Routes owned by this module. The lead wires the returned router into
/// `crate::api::router()`.
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/astro/natal", any(natal))
        .route("/api/astro/transit", any(transit))
        .route("/api/astro/interpret", any(interpret))
        .route("/api/astro/birth", any(birth))
        .route("/api/astro/version", any(version))
}

async fn natal(
    State(state): State<AppState>,
    auth: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    chart(state, auth, ip, body, "natal").await
}

async fn transit(
    State(state): State<AppState>,
    auth: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    chart(state, auth, ip, body, "transit").await
}

async fn chart(
    state: AppState,
    auth: Auth,
    ip: ClientIp,
    body: Bytes,
    mode: &'static str,
) -> ApiResult<Response> {
    auth::require(&auth)?;
    if state.rate.limited(&ip.0, "astro", 40, 60_000) {
        return Err(ApiError::too_many("查询太频繁，歇一会儿再来"));
    }

    let payload = read_json_or_empty(&body);
    if payload.is_null() || !(payload.is_object() || payload.is_array()) {
        return Err(ApiError::bad("请求格式不正确"));
    }

    let birth_value = match payload.get("natal") {
        Some(value) if js_truthy(Some(value)) => value,
        _ => &payload,
    };
    let birth = match sanitize_birth(birth_value) {
        Some(birth) => birth,
        None => {
            return Err(ApiError::bad(
                "出生信息不完整或超出范围（日期/时间/经纬度）",
            ));
        }
    };
    if !birth_date_exists(&birth) {
        return Err(ApiError::bad("出生日期不存在，请检查"));
    }

    let body = if mode == "natal" {
        birth.to_json()
    } else {
        let obs = sanitize_obs(payload.get("obs"), &birth);
        json!({
            "lat": obs.lat,
            "lng": obs.lng,
            "tz": obs.tz,
            "city": obs.city,
            "natal": birth.to_json(),
        })
    };

    let result = match run_astro(mode, body).await {
        Ok(result) => result,
        Err(err) => {
            let message = if err.astro_env {
                "服务器还没装好星盘引擎（需要 Python + kerykeion），请联系管理员"
            } else {
                "星盘服务暂时不可用，请稍后再试"
            };
            return Ok(http::json(
                StatusCode::SERVICE_UNAVAILABLE,
                &json!({ "ok": false, "err": message }),
            ));
        }
    };

    if result.get("ok") != Some(&Value::Bool(true)) {
        let message = truthy_or(result.get("err"), json!("星盘计算失败"));
        return Ok(http::json(
            StatusCode::BAD_GATEWAY,
            &json!({ "ok": false, "err": message }),
        ));
    }

    Ok(http::json(StatusCode::OK, &result))
}

async fn interpret(
    State(state): State<AppState>,
    auth: Auth,
    ip: ClientIp,
    method: Method,
    qs: Qs,
) -> ApiResult<Response> {
    if method != Method::GET {
        let mut response = http::json(
            StatusCode::METHOD_NOT_ALLOWED,
            &json!({ "err": "仅支持 GET" }),
        );
        response
            .headers_mut()
            .insert(header::ALLOW, HeaderValue::from_static("GET"));
        return Ok(response);
    }

    auth::require(&auth)?;
    if state.rate.limited(&ip.0, "astro_interpret", 30, 60_000) {
        return Err(ApiError::too_many("解读请求太频繁，稍后再试"));
    }

    let raw = qs.string("birth");
    let force = qs.get("force") == Some("1");
    let scope = if qs.get("scope") == Some("transit") {
        "transit"
    } else {
        "natal"
    };

    let birth = if raw.is_empty() {
        None
    } else {
        let decoded = match decode_uri_component(&raw) {
            Ok(decoded) => decoded,
            Err(message) => {
                return Err(ApiError::bad(format!("birth 参数不是合法 JSON：{message}")));
            }
        };
        match serde_json::from_str::<Value>(&decoded) {
            Ok(value) => sanitize_birth(&value),
            Err(err) => {
                return Err(ApiError::bad(format!("birth 参数不是合法 JSON：{err}")));
            }
        }
    };

    let Some(birth) = birth else {
        return Err(ApiError::bad(
            "缺少或非法的 birth（需含 year/month/day/hour/minute/lat/lng/tz）",
        ));
    };

    let key = astro_interpret_key(&birth, scope);
    if !force {
        let document = state.data.get(INTERPRET_DOC);
        if let Some(hit) = document.get("items").and_then(|items| items.get(&key)) {
            if js_truthy(hit.get("interpretation")) {
                let response = json!({
                    "ok": true,
                    "cached": true,
                    "key": key,
                    "scope": scope,
                    "interpretation": hit.get("interpretation").cloned().unwrap_or(Value::Null),
                    "summary": truthy_or(hit.get("summary"), Value::Null),
                    "source": truthy_or(hit.get("source"), json!("local")),
                    "updated": truthy_or(hit.get("updated"), json!(0)),
                });
                return Ok(http::json(StatusCode::OK, &response));
            }
        }
    }

    let mut payload = birth.to_json();
    if let Value::Object(map) = &mut payload {
        map.insert("scope".to_owned(), json!(scope));
    }

    let result = match run_astro("interpret", payload).await {
        Ok(result) => result,
        Err(err) => {
            let tried = match err.tried {
                Some(tried) => json!(tried),
                None => Value::Null,
            };
            return Ok(http::json(
                StatusCode::SERVICE_UNAVAILABLE,
                &json!({ "err": first_chars(&err.message, 400), "tried": tried }),
            ));
        }
    };

    if !js_truthy(result.get("ok")) {
        // `Object.assign({ err: fallback }, r)` keeps an existing (even falsy) `err`.
        let mut map = match result {
            Value::Object(map) => map,
            _ => Map::new(),
        };
        if !map.contains_key("err") {
            map.insert("err".to_owned(), json!("astro 解读失败"));
        }
        return Ok(http::json(StatusCode::BAD_GATEWAY, &Value::Object(map)));
    }

    let interpretation = result.get("interpretation").cloned().unwrap_or(Value::Null);
    let summary = truthy_or(result.get("summary"), Value::Null);
    let source = truthy_or(result.get("source"), json!("local"));
    let updated = time::now_ms();
    let item = json!({
        "interpretation": interpretation,
        "summary": summary,
        "source": source,
        "updated": updated,
    });

    let key_for_save = key.clone();
    let item_for_save = item.clone();
    if let Err(err) = state.data.update(INTERPRET_DOC, move |document| {
        if !document.is_object() {
            *document = json!({ "items": {} });
        }
        if !document.get("items").is_some_and(Value::is_object) {
            document["items"] = json!({});
        }
        if let Some(items) = document.get_mut("items").and_then(Value::as_object_mut) {
            items.insert(key_for_save, item_for_save);
        }
    }) {
        return Ok(http::json(
            StatusCode::SERVICE_UNAVAILABLE,
            &json!({ "err": first_chars(err.message(), 400), "tried": Value::Null }),
        ));
    }

    let response = json!({
        "ok": true,
        "cached": false,
        "key": key,
        "scope": scope,
        "interpretation": item.get("interpretation").cloned().unwrap_or(Value::Null),
        "summary": item.get("summary").cloned().unwrap_or(Value::Null),
        "source": item.get("source").cloned().unwrap_or(Value::Null),
        "updated": item.get("updated").cloned().unwrap_or(Value::Null),
    });
    Ok(http::json(StatusCode::OK, &response))
}

async fn birth(
    State(state): State<AppState>,
    auth: Auth,
    ip: ClientIp,
    method: Method,
    body: Bytes,
) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    if state.rate.limited(&ip.0, "astro_birth", 30, 60_000) {
        return Err(ApiError::too_many("操作太频繁，稍后再试"));
    }

    let Some(user) = crate::api::users::find_user(&state.data, &me.name) else {
        return Err(ApiError::unauthorized("账号不存在"));
    };

    if method == Method::GET {
        let stored = match user.get("birth") {
            Some(value) if js_truthy(Some(value)) => value.clone(),
            _ => Value::Null,
        };
        let updated = truthy_or(user.get("birthUpdated"), json!(0));
        return Ok(http::json(
            StatusCode::OK,
            &json!({ "ok": true, "birth": stored, "updated": updated }),
        ));
    }

    if method == Method::DELETE {
        if js_truthy(user.get("birth")) {
            let now = time::now_ms();
            let name = me.name.clone();
            state.data.update("users", move |document| {
                if let Some(users) = document.get_mut("users").and_then(Value::as_array_mut) {
                    for entry in users {
                        if entry.get("name").and_then(Value::as_str) == Some(name.as_str()) {
                            if let Some(object) = entry.as_object_mut() {
                                object.remove("birth");
                                object.insert("birthUpdated".to_owned(), json!(now));
                            }
                        }
                    }
                }
            })?;
        }
        return Ok(http::json(
            StatusCode::OK,
            &json!({ "ok": true, "birth": Value::Null }),
        ));
    }

    if method != Method::PUT && method != Method::POST {
        return Ok(http::json(
            StatusCode::METHOD_NOT_ALLOWED,
            &json!({ "err": "支持 GET / PUT / POST / DELETE" }),
        ));
    }

    let submitted = read_json_or_empty(&body);
    let candidate = match submitted.get("birth") {
        Some(value) if js_truthy(Some(value)) => value,
        _ => &submitted,
    };
    let Some(birth) = sanitize_birth(candidate) else {
        return Err(ApiError::bad(
            "出生信息不完整或超出范围（日期/时间/经纬度/时区）",
        ));
    };

    let updated = time::now_ms();
    let birth_json = birth.to_json();
    let stored = birth_json.clone();
    let name = me.name.clone();
    state.data.update("users", move |document| {
        if let Some(users) = document.get_mut("users").and_then(Value::as_array_mut) {
            for entry in users {
                if entry.get("name").and_then(Value::as_str) == Some(name.as_str()) {
                    if let Some(object) = entry.as_object_mut() {
                        object.insert("birth".to_owned(), stored.clone());
                        object.insert("birthUpdated".to_owned(), json!(updated));
                    }
                }
            }
        }
    })?;

    Ok(http::json(
        StatusCode::OK,
        &json!({ "ok": true, "birth": birth_json, "updated": updated }),
    ))
}

async fn version(method: Method) -> Response {
    if method != Method::GET {
        return http::plain_404();
    }

    match run_astro("version", json!({})).await {
        Ok(result) => {
            let ok = js_truthy(result.get("ok"));
            let (python, script) = {
                let cache = cache_lock();
                (cache.py.clone(), cache.script.clone())
            };
            let mut merged = Map::new();
            merged.insert(
                "python".to_owned(),
                python.map(Value::String).unwrap_or(Value::Null),
            );
            merged.insert(
                "script".to_owned(),
                script.map(Value::String).unwrap_or(Value::Null),
            );
            if let Value::Object(inner) = result {
                for (key, value) in inner {
                    merged.insert(key, value);
                }
            }
            let status = if ok {
                StatusCode::OK
            } else {
                StatusCode::SERVICE_UNAVAILABLE
            };
            http::json(status, &Value::Object(merged))
        }
        Err(err) => {
            let tried = match err.tried {
                Some(tried) => json!(tried),
                None => json!(py_candidates()),
            };
            http::json(
                StatusCode::SERVICE_UNAVAILABLE,
                &json!({
                    "ok": false,
                    "err": first_chars(&err.message, 400),
                    "tried": tried,
                    "py_candidates": py_candidates(),
                    "script_candidates": script_candidates(),
                }),
            )
        }
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::{ApnsConfig, Config};
    use crate::store::DataStore;
    use axum::body::Body;
    use axum::http::Request;
    use http_body_util::BodyExt;
    use serde_json::json;
    use std::path::{Path, PathBuf};
    use tower::ServiceExt;

    const TOKEN: &str = "aabbccdd";
    const NATAL_KEY: &str = "5e68f0ebe5db05926db57a6efdc2c1b67aa88181";

    // Env vars are process-global; serialise every test that touches them.
    static ENV_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    const FAKE_ENGINE: &str = r#"
import sys, json
sys.stdin.reconfigure(encoding='utf-8')
sys.stdout.reconfigure(encoding='utf-8')
mode = sys.argv[1] if len(sys.argv) > 1 else ''
payload = json.load(sys.stdin)
if mode == 'version':
    print(json.dumps({"ok": True, "kerykeion": True, "version": "fake-1.0"}))
elif mode in ('natal', 'transit'):
    print(json.dumps({
        "ok": True,
        "mode": mode,
        "input": payload,
        "planets": [{"name": "Sun", "sign": "Aquarius", "degree": 12.5}],
        "houses": [{"house": 1, "sign": "Leo"}],
        "aspects": [{"a": "Sun", "b": "Moon", "type": "trine"}],
    }))
elif mode == 'interpret':
    print(json.dumps({
        "ok": True,
        "interpretation": "测试解读",
        "summary": "摘要",
        "source": "fake",
    }))
else:
    print(json.dumps({"ok": False, "err": "bad mode"}))
"#;

    struct Fixture {
        state: AppState,
        dir: PathBuf,
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            std::env::remove_var("ASTRO_SCRIPT");
            std::env::remove_var("ASTRO_PY");
            reset_cache();
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn config(dir: &Path) -> Config {
        Config {
            host: "127.0.0.1".to_owned(),
            port: 0,
            data_dir: dir.to_path_buf(),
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
        }
    }

    fn fixture(tag: &str) -> Option<Fixture> {
        let dir = std::env::temp_dir().join(format!("citro-astro-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let data = DataStore::open(&dir).ok()?;
        data.put("users", json!({ "users": [{ "name": "astro_tester" }] }))
            .ok()?;
        data.put(
            "sessions",
            json!({
                "tokens": {
                    "aabbccdd": { "name": "astro_tester", "exp": time::now_ms() + 3_600_000 }
                }
            }),
        )
        .ok()?;
        let state = AppState::new(config(&dir), data);
        Some(Fixture { state, dir })
    }

    fn install_fake(fixture: &Fixture) -> bool {
        let script = fixture.dir.join("astro_fake.py");
        if std::fs::write(&script, FAKE_ENGINE).is_err() {
            return false;
        }
        std::env::set_var("ASTRO_SCRIPT", &script);
        std::env::set_var("ASTRO_PY", if cfg!(windows) { "python" } else { "python3" });
        reset_cache();
        true
    }

    async fn call(
        state: &AppState,
        method: &str,
        uri: &str,
        token: Option<&str>,
        body: Option<&Value>,
    ) -> Result<(StatusCode, Value), ()> {
        let mut builder = Request::builder().method(method).uri(uri);
        if let Some(token) = token {
            builder = builder.header("x-trash-token", token);
        }
        let bytes = match body {
            Some(value) => serde_json::to_vec(value).map_err(|_| ())?,
            None => Vec::new(),
        };
        let request = builder.body(Body::from(bytes)).map_err(|_| ())?;
        let app = crate::api::router().with_state(state.clone());
        let response = app.oneshot(request).await.map_err(|_| ())?;
        let status = response.status();
        let collected = response.into_body().collect().await.map_err(|_| ())?;
        let value = serde_json::from_slice(&collected.to_bytes()).map_err(|_| ())?;
        Ok((status, value))
    }

    fn sample_birth() -> Value {
        json!({
            "name": "测试",
            "year": 1990,
            "month": 1,
            "day": 2,
            "hour": 3,
            "minute": 4,
            "lat": 31.23,
            "lng": 121.47,
            "tz": "Asia/Shanghai",
            "city": "上海",
        })
    }

    #[test]
    fn sha1_matches_known_vectors() {
        assert_eq!(sha1_hex(b"abc"), "a9993e364706816aba3e25717850c26c9cd0d89d");
        assert_eq!(sha1_hex(b""), "da39a3ee5e6b4b0d3255bfef95601890afd80709");
    }

    #[test]
    fn javascript_rounding_is_preserved() {
        assert_eq!(js_round(-1.5), -1.0);
        assert_eq!(js_round(2.5), 3.0);
        assert_eq!(js_round(-2.5), -2.0);
        assert_eq!(js_round_i64(1800.0), 1800);
    }

    #[test]
    fn natal_cache_key_is_stable() {
        let birth = sanitize_birth(&sample_birth());
        assert!(birth.is_some(), "sample birth should sanitise");
        let Some(birth) = birth else {
            return;
        };
        assert_eq!(astro_interpret_key(&birth, "natal"), NATAL_KEY);
    }

    #[tokio::test]
    async fn version_reports_engine_shape() -> Result<(), ()> {
        let _guard = ENV_LOCK.lock().await;
        let fixture = fixture("version").ok_or(())?;
        if !install_fake(&fixture) {
            return Err(());
        }

        let (status, body) = call(&fixture.state, "GET", "/api/astro/version", None, None).await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["ok"], json!(true));
        assert_eq!(body["kerykeion"], json!(true));
        assert_eq!(
            body["python"],
            json!(if cfg!(windows) { "python" } else { "python3" })
        );
        assert!(body["script"]
            .as_str()
            .is_some_and(|script| script.ends_with("astro_fake.py")));
        assert_eq!(body["version"], json!("fake-1.0"));

        // No engine configured: 503 with the candidate lists (deployment probe).
        std::env::remove_var("ASTRO_SCRIPT");
        std::env::remove_var("ASTRO_PY");
        reset_cache();
        let (status, body) = call(&fixture.state, "GET", "/api/astro/version", None, None).await?;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(body["ok"], json!(false));
        assert!(body["err"]
            .as_str()
            .is_some_and(|message| message.contains("没找到 astro.py")));
        assert!(body["tried"].is_array());
        assert!(body["py_candidates"].is_array());
        assert!(body["script_candidates"].is_array());
        Ok(())
    }

    #[tokio::test]
    async fn natal_and_transit_use_fixed_birth() -> Result<(), ()> {
        let _guard = ENV_LOCK.lock().await;
        let fixture = fixture("chart").ok_or(())?;
        if !install_fake(&fixture) {
            return Err(());
        }

        // Unauthenticated requests are rejected before the rate limiter.
        let (status, body) = call(
            &fixture.state,
            "POST",
            "/api/astro/natal",
            None,
            Some(&sample_birth()),
        )
        .await?;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        assert_eq!(body["err"], json!("请先登录后再操作"));

        let (status, body) = call(
            &fixture.state,
            "POST",
            "/api/astro/natal",
            Some(TOKEN),
            Some(&sample_birth()),
        )
        .await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["ok"], json!(true));
        assert_eq!(body["mode"], json!("natal"));
        assert_eq!(body["input"]["name"], json!("测试"));
        assert_eq!(body["input"]["year"], json!(1990));
        assert_eq!(body["input"]["month"], json!(1));
        assert_eq!(body["input"]["city"], json!("上海"));
        assert_eq!(body["planets"][0]["name"], json!("Sun"));
        assert_eq!(body["aspects"][0]["type"], json!("trine"));

        let transit = json!({
            "natal": sample_birth(),
            "obs": { "lat": 39.9, "lng": 116.4, "tz": "Asia/Shanghai", "city": "北京" },
        });
        let (status, body) = call(
            &fixture.state,
            "POST",
            "/api/astro/transit",
            Some(TOKEN),
            Some(&transit),
        )
        .await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["mode"], json!("transit"));
        assert_eq!(body["input"]["city"], json!("北京"));
        assert_eq!(body["input"]["natal"]["year"], json!(1990));
        assert!(body["input"]["lat"]
            .as_f64()
            .is_some_and(|lat| (lat - 39.9).abs() < 1e-9));

        // Invalid birth data and impossible calendar dates both map to 400.
        let mut invalid = sample_birth();
        invalid["lat"] = json!(91);
        let (status, body) = call(
            &fixture.state,
            "POST",
            "/api/astro/natal",
            Some(TOKEN),
            Some(&invalid),
        )
        .await?;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(
            body["err"],
            json!("出生信息不完整或超出范围（日期/时间/经纬度）")
        );

        let mut impossible = sample_birth();
        impossible["month"] = json!(2);
        impossible["day"] = json!(30);
        let (status, body) = call(
            &fixture.state,
            "POST",
            "/api/astro/natal",
            Some(TOKEN),
            Some(&impossible),
        )
        .await?;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["err"], json!("出生日期不存在，请检查"));
        Ok(())
    }

    #[tokio::test]
    async fn interpret_caches_and_validates_birth() -> Result<(), ()> {
        use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};

        let _guard = ENV_LOCK.lock().await;
        let fixture = fixture("interpret").ok_or(())?;
        if !install_fake(&fixture) {
            return Err(());
        }

        let encoded =
            utf8_percent_encode(&sample_birth().to_string(), NON_ALPHANUMERIC).to_string();
        let uri = format!("/api/astro/interpret?birth={encoded}&scope=natal");

        let (status, body) = call(&fixture.state, "GET", &uri, Some(TOKEN), None).await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["ok"], json!(true));
        assert_eq!(body["cached"], json!(false));
        assert_eq!(body["scope"], json!("natal"));
        assert_eq!(body["key"], json!(NATAL_KEY));
        assert_eq!(body["interpretation"], json!("测试解读"));
        assert_eq!(body["summary"], json!("摘要"));
        assert_eq!(body["source"], json!("fake"));
        assert!(body["updated"].as_i64().is_some_and(|updated| updated > 0));

        let (status, body) = call(&fixture.state, "GET", &uri, Some(TOKEN), None).await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["cached"], json!(true));
        assert_eq!(body["key"], json!(NATAL_KEY));
        assert_eq!(body["interpretation"], json!("测试解读"));
        assert_eq!(body["source"], json!("fake"));

        let forced = format!("{uri}&force=1");
        let (status, body) = call(&fixture.state, "GET", &forced, Some(TOKEN), None).await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["cached"], json!(false));

        let (status, body) = call(
            &fixture.state,
            "GET",
            "/api/astro/interpret",
            Some(TOKEN),
            None,
        )
        .await?;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(
            body["err"],
            json!("缺少或非法的 birth（需含 year/month/day/hour/minute/lat/lng/tz）")
        );

        let (status, body) = call(
            &fixture.state,
            "GET",
            "/api/astro/interpret?birth=not-json",
            Some(TOKEN),
            None,
        )
        .await?;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert!(body["err"]
            .as_str()
            .is_some_and(|message| message.starts_with("birth 参数不是合法 JSON：")));

        let (status, body) = call(&fixture.state, "POST", &uri, Some(TOKEN), None).await?;
        assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
        assert_eq!(body["err"], json!("仅支持 GET"));
        Ok(())
    }

    #[tokio::test]
    async fn birth_get_put_post_delete_round_trip() -> Result<(), ()> {
        let _guard = ENV_LOCK.lock().await;
        let fixture = fixture("birth").ok_or(())?;

        let (status, body) =
            call(&fixture.state, "GET", "/api/astro/birth", Some(TOKEN), None).await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["ok"], json!(true));
        assert!(body["birth"].is_null());
        assert_eq!(body["updated"], json!(0));

        let (status, body) = call(
            &fixture.state,
            "PUT",
            "/api/astro/birth",
            Some(TOKEN),
            Some(&json!({ "birth": sample_birth() })),
        )
        .await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["ok"], json!(true));
        assert_eq!(body["birth"]["year"], json!(1990));
        assert_eq!(body["birth"]["tz"], json!("Asia/Shanghai"));
        assert!(body["updated"].as_i64().is_some_and(|updated| updated > 0));

        let (status, body) =
            call(&fixture.state, "GET", "/api/astro/birth", Some(TOKEN), None).await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["birth"]["city"], json!("上海"));

        // Direct `{...}` (without the `birth` wrapper) is also accepted.
        let (status, body) = call(
            &fixture.state,
            "POST",
            "/api/astro/birth",
            Some(TOKEN),
            Some(&sample_birth()),
        )
        .await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["birth"]["name"], json!("测试"));

        let (status, body) = call(
            &fixture.state,
            "PUT",
            "/api/astro/birth",
            Some(TOKEN),
            Some(&json!({ "year": 1990 })),
        )
        .await?;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(
            body["err"],
            json!("出生信息不完整或超出范围（日期/时间/经纬度/时区）")
        );

        let (status, body) = call(
            &fixture.state,
            "DELETE",
            "/api/astro/birth",
            Some(TOKEN),
            None,
        )
        .await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["ok"], json!(true));
        assert!(body["birth"].is_null());

        let (status, body) =
            call(&fixture.state, "GET", "/api/astro/birth", Some(TOKEN), None).await?;
        assert_eq!(status, StatusCode::OK);
        assert!(body["birth"].is_null());
        Ok(())
    }

    /// `delete` cascade (`trash.js:3499-3509`) must drop the cached natal and
    /// transit interpretations of the departing account only.
    #[tokio::test]
    async fn forget_interpretations_removes_only_this_birth() -> Result<(), ()> {
        let _guard = ENV_LOCK.lock().await;
        let fixture = fixture("forget").ok_or(())?;
        let birth = sample_birth();
        let sanitised = sanitize_birth(&birth).ok_or(())?;
        let natal = astro_interpret_key(&sanitised, "natal");
        let transit = astro_interpret_key(&sanitised, "transit");
        let mut items = serde_json::Map::new();
        items.insert(natal.clone(), json!({ "text": "natal" }));
        items.insert(transit.clone(), json!({ "text": "transit" }));
        items.insert("someone-else".to_owned(), json!({ "text": "keep" }));
        fixture
            .state
            .data
            .put(INTERPRET_DOC, json!({ "items": Value::Object(items) }))
            .map_err(|_| ())?;

        forget_interpretations(&fixture.state.data, &birth).map_err(|_| ())?;

        let remaining = fixture.state.data.get(INTERPRET_DOC)["items"].clone();
        assert!(remaining.get(&natal).is_none());
        assert!(remaining.get(&transit).is_none());
        assert_eq!(remaining["someone-else"], json!({ "text": "keep" }));
        Ok(())
    }
}
