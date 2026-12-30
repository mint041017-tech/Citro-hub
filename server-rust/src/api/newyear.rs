//! 2027 New Year wish-space activity: shared star photos and shared wishes.
//! Authenticated Citro users are always credited with their account nickname.

use axum::{
    body::Bytes,
    extract::{Path, State},
    http::HeaderMap,
    response::Response,
    routing::get,
    Router,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::{
    auth::{self, Auth},
    error::{ApiError, ApiResult},
    http::{self, ClientIp},
    state::AppState,
    time, upload,
};

const PHOTOS_DOC: &str = "activity-newyear-photos";
const WISHES_DOC: &str = "activity-newyear-wishes";
const IMAGE_DIR: &str = "newyearimgs";

const MAX_STORED_PHOTOS: usize = 240;
const MAX_STORED_WISHES: usize = 400;
const MAX_IMAGE_BYTES: usize = 5 * 1024 * 1024;
const MAX_JSON_BODY: usize = 12 * 1024 * 1024;
const CAPTION_LIMIT: usize = 120;
const AUTHOR_LIMIT: usize = 20;
const WISH_TEXT_LIMIT: usize = 60;
const PHOTO_RATE_MAX: usize = 20;
const WISH_RATE_MAX: usize = 60;
const RATE_WINDOW_MS: i64 = 10 * 60_000;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route(
            "/api/activity/newyear/photos",
            get(list_photos).post(upload_photo),
        )
        .route("/api/activity/newyear/my-photos", get(list_my_photos))
        .route("/api/activity/newyear/img/{file}", get(image))
        .route(
            "/api/activity/newyear/wishes",
            get(list_wishes).post(create_wish),
        )
}

fn image_dir(state: &AppState) -> std::path::PathBuf {
    state.data.root().join(IMAGE_DIR)
}

fn clean_text(raw: Option<&str>, max_chars: usize) -> String {
    let Some(text) = raw else {
        return String::new();
    };
    let filtered: String = text.chars().filter(|c| !c.is_control()).collect();
    let taken: String = filtered.trim().chars().take(max_chars).collect();
    taken.trim().to_owned()
}

fn clean_wish_text(raw: Option<&str>, max_chars: usize) -> String {
    let joined = raw
        .unwrap_or_default()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    joined
        .chars()
        .take(max_chars)
        .collect::<String>()
        .trim()
        .to_owned()
}

fn color_of(payload: &Value) -> &'static str {
    match payload.get("color").and_then(Value::as_str) {
        Some("red") => "red",
        Some("jade") => "jade",
        _ => "gold",
    }
}

fn items_of(doc: &Value) -> Vec<Value> {
    doc.get("items")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
}

fn ts_of(item: &Value, field: &str) -> i64 {
    item.get(field).and_then(Value::as_i64).unwrap_or(0)
}

fn public_photo(item: &Value) -> Value {
    let file = item.get("file").and_then(Value::as_str).unwrap_or_default();
    json!({
        "id": item.get("id").and_then(Value::as_str).unwrap_or_default(),
        "imageUrl": format!("/api/activity/newyear/img/{file}"),
        "caption": item.get("caption").and_then(Value::as_str).unwrap_or_default(),
        "author": item.get("author").and_then(Value::as_str).unwrap_or("匿名星友"),
        "createdAt": ts_of(item, "createdAt"),
        "color": item.get("color").and_then(Value::as_str).unwrap_or("gold"),
    })
}

fn public_wish(item: &Value) -> Value {
    json!({
        "id": item.get("id").and_then(Value::as_str).unwrap_or_default(),
        "text": item.get("text").and_then(Value::as_str).unwrap_or_default(),
        "color": item.get("color").and_then(Value::as_str).unwrap_or("gold"),
        "createdAt": ts_of(item, "createdAt"),
    })
}

async fn list_photos(State(state): State<AppState>) -> ApiResult<Response> {
    let doc = state.data.get(PHOTOS_DOC);
    let mut items = items_of(&doc);
    let stored = items.len();
    items.sort_by_key(|item| std::cmp::Reverse(ts_of(item, "createdAt")));
    let photos: Vec<Value> = items
        .iter()
        .take(MAX_STORED_PHOTOS)
        .map(public_photo)
        .collect();
    Ok(http::ok(&json!({
        "ok": true,
        "photos": photos,
        "total": stored,
        "serverTime": time::now_ms(),
    })))
}

