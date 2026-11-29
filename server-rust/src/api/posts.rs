//! community: posts, comments, likes/hugs, notes, reports.
//!
//! Ported 1:1 from `trash/trash.js` (routes at lines 3630–4117 of the Node
//! source). See `server-rust/CONTRACT.md` for the handler contract; this file
//! is owned by a single agent at a time.
//!
//! Data files: `posts.json` (bare array), `notes.json` (`{notes: [...]}`),
//! `reports.json` (`{items: [...]}`).

use std::{collections::HashMap, path::PathBuf};

use axum::{
    extract::{Path, State},
    response::Response,
    routing::{delete, get, post},
    Router,
};
use bytes::Bytes;
use rand::Rng;
use serde_json::{json, Value};

use crate::{
    api::users,
    auth::{self, Auth},
    error::{ApiError, ApiResult},
    http::{self, ClientIp},
    state::AppState,
    store::UploadKind,
    time, upload,
};

/// How many posts one feed request returns (`FEED_MAX` in Node).
const FEED_MAX: usize = 100;
/// Images allowed on one post (`MAX_IMGS`).
const MAX_IMGS: usize = 3;
/// Images allowed on one comment (`CM_MAX_IMGS` in the client).
const COMMENT_IMGS: usize = 2;
/// Comments allowed on one post (`MAX_COMMENTS`).
const MAX_COMMENTS: usize = 100;
const NOTE_TITLE_MAX: usize = 50;
const NOTE_CONTENT_MAX: usize = 5000;
const NOTE_MAX_PER_USER: usize = 50;
const REPORT_MAX: usize = 5000;
const REPORT_REASONS: [&str; 6] = [
    "垃圾广告",
    "辱骂攻击",
    "色情低俗",
    "违法违规",
    "侵犯隐私",
    "其他",
];
/// Body caps from the Node handlers, in bytes.
const POST_BODY_MAX: usize = 20 * 1024 * 1024;
const IMG_MAX: usize = 5 * 1024 * 1024;
const VOICE_MAX: usize = 3 * 1024 * 1024;
const NOTE_BODY_MAX: usize = 256 * 1024;
const REPORT_BODY_MAX: usize = 16 * 1024;
/// Anonymous nicknames, verbatim from `FRUIT` in `trash.js`.
const FRUIT: [&str; 22] = [
    "破防橘子",
    "沉默柠檬",
    "暴躁椰子",
    "摆烂桃子",
    "心碎草莓",
    "无语西瓜",
    "委屈芒果",
    "躺平菠萝",
    "暴躁猕猴桃",
    "emo蓝莓",
    "裂开柚子",
    "佛系山楂",
    "发癫芭乐",
    "头铁榴莲",
    "emo车厘子",
    "摆烂龙眼",
    "暴躁小番茄",
    "委屈水蜜桃",
    "裂开哈密瓜",
    "躺平火龙果",
    "叹气番石榴",
    "干饭菠萝蜜",
];

/// Routes owned by this module. The lead wires the returned router into
/// `crate::api::router()`.
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/posts", get(list_posts).post(create_post))
        .route("/api/posts/{id}", delete(delete_post))
        .route("/api/posts/{id}/like", post(like_post))
        .route("/api/posts/{id}/hug", post(hug_post))
        .route("/api/posts/{id}/comment", post(comment_post))
        .route("/api/posts/{id}/comments", get(list_comments))
        .route("/api/posts/{id}/comments/{cid}", delete(delete_comment))
        .route("/api/report", post(report))
        .route("/api/notes", get(list_notes).post(create_note))
        .route("/api/notes/{id}", post(update_note).delete(delete_note))
}

/* ---------------- feed and posts ---------------- */

/// `GET /api/posts` — newest 100 posts, annotating the caller's like/hug state.
async fn list_posts(State(state): State<AppState>, auth: Auth) -> ApiResult<Response> {
    let me = auth.name().map(str::to_owned);
    let doc = state.data.get("posts");
    let total = doc.as_array().map(Vec::len).unwrap_or(0);
    let mut posts: Vec<Value> = doc.as_array().cloned().unwrap_or_default();
    posts.sort_by_key(|item| std::cmp::Reverse(int_field(item, "ts")));
    posts.truncate(FEED_MAX);

    let avatars = AvatarBook::load(&state.data);
    let list: Vec<Value> = posts
        .iter()
        .map(|post| pub_post(post, me.as_deref(), &avatars))
        .collect();
    Ok(http::ok(&json!({
        "date": time::day_str(),
        "me": me,
        "count": total,
        "posts": list,
    })))
}

/// `POST /api/posts` — create a post with up to 3 images and one voice clip.
async fn create_post(
    State(state): State<AppState>,
    auth: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    let name = me.name.clone();
    if state.rate.limited(&ip.0, "post", 5, 60_000) {
        return Err(ApiError::too_many("发得太快啦，歇口气"));
    }
    let body = http::json_body(&body, POST_BODY_MAX, "内容太大了", "参数错误")?;

    let text = users::clean_text(&js_string(field(&body, "text")));
    let has_voice = js_truthy(field(&body, "voice"));
    let imgs_in = field(&body, "imgs").and_then(Value::as_array);
    /* Validate emptiness before writing files so no orphans are produced. */
    if text.is_empty() && !imgs_in.is_some_and(|list| !list.is_empty()) && !has_voice {
        return Err(ApiError::bad("内容不能为空"));
    }
    let media = parse_media(&state, &body, MAX_IMGS, "最多上传 3 张图片")?;
    if !media.uploads.is_empty() && !upload::write_uploads(&media.uploads) {
        return Err(ApiError::internal("附件保存失败，请重试"));
    }

    let anon = js_truthy(field(&body, "anon"));
    let post = json!({
        "id": auth::new_id(),
        "uid": name,
        "anon": anon,
        "nick": if anon { random_fruit() } else { name.clone() },
        "text": text,
        "imgs": media.imgs,
        "voice": media.voice,
        "voiceDur": media.voice_dur,
        "likes": 0,
        "hugs": 0,
        "likers": [],
        "huggers": [],
        "comments": [],
        "ts": time::now_ms(),
    });
    let stored = post.clone();
    state.data.update("posts", |doc| {
        if !doc.is_array() {
            *doc = Value::Array(Vec::new());
        }
        if let Some(list) = doc.as_array_mut() {
            list.insert(0, stored.clone());
        }
    })?;

    let avatars = AvatarBook::load(&state.data);
    crate::bot::on_new_post(&state, &name);
    Ok(http::ok(&json!({
        "post": pub_post(&post, Some(&name), &avatars),
    })))
}

