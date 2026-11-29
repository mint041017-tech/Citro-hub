//! daily check-in: status, bootstrap, history, actions, reflections.
//!
//! Ported 1:1 from `trash/trash.js` (lines 4668-4930). See
//! `server-rust/CONTRACT.md` for the handler contract; this file is owned by a
//! single agent at a time.

use axum::{
    extract::State,
    http::StatusCode,
    response::Response,
    routing::{get, post, put},
    Router,
};
use bytes::Bytes;
use serde_json::{json, Value};

use crate::{
    api::users,
    auth::{self, Auth},
    error::{ApiError, ApiResult},
    http::{self, ClientIp, Qs},
    state::AppState,
    time,
};

/// Node `readJsonOrEmpty(req, 16 * 1024)`.
const MAX_BODY: usize = 16 * 1024;
const ACTION_TEXT_MAX: usize = 60;
const REFLECTION_MAX: usize = 120;
const STREAK_MAX: i64 = 100_000;

const KINDS: [&str; 10] = [
    "career", "study", "heart", "social", "body", "action", "money", "rest", "idea", "tiny",
];
const ACTION_TYPES: [&str; 7] = [
    "task",
    "focus",
    "listen",
    "ledger",
    "note",
    "community",
    "manual",
];
const MOODS: [&str; 3] = ["same", "different", "unrated"];

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/checkin", post(create))
        .route("/api/checkin/stats", get(stats))
        .route("/api/checkin/bootstrap", get(bootstrap))
        .route("/api/checkin/history", get(history))
        .route("/api/checkin/action", put(action))
        .route("/api/checkin/reflection", put(reflection))
}

/* ------------------------------- helpers ------------------------------- */

fn read_body(body: &Bytes) -> ApiResult<Value> {
    // `readJsonOrEmpty` yields null only when the payload is over the limit.
    http::json_or_empty(body, MAX_BODY).map_err(|_| ApiError::too_large("请求太大"))
}

/// `String((value) || '')` for the loose JS values we accept in bodies.
fn string_or_empty(value: Option<&Value>) -> String {
    match value {
        Some(value) if truthy(Some(value)) => js_string(value),
        _ => String::new(),
    }
}

fn truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(flag)) => *flag,
        Some(Value::Number(number)) => number.as_f64().is_some_and(|n| n != 0.0 && !n.is_nan()),
        Some(Value::String(text)) => !text.is_empty(),
        Some(Value::Array(_)) | Some(Value::Object(_)) => true,
    }
}

/// Loose `String(value)` coercion (objects become `[object Object]`).
fn js_string(value: &Value) -> String {
    match value {
        Value::Null => "null".to_owned(),
        Value::Bool(flag) => flag.to_string(),
        Value::Number(number) => match number.as_i64() {
            Some(integer) => integer.to_string(),
            None => number.as_f64().map(|n| n.to_string()).unwrap_or_default(),
        },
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

/// `Number(value)` for the JS coercions used by `checkinInt`.
fn js_number(value: &Value) -> Option<f64> {
    match value {
        Value::Null => Some(0.0),
        Value::Bool(flag) => Some(if *flag { 1.0 } else { 0.0 }),
        Value::Number(number) => number.as_f64(),
        Value::String(text) => {
            let trimmed = text.trim();
            if trimmed.is_empty() {
                Some(0.0)
            } else {
                trimmed.parse::<f64>().ok()
            }
        }
        Value::Array(items) => match items.as_slice() {
            [] => Some(0.0),
            [only] => js_number(only),
            _ => None,
        },
        Value::Object(_) => None,
    }
}

/// `parseInt(value, 10)` with NaN represented as `None`.
fn js_parse_int(value: Option<&Value>) -> Option<i64> {
    let raw = match value? {
        Value::Number(number) => {
            return number
                .as_i64()
                .or_else(|| number.as_f64().map(|n| n.trunc() as i64));
        }
        Value::String(text) => text.clone(),
        Value::Null | Value::Bool(_) => return None,
        other => js_string(other),
    };
    parse_int_str(&raw)
}

fn parse_int_str(raw: &str) -> Option<i64> {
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

/// `checkinText(v, max)` — collapse whitespace, trim, then truncate.
fn checkin_text(value: Option<&Value>, max: usize) -> String {
    let raw = match value {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(text)) => text.clone(),
        Some(other) => js_string(other),
    };
    let mut out = String::new();
    let mut pending_space = false;
    for ch in raw.chars() {
        if ch.is_whitespace() || ch == '\u{feff}' {
            pending_space = !out.is_empty();
            continue;
        }
        if pending_space {
            out.push(' ');
            pending_space = false;
        }
        out.push(ch);
    }
    out.chars().take(max).collect()
}

/// `checkinInt(v, min, max, fallback)`.
fn checkin_int(value: Option<&Value>, min: i64, max: i64, fallback: i64) -> i64 {
    match value.and_then(js_number) {
        Some(number) if number.is_finite() => number.floor().clamp(min as f64, max as f64) as i64,
        _ => fallback,
    }
}

fn valid_date(raw: &str) -> bool {
    let bytes = raw.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return false;
    }
    let shaped = bytes
        .iter()
        .enumerate()
        .all(|(index, byte)| index == 4 || index == 7 || byte.is_ascii_digit());
    shaped && time::valid_day(raw)
}

fn valid_sign_id(raw: &str) -> bool {
    let count = raw.chars().count();
    (2..=40).contains(&count)
        && raw
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-')
}

fn valid_card_id(raw: &str) -> bool {
    let Some((head, tail)) = raw.split_once('/') else {
        return false;
    };
    if tail.is_empty() || tail.len() > 4 || !tail.bytes().all(|byte| byte.is_ascii_digit()) {
        return false;
    }
    let mut count = 0usize;
    for ch in head.chars() {
        if ch.is_whitespace() || ch == '/' || ch == '\u{feff}' {
            return false;
        }
        count += 1;
    }
    (1..=12).contains(&count)
}

fn action_by_kind(kind: &str) -> &'static str {
    match kind {
        "career" => "task",
        "study" => "focus",
        "action" => "focus",
        "rest" => "listen",
        "body" => "listen",
        "money" => "ledger",
        "social" => "community",
        "heart" => "note",
        "idea" => "note",
        _ => "manual",
    }
}

