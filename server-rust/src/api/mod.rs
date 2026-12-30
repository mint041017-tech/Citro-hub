//! Route table. Each feature module owns its handlers and exposes `routes()`;
//! this file only wires them together (plus the few cross-cutting endpoints).

pub mod activity;
pub mod ai;
pub mod astro;
pub mod auth;
pub mod cards;
pub mod checkin;
pub mod cook;
pub mod draw;
pub mod games;
pub mod lantern;
pub mod misc;
pub mod newyear;
pub mod posts;
pub mod push;
pub mod users;
pub mod zodiac;

use axum::{
    extract::{Path, State},
    http::HeaderMap,
    response::Response,
    routing::get,
    Router,
};
use serde_json::json;

use crate::{http, state::AppState, store::UploadKind, time, upload};

pub fn router() -> Router<AppState> {
    Router::new()
        .merge(activity::routes())
        .merge(ai::routes())
        .merge(astro::routes())
        .merge(auth::routes())
        .merge(cards::routes())
        .merge(checkin::routes())
        .merge(cook::routes())
        .merge(draw::routes())
        .merge(games::routes())
        .merge(lantern::routes())
        .merge(misc::routes())
        .merge(newyear::routes())
        .merge(posts::routes())
        .merge(push::routes())
        .merge(zodiac::routes())
        .route("/", get(status))
        .route("/api/img/{kind}/{file}", get(image))
        .route("/api/voice/{file}", get(voice))
}

/// `GET /` — cheap liveness probe used by the deploy panel.
pub async fn status(State(state): State<AppState>) -> Response {
    let posts = state
        .data
        .get("posts")
        .as_array()
        .map(Vec::len)
        .unwrap_or(0);
    let users = users::all_users(&state.data).len();
    http::ok(&json!({
        "ok": true,
        "name": "chimu-api",
        "date": time::day_str(),
        "posts": posts,
        "users": users,
    }))
}

async fn image(
    State(state): State<AppState>,
    Path((kind, file)): Path<(String, String)>,
    headers: HeaderMap,
) -> Response {
    let bucket = match kind.as_str() {
        "avatars" => UploadKind::Avatar,
        "posts" => UploadKind::PostImage,
        "cook" => UploadKind::CookImage,
        _ => return http::plain_404(),
    };
    upload::serve_image(&state.data.upload_dir(bucket), &file, &headers).await
}

async fn voice(
    State(state): State<AppState>,
    Path(file): Path<String>,
    headers: HeaderMap,
) -> Response {
    upload::serve_voice(&state.data.upload_dir(UploadKind::Voice), &file, &headers).await
}
