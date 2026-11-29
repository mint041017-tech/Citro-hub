//! card collection: sync, today, draw, grant.
//!
//! Ported 1:1 from `trash/trash.js` (helpers at trash.js:129-182, routes at
//! trash.js:5145-5269). See `server-rust/CONTRACT.md` for the handler contract;
//! this file is owned by a single agent at a time.
//!
//! The card catalogue lives on the client / OBS; the server only stores the
//! account's owned ids, credits and per-day state, and picks the random card so
//! that every client of one account sees the same result.

use axum::{
    extract::State,
    http::{header, HeaderValue, Method, StatusCode},
    response::{IntoResponse, Response},
    routing::any,
    Router,
};
use bytes::Bytes;
use rand::Rng;
use serde_json::{json, Map, Value};

use crate::{
    api::users,
    auth::{Auth, Me},
    error::{ApiError, ApiResult},
    http::{self, ClientIp},
    state::AppState,
    time,
};

/// Node: `limited(ip, 'cards', 80, 60000)`.
const CARDS_SCOPE: &str = "cards";
const CARDS_MAX: usize = 80;
/// Node: `limited(ip, 'cards-grant', 120, 60000)`.
const GRANT_SCOPE: &str = "cards-grant";
const GRANT_MAX: usize = 120;
const WINDOW_MS: i64 = 60_000;
/// `readJsonOrEmpty(req)` without an explicit limit: 16 KB.
const BODY_MAX: usize = 16_384;
/// Every `cardIdList(.., 500)` call in the Node helpers.
const OWNED_MAX: usize = 500;
const LOGIN_MSG: &str = "请先登录后再操作";
const NO_USER_MSG: &str = "账号不存在";
const TOO_MANY_MSG: &str = "操作太频繁";

/// Routes owned by this module. The lead wires the returned router into
/// `crate::api::router()`.
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/cards/sync", any(sync))
        .route("/api/cards/today", any(today))
        .route("/api/cards/draw", any(draw))
        .route("/api/cards/grant", any(grant))
}

/* ------------------------------- handlers ------------------------------- */

/// `POST /api/cards/sync` — merge a client's owned ids (and, on first install,
/// its credits / daily counters) into the account.
async fn sync(
    State(state): State<AppState>,
    Auth(session): Auth,
    ip: ClientIp,
    method: Method,
    body: Bytes,
) -> ApiResult<Response> {
    if method != Method::POST {
        return Ok(not_found());
    }
    let me = require(&session)?;
    if state.rate.limited(&ip.0, CARDS_SCOPE, CARDS_MAX, WINDOW_MS) {
        return Err(ApiError::too_many(TOO_MANY_MSG));
    }
    let user = find_user(&state, me)?;
    let body = read_json_or_empty(&body, BODY_MAX);
    let day = time::day_str();
    let mut cards = cards_of(&user);
    let migrate = body.get("migrate") == Some(&Value::Bool(true));

    let mut merged = card_id_list(cards.get("owned"), OWNED_MAX);
    for id in card_id_list(body.get("owned"), OWNED_MAX) {
        if !merged.iter().any(|seen| seen == &id) {
            merged.push(id);
        }
    }
    merged.truncate(OWNED_MAX);
    cards.insert("owned".to_owned(), json!(merged));

    /* Credits are merged only on the first migration; afterwards the server wins
    so an old device cannot push already-spent credits back up. */
    if migrate {
        let mine = js_parse_int(cards.get("credits")).min(999);
        let theirs = js_parse_int(body.get("credits")).min(999);
        cards.insert("credits".to_owned(), json!(mine.max(theirs)));
    }

    /* Today's card is first-come-first-served; rerolls only happen in
    /api/cards/today, never here. */
    let keeps_today =
        is_day(cards.get("todayDate"), &day) && card_id_valid(&js_string(cards.get("todayCard")));
    if !keeps_today {
        let incoming = js_string(body.get("today"));
        let incoming = incoming.trim();
        if card_id_valid(incoming) {
            cards.insert("todayDate".to_owned(), Value::String(day.clone()));
            cards.insert("todayCard".to_owned(), Value::String(incoming.to_owned()));
            card_add_owned(&mut cards, incoming);
        }
    }

    if migrate {
        let rounds = game_counter(cards.get("gameDate"), &day, cards.get("gameRounds"))
            .max(js_parse_int(body.get("gameRounds")).min(1_000_000));
        let draws = game_counter(cards.get("gameDate"), &day, cards.get("gameDraws"))
            .max(js_parse_int(body.get("gameDraws")).min(1_000_000));
        cards.insert("gameDate".to_owned(), Value::String(day.clone()));
        cards.insert("gameRounds".to_owned(), json!(rounds));
        cards.insert("gameDraws".to_owned(), json!(draws));
        for (flag, key) in [
            ("post", "postDate"),
            ("recipe", "recipeDate"),
            ("chat", "chatDate"),
        ] {
            if body.get("flags").and_then(|flags| flags.get(flag)) == Some(&Value::Bool(true)) {
                cards.insert(key.to_owned(), Value::String(day.clone()));
            }
        }
    }

    set_cards(&state, &me.name, &cards)?;
    Ok(http::ok(
        &json!({ "ok": true, "state": card_state(&cards) }),
    ))
}

