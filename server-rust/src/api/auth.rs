//! Account endpoints: QR login, session, register/login, profile, deletion.
//!
//! Wire behaviour is a 1:1 port of the Node handlers in `trash/trash.js`
//! (lines 3093–3615); messages, status codes and cookie flags must not drift.

use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
};

use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::Response,
    routing::{get, post},
    Router,
};
use bytes::Bytes;
use rand::RngCore;
use serde_json::{json, Value};

use crate::{
    auth::{self, Auth},
    config::SESSION_DAYS,
    error::{ApiError, ApiResult},
    http::{self, ClientIp},
    state::AppState,
    time, upload,
};

use super::users::{self, CICI_NAME};

const QR_TTL_MS: i64 = 5 * 60 * 1000;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/auth/qr/create", post(qr_create))
        .route("/api/auth/qr/confirm", post(qr_confirm))
        .route("/api/auth/qr/poll", post(qr_poll))
        .route("/api/auth/me", get(me))
        .route("/api/auth/register", post(register))
        .route("/api/auth/login", post(login))
        .route("/api/auth/name", post(change_name))
        .route("/api/auth/profile", post(profile))
        .route("/api/auth/logout", post(logout))
        .route("/api/auth/delete", post(delete_account))
        .route("/api/auth/avatar", post(avatar))
}

/* ------------------------------ QR login ------------------------------ */

struct QrLogin {
    exp: i64,
    name: Option<String>,
}

fn qr_store() -> &'static Mutex<HashMap<String, QrLogin>> {
    static STORE: OnceLock<Mutex<HashMap<String, QrLogin>>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(HashMap::new()))
}

async fn qr_create(State(state): State<AppState>, ip: ClientIp) -> ApiResult<Response> {
    if state.rate.limited(&ip.0, "qr", 120, 60_000) {
        return Err(ApiError::too_many("操作太频繁，稍后再试"));
    }
    let now = time::now_ms();
    let mut bytes = [0u8; 24];
    rand::thread_rng().fill_bytes(&mut bytes);
    let id = hex::encode(bytes);
    {
        let Ok(mut store) = qr_store().lock() else {
            return Err(ApiError::internal("服务器内部错误"));
        };
        store.retain(|_, entry| entry.exp >= now);
        store.insert(
            id.clone(),
            QrLogin {
                exp: now + QR_TTL_MS,
                name: None,
            },
        );
    }
    Ok(http::ok(
        &json!({ "id": id, "expiresIn": QR_TTL_MS / 1000 }),
    ))
}

async fn qr_confirm(Auth(me): Auth, body: Bytes) -> ApiResult<Response> {
    let me = me.ok_or_else(|| ApiError::unauthorized("请先登录后再操作"))?;
    let body = http::json_or_empty(&body, 16 * 1024)?;
    let id = js_string(body.get("id"));

    let mut store = qr_store()
        .lock()
        .map_err(|_| ApiError::internal("服务器内部错误"))?;
    let expired = match store.get(&id) {
        None => true,
        Some(entry) => entry.exp < time::now_ms(),
    };
    if expired {
        store.remove(&id);
        return Err(ApiError::bad("二维码已过期，请在电脑端刷新后重试"));
    }
    if let Some(entry) = store.get_mut(&id) {
        entry.name = Some(me.name.clone());
    }
    drop(store);
    Ok(http::ok(&json!({ "ok": true, "name": me.name })))
}

