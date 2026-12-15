//! 每日抽签（8 签 6 槽）、节日签与转运。
//!
//! Ported 1:1 from `trash/trash.js` (lines 4479-4666). Data file:
//! `zodiac-draws.json {draws:{"<zkey>|<YYYY-MM-DD>":{...}}}`.

use axum::{
    extract::State,
    http::StatusCode,
    response::Response,
    routing::{get, post},
    Router,
};
use bytes::Bytes;
use rand::Rng;
use serde_json::{json, Value};

use crate::{
    auth::{Auth, Me},
    error::{ApiError, ApiResult},
    http::{self, ClientIp, Qs},
    state::AppState,
    time,
};

const DRAW_N: i64 = 8;
/// Node's file is `zodiac-draws.json` (plural); a singular name silently reads
/// an empty document and rewrites history, which fresh-data parity cannot see.
const DRAWS_DOC: &str = "zodiac-draws";
const DRAW_SLOTS: i64 = 6;
const MAX_BODY: usize = 16 * 1024;

/// 节日日期 → 节日 id（与 Node `FESTIVAL_DATE_MAP` 一致）。
const FESTIVAL_DATES: &[(&str, &str)] = &[
    ("2025-01-29", "chunjie"),
    ("2025-02-12", "yuanxiao"),
    ("2025-03-01", "longtaitou"),
    ("2025-04-04", "qingming"),
    ("2025-05-31", "duanwu"),
    ("2025-08-29", "qixi"),
    ("2025-09-06", "zhongyuan"),
    ("2025-10-06", "zhongqiu"),
    ("2025-10-29", "chongyang"),
    ("2026-01-26", "laba"),
    ("2026-02-10", "xiaonian"),
    ("2026-02-16", "chuxi"),
    ("2026-02-17", "chunjie"),
    ("2026-03-03", "yuanxiao"),
    ("2026-03-20", "longtaitou"),
    ("2026-04-05", "qingming"),
    ("2026-06-19", "duanwu"),
    ("2026-08-19", "qixi"),
    ("2026-08-27", "zhongyuan"),
    ("2026-09-25", "zhongqiu"),
    ("2026-10-18", "chongyang"),
    ("2027-01-15", "laba"),
    ("2027-01-30", "xiaonian"),
    ("2027-02-05", "chuxi"),
    ("2027-02-06", "chunjie"),
    ("2027-02-20", "yuanxiao"),
    ("2027-03-09", "longtaitou"),
    ("2027-04-05", "qingming"),
    ("2027-06-09", "duanwu"),
    ("2027-08-08", "qixi"),
    ("2027-08-16", "zhongyuan"),
    ("2027-09-15", "zhongqiu"),
    ("2027-10-08", "chongyang"),
    ("2028-01-04", "laba"),
    ("2028-01-19", "xiaonian"),
    ("2028-01-25", "chuxi"),
    ("2028-01-26", "chunjie"),
    ("2028-02-09", "yuanxiao"),
    ("2028-02-26", "longtaitou"),
    ("2028-04-04", "qingming"),
    ("2028-05-28", "duanwu"),
    ("2028-08-26", "qixi"),
    ("2028-09-03", "zhongyuan"),
    ("2028-10-03", "zhongqiu"),
    ("2028-10-26", "chongyang"),
    ("2029-01-22", "laba"),
    ("2029-02-06", "xiaonian"),
    ("2029-02-12", "chuxi"),
    ("2029-02-13", "chunjie"),
    ("2029-02-27", "yuanxiao"),
    ("2029-03-16", "longtaitou"),
    ("2029-04-04", "qingming"),
    ("2029-06-16", "duanwu"),
    ("2029-08-16", "qixi"),
    ("2029-08-24", "zhongyuan"),
    ("2029-09-22", "zhongqiu"),
    ("2029-10-16", "chongyang"),
    ("2030-01-11", "laba"),
    ("2030-01-26", "xiaonian"),
    ("2030-02-02", "chuxi"),
    ("2030-02-03", "chunjie"),
    ("2030-02-17", "yuanxiao"),
    ("2030-03-05", "longtaitou"),
    ("2030-04-05", "qingming"),
    ("2030-06-05", "duanwu"),
    ("2030-08-05", "qixi"),
    ("2030-08-13", "zhongyuan"),
    ("2030-09-12", "zhongqiu"),
    ("2030-10-05", "chongyang"),
    ("2031-01-01", "laba"),
    ("2031-01-16", "xiaonian"),
    ("2031-01-22", "chuxi"),
    ("2031-01-23", "chunjie"),
    ("2031-02-06", "yuanxiao"),
    ("2031-02-22", "longtaitou"),
    ("2031-04-05", "qingming"),
    ("2031-06-24", "duanwu"),
    ("2031-08-24", "qixi"),
    ("2031-09-01", "zhongyuan"),
    ("2031-10-01", "zhongqiu"),
    ("2031-10-24", "chongyang"),
    ("2032-01-20", "laba"),
    ("2032-02-04", "xiaonian"),
    ("2032-02-10", "chuxi"),
    ("2032-02-11", "chunjie"),
    ("2032-02-25", "yuanxiao"),
    ("2032-03-13", "longtaitou"),
    ("2032-04-04", "qingming"),
    ("2032-06-12", "duanwu"),
    ("2032-08-12", "qixi"),
    ("2032-08-20", "zhongyuan"),
    ("2032-09-19", "zhongqiu"),
    ("2032-10-12", "chongyang"),
    ("2033-01-08", "laba"),
    ("2033-01-23", "xiaonian"),
    ("2033-01-30", "chuxi"),
    ("2033-01-31", "chunjie"),
    ("2033-02-14", "yuanxiao"),
    ("2033-03-02", "longtaitou"),
    ("2033-04-04", "qingming"),
    ("2033-06-01", "duanwu"),
    ("2033-08-01", "qixi"),
    ("2033-08-09", "zhongyuan"),
    ("2033-09-08", "zhongqiu"),
    ("2033-10-01", "chongyang"),
    ("2034-01-27", "laba"),
    ("2034-02-11", "xiaonian"),
    ("2034-02-18", "chuxi"),
    ("2034-02-19", "chunjie"),
    ("2034-03-05", "yuanxiao"),
    ("2034-03-21", "longtaitou"),
    ("2034-04-05", "qingming"),
    ("2034-06-20", "duanwu"),
    ("2034-08-20", "qixi"),
    ("2034-08-28", "zhongyuan"),
    ("2034-09-27", "zhongqiu"),
    ("2034-10-20", "chongyang"),
    ("2035-01-16", "laba"),
    ("2035-01-31", "xiaonian"),
    ("2035-02-07", "chuxi"),
    ("2035-02-08", "chunjie"),
    ("2035-02-22", "yuanxiao"),
    ("2035-03-11", "longtaitou"),
    ("2035-04-05", "qingming"),
    ("2035-06-10", "duanwu"),
    ("2035-08-10", "qixi"),
    ("2035-08-18", "zhongyuan"),
    ("2035-09-16", "zhongqiu"),
    ("2035-10-09", "chongyang"),
    ("2036-01-05", "laba"),
    ("2036-01-20", "xiaonian"),
    ("2036-01-27", "chuxi"),
    ("2036-01-28", "chunjie"),
    ("2036-02-11", "yuanxiao"),
    ("2036-02-28", "longtaitou"),
    ("2036-04-04", "qingming"),
    ("2036-05-30", "duanwu"),
    ("2036-08-28", "qixi"),
    ("2036-09-05", "zhongyuan"),
    ("2036-10-04", "zhongqiu"),
    ("2036-10-27", "chongyang"),
    ("2037-01-23", "laba"),
    ("2037-02-07", "xiaonian"),
    ("2037-02-14", "chuxi"),
    ("2037-02-15", "chunjie"),
    ("2037-03-01", "yuanxiao"),
    ("2037-03-18", "longtaitou"),
    ("2037-04-04", "qingming"),
    ("2037-06-18", "duanwu"),
    ("2037-08-17", "qixi"),
    ("2037-08-25", "zhongyuan"),
    ("2037-09-24", "zhongqiu"),
    ("2037-10-17", "chongyang"),
    ("2038-01-12", "laba"),
    ("2038-01-27", "xiaonian"),
    ("2038-02-03", "chuxi"),
    ("2038-02-04", "chunjie"),
    ("2038-02-18", "yuanxiao"),
    ("2038-03-07", "longtaitou"),
    ("2038-04-05", "qingming"),
    ("2038-06-07", "duanwu"),
    ("2038-08-07", "qixi"),
    ("2038-08-15", "zhongyuan"),
    ("2038-09-13", "zhongqiu"),
    ("2038-10-07", "chongyang"),
    ("2039-01-02", "laba"),
    ("2039-01-17", "xiaonian"),
    ("2039-01-23", "chuxi"),
    ("2039-01-24", "chunjie"),
    ("2039-02-07", "yuanxiao"),
    ("2039-02-24", "longtaitou"),
    ("2039-04-05", "qingming"),
    ("2039-05-27", "duanwu"),
    ("2039-08-26", "qixi"),
    ("2039-09-03", "zhongyuan"),
    ("2039-10-02", "zhongqiu"),
    ("2039-10-26", "chongyang"),
    ("2040-01-21", "laba"),
    ("2040-02-05", "xiaonian"),
    ("2040-02-11", "chuxi"),
    ("2040-02-12", "chunjie"),
    ("2040-02-26", "yuanxiao"),
    ("2040-03-14", "longtaitou"),
    ("2040-04-04", "qingming"),
    ("2040-06-14", "duanwu"),
    ("2040-08-14", "qixi"),
    ("2040-08-22", "zhongyuan"),
    ("2040-09-20", "zhongqiu"),
    ("2040-10-14", "chongyang"),
];

