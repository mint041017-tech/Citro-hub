# Citro 项目记忆 · 当前快照

> 人读摘要。增量记录见 `memory/agents/*.jsonl`；架构决定见 `docs/adr/`。
> 最后更新：2026-11-30（Rust 迁移完成，三套 parity 脚本全绿）

## 目标

把 `..\Citro\trash\trash.js`（Node，单文件 ~5.8k 行）的 HTTP 后端 1:1 迁移为 Rust，前端、数据结构、部署方式保持不动；同时建立多 agent 协作的长期记忆与代码规范。

## 架构（已定）

- `server-rust/`，单 crate `citro-api`，bin 同名；**axum 0.8 + tokio**，`reqwest`(rustls) 出站。
- 存储：沿用 `data/*.json`，`DataStore` 内存缓存 + 单锁 + 临时文件原子替换（ADR-0002）。
- 错误：唯一 `ApiError`，线上格式 `{"err":"中文"}`；500 一律 `服务器内部错误`。
- 认证：Cookie `trash_token`（HttpOnly, 30 天）+ `X-Trash-Token` 兜底；scrypt N=16384,r=8,p=1,64B，与 Node 参数一致，存量口令可直接校验。
- 路由：同一 Router 同时挂在 `/` 与 `/trashapi`（Node 会剥离该前缀）。
- CORS/限流/静态资源响应头全部中间件化，行为对齐 Node。

## 模块进度

| 模块 | 文件 | 状态 |
| --- | --- | --- |
| 基础设施（config/store/http/auth/upload/time/error/jobs） | `server-rust/src/*.rs` | ✅ 完成，clippy 干净 |
| 状态/静态资源路由 | `server-rust/src/api/mod.rs` | ✅ |
| 账号（QR 登录、注册、登录、改名、资料、注销、头像） | `server-rust/src/api/auth.rs` | ✅ |
| 用户工具与改名迁移 | `server-rust/src/api/users.rs` | ✅ |
| 社区（posts/notes/report/评论/点赞/抱抱） | `server-rust/src/api/posts.rs` | ✅ |
| 打卡 | `server-rust/src/api/checkin.rs` | ✅ |
| 灯笼 / 星座 / 抽签 | `server-rust/src/api/lantern.rs`、`zodiac.rs`、`draw.rs` | ✅ |
| 做饭 | `server-rust/src/api/cook.rs` | ✅ |
| 小游戏 | `server-rust/src/api/games.rs` | ✅ |
| 星盘 | `server-rust/src/api/astro.rs` | ✅ |
| 卡牌 + 杂项（home/todo/calendar/ledger/mbti/kei/moyu/history） | `server-rust/src/api/cards.rs`、`misc.rs` | ✅ |
| 推送与通知 | `server-rust/src/api/push.rs` | ✅ |
| AI/ASR/天气/play 代理 | `server-rust/src/api/ai.rs` | ✅ |
| 后台任务（会话清理、菜图清理、CiCi bot） | `server-rust/src/jobs.rs` | 部分（两个清理已实现，CiCi 未移植） |

## 关键兼容点（改代码前必看）

- `X-Forwarded-For` 取**最后一段**（防伪造），`X-Real-IP` 优先。
- 查询参数 first-wins（`Qs`）；`+` 解码为空格。
- 图片一律存 `.jpg` 文件名（内容可能是 PNG/WebP，读取时嗅探）。
- 图片 URL `/api/img/{avatars|posts|cook}/{name}`；语音 `/api/voice/{name}`。
- 静态资源：`immutable` 缓存、ETag `"<size hex>-<mtime ms hex>"`、语音支持单段 Range。
- 改名/注销需要迁移全部用户数据（`users::migrate_identity` 已实现）。
- 日期一律 UTC+8（`time` 模块）。

## 构建

```powershell
$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"
cd server-rust
cargo check
cargo clippy --all-targets -- -D warnings
cargo test
```

## 待确认

- `/api/history/today` 的历史文件结构（数组 or 对象）以 Node 实现为准，迁移时确认。
- CiCi 机器人两条触发路径（启动后、发帖后）的完整文案与节流规则。
- APNs 推送是否纳入本期（当前仅保留配置结构）。