async fn qr_poll(
    State(state): State<AppState>,
    ip: ClientIp,
    headers: HeaderMap,
    body: Bytes,
) -> ApiResult<Response> {
    if state.rate.limited(&ip.0, "qr-poll", 600, 60_000) {
        return Err(ApiError::too_many("操作太频繁，稍后再试"));
    }
    let body = http::json_or_empty(&body, 16 * 1024)?;
    let id = js_string(body.get("id"));

    let confirmed = {
        let mut store = qr_store()
            .lock()
            .map_err(|_| ApiError::internal("服务器内部错误"))?;
        match store.get(&id) {
            None => return Ok(http::ok(&json!({ "status": "expired" }))),
            Some(entry) if entry.exp < time::now_ms() => {
                store.remove(&id);
                return Ok(http::ok(&json!({ "status": "expired" })));
            }
            Some(entry) => match entry.name.clone() {
                None => return Ok(http::ok(&json!({ "status": "pending" }))),
                Some(name) => {
                    store.remove(&id);
                    name
                }
            },
        }
    };

    let Some(user) = users::find_user(&state.data, &confirmed) else {
        return Err(ApiError::bad("账号不存在"));
    };
    let token = start_session(&state, &confirmed)?;
    let payload = json!({
        "status": "confirmed",
        "token": token,
        "user": user_payload(&state, &user),
    });
    Ok(with_cookie(payload, &headers, &token))
}

/* ------------------------------ Session ------------------------------ */

async fn me(State(state): State<AppState>, Auth(session): Auth) -> ApiResult<Response> {
    let user = session
        .as_ref()
        .and_then(|me| users::find_user(&state.data, &me.name));
    let token = session
        .as_ref()
        .map(|me| json!(me.token.clone()))
        .unwrap_or(Value::Null);
    let count = state
        .data
        .get("posts")
        .as_array()
        .map(Vec::len)
        .unwrap_or(0);
    let payload = match (&session, &user) {
        (Some(me), Some(user)) => json!({
            "token": token,
            "user": {
                "name": me.name,
                "av": users::avatar_of(&state.data, &me.name),
                "bday": users::bday_of(Some(user)),
                "profileDone": user.get("profileDone").is_none_or(|v| v != &json!(false)),
                "checkin": users::checkin_status(Some(user)),
            },
            "count": count,
        }),
        _ => json!({ "token": Value::Null, "user": Value::Null, "count": count }),
    };
    Ok(http::ok(&payload))
}

/* ------------------------------ Register / login ------------------------------ */

async fn register(
    State(state): State<AppState>,
    ip: ClientIp,
    headers: HeaderMap,
    body: Bytes,
) -> ApiResult<Response> {
    if state.rate.limited(&ip.0, "auth", 8, 60_000) {
        return Err(ApiError::too_many("尝试太频繁，稍后再试"));
    }
    let body = http::json_or_empty(&body, 16 * 1024)?;
    let password = js_string(body.get("password"));
    let phone: String = js_string(body.get("phone"))
        .chars()
        .filter(char::is_ascii_digit)
        .collect();
    let email = js_string(body.get("email")).trim().to_lowercase();
    let name = js_string(body.get("name")).trim().to_owned();

    if phone.is_empty() && email.is_empty() {
        return Err(ApiError::bad("请填写手机号或邮箱"));
    }
    if !phone.is_empty() && !users::valid_phone(&phone) {
        return Err(ApiError::bad("请填写正确的 11 位手机号"));
    }
    if !email.is_empty() && !users::valid_email(&email) {
        return Err(ApiError::bad("请填写正确的邮箱地址"));
    }
    if !users::valid_name(&name) {
        return Err(ApiError::bad("昵称需 2-16 位，中英文/数字/下划线"));
    }
    if name.starts_with("游客") || name == CICI_NAME {
        return Err(ApiError::bad("该昵称不可用，换一个吧"));
    }
    let pw_len = password.encode_utf16().count();
    if !(6..=32).contains(&pw_len) {
        return Err(ApiError::bad("密码需 6-32 位"));
    }
    if !phone.is_empty() && users::find_user_by_phone(&state.data, &phone).is_some() {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "这个手机号已经注册过啦，直接登录吧",
        ));
    }
    if !email.is_empty() && users::find_user_by_email(&state.data, &email).is_some() {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "这个邮箱已经注册过啦，直接登录吧",
        ));
    }
    if users::find_user(&state.data, &name).is_some() {
        return Err(ApiError::new(StatusCode::CONFLICT, "这个昵称已经被人占啦"));
    }

    let salt = auth::make_salt();
    let hash = auth::hash_password(password, salt.clone()).await?;

    // Re-check after the (slow) hash: a concurrent registration may have won.
    if !phone.is_empty() && users::find_user_by_phone(&state.data, &phone).is_some() {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "这个手机号已经注册过啦，直接登录吧",
        ));
    }
    if !email.is_empty() && users::find_user_by_email(&state.data, &email).is_some() {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "这个邮箱已经注册过啦，直接登录吧",
        ));
    }
    if users::find_user(&state.data, &name).is_some() {
        return Err(ApiError::new(StatusCode::CONFLICT, "这个昵称已经被人占啦"));
    }

    let mut user = json!({
        "name": name,
        "salt": salt,
        "hash": hash,
        "createdAt": time::now_ms(),
        "profileDone": false,
    });
    if !phone.is_empty() {
        user["phone"] = json!(phone);
    }
    if !email.is_empty() {
        user["email"] = json!(email);
    }
    state.data.update("users", |doc| {
        if !doc.is_object() {
            *doc = json!({ "users": [] });
        }
        if let Some(list) = doc.get_mut("users").and_then(Value::as_array_mut) {
            list.push(user.clone());
        }
    })?;

    let token = start_session(&state, &name)?;
    let payload = json!({
        "token": token,
        "user": { "name": name, "av": Value::Null, "bday": Value::Null, "profileDone": false },
    });
    Ok(with_cookie(payload, &headers, &token))
}

