//! Cooking: recipes, public square, cover/step images, shopping list and fridge.
//!
//! 1:1 port of the Node handlers in `trash/trash.js` (helpers from
//! "★食谱日记" ~line 660, HTTP routes ~line 5686). Status codes, JSON field
//! names, Chinese error strings, rate limits, body caps and the `cook.json`
//! document shape must not drift.

use std::{cmp::Ordering, collections::HashSet};

use axum::{
    extract::State,
    response::Response,
    routing::{get, post},
    Router,
};
use bytes::Bytes;
use serde_json::{json, Map, Value};

use crate::{
    api::users,
    auth::{self, Auth},
    error::{ApiError, ApiResult},
    http::{self, ClientIp},
    state::AppState,
    store::{DataStore, UploadKind},
    time, upload,
};

const COOK_NAME_MAX: usize = 40;
const COOK_TAG_MAX: usize = 12;
const COOK_TAGS_MAX: usize = 8;
const COOK_ING_MAX: usize = 40;
const COOK_STEP_MAX: usize = 40;
const COOK_STEP_LEN: usize = 1000;
const COOK_DIARY_MAX: usize = 100;
const COOK_MAX_PER_USER: usize = 200;
const COOK_SHOP_MAX: usize = 100;
const COOK_FRIDGE_MAX: usize = 200;
const COOK_SQUARE_MAX: usize = 300;
const COOK_TEXT_MAX: usize = 200;
const COOK_MAX_TS: i64 = 4_102_444_800_000; // 2100-01-01

const COOK_CUISINES: &[&str] = &[
    "中式",
    "意式",
    "日式",
    "韩式",
    "泰式",
    "墨西哥菜",
    "美式",
    "法式",
    "西班牙菜",
    "印度菜",
    "希腊菜",
    "越南菜",
    "地中海菜",
    "中东菜",
    "土耳其菜",
    "英式",
    "德式",
    "巴西菜",
    "加勒比菜",
];

const COOK_DISH_TYPES: &[&str] = &[
    "凉菜",
    "早餐",
    "面食",
    "米饭",
    "主菜",
    "肉类",
    "海鲜",
    "素菜",
    "沙拉",
    "配菜",
    "蘸酱与酱汁",
    "汤类",
    "小吃",
    "烘焙",
    "甜点",
    "饮品",
    "其他",
];

const COOK_ING_GROUPS: &[&str] = &["main", "aux", "season"];

const COOK_UNITS: &[&str] = &[
    "个", "包", "瓶", "罐", "把", "克", "斤", "毫升", "升", "杯", "少许", "适量",
];

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/cook", get(list_mine))
        .route("/api/cook/square", get(square))
        .route("/api/cook/img", post(upload_image))
        .route("/api/cook/recipe", post(save_recipe))
        .route("/api/cook/recipe/delete", post(delete_recipe))
        .route("/api/cook/shopping", post(save_shopping))
        .route("/api/cook/fridge", post(save_fridge))
}

/* ------------------------------- handlers ------------------------------- */

async fn list_mine(State(state): State<AppState>, session: Auth) -> ApiResult<Response> {
    let me = auth::require(&session)?;
    let doc = state.data.get("cook");
    let cook = Cook::from_doc(&doc);

    let mut mine: Vec<&Value> = cook
        .recipes
        .iter()
        .filter(|rec| rec.get("uid").and_then(Value::as_str) == Some(me.name.as_str()))
        .collect();
    mine.sort_by(|a, b| cmp_updated(a, b));
    let recipes: Vec<Value> = mine
        .into_iter()
        .map(|rec| cook_pub_mine(&state.data, rec))
        .collect();

    let shopping = stored_list(&cook.shopping, &me.name);
    let fridge = stored_list(&cook.fridge, &me.name);

    Ok(http::ok(&json!({
        "ok": true,
        "recipes": recipes,
        "shopping": shopping,
        "fridge": fridge,
    })))
}

async fn square(State(state): State<AppState>, session: Auth) -> ApiResult<Response> {
    let me = auth::require(&session)?;
    let doc = state.data.get("cook");
    let cook = Cook::from_doc(&doc);

    let mut public: Vec<&Value> = cook
        .recipes
        .iter()
        .filter(|rec| rec.get("visibility").and_then(Value::as_str) == Some("public"))
        .collect();
    public.sort_by(|a, b| cmp_updated(a, b));
    let recipes: Vec<Value> = public
        .into_iter()
        .take(COOK_SQUARE_MAX)
        .map(|rec| cook_pub_square(&state.data, rec, Some(me.name.as_str())))
        .collect();

    Ok(http::ok(&json!({ "ok": true, "recipes": recipes })))
}

async fn upload_image(
    State(state): State<AppState>,
    session: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    auth::require(&session)?;
    if state.rate.limited(&ip.0, "cookimg", 80, 60_000) {
        return Err(ApiError::too_many("上传太频繁，歇口气再试"));
    }
    let payload = cook_json(&body, 12 * 1024 * 1024, "图片太大了")?;
    let raw = js_string_or_empty(payload.get("img"));
    let Some(bytes) = upload::parse_image_data_url(&raw) else {
        return Err(ApiError::bad("图片格式不正确"));
    };
    if bytes.len() > 5 * 1024 * 1024 {
        return Err(ApiError::bad("图片过大（超过 5MB）"));
    }
    let file = upload::image_name();
    let path = state.data.upload_dir(UploadKind::CookImage).join(&file);
    if tokio::fs::write(&path, &bytes).await.is_err() {
        return Err(ApiError::internal("图片保存失败，请重试"));
    }
    Ok(http::ok(&json!({
        "ok": true,
        "url": format!("/api/img/cook/{file}"),
    })))
}