async fn list_my_photos(State(state): State<AppState>, session: Auth) -> ApiResult<Response> {
    let Some(name) = session.name().map(str::trim).filter(|n| !n.is_empty()) else {
        return Ok(http::ok(&json!({ "ok": true, "photos": [], "total": 0 })));
    };
    let doc = state.data.get(PHOTOS_DOC);
    let mut items: Vec<Value> = items_of(&doc)
        .into_iter()
        .filter(|item| {
            let owner = item
                .get("ownerName")
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or_default();
            if !owner.is_empty() {
                return owner == name;
            }
            let author = item
                .get("author")
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or_default();
            !author.is_empty() && author != "匿名星友" && author == name
        })
        .collect();
    let total = items.len();
    items.sort_by_key(|item| std::cmp::Reverse(ts_of(item, "createdAt")));
    let photos: Vec<Value> = items
        .iter()
        .take(MAX_STORED_PHOTOS)
        .map(public_photo)
        .collect();
    Ok(http::ok(&json!({
        "ok": true,
        "photos": photos,
        "total": total,
    })))
}

async fn upload_photo(
    State(state): State<AppState>,
    session: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    if state
        .rate
        .limited(&ip.0, "newyear-photo", PHOTO_RATE_MAX, RATE_WINDOW_MS)
    {
        return Err(ApiError::too_many("挂照片太频繁啦，歇口气再试"));
    }
    let payload = http::json_or_empty(&body, MAX_JSON_BODY)?;
    let caption = clean_text(
        payload.get("caption").and_then(Value::as_str),
        CAPTION_LIMIT,
    );
    if caption.is_empty() {
        return Err(ApiError::bad("请给照片写一句注释"));
    }
    let raw_img = payload
        .get("image")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let Some(bytes) = upload::parse_image_data_url(raw_img) else {
        return Err(ApiError::bad("只支持 JPG / PNG / WebP 图片"));
    };
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err(ApiError::too_large("照片太大了，请压缩后再试"));
    }

    let author = match session.name() {
        Some(name) if !clean_text(Some(name), AUTHOR_LIMIT).is_empty() => {
            clean_text(Some(name), AUTHOR_LIMIT)
        }
        _ => {
            let custom = clean_text(payload.get("author").and_then(Value::as_str), AUTHOR_LIMIT);
            if custom.is_empty() {
                "匿名星友".to_owned()
            } else {
                custom
            }
        }
    };

    let edit_key = auth::make_token();
    let item = json!({
        "id": auth::new_id(),
        "file": upload::image_name(),
        "caption": caption,
        "author": author,
        "ownerName": session.name().unwrap_or_default(),
        "createdAt": time::now_ms(),
        "color": color_of(&payload),
        "editHash": hex::encode(Sha256::digest(edit_key.as_bytes())),
    });
    let file_name = item
        .get("file")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();

    let dir = image_dir(&state);
    if tokio::fs::create_dir_all(&dir).await.is_err() {
        return Err(ApiError::internal("照片目录创建失败"));
    }
    let path = dir.join(&file_name);
    if tokio::fs::write(&path, &bytes).await.is_err() {
        return Err(ApiError::internal("照片保存失败，请重试"));
    }

    let mut evicted: Vec<String> = Vec::new();
    let updated = state.data.update(PHOTOS_DOC, |doc| {
        if !doc.is_object() {
            *doc = json!({ "items": [], "totalUploads": 0 });
        }
        let prev_total = doc.get("totalUploads").and_then(Value::as_u64).unwrap_or(0);
        if !doc.get("items").map(Value::is_array).unwrap_or(false) {
            doc["items"] = json!([]);
        }
        if let Some(arr) = doc.get_mut("items").and_then(Value::as_array_mut) {
            arr.push(item.clone());
            while arr.len() > MAX_STORED_PHOTOS {
                let oldest = arr.remove(0);
                if let Some(f) = oldest.get("file").and_then(Value::as_str) {
                    evicted.push(f.to_owned());
                }
            }
        }
        doc["totalUploads"] = json!(prev_total + 1);
    });

    let updated = match updated {
        Ok(value) => value,
        Err(err) => {
            let _ = tokio::fs::remove_file(&path).await;
            return Err(err);
        }
    };

    for old in evicted {
        let _ = tokio::fs::remove_file(dir.join(old)).await;
    }
    let total = updated
        .get("totalUploads")
        .and_then(Value::as_u64)
        .unwrap_or(1);
    Ok(http::ok(&json!({
        "ok": true,
        "photo": public_photo(&item),
        "editKey": edit_key,
        "total": total,
    })))
}