async fn login(
    State(state): State<AppState>,
    ip: ClientIp,
    headers: HeaderMap,
    body: Bytes,
) -> ApiResult<Response> {
    if state.rate.limited(&ip.0, "auth", 8, 60_000) {
        return Err(ApiError::too_many("尝试太频繁，稍后再试"));
    }
    let body = http::json_or_empty(&body, 16 * 1024)?;
    let account = first_truthy(&body, &["account", "phone", "email"])
        .trim()
        .to_owned();
    let password = js_string(body.get("password"));

    let user = if users::valid_email(&account) {
        users::find_user_by_email(&state.data, &account.to_lowercase())
    } else {
        let phone: String = account.chars().filter(char::is_ascii_digit).collect();
        if users::valid_phone(&phone) {
            users::find_user_by_phone(&state.data, &phone)
        } else {
            None
        }
    };

    let verified = auth::verify_password(password, user.clone()).await;
    let Some(user) = user.filter(|_| verified) else {
        return Err(ApiError::unauthorized("账号或密码不对"));
    };
    if user.get("bot").is_some_and(|v| v != &json!(false)) {
        return Err(ApiError::forbidden("该账号不可登录"));
    }
    let name = js_string(user.get("name"));
    let token = start_session(&state, &name)?;
    let payload = json!({
        "token": token,
        "user": user_payload(&state, &user),
    });
    Ok(with_cookie(payload, &headers, &token))
}

/* ------------------------------ Profile ------------------------------ */

async fn change_name(
    State(state): State<AppState>,
    Auth(session): Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    let me = session.ok_or_else(|| ApiError::unauthorized("请先登录后再操作"))?;
    if state.rate.limited(&ip.0, "auth", 8, 60_000) {
        return Err(ApiError::too_many("操作太频繁，稍后再试"));
    }
    let body = http::json_or_empty(&body, 16 * 1024)?;
    let name = js_string(body.get("name")).trim().to_owned();
    validate_display_name(&name)?;

    if name == me.name {
        let user = users::find_user(&state.data, &me.name);
        if user
            .as_ref()
            .and_then(|u| u.get("profileDone"))
            .is_some_and(|v| v == &json!(false))
        {
            state.data.update("users", |doc| {
                if let Some(list) = doc.get_mut("users").and_then(Value::as_array_mut) {
                    for item in list {
                        if item.get("name").and_then(Value::as_str) == Some(me.name.as_str()) {
                            item["profileDone"] = json!(true);
                        }
                    }
                }
            })?;
        }
        return Ok(http::ok(&json!({
            "user": {
                "name": me.name,
                "av": users::avatar_of(&state.data, &me.name),
                "bday": users::bday_of(user.as_ref()),
                "profileDone": true,
            }
        })));
    }

    if users::find_user(&state.data, &name).is_some() {
        return Err(ApiError::new(StatusCode::CONFLICT, "这个昵称已经被人占啦"));
    }
    if users::find_user(&state.data, &me.name).is_none() {
        return Err(ApiError::unauthorized("请先登录"));
    }

    users::migrate_identity(&state.data, &me.name, &name)?;
    let user = users::find_user(&state.data, &name);
    Ok(http::ok(&json!({
        "user": {
            "name": name,
            "av": users::avatar_of(&state.data, &name),
            "bday": users::bday_of(user.as_ref()),
            "profileDone": true,
        }
    })))
}

