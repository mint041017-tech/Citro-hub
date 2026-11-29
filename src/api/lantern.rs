//! Mid-Autumn lantern riddles (灯谜 + emoji 附加题).
//!
//! Ported 1:1 from `trash/trash.js` (lines 752-877 and 4210-4379). The event
//! window is 中秋 00:00 → 次日 03:00 (UTC+8); outside it the API still answers
//! but reports `midAutumn: false` and refuses submissions.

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
    auth::{self, Auth},
    error::{ApiError, ApiResult},
    http::{self, ClientIp},
    state::AppState,
    time,
};

/// 中秋档期（与 Node `LANTERN_WINDOW` 一致）。
const ZQ_DATES: [&str; 5] = [
    "2025-10-06",
    "2026-09-25",
    "2027-09-15",
    "2028-10-03",
    "2029-09-22",
];

const MAX_BODY: usize = 16 * 1024;

struct Riddle {
    id: i64,
    q: &'static str,
    a: &'static [&'static str],
}

struct EmojiRiddle {
    id: i64,
    emoji: &'static str,
    a: &'static [&'static str],
}

const RIDDLES: &[Riddle] = &[
    Riddle {
        id: 1,
        q: "十五的月亮（打一成语）",
        a: &["正大光明"],
    },
    Riddle {
        id: 2,
        q: "中秋赏菊（打一成语）",
        a: &["花好月圆"],
    },
    Riddle {
        id: 3,
        q: "举头望明月（打一中药名）",
        a: &["当归"],
    },
    Riddle {
        id: 4,
        q: "广寒宫中伴嫦娥（打一动物）",
        a: &["玉兔"],
    },
    Riddle {
        id: 5,
        q: "圆圆甜饼香又甜，中秋家家都尝鲜（打一食物）",
        a: &["月饼"],
    },
    Riddle {
        id: 6,
        q: "夜空挂银盘，十五圆又满（打一天体）",
        a: &["月亮"],
    },
    Riddle {
        id: 7,
        q: "云盖中秋月（打一字）",
        a: &["育"],
    },
    Riddle {
        id: 8,
        q: "中秋去旅游（打一成语）",
        a: &["喜出望外"],
    },
    Riddle {
        id: 9,
        q: "八月十五的月亮（打一山西地名）",
        a: &["太原"],
    },
    Riddle {
        id: 10,
        q: "嫦娥的居所（打一神话地名）",
        a: &["广寒宫"],
    },
    Riddle {
        id: 11,
        q: "中秋桂下叙家常（打一成语）",
        a: &["花前月下"],
    },
    Riddle {
        id: 12,
        q: "十五天（打一字）",
        a: &["胖"],
    },
    Riddle {
        id: 13,
        q: "掬水月在手（打一成语）",
        a: &["掌上明珠"],
    },
    Riddle {
        id: 14,
        q: "八月十五分月饼（打一成语）",
        a: &["平分秋色"],
    },
    Riddle {
        id: 15,
        q: "中秋国庆传捷报（打一成语）",
        a: &["节节胜利"],
    },
    Riddle {
        id: 16,
        q: "中秋结伴去出游（打一旅游名词）",
        a: &["观光团"],
    },
    Riddle {
        id: 17,
        q: "中秋过后又重阳（打一俗语）",
        a: &["一节接一节"],
    },
    Riddle {
        id: 18,
        q: "嫦娥奔月（打一成语）",
        a: &["远走高飞"],
    },
    Riddle {
        id: 19,
        q: "中秋家家庆团圆（打一成语）",
        a: &["普天同庆"],
    },
    Riddle {
        id: 20,
        q: "月有阴晴圆缺（打一财经名词）",
        a: &["盈亏"],
    },
    Riddle {
        id: 21,
        q: "一轮明月照窗前（打一礼貌用语）",
        a: &["光临寒舍"],
    },
    Riddle {
        id: 22,
        q: "广寒宫的桂树（打一成语）",
        a: &["高不可攀"],
    },
    Riddle {
        id: 23,
        q: "一轮明月挂疏林（打一字）",
        a: &["梦"],
    },
    Riddle {
        id: 24,
        q: "广寒宫中奏仙乐（打一成语）",
        a: &["不同凡响"],
    },
    Riddle {
        id: 25,
        q: "明月松间照（打一成语）",
        a: &["黑白分明"],
    },
    Riddle {
        id: 26,
        q: "中秋前后巧相逢（打一字）",
        a: &["种"],
    },
    Riddle {
        id: 27,
        q: "中秋大丰收（打一江苏城市）",
        a: &["常熟"],
    },
    Riddle {
        id: 28,
        q: "明月照我还（打一成语）",
        a: &["回光返照"],
    },
    Riddle {
        id: 29,
        q: "闰八月（打一成语）",
        a: &["多事之秋"],
    },
    Riddle {
        id: 30,
        q: "举杯邀月成三人（打一成语）",
        a: &["举一反三"],
    },
];

