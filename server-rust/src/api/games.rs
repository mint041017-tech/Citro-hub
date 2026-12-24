//! Mini-game leaderboards and the in-memory "who is playing now" table.
//!
//! 1:1 port of the Node handlers in `trash/trash.js` (helpers around line 1792,
//! HTTP routes around line 5537). `games.json` is a bare map keyed by game id;
//! live presence is process memory only, exactly like the Node server.

use std::{
    cmp::Ordering,
    collections::HashMap,
    sync::{Mutex, OnceLock},
};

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
    auth::Auth,
    error::{ApiError, ApiResult},
    http::{self, ClientIp, Qs},
    state::AppState,
    time,
};

/// Score-board keys the frontend can submit. Must cover every playable game,
/// otherwise that game silently drops off the board with a 400.
const GAME_IDS: &[&str] = &[
    "2048",
    "memory:easy",
    "memory:std",
    "memory:hard",
    "sudoku:easy",
    "sudoku:med",
    "sudoku:hard",
    "sudoku:exp",
    "sudoku:jigsaw-medium",
    "sudoku:jigsaw-hard",
    "sudoku:jigsaw-expert",
    "sudoku:snowflake-hard",
    "sudoku:snowflake-expert",
    "sudoku:overlap-2",
    "sudoku:overlap-3",
    "sudoku:overlap-4",
    "sudoku:overlap-5",
    "sudoku:overlap-8",
    "sudoku:overlap-13",
    "sudoku:windmill-hard",
    "sudoku:windmill-expert",
    "sudoku:evenodd-hard",
    "sudoku:evenodd-expert",
    "sudoku:diag-hard",
    "sudoku:diag-expert",
    "sudoku:ineq-hard",
    "sudoku:ineq-expert",
    "sudoku:killer-hard",
    "sudoku:killer-expert",
    "sudoku:cube3d-hard",
    "sudoku:cube3d-expert",
    "nono:easy",
    "nono:std",
    "nono:hard",
    "slide:easy",
    "slide:std",
    "slide:hard",
    "snake:easy",
    "snake:std",
    "snake:hard",
    "sheep",
    "jump",
    "peng",
    "brake",
    "idiom",
    "feihua",
    "liquid",
    // Legacy jigsaw keys, kept for clients that have not refreshed yet.
    "jigsaw:easy",
    "jigsaw:normal",
    "jigsaw:hard",
    "knockwater",
    "winter:story",
    "winter:endless",
];

/// Live-presence keys use the frontend page names, a different namespace from
/// the score-board keys — do not merge the two lists.
const LIVE_GAMES: &[&str] = &[
    "g2048",
    "gmem",
    "gsudoku",
    "gnono",
    "gslide",
    "gsnake",
    "gsheep",
    "gjump",
    "gpeng",
    "gbrake",
    "gidiom",
    "gfeihua",
    "gliquid",
    "gjigsaw",
    "gknockwater",
    "gwinter",
];

const LIVE_TTL_MS: i64 = 20_000;
const LIVE_PROG_MAX: usize = 60;

struct LiveEntry {
    name: String,
    av: Value,
    progress: String,
    ts: i64,
}

type LiveTable = HashMap<String, Vec<(String, LiveEntry)>>;

fn live_table() -> &'static Mutex<LiveTable> {
    static LIVE: OnceLock<Mutex<LiveTable>> = OnceLock::new();
    LIVE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/games/score", post(score))
        .route("/api/games/board", get(board))
        .route("/api/games/live", post(live))
}

/* ------------------------------- handlers ------------------------------- */

async fn score(
    State(state): State<AppState>,
    session: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    if state.rate.limited(&ip.0, "games", 40, 60_000) {
        return Err(ApiError::too_many("提交太频繁，稍后再试"));
    }
    let payload = legacy_json(&body);
    let game = js_string_or_empty(payload.get("game"));
    if !GAME_IDS.contains(&game.as_str()) {
        return Err(ApiError::bad("未知游戏"));
    }
    // `Number(undefined)` is NaN: a missing score is invalid, unlike `null`.
    let score = match payload.get("score") {
        Some(value) => js_number(Some(value)).floor(),
        None => f64::NAN,
    };
    if !score.is_finite() || score < 0.0 || score > 1e9 {
        return Err(ApiError::bad("成绩不合法"));
    }

    // Logged-in players are keyed by nickname; guests by device id (gid) so a
    // shared guest nickname can never absorb someone else's score.
    let (who, gid) = if let Some(me) = session.me() {
        (me.name.clone(), String::new())
    } else {
        let who = js_trim(&js_string_or_empty(payload.get("name"))).to_owned();
        if !valid_guest_name(&who) {
            return Err(ApiError::bad("请先登录或刷新页面再试"));
        }
        let raw_gid = js_trim(&js_string_or_empty(payload.get("gid"))).to_owned();
        let gid = if valid_gid(&raw_gid) {
            raw_gid
        } else {
            String::new()
        };
        (who, gid)
    };

    let mut outcome: Option<ScoreOutcome> = None;
    state.data.update("games", |slot| {
        outcome = Some(apply_score(slot, &game, &who, &gid, score));
    })?;
    let outcome = match outcome {
        Some(outcome) => outcome,
        None => return Err(ApiError::internal("服务器内部错误")),
    };

    Ok(http::ok(&json!({
        "ok": true,
        "improved": outcome.improved,
        "best": outcome.best,
        "rank": outcome.rank,
        "total": outcome.total,
    })))
}