/// `checkinSnapshot(b)`; `None` means "old client, do not create a record".
fn checkin_snapshot(body: &Value) -> Option<Value> {
    if !truthy(Some(body)) {
        return None;
    }
    let sign_id = checkin_text(body.get("signId"), 40);
    if !valid_sign_id(&sign_id) {
        return None;
    }
    let sign_title = checkin_text(body.get("signTitle"), 24);
    if sign_title.is_empty() {
        return None;
    }
    let mut kind = checkin_text(body.get("kind"), 12);
    if !KINDS.contains(&kind.as_str()) {
        kind = "tiny".to_owned();
    }
    let mut card_id = checkin_text(body.get("cardId"), 20);
    if !card_id.is_empty() && !valid_card_id(&card_id) {
        card_id.clear();
    }
    let mut action_type = checkin_text(body.get("actionType"), 12);
    if !ACTION_TYPES.contains(&action_type.as_str()) {
        action_type = action_by_kind(&kind).to_owned();
    }
    Some(json!({
        "signId": sign_id,
        "signTitle": sign_title,
        "levelIndex": checkin_int(body.get("levelIndex"), 0, 7, 0),
        "kind": kind,
        "cardId": if card_id.is_empty() { Value::Null } else { json!(card_id) },
        "transferUsed": body.get("transferUsed").and_then(Value::as_bool) == Some(true),
        "actionText": checkin_text(body.get("actionText"), ACTION_TEXT_MAX),
        "actionType": action_type,
    }))
}

fn record_at(doc: &Value, key: &str) -> Option<Value> {
    doc.get("days").and_then(|days| days.get(key)).cloned()
}

fn persist_record(state: &AppState, key: &str, record: &Value) -> ApiResult<()> {
    let key = key.to_owned();
    let record = record.clone();
    state.data.update("checkin-days", move |doc| {
        let days = &mut doc["days"];
        if !days.is_object() {
            *days = json!({});
        }
        days[key.as_str()] = record;
    })?;
    Ok(())
}

fn rev_number(record: &Value) -> i64 {
    js_parse_int(record.get("rev")).unwrap_or(0)
}

/// `rec.rev || 0` — keeps a stored truthy value verbatim.
fn rev_value(record: &Value) -> Value {
    match record.get("rev") {
        Some(value) if truthy(Some(value)) => value.clone(),
        _ => json!(0),
    }
}