async fn save_recipe(
    State(state): State<AppState>,
    session: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    let me = auth::require(&session)?;
    if state.rate.limited(&ip.0, "cook", 60, 60_000) {
        return Err(ApiError::too_many("操作太频繁，稍后再试"));
    }
    let payload = cook_json(&body, 256 * 1024, "内容太大了")?;
    let source = payload.get("recipe").cloned().unwrap_or(Value::Null);

    let mut outcome: Option<ApiResult<Value>> = None;
    state.data.update("cook", |slot| {
        let mut cook = Cook::from_doc(slot);
        let result = cook.put(&me.name, &source);
        if result.is_ok() {
            cook.write_to(slot);
        }
        outcome = Some(result);
    })?;
    let record = match outcome {
        Some(result) => result?,
        None => return Err(ApiError::internal("服务器内部错误")),
    };
    Ok(http::ok(&json!({
        "ok": true,
        "recipe": cook_pub_mine(&state.data, &record),
    })))
}

async fn delete_recipe(
    State(state): State<AppState>,
    session: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    let me = auth::require(&session)?;
    if state.rate.limited(&ip.0, "cook", 60, 60_000) {
        return Err(ApiError::too_many("操作太频繁，稍后再试"));
    }
    let payload = cook_json(&body, 8 * 1024, "内容太大了")?;
    let id = js_string_or_empty(payload.get("id"));

    let mut outcome: Option<ApiResult<Vec<String>>> = None;
    state.data.update("cook", |slot| {
        let mut cook = Cook::from_doc(slot);
        let result = cook.delete(&me.name, &id);
        if result.is_ok() {
            cook.write_to(slot);
        }
        outcome = Some(result);
    })?;
    let orphaned = match outcome {
        Some(result) => result?,
        None => return Err(ApiError::internal("服务器内部错误")),
    };
    for url in &orphaned {
        users::remove_uploaded(&state.data, UploadKind::CookImage, url);
    }
    Ok(http::ok(&json!({ "ok": true })))
}

async fn save_shopping(
    State(state): State<AppState>,
    session: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    let me = auth::require(&session)?;
    if state.rate.limited(&ip.0, "cook", 60, 60_000) {
        return Err(ApiError::too_many("操作太频繁，稍后再试"));
    }
    let payload = cook_json(&body, 256 * 1024, "内容太大了")?;
    let items = cook_shopping_clean(payload.get("shopping"));

    state.data.update("cook", |slot| {
        let mut cook = Cook::from_doc(slot);
        cook.shopping.insert(me.name.clone(), items.clone());
        cook.write_to(slot);
    })?;
    Ok(http::ok(&json!({ "ok": true, "shopping": items })))
}

async fn save_fridge(
    State(state): State<AppState>,
    session: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    let me = auth::require(&session)?;
    if state.rate.limited(&ip.0, "cook", 60, 60_000) {
        return Err(ApiError::too_many("操作太频繁，稍后再试"));
    }
    let payload = cook_json(&body, 256 * 1024, "内容太大了")?;
    let items = cook_fridge_clean(payload.get("fridge"));

    state.data.update("cook", |slot| {
        let mut cook = Cook::from_doc(slot);
        cook.fridge.insert(me.name.clone(), items.clone());
        cook.write_to(slot);
    })?;
    Ok(http::ok(&json!({ "ok": true, "fridge": items })))
}

/* ------------------------------- document ------------------------------- */

/// `cook.json`: `{ recipes: [...], shopping: { name: [...] }, fridge: { name: [...] } }`.
struct Cook {
    recipes: Vec<Value>,
    shopping: Map<String, Value>,
    fridge: Map<String, Value>,
}

impl Cook {
    fn from_doc(doc: &Value) -> Self {
        Self {
            recipes: doc
                .get("recipes")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default(),
            shopping: doc
                .get("shopping")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default(),
            fridge: doc
                .get("fridge")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default(),
        }
    }

    fn write_to(&self, slot: &mut Value) {
        *slot = json!({
            "recipes": self.recipes,
            "shopping": self.shopping,
            "fridge": self.fridge,
        });
    }

    /// `cookPut` — create or update one recipe, returning the stored record.
    fn put(&mut self, uid: &str, source: &Value) -> ApiResult<Value> {
        let name = cook_text(source.get("name"), COOK_NAME_MAX);
        if name.is_empty() {
            return Err(ApiError::bad("食谱得有个名字"));
        }
        let recipe_id = cook_text(source.get("id"), 40);
        let found = if recipe_id.is_empty() {
            None
        } else {
            self.recipes
                .iter()
                .position(|rec| rec.get("id").and_then(Value::as_str) == Some(recipe_id.as_str()))
        };
        if let Some(idx) = found {
            if self.recipes[idx].get("uid").and_then(Value::as_str) != Some(uid) {
                return Err(ApiError::forbidden("只能编辑自己的食谱"));
            }
        }

        let now = time::now_ms();
        let index = match found {
            Some(idx) => idx,
            None => {
                let mine = self
                    .recipes
                    .iter()
                    .filter(|rec| rec.get("uid").and_then(Value::as_str) == Some(uid))
                    .count();
                if mine >= COOK_MAX_PER_USER {
                    return Err(ApiError::bad("食谱最多 200 份，删掉一些再存吧"));
                }
                let mut rec = Map::new();
                rec.insert("id".to_owned(), json!(cook_id(&self.recipes)));
                rec.insert("uid".to_owned(), json!(uid));
                // Only new copies record the original author; updates cannot
                // re-point an existing recipe at someone else.
                let from_owner = cook_text(source.get("fromOwner"), 40);
                if !from_owner.is_empty() && from_owner != uid {
                    rec.insert("fromOwner".to_owned(), json!(from_owner));
                }
                self.recipes.push(Value::Object(rec));
                self.recipes.len() - 1
            }
        };

        let Some(rec) = self.recipes[index].as_object_mut() else {
            return Err(ApiError::internal("服务器内部错误"));
        };
        rec.insert("name".to_owned(), json!(name));
        let emoji = cook_text(source.get("emoji"), 16);
        rec.insert(
            "emoji".to_owned(),
            json!(if emoji.is_empty() {
                "🍳".to_owned()
            } else {
                emoji
            }),
        );
        rec.insert("tags".to_owned(), cook_tags(source.get("tags")));
        rec.insert(
            "source".to_owned(),
            json!(cook_text(source.get("source"), 500)),
        );
        rec.insert(
            "servings".to_owned(),
            json!(cook_num(source.get("servings"), 0, 99)),
        );
        rec.insert(
            "cuisine".to_owned(),
            json!(cook_pick(COOK_CUISINES, source.get("cuisine"))),
        );
        rec.insert(
            "dishType".to_owned(),
            json!(cook_pick(COOK_DISH_TYPES, source.get("dishType"))),
        );
        // Node always overwrites the cover, even with an empty path.
        rec.insert(
            "cover".to_owned(),
            json!(cook_img_path(source.get("cover"))),
        );
        rec.insert(
            "prepMin".to_owned(),
            json!(cook_num(source.get("prepMin"), 0, 24 * 60)),
        );
        rec.insert(
            "cookMin".to_owned(),
            json!(cook_num(source.get("cookMin"), 0, 24 * 60)),
        );
        rec.insert(
            "calories".to_owned(),
            json!(cook_num(source.get("calories"), 0, 20_000)),
        );
        rec.insert(
            "ingredients".to_owned(),
            cook_ingredients(source.get("ingredients")),
        );
        rec.insert("steps".to_owned(), cook_steps(source.get("steps")));
        rec.insert(
            "note".to_owned(),
            json!(cook_text_multi(source.get("note"), 2000)),
        );
        rec.insert("diary".to_owned(), cook_diary(source.get("diary")));
        rec.insert(
            "visibility".to_owned(),
            json!(
                if source.get("visibility").and_then(Value::as_str) == Some("public") {
                    "public"
                } else {
                    "private"
                }
            ),
        );
        let created = cook_num(source.get("createdAt"), 0, COOK_MAX_TS);
        rec.insert(
            "createdAt".to_owned(),
            json!(if created == 0 { now } else { created }),
        );
        rec.insert("updatedAt".to_owned(), json!(now));

        Ok(Value::Object(rec.clone()))
    }