/// `POST /api/posts/{id}/like` — toggle a like (also stamps `likeTs`).
async fn like_post(
    State(state): State<AppState>,
    auth: Auth,
    ip: ClientIp,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    let name = me.name.clone();
    if post_ref(&state.data.get("posts"), &id).is_none() {
        return Err(ApiError::not_found("这条吐槽已被清空"));
    }
    if state.rate.limited(&ip.0, "react", 60, 60_000) {
        return Err(ApiError::too_many("操作太频繁"));
    }

    let now = time::now_ms();
    let mut outcome: Option<Value> = None;
    let mut notify: Option<(String, String, bool)> = None;
    state.data.update("posts", |doc| {
        let Some(post) = post_mut(doc, &id) else {
            return;
        };
        let owner = str_field(post, "uid");
        let post_text = str_field(post, "text");
        let mut likers = names(post.get("likers"));
        let liked = !likers.iter().any(|liker| liker == &name);
        let mut likes = int_field(post, "likes");
        if liked {
            likers.push(name.clone());
            likes += 1;
            let mut stamps = post
                .get("likeTs")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            stamps.insert(name.clone(), json!(now));
            set_field(post, "likeTs", Value::Object(stamps));
        } else {
            if let Some(index) = likers.iter().position(|liker| liker == &name) {
                likers.remove(index);
            }
            likes = (likes - 1).max(0);
            if let Some(stamps) = post.get_mut("likeTs").and_then(Value::as_object_mut) {
                stamps.remove(name.as_str());
            }
        }
        set_field(post, "likers", json!(likers));
        set_field(post, "likes", json!(likes));
        outcome = Some(json!({ "id": id, "likes": likes, "liked": liked }));
        notify = Some((owner, post_text, liked));
    })?;

    match outcome {
        Some(payload) => {
            if let Some((owner, post_text, true)) = notify {
                crate::push_delivery::queue(
                    &state,
                    crate::push_delivery::CommunityPush {
                        kind: crate::push_delivery::PushKind::Like,
                        actor: name.clone(),
                        owner,
                        reply_to: None,
                        nick: name,
                        text: String::new(),
                        post_text,
                    },
                );
            }
            Ok(http::ok(&payload))
        }
        None => Err(ApiError::not_found("这条吐槽已被清空")),
    }
}

/// `POST /api/posts/{id}/hug` — toggle a hug.
async fn hug_post(
    State(state): State<AppState>,
    auth: Auth,
    ip: ClientIp,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    let name = me.name.clone();
    if post_ref(&state.data.get("posts"), &id).is_none() {
        return Err(ApiError::not_found("这条吐槽已被清空"));
    }
    if state.rate.limited(&ip.0, "react", 60, 60_000) {
        return Err(ApiError::too_many("操作太频繁"));
    }

    let mut outcome: Option<Value> = None;
    state.data.update("posts", |doc| {
        let Some(post) = post_mut(doc, &id) else {
            return;
        };
        let mut huggers = names(post.get("huggers"));
        let hugged = !huggers.iter().any(|hugger| hugger == &name);
        let mut hugs = int_field(post, "hugs");
        if hugged {
            huggers.push(name.clone());
            hugs += 1;
        } else {
            if let Some(index) = huggers.iter().position(|hugger| hugger == &name) {
                huggers.remove(index);
            }
            hugs = (hugs - 1).max(0);
        }
        set_field(post, "huggers", json!(huggers));
        set_field(post, "hugs", json!(hugs));
        outcome = Some(json!({ "id": id, "hugs": hugs, "hugged": hugged }));
    })?;

    match outcome {
        Some(payload) => Ok(http::ok(&payload)),
        None => Err(ApiError::not_found("这条吐槽已被清空")),
    }
}

/// `POST /api/posts/{id}/comment` — add a comment (text / images / voice / reply).
async fn comment_post(
    State(state): State<AppState>,
    auth: Auth,
    ip: ClientIp,
    Path(id): Path<String>,
    body: Bytes,
) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    let name = me.name.clone();
    let comments_so_far = {
        let doc = state.data.get("posts");
        let Some(post) = post_ref(&doc, &id) else {
            return Err(ApiError::not_found("这条吐槽已被清空"));
        };
        comments_of(post).len()
    };
    /* Node: post lookup, then the rate limit, then the per-post comment cap. */
    if state.rate.limited(&ip.0, "comment", 15, 60_000) {
        return Err(ApiError::too_many("评论太快啦"));
    }
    if comments_so_far >= MAX_COMMENTS {
        return Err(ApiError::bad("这条评论太多啦"));
    }
    let body = http::json_body(&body, POST_BODY_MAX, "内容太大了", "参数错误")?;

    let text = users::clean_text(&js_string(field(&body, "text")));
    let has_voice = js_truthy(field(&body, "voice"));
    let imgs_in = field(&body, "imgs").and_then(Value::as_array);
    if text.is_empty() && !imgs_in.is_some_and(|list| !list.is_empty()) && !has_voice {
        return Err(ApiError::bad("评论不能为空"));
    }
    let media = parse_media(&state, &body, COMMENT_IMGS, "评论最多上传 2 张图片")?;
    if !media.uploads.is_empty() && !upload::write_uploads(&media.uploads) {
        return Err(ApiError::internal("附件保存失败，请重试"));
    }

    /* Resolve the reply target against the live post, after the body await. */
    let doc = state.data.get("posts");
    let Some(current) = post_ref(&doc, &id) else {
        return Err(ApiError::not_found("这条吐槽已被清空"));
    };
    let reply_id = js_string_or_empty(field(&body, "replyId"));
    let mut reply_uid: Option<String> = None;
    let reply = if reply_id.is_empty() {
        Value::Null
    } else {
        comments_of(current)
            .iter()
            .find(|comment| str_field(comment, "id") == reply_id)
            .map(|target| {
                let target_anon = js_truthy(target.get("anon"));
                reply_uid = Some(str_field(target, "uid"));
                json!({
                    "id": str_field(target, "id"),
                    "nick": if target_anon { str_field(target, "nick") } else { str_field(target, "uid") },
                })
            })
            .unwrap_or(Value::Null)
    };

    let owner = str_field(current, "uid");
    let post_text = str_field(current, "text");
    let text_for_push = text.clone();
    let anon = js_truthy(field(&body, "anon"));
    let comment = json!({
        "id": auth::new_id(),
        "uid": name,
        "anon": anon,
        "nick": if anon { random_fruit() } else { name.clone() },
        "reply": reply,
        "text": text,
        "imgs": media.imgs,
        "voice": media.voice,
        "voiceDur": media.voice_dur,
        "ts": time::now_ms(),
    });

    let avatars = AvatarBook::load(&state.data);
    let comment_id = str_field(&comment, "id");
    let comment_nick = str_field(&comment, "nick");
    let mut outcome: Option<Value> = None;
    state.data.update("posts", |doc| {
        let Some(post) = post_mut(doc, &id) else {
            return;
        };
        let count = push_comment(post, comment.clone());
        outcome = Some(json!({
            "id": id,
            "nComments": count,
            "comment": pub_comment(&comment, Some(&name), &avatars),
        }));
    })?;

    match outcome {
        Some(payload) => {
            crate::push_delivery::queue(
                &state,
                crate::push_delivery::CommunityPush {
                    kind: crate::push_delivery::PushKind::Comment,
                    actor: name.clone(),
                    owner,
                    reply_to: reply_uid.clone(),
                    nick: comment_nick,
                    text: text_for_push.clone(),
                    post_text,
                },
            );
            crate::bot::on_new_comment(
                &state,
                &id,
                &comment_id,
                reply_uid.as_deref(),
                &text_for_push,
                &name,
            );
            Ok(http::ok(&payload))
        }
        None => Err(ApiError::not_found("这条吐槽已被清空")),
    }
}