fn integer_value(value: Option<&Value>) -> Option<i64> {
    match value? {
        Value::Number(number) => {
            if let Some(integer) = number.as_i64() {
                return Some(integer);
            }
            let raw = number.as_f64()?;
            if raw.is_finite() && raw.fract() == 0.0 && raw.abs() < 9.0e15 {
                Some(raw as i64)
            } else {
                None
            }
        }
        _ => None,
    }
}

fn with_status(mut status: Value, date: &str, today: Value, rev: Value) -> Value {
    if let Some(object) = status.as_object_mut() {
        object.insert("date".to_owned(), json!(date));
        object.insert("today".to_owned(), today);
        object.insert("rev".to_owned(), rev);
    }
    status
}

/* ------------------------------- handlers ------------------------------ */

async fn stats(State(state): State<AppState>, auth: Auth) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    let Some(user) = users::find_user(&state.data, &me.name) else {
        return Err(ApiError::not_found("账号不存在"));
    };
    let date = time::day_str();
    let key = format!("u:{}|{}", me.name, date);
    let doc = state.data.get("checkin-days");
    let record = record_at(&doc, &key);
    let rev = record.as_ref().map(rev_value).unwrap_or_else(|| json!(0));
    let payload = with_status(
        users::checkin_status(Some(&user)),
        &date,
        record.unwrap_or(Value::Null),
        rev,
    );
    Ok(http::ok(&payload))
}