async fn profile(
    State(state): State<AppState>,
    Auth(session): Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    let me = session.ok_or_else(|| ApiError::unauthorized("请先登录后再操作"))?;
    if state.rate.limited(&ip.0, "auth", 12, 60_000) {
        return Err(ApiError::too_many("操作太频繁，稍后再试"));
    }
    let body = http::json_or_empty(&body, 16 * 1024)?;
    let mut name = me.name.clone();
    let mut user =
        users::find_user(&state.data, &name).ok_or_else(|| ApiError::unauthorized("请先登录"))?;

    if let Some(Value::String(raw_name)) = body.get("name") {
        let requested = raw_name.trim();
        if !requested.is_empty() {
            validate_display_name(requested)?;
            if requested != name {
                if users::find_user(&state.data, requested).is_some() {
                    return Err(ApiError::new(StatusCode::CONFLICT, "这个昵称已经被人占啦"));
                }
                users::migrate_identity(&state.data, &name, requested)?;
                name = requested.to_owned();
                user = users::find_user(&state.data, &name)
                    .ok_or_else(|| ApiError::unauthorized("请先登录"))?;
            }
        }
    }

    match body.get("bday") {
        Some(Value::Null) => {
            update_user(&state, &name, |u| {
                if let Some(object) = u.as_object_mut() {
                    object.remove("bday");
                }
            })?;
            user = users::find_user(&state.data, &name).unwrap_or(user);
        }
        Some(bday) if js_truthy(bday) => {
            let month = bday.get("month").and_then(js_int);
            let day = bday.get("day").and_then(js_int);
            let (Some(month), Some(day)) = (month, day) else {
                return Err(ApiError::bad("生日日期不正确"));
            };
            if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
                return Err(ApiError::bad("生日日期不正确"));
            }
            const DIM: [i64; 12] = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
            if day > DIM[(month - 1) as usize] {
                return Err(ApiError::bad(format!("这个月没有 {day} 号")));
            }
            update_user(&state, &name, |u| {
                u["bday"] = json!({ "month": month, "day": day });
            })?;
            user = users::find_user(&state.data, &name).unwrap_or(user);
        }
        _ => {}
    }

    if user.get("profileDone") != Some(&json!(true)) {
        update_user(&state, &name, |u| u["profileDone"] = json!(true))?;
        user = users::find_user(&state.data, &name).unwrap_or(user);
    }

    Ok(http::ok(&json!({
        "user": {
            "name": name,
            "av": users::avatar_of(&state.data, &name),
            "bday": users::bday_of(Some(&user)),
            "profileDone": true,
        }
    })))
}

/* ------------------------------ Logout / delete ------------------------------ */

async fn logout(
    State(state): State<AppState>,
    Auth(session): Auth,
    headers: HeaderMap,
    body: Bytes,
) -> ApiResult<Response> {
    if let Some(me) = session {
        let body = http::json_or_empty(&body, 16 * 1024)?;
        state.data.update("sessions", |doc| {
            if let Some(tokens) = doc.get_mut("tokens").and_then(Value::as_object_mut) {
                tokens.remove(&me.token);
            }
        })?;
        if let Some(token) = body.get("token").map(|v| js_string(Some(v))) {
            remove_push_token(&state, &me.name, &token);
        }
    }
    let mut response = http::ok(&json!({ "ok": true }));
    auth::set_cookie_header(response.headers_mut(), auth::cleared_cookie(&headers));
    Ok(response)
}

