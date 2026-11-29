//! Account helpers shared by every feature module.
//!
//! The nickname is the identity key across the whole data set (posts, notes,
//! cook, games, lantern, draws, check-ins…). `migrate_identity` is the single
//! place that renames it everywhere, so /api/auth/name and /api/auth/profile
//! cannot drift apart.

use serde_json::{json, Map, Value};

use crate::{
    error::ApiResult,
    store::{DataStore, UploadKind},
    time,
};

pub const CICI_NAME: &str = "CiCi";
const COOK_SHOP_MAX: usize = 100;
const COOK_FRIDGE_MAX: usize = 200;

/// All accounts, in registration order.
pub fn all_users(data: &DataStore) -> Vec<Value> {
    data.get("users")
        .get("users")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
}

pub fn find_user(data: &DataStore, name: &str) -> Option<Value> {
    all_users(data)
        .into_iter()
        .find(|u| u.get("name").and_then(Value::as_str) == Some(name))
}

pub fn find_user_by_phone(data: &DataStore, phone: &str) -> Option<Value> {
    all_users(data)
        .into_iter()
        .find(|u| u.get("phone").and_then(Value::as_str) == Some(phone))
}

pub fn find_user_by_email(data: &DataStore, email: &str) -> Option<Value> {
    all_users(data)
        .into_iter()
        .find(|u| u.get("email").and_then(Value::as_str) == Some(email))
}

/// Public avatar URL, or `null` when the account has no avatar.
pub fn avatar_of(data: &DataStore, name: &str) -> Value {
    match find_user(data, name).and_then(|u| u.get("av").and_then(Value::as_str).map(str::to_owned))
    {
        Some(file) if !file.is_empty() => json!(format!("/api/img/avatars/{file}")),
        _ => Value::Null,
    }
}

/// Birthday as `{month, day}`; falls back to the natal-chart `birth` field.
pub fn bday_of(user: Option<&Value>) -> Value {
    let Some(user) = user else {
        return Value::Null;
    };
    let from = |key: &str| -> Option<Value> {
        let block = user.get(key)?;
        let month = block.get("month")?.as_i64()?;
        let day = block.get("day")?.as_i64()?;
        Some(json!({ "month": month, "day": day }))
    };
    from("bday")
        .or_else(|| from("birth"))
        .unwrap_or(Value::Null)
}

/// `checkinStatus(u)` from the Node server.
pub fn checkin_status(user: Option<&Value>) -> Value {
    let today = time::day_str();
    let last = user
        .and_then(|u| u.get("checkinLast"))
        .map(|v| match v {
            Value::String(s) => s.clone(),
            Value::Null => String::new(),
            other => other.to_string(),
        })
        .unwrap_or_default();
    let checked = last == today;
    let alive = checked || last == time::yesterday_str();
    let streak = if alive {
        user.and_then(|u| u.get("checkinStreak"))
            .and_then(|v| {
                v.as_i64()
                    .or_else(|| v.as_str().and_then(|s| s.trim().parse().ok()))
            })
            .unwrap_or(0)
            .max(0)
    } else {
        0
    };
    json!({
        "date": today,
        "last": last,
        "checkedInToday": checked,
        "streak": streak,
    })
}

/// `^[一-龥A-Za-z0-9_]{2,16}$` — CJK ideographs, ASCII letters, digits, `_`.
pub fn valid_name(name: &str) -> bool {
    let count = name.chars().count();
    (2..=16).contains(&count)
        && name.chars().all(|c| {
            c == '_' || c.is_ascii_alphanumeric() || ('\u{4e00}'..='\u{9fa5}').contains(&c)
        })
}

/// `^1[3-9]\d{9}$`
pub fn valid_phone(phone: &str) -> bool {
    let bytes = phone.as_bytes();
    bytes.len() == 11
        && bytes[0] == b'1'
        && (b'3'..=b'9').contains(&bytes[1])
        && bytes[2..].iter().all(u8::is_ascii_digit)
}