const EMOJI_RIDDLES: &[EmojiRiddle] = &[
    EmojiRiddle {
        id: 1,
        emoji: "👀🚀🌈💃",
        a: &["眉飞色舞"],
    },
    EmojiRiddle {
        id: 2,
        emoji: "9️⃣🐂1️⃣🐱",
        a: &["九牛一毛"],
    },
    EmojiRiddle {
        id: 3,
        emoji: "🪑🗾👀🌌",
        a: &["坐井观天"],
    },
    EmojiRiddle {
        id: 4,
        emoji: "🖊️🛶🔍🗡️",
        a: &["刻舟求剑"],
    },
    EmojiRiddle {
        id: 5,
        emoji: "🐑➡️🐅👄",
        a: &["羊入虎口"],
    },
    EmojiRiddle {
        id: 6,
        emoji: "🖌️🐍➕🦶",
        a: &["画蛇添足"],
    },
    EmojiRiddle {
        id: 7,
        emoji: "👊🌿😲🐍",
        a: &["打草惊蛇"],
    },
    EmojiRiddle {
        id: 8,
        emoji: "❌🐑🧱🏠",
        a: &["亡羊补牢"],
    },
    EmojiRiddle {
        id: 9,
        emoji: "🐟👀👹🐷",
        a: &["鱼目混珠"],
    },
    EmojiRiddle {
        id: 10,
        emoji: "👀🍓⛔️🥵",
        a: &["望梅止渴"],
    },
    EmojiRiddle {
        id: 11,
        emoji: "🐔✈🐕🕺",
        a: &["鸡飞狗跳"],
    },
    EmojiRiddle {
        id: 12,
        emoji: "1️⃣👀🕰💘",
        a: &["一见钟情"],
    },
    EmojiRiddle {
        id: 13,
        emoji: "❤️❤️🤝👣",
        a: &["心心相印"],
    },
    EmojiRiddle {
        id: 14,
        emoji: "🚗💧🐎🐉",
        a: &["车水马龙"],
    },
    EmojiRiddle {
        id: 15,
        emoji: "👨🤸🐎🤯",
        a: &["人仰马翻"],
    },
    EmojiRiddle {
        id: 16,
        emoji: "🍜🔴👂🦅",
        a: &["面红耳赤"],
    },
    EmojiRiddle {
        id: 17,
        emoji: "🔙❤️≈🏹",
        a: &["归心似箭"],
    },
    EmojiRiddle {
        id: 18,
        emoji: "😠🔥🏹🔥",
        a: &["怒火中烧"],
    },
    EmojiRiddle {
        id: 19,
        emoji: "🚶🐎👀🌼",
        a: &["走马观花"],
    },
    EmojiRiddle {
        id: 20,
        emoji: "👋👂👤🔔",
        a: &["掩耳盗铃"],
    },
    EmojiRiddle {
        id: 21,
        emoji: "🍃👴😍🐉",
        a: &["叶公好龙"],
    },
    EmojiRiddle {
        id: 22,
        emoji: "🐔✈️🐕👯",
        a: &["鸡飞狗跳"],
    },
    EmojiRiddle {
        id: 23,
        emoji: "👓🕵️‍♂️🦣",
        a: &["盲人摸象"],
    },
    EmojiRiddle {
        id: 24,
        emoji: "💧➡️🛣️✅",
        a: &["水到渠成"],
    },
    EmojiRiddle {
        id: 25,
        emoji: "💨🌸❄️🌙",
        a: &["风花雪月"],
    },
    EmojiRiddle {
        id: 26,
        emoji: "💋❌🦷🥶",
        a: &["唇亡齿寒"],
    },
    EmojiRiddle {
        id: 27,
        emoji: "👨‍🦱⬆️🐎🌀",
        a: &["人仰马翻"],
    },
    EmojiRiddle {
        id: 28,
        emoji: "🥛🏹🐍👀",
        a: &["杯弓蛇影"],
    },
    EmojiRiddle {
        id: 29,
        emoji: "🕷️🧵🐎👣",
        a: &["蛛丝马迹"],
    },
    EmojiRiddle {
        id: 30,
        emoji: "🐉🐎💪",
        a: &["龙马精神"],
    },
];

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/lantern", get(status))
        .route("/api/lantern/answer", post(answer))
        .route("/api/lantern/emoji/draw", post(emoji_draw))
        .route("/api/lantern/emoji/answer", post(emoji_answer))
}