/// `GET /api/posts/{id}/comments` — public comment list (no auth needed).
async fn list_comments(
    State(state): State<AppState>,
    auth: Auth,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let me = auth.name().map(str::to_owned);
    let doc = state.data.get("posts");
    let Some(post) = post_ref(&doc, &id) else {
        return Err(ApiError::not_found("这条吐槽已被清空"));
    };
    let avatars = AvatarBook::load(&state.data);
    let comments: Vec<Value> = comments_of(post)
        .iter()
        .map(|comment| pub_comment(comment, me.as_deref(), &avatars))
        .collect();
    Ok(http::ok(&json!({ "comments": comments })))
}

/// `DELETE /api/posts/{id}/comments/{cid}` — only the comment author may delete.
async fn delete_comment(
    State(state): State<AppState>,
    auth: Auth,
    Path((id, cid)): Path<(String, String)>,
) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    let doc = state.data.get("posts");
    let Some(post) = post_ref(&doc, &id) else {
        return Err(ApiError::not_found("这条吐槽已被清空"));
    };
    let comments = comments_of(post);
    let Some(index) = comments
        .iter()
        .position(|comment| str_field(comment, "id") == cid)
    else {
        return Err(ApiError::not_found("评论不存在"));
    };
    if str_field(&comments[index], "uid") != me.name {
        return Err(ApiError::forbidden("只能删除自己的评论"));
    }
    let doomed = comments[index].clone();

    let mut remaining = 0usize;
    state.data.update("posts", |doc| {
        let Some(post) = post_mut(doc, &id) else {
            return;
        };
        if let Some(list) = post.get_mut("comments").and_then(Value::as_array_mut) {
            if let Some(position) = list
                .iter()
                .position(|comment| str_field(comment, "id") == cid)
            {
                list.remove(position);
            }
            remaining = list.len();
        }
    })?;

    let mut files = Vec::new();
    collect_media(&doomed, &mut files);
    remove_files(&state, files);
    Ok(http::ok(&json!({ "ok": true, "nComments": remaining })))
}

/// `DELETE /api/posts/{id}` — only the author may delete; media is cleaned up.
async fn delete_post(
    State(state): State<AppState>,
    auth: Auth,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    let doc = state.data.get("posts");
    let Some(post) = post_ref(&doc, &id) else {
        return Err(ApiError::not_found("这条吐槽已被清空"));
    };
    if str_field(post, "uid") != me.name {
        return Err(ApiError::forbidden("只能删除自己发布的吐槽"));
    }

    let mut files = Vec::new();
    collect_media(post, &mut files);
    for comment in comments_of(post) {
        collect_media(comment, &mut files);
    }

    state.data.update("posts", |doc| {
        if let Some(list) = doc.as_array_mut() {
            if let Some(index) = list.iter().position(|item| str_field(item, "id") == id) {
                list.remove(index);
            }
        }
    })?;
    remove_files(&state, files);
    Ok(http::ok(&json!({ "ok": true })))
}

/* ---------------- reports ---------------- */

