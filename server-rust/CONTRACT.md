# 协作契约 (CONTRACT)

本文件是并行开发时**唯一**的接口约定。动手前先读完；与本文冲突的“更优雅写法”一律不做。

## 1. 目标与非目标

- 目标：把已归档的线上 Node 实现（快照 `..\_citro-dirty-20261130\trash\trash.js`，git 历史 `9563294` 的 `trash/trash.js` 加未提交改动）的 HTTP 行为 **1:1** 搬进 Rust，包括状态码、JSON 字段、中文报错文案、限流窗口、请求体大小上限、Cookie 属性。
- 非目标：重构数据结构、改前端、改 Node 版、引入数据库。数据文件仍是 `data/*.json`（ADR-0002）。
- 判定标准：同一请求打到 Node 与 Rust，响应体逐字段一致（时间戳、随机 id 除外）。

## 2. 所有权（并行时严禁越界）

| 文件 | 谁改 |
| --- | --- |
| `src/main.rs`、`src/api/mod.rs`、`Cargo.toml` | 仅 lead |
| `src/error.rs`、`src/http.rs`、`src/state.rs`、`src/store.rs`、`src/auth.rs`、`src/upload.rs`、`src/time.rs`、`src/config.rs` | 仅 lead（需要新 helper 时在报告里提出） |
| `src/api/<feature>.rs` | 各 feature 负责人独占 |

- 每个 feature 文件必须导出 `pub fn routes() -> Router<AppState>`，并在报告里列出注册的完整路径。
- 新文件用 `src/api/<feature>.rs`，不要建子目录（除 `src/api/<feature>/mod.rs` 形式外）。

## 3. 硬性规则

1. 禁止 `unwrap()` / `expect()` / `panic!` / `todo!` / `unimplemented!`（clippy 已 deny）。用 `?`、`ok_or_else`、`unwrap_or_else`。
2. 禁止 `println!`；日志用 `tracing::{info,warn,error,debug}`。
3. 禁止新增依赖；禁止改 `Cargo.toml`。
4. 所有响应走 `http::json` / `http::ok` / `http::plain_404`，保证 `Cache-Control: no-store` 与 Content-Type 一致。
5. 所有错误走 `ApiError`（`ApiError::bad/unauthorized/forbidden/not_found/too_large/too_many/internal/bad_gateway`），消息文本从 Node 源码**原样复制**（含中文标点、空格、`～` 等）。
6. 不确定历史行为时，读线上快照 `..\_citro-dirty-20261130\trash\trash.js`（缺失时用 `git show 9563294:trash/trash.js`，注意那份较旧），不要猜。
7. 不允许持有 `DataStore` 锁跨越 `.await`。模式：`let doc = state.data.get(..)` 克隆所需数据 → drop → `await` → `state.data.update(..)` 落盘。
8. 提交前 `cargo check` 必须无 error；`cargo clippy --all-targets` 不得新增 warning。

## 4. Handler 模板

```rust
use axum::{
    extract::{Path, State},
    http::HeaderMap,
    response::Response,
    routing::{delete, get, post, put},
    Router,
};
use bytes::Bytes;
use serde_json::{json, Value};

use crate::{
    auth::Auth,
    error::{ApiError, ApiResult},
    http::{self, ClientIp, Qs},
    state::AppState,
    time,
    upload,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/thing", get(list).post(create))
        .route("/api/thing/{id}", delete(remove))
}

async fn list(State(state): State<AppState>, qs: Qs) -> ApiResult<Response> {
    let day = qs.get_or("day", &time::day_str());
    let doc = state.data.get("things");
    let items: Vec<Value> = doc
        .get("items")
        .and_then(Value::as_array)
        .map(|list| list.iter().filter(|it| it.get("day").and_then(Value::as_str) == Some(&day)).cloned().collect())
        .unwrap_or_default();
    Ok(http::ok(&json!({ "items": items })))
}

async fn create(
    State(state): State<AppState>,
    Auth(session): Auth,
    ip: ClientIp,
    body: Bytes,
) -> ApiResult<Response> {
    let me = session.ok_or_else(|| ApiError::unauthorized("请先登录后再操作"))?;
    if state.rate.limited(&ip.0, "thing", 30, 60_000) {
        return Err(ApiError::too_many("操作太频繁，请稍后再试"));
    }
    let body = http::json_body(&body, 16 * 1024, "内容太长了", "参数错误")?;
    // ...
    Ok(http::ok(&json!({ "ok": true })))
}
```

抽取器顺序：`State`、`Auth`、`ClientIp`、`Qs`、`HeaderMap` 是 parts 抽取器（任意顺序）；`Bytes` 消费 body，必须放最后。

## 5. 可用 helper（禁止重复实现）