/// `POST /api/cards/today` — today's card, drawn once per day unless rerolled.
async fn today(
    State(state): State<AppState>,
    Auth(session): Auth,
    ip: ClientIp,
    method: Method,
    body: Bytes,
) -> ApiResult<Response> {
    if method != Method::POST {
        return Ok(not_found());
    }
    let me = require(&session)?;
    if state.rate.limited(&ip.0, CARDS_SCOPE, CARDS_MAX, WINDOW_MS) {
        return Err(ApiError::too_many(TOO_MANY_MSG));
    }
    let user = find_user(&state, me)?;
    let body = read_json_or_empty(&body, BODY_MAX);
    let candidates = card_id_list(body.get("candidates"), OWNED_MAX);
    if candidates.is_empty() {
        return Err(ApiError::bad("卡面目录为空"));
    }
    let day = time::day_str();
    let mut cards = cards_of(&user);
    let current = if is_day(cards.get("todayDate"), &day) {
        let card = js_string(cards.get("todayCard"));
        if card_id_valid(&card) {
            Some(card)
        } else {
            None
        }
    } else {
        None
    };
    let reroll = body.get("reroll") == Some(&Value::Bool(true));
    if let Some(current) = current.as_deref() {
        if !reroll {
            return Ok(http::ok(&json!({
                "ok": true,
                "card": current,
                "state": card_state(&cards),
            })));
        }
    }
    let owned = card_id_list(cards.get("owned"), OWNED_MAX);
    let exclude = if reroll { current.as_deref() } else { None };
    let chosen =
        card_pick(&candidates, &owned, exclude).ok_or_else(|| ApiError::bad("没有可抽的卡面"))?;
    cards.insert("todayDate".to_owned(), Value::String(day));
    cards.insert("todayCard".to_owned(), Value::String(chosen.clone()));
    card_add_owned(&mut cards, &chosen);
    set_cards(&state, &me.name, &cards)?;
    Ok(http::ok(&json!({
        "ok": true,
        "card": chosen,
        "state": card_state(&cards),
    })))
}

/// `POST /api/cards/draw` — spend one credit on a random unowned card.
async fn draw(
    State(state): State<AppState>,
    Auth(session): Auth,
    ip: ClientIp,
    method: Method,
    body: Bytes,
) -> ApiResult<Response> {
    if method != Method::POST {
        return Ok(not_found());
    }
    let me = require(&session)?;
    if state.rate.limited(&ip.0, CARDS_SCOPE, CARDS_MAX, WINDOW_MS) {
        return Err(ApiError::too_many(TOO_MANY_MSG));
    }
    let user = find_user(&state, me)?;
    let body = read_json_or_empty(&body, BODY_MAX);
    let candidates = card_id_list(body.get("candidates"), OWNED_MAX);
    if candidates.is_empty() {
        return Err(ApiError::bad("卡面目录为空"));
    }
    let mut cards = cards_of(&user);
    let before = card_state(&cards);
    let credits = before.get("credits").and_then(Value::as_i64).unwrap_or(0);
    if credits <= 0 {
        return Err(ApiError::bad("还没有抽卡机会"));
    }
    let owned = card_id_list(cards.get("owned"), OWNED_MAX);
    let chosen =
        card_pick(&candidates, &owned, None).ok_or_else(|| ApiError::bad("没有可抽的卡面"))?;
    cards.insert("credits".to_owned(), json!(credits - 1));
    card_add_owned(&mut cards, &chosen);
    set_cards(&state, &me.name, &cards)?;
    Ok(http::ok(&json!({
        "ok": true,
        "card": chosen,
        "state": card_state(&cards),
    })))
}