const FESTIVAL_NAMES: &[(&str, &str)] = &[
    ("chunjie", "春节"),
    ("yuanxiao", "元宵节"),
    ("longtaitou", "龙抬头"),
    ("qingming", "清明节"),
    ("duanwu", "端午节"),
    ("qixi", "七夕节"),
    ("zhongyuan", "中元节"),
    ("zhongqiu", "中秋节"),
    ("chongyang", "重阳节"),
    ("laba", "腊八节"),
    ("xiaonian", "小年"),
    ("chuxi", "除夕"),
];

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/draw", get(read_draw).post(draw))
        .route("/api/draw/reroll", post(reroll))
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

fn truthy_opt(value: Option<&Value>) -> bool {
    value.is_some_and(js_truthy)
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

fn device_text(value: Option<&Value>) -> Option<String> {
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

/// `zodiacKeyOf(me, deviceId)`: 登录优先，其次设备号截断到 64 字符。
fn zodiac_key(me: Option<&Me>, device: Option<&str>) -> Option<String> {
    if let Some(me) = me {
        return Some(format!("u:{}", me.name));
    }
    let device = device.filter(|text| !text.is_empty())?;
    Some(format!("d:{}", device.chars().take(64).collect::<String>()))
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

fn festival_id_today() -> Option<&'static str> {
    let today = time::day_str();
    FESTIVAL_DATES
        .iter()
        .find(|(date, _)| *date == today)
        .map(|(_, id)| *id)
}

fn festival_name(id: &str) -> &str {
    FESTIVAL_NAMES
        .iter()
        .find(|(key, _)| *key == id)
        .map(|(_, name)| *name)
        .unwrap_or(id)
}

fn existing_draw(state: &AppState, ck: &str) -> Value {
    state
        .data
        .get(DRAWS_DOC)
        .get("draws")
        .and_then(|draws| draws.get(ck))
        .cloned()
        .unwrap_or(Value::Null)
}

fn valid_slot(slot: &Value) -> bool {
    slot.as_i64()
        .is_some_and(|value| (0..DRAW_SLOTS).contains(&value))
}

fn persist_slot(state: &AppState, ck: &str, slot: &Value) -> ApiResult<()> {
    let ck = ck.to_owned();
    let slot = slot.clone();
    state.data.update(DRAWS_DOC, move |doc| {
        let draws = ensure_object(doc, "draws");
        if let Some(record) = draws.get_mut(ck.as_str()) {
            if record.is_object() {
                record["slot"] = slot;
            }
        }
    })?;
    Ok(())
}

fn persist_draw(state: &AppState, ck: &str, record: Value) -> ApiResult<()> {
    let ck = ck.to_owned();
    state.data.update(DRAWS_DOC, move |doc| {
        let draws = ensure_object(doc, "draws");
        draws[ck.as_str()] = record;
    })?;
    Ok(())
}

/// `lockFestivalDraw`: 今天若有节日，把当日记录改写成节日签并返回其响应。
fn lock_festival_draw(state: &AppState, ck: &str, zkey: &str) -> ApiResult<Option<Value>> {
    let Some(festival) = festival_id_today() else {
        return Ok(None);
    };
    let date = time::day_str();
    let hit = existing_draw(state, ck);
    let had = !hit.is_null()
        && (hit.get("idx").is_some_and(|value| !value.is_null())
            || truthy_opt(hit.get("festival")));
    let same = hit.get("festival").and_then(Value::as_str) == Some(festival);
    if hit.is_null() || !same {
        let mut record = json!({
            "festival": festival,
            "ts": time::now_ms(),
            "key": zkey,
        });
        if let Some(previous) = hit.get("idx").filter(|value| !value.is_null()) {
            record["prevIdx"] = previous.clone();
        }
        persist_draw(state, ck, record)?;
    }
    Ok(Some(json!({
        "idx": null,
        "festival": festival,
        "festivalName": festival_name(festival),
        "first": !had,
        "date": date,
    })))
}

/// 已抽过的响应（GET 与 POST 共用）；顺手修复坏掉的 slot。
fn already_drawn(state: &AppState, ck: &str, hit: &Value, date: &str) -> ApiResult<Response> {
    let idx = hit.get("idx").cloned().unwrap_or(Value::Null);
    let mut slot = hit.get("slot").cloned().unwrap_or(Value::Null);
    if !valid_slot(&slot) {
        let fresh = json!(rand::thread_rng().gen_range(0..DRAW_SLOTS));
        persist_slot(state, ck, &fresh)?;
        slot = fresh;
    }
    let transfer = truthy_opt(hit.get("transfer"));
    Ok(http::ok(&json!({
        "idx": idx,
        "slot": slot,
        "first": false,
        "date": date,
        "transfer": transfer,
    })))
}

/* ------------------------------- handlers ------------------------------ */

async fn read_draw(
    State(state): State<AppState>,
    auth: Auth,
    ip: ClientIp,
    qs: Qs,
) -> ApiResult<Response> {
    if state.rate.limited(&ip.0, "draw", 30, 60_000) {
        return Err(ApiError::too_many("查询太频繁"));
    }
    let me = auth.0.as_ref();
    let Some(zkey) = zodiac_key(me, qs.get("deviceId")) else {
        return Err(ApiError::bad("缺少身份标识"));
    };
    let date = time::day_str();
    let ck = format!("{zkey}|{date}");
    if let Some(festival) = lock_festival_draw(&state, &ck, &zkey)? {
        return Ok(http::ok(&festival));
    }
    let hit = existing_draw(&state, &ck);
    if hit.get("idx").is_some_and(|value| !value.is_null()) {
        return already_drawn(&state, &ck, &hit, &date);
    }
    Ok(http::ok(&json!({
        "idx": null,
        "slot": null,
        "first": false,
        "date": date,
    })))
}

async fn draw(
    State(state): State<AppState>,
    auth: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    if state.rate.limited(&ip.0, "draw", 20, 60_000) {
        return Err(ApiError::too_many("操作太频繁"));
    }
    let payload = http::json_or_empty(&body, MAX_BODY).unwrap_or_else(|_| json!({}));
    let me = auth.0.as_ref();
    let device = device_text(payload.get("deviceId"));
    let Some(zkey) = zodiac_key(me, device.as_deref()) else {
        return Err(ApiError::bad("缺少身份标识"));
    };
    let date = time::day_str();
    let ck = format!("{zkey}|{date}");
    if let Some(festival) = lock_festival_draw(&state, &ck, &zkey)? {
        return Ok(http::ok(&festival));
    }
    let hit = existing_draw(&state, &ck);
    if hit.get("idx").is_some_and(|value| !value.is_null()) {
        return already_drawn(&state, &ck, &hit, &date);
    }
    let (idx, slot) = {
        let mut rng = rand::thread_rng();
        (rng.gen_range(0..DRAW_N), rng.gen_range(0..DRAW_SLOTS))
    };
    let record = json!({
        "idx": idx,
        "slot": slot,
        "ts": time::now_ms(),
        "key": zkey,
    });
    persist_draw(&state, &ck, record)?;
    Ok(http::ok(&json!({
        "idx": idx,
        "slot": slot,
        "first": true,
        "date": date,
    })))
}

async fn reroll(
    State(state): State<AppState>,
    auth: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    if state.rate.limited(&ip.0, "drawreroll", 10, 60_000) {
        return Err(ApiError::too_many("操作太频繁"));
    }
    let payload = http::json_or_empty(&body, MAX_BODY).unwrap_or_else(|_| json!({}));
    let me = auth.0.as_ref();
    let device = device_text(payload.get("deviceId"));
    let Some(zkey) = zodiac_key(me, device.as_deref()) else {
        return Err(ApiError::bad("缺少身份标识"));
    };
    let date = time::day_str();
    let ck = format!("{zkey}|{date}");
    let hit = existing_draw(&state, &ck);
    let Some(idx) = hit.get("idx").filter(|value| !value.is_null()) else {
        return Err(ApiError::bad("今天还没有抽签"));
    };
    if truthy_opt(hit.get("festival")) {
        return Err(ApiError::bad("节日签不能转运"));
    }
    if truthy_opt(hit.get("transfer")) {
        return Ok(http::json(
            StatusCode::CONFLICT,
            &json!({
                "err": "今天已经转运过了",
                "idx": idx,
                "transfer": true,
            }),
        ));
    }
    let previous = idx.as_i64().unwrap_or(-1);
    if previous != 6 && previous != 7 {
        return Err(ApiError::bad("只有下签才需要转运"));
    }
    let (next, slot) = {
        let mut rng = rand::thread_rng();
        (rng.gen_range(0..6), rng.gen_range(0..DRAW_SLOTS))
    };
    let record = json!({
        "idx": next,
        "slot": slot,
        "ts": time::now_ms(),
        "key": zkey,
        "transfer": true,
        "prevIdx": previous,
    });
    persist_draw(&state, &ck, record)?;
    Ok(http::ok(&json!({
        "ok": true,
        "idx": next,
        "slot": slot,
        "transfer": true,
        "prevIdx": previous,
    })))
}

#[cfg(test)]
mod tests {
    use super::*;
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

    const TOKEN: &str = "fedcba9876543210fedcba9876543210";
    const NAME: &str = "小红";

    fn temp_dir(label: &str) -> PathBuf {
        std::env::temp_dir().join(format!("citro-draw-{}-{label}", std::process::id()))
    }

    fn test_app(label: &str) -> Result<(Router, AppState, PathBuf), Box<dyn Error>> {
        let dir = temp_dir(label);
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir)?;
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
        let data = DataStore::open(&dir)?;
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
    async fn draws_once_per_day_per_device() -> Result<(), Box<dyn Error>> {
        let (app, _state, dir) = test_app("flow")?;
        let (status, body) = call(&app, request("GET", "/api/draw", None, None)?).await?;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["err"], json!("缺少身份标识"));

        let (status, body) = call(
            &app,
            request("GET", "/api/draw?deviceId=dev-a", None, None)?,
        )
        .await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["idx"], Value::Null);
        assert_eq!(body["slot"], Value::Null);
        assert_eq!(body["first"], json!(false));

        let (status, body) = call(
            &app,
            request(
                "POST",
                "/api/draw",
                None,
                Some(json!({"deviceId": "dev-a"})),
            )?,
        )
        .await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["first"], json!(true));
        let idx = body["idx"].as_i64().unwrap_or(-1);
        let slot = body["slot"].as_i64().unwrap_or(-1);
        assert!((0..8).contains(&idx));
        assert!((0..6).contains(&slot));

        let (status, body) = call(
            &app,
            request("GET", "/api/draw?deviceId=dev-a", None, None)?,
        )
        .await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["first"], json!(false));
        assert_eq!(body["idx"], json!(idx));
        assert_eq!(body["slot"], json!(slot));
        assert_eq!(body["transfer"], json!(false));

        let (status, body) = call(
            &app,
            request(
                "POST",
                "/api/draw",
                None,
                Some(json!({"deviceId": "dev-a"})),
            )?,
        )
        .await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["first"], json!(false));
        assert_eq!(body["idx"], json!(idx));

        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }

    #[tokio::test]
    async fn rerolls_only_the_low_signs_once() -> Result<(), Box<dyn Error>> {
        let (app, state, dir) = test_app("reroll")?;
        let today = time::day_str();
        let key = format!("d:dev-b|{today}");

        state.data.put(
            DRAWS_DOC,
            json!({"draws": {key.clone(): {"idx": 6, "slot": 1, "ts": 1, "key": "d:dev-b"}}}),
        )?;

        let (status, body) = call(
            &app,
            request(
                "POST",
                "/api/draw/reroll",
                None,
                Some(json!({"deviceId": "dev-b"})),
            )?,
        )
        .await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["ok"], json!(true));
        assert_eq!(body["transfer"], json!(true));
        assert_eq!(body["prevIdx"], json!(6));
        let idx = body["idx"].as_i64().unwrap_or(-1);
        assert!((0..6).contains(&idx));

        let (status, body) = call(
            &app,
            request(
                "POST",
                "/api/draw/reroll",
                None,
                Some(json!({"deviceId": "dev-b"})),
            )?,
        )
        .await?;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["err"], json!("今天已经转运过了"));
        assert_eq!(body["transfer"], json!(true));

        state.data.put(
            DRAWS_DOC,
            json!({"draws": {key.clone(): {"idx": 3, "slot": 1, "ts": 1, "key": "d:dev-b"}}}),
        )?;
        let (status, body) = call(
            &app,
            request(
                "POST",
                "/api/draw/reroll",
                None,
                Some(json!({"deviceId": "dev-b"})),
            )?,
        )
        .await?;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["err"], json!("只有下签才需要转运"));

        state.data.put(
            DRAWS_DOC,
            json!({"draws": {key.clone(): {"idx": 6, "slot": 1, "festival": "chunjie", "ts": 1, "key": "d:dev-b"}}}),
        )?;
        let (status, body) = call(
            &app,
            request(
                "POST",
                "/api/draw/reroll",
                None,
                Some(json!({"deviceId": "dev-b"})),
            )?,
        )
        .await?;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["err"], json!("节日签不能转运"));

        let (status, body) = call(
            &app,
            request(
                "POST",
                "/api/draw/reroll",
                None,
                Some(json!({"deviceId": "dev-c"})),
            )?,
        )
        .await?;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["err"], json!("今天还没有抽签"));

        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }

    #[tokio::test]
    async fn festival_tables_cover_every_named_id() -> Result<(), Box<dyn Error>> {
        assert_eq!(FESTIVAL_DATES.len(), 189);
        assert_eq!(FESTIVAL_NAMES.len(), 12);
        for (_, id) in FESTIVAL_DATES {
            assert_ne!(festival_name(id), *id);
        }
        Ok(())
    }

    /// 日期表必须严格升序：`festival_id_today` 用线性查找，重复日期会让
    /// 查找结果依赖表序，且重复本身说明补表时抄重了。
    #[test]
    fn festival_dates_are_sorted_and_unique() {
        for pair in FESTIVAL_DATES.windows(2) {
            assert!(
                pair[0].0 < pair[1].0,
                "{} 未严格早于 {}",
                pair[0].0,
                pair[1].0
            );
        }
    }

    /// 这张表是和 Flutter `lib/utils/lunar.dart: kFestivals` 一份对一份抄的，
    /// 两边都对到了 2040 年。回归点在 2029 年之后：补表前服务端只到
    /// 2029-10-16，之后的节日抽签会静默失效。
    #[test]
    fn festival_table_covers_through_2040() {
        let last = FESTIVAL_DATES
            .last()
            .map(|(date, _)| *date)
            .unwrap_or_default();
        assert_eq!(last, "2040-10-14");
        let years: std::collections::BTreeSet<&str> =
            FESTIVAL_DATES.iter().map(|(date, _)| &date[..4]).collect();
        for year in 2025..=2040 {
            let key = year.to_string();
            assert!(years.contains(key.as_str()), "{year} 年没有任何节日");
        }
    }

    #[tokio::test]
    async fn account_key_is_used_when_signed_in() -> Result<(), Box<dyn Error>> {
        let (app, state, dir) = test_app("account")?;
        seed_user(&state)?;
        let (status, body) = call(&app, request("GET", "/api/draw", Some(TOKEN), None)?).await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["first"], json!(false));

        let (status, body) = call(
            &app,
            request("POST", "/api/draw", Some(TOKEN), Some(json!({})))?,
        )
        .await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["first"], json!(true));

        let recheck = state.data.get(DRAWS_DOC);
        let key = format!("u:{NAME}|{}", time::day_str());
        assert!(recheck["draws"].get(&key).is_some());

        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }
}