async fn delete_account(
    State(state): State<AppState>,
    Auth(session): Auth,
    ip: ClientIp,
    headers: HeaderMap,
    body: Bytes,
) -> ApiResult<Response> {
    let me = session.ok_or_else(|| ApiError::unauthorized("请先登录后再操作"))?;
    if state.rate.limited(&ip.0, "account-delete", 3, 3_600_000) {
        return Err(ApiError::too_many("操作太频繁，请稍后再试"));
    }
    let body = http::json_or_empty(&body, 16 * 1024)?;
    let password = js_string(body.get("password"));
    let user = users::find_user(&state.data, &me.name)
        .ok_or_else(|| ApiError::unauthorized("请先登录"))?;
    if !auth::verify_password(password, Some(user.clone())).await {
        return Err(ApiError::forbidden("密码不正确"));
    }
    let name = me.name.clone();

    if let Some(av) = user.get("av").and_then(Value::as_str) {
        let path = state
            .data
            .upload_dir(crate::store::UploadKind::Avatar)
            .join(av);
        let _ = std::fs::remove_file(path);
    }

    state.data.update("push-devices", |doc| {
        if let Some(devices) = doc.get_mut("devices").and_then(Value::as_object_mut) {
            devices.retain(|_, device| device.get("uid").and_then(Value::as_str) != Some(&name));
        }
    })?;

    let mut deleted = json!({ "posts": 0, "comments": 0, "notes": 0, "recipes": 0, "scores": 0 });

    state.data.update("posts", |doc| {
        let Some(list) = doc.as_array_mut() else {
            return;
        };
        let mut kept = Vec::new();
        let mut posts_deleted = 0u64;
        let mut comments_deleted = 0u64;
        for mut post in std::mem::take(list) {
            if post.get("uid").and_then(Value::as_str) == Some(name.as_str()) {
                remove_media(&state, &post);
                if let Some(comments) = post.get("comments").and_then(Value::as_array) {
                    for comment in comments {
                        remove_media(&state, comment);
                    }
                }
                posts_deleted += 1;
                continue;
            }
            let mut kept_comments = Vec::new();
            if let Some(comments) = post.get("comments").and_then(Value::as_array).cloned() {
                for mut comment in comments {
                    if comment.get("uid").and_then(Value::as_str) == Some(name.as_str()) {
                        remove_media(&state, &comment);
                        comments_deleted += 1;
                    } else {
                        if comment
                            .get("reply")
                            .and_then(|r| r.get("nick"))
                            .and_then(Value::as_str)
                            == Some(name.as_str())
                        {
                            comment["reply"]["nick"] = json!("已注销用户");
                        }
                        kept_comments.push(comment);
                    }
                }
            }
            post["comments"] = Value::Array(kept_comments);
            for field in ["likers", "huggers"] {
                if let Some(list) = post.get_mut(field).and_then(Value::as_array_mut) {
                    list.retain(|v| v.as_str() != Some(name.as_str()));
                    post[if field == "likers" { "likes" } else { "hugs" }] =
                        json!(list.len() as u64);
                }
            }
            if let Some(likes) = post.get_mut("likeTs").and_then(Value::as_object_mut) {
                likes.remove(&name);
            }
            kept.push(post);
        }
        *list = kept;
        deleted["posts"] = json!(posts_deleted);
        deleted["comments"] = json!(comments_deleted);
    })?;

    state.data.update("notes", |doc| {
        let Some(notes) = doc.get_mut("notes").and_then(Value::as_array_mut) else {
            return;
        };
        let before = notes.len();
        notes.retain(|note| note.get("uid").and_then(Value::as_str) != Some(name.as_str()));
        deleted["notes"] = json!(before - notes.len());
    })?;

    state.data.update("cook", |doc| {
        let mut recipes_deleted = 0u64;
        if let Some(recipes) = doc.get_mut("recipes").and_then(Value::as_array_mut) {
            let mut kept = Vec::new();
            for recipe in std::mem::take(recipes) {
                if recipe.get("uid").and_then(Value::as_str) == Some(name.as_str()) {
                    if let Some(cover) = recipe.get("cover").and_then(Value::as_str) {
                        users::remove_uploaded(
                            &state.data,
                            crate::store::UploadKind::CookImage,
                            cover,
                        );
                    }
                    if let Some(steps) = recipe.get("steps").and_then(Value::as_array) {
                        for step in steps {
                            if let Some(img) = step.get("img").and_then(Value::as_str) {
                                users::remove_uploaded(
                                    &state.data,
                                    crate::store::UploadKind::CookImage,
                                    img,
                                );
                            }
                        }
                    }
                    recipes_deleted += 1;
                } else {
                    kept.push(recipe.clone());
                }
            }
            *recipes = kept;
            for recipe in recipes.iter_mut() {
                if recipe.get("fromOwner").and_then(Value::as_str) == Some(name.as_str()) {
                    recipe["fromOwner"] = json!("");
                }
            }
        }
        if let Some(shopping) = doc.get_mut("shopping").and_then(Value::as_object_mut) {
            shopping.remove(&name);
        }
        if let Some(fridge) = doc.get_mut("fridge").and_then(Value::as_object_mut) {
            fridge.remove(&name);
        }
        deleted["recipes"] = json!(recipes_deleted);
    })?;

    state.data.update("games", |doc| {
        let mut removed = 0u64;
        if let Some(board) = doc.as_object_mut() {
            for scores in board.values_mut() {
                if let Some(rows) = scores.as_array_mut() {
                    let before = rows.len();
                    rows.retain(|row| {
                        let guest = row.get("gid").is_some_and(|g| !g.is_null());
                        !(row.get("name").and_then(Value::as_str) == Some(name.as_str()) && !guest)
                    });
                    removed += (before - rows.len()) as u64;
                }
            }
        }
        deleted["scores"] = json!(removed);
    })?;

    state.data.update("notif-read", |doc| {
        if let Some(marks) = doc.get_mut("marks").and_then(Value::as_object_mut) {
            marks.remove(&name);
        }
    })?;

    state.data.update("zodiac-signs", |doc| {
        if let Some(signs) = doc.get_mut("signs").and_then(Value::as_object_mut) {
            signs.remove(&format!("u:{name}"));
        }
    })?;

    let draw_prefix = format!("u:{name}|");
    state.data.update("zodiac-draws", |doc| {
        if let Some(draws) = doc.get_mut("draws").and_then(Value::as_object_mut) {
            draws.retain(|key, _| !key.starts_with(&draw_prefix));
        }
    })?;

    state.data.update("play", |doc| {
        let key = format!("u:{name}");
        if let Some(records) = doc.get_mut("records").and_then(Value::as_array_mut) {
            records
                .retain(|record| record.get("key").and_then(Value::as_str) != Some(key.as_str()));
        }
        if let Some(cooldowns) = doc.get_mut("cooldowns").and_then(Value::as_object_mut) {
            cooldowns.remove(&key);
        }
        if let Some(history) = doc.get_mut("history").and_then(Value::as_object_mut) {
            history.remove(&key);
        }
    })?;

    if let Some(birth) = user.get("birth").filter(|birth| !birth.is_null()) {
        crate::api::astro::forget_interpretations(&state.data, birth)?;
    }

    state.data.update("lantern", |doc| {
        if let Some(days) = doc.get_mut("days").and_then(Value::as_object_mut) {
            for boxed in days.values_mut() {
                if let Some(solves) = boxed.get_mut("solves").and_then(Value::as_object_mut) {
                    for list in solves.values_mut() {
                        if let Some(rows) = list.as_array_mut() {
                            rows.retain(|row| {
                                row.get("name").and_then(Value::as_str) != Some(name.as_str())
                            });
                        }
                    }
                }
                if let Some(emoji) = boxed.get_mut("emoji").and_then(Value::as_object_mut) {
                    emoji.remove(&name);
                }
            }
        }
    })?;

    state.data.update("reports", |doc| {
        let Some(items) = doc.get_mut("items").and_then(Value::as_array_mut) else {
            return;
        };
        items.retain(|item| item.get("reporter").and_then(Value::as_str) != Some(name.as_str()));
        for item in items.iter_mut() {
            if item.get("targetUid").and_then(Value::as_str) == Some(name.as_str()) {
                item["targetUid"] = Value::Null;
                item["targetNick"] = json!("已注销用户");
                item["targetText"] = json!("");
            }
        }
    })?;

    let mut checkins = 0u64;
    let prefix = format!("u:{name}|");
    state.data.update("checkin-days", |doc| {
        if let Some(days) = doc.get_mut("days").and_then(Value::as_object_mut) {
            let before = days.len();
            days.retain(|key, _| !key.starts_with(&prefix));
            checkins = (before - days.len()) as u64;
        }
    })?;
    if checkins > 0 {
        deleted["checkins"] = json!(checkins);
    }

    state.data.update("users", |doc| {
        if let Some(list) = doc.get_mut("users").and_then(Value::as_array_mut) {
            list.retain(|u| u.get("name").and_then(Value::as_str) != Some(name.as_str()));
        }
    })?;
    state.data.update("sessions", |doc| {
        if let Some(tokens) = doc.get_mut("tokens").and_then(Value::as_object_mut) {
            tokens.retain(|_, session| {
                session.get("name").and_then(Value::as_str) != Some(name.as_str())
            });
        }
    })?;

    let mut response = http::ok(&json!({ "ok": true, "deleted": deleted }));
    auth::set_cookie_header(response.headers_mut(), auth::cleared_cookie(&headers));
    Ok(response)
}