/* ------------------------------- helpers ------------------------------- */

fn parse_int(value: Option<&Value>) -> Option<i64> {
    let raw = match value? {
        Value::Number(number) => {
            return number
                .as_i64()
                .or_else(|| number.as_f64().map(|n| n.trunc() as i64));
        }
        Value::String(text) => text.clone(),
        Value::Null | Value::Bool(_) => return None,
        other => other.to_string(),
    };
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

fn truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(flag)) => *flag,
        Some(Value::Number(number)) => number.as_f64().is_some_and(|n| n != 0.0 && !n.is_nan()),
        Some(Value::String(text)) => !text.is_empty(),
        Some(Value::Array(_)) | Some(Value::Object(_)) => true,
    }
}

/// `lanternNorm(s)` — trim, lowercase and drop punctuation/whitespace.
fn lantern_norm(raw: &str) -> String {
    const PUNCT: [char; 30] = [
        '　', '·', '・', '，', ',', '。', '.', '！', '!', '？', '?', '、', ';', '；', ':', '：',
        '\'', '"', '“', '”', '‘', '’', '（', '）', '(', ')', '【', '】', '[', ']',
    ];
    raw.trim()
        .to_lowercase()
        .chars()
        .filter(|ch| !ch.is_whitespace() && !PUNCT.contains(ch))
        .collect()
}

fn answer_ok(answers: &[&str], answer: &str) -> bool {
    let normalized = lantern_norm(answer);
    if normalized.is_empty() {
        return false;
    }
    answers
        .iter()
        .any(|candidate| lantern_norm(candidate) == normalized)
}

fn day_box<'a>(doc: &'a Value, date: &str) -> Option<&'a Value> {
    doc.get("days")?.get(date)
}

