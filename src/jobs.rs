//! Background maintenance, mirroring the Node server's timers.
//!
//! * `prune_sessions` — drop expired tokens every hour.
//! * `prune_cook_images` — delete orphaned recipe images older than 7 days,
//!   every 6 hours. Referenced covers/steps are collected from `cook.json`.

use std::{collections::HashSet, path::Path, time::Duration};

use serde_json::Value;

use crate::{state::AppState, time};

const HOUR: Duration = Duration::from_secs(3_600);
const SIX_HOURS: Duration = Duration::from_secs(6 * 3_600);
const ORPHAN_MAX_AGE_MS: i64 = 7 * time::DAY_MS;

pub fn spawn(state: AppState) {
    let sessions = state.clone();
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(HOUR);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            ticker.tick().await;
            if let Err(err) = prune_sessions(&sessions) {
                tracing::warn!(error = %err, "session prune failed");
            }
        }
    });

    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(SIX_HOURS);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            ticker.tick().await;
            if let Err(err) = prune_cook_images(&state) {
                tracing::warn!(error = %err, "cook image prune failed");
            }
        }
    });
}

fn prune_sessions(state: &AppState) -> Result<(), crate::error::ApiError> {
    let now = time::now_ms();
    state.data.update("sessions", |doc| {
        if let Some(tokens) = doc.get_mut("tokens").and_then(Value::as_object_mut) {
            tokens.retain(|_, session| {
                session.get("exp").and_then(Value::as_i64).unwrap_or(0) >= now
            });
        }
    })?;
    Ok(())
}

fn prune_cook_images(state: &AppState) -> Result<(), crate::error::ApiError> {
    let cook = state.data.get("cook");
    let mut referenced: HashSet<String> = HashSet::new();
    if let Some(recipes) = cook.get("recipes").and_then(Value::as_array) {
        for recipe in recipes {
            if let Some(cover) = recipe.get("cover").and_then(Value::as_str) {
                if let Some(name) = file_name(cover) {
                    referenced.insert(name);
                }
            }
            if let Some(steps) = recipe.get("steps").and_then(Value::as_array) {
                for step in steps {
                    if let Some(img) = step.get("img").and_then(Value::as_str) {
                        if let Some(name) = file_name(img) {
                            referenced.insert(name);
                        }
                    }
                }
            }
        }
    }

    let dir = state.data.upload_dir(crate::store::UploadKind::CookImage);
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return Ok(());
    };
    let cutoff = time::now_ms() - ORPHAN_MAX_AGE_MS;
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if referenced.contains(name) {
            continue;
        }
        let old_enough = entry
            .metadata()
            .ok()
            .and_then(|meta| meta.modified().ok())
            .and_then(|mtime| mtime.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|age| (age.as_millis() as i64) < cutoff)
            .unwrap_or(false);
        if old_enough {
            if let Err(err) = std::fs::remove_file(&path) {
                tracing::warn!(path = %path.display(), error = %err, "cannot delete orphan image");
            }
        }
    }
    Ok(())
}

fn file_name(url_or_name: &str) -> Option<String> {
    let name = url_or_name.rsplit('/').next()?;
    (!name.is_empty() && !name.contains("..")).then(|| name.to_owned())
}

#[allow(dead_code)]
fn exists(path: &Path) -> bool {
    path.exists()
}