/* ------------------------------ Avatar ------------------------------ */

async fn avatar(
    State(state): State<AppState>,
    Auth(session): Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    let me = session.ok_or_else(|| ApiError::unauthorized("请先登录后再操作"))?;
    if state.rate.limited(&ip.0, "avatar", 12, 60_000) {
        return Err(ApiError::too_many("操作太频繁，稍后再试"));
    }
    let body = http::json_body(&body, 8 * 1024 * 1024, "图片太大了", "参数错误")?;
    let bytes = body
        .get("img")
        .map(|v| js_string(Some(v)))
        .and_then(|raw| upload::parse_image_data_url(&raw))
        .ok_or_else(|| ApiError::bad("图片格式不正确"))?;
    if bytes.len() > 2 * 1024 * 1024 {
        return Err(ApiError::bad("头像图片过大"));
    }
    let user = users::find_user(&state.data, &me.name)
        .ok_or_else(|| ApiError::unauthorized("请先登录"))?;

    let file = upload::image_name();
    let dir = state.data.upload_dir(crate::store::UploadKind::Avatar);
    tokio::fs::write(dir.join(&file), &bytes)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, "avatar write failed");
            ApiError::internal("保存失败，请重试")
        })?;
    if let Some(old) = user.get("av").and_then(Value::as_str) {
        let _ = tokio::fs::remove_file(dir.join(old)).await;
    }
    update_user(&state, &me.name, |u| u["av"] = json!(file))?;

    Ok(http::ok(&json!({
        "user": {
            "name": me.name,
            "av": format!("/api/img/avatars/{file}"),
            "bday": users::bday_of(Some(&user)),
            "profileDone": user.get("profileDone").is_none_or(|v| v != &json!(false)),
        }
    })))
}