### `crate::http`
- `json(StatusCode, &Value) -> Response`、`ok(&Value) -> Response`、`plain_404() -> Response`
- `Qs`：`get(&str) -> Option<&str>`（first-wins，已做 percent-decode，`+` → 空格）、`get_or(&str, default) -> String`、`string`、`i64`、`f64`、`bool_flag`、`pairs()`
- `ClientIp(pub String)`：已按 `X-Real-IP` → `X-Forwarded-For` 最后一段 → socket 解析
- `state.rate.limited(&ip.0, "scope", max, window_ms) -> bool`（true 表示超限）
- `json_body(&Bytes, max, too_large_msg, bad_json_msg) -> ApiResult<Value>`；`json_or_empty(&Bytes, max)`（空 body → `{}`）
- `cookie_value(&HeaderMap, name) -> Option<String>`
- `JSON_CT` 常量

### `crate::auth`
- `Auth(pub Option<Me>)` 抽取器；`Me { name, token }`
- `auth::require(&Auth) -> ApiResult<&Me>`；或直接 `session.ok_or_else(|| ApiError::unauthorized("请先登录后再操作"))?`
- `auth::new_id() -> String`（base36(now)+12 hex，和 Node `newId()` 同构）
- `auth::hash_password(String, String) -> ApiResult<String>`、`auth::verify_password(String, Option<Value>) -> bool`（均 async）
- `auth::session_cookie(&HeaderMap, &str) -> String`、`cleared_cookie`、`set_cookie_header(&mut HeaderMap, String)`
- `auth::make_token()`（32 字节 hex）

### `crate::upload`
- `image_name() -> String`（`<id>.jpg`）、`voice_name(ext) -> String`
- `parse_image_data_url(&str) -> Option<Vec<u8>>`（含魔数校验、≥64 字节）
- `parse_audio_data_url(&str) -> Option<(Vec<u8>, String)>`（bytes + 扩展名）
- `write_uploads(&[(PathBuf, Vec<u8>)]) -> bool`（全成功或回滚）
- `serve_image` / `serve_voice`（静态路由已实现，feature 代码一般不用）

### `crate::store`
- `state.data.get(name) -> Value`（深拷贝）
- `state.data.update(name, |doc: &mut Value| { .. }) -> ApiResult<Value>`（持锁执行闭包，随后原子落盘；闭包内不能再 `get/update` 同一 store，会死锁）
- `state.data.put(name, Value)`（整体替换）
- `state.data.upload_dir(UploadKind::{Avatar,PostImage,Voice,CookImage}) -> PathBuf`
- 写文件用 `tokio::fs::write(path, bytes).await`；删除用 `users::remove_uploaded(&state.data, kind, url)`

### `crate::api::users`
- `all_users`、`find_user`、`find_user_by_phone`、`find_user_by_email`
- `avatar_of(&DataStore, name) -> Value`（`/api/img/avatars/x.jpg` 或 null）
- `bday_of(Option<&Value>)`、`checkin_status(Option<&Value>)`
- `valid_name/valid_phone/valid_email`
- `clean_text(&str) -> String`（折叠空格、最多两个换行、trim）
- `remove_uploaded(&DataStore, UploadKind, url)`
- `migrate_identity(&DataStore, old, new)`（改名时迁移全部用户数据，已实现）

### `crate::time`
`now()`、`now_ms()`、`day_str()`、`day_str_of(ms)`、`yesterday_str()`、`next_day_str(day)`、`parse_day`、`day_start_ms`、`today_start_ms`、`valid_day`、`day_diff`、`plus_days`、`human_days`、`duration_since`、`DAY_MS`。**日期一律按 UTC+8**，不要直接用 `chrono::Local`。

## 6. 数据文件（键 = 文件名去掉 `.json`）

| 键 | 形状 |
| --- | --- |
| `users` | `{"users":[user...]}`，user `{name,salt,hash,createdAt,profileDone,phone?,email?,bday?,birth?,av?}` |
| `sessions` | `{"tokens":{token:{name,exp}}}` |
| `posts` | 裸数组 `[{id,uid,nick,av,text,imgs[],voice,createdAt,likes[],hugs[],likeTs{},comments[],...}]` |
| `notes` | `{"notes":[{id,uid,nick,text,createdAt,...}]}` |
| `checkin-days` | `{"days":{"u:<name>|<day>":{...}}}` |
| `cook` | `{"recipes":[...],"shopping":{...},"fridge":{...}}` |
| `notif-read` | `{"marks":{...}}` |
| `reports` | `{"items":[...]}` |
| `lantern` | `{"days":{...}}` |
| `zodiac-signs` | `{"signs":{...}}` / `zodiac-fort` `{"days":{...}}` / `zodiac-draw` `{"draws":{...}}` |
| `astro-interpret` | `{"items":{...}}` |
| `history-today` | 裸数组或对象（以 Node 为准） |
| `push-devices` | `{"devices":{token:{...}}}` |
| `games` | 裸 map |

写入前先读对应 Node 代码确认字段名大小写；**多写字段 = 破坏兼容**。

## 7. 限流与大小限制

- 每个需要限流的路由在 Node 里都有 `limited(ip, '<scope>', max, windowMs)`；scope 名、max、window 必须一致，否则并发测试会漂移。
- `readBody(req, max)` → `http::json_body(&body, max, tooLargeMsg, badJsonMsg)`。Node 默认 16 KB；大请求路由（发帖、头像、菜谱图、声音）按源码里的数字。
- 超限状态码：Node 用 413，消息多为 `内容太大了` / `图片太大了`，照抄。