/// `POST /api/report` — community report for posts, comments, recipes and users.
async fn report(
    State(state): State<AppState>,
    auth: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    if state.rate.limited(&ip.0, "report", 10, 60_000) {
        return Err(ApiError::too_many("举报太频繁，请稍后再试"));
    }
    /* Node reads with `readJsonOrEmpty`: oversize or broken bodies degrade to {}. */
    let body = http::json_or_empty(&body, REPORT_BODY_MAX).unwrap_or_else(|_| json!({}));

    let kind = js_string_or_empty(field(&body, "type"));
    let reason = slice_utf16(&js_string_or_empty(field(&body, "reason")), 40);
    let detail = slice_utf16(
        &collapse_ws(&js_string_or_empty(field(&body, "detail"))),
        300,
    );
    if !matches!(kind.as_str(), "post" | "comment" | "recipe" | "user") {
        return Err(ApiError::bad("举报类型不正确"));
    }
    if !REPORT_REASONS.contains(&reason.as_str()) {
        return Err(ApiError::bad("请选择举报原因"));
    }

    let post_id = trim_owned(&js_string_or_empty(field(&body, "postId")));
    let comment_id = trim_owned(&js_string_or_empty(field(&body, "commentId")));
    let recipe_id = slice_utf16(
        &trim_owned(&js_string_or_empty(field(&body, "recipeId"))),
        40,
    );
    let supplied_nick = slice_utf16(
        &trim_owned(&js_string_or_empty(field(&body, "targetNick"))),
        40,
    );

    /* (targetUid, targetNick, targetText) — one value per reported target kind. */
    let (target_uid, target_nick, target_text) = match kind.as_str() {
        "post" | "comment" => {
            let doc = state.data.get("posts");
            let Some(post) = post_ref(&doc, &post_id) else {
                return Err(ApiError::not_found("内容不存在或已被删除"));
            };
            let target = if kind == "post" {
                if str_field(post, "uid") == me.name {
                    return Err(ApiError::bad("不能举报自己的内容"));
                }
                post
            } else {
                let Some(comment) = comments_of(post)
                    .iter()
                    .find(|item| str_field(item, "id") == comment_id)
                else {
                    return Err(ApiError::not_found("评论不存在或已被删除"));
                };
                if str_field(comment, "uid") == me.name {
                    return Err(ApiError::bad("不能举报自己的评论"));
                }
                comment
            };
            let anon = js_truthy(target.get("anon"));
            let uid = if anon {
                Value::Null
            } else {
                json!(str_field(target, "uid"))
            };
            let nick = if anon {
                str_field(target, "nick")
            } else {
                str_field(target, "uid")
            };
            let text = slice_utf16(&js_string_or_empty(target.get("text")), 200);
            (uid, nick, text)
        }
        "recipe" => {
            let cook = state.data.get("cook");
            let Some(recipe) = cook
                .get("recipes")
                .and_then(Value::as_array)
                .and_then(|list| list.iter().find(|item| str_field(item, "id") == recipe_id))
            else {
                return Err(ApiError::not_found("食谱不存在或已取消公开"));
            };
            if recipe.get("visibility").and_then(Value::as_str) != Some("public") {
                return Err(ApiError::not_found("食谱不存在或已取消公开"));
            }
            if str_field(recipe, "uid") == me.name {
                return Err(ApiError::bad("不能举报自己的食谱"));
            }
            let text = slice_utf16(
                &format!(
                    "{} {}",
                    js_string_or_empty(recipe.get("name")),
                    js_string_or_empty(recipe.get("note"))
                ),
                200,
            );
            (
                json!(str_field(recipe, "uid")),
                str_field(recipe, "uid"),
                text,
            )
        }
        _ => {
            if supplied_nick.is_empty() {
                return Err(ApiError::bad("缺少被举报用户"));
            }
            if supplied_nick == me.name {
                return Err(ApiError::bad("不能举报自己"));
            }
            let uid = match users::find_user(&state.data, &supplied_nick) {
                Some(user) => json!(str_field(&user, "name")),
                None => Value::Null,
            };
            (uid, supplied_nick, String::new())
        }
    };

    let now = time::now_ms();
    let duplicate = state
        .data
        .get("reports")
        .get("items")
        .and_then(Value::as_array)
        .is_some_and(|items| {
            items.iter().any(|item| {
                str_field(item, "reporter") == me.name
                    && str_field(item, "type") == kind
                    && same_ref(item.get("postId"), &post_id)
                    && same_ref(item.get("commentId"), &comment_id)
                    && same_ref(item.get("recipeId"), &recipe_id)
                    && str_field(item, "targetNick") == target_nick
                    && now - int_field(item, "ts") < 10 * 60_000
            })
        });
    if duplicate {
        return Ok(http::ok(&json!({ "ok": true, "duplicate": true })));
    }

    let record = json!({
        "id": auth::new_id(),
        "type": kind,
        "reason": reason,
        "detail": detail,
        "postId": opt_string(&post_id),
        "commentId": opt_string(&comment_id),
        "recipeId": opt_string(&recipe_id),
        "targetUid": target_uid,
        "targetNick": target_nick,
        "targetText": target_text,
        "reporter": me.name,
        "ts": now,
        "status": "open",
    });
    state.data.update("reports", |doc| {
        if !doc.is_object() {
            *doc = json!({ "items": [] });
        }
        if let Some(map) = doc.as_object_mut() {
            let items = map.entry("items").or_insert_with(|| json!([]));
            if !items.is_array() {
                *items = json!([]);
            }
            if let Some(list) = items.as_array_mut() {
                list.insert(0, record.clone());
                list.truncate(REPORT_MAX);
            }
        }
    })?;
    Ok(http::ok(&json!({ "ok": true })))
}

/* ---------------- notes ---------------- */

/// `GET /api/notes` — the caller's notes, newest update first.
async fn list_notes(State(state): State<AppState>, auth: Auth) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    let doc = state.data.get("notes");
    let mut list: Vec<Value> = doc
        .get("notes")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    list.retain(|note| str_field(note, "uid") == me.name);
    list.sort_by_key(|item| std::cmp::Reverse(int_field(item, "updated")));
    let notes: Vec<Value> = list.iter().map(|note| pub_note(note, &me.name)).collect();
    Ok(http::ok(&json!({ "notes": notes })))
}

/// `POST /api/notes` — create a note (max 50 per user).
async fn create_note(
    State(state): State<AppState>,
    auth: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    if state.rate.limited(&ip.0, "note", 10, 60_000) {
        return Err(ApiError::too_many("操作太频繁，稍后再试"));
    }
    let body = http::json_body(&body, NOTE_BODY_MAX, "内容太大了", "参数错误")?;
    let (title, content) = note_fields(&body);
    if title.is_empty() && content.is_empty() {
        return Err(ApiError::bad("笔记内容不能为空"));
    }

    let doc = state.data.get("notes");
    let mine = doc
        .get("notes")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter(|note| str_field(note, "uid") == me.name)
                .count()
        })
        .unwrap_or(0);
    if mine >= NOTE_MAX_PER_USER {
        return Err(ApiError::bad(format!(
            "笔记最多 {NOTE_MAX_PER_USER} 条，删掉一些再写吧"
        )));
    }

    let now = time::now_ms();
    let note = json!({
        "id": auth::new_id(),
        "uid": me.name,
        "title": title,
        "content": content,
        "ts": now,
        "updated": now,
    });
    let stored = note.clone();
    state.data.update("notes", |doc| {
        if !doc.is_object() {
            *doc = json!({ "notes": [] });
        }
        if let Some(map) = doc.as_object_mut() {
            let items = map.entry("notes").or_insert_with(|| json!([]));
            if !items.is_array() {
                *items = json!([]);
            }
            if let Some(list) = items.as_array_mut() {
                list.push(stored.clone());
            }
        }
    })?;
    Ok(http::ok(&json!({ "note": pub_note(&note, &me.name) })))
}