/* ------------------------------ Helpers ------------------------------ */

fn start_session(state: &AppState, name: &str) -> ApiResult<String> {
    let token = auth::make_token();
    let exp = time::now_ms() + SESSION_DAYS * 86_400_000;
    let entry = json!({ "name": name, "exp": exp });
    let stored = token.clone();
    state.data.update("sessions", |doc| {
        if !doc.is_object() {
            *doc = json!({ "tokens": {} });
        }
        if let Some(tokens) = doc.get_mut("tokens").and_then(Value::as_object_mut) {
            tokens.insert(stored, entry);
        }
    })?;
    Ok(token)
}

fn with_cookie(payload: Value, headers: &HeaderMap, token: &str) -> Response {
    let mut response = http::ok(&payload);
    auth::set_cookie_header(response.headers_mut(), auth::session_cookie(headers, token));
    response
}

fn user_payload(state: &AppState, user: &Value) -> Value {
    let name = js_string(user.get("name"));
    json!({
        "name": name,
        "av": users::avatar_of(&state.data, &name),
        "bday": users::bday_of(Some(user)),
        "profileDone": user.get("profileDone").is_none_or(|v| v != &json!(false)),
    })
}

fn validate_display_name(name: &str) -> ApiResult<()> {
    if !users::valid_name(name) {
        return Err(ApiError::bad("昵称需 2-16 位，中英文/数字/下划线"));
    }
    if name.starts_with("游客") || name == CICI_NAME {
        return Err(ApiError::bad("该昵称不可用，换一个吧"));
    }
    Ok(())
}