    /// Remove one owned recipe and return the image URLs that became unused.
    fn delete(&mut self, uid: &str, id: &str) -> ApiResult<Vec<String>> {
        let Some(index) = self
            .recipes
            .iter()
            .position(|rec| rec.get("id").and_then(Value::as_str) == Some(id))
        else {
            return Err(ApiError::not_found("食谱不存在"));
        };
        if self.recipes[index].get("uid").and_then(Value::as_str) != Some(uid) {
            return Err(ApiError::forbidden("只能删除自己的食谱"));
        }
        let gone = self.recipes.remove(index);

        // Images still referenced by another recipe (e.g. a collected copy)
        // must stay on disk, otherwise the other card breaks.
        let mut used: HashSet<String> = HashSet::new();
        for rec in &self.recipes {
            let cover = js_string_or_empty(rec.get("cover"));
            if !cover.is_empty() {
                used.insert(cover);
            }
            if let Some(steps) = rec.get("steps").and_then(Value::as_array) {
                for step in steps {
                    let img = js_string_or_empty(step.get("img"));
                    if !img.is_empty() {
                        used.insert(img);
                    }
                }
            }
        }

        let mut candidates = Vec::new();
        let cover = js_string_or_empty(gone.get("cover"));
        if !cover.is_empty() {
            candidates.push(cover);
        }
        if let Some(steps) = gone.get("steps").and_then(Value::as_array) {
            for step in steps {
                let img = js_string_or_empty(step.get("img"));
                if !img.is_empty() {
                    candidates.push(img);
                }
            }
        }

        let mut orphaned = Vec::new();
        for url in candidates {
            if used.contains(&url) {
                continue;
            }
            if cook_img_file(&url).is_some() {
                orphaned.push(url);
            }
        }
        Ok(orphaned)
    }
}

/* ------------------------------- helpers -------------------------------- */

fn cook_json(body: &Bytes, max: usize, too_large: &str) -> ApiResult<Value> {
    // `JSON.parse('')` throws in Node, so an empty body is a bad request even
    // though the shared helper would hand back `null`.
    if body.is_empty() {
        return Err(ApiError::bad("参数错误"));
    }
    http::json_body(body, max, too_large, "参数错误")
}

fn stored_list(map: &Map<String, Value>, name: &str) -> Value {
    match map.get(name) {
        Some(value) if value.is_array() => value.clone(),
        _ => json!([]),
    }
}

fn updated_at(rec: &Value) -> f64 {
    match rec.get("updatedAt") {
        Some(value) if js_truthy(value) => js_number(Some(value)),
        _ => 0.0,
    }
}

/// `(b.updatedAt || 0) - (a.updatedAt || 0)` — newest first.
fn cmp_updated(a: &Value, b: &Value) -> Ordering {
    let diff = updated_at(b) - updated_at(a);
    if diff.is_nan() || diff == 0.0 {
        Ordering::Equal
    } else if diff > 0.0 {
        Ordering::Greater
    } else {
        Ordering::Less
    }
}

fn cook_id(recipes: &[Value]) -> String {
    for _ in 0..8 {
        let id = auth::new_id();
        let taken = recipes
            .iter()
            .any(|rec| rec.get("id").and_then(Value::as_str) == Some(id.as_str()));
        if !taken {
            return id;
        }
    }
    format!("{}{}", auth::new_id(), base36(time::now_ms()))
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
    String::from_utf8(out).unwrap_or_default()
}

fn cook_tags(value: Option<&Value>) -> Value {
    let mut out: Vec<Value> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    if let Some(items) = value.and_then(Value::as_array) {
        for item in items {
            if out.len() >= COOK_TAGS_MAX {
                break;
            }
            let tag = cook_text(Some(item), COOK_TAG_MAX);
            if tag.is_empty() || !seen.insert(tag.clone()) {
                continue;
            }
            out.push(json!(tag));
        }
    }
    Value::Array(out)
}

fn cook_ingredients(value: Option<&Value>) -> Value {
    let mut out: Vec<Value> = Vec::new();
    if let Some(items) = value.and_then(Value::as_array) {
        for item in items {
            if out.len() >= COOK_ING_MAX {
                break;
            }
            let name = cook_text(item.get("name"), COOK_TEXT_MAX);
            if name.is_empty() {
                continue;
            }
            let group = match item.get("group").and_then(Value::as_str) {
                Some(group) if COOK_ING_GROUPS.contains(&group) => group.to_owned(),
                _ => "main".to_owned(),
            };
            out.push(json!({
                "name": name,
                "amount": cook_text(item.get("amount"), 60),
                "group": group,
            }));
        }
    }
    Value::Array(out)
}