/// `POST /api/cards/grant` — grant a credit for a gameplay / daily action.
async fn grant(
    State(state): State<AppState>,
    Auth(session): Auth,
    ip: ClientIp,
    method: Method,
    body: Bytes,
) -> ApiResult<Response> {
    if method != Method::POST {
        return Ok(not_found());
    }
    let me = require(&session)?;
    if state.rate.limited(&ip.0, GRANT_SCOPE, GRANT_MAX, WINDOW_MS) {
        return Err(ApiError::too_many(TOO_MANY_MSG));
    }
    let user = find_user(&state, me)?;
    let body = read_json_or_empty(&body, BODY_MAX);
    let source = js_string(body.get("source"));
    let day = time::day_str();
    let mut cards = cards_of(&user);
    let mut granted = false;

    if source == "gameRound" {
        let mut rounds = game_counter(cards.get("gameDate"), &day, cards.get("gameRounds"));
        let mut draws = game_counter(cards.get("gameDate"), &day, cards.get("gameDraws"));
        rounds = rounds.saturating_add(1).min(1_000_000);
        /* Every 7th finished round earns a credit, at most twice a day. */
        if rounds % 7 == 0 && draws < 2 {
            draws += 1;
            let credits = bump_credits(&cards);
            cards.insert("credits".to_owned(), json!(credits));
            granted = true;
        }
        cards.insert("gameDate".to_owned(), Value::String(day.clone()));
        cards.insert("gameRounds".to_owned(), json!(rounds));
        cards.insert("gameDraws".to_owned(), json!(draws));
    } else if matches!(source.as_str(), "post" | "recipe" | "chat") {
        let key = format!("{source}Date");
        if !is_day(cards.get(&key), &day) {
            cards.insert(key, Value::String(day.clone()));
            let credits = bump_credits(&cards);
            cards.insert("credits".to_owned(), json!(credits));
            granted = true;
        }
    } else {
        return Err(ApiError::bad("未知的抽卡机会来源"));
    }

    set_cards(&state, &me.name, &cards)?;
    Ok(http::ok(&json!({
        "ok": true,
        "granted": granted,
        "state": card_state(&cards),
    })))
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

/// `u.cards` when it is a plain object, otherwise a fresh `{}` (`cardEnsure`).
fn cards_of(user: &Value) -> Map<String, Value> {
    match user.get("cards") {
        Some(Value::Object(map)) => map.clone(),
        _ => Map::new(),
    }
}

fn set_cards(state: &AppState, name: &str, cards: &Map<String, Value>) -> ApiResult<()> {
    let value = Value::Object(cards.clone());
    state.data.update("users", |doc| {
        if let Some(list) = doc.get_mut("users").and_then(Value::as_array_mut) {
            if let Some(user) = list
                .iter_mut()
                .find(|user| user.get("name").and_then(Value::as_str) == Some(name))
            {
                if let Some(map) = user.as_object_mut() {
                    map.insert("cards".to_owned(), value.clone());
                }
            }
        }
    })?;
    Ok(())
}

/// `cardState(u)` for the stored `cards` object.
fn card_state(cards: &Map<String, Value>) -> Value {
    let day = time::day_str();
    let today_card = if is_day(cards.get("todayDate"), &day) {
        let card = js_string(cards.get("todayCard"));
        if card_id_valid(&card) {
            Value::String(card)
        } else {
            Value::Null
        }
    } else {
        Value::Null
    };
    let rounds = game_counter(cards.get("gameDate"), &day, cards.get("gameRounds"));
    let draws = game_counter(cards.get("gameDate"), &day, cards.get("gameDraws"));
    json!({
        "date": day,
        "owned": card_id_list(cards.get("owned"), OWNED_MAX),
        "credits": js_parse_int(cards.get("credits")).clamp(0, 999),
        "today": today_card,
        "gameRounds": rounds,
        "gameDraws": draws,
        "flags": {
            "post": is_day(cards.get("postDate"), &day),
            "recipe": is_day(cards.get("recipeDate"), &day),
            "chat": is_day(cards.get("chatDate"), &day),
        },
    })
}

/// `c.gameDate === d ? Math.max(0, parseInt(c.x, 10) || 0) : 0`.
fn game_counter(game_date: Option<&Value>, day: &str, value: Option<&Value>) -> i64 {
    if is_day(game_date, day) {
        js_parse_int(value).max(0)
    } else {
        0
    }
}

/// `Math.min(999, Math.max(0, parseInt(c.credits, 10) || 0) + 1)`.
fn bump_credits(cards: &Map<String, Value>) -> i64 {
    js_parse_int(cards.get("credits"))
        .max(0)
        .saturating_add(1)
        .min(999)
}

/// `cardIdList(value, max)`.
fn card_id_list(value: Option<&Value>, max: usize) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let Some(Value::Array(items)) = value else {
        return out;
    };
    for raw in items {
        if out.len() >= max {
            break;
        }
        let id = js_string(Some(raw));
        let id = id.trim();
        if !card_id_valid(id) || out.iter().any(|seen| seen == id) {
            continue;
        }
        out.push(id.to_owned());
    }
    out
}