fn update_user<F>(state: &AppState, name: &str, mutate: F) -> ApiResult<()>
where
    F: FnOnce(&mut Value),
{
    state.data.update("users", |doc| {
        if let Some(list) = doc.get_mut("users").and_then(Value::as_array_mut) {
            if let Some(user) = list
                .iter_mut()
                .find(|user| user.get("name").and_then(Value::as_str) == Some(name))
            {
                mutate(user);
            }
        }
    })?;
    Ok(())
}

fn remove_media(state: &AppState, item: &Value) {
    if let Some(images) = item.get("imgs").and_then(Value::as_array) {
        for image in images {
            if let Some(url) = image.as_str() {
                users::remove_uploaded(&state.data, crate::store::UploadKind::PostImage, url);
            }
        }
    }
    if let Some(voice) = item.get("voice").and_then(Value::as_str) {
        users::remove_uploaded(&state.data, crate::store::UploadKind::Voice, voice);
    }
}

fn remove_push_token(state: &AppState, uid: &str, token: &str) {
    let value = token.trim().to_lowercase();
    if value.is_empty() {
        return;
    }
    let _ = state.data.update("push-devices", |doc| {
        if let Some(devices) = doc.get_mut("devices").and_then(Value::as_object_mut) {
            if devices
                .get(&value)
                .and_then(|device| device.get("uid"))
                .and_then(Value::as_str)
                == Some(uid)
            {
                devices.remove(&value);
            }
        }
    });
}

/// JS `String(x || '')`.
fn js_string(value: Option<&Value>) -> String {
    match value {
        None | Some(Value::Null) | Some(Value::Bool(false)) => String::new(),
        Some(Value::Number(n)) if n.as_f64() == Some(0.0) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Bool(true)) => "true".to_owned(),
        Some(other) => other.to_string(),
    }
}

fn first_truthy(body: &Value, keys: &[&str]) -> String {
    for key in keys {
        let value = body.get(*key);
        if js_truthy(value.unwrap_or(&Value::Null)) {
            return js_string(value);
        }
    }
    String::new()
}

fn js_truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(flag) => *flag,
        Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

fn js_int(value: &Value) -> Option<i64> {
    match value {
        Value::Number(n) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn js_string_matches_loose_conversion() {
        assert_eq!(js_string(Some(&json!(0))), "");
        assert_eq!(js_string(Some(&json!(null))), "");
        assert_eq!(js_string(Some(&json!("x"))), "x");
        assert_eq!(js_string(Some(&json!(7))), "7");
    }

    #[test]
    fn truthiness_and_ints() {
        assert!(!js_truthy(&json!("")));
        assert!(js_truthy(&json!({})));
        assert_eq!(js_int(&json!("05")), Some(5));
        assert_eq!(js_int(&json!(3.9)), Some(3));
    }
}