fn cook_img_file(url: &str) -> Option<&str> {
    let rest = url.strip_prefix("/api/img/cook/")?;
    let file = rest.strip_suffix(".jpg")?;
    if file.is_empty()
        || !file
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-')
    {
        return None;
    }
    Some(file)
}

fn cook_img_path(value: Option<&Value>) -> String {
    let raw = js_string_or_empty(value);
    if cook_img_file(&raw).is_some() {
        raw
    } else {
        String::new()
    }
}

fn cook_steps(value: Option<&Value>) -> Value {
    let mut out: Vec<Value> = Vec::new();
    if let Some(items) = value.and_then(Value::as_array) {
        for raw in items {
            if out.len() >= COOK_STEP_MAX {
                break;
            }
            let (text, img, timer) = if raw.is_object() {
                (
                    cook_text_multi(raw.get("text"), COOK_STEP_LEN),
                    cook_img_path(raw.get("img")),
                    cook_num(raw.get("timer"), 0, 600),
                )
            } else {
                (cook_text_multi(Some(raw), COOK_STEP_LEN), String::new(), 0)
            };
            if text.is_empty() && img.is_empty() {
                continue;
            }
            out.push(json!({ "text": text, "img": img, "timer": timer }));
        }
    }
    Value::Array(out)
}

fn cook_pick(list: &[&str], value: Option<&Value>) -> String {
    let picked = cook_text(value, 20);
    if list.contains(&picked.as_str()) {
        picked
    } else {
        String::new()
    }
}

fn cook_diary(value: Option<&Value>) -> Value {
    let mut out: Vec<Value> = Vec::new();
    if let Some(items) = value.and_then(Value::as_array) {
        let start = items.len().saturating_sub(COOK_DIARY_MAX);
        for entry in &items[start..] {
            let tweaks = cook_text(entry.get("tweaks"), COOK_TEXT_MAX);
            let result = cook_text_multi(entry.get("result"), 500);
            if tweaks.is_empty() && result.is_empty() {
                continue;
            }
            let id = fresh_id(cook_text(entry.get("id"), 40));
            let raw_date = js_string(entry.get("date"));
            let date = if valid_day(&raw_date) {
                raw_date
            } else {
                time::day_str()
            };
            let rating = cook_num(entry.get("rating"), 0, 5);
            let ts = cook_num(entry.get("ts"), 0, COOK_MAX_TS);
            out.push(json!({
                "id": id,
                "date": date,
                "tweaks": tweaks,
                "rating": rating,
                "result": result,
                "ts": if ts == 0 { time::now_ms() } else { ts },
            }));
        }
    }
    Value::Array(out)
}

fn cook_shopping_clean(value: Option<&Value>) -> Value {
    let mut out: Vec<Value> = Vec::new();
    if let Some(items) = value.and_then(Value::as_array) {
        for item in items {
            if out.len() >= COOK_SHOP_MAX {
                break;
            }
            let text = cook_text(item.get("text"), 80);
            if text.is_empty() {
                continue;
            }
            out.push(json!({
                "id": fresh_id(cook_text(item.get("id"), 40)),
                "text": text,
                "done": js_truthy_opt(item.get("done")),
            }));
        }
    }
    Value::Array(out)
}

fn cook_fridge_clean(value: Option<&Value>) -> Value {
    let mut out: Vec<Value> = Vec::new();
    if let Some(items) = value.and_then(Value::as_array) {
        for item in items {
            if out.len() >= COOK_FRIDGE_MAX {
                break;
            }
            let name = cook_text(item.get("name"), 40);
            if name.is_empty() {
                continue;
            }
            let raw_unit = js_string_or_empty(item.get("unit"));
            let unit = if COOK_UNITS.contains(&raw_unit.as_str()) {
                raw_unit
            } else {
                "个".to_owned()
            };
            let qty = {
                let qty = cook_text(item.get("qty"), 20);
                if qty.is_empty() {
                    "1".to_owned()
                } else {
                    qty
                }
            };
            out.push(json!({
                "id": fresh_id(cook_text(item.get("id"), 40)),
                "name": name,
                "qty": qty,
                "unit": unit,
                "buyDate": cook_date(item.get("buyDate")),
                "expDate": cook_date(item.get("expDate")),
            }));
        }
    }
    Value::Array(out)
}

fn cook_date(value: Option<&Value>) -> String {
    let raw = js_string(value);
    let trimmed = js_trim(&raw);
    if valid_day(trimmed) {
        trimmed.to_owned()
    } else {
        String::new()
    }
}

fn valid_day(text: &str) -> bool {
    let bytes = text.as_bytes();
    bytes.len() == 10
        && bytes[4] == b'-'
        && bytes[7] == b'-'
        && bytes
            .iter()
            .enumerate()
            .all(|(index, byte)| index == 4 || index == 7 || byte.is_ascii_digit())
}

fn fresh_id(raw: String) -> String {
    if raw.is_empty() {
        auth::new_id()
    } else {
        raw
    }
}