/// `cardAddOwned(c, id)`.
fn card_add_owned(cards: &mut Map<String, Value>, id: &str) {
    let mut owned = card_id_list(cards.get("owned"), OWNED_MAX);
    if !owned.iter().any(|seen| seen == id) && owned.len() < OWNED_MAX {
        owned.push(id.to_owned());
    }
    cards.insert("owned".to_owned(), json!(owned));
}

/// `cardPick(candidates, owned, exclude)`: prefer unowned cards, fall back to
/// any card that is not the excluded one.
fn card_pick(candidates: &[String], owned: &[String], exclude: Option<&str>) -> Option<String> {
    let keep = |id: &&String| Some(id.as_str()) != exclude;
    let fresh: Vec<&String> = candidates
        .iter()
        .filter(|id| !owned.iter().any(|seen| seen == id.as_str()) && keep(id))
        .collect();
    let pool: Vec<&String> = if fresh.is_empty() {
        candidates.iter().filter(keep).collect()
    } else {
        fresh
    };
    if pool.is_empty() {
        return None;
    }
    let index = rand::thread_rng().gen_range(0..pool.len());
    pool.get(index).map(|id| id.to_string())
}

/// `CARD_ID_RE = /^[\p{L}\p{N}_-]{1,20}\/\d{1,6}$/u`.
fn card_id_valid(id: &str) -> bool {
    let Some((group, number)) = id.split_once('/') else {
        return false;
    };
    let letters = group.chars().count();
    if letters == 0 || letters > 20 {
        return false;
    }
    if !group
        .chars()
        .all(|c| c.is_alphanumeric() || c == '_' || c == '-')
    {
        return false;
    }
    !number.is_empty() && number.len() <= 6 && number.bytes().all(|b| b.is_ascii_digit())
}