/// `POST /api/notes/{id}` — update own note.
async fn update_note(
    State(state): State<AppState>,
    auth: Auth,
    ip: ClientIp,
    Path(id): Path<String>,
    body: Bytes,
) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    let doc = state.data.get("notes");
    let existing = note_ref(&doc, &id);
    let Some(existing) = existing else {
        return Err(ApiError::not_found("笔记不存在"));
    };
    if str_field(existing, "uid") != me.name {
        return Err(ApiError::forbidden("只能操作自己的笔记"));
    }

    if state.rate.limited(&ip.0, "note", 10, 60_000) {
        return Err(ApiError::too_many("操作太频繁，稍后再试"));
    }
    let body = http::json_body(&body, NOTE_BODY_MAX, "内容太大了", "参数错误")?;
    let (title, content) = note_fields(&body);
    if title.is_empty() && content.is_empty() {
        return Err(ApiError::bad("笔记内容不能为空"));
    }

    let now = time::now_ms();
    let mut updated: Option<Value> = None;
    state.data.update("notes", |doc| {
        let Some(list) = doc.get_mut("notes").and_then(Value::as_array_mut) else {
            return;
        };
        let Some(note) = list.iter_mut().find(|note| str_field(note, "id") == id) else {
            return;
        };
        set_field(note, "title", json!(title));
        set_field(note, "content", json!(content));
        set_field(note, "updated", json!(now));
        updated = Some(note.clone());
    })?;

    match updated {
        Some(note) => Ok(http::ok(&json!({ "note": pub_note(&note, &me.name) }))),
        None => Err(ApiError::not_found("笔记不存在")),
    }
}

/// `DELETE /api/notes/{id}` — delete own note.
async fn delete_note(
    State(state): State<AppState>,
    auth: Auth,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    let doc = state.data.get("notes");
    let Some(existing) = note_ref(&doc, &id) else {
        return Err(ApiError::not_found("笔记不存在"));
    };
    if str_field(existing, "uid") != me.name {
        return Err(ApiError::forbidden("只能操作自己的笔记"));
    }
    state.data.update("notes", |doc| {
        if let Some(list) = doc.get_mut("notes").and_then(Value::as_array_mut) {
            if let Some(index) = list.iter().position(|note| str_field(note, "id") == id) {
                list.remove(index);
            }
        }
    })?;
    Ok(http::ok(&json!({ "ok": true })))
}

/* ---------------- shared shapes ---------------- */

/// `pub()` in `trash.js`.
fn pub_post(post: &Value, me: Option<&str>, avatars: &AvatarBook) -> Value {
    let anon = js_truthy(post.get("anon"));
    let uid = str_field(post, "uid");
    let comments: Vec<Value> = comments_of(post)
        .iter()
        .map(|comment| pub_comment(comment, me, avatars))
        .collect();
    json!({
        "id": str_field(post, "id"),
        "anon": anon,
        "nick": if anon { str_field(post, "nick") } else { uid.clone() },
        "mine": me.is_some_and(|name| uid == name),
        "av": if anon { Value::Null } else { avatars.of(&uid) },
        "text": js_string_or_empty(post.get("text")),
        "likes": int_field(post, "likes"),
        "hugs": int_field(post, "hugs"),
        "voice": media_url(post.get("voice")),
        "voiceDur": int_field(post, "voiceDur"),
        "imgs": array_or_empty(post.get("imgs")),
        "liked": me.is_some_and(|name| contains_name(post.get("likers"), name)),
        "hugged": me.is_some_and(|name| contains_name(post.get("huggers"), name)),
        "nComments": comments.len(),
        "comments": comments,
        "ts": int_field(post, "ts"),
    })
}

/// `pubComment()` in `trash.js`.
fn pub_comment(comment: &Value, me: Option<&str>, avatars: &AvatarBook) -> Value {
    let anon = js_truthy(comment.get("anon"));
    let uid = str_field(comment, "uid");
    json!({
        "id": str_field(comment, "id"),
        "anon": anon,
        "nick": if anon { str_field(comment, "nick") } else { uid.clone() },
        "av": if anon { Value::Null } else { avatars.of(&uid) },
        "text": js_string_or_empty(comment.get("text")),
        "replyTo": reply_nick(comment),
        "voice": media_url(comment.get("voice")),
        "voiceDur": int_field(comment, "voiceDur"),
        "imgs": array_or_empty(comment.get("imgs")),
        "mine": me.is_some_and(|name| uid == name),
        "bot": comment.get("bot") == Some(&Value::Bool(true)),
        "ts": int_field(comment, "ts"),
    })
}

/// `pubNote()` in `trash.js`.
fn pub_note(note: &Value, me: &str) -> Value {
    json!({
        "id": str_field(note, "id"),
        "uid": str_field(note, "uid"),
        "title": str_field(note, "title"),
        "content": str_field(note, "content"),
        "ts": int_field(note, "ts"),
        "updated": int_field(note, "updated"),
        "mine": str_field(note, "uid") == me,
    })
}

fn reply_nick(comment: &Value) -> Value {
    match comment
        .get("reply")
        .and_then(|reply| reply.get("nick"))
        .and_then(Value::as_str)
    {
        Some(nick) if !nick.is_empty() => json!(nick),
        _ => Value::Null,
    }
}

/// Batched `users::avatar_of`: one `users` read per response instead of one per post.
struct AvatarBook {
    by_name: HashMap<String, String>,
}

impl AvatarBook {
    fn load(data: &crate::store::DataStore) -> Self {
        let mut by_name = HashMap::new();
        if let Some(list) = data.get("users").get("users").and_then(Value::as_array) {
            for user in list {
                let (Some(name), Some(av)) = (
                    user.get("name").and_then(Value::as_str),
                    user.get("av").and_then(Value::as_str),
                ) else {
                    continue;
                };
                if !av.is_empty() {
                    by_name.insert(name.to_owned(), format!("/api/img/avatars/{av}"));
                }
            }
        }
        Self { by_name }
    }

    fn of(&self, name: &str) -> Value {
        match self.by_name.get(name) {
            Some(url) => json!(url),
            None => Value::Null,
        }
    }
}

/// Parsed uploads for one post/comment body.
#[derive(Default)]
struct Media {
    imgs: Vec<Value>,
    voice: Value,
    voice_dur: i64,
    uploads: Vec<(PathBuf, Vec<u8>)>,
}