fn cook_common(rec: &Value) -> Map<String, Value> {
    let mut out = Map::new();
    insert_present(&mut out, "id", rec.get("id"));
    insert_present(&mut out, "name", rec.get("name"));
    insert_present(&mut out, "emoji", rec.get("emoji"));
    out.insert("tags".to_owned(), truthy_or(rec.get("tags"), json!([])));
    out.insert(
        "cuisine".to_owned(),
        truthy_or(rec.get("cuisine"), json!("")),
    );
    out.insert(
        "dishType".to_owned(),
        truthy_or(rec.get("dishType"), json!("")),
    );
    out.insert("cover".to_owned(), truthy_or(rec.get("cover"), json!("")));
    out.insert(
        "prepMin".to_owned(),
        truthy_or(rec.get("prepMin"), json!(0)),
    );
    out.insert(
        "cookMin".to_owned(),
        truthy_or(rec.get("cookMin"), json!(0)),
    );
    out.insert(
        "calories".to_owned(),
        truthy_or(rec.get("calories"), json!(0)),
    );
    out.insert("source".to_owned(), truthy_or(rec.get("source"), json!("")));
    out.insert(
        "servings".to_owned(),
        truthy_or(rec.get("servings"), json!(0)),
    );
    out.insert(
        "ingredients".to_owned(),
        truthy_or(rec.get("ingredients"), json!([])),
    );
    out.insert("steps".to_owned(), truthy_or(rec.get("steps"), json!([])));
    out.insert("note".to_owned(), truthy_or(rec.get("note"), json!("")));
    insert_present(&mut out, "createdAt", rec.get("createdAt"));
    insert_present(&mut out, "updatedAt", rec.get("updatedAt"));
    out
}

fn cook_pub_mine(data: &DataStore, rec: &Value) -> Value {
    let mut out = cook_common(rec);
    out.insert("diary".to_owned(), truthy_or(rec.get("diary"), json!([])));
    let author = truthy_or(rec.get("fromOwner"), truthy_or(rec.get("uid"), json!("")));
    out.insert("owner".to_owned(), author.clone());
    out.insert(
        "ownerAv".to_owned(),
        users::avatar_of(data, &js_string(Some(&author))),
    );
    out.insert(
        "fromOwner".to_owned(),
        truthy_or(rec.get("fromOwner"), json!("")),
    );
    // `cookPubMine` exposes visibility; `cookPubSquare` deliberately does not.
    out.insert(
        "visibility".to_owned(),
        json!(
            if rec.get("visibility").and_then(Value::as_str) == Some("public") {
                "public"
            } else {
                "private"
            }
        ),
    );
    Value::Object(out)
}

fn cook_pub_square(data: &DataStore, rec: &Value, me: Option<&str>) -> Value {
    let mut out = cook_common(rec);
    insert_present(&mut out, "owner", rec.get("uid"));
    let uid = js_string_or_empty(rec.get("uid"));
    out.insert("ownerAv".to_owned(), users::avatar_of(data, &uid));
    let mine = me.is_some_and(|name| rec.get("uid").and_then(Value::as_str) == Some(name));
    out.insert("mine".to_owned(), json!(mine));
    let cook_count = count_of(rec.get("diary"));
    out.insert("cookCount".to_owned(), json!(cook_count));
    Value::Object(out)
}

fn count_of(value: Option<&Value>) -> usize {
    value.and_then(Value::as_array).map(Vec::len).unwrap_or(0)
}

fn insert_present(map: &mut Map<String, Value>, key: &str, value: Option<&Value>) {
    if let Some(found) = value {
        map.insert(key.to_owned(), found.clone());
    }
}

fn truthy_or(value: Option<&Value>, fallback: Value) -> Value {
    match value {
        Some(found) if js_truthy(found) => found.clone(),
        _ => fallback,
    }
}

/* --------------------------- JS coercions ------------------------------- */

fn js_string(value: Option<&Value>) -> String {
    match value {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(text)) => text.clone(),
        Some(Value::Bool(flag)) => flag.to_string(),
        Some(Value::Number(number)) => number.to_string(),
        Some(Value::Array(items)) => items
            .iter()
            .map(|item| js_string(Some(item)))
            .collect::<Vec<_>>()
            .join(","),
        Some(Value::Object(_)) => "[object Object]".to_owned(),
    }
}

fn js_string_or_empty(value: Option<&Value>) -> String {
    match value {
        Some(found) if js_truthy(found) => js_string(Some(found)),
        _ => String::new(),
    }
}

fn js_truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(flag) => *flag,
        Value::Number(number) => number.as_f64().is_some_and(|float| float != 0.0),
        Value::String(text) => !text.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

fn js_truthy_opt(value: Option<&Value>) -> bool {
    value.is_some_and(js_truthy)
}

fn js_number(value: Option<&Value>) -> f64 {
    match value {
        None | Some(Value::Null) => 0.0,
        Some(Value::Bool(flag)) => {
            if *flag {
                1.0
            } else {
                0.0
            }
        }
        Some(Value::Number(number)) => number.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(text)) => js_number_from_str(text),
        Some(Value::Array(items)) => match items.len() {
            0 => 0.0,
            1 => js_number(Some(&items[0])),
            _ => f64::NAN,
        },
        Some(Value::Object(_)) => f64::NAN,
    }
}

fn js_number_from_str(raw: &str) -> f64 {
    let text = js_trim(raw);
    if text.is_empty() {
        return 0.0;
    }
    if let Some(hex) = text.strip_prefix("0x").or_else(|| text.strip_prefix("0X")) {
        return i64::from_str_radix(hex, 16)
            .map(|value| value as f64)
            .unwrap_or(f64::NAN);
    }
    let numeric = text
        .bytes()
        .all(|byte| byte.is_ascii_digit() || matches!(byte, b'+' | b'-' | b'.' | b'e' | b'E'));
    if !numeric {
        return f64::NAN;
    }
    text.parse::<f64>().unwrap_or(f64::NAN)
}

fn js_parse_int(value: Option<&Value>) -> Option<f64> {
    let item = value?;
    match item {
        Value::Number(number) => number
            .as_f64()
            .filter(|float| float.is_finite())
            .map(f64::trunc),
        Value::Bool(_) | Value::Null => None,
        other => parse_int_prefix(&js_string(Some(other))),
    }
}

/// `parseInt(String(value), 10)` — leading whitespace, optional sign, digits.
fn parse_int_prefix(raw: &str) -> Option<f64> {
    let text = js_trim(raw);
    let mut chars = text.chars().peekable();
    let mut sign = 1.0;
    if let Some(&first) = chars.peek() {
        if first == '+' || first == '-' {
            if first == '-' {
                sign = -1.0;
            }
            chars.next();
        }
    }
    let mut value = 0.0;
    let mut digits = false;
    for ch in chars {
        match ch.to_digit(10) {
            Some(digit) => {
                value = value * 10.0 + f64::from(digit);
                digits = true;
            }
            None => break,
        }
    }
    if digits {
        Some(sign * value)
    } else {
        None
    }
}