/// `^[^\s@]+@[^\s@]+\.[^\s@]{2,}$`
pub fn valid_email(email: &str) -> bool {
    let Some((local, domain)) = email.split_once('@') else {
        return false;
    };
    if local.is_empty() || local.chars().any(char::is_whitespace) || domain.contains('@') {
        return false;
    }
    let Some((host, tld)) = domain.rsplit_once('.') else {
        return false;
    };
    !host.is_empty()
        && tld.chars().count() >= 2
        && !domain.chars().any(char::is_whitespace)
        && !host.contains('@')
}

/// `cleanText`: normalize line endings, collapse horizontal whitespace, keep
/// paragraph breaks, cap blank runs at one, trim the ends.
pub fn clean_text(raw: &str) -> String {
    let unified = raw.replace("\r\n", "\n").replace('\r', "\n");
    let mut collapsed = String::with_capacity(unified.len());
    let mut in_spaces = false;
    for ch in unified.chars() {
        let horizontal = matches!(ch, ' ' | '\t' | '\u{0c}' | '\u{0b}');
        if horizontal {
            if !in_spaces {
                collapsed.push(' ');
                in_spaces = true;
            }
        } else {
            in_spaces = false;
            collapsed.push(ch);
        }
    }
    let mut tightened = String::with_capacity(collapsed.len());
    for ch in collapsed.chars() {
        match ch {
            '\n' => {
                while tightened.ends_with(' ') {
                    tightened.pop();
                }
                tightened.push('\n');
            }
            ' ' if tightened.ends_with('\n') => {}
            other => tightened.push(other),
        }
    }
    let mut out = String::with_capacity(tightened.len());
    let mut newlines = 0usize;
    for ch in tightened.chars() {
        if ch == '\n' {
            newlines += 1;
            if newlines <= 2 {
                out.push(ch);
            }
        } else {
            newlines = 0;
            out.push(ch);
        }
    }
    out.trim().to_owned()
}

/// Remove an uploaded file referenced by a public URL (best effort, like Node).
pub fn remove_uploaded(data: &DataStore, kind: UploadKind, url: &str) {
    let Some(name) = url.rsplit('/').next() else {
        return;
    };
    if name.is_empty() || name.len() > 96 || name.contains("..") {
        return;
    }
    let allowed = name
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'));
    if !allowed {
        return;
    }
    let path = data.upload_dir(kind).join(name);
    if let Err(err) = std::fs::remove_file(&path) {
        if err.kind() != std::io::ErrorKind::NotFound {
            tracing::warn!(path = %path.display(), error = %err, "cannot delete upload");
        }
    }
}