## 8. 认证与 Cookie

- 需要登录的路由：`Auth(session): Auth`，然后取 `me`；**不要**自己解析 Cookie/Header。
- 登录态写入用 `auth::set_cookie_header(resp.headers_mut(), auth::session_cookie(&headers, &token))`。
- 退出登录用 `cleared_cookie`。

## 9. 测试要求

- 每个模块至少覆盖：正常路径 1 条、参数错误 1 条、未登录 1 条（若需要登录）。
- 测试放在同文件 `#[cfg(test)] mod tests`，用 `tower::ServiceExt::oneshot` 打 `crate::api::router()`（需要 `AppState` + 临时目录）。
- 断言 JSON 字段与中文文案，不要只断言状态码。
- `cargo test` 必须全绿；测试同样禁止 `unwrap()`（用 `expect` 也不行，clippy 已 deny）——用 `assert!(x.is_ok())` 或 `match`。测试里若确需，写 `#[allow(clippy::unwrap_used)]` 并说明原因。

## 10. 报告格式（写回给 lead）

```
模块: <feature>
新增文件: src/api/<feature>.rs
路由: GET /api/... ; POST /api/...
数据文件: <keys>
偏离项: <无 / 逐条说明为什么无法 1:1>
cargo check: pass
cargo test: pass (N tests)
```

偏离项必须显式写“无”，否则视为未检查。

## 11. 定位 Node 源码（已归档）

Node 后端自 2026-11-30 起不再部署，源码只存在于删除前的快照与落库的归档：线上同版本是 `..\_citro-dirty-20261130\trash\trash.js`（sha256 `a26a3aa4…c77f6`），服务器副本在 `/www/backup/node-backend-20261130-061320/trash.js`；再早的版本可用 `git show 9563294:trash/trash.js` 取出（缺 `/api/play/puns` 等改动）。

- 路由分发集中在 `trash.js` 末尾的 `if (path === '...')` / `if (m = path.match(/^.../))` 链。
- 用 `Select-String -Path /tmp/trash.js -Pattern "'/api/checkin'"` 找入口，再往上读对应 `async function`。
- 公共工具函数在文件上半部分（`send`、`readBody`、`limited`、`needAuth`、`cleanText`、`newId`、`serveImg`、`parseDataUrl` 等），行为已在 Rust 侧实现，不要重写。
## 12. 后续新增的 Rust 活动接口（无对应 Node 历史路由）

以下接口由 Rust 线上新增（Worker 备用实现未同步），统一挂在 `/api/...`（公网经 Nginx `/trashapi/api/...` 访问）：

- **2027 许愿空间**（`src/api/newyear.rs`）：
  - `GET /api/activity/newyear/photos` → `{ ok, photos: [{ id, imageUrl, caption, author, createdAt, color }], total, serverTime }`，按 `createdAt` 倒序最多 240 张；`imageUrl` 为 `/api/activity/newyear/img/<file>`（前端拼 `apiBase` 访问，公网即 `https://citro.cn/trashapi/api/activity/newyear/img/...`）。
  - `GET /api/activity/newyear/my-photos` → `{ ok, photos: [...], total }`（未登录返回空列表；登录后优先按服务端存储的 `ownerName` 匹配本人照片，`ownerName` 为空的历史记录回退按非匿名的 `author == 昵称` 匹配，按 `createdAt` 倒序，供「穿越」个人 12 张解锁与素材使用）。
  - `POST /api/activity/newyear/photos` → body `{ image: dataURL, caption (必填, ≤120字), author? (≤20字), color?: gold|red|jade }`；`Auth` 会话有效时强制用账号昵称署名。前端允许选 ≤ 30MB 原图并在上传前自动压缩为 JPEG（最长边 ≤ 1920、压到解码 ≤ 4MB）；服务端接收压缩后图片解码 ≤ 5MB、JSON body ≤ 12MB 且校验 magic bytes，按 IP 限流 20 次 / 10 分钟；滚动保留 240 张并清理淘汰图片文件。返回 `{ ok, photo, editKey, total }`。
  - `GET /api/activity/newyear/img/{file}` → `upload::serve_image`（immutable 缓存、ETag/304、Content-Type 按 magic bytes 识别）。
  - `GET /api/activity/newyear/wishes` → `{ ok, wishes: [{ id, text, color, createdAt }], serverTime }`（按 `createdAt` 升序最多 400 条，公开字段不含 `ownerName`）。
  - `POST /api/activity/newyear/wishes` → body `{ text (必填, 折叠空白后 ≤60字), color?: gold|red|jade }` → `{ ok, wish }`，按 IP 限流 60 次 / 10 分钟（兼容前端最多 20 条本地心愿迁移）。
  - 存储：文档 `activity-newyear-photos`、`activity-newyear-wishes`（`DataStore` / MySQL `docs`）+ 图片目录 `<data_dir>/newyearimgs`。