fn solvers_of(day: Option<&Value>, id: i64) -> Vec<Value> {
    day.and_then(|day| day.get("solves"))
        .and_then(|solves| solves.get(id.to_string().as_str()))
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .map(|solver| {
                    json!({
                        "name": solver.get("name").cloned().unwrap_or(Value::Null),
                        "ts": solver.get("ts").cloned().unwrap_or(Value::Null),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

fn emoji_solved(day: Option<&Value>, name: &str) -> Vec<i64> {
    day.and_then(|day| day.get("emoji"))
        .and_then(|emoji| emoji.get(name))
        .and_then(|user| user.get("solved"))
        .and_then(Value::as_array)
        .map(|list| list.iter().filter_map(|id| parse_int(Some(id))).collect())
        .unwrap_or_default()
}

fn emoji_current(day: Option<&Value>, name: &str) -> Value {
    day.and_then(|day| day.get("emoji"))
        .and_then(|emoji| emoji.get(name))
        .and_then(|user| user.get("current"))
        .cloned()
        .unwrap_or(Value::Null)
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

fn write_emoji(
    state: &AppState,
    date: &str,
    name: &str,
    current: Value,
    solved: Vec<i64>,
) -> ApiResult<()> {
    let date = date.to_owned();
    let name = name.to_owned();
    state.data.update("lantern", move |doc| {
        let days = ensure_object(doc, "days");
        let day = ensure_object(days, &date);
        let emoji = ensure_object(day, "emoji");
        let user = ensure_object(emoji, &name);
        user["current"] = current;
        user["solved"] = Value::Array(solved.iter().map(|id| json!(id)).collect());
    })?;
    Ok(())
}

fn round1(raw: f64) -> f64 {
    (raw * 10.0).round() / 10.0
}

/// JSON number that prints `1` instead of `1.0` when the score is whole.
fn score_value(raw: f64) -> Value {
    let rounded = round1(raw);
    if rounded.fract().abs() < f64::EPSILON {
        json!(rounded as i64)
    } else {
        json!(rounded)
    }
}

struct BoardEntry {
    name: String,
    score: f64,
    first_ts: i64,
    solved_count: i64,
    bonus: i64,
}

fn board_of(day: Option<&Value>, now: i64) -> Vec<Value> {
    let mut entries: Vec<BoardEntry> = Vec::new();
    if let Some(solves) = day
        .and_then(|day| day.get("solves"))
        .and_then(Value::as_object)
    {
        for solvers in solves.values() {
            let Some(list) = solvers.as_array() else {
                continue;
            };
            for solver in list {
                let Some(name) = solver.get("name").and_then(Value::as_str) else {
                    continue;
                };
                let ts = solver.get("ts").and_then(Value::as_i64).unwrap_or(0);
                match entries.iter_mut().find(|entry| entry.name == name) {
                    Some(entry) => {
                        entry.score += 1.0;
                        entry.solved_count += 1;
                        if ts < entry.first_ts {
                            entry.first_ts = ts;
                        }
                    }
                    None => entries.push(BoardEntry {
                        name: name.to_owned(),
                        score: 1.0,
                        first_ts: ts,
                        solved_count: 1,
                        bonus: 0,
                    }),
                }
            }
        }
    }
    if let Some(emoji) = day
        .and_then(|day| day.get("emoji"))
        .and_then(Value::as_object)
    {
        for (name, user) in emoji {
            let count = user
                .get("solved")
                .and_then(Value::as_array)
                .map_or(0, Vec::len);
            if count == 0 {
                continue;
            }
            let bonus = count as f64 * 0.5;
            match entries.iter_mut().find(|entry| &entry.name == name) {
                Some(entry) => {
                    entry.bonus = count as i64;
                    entry.score = round1(entry.score + bonus);
                }
                None => entries.push(BoardEntry {
                    name: name.clone(),
                    score: round1(bonus),
                    first_ts: now,
                    solved_count: 0,
                    bonus: count as i64,
                }),
            }
        }
    }
    entries.sort_by(|left, right| {
        right
            .score
            .total_cmp(&left.score)
            .then_with(|| left.first_ts.cmp(&right.first_ts))
    });
    entries
        .iter()
        .map(|entry| {
            json!({
                "name": entry.name,
                "score": score_value(entry.score),
                "firstTs": entry.first_ts,
                "solvedCount": entry.solved_count,
                "bonus": entry.bonus,
            })
        })
        .collect()
}

/* -------------------------------- window ------------------------------- */

struct Window {
    date: String,
    start_ms: i64,
    end_ms: i64,
    closed_after: String,
}

fn window_for(date: &str) -> Option<Window> {
    let start_ms = time::day_start_ms(date)?;
    let next = time::next_day_str(date)?;
    let next_start = time::day_start_ms(&next)?;
    Some(Window {
        date: date.to_owned(),
        start_ms,
        end_ms: next_start + 3 * 3_600_000,
        closed_after: format!("{next} 03:00"),
    })
}

fn current_window(now: i64) -> Option<Window> {
    ZQ_DATES.iter().find_map(|date| {
        let window = window_for(date)?;
        if now >= window.start_ms && now < window.end_ms {
            Some(window)
        } else {
            None
        }
    })
}

struct OpenState {
    date: String,
    open: bool,
    closed_after: String,
    is_mid_autumn: bool,
}

fn open_state_at(now: i64) -> OpenState {
    let window = current_window(now);
    let today = time::day_str_of(now);
    OpenState {
        date: window
            .as_ref()
            .map_or_else(|| today.clone(), |window| window.date.clone()),
        open: window.is_some(),
        closed_after: window.as_ref().map_or_else(
            || format!("{today} 03:00"),
            |window| window.closed_after.clone(),
        ),
        is_mid_autumn: window.is_some(),
    }
}

fn closed_response(message: String) -> Response {
    http::json(
        StatusCode::FORBIDDEN,
        &json!({ "err": message, "closed": true }),
    )
}

/* ------------------------------- handlers ------------------------------ */

async fn status(State(state): State<AppState>, ip: ClientIp, auth: Auth) -> ApiResult<Response> {
    if state.rate.limited(&ip.0, "lantern", 60, 60_000) {
        return Err(ApiError::too_many("查询太频繁"));
    }
    let now = time::now_ms();
    let open = open_state_at(now);
    if !open.is_mid_autumn {
        return Ok(http::ok(&json!({
            "date": open.date,
            "open": false,
            "midAutumn": false,
            "riddles": [],
            "board": [],
        })));
    }
    let doc = state.data.get("lantern");
    let day = day_box(&doc, &open.date);
    let riddles: Vec<Value> = RIDDLES
        .iter()
        .map(|riddle| {
            json!({
                "id": riddle.id,
                "q": riddle.q,
                "solvers": solvers_of(day, riddle.id),
            })
        })
        .collect();
    let board = board_of(day, now);

    let me = auth.0.as_ref();
    let mut emoji_state = Value::Null;
    let mut me_solved: Vec<i64> = Vec::new();
    let mut emoji_bonus = 0usize;
    if let Some(me) = me {
        let solve_keys: Vec<i64> = day
            .and_then(|day| day.get("solves"))
            .and_then(Value::as_object)
            .map(|solves| {
                solves
                    .keys()
                    .filter_map(|key| key.parse::<i64>().ok())
                    .collect()
            })
            .unwrap_or_default();
        for id in solve_keys {
            let solved_by_me = solvers_of(day, id)
                .iter()
                .any(|solver| solver.get("name").and_then(Value::as_str) == Some(me.name.as_str()));
            if solved_by_me {
                me_solved.push(id);
            }
        }
        let solved = emoji_solved(day, &me.name);
        emoji_bonus = solved.len();
        let current = emoji_current(day, &me.name);
        let current = if current.is_null() {
            Value::Null
        } else {
            match parse_int(Some(&current)) {
                Some(id) => EMOJI_RIDDLES.iter().find(|riddle| riddle.id == id).map_or(
                    Value::Null,
                    |riddle| json!({"id": riddle.id, "emoji": riddle.emoji}),
                ),
                None => Value::Null,
            }
        };
        let emoji_score = score_value(solved.len() as f64 * 0.5);
        emoji_state = json!({
            "current": current,
            "solved": solved,
            "score": emoji_score,
            "total": EMOJI_RIDDLES.len(),
        });
    }
    let me_payload = match me {
        Some(me) => {
            let score = score_value(me_solved.len() as f64 + emoji_bonus as f64 * 0.5);
            json!({
                "name": me.name.clone(),
                "solved": &me_solved,
                "score": score,
            })
        }
        None => Value::Null,
    };
    Ok(http::ok(&json!({
        "date": open.date,
        "open": open.open,
        "closedAfter": open.closed_after,
        "midAutumn": true,
        "riddles": riddles,
        "emoji": emoji_state,
        "me": me_payload,
        "board": board,
    })))
}

async fn answer(
    State(state): State<AppState>,
    auth: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    if state.rate.limited(&ip.0, "lantern-ans", 30, 60_000) {
        return Err(ApiError::too_many("手速太快，歇一下"));
    }
    let now = time::now_ms();
    let open = open_state_at(now);
    if !open.is_mid_autumn {
        return Ok(closed_response("灯谜活动尚未开始或已结束".to_owned()));
    }
    if !open.open {
        return Ok(closed_response(format!(
            "灯谜已收卷（截止 {}）",
            open.closed_after
        )));
    }
    let payload = http::json_or_empty(&body, MAX_BODY).unwrap_or_else(|_| json!({}));
    let id = parse_int(payload.get("id"));
    let Some(riddle) = id.and_then(|id| RIDDLES.iter().find(|riddle| riddle.id == id)) else {
        return Err(ApiError::bad("没有这道灯谜"));
    };
    let answer_raw = payload.get("answer");
    if !truthy(answer_raw)
        || js_string(answer_raw.unwrap_or(&Value::Null))
            .trim()
            .is_empty()
    {
        return Err(ApiError::bad("写个答案再交"));
    }
    let answer_text = js_string(answer_raw.unwrap_or(&Value::Null));
    let doc = state.data.get("lantern");
    let day = day_box(&doc, &open.date);
    let already = solvers_of(day, riddle.id)
        .iter()
        .any(|solver| solver.get("name").and_then(Value::as_str) == Some(me.name.as_str()));
    if already {
        return Ok(http::json(
            StatusCode::CONFLICT,
            &json!({ "err": "这题你已经猜中过啦" }),
        ));
    }
    if !answer_ok(riddle.a, &answer_text) {
        return Ok(http::ok(&json!({ "ok": false })));
    }
    let key = riddle.id.to_string();
    let date = open.date.clone();
    let name = me.name.clone();
    let stamp = time::now_ms();
    let updated = state.data.update("lantern", move |doc| {
        let days = ensure_object(doc, "days");
        let day = ensure_object(days, &date);
        let solves = ensure_object(day, "solves");
        let slot = &mut solves[key.as_str()];
        if !slot.is_array() {
            *slot = json!([]);
        }
        if let Some(list) = slot.as_array_mut() {
            list.push(json!({ "name": name, "ts": stamp }));
        }
    })?;
    let solvers = solvers_of(day_box(&updated, &open.date), riddle.id);
    Ok(http::ok(&json!({ "ok": true, "solvers": solvers })))
}

async fn emoji_draw(
    State(state): State<AppState>,
    auth: Auth,
    ip: ClientIp,
) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    if state.rate.limited(&ip.0, "lantern-emoji", 20, 60_000) {
        return Err(ApiError::too_many("抽太频繁了"));
    }
    let now = time::now_ms();
    let open = open_state_at(now);
    if !open.is_mid_autumn {
        return Ok(closed_response("活动尚未开始或已结束".to_owned()));
    }
    if !open.open {
        return Ok(closed_response(format!(
            "已收卷（截止 {}）",
            open.closed_after
        )));
    }
    let doc = state.data.get("lantern");
    let day = day_box(&doc, &open.date);
    if !emoji_current(day, &me.name).is_null() {
        return Ok(http::json(
            StatusCode::CONFLICT,
            &json!({ "err": "先答对当前这题" }),
        ));
    }
    let solved = emoji_solved(day, &me.name);
    let left: Vec<&EmojiRiddle> = EMOJI_RIDDLES
        .iter()
        .filter(|riddle| !solved.contains(&riddle.id))
        .collect();
    let Some(pick) = left
        .get(rand::thread_rng().gen_range(0..left.len().max(1)))
        .copied()
    else {
        return Ok(http::ok(
            &json!({ "ok": true, "done": true, "current": null }),
        ));
    };
    write_emoji(&state, &open.date, &me.name, json!(pick.id), solved)?;
    Ok(http::ok(
        &json!({ "ok": true, "current": { "id": pick.id, "emoji": pick.emoji } }),
    ))
}

async fn emoji_answer(
    State(state): State<AppState>,
    auth: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    let me = auth::require(&auth)?;
    if state.rate.limited(&ip.0, "lantern-emoji", 30, 60_000) {
        return Err(ApiError::too_many("手速太快"));
    }
    let now = time::now_ms();
    let open = open_state_at(now);
    if !open.is_mid_autumn {
        return Ok(closed_response("活动尚未开始或已结束".to_owned()));
    }
    if !open.open {
        return Ok(closed_response(format!(
            "已收卷（截止 {}）",
            open.closed_after
        )));
    }
    let payload = http::json_or_empty(&body, MAX_BODY).unwrap_or_else(|_| json!({}));
    let doc = state.data.get("lantern");
    let day = day_box(&doc, &open.date);
    let current = emoji_current(day, &me.name);
    if current.is_null() {
        return Err(ApiError::bad("先抽一题"));
    }
    let mut solved = emoji_solved(day, &me.name);
    let Some(riddle) = parse_int(Some(&current))
        .and_then(|id| EMOJI_RIDDLES.iter().find(|riddle| riddle.id == id))
    else {
        write_emoji(&state, &open.date, &me.name, Value::Null, solved)?;
        return Err(ApiError::bad("题目丢失，重新抽一题"));
    };
    let answer_raw = payload.get("answer");
    if !truthy(answer_raw)
        || js_string(answer_raw.unwrap_or(&Value::Null))
            .trim()
            .is_empty()
    {
        return Err(ApiError::bad("写个答案呀"));
    }
    let answer_text = js_string(answer_raw.unwrap_or(&Value::Null));
    if !answer_ok(riddle.a, &answer_text) {
        return Ok(http::ok(&json!({ "ok": false })));
    }
    if !solved.contains(&riddle.id) {
        solved.push(riddle.id);
    }
    let score = score_value(solved.len() as f64 * 0.5);
    write_emoji(&state, &open.date, &me.name, Value::Null, solved.clone())?;
    Ok(http::ok(&json!({
        "ok": true,
        "solved": &solved,
        "score": score,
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

    const TOKEN: &str = "0123456789abcdef0123456789abcdef";
    const NAME: &str = "小明";

    fn temp_dir(label: &str) -> PathBuf {
        std::env::temp_dir().join(format!("citro-lantern-{}-{label}", std::process::id()))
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

    #[test]
    fn normalizes_answers_like_the_node_helper() {
        assert!(answer_ok(&["正大光明"], " 正大光明 "));
        assert!(answer_ok(&["正大光明"], "正 大 光明"));
        assert!(answer_ok(&["正大光明"], "正大光明！"));
        assert!(!answer_ok(&["正大光明"], ""));
        assert!(!answer_ok(&["正大光明"], "   "));
        assert!(!answer_ok(&["正大光明"], "光明正大"));
        assert_eq!(lantern_norm("  归心似箭，"), "归心似箭");
    }

    #[test]
    fn window_runs_until_three_am_next_day() -> Result<(), Box<dyn Error>> {
        let start = time::day_start_ms("2026-09-25").unwrap_or_default();
        let Some(window) = window_for("2026-09-25") else {
            return Err("missing 2026 window".into());
        };
        assert_eq!(window.start_ms, start);
        assert_eq!(window.end_ms, start + 27 * 3_600_000);
        assert_eq!(window.closed_after, "2026-09-26 03:00");
        assert!(current_window(start).is_some());
        assert!(current_window(start + 27 * 3_600_000 - 1).is_some());
        assert!(current_window(start + 27 * 3_600_000).is_none());
        assert!(current_window(start - 1).is_none());
        Ok(())
    }

    #[tokio::test]
    async fn status_reports_the_current_window_state() -> Result<(), Box<dyn Error>> {
        let (app, _state, dir) = test_app("status")?;
        let open = open_state_at(time::now_ms());
        let (status, body) = call(&app, request("GET", "/api/lantern", None, None)?).await?;
        assert_eq!(status, StatusCode::OK);
        if open.is_mid_autumn {
            assert_eq!(body["midAutumn"], json!(true));
            assert_eq!(body["riddles"].as_array().map(Vec::len), Some(30));
            assert_eq!(body["board"], json!([]));
        } else {
            assert_eq!(body["date"], json!(open.date));
            assert_eq!(body["midAutumn"], json!(false));
            assert_eq!(body["open"], json!(false));
            assert_eq!(body["riddles"], json!([]));
            assert_eq!(body["board"], json!([]));
        }
        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }

    #[tokio::test]
    async fn submissions_require_login_and_an_open_window() -> Result<(), Box<dyn Error>> {
        let (app, state, dir) = test_app("answer")?;
        seed_user(&state)?;
        let (status, body) = call(
            &app,
            request(
                "POST",
                "/api/lantern/answer",
                None,
                Some(json!({"id": 1, "answer": "正大光明"})),
            )?,
        )
        .await?;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        assert_eq!(body["err"], json!("请先登录后再操作"));

        let open = open_state_at(time::now_ms());
        let (status, body) = call(
            &app,
            request(
                "POST",
                "/api/lantern/answer",
                Some(TOKEN),
                Some(json!({"id": 999, "answer": "x"})),
            )?,
        )
        .await?;
        if open.is_mid_autumn {
            assert_eq!(status, StatusCode::BAD_REQUEST);
            assert_eq!(body["err"], json!("没有这道灯谜"));
        } else {
            assert_eq!(status, StatusCode::FORBIDDEN);
            assert_eq!(body["err"], json!("灯谜活动尚未开始或已结束"));
            assert_eq!(body["closed"], json!(true));
        }

        let (status, _body) = call(
            &app,
            request("POST", "/api/lantern/emoji/draw", None, Some(json!({})))?,
        )
        .await?;
        assert_eq!(status, StatusCode::UNAUTHORIZED);

        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }
}