/// Validate every image/voice payload before any of them hits the disk.
fn parse_media(
    state: &AppState,
    body: &Value,
    max_imgs: usize,
    too_many_imgs: &str,
) -> ApiResult<Media> {
    let mut media = Media::default();
    if let Some(list) = body.get("imgs").and_then(Value::as_array) {
        if list.len() > max_imgs {
            return Err(ApiError::bad(too_many_imgs));
        }
        for (index, item) in list.iter().enumerate() {
            let Some(bytes) = upload::parse_image_data_url(&js_string(Some(item))) else {
                return Err(ApiError::bad(format!("第 {} 张图片格式不正确", index + 1)));
            };
            if bytes.len() > IMG_MAX {
                return Err(ApiError::bad(format!("第 {} 张图片过大", index + 1)));
            }
            let file = upload::image_name();
            let url = format!("/api/img/posts/{file}");
            media.uploads.push((
                state.data.upload_dir(UploadKind::PostImage).join(file),
                bytes,
            ));
            media.imgs.push(json!(url));
        }
    }
    if js_truthy(body.get("voice")) {
        let Some((bytes, ext)) = upload::parse_audio_data_url(&js_string(body.get("voice"))) else {
            return Err(ApiError::bad("语音格式不正确"));
        };
        if bytes.len() > VOICE_MAX {
            return Err(ApiError::bad("语音太大（超过 3MB）"));
        }
        let duration = voice_duration(body.get("voiceDur"));
        if !(1..=60).contains(&duration) {
            return Err(ApiError::bad("语音时长需在 1-60 秒"));
        }
        let file = upload::voice_name(&ext);
        let url = format!("/api/voice/{file}");
        media
            .uploads
            .push((state.data.upload_dir(UploadKind::Voice).join(file), bytes));
        media.voice_dur = duration;
        media.voice = json!(url);
    }
    Ok(media)
}

/// `Math.round(Number(voiceDur) || 0)`.
fn voice_duration(value: Option<&Value>) -> i64 {
    let number = js_number(value);
    if !number.is_finite() {
        return 0;
    }
    number.round() as i64
}

fn note_fields(body: &Value) -> (String, String) {
    let title = slice_utf16(
        &collapse_ws(&js_string_or_empty(body.get("title"))),
        NOTE_TITLE_MAX,
    );
    let content = slice_utf16(&js_string_or_empty(body.get("content")), NOTE_CONTENT_MAX);
    (title, content)
}

fn collect_media(item: &Value, out: &mut Vec<(UploadKind, String)>) {
    if let Some(list) = item.get("imgs").and_then(Value::as_array) {
        for img in list {
            if let Some(url) = img.as_str() {
                out.push((UploadKind::PostImage, url.to_owned()));
            }
        }
    }
    if let Some(voice) = item.get("voice").and_then(Value::as_str) {
        if !voice.is_empty() {
            out.push((UploadKind::Voice, voice.to_owned()));
        }
    }
}

fn remove_files(state: &AppState, files: Vec<(UploadKind, String)>) {
    for (kind, url) in files {
        users::remove_uploaded(&state.data, kind, &url);
    }
}

/* ---------------- JSON value helpers (JS semantics) ---------------- */

/// `b && b.key`: a non-object body simply has no properties.
fn field<'a>(body: &'a Value, key: &str) -> Option<&'a Value> {
    body.get(key)
}

fn str_field(value: &Value, key: &str) -> String {
    value
        .get(key)
        .and_then(Value::as_str)
        .map(str::to_owned)
        .unwrap_or_default()
}

fn int_field(value: &Value, key: &str) -> i64 {
    match value.get(key) {
        Some(Value::Number(number)) => number
            .as_i64()
            .or_else(|| number.as_f64().map(|float| float as i64))
            .unwrap_or(0),
        Some(Value::String(raw)) => raw.trim().parse().unwrap_or(0),
        _ => 0,
    }
}

fn set_field(value: &mut Value, key: &str, next: Value) {
    if let Some(map) = value.as_object_mut() {
        map.insert(key.to_owned(), next);
    }
}

fn array_or_empty(value: Option<&Value>) -> Value {
    match value.and_then(Value::as_array) {
        Some(list) => Value::Array(list.clone()),
        None => json!([]),
    }
}

/// `p.voice || null`.
fn media_url(value: Option<&Value>) -> Value {
    if js_truthy(value) {
        json!(js_string(value))
    } else {
        Value::Null
    }
}

fn names(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

fn contains_name(value: Option<&Value>, name: &str) -> bool {
    value
        .and_then(Value::as_array)
        .is_some_and(|list| list.iter().any(|item| item.as_str() == Some(name)))
}

fn js_truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(flag)) => *flag,
        Some(Value::Number(number)) => number
            .as_f64()
            .is_some_and(|float| float != 0.0 && !float.is_nan()),
        Some(Value::String(text)) => !text.is_empty(),
        Some(Value::Array(_)) | Some(Value::Object(_)) => true,
    }
}

/// `String(value)` for the shapes a JSON body can carry.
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

/// `String(value || '')`.
fn js_string_or_empty(value: Option<&Value>) -> String {
    if js_truthy(value) {
        js_string(value)
    } else {
        String::new()
    }
}

/// `Number(value)` (NaN for values JS cannot convert).
fn js_number(value: Option<&Value>) -> f64 {
    match value {
        Some(Value::Number(number)) => number.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(text)) => {
            let trimmed = text.trim();
            if trimmed.is_empty() {
                0.0
            } else {
                trimmed.parse::<f64>().unwrap_or(f64::NAN)
            }
        }
        Some(Value::Bool(true)) => 1.0,
        Some(Value::Bool(false)) => 0.0,
        Some(Value::Null) => 0.0,
        Some(Value::Array(items)) => match items.len() {
            0 => 0.0,
            1 => js_number(Some(&items[0])),
            _ => f64::NAN,
        },
        Some(Value::Object(_)) | None => f64::NAN,
    }
}

/// `String.prototype.replace(/\s+/g, ' ').trim()`.
fn collapse_ws(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for token in input.split_whitespace() {
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(token);
    }
    out
}

/// `String.prototype.slice(0, max)` is UTF-16 code units, not chars.
fn slice_utf16(input: &str, max: usize) -> String {
    if input.len() <= max {
        return input.to_owned();
    }
    String::from_utf16_lossy(&input.encode_utf16().take(max).collect::<Vec<u16>>())
}