async fn board(State(state): State<AppState>, session: Auth, qs: Qs) -> ApiResult<Response> {
    let game = qs.string("game");
    if !GAME_IDS.contains(&game.as_str()) {
        return Err(ApiError::bad("未知游戏"));
    }
    let doc = state.data.get("games");
    let empty: Vec<Value> = Vec::new();
    let entries = doc.get(&game).and_then(Value::as_array).unwrap_or(&empty);
    let mut order: Vec<usize> = (0..entries.len()).collect();
    order.sort_by(|&left, &right| cmp_rank(&entries[left], &entries[right]));

    let (who, gid) = match session.me() {
        Some(me) => (me.name.clone(), String::new()),
        None => {
            let name = js_trim(qs.get("name").unwrap_or("")).to_owned();
            let who = if valid_guest_name(&name) {
                name
            } else {
                String::new()
            };
            let raw_gid = js_trim(qs.get("gid").unwrap_or("")).to_owned();
            let gid = if valid_gid(&raw_gid) {
                raw_gid
            } else {
                String::new()
            };
            (who, gid)
        }
    };
    let is_mine = |entry: &Value| -> bool {
        if gid.is_empty() {
            !who.is_empty()
                && !js_truthy_opt(entry.get("gid"))
                && entry.get("name").and_then(Value::as_str) == Some(who.as_str())
        } else {
            entry.get("gid").and_then(Value::as_str) == Some(gid.as_str())
        }
    };

    let mut mine = Value::Null;
    for (position, &index) in order.iter().enumerate() {
        if is_mine(&entries[index]) {
            mine = json!({
                "rank": position + 1,
                "score": entries[index].get("score").cloned().unwrap_or(Value::Null),
            });
            break;
        }
    }

    let mut rows = Vec::new();
    for (position, &index) in order.iter().take(50).enumerate() {
        let entry = &entries[index];
        let name = js_string_or_empty(entry.get("name"));
        let mut row = Map::new();
        row.insert("rank".to_owned(), json!(position + 1));
        insert_present(&mut row, "name", entry.get("name"));
        row.insert("av".to_owned(), users::avatar_of(&state.data, &name));
        insert_present(&mut row, "score", entry.get("score"));
        insert_present(&mut row, "ts", entry.get("ts"));
        row.insert("you".to_owned(), json!(is_mine(entry)));
        rows.push(Value::Object(row));
    }

    Ok(http::ok(&json!({ "ok": true, "board": rows, "me": mine })))
}

