# Citro 项目记忆 · 当前快照

> 人读摘要。增量记录见 `memory/agents/*.jsonl`；架构决定见 `docs/adr/`。
> 最后更新：2026-11-30（Node 后端下线，本仓库成为唯一仓库）

## 目标

把原 Node 后端（单文件 ~5.8k 行，线上源码快照 `..\_citro-dirty-20261130\trash\trash.js`，git 历史 `9563294` 为其较早版本）的 HTTP 行为 1:1 迁移为 Rust，前端、数据结构、部署方式保持不变；同时建立多 agent 协作的长期记忆与代码规范。迁移已完成，生产只运行 `server-rust/`。

## 仓库结构（2026-11-30 定）

- **单一仓库 = 完整项目**：`flutter/`、`miniprogram/`、`web/`、`APP dist/`、`download-site/`、`docs/`、`material/`、`design-mockups/`、`devtools/`、`memory/`、`deploy/`，后端在 `server-rust/`。
- 原 `..\Citro\` 工作副本已删除；线上同版本的 Node 源码快照留在 `..\_citro-dirty-20261130\trash\trash.js`，git 历史 `9563294` 是较早版本，服务器备份在 `/www/backup/node-backend-20261130-061320/`。
- 对拍脚本仍保留在 `devtools/parity/`，需要时从 git 历史取回 Node 源码（见该目录 README）。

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
| CiCi 社区机器人 | `server-rust/src/bot.rs`（头像 `server-rust/assets/cici.jpg`） | ✅ 已移植（无 `GLM_API_KEY` 时关闭） |
| APNs 投递 | `server-rust/src/push_delivery.rs` | ✅ 已移植（无 `APNS_*` 时静默） |
| AI/ASR/天气/play 代理 | `server-rust/src/api/ai.rs` | ✅ |
| 后台任务（会话清理、菜图清理） | `server-rust/src/jobs.rs` | ✅ 两个清理；CiCi 由 `bot::spawn` 在启动时触发 |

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

## 生产部署（2026-11-30 完成）

- 主机 `110.41.11.107`（Ubuntu 24.04，宝塔），服务 `citro-api.service` 以 `www` 运行，`DATA_DIR=/www/wwwroot/trash/data`，监听 `127.0.0.1:10003`；Nginx `location ^~ /trashapi` 不变。
- 切换前已备份：`/www/backup/citro-20261130-053459`（data + trash.js + config + unit）与 `/www/backup/citro-data-2026-11-30-054019.tgz`。
- 原 Node 守护是 systemd `chimu-trash.service`（非 pm2），已 stop + disable，unit 文件已删除。**2026-11-30 已彻底下线 Node**：`trash.js`/`apns.js`/`push-notifications.js`/历史 `.bak`/日志归档到 `/www/backup/node-backend-20261130-061320/`，`/www/wwwroot/trash` 只剩 `data/` 与 `config.local.json`。回滚 = 从该归档恢复文件并重建 unit。
- 第三方 key 在 `/etc/citro-api.env`（600 root:www，从 `config.local.json` 继承）；APNs 私钥复制到 `/etc/citro-api/apns.p8`（640 root:www），因为 `www` 读不到 `/root` 下 600 的原始文件。
- **数据文件属主必须 `www`**：Node 以 root 写出的 `data/*.json` 里 `push-devices.json` 是 `0600 root`，不改属主会读不到推送设备。
- 部署脚本 `deploy/bt-deploy.sh`（systemd/pm2 双识别、备份、冒烟 10004、失败自动回滚），文档 `docs/citro-Rust后端部署.md`。
- 2026-11-30 运维整理：journald 加 `/etc/systemd/journald.conf.d/99-size.conf`（`SystemMaxUse=200M`，1.2G → 165M）；`data/` 里遗留的 `index.html`/`README.md` 移到 `/www/backup/citro-data-tidy-*`；`*.json` 统一 `644 www:www`（`push-devices.json` 保持 `600`）。

## 已知差异与后续

- CiCi（`server-rust/src/bot.rs`）与 APNs（`server-rust/src/push_delivery.rs`）已按 Node 行为移植：候选 30 条 / 每轮 4 条 / 每天 24 条、`ciciChecked` 打标、单帖 6 条回复、ES256 token 缓存 1800 秒、仅 410 三重匹配摘设备。
- 方法不匹配统一回 404（Node 没有 405）；畸形 `{id}` 也已改为纯文本 404（CORS 中间件前置拦截），与 Node 一致。
- 超 32 MB 的请求体统一回 `413 {"err":"内容太大了"}`；各路由仍有更严格的限额。
- `/api/history/today` 的文件结构以 Node 实现为准：`history-today.json` 直接是数组时按“今日历史条目列表”处理。
- 三个 parity 脚本（`compare` / `flows` / `flows2`）覆盖匿名读、账号全流程、登录后功能流程；新增路由时同步补 spec。
- 尚未实测的上游成功路径：GLM `/api/ai`、`/api/asr`、SHOWAPI 天气/运势、`astro.py` 引擎（测试环境无密钥/无引擎）。