fn trim_owned(input: &str) -> String {
    input.trim().to_owned()
}

fn opt_string(value: &str) -> Value {
    if value.is_empty() {
        Value::Null
    } else {
        json!(value)
    }
}

/// `r.postId === (postId || null)`.
fn same_ref(stored: Option<&Value>, current: &str) -> bool {
    match stored {
        None | Some(Value::Null) => current.is_empty(),
        Some(Value::String(text)) => text == current,
        _ => false,
    }
}

/* ---------------- store helpers ---------------- */

fn post_ref<'a>(doc: &'a Value, id: &str) -> Option<&'a Value> {
    doc.as_array()?
        .iter()
        .find(|post| post.get("id").and_then(Value::as_str) == Some(id))
}

fn post_mut<'a>(doc: &'a mut Value, id: &str) -> Option<&'a mut Value> {
    doc.as_array_mut()?
        .iter_mut()
        .find(|post| post.get("id").and_then(Value::as_str) == Some(id))
}

fn note_ref<'a>(doc: &'a Value, id: &str) -> Option<&'a Value> {
    doc.get("notes")?
        .as_array()?
        .iter()
        .find(|note| note.get("id").and_then(Value::as_str) == Some(id))
}

fn comments_of(post: &Value) -> &[Value] {
    post.get("comments")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[])
}

fn push_comment(post: &mut Value, comment: Value) -> usize {
    let Some(map) = post.as_object_mut() else {
        return 0;
    };
    let entry = map.entry("comments").or_insert_with(|| json!([]));
    if !entry.is_array() {
        *entry = json!([]);
    }
    match entry.as_array_mut() {
        Some(list) => {
            list.push(comment);
            list.len()
        }
        None => 0,
    }
}