fn cook_num(value: Option<&Value>, min: i64, max: i64) -> i64 {
    match js_parse_int(value) {
        Some(number) => number.clamp(min as f64, max as f64) as i64,
        None => min,
    }
}

fn js_trim(text: &str) -> &str {
    text.trim_matches(|ch: char| ch.is_whitespace() || ch == '\u{feff}')
}

/// `String.prototype.slice(0, max)` counts UTF-16 units, so a surrogate pair
/// at the boundary must be dropped rather than split.
fn slice16(text: &str, max: usize) -> String {
    let mut out = String::with_capacity(text.len().min(max));
    let mut width = 0usize;
    for ch in text.chars() {
        let step = ch.len_utf16();
        if width + step > max {
            break;
        }
        width += step;
        out.push(ch);
    }
    out
}

/// `String(s).replace(/\s+/g, ' ').trim()` — every whitespace run becomes one
/// space and the ends are dropped.
fn collapse_space(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut pending_space = false;
    for ch in raw.chars() {
        if ch.is_whitespace() || ch == '\u{feff}' {
            pending_space = true;
        } else {
            if pending_space && !out.is_empty() {
                out.push(' ');
            }
            pending_space = false;
            out.push(ch);
        }
    }
    out
}

fn cook_text(value: Option<&Value>, max: usize) -> String {
    slice16(&collapse_space(&js_string(value)), max)
}

/// `cookTextMulti` — `\r\n?` → `\n`, horizontal runs → one space, spaces around
/// newlines removed, blank runs capped at one, trim, then slice.
fn cook_text_multi(value: Option<&Value>, max: usize) -> String {
    let raw = js_string(value);
    let mut unified = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\r' {
            if chars.peek() == Some(&'\n') {
                chars.next();
            }
            unified.push('\n');
        } else {
            unified.push(ch);
        }
    }

    let mut collapsed = String::with_capacity(unified.len());
    let mut prev_space = false;
    for ch in unified.chars() {
        if ch == ' ' || ch == '\t' {
            if !prev_space {
                collapsed.push(' ');
            }
            prev_space = true;
        } else {
            collapsed.push(ch);
            prev_space = false;
        }
    }

    let mut lines = String::with_capacity(collapsed.len());
    let mut after_newline = false;
    for ch in collapsed.chars() {
        if after_newline && ch == ' ' {
            continue;
        }
        after_newline = false;
        if ch == '\n' {
            while lines.ends_with(' ') {
                lines.pop();
            }
            after_newline = true;
        }
        lines.push(ch);
    }

    let mut squeezed = String::with_capacity(lines.len());
    let mut newlines = 0usize;
    for ch in lines.chars() {
        if ch == '\n' {
            newlines += 1;
            if newlines <= 2 {
                squeezed.push('\n');
            }
        } else {
            newlines = 0;
            squeezed.push(ch);
        }
    }

    slice16(js_trim(&squeezed), max)
}

#[cfg(test)]
mod tests {

    use axum::{
        body::Body,
        http::{Request, StatusCode},
    };
    use http_body_util::BodyExt;
    use serde_json::Value as Json;
    use tower::ServiceExt;

    use super::*;
    use crate::config::{ApnsConfig, Config};
    use crate::store::DataStore;

    const TOKEN: &str = "aabbccdd00112233aabbccdd00112233";
    const OTHER_TOKEN: &str = "ffeeddcc55443322ffeeddcc55443322";
    const IP: &str = "198.51.100.23";