async fn image(
    State(state): State<AppState>,
    Path(file): Path<String>,
    headers: HeaderMap,
) -> Response {
    upload::serve_image(&image_dir(&state), &file, &headers).await
}

async fn list_wishes(State(state): State<AppState>) -> ApiResult<Response> {
    let doc = state.data.get(WISHES_DOC);
    let mut items = items_of(&doc);
    items.sort_by_key(|item| ts_of(item, "createdAt"));
    let start = items.len().saturating_sub(MAX_STORED_WISHES);
    let wishes: Vec<Value> = items[start..].iter().map(public_wish).collect();
    Ok(http::ok(&json!({
        "ok": true,
        "wishes": wishes,
        "serverTime": time::now_ms(),
    })))
}

async fn create_wish(
    State(state): State<AppState>,
    session: Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    if state
        .rate
        .limited(&ip.0, "newyear-wish", WISH_RATE_MAX, RATE_WINDOW_MS)
    {
        return Err(ApiError::too_many("心愿写得太快啦，稍等一下再试"));
    }
    let payload = http::json_or_empty(&body, 64 * 1024)?;
    let text = clean_wish_text(payload.get("text").and_then(Value::as_str), WISH_TEXT_LIMIT);
    if text.is_empty() {
        return Err(ApiError::bad("愿望不能为空"));
    }
    let item = json!({
        "id": auth::new_id(),
        "text": text,
        "color": color_of(&payload),
        "ownerName": session.name().unwrap_or_default(),
        "createdAt": time::now_ms(),
    });
    state.data.update(WISHES_DOC, |doc| {
        if !doc.is_object() {
            *doc = json!({ "items": [] });
        }
        if !doc.get("items").map(Value::is_array).unwrap_or(false) {
            doc["items"] = json!([]);
        }
        if let Some(arr) = doc.get_mut("items").and_then(Value::as_array_mut) {
            arr.push(item.clone());
            while arr.len() > MAX_STORED_WISHES {
                arr.remove(0);
            }
        }
    })?;
    Ok(http::ok(&json!({ "ok": true, "wish": public_wish(&item) })))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        config::{ApnsConfig, Config},
        store::DataStore,
    };
    use axum::{
        body::{Body, Bytes},
        http::{Request, StatusCode},
        Router,
    };
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    type Json = Value;
    const TOKEN: &str = "0123456789abcdef0123456789abcdef";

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
            std::env::temp_dir().join(format!("citro-newyear-test-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let data = DataStore::open(&dir).ok()?;
        let exp = time::now_ms() + 3_600_000;
        let sessions = json!({
            "tokens": {
                TOKEN: { "name": "阿橘", "exp": exp },
                "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb": { "name": "小明", "exp": exp }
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
        let app = crate::api::router()
            .with_state(state)
            .layer(axum::extract::DefaultBodyLimit::max(32 * 1024 * 1024));
        Some(Fixture { app, dir })
    }

    fn data_url() -> String {
        use base64::{engine::general_purpose::STANDARD, Engine as _};
        let mut jpeg = vec![0u8; 160];
        jpeg[0] = 0xff;
        jpeg[1] = 0xd8;
        jpeg[2] = 0xff;
        jpeg[3] = 0xe0;
        format!("data:image/jpeg;base64,{}", STANDARD.encode(&jpeg))
    }

    fn request(
        method: &str,
        uri: &str,
        token: Option<&str>,
        ip: &str,
        body: Json,
    ) -> Request<Body> {
        let mut builder = Request::builder()
            .method(method)
            .uri(uri)
            .header("content-type", "application/json")
            .header("x-real-ip", ip);
        if let Some(t) = token {
            builder = builder.header("x-trash-token", t);
        }
        builder
            .body(Body::from(body.to_string()))
            .unwrap_or_else(|_| Request::new(Body::empty()))
    }

    async fn send(app: &Router, request: Request<Body>) -> (StatusCode, Json) {
        let response = app
            .clone()
            .oneshot(request)
            .await
            .unwrap_or_else(|never| match never {});
        let status = response.status();
        let bytes = response
            .into_body()
            .collect()
            .await
            .map(|c| c.to_bytes())
            .unwrap_or_default();
        let value = serde_json::from_slice::<Json>(&bytes).unwrap_or(Json::Null);
        (status, value)
    }

    #[tokio::test]
    async fn photos_upload_list_and_author_rules() {
        let Some(fx) = fixture("photos") else { return };
        let (status, guest) = send(
            &fx.app,
            request(
                "POST",
                "/api/activity/newyear/photos",
                None,
                "203.0.113.11",
                json!({ "image": data_url(), "caption": "  一起看烟花  ", "author": "路人甲", "color": "jade" }),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{guest}");
        assert_eq!(guest["ok"], true);
        assert_eq!(guest["photo"]["author"], "路人甲");
        assert_eq!(guest["photo"]["caption"], "一起看烟花");
        assert_eq!(guest["photo"]["color"], "jade");
        assert!(guest["photo"].get("ownerName").is_none());
        assert!(guest["photo"].get("editHash").is_none());
        let url = guest["photo"]["imageUrl"]
            .as_str()
            .unwrap_or_default()
            .to_owned();
        assert!(url.starts_with("/api/activity/newyear/img/"));

        let img_req = Request::builder()
            .method("GET")
            .uri(&url)
            .body(Body::empty())
            .unwrap_or_else(|_| Request::new(Body::empty()));
        let img_res = match fx.app.clone().oneshot(img_req).await {
            Ok(r) => r,
            Err(never) => match never {},
        };
        assert_eq!(img_res.status(), StatusCode::OK);
        let img_bytes: Bytes = img_res
            .into_body()
            .collect()
            .await
            .map(|c| c.to_bytes())
            .unwrap_or_default();
        assert_eq!(&img_bytes[..3], &[0xff, 0xd8, 0xff]);

        let (status, member) = send(
            &fx.app,
            request(
                "POST",
                "/api/activity/newyear/photos",
                Some(TOKEN),
                "203.0.113.12",
                json!({ "image": data_url(), "caption": "新年好", "author": "冒充别人", "color": "bad" }),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{member}");
        assert_eq!(member["photo"]["author"], "阿橘");
        assert_eq!(member["photo"]["color"], "gold");

        let (status, list) = send(
            &fx.app,
            request(
                "GET",
                "/api/activity/newyear/photos",
                None,
                "203.0.113.13",
                json!({}),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(list["photos"].as_array().map(Vec::len), Some(2));

        let (st1, _) = send(
            &fx.app,
            request(
                "POST",
                "/api/activity/newyear/photos",
                None,
                "203.0.113.14",
                json!({ "image": data_url() }),
            ),
        )
        .await;
        assert_eq!(st1, StatusCode::BAD_REQUEST);
        let (st2, _) = send(
            &fx.app,
            request(
                "POST",
                "/api/activity/newyear/photos",
                None,
                "203.0.113.15",
                json!({ "caption": "x", "image": "data:text/plain;base64,AAAA" }),
            ),
        )
        .await;
        assert_eq!(st2, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn my_photos_only_returns_authenticated_owner() {
        let Some(fx) = fixture("my-photos") else {
            return;
        };
        let (st_guest, _) = send(
            &fx.app,
            request(
                "POST",
                "/api/activity/newyear/photos",
                None,
                "203.0.113.41",
                json!({ "image": data_url(), "caption": "游客照", "author": "阿橘" }),
            ),
        )
        .await;
        assert_eq!(st_guest, StatusCode::OK);

        for (token, ip, caption) in [
            (Some(TOKEN), "203.0.113.42", "阿橘1"),
            (Some(TOKEN), "203.0.113.42", "阿橘2"),
            (
                Some("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"),
                "203.0.113.43",
                "小明1",
            ),
        ] {
            let (st, _) = send(
                &fx.app,
                request(
                    "POST",
                    "/api/activity/newyear/photos",
                    token,
                    ip,
                    json!({ "image": data_url(), "caption": caption }),
                ),
            )
            .await;
            assert_eq!(st, StatusCode::OK);
        }

        let (anon_st, anon_res) = send(
            &fx.app,
            request(
                "GET",
                "/api/activity/newyear/my-photos",
                None,
                "203.0.113.44",
                json!({}),
            ),
        )
        .await;
        assert_eq!(anon_st, StatusCode::OK);
        assert_eq!(anon_res["photos"].as_array().map(Vec::len), Some(0));
        assert_eq!(anon_res["total"], 0);

        let (my_st, my_res) = send(
            &fx.app,
            request(
                "GET",
                "/api/activity/newyear/my-photos",
                Some(TOKEN),
                "203.0.113.45",
                json!({}),
            ),
        )
        .await;
        assert_eq!(my_st, StatusCode::OK);
        assert_eq!(my_res["total"], 3);
        assert_eq!(my_res["photos"].as_array().map(Vec::len), Some(3));
        assert!(my_res["photos"].as_array().is_some_and(|arr| {
            let captions: Vec<&str> = arr.iter().filter_map(|p| p["caption"].as_str()).collect();
            captions.contains(&"游客照")
                && captions.contains(&"阿橘1")
                && captions.contains(&"阿橘2")
        }));
        assert!(my_res["photos"]
            .get("0")
            .and_then(|p| p.get("ownerName"))
            .is_none());

        let (_, ming_res) = send(
            &fx.app,
            request(
                "GET",
                "/api/activity/newyear/my-photos",
                Some("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"),
                "203.0.113.46",
                json!({}),
            ),
        )
        .await;
        assert_eq!(ming_res["total"], 1);
        assert_eq!(ming_res["photos"][0]["caption"], "小明1");
    }

    #[tokio::test]
    async fn photo_relaxed_size_limits() {
        use base64::{engine::general_purpose::STANDARD, Engine as _};
        let Some(fx) = fixture("photo-limits") else {
            return;
        };
        let mut medium = vec![0u8; 2_500_000];
        medium[0] = 0xff;
        medium[1] = 0xd8;
        medium[2] = 0xff;
        let medium_url = format!("data:image/jpeg;base64,{}", STANDARD.encode(&medium));
        let (status, res) = send(
            &fx.app,
            request(
                "POST",
                "/api/activity/newyear/photos",
                None,
                "203.0.113.31",
                json!({ "image": medium_url, "caption": "2.5MB 压缩图" }),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{res}");

        let mut huge = vec![0u8; MAX_IMAGE_BYTES + 1024];
        huge[0] = 0xff;
        huge[1] = 0xd8;
        huge[2] = 0xff;
        let huge_url = format!("data:image/jpeg;base64,{}", STANDARD.encode(&huge));
        let (status, res2) = send(
            &fx.app,
            request(
                "POST",
                "/api/activity/newyear/photos",
                None,
                "203.0.113.32",
                json!({ "image": huge_url, "caption": "超限图" }),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE, "{res2}");
        assert_eq!(res2["err"], "照片太大了，请压缩后再试");
    }

    #[tokio::test]
    async fn wishes_shared_and_sanitized() {
        let Some(fx) = fixture("wishes") else { return };
        let (status, w1) = send(
            &fx.app,
            request(
                "POST",
                "/api/activity/newyear/wishes",
                None,
                "203.0.113.21",
                json!({ "text": "  愿\n新的一年\t平安  ", "color": "red" }),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{w1}");
        assert_eq!(w1["wish"]["text"], "愿 新的一年 平安");
        assert_eq!(w1["wish"]["color"], "red");
        assert!(w1["wish"].get("ownerName").is_none());

        let long_text = "星".repeat(80);
        let (status, w2) = send(
            &fx.app,
            request(
                "POST",
                "/api/activity/newyear/wishes",
                Some(TOKEN),
                "203.0.113.22",
                json!({ "text": long_text, "color": "jade" }),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{w2}");
        assert_eq!(
            w2["wish"]["text"].as_str().map(|s| s.chars().count()),
            Some(60)
        );

        let (status, list) = send(
            &fx.app,
            request(
                "GET",
                "/api/activity/newyear/wishes",
                None,
                "203.0.113.23",
                json!({}),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(list["wishes"].as_array().map(Vec::len), Some(2));

        let (status, empty) = send(
            &fx.app,
            request(
                "POST",
                "/api/activity/newyear/wishes",
                None,
                "203.0.113.24",
                json!({ "text": "   " }),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{empty}");
    }
}