fn random_fruit() -> String {
    let mut rng = rand::thread_rng();
    FRUIT[rng.gen_range(0..FRUIT.len())].to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::Body,
        http::{Request, StatusCode},
    };
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    use crate::{
        config::{ApnsConfig, Config},
        store::DataStore,
    };

    fn temp_state() -> Option<AppState> {
        let dir = std::env::temp_dir().join(format!("citro-posts-{}", auth::new_id()));
        let cfg = Config {
            host: "127.0.0.1".to_owned(),
            port: 0,
            data_dir: dir.clone(),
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
        let store = DataStore::open(&dir).ok()?;
        let expires = time::now_ms() + 3_600_000;
        store
            .put(
                "users",
                json!({ "users": [
                    { "name": "alice", "av": "alice.jpg" },
                    { "name": "bob" }
                ] }),
            )
            .ok()?;
        store.put("posts", json!([])).ok()?;
        store.put("notes", json!({ "notes": [] })).ok()?;
        store.put("reports", json!({ "items": [] })).ok()?;
        store
            .put(
                "sessions",
                json!({ "tokens": {
                    "aa": { "name": "alice", "exp": expires },
                    "bb": { "name": "bob", "exp": expires }
                } }),
            )
            .ok()?;
        Some(AppState::new(cfg, store))
    }

    fn app(state: &AppState) -> Router {
        crate::api::router().with_state(state.clone())
    }

    fn request(method: &str, uri: &str, token: Option<&str>, body: Option<Value>) -> Request<Body> {
        let mut builder = Request::builder().method(method).uri(uri);
        if let Some(token) = token {
            builder = builder.header("cookie", format!("trash_token={token}"));
        }
        match body {
            Some(value) => match builder
                .header("content-type", "application/json")
                .body(Body::from(value.to_string()))
            {
                Ok(request) => request,
                Err(_) => Request::new(Body::empty()),
            },
            None => match builder.body(Body::empty()) {
                Ok(request) => request,
                Err(_) => Request::new(Body::empty()),
            },
        }
    }

    async fn send(app: Router, request: Request<Body>) -> (StatusCode, Value) {
        /* Router::oneshot is infallible; `unwrap_or_else` keeps clippy's unwrap ban happy. */
        let response = app
            .oneshot(request)
            .await
            .unwrap_or_else(|never: std::convert::Infallible| match never {});
        let status = response.status();
        let Ok(collected) = response.into_body().collect().await else {
            return (status, Value::Null);
        };
        (
            status,
            serde_json::from_slice(&collected.to_bytes()).unwrap_or(Value::Null),
        )
    }

    fn seed_posts(state: &AppState) {
        let posts = json!([
            {
                "id": "p1", "uid": "alice", "anon": false, "nick": "alice",
                "text": "first", "imgs": [], "voice": Value::Null, "voiceDur": 0,
                "likes": 0, "hugs": 0, "likers": [], "huggers": [], "comments": [],
                "ts": 1_000
            },
            {
                "id": "p2", "uid": "bob", "anon": false, "nick": "bob",
                "text": "second", "imgs": [], "voice": Value::Null, "voiceDur": 0,
                "likes": 0, "hugs": 0, "likers": [], "huggers": [], "comments": [],
                "ts": 2_000
            }
        ]);
        assert!(state.data.put("posts", posts).is_ok());
    }

    #[tokio::test]
    async fn lists_posts_newest_first() {
        let state = temp_state();
        assert!(state.is_some(), "temporary data directory");
        let Some(state) = state else {
            return;
        };
        seed_posts(&state);

        let (status, body) =
            send(app(&state), request("GET", "/api/posts", Some("aa"), None)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["me"], json!("alice"));
        assert_eq!(body["count"], json!(2));
        assert_eq!(body["posts"][0]["id"], json!("p2"));
        assert_eq!(body["posts"][1]["id"], json!("p1"));
        assert_eq!(body["posts"][1]["av"], json!("/api/img/avatars/alice.jpg"));
        assert_eq!(body["posts"][1]["mine"], json!(true));
        assert_eq!(body["posts"][1]["liked"], json!(false));
        assert!(body["date"].is_string());
    }

    #[tokio::test]
    async fn create_post_requires_auth() {
        let state = temp_state();
        assert!(state.is_some(), "temporary data directory");
        let Some(state) = state else {
            return;
        };

        let (status, body) = send(
            app(&state),
            request("POST", "/api/posts", None, Some(json!({ "text": "hi" }))),
        )
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        assert_eq!(body["err"], json!("请先登录后再操作"));
        assert_eq!(state.data.get("posts").as_array().map(Vec::len), Some(0));
    }

    #[tokio::test]
    async fn create_post_stores_clean_text() {
        let state = temp_state();
        assert!(state.is_some(), "temporary data directory");
        let Some(state) = state else {
            return;
        };

        let (status, body) = send(
            app(&state),
            request(
                "POST",
                "/api/posts",
                Some("aa"),
                Some(json!({ "text": "  hi   there\n\n\n" })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["post"]["text"], json!("hi there"));
        assert_eq!(body["post"]["nick"], json!("alice"));
        assert_eq!(body["post"]["mine"], json!(true));
        assert_eq!(body["post"]["likes"], json!(0));
        assert_eq!(state.data.get("posts").as_array().map(Vec::len), Some(1));

        let (status, body) = send(
            app(&state),
            request(
                "POST",
                "/api/posts",
                Some("aa"),
                Some(json!({ "text": "   " })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["err"], json!("内容不能为空"));
    }

    #[tokio::test]
    async fn delete_post_is_owner_only() {
        let state = temp_state();
        assert!(state.is_some(), "temporary data directory");
        let Some(state) = state else {
            return;
        };
        seed_posts(&state);

        let (status, body) = send(
            app(&state),
            request("DELETE", "/api/posts/p1", Some("bb"), None),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(body["err"], json!("只能删除自己发布的吐槽"));

        let (status, _) = send(app(&state), request("DELETE", "/api/posts/p1", None, None)).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);

        let (status, body) = send(
            app(&state),
            request("DELETE", "/api/posts/p1", Some("aa"), None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["ok"], json!(true));
        assert_eq!(state.data.get("posts").as_array().map(Vec::len), Some(1));
    }

    #[tokio::test]
    async fn like_and_hug_toggle() {
        let state = temp_state();
        assert!(state.is_some(), "temporary data directory");
        let Some(state) = state else {
            return;
        };
        seed_posts(&state);

        let (status, body) = send(
            app(&state),
            request("POST", "/api/posts/p2/like", Some("aa"), None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["liked"], json!(true));
        assert_eq!(body["likes"], json!(1));

        let (_, body) = send(
            app(&state),
            request("POST", "/api/posts/p2/like", Some("aa"), None),
        )
        .await;
        assert_eq!(body["liked"], json!(false));
        assert_eq!(body["likes"], json!(0));

        let (status, body) = send(
            app(&state),
            request("POST", "/api/posts/p2/hug", Some("aa"), None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["hugged"], json!(true));
        assert_eq!(body["hugs"], json!(1));

        let (status, body) = send(
            app(&state),
            request("POST", "/api/posts/missing/like", Some("aa"), None),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_eq!(body["err"], json!("这条吐槽已被清空"));
    }

    #[tokio::test]
    async fn comment_round_trip() {
        let state = temp_state();
        assert!(state.is_some(), "temporary data directory");
        let Some(state) = state else {
            return;
        };
        seed_posts(&state);

        let (status, body) = send(
            app(&state),
            request(
                "POST",
                "/api/posts/p2/comment",
                Some("aa"),
                Some(json!({ "text": "nice" })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["nComments"], json!(1));
        assert_eq!(body["comment"]["text"], json!("nice"));
        assert_eq!(body["comment"]["nick"], json!("alice"));
        assert_eq!(body["comment"]["bot"], json!(false));

        let (status, body) = send(
            app(&state),
            request("GET", "/api/posts/p2/comments", None, None),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let list = body["comments"].as_array().cloned().unwrap_or_default();
        assert_eq!(list.len(), 1);
        let cid = list[0]["id"].as_str().unwrap_or_default().to_owned();

        let (status, body) = send(
            app(&state),
            request(
                "DELETE",
                &format!("/api/posts/p2/comments/{cid}"),
                Some("bb"),
                None,
            ),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(body["err"], json!("只能删除自己的评论"));

        let (status, body) = send(
            app(&state),
            request(
                "DELETE",
                &format!("/api/posts/p2/comments/{cid}"),
                Some("aa"),
                None,
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["ok"], json!(true));
        assert_eq!(body["nComments"], json!(0));
    }

    #[tokio::test]
    async fn notes_are_private_and_validated() {
        let state = temp_state();
        assert!(state.is_some(), "temporary data directory");
        let Some(state) = state else {
            return;
        };

        let (status, body) = send(
            app(&state),
            request(
                "POST",
                "/api/notes",
                Some("aa"),
                Some(json!({ "title": "", "content": "" })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["err"], json!("笔记内容不能为空"));

        let (status, body) = send(
            app(&state),
            request(
                "POST",
                "/api/notes",
                Some("aa"),
                Some(json!({ "title": "  我的   笔记 ", "content": "x" })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["note"]["title"], json!("我的 笔记"));
        assert_eq!(body["note"]["mine"], json!(true));

        let (status, body) =
            send(app(&state), request("GET", "/api/notes", Some("bb"), None)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["notes"].as_array().map(Vec::len), Some(0));

        let (status, body) =
            send(app(&state), request("GET", "/api/notes", Some("aa"), None)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["notes"].as_array().map(Vec::len), Some(1));
    }

    #[tokio::test]
    async fn reports_are_deduplicated() {
        let state = temp_state();
        assert!(state.is_some(), "temporary data directory");
        let Some(state) = state else {
            return;
        };
        seed_posts(&state);

        let body = json!({
            "type": "post", "reason": "垃圾广告", "detail": "  spam\n\nhere  ",
            "postId": "p2"
        });
        let (status, reply) = send(
            app(&state),
            request("POST", "/api/report", Some("aa"), Some(body.clone())),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(reply["ok"], json!(true));
        assert_eq!(
            state
                .data
                .get("reports")
                .get("items")
                .and_then(Value::as_array)
                .map(Vec::len),
            Some(1)
        );
        let stored = state.data.get("reports");
        let items = stored["items"].as_array().cloned().unwrap_or_default();
        assert_eq!(items[0]["detail"], json!("spam here"));
        assert_eq!(items[0]["targetNick"], json!("bob"));

        let (status, reply) = send(
            app(&state),
            request("POST", "/api/report", Some("aa"), Some(body)),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(reply["duplicate"], json!(true));

        let (status, reply) = send(
            app(&state),
            request(
                "POST",
                "/api/report",
                Some("aa"),
                Some(json!({ "type": "post", "reason": "垃圾广告", "postId": "p1" })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(reply["err"], json!("不能举报自己的内容"));
    }
}