    struct Fixture {
        app: Router,
        dir: std::path::PathBuf,
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn fixture(tag: &str) -> Option<Fixture> {
        let dir =
            std::env::temp_dir().join(format!("citro-cook-test-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let data = match DataStore::open(&dir) {
            Ok(data) => data,
            Err(_) => return None,
        };
        let exp = time::now_ms() + 3_600_000;
        let sessions = json!({
            "tokens": {
                TOKEN: { "name": "阿厨", "exp": exp },
                OTHER_TOKEN: { "name": "阿吃", "exp": exp },
            }
        });
        if data.put("sessions", sessions).is_err() {
            return None;
        }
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
        let state = AppState::new(cfg, data);
        let app = crate::api::router().with_state(state);
        Some(Fixture { app, dir })
    }

    /// A fixture that fails the test (rather than silently skipping) when the
    /// temp data directory cannot be created.
    fn setup(tag: &str) -> Option<Fixture> {
        let built = fixture(tag);
        assert!(built.is_some(), "temp data dir must be creatable");
        built
    }

    fn request(method: &str, uri: &str, token: Option<&str>, body: String) -> Request<Body> {
        let mut builder = Request::builder()
            .method(method)
            .uri(uri)
            .header("content-type", "application/json")
            .header("x-real-ip", IP);
        if let Some(token) = token {
            builder = builder.header("x-trash-token", token);
        }
        match builder.body(Body::from(body)) {
            Ok(request) => request,
            Err(_) => Request::new(Body::empty()),
        }
    }

    fn post(uri: &str, token: Option<&str>, body: Json) -> Request<Body> {
        request("POST", uri, token, body.to_string())
    }

    fn get(uri: &str, token: Option<&str>) -> Request<Body> {
        request("GET", uri, token, String::new())
    }

    async fn send(app: &Router, request: Request<Body>) -> (StatusCode, Json) {
        let response = match app.clone().oneshot(request).await {
            Ok(response) => response,
            Err(never) => match never {},
        };
        let status = response.status();
        let bytes = match response.into_body().collect().await {
            Ok(collected) => collected.to_bytes(),
            Err(_) => Bytes::new(),
        };
        let value = serde_json::from_slice::<Json>(&bytes).unwrap_or(Json::Null);
        (status, value)
    }

    fn recipe_id_of(body: &Json) -> String {
        body["recipe"]["id"].as_str().unwrap_or_default().to_owned()
    }

    #[tokio::test]
    async fn cook_requires_login() {
        let Some(fx) = setup("auth") else {
            return;
        };
        let (status, body) = send(&fx.app, get("/api/cook", None)).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        assert_eq!(body["err"], "请先登录后再操作");

        let (status, body) = send(
            &fx.app,
            post("/api/cook/recipe", None, json!({"recipe": {"name": "x"}})),
        )
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        assert_eq!(body["err"], "请先登录后再操作");
    }

    #[tokio::test]
    async fn recipe_round_trip() {
        let Some(fx) = setup("recipe") else {
            return;
        };
        let payload = json!({"recipe": {
            "name": "  番茄  炒蛋 ",
            "emoji": "",
            "tags": ["快手", "快手", "家常"],
            "cuisine": "中式",
            "dishType": "不存在的类型",
            "cover": "/api/img/cook/cover1.jpg",
            "prepMin": -5,
            "cookMin": 15,
            "servings": 500,
            "calories": "120",
            "source": "妈妈",
            "ingredients": [
                {"name": "番茄", "amount": "2 个", "group": "main"},
                {"name": "", "amount": "x"},
                {"name": "盐", "group": "season"}
            ],
            "steps": ["先热锅", {"text": "下蛋", "img": "http://evil/x.jpg", "timer": 99}, {"text": "", "img": ""}],
            "note": "  第一行\r\n\r\n\r\n第二行  ",
            "visibility": "public",
            "createdAt": 0
        }});
        let (status, body) = send(&fx.app, post("/api/cook/recipe", Some(TOKEN), payload)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["ok"], true);

        let recipe = &body["recipe"];
        assert_eq!(recipe["name"], "番茄 炒蛋");
        assert_eq!(recipe["emoji"], "🍳");
        assert_eq!(recipe["tags"], json!(["快手", "家常"]));
        assert_eq!(recipe["cuisine"], "中式");
        assert_eq!(recipe["dishType"], "");
        assert_eq!(recipe["cover"], "/api/img/cook/cover1.jpg");
        assert_eq!(recipe["prepMin"], 0);
        assert_eq!(recipe["cookMin"], 15);
        assert_eq!(recipe["servings"], 99);
        assert_eq!(recipe["calories"], 120);
        assert_eq!(recipe["ingredients"].as_array().map(Vec::len), Some(2));
        assert_eq!(recipe["ingredients"][0]["amount"], "2 个");
        assert_eq!(recipe["ingredients"][1]["group"], "season");
        assert_eq!(recipe["steps"].as_array().map(Vec::len), Some(2));
        assert_eq!(recipe["steps"][0]["text"], "先热锅");
        assert_eq!(recipe["steps"][0]["img"], "");
        assert_eq!(recipe["steps"][1]["text"], "下蛋");
        assert_eq!(recipe["steps"][1]["img"], "");
        assert_eq!(recipe["steps"][1]["timer"], 99);
        assert_eq!(recipe["note"], "第一行\n\n第二行");
        assert_eq!(recipe["owner"], "阿厨");
        assert_eq!(recipe["fromOwner"], "");
        assert_eq!(recipe["visibility"], "public");
        assert_eq!(recipe["diary"], json!([]));

        let id = recipe_id_of(&body);
        assert!(!id.is_empty());

        // Editing the same id keeps a single recipe.
        let edited = json!({"recipe": {"id": id, "name": "番茄炒蛋 2", "visibility": "public"}});
        let (status, body) = send(&fx.app, post("/api/cook/recipe", Some(TOKEN), edited)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["recipe"]["name"], "番茄炒蛋 2");
        assert_eq!(body["recipe"]["id"], id);

        let (status, listing) = send(&fx.app, get("/api/cook", Some(TOKEN))).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(listing["recipes"].as_array().map(Vec::len), Some(1));
        assert_eq!(listing["shopping"], json!([]));
        assert_eq!(listing["fridge"], json!([]));

        let (status, other) = send(&fx.app, get("/api/cook", Some(OTHER_TOKEN))).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(other["recipes"].as_array().map(Vec::len), Some(0));

        let (status, square) = send(&fx.app, get("/api/cook/square", Some(OTHER_TOKEN))).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(square["recipes"].as_array().map(Vec::len), Some(1));
        assert_eq!(square["recipes"][0]["mine"], false);
        assert_eq!(square["recipes"][0]["cookCount"], 0);
        assert_eq!(square["recipes"][0]["owner"], "阿厨");
        assert!(square["recipes"][0].get("diary").is_none());
    }

    #[tokio::test]
    async fn recipe_needs_a_name() {
        let Some(fx) = setup("noname") else {
            return;
        };
        let (status, body) = send(
            &fx.app,
            post(
                "/api/cook/recipe",
                Some(TOKEN),
                json!({"recipe": {"name": "   "}}),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["err"], "食谱得有个名字");

        // `JSON.parse('')` throws in Node, so an empty body stays a 400.
        let (status, body) = send(
            &fx.app,
            request("POST", "/api/cook/recipe", Some(TOKEN), String::new()),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["err"], "参数错误");
    }

    #[tokio::test]
    async fn delete_removes_own_images() {
        let Some(fx) = setup("delete") else {
            return;
        };
        let cookimgs = fx.dir.join("cookimgs");
        let _ = std::fs::write(cookimgs.join("coverA.jpg"), b"x");
        let _ = std::fs::write(cookimgs.join("stepA.jpg"), b"x");
        let _ = std::fs::write(cookimgs.join("keepB.jpg"), b"x");

        let mine = json!({"recipe": {
            "name": "A",
            "cover": "/api/img/cook/coverA.jpg",
            "steps": [{"text": "切", "img": "/api/img/cook/stepA.jpg"}]
        }});
        let (status, body) = send(&fx.app, post("/api/cook/recipe", Some(TOKEN), mine)).await;
        assert_eq!(status, StatusCode::OK);
        let id = recipe_id_of(&body);
        assert!(!id.is_empty());

        let theirs = json!({"recipe": {"name": "B", "cover": "/api/img/cook/keepB.jpg"}});
        let (status, _) = send(&fx.app, post("/api/cook/recipe", Some(OTHER_TOKEN), theirs)).await;
        assert_eq!(status, StatusCode::OK);

        let (status, body) = send(
            &fx.app,
            post(
                "/api/cook/recipe/delete",
                Some(OTHER_TOKEN),
                json!({"id": id}),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(body["err"], "只能删除自己的食谱");

        let (status, body) = send(
            &fx.app,
            post(
                "/api/cook/recipe/delete",
                Some(TOKEN),
                json!({"id": "missing"}),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_eq!(body["err"], "食谱不存在");

        let (status, body) = send(
            &fx.app,
            post("/api/cook/recipe/delete", Some(TOKEN), json!({"id": id})),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["ok"], true);
        assert!(!cookimgs.join("coverA.jpg").exists());
        assert!(!cookimgs.join("stepA.jpg").exists());
        assert!(cookimgs.join("keepB.jpg").exists());

        let (_, listing) = send(&fx.app, get("/api/cook", Some(TOKEN))).await;
        assert_eq!(listing["recipes"].as_array().map(Vec::len), Some(0));
    }

    #[tokio::test]
    async fn shopping_and_fridge_caps() {
        let Some(fx) = setup("lists") else {
            return;
        };
        let shopping: Vec<Json> = (0..COOK_SHOP_MAX + 20)
            .map(|index| json!({"text": format!(" 商品 {index} "), "done": index % 2 == 0}))
            .collect();
        let (status, body) = send(
            &fx.app,
            post(
                "/api/cook/shopping",
                Some(TOKEN),
                json!({"shopping": shopping}),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            body["shopping"].as_array().map(Vec::len),
            Some(COOK_SHOP_MAX)
        );
        assert_eq!(body["shopping"][0]["text"], "商品 0");
        assert_eq!(body["shopping"][0]["done"], true);
        assert_eq!(body["shopping"][1]["done"], false);
        assert!(body["shopping"][0]["id"].is_string());

        let mut fridge: Vec<Json> = vec![json!({
            "name": "牛奶",
            "unit": "吨",
            "qty": "2",
            "buyDate": "2024-02-03",
            "expDate": "2024/02/03"
        })];
        fridge.extend(
            (0..COOK_FRIDGE_MAX + 20)
                .map(|index| json!({"name": format!("菜{index}"), "unit": "瓶", "qty": ""})),
        );
        let (status, body) = send(
            &fx.app,
            post("/api/cook/fridge", Some(TOKEN), json!({"fridge": fridge})),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let stored = body["fridge"].as_array().cloned().unwrap_or_default();
        assert_eq!(stored.len(), COOK_FRIDGE_MAX);
        assert_eq!(stored[0]["name"], "牛奶");
        assert_eq!(stored[0]["unit"], "个");
        assert_eq!(stored[0]["qty"], "2");
        assert_eq!(stored[0]["buyDate"], "2024-02-03");
        assert_eq!(stored[0]["expDate"], "");
        assert_eq!(stored[1]["qty"], "1");
        assert_eq!(stored[1]["unit"], "瓶");
        assert_eq!(stored[1]["buyDate"], "");

        let (status, listing) = send(&fx.app, get("/api/cook", Some(TOKEN))).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            listing["shopping"].as_array().map(Vec::len),
            Some(COOK_SHOP_MAX)
        );
        assert_eq!(
            listing["fridge"].as_array().map(Vec::len),
            Some(COOK_FRIDGE_MAX)
        );
        let (_, other) = send(&fx.app, get("/api/cook", Some(OTHER_TOKEN))).await;
        assert_eq!(other["shopping"], json!([]));
        assert_eq!(other["fridge"], json!([]));
    }

    #[tokio::test]
    async fn image_upload() {
        let Some(fx) = setup("img") else {
            return;
        };
        let mut jpeg = vec![0u8; 128];
        jpeg[0] = 0xff;
        jpeg[1] = 0xd8;
        jpeg[2] = 0xff;
        jpeg[3] = 0xe0;
        let encoded = {
            use base64::{engine::general_purpose::STANDARD, Engine as _};
            STANDARD.encode(&jpeg)
        };
        let data_url = format!("data:image/jpeg;base64,{encoded}");
        let (status, body) = send(
            &fx.app,
            post("/api/cook/img", Some(TOKEN), json!({"img": data_url})),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["ok"], true);
        {
            let url = body["url"].as_str().unwrap_or_default();
            assert!(url.starts_with("/api/img/cook/"));
            assert!(url.ends_with(".jpg"));
            let file = url.trim_start_matches("/api/img/cook/");
            assert!(fx.dir.join("cookimgs").join(file).exists());
        }

        let (status, body) = send(
            &fx.app,
            post(
                "/api/cook/img",
                Some(TOKEN),
                json!({"img": "data:image/png;base64,AAAA"}),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["err"], "图片格式不正确");

        let (status, body) = send(
            &fx.app,
            post("/api/cook/img", Some(TOKEN), json!({"img": "nope"})),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["err"], "图片格式不正确");
    }

    #[tokio::test]
    async fn oversized_body_is_rejected() {
        let Some(fx) = setup("big") else {
            return;
        };
        let (status, body) = send(
            &fx.app,
            post(
                "/api/cook/recipe/delete",
                Some(TOKEN),
                json!({"id": "x".repeat(9 * 1024)}),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
        assert_eq!(body["err"], "内容太大了");

        let (status, body) = send(
            &fx.app,
            post("/api/cook/recipe/delete", Some(TOKEN), json!(null)),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_eq!(body["err"], "食谱不存在");
    }

    #[tokio::test]
    async fn recipe_rate_limit() {
        let Some(fx) = setup("limit") else {
            return;
        };
        let mut last = StatusCode::OK;
        for index in 0..60 {
            let payload = json!({"recipe": {"name": format!("菜{index}")}});
            let (status, _) = send(&fx.app, post("/api/cook/recipe", Some(TOKEN), payload)).await;
            last = status;
        }
        assert_eq!(last, StatusCode::OK);
        let (status, body) = send(
            &fx.app,
            post(
                "/api/cook/recipe",
                Some(TOKEN),
                json!({"recipe": {"name": "多"}}),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(body["err"], "操作太频繁，稍后再试");
    }
}