/// `c.todayDate === d` style comparison (strict equality with the day string).
fn is_day(value: Option<&Value>, day: &str) -> bool {
    value.and_then(Value::as_str) == Some(day)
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

/// `parseInt(value, 10) || 0`.
fn js_parse_int(value: Option<&Value>) -> i64 {
    match value {
        Some(Value::Number(number)) => number
            .as_i64()
            .or_else(|| {
                number
                    .as_f64()
                    .filter(|float| float.is_finite())
                    .map(|float| float.trunc() as i64)
            })
            .unwrap_or(0),
        Some(Value::String(text)) => parse_int_prefix(text),
        _ => 0,
    }
}

fn parse_int_prefix(raw: &str) -> i64 {
    let trimmed = raw.trim_start();
    let (sign, digits) = match trimmed.strip_prefix('-') {
        Some(rest) => (-1_i64, rest),
        None => (1_i64, trimmed.strip_prefix('+').unwrap_or(trimmed)),
    };
    let mut value: i64 = 0;
    let mut found = false;
    for ch in digits.chars() {
        let Some(digit) = ch.to_digit(10) else {
            break;
        };
        found = true;
        value = value.saturating_mul(10).saturating_add(i64::from(digit));
    }
    if found {
        sign.saturating_mul(value)
    } else {
        0
    }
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
            let dir =
                std::env::temp_dir().join(format!("citro-cards-{}-{tag}", std::process::id()));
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

        fn set_cards(&self, cards: Value) -> Result<(), String> {
            let stored = cards;
            self.state
                .data
                .update("users", |doc| {
                    let user =
                        doc.get_mut("users")
                            .and_then(Value::as_array_mut)
                            .and_then(|list| {
                                list.iter_mut().find(|user| {
                                    user.get("name").and_then(Value::as_str) == Some(USER)
                                })
                            });
                    if let Some(user) = user.and_then(Value::as_object_mut) {
                        user.insert("cards".to_owned(), stored.clone());
                    }
                })
                .map(|_| ())
                .map_err(|err| err.to_string())
        }

        async fn send(
            &self,
            method: Method,
            path: &str,
            token: Option<&str>,
            body: Option<Value>,
        ) -> Result<Resp, String> {
            let mut builder = Request::builder().method(method).uri(path);
            if let Some(token) = token {
                builder = builder.header("cookie", format!("trash_token={token}"));
            }
            let body = match body {
                Some(value) => {
                    builder = builder.header("content-type", "application/json");
                    Body::from(value.to_string())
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
    }

    impl Drop for Ctx {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    #[tokio::test]
    async fn sync_requires_login() -> Result<(), String> {
        let ctx = Ctx::new("sync-401")?;
        let resp = ctx
            .send(Method::POST, "/api/cards/sync", None, Some(json!({})))
            .await?;
        assert_eq!(resp.status, StatusCode::UNAUTHORIZED);
        assert_eq!(resp.json["err"], "请先登录后再操作");
        Ok(())
    }

    #[tokio::test]
    async fn sync_merges_owned_and_migrates_state() -> Result<(), String> {
        let ctx = Ctx::new("sync-merge")?;
        ctx.set_cards(json!({ "owned": ["a/1"], "credits": 1 }))?;
        let today = time::day_str();
        let resp = ctx
            .send(
                Method::POST,
                "/api/cards/sync",
                Some(TOKEN),
                Some(json!({
                    "migrate": true,
                    "owned": ["b/2", "a/1", "b/2", "not-an-id"],
                    "credits": 4,
                    "today": "c/3",
                    "gameRounds": 6,
                    "gameDraws": 1,
                    "flags": { "post": true, "chat": "yes" },
                })),
            )
            .await?;
        assert_eq!(resp.status, StatusCode::OK);
        /* The incoming `today` card is adopted (there was none for today yet)
        and joins the owned list, exactly like `cardAddOwned` in Node. */
        assert_eq!(resp.json["state"]["owned"], json!(["a/1", "b/2", "c/3"]));
        assert_eq!(resp.json["state"]["credits"], 4);
        assert_eq!(resp.json["state"]["today"], "c/3");
        assert_eq!(resp.json["state"]["date"], json!(today));
        assert_eq!(resp.json["state"]["gameRounds"], 6);
        assert_eq!(resp.json["state"]["gameDraws"], 1);
        assert_eq!(resp.json["state"]["flags"]["post"], true);
        assert_eq!(resp.json["state"]["flags"]["chat"], false);
        Ok(())
    }

    #[tokio::test]
    async fn today_keeps_card_until_reroll() -> Result<(), String> {
        let ctx = Ctx::new("today")?;
        let today = time::day_str();
        ctx.set_cards(json!({
            "todayDate": today,
            "todayCard": "a/1",
            "owned": ["a/1"],
        }))?;
        let kept = ctx
            .send(
                Method::POST,
                "/api/cards/today",
                Some(TOKEN),
                Some(json!({ "candidates": ["b/2"] })),
            )
            .await?;
        assert_eq!(kept.status, StatusCode::OK);
        assert_eq!(kept.json["card"], "a/1");

        let rerolled = ctx
            .send(
                Method::POST,
                "/api/cards/today",
                Some(TOKEN),
                Some(json!({ "candidates": ["a/1", "b/2"], "reroll": true })),
            )
            .await?;
        assert_eq!(rerolled.status, StatusCode::OK);
        assert_eq!(rerolled.json["card"], "b/2");
        assert_eq!(rerolled.json["state"]["today"], "b/2");
        assert_eq!(rerolled.json["state"]["owned"], json!(["a/1", "b/2"]));
        Ok(())
    }

    #[tokio::test]
    async fn today_rejects_empty_catalogue() -> Result<(), String> {
        let ctx = Ctx::new("today-empty")?;
        let resp = ctx
            .send(
                Method::POST,
                "/api/cards/today",
                Some(TOKEN),
                Some(json!({ "candidates": [] })),
            )
            .await?;
        assert_eq!(resp.status, StatusCode::BAD_REQUEST);
        assert_eq!(resp.json["err"], "卡面目录为空");
        Ok(())
    }

    #[tokio::test]
    async fn draw_spends_credit_then_reports_empty() -> Result<(), String> {
        let ctx = Ctx::new("draw")?;
        ctx.set_cards(json!({ "credits": 1 }))?;
        let first = ctx
            .send(
                Method::POST,
                "/api/cards/draw",
                Some(TOKEN),
                Some(json!({ "candidates": ["a/1", "b/2"] })),
            )
            .await?;
        assert_eq!(first.status, StatusCode::OK);
        let card = first.json["card"]
            .as_str()
            .ok_or("card missing")?
            .to_owned();
        assert!(card == "a/1" || card == "b/2");
        assert_eq!(first.json["state"]["credits"], 0);

        let second = ctx
            .send(
                Method::POST,
                "/api/cards/draw",
                Some(TOKEN),
                Some(json!({ "candidates": ["a/1", "b/2"] })),
            )
            .await?;
        assert_eq!(second.status, StatusCode::BAD_REQUEST);
        assert_eq!(second.json["err"], "还没有抽卡机会");
        Ok(())
    }

    #[tokio::test]
    async fn grant_is_once_per_day_and_rejects_unknown_source() -> Result<(), String> {
        let ctx = Ctx::new("grant")?;
        let unknown = ctx
            .send(
                Method::POST,
                "/api/cards/grant",
                Some(TOKEN),
                Some(json!({ "source": "nope" })),
            )
            .await?;
        assert_eq!(unknown.status, StatusCode::BAD_REQUEST);
        assert_eq!(unknown.json["err"], "未知的抽卡机会来源");

        let first = ctx
            .send(
                Method::POST,
                "/api/cards/grant",
                Some(TOKEN),
                Some(json!({ "source": "post" })),
            )
            .await?;
        assert_eq!(first.json["granted"], true);
        assert_eq!(first.json["state"]["credits"], 1);
        assert_eq!(first.json["state"]["flags"]["post"], true);

        let again = ctx
            .send(
                Method::POST,
                "/api/cards/grant",
                Some(TOKEN),
                Some(json!({ "source": "post" })),
            )
            .await?;
        assert_eq!(again.json["granted"], false);
        assert_eq!(again.json["state"]["credits"], 1);
        Ok(())
    }

    #[tokio::test]
    async fn non_post_card_requests_fall_through_to_not_found() -> Result<(), String> {
        let ctx = Ctx::new("method")?;
        let resp = ctx
            .send(Method::GET, "/api/cards/sync", Some(TOKEN), None)
            .await?;
        assert_eq!(resp.status, StatusCode::NOT_FOUND);
        assert_eq!(resp.text, "Not Found");
        Ok(())
    }
}