async fn bootstrap(
    State(state): State<AppState>,
    auth: Auth,
    ip: ClientIp,
    qs: Qs,
) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    if state.rate.limited(&ip.0, "checkin-bootstrap", 60, 60_000) {
        return Err(ApiError::too_many("请求太频繁"));
    }
    let Some(user) = users::find_user(&state.data, &me.name) else {
        return Err(ApiError::not_found("账号不存在"));
    };
    let count = parse_int_str(qs.get("days").unwrap_or(""))
        .filter(|value| *value != 0)
        .unwrap_or(35)
        .clamp(7, 62);
    let date = time::day_str();
    let prefix = format!("u:{}|", me.name);
    let doc = state.data.get("checkin-days");
    let mut list: Vec<Value> = doc
        .get("days")
        .and_then(Value::as_object)
        .map(|days| {
            days.iter()
                .filter(|(key, _)| key.starts_with(&prefix))
                .filter_map(|(_, record)| {
                    let day = record.get("date").and_then(Value::as_str)?;
                    if valid_date(day) && day <= date.as_str() {
                        Some(record.clone())
                    } else {
                        None
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    list.sort_by(|left, right| {
        let left = left.get("date").and_then(Value::as_str).unwrap_or_default();
        let right = right
            .get("date")
            .and_then(Value::as_str)
            .unwrap_or_default();
        left.cmp(right)
    });
    let keep = count as usize;
    if list.len() > keep {
        list.drain(..list.len() - keep);
    }
    let today_key = format!("u:{}|{}", me.name, date);
    let today = record_at(&doc, &today_key);
    let mut payload = users::checkin_status(Some(&user));
    if let Some(object) = payload.as_object_mut() {
        object.insert("date".to_owned(), json!(date));
        object.insert("days".to_owned(), Value::Array(list));
        object.insert("today".to_owned(), today.unwrap_or(Value::Null));
    }
    Ok(http::ok(&payload))
}

async fn history(
    State(state): State<AppState>,
    auth: Auth,
    ip: ClientIp,
    qs: Qs,
) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    if state.rate.limited(&ip.0, "checkin-history", 40, 60_000) {
        return Err(ApiError::too_many("请求太频繁"));
    }
    let Some(_user) = users::find_user(&state.data, &me.name) else {
        return Err(ApiError::not_found("账号不存在"));
    };
    let before = qs.get("before").unwrap_or("").to_owned();
    if !before.is_empty() && !valid_date(&before) {
        return Err(ApiError::bad("日期无效"));
    }
    let count = parse_int_str(qs.get("limit").unwrap_or(""))
        .filter(|value| *value != 0)
        .unwrap_or(35)
        .clamp(1, 62);
    let date = time::day_str();
    let prefix = format!("u:{}|", me.name);
    let doc = state.data.get("checkin-days");
    let mut list: Vec<Value> = doc
        .get("days")
        .and_then(Value::as_object)
        .map(|days| {
            days.iter()
                .filter(|(key, _)| key.starts_with(&prefix))
                .filter_map(|(_, record)| {
                    let day = record.get("date").and_then(Value::as_str)?;
                    if !valid_date(day) || day > date.as_str() {
                        return None;
                    }
                    if !before.is_empty() && day >= before.as_str() {
                        return None;
                    }
                    Some(record.clone())
                })
                .collect()
        })
        .unwrap_or_default();
    list.sort_by(|left, right| {
        let left = left.get("date").and_then(Value::as_str).unwrap_or_default();
        let right = right
            .get("date")
            .and_then(Value::as_str)
            .unwrap_or_default();
        right.cmp(left)
    });
    let total = list.len();
    let keep = count as usize;
    list.truncate(keep);
    Ok(http::ok(&json!({
        "days": list,
        "hasMore": total > keep,
    })))
}

async fn create(
    State(state): State<AppState>,
    auth: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    if state.rate.limited(&ip.0, "checkin", 30, 60_000) {
        return Err(ApiError::too_many("操作太频繁"));
    }
    let Some(mut user) = users::find_user(&state.data, &me.name) else {
        return Err(ApiError::not_found("账号不存在"));
    };
    let payload = read_body(&body)?;

    let date = time::day_str();
    let yesterday = time::yesterday_str();
    let mut last = user.get("checkinLast").map(js_string).unwrap_or_default();
    let mut streak = user
        .get("checkinStreak")
        .and_then(|value| js_parse_int(Some(value)))
        .unwrap_or(0);
    let mut dirty = false;

    // 首次上云：用客户端已有的本地连续天数做迁移，避免老用户被清零。
    if !truthy(user.get("checkinLast")) {
        if let Some(raw) = payload.get("last") {
            if truthy(Some(raw)) {
                let candidate = js_string(raw);
                if candidate == date || candidate == yesterday {
                    last = candidate;
                    streak = js_parse_int(payload.get("streak"))
                        .unwrap_or(0)
                        .clamp(1, STREAK_MAX);
                    dirty = true;
                }
            }
        }
    }
    if last != date {
        streak = if last == yesterday { streak + 1 } else { 1 };
        last = date.clone();
        dirty = true;
    }
    if dirty {
        let name = me.name.clone();
        state.data.update("users", move |doc| {
            let Some(list) = doc.get_mut("users").and_then(Value::as_array_mut) else {
                return;
            };
            for entry in list.iter_mut() {
                if entry.get("name").and_then(Value::as_str) != Some(name.as_str()) {
                    continue;
                }
                entry["checkinLast"] = json!(last);
                entry["checkinStreak"] = json!(streak);
            }
        })?;
        if let Some(fresh) = users::find_user(&state.data, &me.name) {
            user = fresh;
        }
    }

    // 当天记录快照：同一天重复请求只更新快照，不重复创建。
    let snapshot = checkin_snapshot(&payload);
    let key = format!("u:{}|{}", me.name, date);
    let mut record = record_at(&state.data.get("checkin-days"), &key);
    let mut changed = false;
    if let Some(snapshot) = snapshot.as_ref() {
        let now = time::now_ms();
        match record.as_mut() {
            None => {
                let mut fresh = json!({
                    "date": date.clone(),
                    "actionStatus": "pending",
                    "linkedId": Value::Null,
                    "completedActionText": Value::Null,
                    "completedAt": Value::Null,
                    "reflectionMood": Value::Null,
                    "reflectionText": "",
                    "reflectionUpdatedAt": Value::Null,
                    "createdAt": now,
                    "updatedAt": now,
                    "rev": 1,
                });
                if let (Some(target), Some(source)) = (fresh.as_object_mut(), snapshot.as_object())
                {
                    for (field, value) in source {
                        target.insert(field.clone(), value.clone());
                    }
                }
                record = Some(fresh);
                changed = true;
            }
            Some(existing) => {
                let mut dirty_record = false;
                for field in [
                    "signId",
                    "signTitle",
                    "levelIndex",
                    "kind",
                    "cardId",
                    "transferUsed",
                ] {
                    let incoming = snapshot.get(field);
                    let current = existing.get(field);
                    if incoming == current {
                        continue;
                    }
                    let keep = match incoming {
                        None | Some(Value::Null) => false,
                        Some(Value::String(text)) => !text.is_empty(),
                        Some(Value::Bool(flag)) => *flag,
                        Some(_) => true,
                    };
                    if keep {
                        if let Some(value) = incoming {
                            existing[field] = value.clone();
                            dirty_record = true;
                        }
                    }
                }
                if existing.get("actionStatus").and_then(Value::as_str) != Some("done") {
                    if let Some(text) = snapshot.get("actionText") {
                        if truthy(Some(text)) && existing.get("actionText") != Some(text) {
                            existing["actionText"] = text.clone();
                            dirty_record = true;
                        }
                    }
                    if let Some(action_type) = snapshot.get("actionType") {
                        if truthy(Some(action_type))
                            && existing.get("actionType") != Some(action_type)
                        {
                            existing["actionType"] = action_type.clone();
                            dirty_record = true;
                        }
                    }
                }
                if dirty_record {
                    existing["updatedAt"] = json!(now);
                    existing["rev"] = json!(rev_number(existing) + 1);
                    changed = true;
                }
            }
        }
    }
    if changed {
        if let Some(record) = record.as_ref() {
            persist_record(&state, &key, record)?;
        }
    }

    let rev = record.as_ref().map(rev_value).unwrap_or_else(|| json!(0));
    let payload = with_status(
        users::checkin_status(Some(&user)),
        &date,
        record.unwrap_or(Value::Null),
        rev,
    );
    Ok(http::ok(&payload))
}

async fn action(
    State(state): State<AppState>,
    auth: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    if state.rate.limited(&ip.0, "checkin-action", 40, 60_000) {
        return Err(ApiError::too_many("操作太频繁"));
    }
    let Some(user) = users::find_user(&state.data, &me.name) else {
        return Err(ApiError::not_found("账号不存在"));
    };
    let payload = read_body(&body)?;
    let date = string_or_empty(payload.get("date"));
    if !valid_date(&date) {
        return Err(ApiError::bad("日期无效"));
    }
    let key = format!("u:{}|{}", me.name, date);
    let doc = state.data.get("checkin-days");
    let Some(mut record) = record_at(&doc, &key) else {
        return Err(ApiError::not_found("这一天没有打卡记录"));
    };
    if let Some(rev) = integer_value(payload.get("rev")) {
        if rev != rev_number(&record) {
            let current = rev_value(&record);
            return Ok(http::json(
                StatusCode::CONFLICT,
                &json!({
                    "err": "记录已在别处更新",
                    "day": record,
                    "rev": current,
                }),
            ));
        }
    }
    if payload.get("done").and_then(Value::as_bool).is_none() {
        return Err(ApiError::bad("缺少完成状态"));
    }
    let changed = apply_action(&mut record, &payload, time::now_ms());
    if changed {
        persist_record(&state, &key, &record)?;
    }
    let rev = rev_value(&record);
    Ok(http::ok(&json!({
        "ok": true,
        "day": record,
        "rev": rev,
        "stats": users::checkin_status(Some(&user)),
    })))
}

/// Mirrors the mutation block of `PUT /api/checkin/action`; returns `changed`.
fn apply_action(record: &mut Value, body: &Value, now: i64) -> bool {
    let mut changed = false;
    if let Some(raw) = body.get("actionText").filter(|value| !value.is_null()) {
        let text = checkin_text(Some(raw), ACTION_TEXT_MAX);
        if record.get("actionText").and_then(Value::as_str) != Some(text.as_str()) {
            record["actionText"] = json!(text);
            changed = true;
        }
    }
    if let Some(raw) = body.get("actionType").filter(|value| !value.is_null()) {
        let action_type = checkin_text(Some(raw), 12);
        if ACTION_TYPES.contains(&action_type.as_str())
            && record.get("actionType").and_then(Value::as_str) != Some(action_type.as_str())
        {
            record["actionType"] = json!(action_type);
            changed = true;
        }
    }
    if let Some(raw) = body.get("linkedId").filter(|value| !value.is_null()) {
        let linked_id = checkin_text(Some(raw), 64);
        let target = if linked_id.is_empty() {
            Value::Null
        } else {
            json!(linked_id)
        };
        if record.get("linkedId") != Some(&target) {
            record["linkedId"] = target;
            changed = true;
        }
    }
    if body.get("done").and_then(Value::as_bool) == Some(true) {
        if record.get("actionStatus").and_then(Value::as_str) != Some("done") {
            record["actionStatus"] = json!("done");
            record["completedAt"] = json!(now);
            let completed = match body.get("actionText") {
                Some(value) if !value.is_null() => checkin_text(Some(value), ACTION_TEXT_MAX),
                _ => record
                    .get("actionText")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
            };
            record["completedActionText"] = json!(completed);
            changed = true;
        }
    } else if record.get("actionStatus").and_then(Value::as_str) != Some("pending") {
        record["actionStatus"] = json!("pending");
        record["completedAt"] = Value::Null;
        record["completedActionText"] = Value::Null;
        changed = true;
    }
    if changed {
        record["updatedAt"] = json!(now);
        record["rev"] = json!(rev_number(record) + 1);
    }
    changed
}

async fn reflection(
    State(state): State<AppState>,
    auth: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    if state.rate.limited(&ip.0, "checkin-reflection", 40, 60_000) {
        return Err(ApiError::too_many("操作太频繁"));
    }
    let Some(user) = users::find_user(&state.data, &me.name) else {
        return Err(ApiError::not_found("账号不存在"));
    };
    let payload = read_body(&body)?;
    let date = string_or_empty(payload.get("date"));
    if !valid_date(&date) {
        return Err(ApiError::bad("日期无效"));
    }
    let key = format!("u:{}|{}", me.name, date);
    let doc = state.data.get("checkin-days");
    let Some(mut record) = record_at(&doc, &key) else {
        return Err(ApiError::not_found("这一天没有打卡记录"));
    };
    if let Some(rev) = integer_value(payload.get("rev")) {
        if rev != rev_number(&record) {
            return Ok(http::json(
                StatusCode::CONFLICT,
                &json!({
                    "err": "记录已在别处更新",
                    "day": record,
                    "rev": rev_value(&record),
                }),
            ));
        }
    }
    let mut mood = string_or_empty(payload.get("mood"));
    if !MOODS.contains(&mood.as_str()) {
        mood = "unrated".to_owned();
    }
    let text = checkin_text(payload.get("text"), REFLECTION_MAX);
    let now = time::now_ms();
    record["reflectionMood"] = json!(mood);
    record["reflectionText"] = json!(text);
    record["reflectionUpdatedAt"] = json!(now);
    record["updatedAt"] = json!(now);
    record["rev"] = json!(rev_number(&record) + 1);
    persist_record(&state, &key, &record)?;
    let rev = rev_value(&record);
    Ok(http::ok(&json!({
        "ok": true,
        "day": record,
        "rev": rev,
        "stats": users::checkin_status(Some(&user)),
    })))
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
        std::env::temp_dir().join(format!("citro-checkin-{}-{label}", std::process::id()))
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
        authenticated: bool,
        body: Option<Value>,
    ) -> Result<Request<Body>, Box<dyn Error>> {
        let mut builder = Request::builder().method(method).uri(uri);
        if authenticated {
            builder = builder.header("cookie", format!("trash_token={TOKEN}"));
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
    async fn create_then_stats_action_and_reflection() -> Result<(), Box<dyn Error>> {
        let (app, state, dir) = test_app("flow")?;
        seed_user(&state)?;
        let today = time::day_str();

        let (status, body) = call(
            &app,
            request(
                "POST",
                "/api/checkin",
                true,
                Some(json!({
                    "signId": "abc-123",
                    "signTitle": "今日签",
                    "kind": "career",
                    "levelIndex": 3,
                    "actionText": "写一行代码",
                })),
            )?,
        )
        .await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["date"], json!(today));
        assert_eq!(body["checkedInToday"], json!(true));
        assert_eq!(body["streak"], json!(1));
        assert_eq!(body["today"]["signId"], json!("abc-123"));
        assert_eq!(body["today"]["actionType"], json!("task"));
        assert_eq!(body["today"]["levelIndex"], json!(3));
        assert_eq!(body["today"]["actionStatus"], json!("pending"));
        assert_eq!(body["rev"], json!(1));

        let (status, body) = call(&app, request("GET", "/api/checkin/stats", true, None)?).await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["today"]["signId"], json!("abc-123"));
        assert_eq!(body["rev"], json!(1));

        let (status, body) = call(
            &app,
            request(
                "PUT",
                "/api/checkin/action",
                true,
                Some(json!({"date": today, "done": true, "actionText": "写完了"})),
            )?,
        )
        .await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["ok"], json!(true));
        assert_eq!(body["day"]["actionStatus"], json!("done"));
        assert_eq!(body["day"]["completedActionText"], json!("写完了"));
        assert_eq!(body["rev"], json!(2));

        let (status, body) = call(
            &app,
            request(
                "PUT",
                "/api/checkin/action",
                true,
                Some(json!({"date": today, "done": false, "rev": 1})),
            )?,
        )
        .await?;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["err"], json!("记录已在别处更新"));
        assert_eq!(body["rev"], json!(2));

        let (status, body) = call(
            &app,
            request(
                "PUT",
                "/api/checkin/reflection",
                true,
                Some(json!({"date": today, "mood": "same", "text": "  今天  不错 "})),
            )?,
        )
        .await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["day"]["reflectionMood"], json!("same"));
        assert_eq!(body["day"]["reflectionText"], json!("今天 不错"));
        assert_eq!(body["rev"], json!(3));

        let key = format!("u:{NAME}|{today}");
        let stored = state.data.get("checkin-days");
        assert_eq!(stored["days"][key.as_str()]["rev"], json!(3));

        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }

    #[tokio::test]
    async fn rejects_anonymous_and_unknown_users() -> Result<(), Box<dyn Error>> {
        let (app, state, dir) = test_app("anon")?;
        let (status, body) = call(&app, request("GET", "/api/checkin/stats", false, None)?).await?;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        assert_eq!(body["err"], json!("请先登录后再操作"));

        let (status, _) = call(
            &app,
            request("POST", "/api/checkin", false, Some(json!({})))?,
        )
        .await?;
        assert_eq!(status, StatusCode::UNAUTHORIZED);

        // A valid session without a matching account is a 404, like `findUser`.
        let mut tokens = Map::new();
        tokens.insert(
            TOKEN.to_owned(),
            json!({"name": "ghost", "exp": time::now_ms() + 3_600_000}),
        );
        state
            .data
            .put("sessions", json!({"tokens": Value::Object(tokens)}))?;
        let (status, body) = call(&app, request("GET", "/api/checkin/stats", true, None)?).await?;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_eq!(body["err"], json!("账号不存在"));

        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }

    #[tokio::test]
    async fn rejects_bad_dates_and_missing_records() -> Result<(), Box<dyn Error>> {
        let (app, state, dir) = test_app("dates")?;
        seed_user(&state)?;

        let (status, body) = call(
            &app,
            request(
                "PUT",
                "/api/checkin/action",
                true,
                Some(json!({"date": "2026-2-3", "done": true})),
            )?,
        )
        .await?;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["err"], json!("日期无效"));

        let (status, body) = call(
            &app,
            request(
                "PUT",
                "/api/checkin/reflection",
                true,
                Some(json!({"date": "2026-02-30"})),
            )?,
        )
        .await?;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["err"], json!("日期无效"));

        let (status, body) = call(
            &app,
            request(
                "PUT",
                "/api/checkin/action",
                true,
                Some(json!({"date": "2020-01-01", "done": true})),
            )?,
        )
        .await?;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_eq!(body["err"], json!("这一天没有打卡记录"));

        let (status, body) = call(
            &app,
            request("GET", "/api/checkin/history?before=2026-2-3", true, None)?,
        )
        .await?;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["err"], json!("日期无效"));

        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }

    #[tokio::test]
    async fn migrates_local_streak_and_lists_history() -> Result<(), Box<dyn Error>> {
        let (app, state, dir) = test_app("migrate")?;
        seed_user(&state)?;

        let (status, body) = call(
            &app,
            request(
                "POST",
                "/api/checkin",
                true,
                Some(json!({"last": time::yesterday_str(), "streak": 4})),
            )?,
        )
        .await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["streak"], json!(5));
        assert_eq!(body["checkedInToday"], json!(true));
        assert_eq!(body["today"], Value::Null);
        assert_eq!(body["rev"], json!(0));

        let (status, body) = call(
            &app,
            request(
                "POST",
                "/api/checkin",
                true,
                Some(json!({"signId": "xy", "signTitle": "签"})),
            )?,
        )
        .await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["rev"], json!(1));
        assert_eq!(body["today"]["kind"], json!("tiny"));
        assert_eq!(body["today"]["actionType"], json!("manual"));

        let (status, body) = call(
            &app,
            request("GET", "/api/checkin/history?limit=1", true, None)?,
        )
        .await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["days"].as_array().map(Vec::len), Some(1));
        assert_eq!(body["hasMore"], json!(false));

        let (status, body) = call(
            &app,
            request("GET", "/api/checkin/bootstrap?days=7", true, None)?,
        )
        .await?;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["days"].as_array().map(Vec::len), Some(1));
        assert_eq!(body["today"]["signId"], json!("xy"));

        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }
}