/// Propagate a nickname change to every document that stores it.
pub fn migrate_identity(data: &DataStore, old: &str, new: &str) -> ApiResult<()> {
    if old == new {
        return Ok(());
    }
    let old_key = format!("u:{old}");
    let new_key = format!("u:{new}");
    let old_prefix = format!("u:{old}|");
    let new_prefix = format!("u:{new}|");

    // users: rename the record itself.
    let has_users = !data.get("users").is_null();
    if has_users {
        data.update("users", |doc| {
            if let Some(users) = doc.get_mut("users").and_then(Value::as_array_mut) {
                for user in users {
                    if user.get("name").and_then(Value::as_str) == Some(old) {
                        user["name"] = json!(new);
                        user["profileDone"] = json!(true);
                    }
                }
            }
        })?;
    }

    // sessions: keep logged-in devices signed in under the new name.
    let has_sessions = !data.get("sessions").is_null();
    if has_sessions {
        data.update("sessions", |doc| {
            if let Some(tokens) = doc.get_mut("tokens").and_then(Value::as_object_mut) {
                for session in tokens.values_mut() {
                    if session.get("name").and_then(Value::as_str) == Some(old) {
                        session["name"] = json!(new);
                    }
                }
            }
        })?;
    }

    // push-devices: `devices[token].uid`
    if !data.get("push-devices").is_null() {
        data.update("push-devices", |doc| {
            if let Some(devices) = doc.get_mut("devices").and_then(Value::as_object_mut) {
                for device in devices.values_mut() {
                    if device.get("uid").and_then(Value::as_str) == Some(old) {
                        device["uid"] = json!(new);
                    }
                }
            }
        })?;
    }

    // notes
    if !data.get("notes").is_null() {
        data.update("notes", |doc| {
            if let Some(notes) = doc.get_mut("notes").and_then(Value::as_array_mut) {
                for note in notes {
                    if note.get("uid").and_then(Value::as_str) == Some(old) {
                        note["uid"] = json!(new);
                    }
                }
            }
        })?;
    }

    // cook: recipes + shopping list + fridge (merge instead of overwrite)
    if !data.get("cook").is_null() {
        data.update("cook", |doc| {
            if let Some(recipes) = doc.get_mut("recipes").and_then(Value::as_array_mut) {
                for recipe in recipes {
                    if recipe.get("uid").and_then(Value::as_str) == Some(old) {
                        recipe["uid"] = json!(new);
                    }
                    if recipe.get("fromOwner").and_then(Value::as_str) == Some(old) {
                        recipe["fromOwner"] = json!(new);
                    }
                }
            }
            if let Some(shopping) = doc.get_mut("shopping").and_then(Value::as_object_mut) {
                merge_user_list(shopping, old, new, COOK_SHOP_MAX);
            }
            if let Some(fridge) = doc.get_mut("fridge").and_then(Value::as_object_mut) {
                merge_user_list(fridge, old, new, COOK_FRIDGE_MAX);
            }
        })?;
    }

    // games: score arrays, guests (`gid`) keep their nickname.
    if !data.get("games").is_null() {
        data.update("games", |doc| {
            if let Some(board) = doc.as_object_mut() {
                for scores in board.values_mut() {
                    if let Some(rows) = scores.as_array_mut() {
                        for row in rows {
                            let guest = row.get("gid").is_some_and(|g| !g.is_null());
                            if !guest && row.get("name").and_then(Value::as_str) == Some(old) {
                                row["name"] = json!(new);
                            }
                        }
                    }
                }
            }
        })?;
    }

    // lantern: solver names + emoji votes
    if !data.get("lantern").is_null() {
        data.update("lantern", |doc| {
            if let Some(days) = doc.get_mut("days").and_then(Value::as_object_mut) {
                for boxed in days.values_mut() {
                    if let Some(solves) = boxed.get_mut("solves").and_then(Value::as_object_mut) {
                        for list in solves.values_mut() {
                            if let Some(rows) = list.as_array_mut() {
                                for row in rows {
                                    if row.get("name").and_then(Value::as_str) == Some(old) {
                                        row["name"] = json!(new);
                                    }
                                }
                            }
                        }
                    }
                    if let Some(emoji) = boxed.get_mut("emoji").and_then(Value::as_object_mut) {
                        rename_map_key(emoji, old, new);
                    }
                }
            }
        })?;
    }

    // zodiac draws: keys are `u:<name>|<key>`
    if !data.get("zodiac-draws").is_null() {
        data.update("zodiac-draws", |doc| {
            if let Some(draws) = doc.get_mut("draws").and_then(Value::as_object_mut) {
                rename_prefixed_keys(draws, &old_prefix, &new_prefix, "|");
            }
        })?;
    }

    // zodiac signs: single key `u:<name>`
    if !data.get("zodiac-signs").is_null() {
        data.update("zodiac-signs", |doc| {
            if let Some(signs) = doc.get_mut("signs").and_then(Value::as_object_mut) {
                if let Some(sign) = signs.remove(&old_key) {
                    signs.insert(new_key.clone(), sign);
                }
            }
        })?;
    }

    // daily check-ins: keys are `u:<name>|<day>`
    if !data.get("checkin-days").is_null() {
        data.update("checkin-days", |doc| {
            if let Some(days) = doc.get_mut("days").and_then(Value::as_object_mut) {
                rename_prefixed_keys(days, &old_prefix, &new_prefix, "");
            }
        })?;
    }

    // play: records, cooldowns and 6h de-duplication history
    if !data.get("play").is_null() {
        data.update("play", |doc| {
            if let Some(records) = doc.get_mut("records").and_then(Value::as_array_mut) {
                for record in records {
                    if record.get("key").and_then(Value::as_str) == Some(old_key.as_str()) {
                        record["key"] = json!(new_key);
                        record["name"] = json!(new);
                    }
                }
            }
            if let Some(cooldowns) = doc.get_mut("cooldowns").and_then(Value::as_object_mut) {
                if let Some(value) = cooldowns.remove(&old_key) {
                    cooldowns.insert(new_key.clone(), value);
                }
            }
            if let Some(history) = doc.get_mut("history").and_then(Value::as_object_mut) {
                if let Some(value) = history.remove(&old_key) {
                    history.insert(new_key.clone(), value);
                }
            }
        })?;
    }

    // reports: keep the audit trail, follow the rename
    if !data.get("reports").is_null() {
        data.update("reports", |doc| {
            if let Some(items) = doc.get_mut("items").and_then(Value::as_array_mut) {
                for item in items {
                    if item.get("reporter").and_then(Value::as_str) == Some(old) {
                        item["reporter"] = json!(new);
                    }
                    if item.get("targetUid").and_then(Value::as_str) == Some(old) {
                        item["targetUid"] = json!(new);
                        if item.get("targetNick").and_then(Value::as_str) == Some(old) {
                            item["targetNick"] = json!(new);
                        }
                    }
                }
            }
        })?;
    }

    // notification read marks
    if !data.get("notif-read").is_null() {
        data.update("notif-read", |doc| {
            if let Some(marks) = doc.get_mut("marks").and_then(Value::as_object_mut) {
                rename_map_key(marks, old, new);
            }
        })?;
    }

    Ok(())
}