async fn live(
    State(state): State<AppState>,
    session: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    if state.rate.limited(&ip.0, "gameslive", 60, 60_000) {
        return Err(ApiError::too_many("上报太频繁，稍后再试"));
    }
    let payload = legacy_json(&body);
    let game = js_string_or_empty(payload.get("game"));
    if !LIVE_GAMES.contains(&game.as_str()) {
        return Err(ApiError::bad("未知游戏"));
    }

    let (id, who, av) = match session.me() {
        Some(me) => (
            format!("u:{}", me.name),
            me.name.clone(),
            users::avatar_of(&state.data, &me.name),
        ),
        None => {
            let name = js_trim(&js_string_or_empty(payload.get("name"))).to_owned();
            let who = if valid_guest_name(&name) {
                name
            } else {
                String::new()
            };
            let raw_gid = js_trim(&js_string_or_empty(payload.get("gid"))).to_owned();
            let id = if valid_gid(&raw_gid) {
                format!("g:{raw_gid}")
            } else if who.is_empty() {
                String::new()
            } else {
                format!("n:{who}")
            };
            (id, who, Value::Null)
        }
    };

    let now = time::now_ms();
    let leave = js_truthy_opt(payload.get("leave"));
    let progress = slice16(&js_string_or_empty(payload.get("progress")), LIVE_PROG_MAX);
    let mut list = Vec::new();
    {
        let mut table = match live_table().lock() {
            Ok(table) => table,
            Err(poisoned) => poisoned.into_inner(),
        };
        prune_live(&mut table, now);
        let entries = table.entry(game).or_default();
        if !id.is_empty() {
            if leave {
                entries.retain(|(key, _)| key != &id);
            } else {
                let entry = LiveEntry {
                    name: if who.is_empty() {
                        "游客".to_owned()
                    } else {
                        who
                    },
                    av,
                    progress,
                    ts: now,
                };
                match entries.iter().position(|(key, _)| key == &id) {
                    Some(position) => entries[position] = (id.clone(), entry),
                    None => entries.push((id.clone(), entry)),
                }
            }
        }
        for (key, entry) in entries.iter() {
            list.push(json!({
                "name": entry.name,
                "av": entry.av,
                "progress": entry.progress,
                "ts": entry.ts,
                "you": key == &id,
            }));
        }
    }

    Ok(http::ok(&json!({
        "ok": true,
        "now": time::now_ms(),
        "list": list,
    })))
}

/* ------------------------------- helpers -------------------------------- */

struct ScoreOutcome {
    improved: bool,
    best: Value,
    rank: Option<usize>,
    total: usize,
}

/// Apply one score submission to the `games.json` document in place.
fn apply_score(slot: &mut Value, game: &str, who: &str, gid: &str, score: f64) -> ScoreOutcome {
    if !slot.is_object() {
        *slot = Value::Object(Map::new());
    }
    let Some(store) = slot.as_object_mut() else {
        return ScoreOutcome {
            improved: false,
            best: Value::Null,
            rank: None,
            total: 0,
        };
    };
    if !store.get(game).is_some_and(Value::is_array) {
        store.insert(game.to_owned(), json!([]));
    }
    let Some(entries) = store.get_mut(game).and_then(Value::as_array_mut) else {
        return ScoreOutcome {
            improved: false,
            best: Value::Null,
            rank: None,
            total: 0,
        };
    };

    let now = time::now_ms();
    let index = if gid.is_empty() {
        entries.iter().position(|entry| {
            !js_truthy_opt(entry.get("gid"))
                && entry.get("name").and_then(Value::as_str) == Some(who)
        })
    } else {
        let found = entries
            .iter()
            .position(|entry| entry.get("gid").and_then(Value::as_str) == Some(gid));
        match found {
            Some(position) => Some(position),
            None => {
                // One-time migration: claim an old nickname-keyed record for
                // this device instead of throwing its score away.
                let claim = entries.iter().position(|entry| {
                    !js_truthy_opt(entry.get("gid"))
                        && entry.get("name").and_then(Value::as_str) == Some(who)
                });
                if let Some(position) = claim {
                    if let Some(record) = entries[position].as_object_mut() {
                        record.insert("gid".to_owned(), json!(gid));
                    }
                }
                claim
            }
        }
    };

    let mut improved = false;
    let index = match index {
        Some(position) => {
            if let Some(record) = entries[position].as_object_mut() {
                if record.get("name").and_then(Value::as_str) != Some(who) {
                    record.insert("name".to_owned(), json!(who));
                }
                if score > js_number(record.get("score")) {
                    record.insert("score".to_owned(), json!(score as i64));
                    record.insert("ts".to_owned(), json!(now));
                    improved = true;
                }
            }
            position
        }
        None => {
            let mut record = Map::new();
            record.insert("name".to_owned(), json!(who));
            record.insert("score".to_owned(), json!(score as i64));
            record.insert("ts".to_owned(), json!(now));
            if !gid.is_empty() {
                record.insert("gid".to_owned(), json!(gid));
            }
            entries.push(Value::Object(record));
            improved = true;
            entries.len() - 1
        }
    };

    let mut order: Vec<usize> = (0..entries.len()).collect();
    order.sort_by(|&left, &right| cmp_rank(&entries[left], &entries[right]));
    let rank = order
        .iter()
        .position(|&position| position == index)
        .map(|position| position + 1);
    let best = entries
        .get(index)
        .and_then(|record| record.get("score"))
        .cloned()
        .unwrap_or(Value::Null);
    ScoreOutcome {
        improved,
        best,
        rank,
        total: entries.len(),
    }
}