fn merge_user_list(map: &mut Map<String, Value>, old: &str, new: &str, limit: usize) {
    let Some(previous) = map.remove(old) else {
        return;
    };
    let mut merged = map
        .get(new)
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if let Some(incoming) = previous.as_array() {
        merged.extend(incoming.iter().cloned());
    }
    merged.truncate(limit);
    map.insert(new.to_owned(), Value::Array(merged));
}

fn rename_map_key(map: &mut Map<String, Value>, old: &str, new: &str) {
    if let Some(value) = map.remove(old) {
        map.insert(new.to_owned(), value);
    }
}

fn rename_prefixed_keys(map: &mut Map<String, Value>, old: &str, new: &str, _suffix: &str) {
    let moved: Vec<(String, Value)> = map
        .iter()
        .filter(|(key, _)| key.starts_with(old))
        .map(|(key, value)| (format!("{new}{}", &key[old.len()..]), value.clone()))
        .collect();
    for (key, value) in moved {
        map.insert(key, value);
    }
    map.retain(|key, _| !key.starts_with(old));
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn names_follow_the_node_regex() {
        assert!(valid_name("小明"));
        assert!(valid_name("abc_12"));
        assert!(!valid_name("a"));
        assert!(!valid_name("bad name"));
        assert!(!valid_name("emoji😀"));
        assert!(!valid_name(&"x".repeat(17)));
    }

    #[test]
    fn phones_and_emails() {
        assert!(valid_phone("13800138000"));
        assert!(!valid_phone("12800138000"));
        assert!(!valid_phone("1380013800"));
        assert!(valid_email("a@b.co"));
        assert!(!valid_email("a@b.c"));
        assert!(!valid_email("a b@c.de"));
    }

    #[test]
    fn clean_text_keeps_paragraphs() {
        assert_eq!(clean_text("  a \t b \r\n\r\n\r\n c  "), "a b\n\nc");
        assert_eq!(clean_text("line \n next"), "line\nnext");
    }

    #[test]
    fn bday_falls_back_to_birth() {
        let user = json!({ "birth": { "month": 3, "day": 9 } });
        assert_eq!(bday_of(Some(&user)), json!({ "month": 3, "day": 9 }));
        assert_eq!(bday_of(None), Value::Null);
    }
}