/// `b.score - a.score || (a.ts || 0) - (b.ts || 0)` — highest first, earliest
/// submission wins ties.
fn cmp_rank(left: &Value, right: &Value) -> Ordering {
    let diff = js_number(right.get("score")) - js_number(left.get("score"));
    if !diff.is_nan() && diff != 0.0 {
        return if diff > 0.0 {
            Ordering::Greater
        } else {
            Ordering::Less
        };
    }
    let tie = timestamp_of(left) - timestamp_of(right);
    if !tie.is_nan() && tie != 0.0 {
        return if tie > 0.0 {
            Ordering::Greater
        } else {
            Ordering::Less
        };
    }
    Ordering::Equal
}

fn timestamp_of(entry: &Value) -> f64 {
    match entry.get("ts") {
        Some(ts) if js_truthy(ts) => js_number(Some(ts)),
        _ => 0.0,
    }
}

fn prune_live(table: &mut LiveTable, now: i64) {
    for entries in table.values_mut() {
        entries.retain(|(_, entry)| now - entry.ts <= LIVE_TTL_MS);
    }
    table.retain(|_, entries| !entries.is_empty());
}

/// Scores accept the legacy `readJsonOrEmpty` contract: oversized or malformed
/// bodies degrade to `{}` instead of failing the request.
fn legacy_json(body: &Bytes) -> Value {
    if body.len() > 16 * 1024 || body.is_empty() {
        return Value::Object(Map::new());
    }
    serde_json::from_slice(body).unwrap_or_else(|_| Value::Object(Map::new()))
}

fn valid_guest_name(name: &str) -> bool {
    let Some(rest) = name.strip_prefix("游客·") else {
        return false;
    };
    if name.chars().count() > 12 {
        return false;
    }
    let count = rest.chars().count();
    (2..=5).contains(&count)
        && rest
            .chars()
            .all(|ch| ('\u{4e00}'..='\u{9fa5}').contains(&ch))
}

fn valid_gid(gid: &str) -> bool {
    (12..=40).contains(&gid.len())
        && gid
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
}

fn insert_present(map: &mut Map<String, Value>, key: &str, value: Option<&Value>) {
    if let Some(found) = value {
        map.insert(key.to_owned(), found.clone());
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
    const IP: &str = "198.51.100.23";
    const GID: &str = "abc123abc123";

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
            std::env::temp_dir().join(format!("citro-games-test-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let data = match DataStore::open(&dir) {
            Ok(data) => data,
            Err(_) => return None,
        };
        let exp = time::now_ms() + 3_600_000;
        let sessions = json!({
            "tokens": { TOKEN: { "name": "阿厨", "exp": exp } }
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

    fn get(uri: &str) -> Request<Body> {
        request("GET", uri, None, String::new())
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

    #[tokio::test]
    async fn guest_score_and_board() {
        let Some(fx) = setup("guest") else {
            return;
        };

        let first = json!({"game": "2048", "score": 1234.9, "name": "游客·青松", "gid": GID});
        let (status, body) = send(&fx.app, post("/api/games/score", None, first)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["ok"], true);
        assert_eq!(body["improved"], true);
        assert_eq!(body["best"], 1234);
        assert_eq!(body["rank"], 1);
        assert_eq!(body["total"], 1);

        // Lower score: kept best, and the nickname follows the device id.
        let lower = json!({"game": "2048", "score": 1000, "name": "游客·明月", "gid": GID});
        let (status, body) = send(&fx.app, post("/api/games/score", None, lower)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["improved"], false);
        assert_eq!(body["best"], 1234);
        assert_eq!(body["rank"], 1);
        assert_eq!(body["total"], 1);

        let uri = format!("/api/games/board?game=2048&gid={GID}");
        let (status, body) = send(&fx.app, get(&uri)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["ok"], true);
        assert_eq!(body["board"].as_array().map(Vec::len), Some(1));
        assert_eq!(body["board"][0]["rank"], 1);
        assert_eq!(body["board"][0]["name"], "游客·明月");
        assert_eq!(body["board"][0]["score"], 1234);
        assert_eq!(body["board"][0]["you"], true);
        assert_eq!(body["board"][0]["av"], Json::Null);
        assert_eq!(body["me"]["rank"], 1);
        assert_eq!(body["me"]["score"], 1234);

        // Without the gid the bound record is not "mine".
        let (status, body) = send(&fx.app, get("/api/games/board?game=2048")).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["me"], Json::Null);
        assert_eq!(body["board"][0]["you"], false);

        let (status, body) = send(&fx.app, get("/api/games/board?game=2049")).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["err"], "未知游戏");

        let (status, body) = send(&fx.app, get("/api/games/board")).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["err"], "未知游戏");
    }

    #[tokio::test]
    async fn score_validation() {
        let Some(fx) = setup("invalid") else {
            return;
        };

        let (status, body) = send(
            &fx.app,
            post(
                "/api/games/score",
                None,
                json!({"game": "nope", "score": 10}),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["err"], "未知游戏");

        let (status, body) = send(
            &fx.app,
            post(
                "/api/games/score",
                None,
                json!({"game": "2048", "score": -1, "name": "游客·青松", "gid": GID}),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["err"], "成绩不合法");

        // A missing score is `Number(undefined)` → NaN, not zero.
        let (status, body) = send(
            &fx.app,
            post(
                "/api/games/score",
                None,
                json!({"game": "2048", "name": "游客·青松", "gid": GID}),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["err"], "成绩不合法");

        let (status, body) = send(
            &fx.app,
            post(
                "/api/games/score",
                None,
                json!({"game": "2048", "score": 1, "name": "张三"}),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["err"], "请先登录或刷新页面再试");

        // A logged-in player does not need (or use) a guest nickname.
        let (status, body) = send(
            &fx.app,
            post(
                "/api/games/score",
                Some(TOKEN),
                json!({"game": "memory:std", "score": 50, "name": "张三"}),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["improved"], true);
        assert_eq!(body["best"], 50);
        assert_eq!(body["total"], 1);

        let (status, body) = send(&fx.app, get("/api/games/board?game=memory:std")).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["board"][0]["name"], "阿厨");
        assert_eq!(body["board"][0]["you"], false);

        let (status, body) = send(
            &fx.app,
            get(&format!("/api/games/board?game=memory:std&gid={GID}")),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["me"], Json::Null);
    }

    #[tokio::test]
    async fn score_rate_limit() {
        let Some(fx) = setup("ratelimit") else {
            return;
        };
        let gid = "limit0gid123";
        let mut last = StatusCode::OK;
        for _ in 0..40 {
            let payload = json!({"game": "2048", "score": 1, "name": "游客·青松", "gid": gid});
            let (status, _) = send(&fx.app, post("/api/games/score", None, payload)).await;
            last = status;
        }
        assert_eq!(last, StatusCode::OK);
        let payload = json!({"game": "2048", "score": 1, "name": "游客·青松", "gid": gid});
        let (status, body) = send(&fx.app, post("/api/games/score", None, payload)).await;
        assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(body["err"], "提交太频繁，稍后再试");
    }

    #[tokio::test]
    async fn live_presence() {
        let Some(fx) = setup("live") else {
            return;
        };
        let first = json!({"game": "g2048", "name": "游客·青松", "gid": "live0gid1234", "progress": "第 3 关"});
        let (status, body) = send(&fx.app, post("/api/games/live", None, first)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["ok"], true);
        assert_eq!(body["list"].as_array().map(Vec::len), Some(1));
        assert_eq!(body["list"][0]["name"], "游客·青松");
        assert_eq!(body["list"][0]["progress"], "第 3 关");
        assert_eq!(body["list"][0]["you"], true);
        assert_eq!(body["list"][0]["av"], Json::Null);
        assert!(body["now"].as_i64().is_some());

        let second = json!({"game": "g2048", "name": "游客·明月", "gid": "live1gid5678", "progress": "第 1 关"});
        let (status, body) = send(&fx.app, post("/api/games/live", None, second)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["list"].as_array().map(Vec::len), Some(2));
        assert_eq!(body["list"][0]["you"], false);
        assert_eq!(body["list"][1]["you"], true);
        assert_eq!(body["list"][1]["name"], "游客·明月");

        let leave = json!({"game": "g2048", "gid": "live0gid1234", "leave": true});
        let (status, body) = send(&fx.app, post("/api/games/live", None, leave)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["list"].as_array().map(Vec::len), Some(1));
        assert_eq!(body["list"][0]["you"], false);
        assert_eq!(body["list"][0]["name"], "游客·明月");

        let (status, body) = send(
            &fx.app,
            post("/api/games/live", None, json!({"game": "nope"})),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["err"], "未知游戏");

        // Logged-in presence is keyed by account, with an avatar field.
        let (status, body) = send(
            &fx.app,
            post(
                "/api/games/live",
                Some(TOKEN),
                json!({"game": "gmem", "progress": "v1"}),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["list"].as_array().map(Vec::len), Some(1));
        assert_eq!(body["list"][0]["name"], "阿厨");
        assert_eq!(body["list"][0]["you"], true);
        assert_eq!(body["list"][0]["progress"], "v1");
    }
}
