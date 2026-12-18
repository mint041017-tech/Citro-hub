# Citro 项目记忆 · 当前快照

> 人读摘要。增量记录见 `memory/agents/*.jsonl`；架构决定见 `docs/adr/`。
> 最后更新：2026-12-18（生产整体切到香港服务器 191.40.41.126 + 宝塔 Nginx/MySQL/本地对象存储；Cloudflare 保留为 DNS 与回滚资源）

## 目标

目标经历了三次迁移：① 2026-11-30 把原 Node 后端（单文件 ~5.8k 行，线上源码快照 `..\_citro-dirty-20261130\trash\trash.js`，git 历史 `9563294` 为其较早版本）的 HTTP 行为 1:1 迁移为 Rust；② 2026-12-15 因华为云未备案阻断，用户决定彻底停用华为云，把后端/数据/静态站/下载站/对象存储全部迁到 Cloudflare Workers + D1 + R2（`cloudflare/`）；③ 2026-12-18 因 Cloudflare 大陆访问与备案问题，用户要求把整套后端整体搬到香港服务器 `191.40.41.126`（宝塔 Nginx + MySQL 8.4 + Rust `citro-api` + 本地对象存储），域名仍由 Cloudflare DNS 解析但 DNS Only 指向香港。**当前生产实现是 `server-rust/`（二进制 + MySQL 后端）；`cloudflare/` 保留为回滚实现与历史参考。** 归档 Node 实现仍是行为对拍的最终基准。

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

## 生产架构（2026-12-18 起：香港服务器 191.40.41.126）

- 主机：香港 `191.40.41.126`（Ubuntu 24.04.5，2C/1.9G RAM，38G 磁盘），宝塔面板（端口 8889，安全入口 `/rainy`）；SSH 用本机密钥 `~/.ssh/citro_deploy`。
- 服务：Rust `citro-api` 二进制 `/www/wwwroot/citro-api/citro-api`，systemd `citro-api.service`（enabled，以 `www` 运行，监听 `127.0.0.1:10003`，`DATA_DIR=/www/wwwroot/trash/data`）；MySQL 8.4（`/www/server/mysql/bin/mysql`，库 `citro`，表 `docs`，账号 `citro`）；宝塔 Nginx 1.31.10（`/www/server/nginx/sbin/nginx`）。敏感配置 `/www/wwwroot/citro-api/config.local.json`、`/etc/citro-api.env`、`/etc/citro-api/apns.p8` 不在仓库。
- 数据：`docs` 19 个文档已导入 MySQL（2026-12-18 07:05 CST 合并 D1 最新快照，`sessions` 按 token 并集）；上传文件 71 个在 `/www/wwwroot/trash/data/{avatars,cookimgs,postimgs,voices}`；对象存储 331 个对象 / 984,259,196 B 在 `/www/wwwroot/obs.citro.cn`；静态站/下载站/测试页在 `/www/wwwroot/{citro.cn,dl.citro.cn,test.citro.cn,val.citro.cn}`。
- Nginx：vhost 在 `/www/server/panel/vhost/nginx/<site>.conf`（由本地 `C:\webflu\citro-cf-migration\make_panel_vhosts.py` 生成），ACME webroot `/www/wwwroot/acme`；`obs.citro.cn` 直出本地文件并保留旧 Worker 的 CORS、Cache-Control、Range/304、根路径 S3 XML 列表（`/www/wwwroot/obs-index.php` + `/www/wwwroot/obs-index-meta.json`）；发布上传需 scp 到 `/www/wwwroot/obs.citro.cn`（`/__admin/*` 不再暴露）。
- DNS：Cloudflare Zone `citro.cn`（账号 `526fc44a3aa7063fb5adda576a54f01a`），7 个域名 `citro.cn`/`www.citro.cn`/`api.citro.cn`/`dl.citro.cn`/`test.citro.cn`/`val.citro.cn`/`obs.citro.cn` 全部 **A `191.40.41.126` DNS Only**；`api/dl/obs/test/val` 的 Workers custom domains 已解绑；`citro.cn`/`www.citro.cn` 的 Workers routes 保留（当前指 `citro-closed`，回滚页面需改回 `citro-web`）。
- HTTPS：Let's Encrypt 证书 `/etc/letsencrypt/live/citro.cn/`（SAN 含 7 域名），复制到 `/www/server/panel/vhost/cert/<site>/`；自动续期由 certbot 定时器 + deploy hook `/etc/letsencrypt/renewal-hooks/deploy/citro-copy.sh` 完成。
- 回滚/备份：Cloudflare 资源保留（Workers 脚本、D1 `lume`、R2 `lume-files`、DNS zone）；D1/R2 最后一次同步为 2026-12-18 07:05 CST。回滚步骤：重新绑定 `api/dl/obs/test/val` custom domains，并把 `citro.cn`/`www.citro.cn` A 改回 `192.0.2.0` Proxied（根域页面改回 `citro-web`）。
- 历史（2026-12-16 起的 Cloudflare 架构）：Workers `citro-api`/`citro-web`/`citro-dl`/`citro-obs`/`citro-test`/`citro-val` + D1 `lume` + R2 `lume-files`；华为云已停用；旧 OBS 483 对象 / 10,647,986,297 B 曾全量迁 R2 并核对。详见 `cloudflare/README.md`。
- 2026-12-15 阻断事件：`citro.cn` 未在华为云备案导致 CF 525 / 403「非法阻断 2191」；屏幕分享功能用户已确认下线，不迁移。

## 模块进度（server-rust 行为基准；生产对应 JS 模块在 `cloudflare/api/src/api/`）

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

- 生产构建：`cargo build --release`（`Cargo.toml` 已直接依赖 `mysql = 28`，无 feature 开关；`config.local.json` 配置 MySQL 连接后 `store` 使用 MySQL `docs` 表，否则回退 `data/*.json`）。部署：把二进制放到香港 `/www/wwwroot/citro-api/citro-api` 并 `systemctl restart citro-api`；数据文件改动需重新导入 MySQL（服务器 `/root/import_docs.py`）。运维与回滚见 `cloudflare/README.md` 顶部「2026-12-18 生产已切到香港服务器（宝塔）」。

## 旧生产部署（2026-11-30 ~ 2026-12-15，已停用，仅历史参考）

- 主机 `110.41.11.107`（Ubuntu 24.04，宝塔），服务 `citro-api.service` 以 `www` 运行，`DATA_DIR=/www/wwwroot/trash/data`，监听 `127.0.0.1:10003`；Nginx `location ^~ /trashapi` 不变。
- 切换前已备份：`/www/backup/citro-20261130-053459`（data + trash.js + config + unit）与 `/www/backup/citro-data-2026-11-30-054019.tgz`。
- 原 Node 守护是 systemd `chimu-trash.service`（非 pm2），已 stop + disable，unit 文件已删除。**2026-11-30 已彻底下线 Node**：`trash.js`/`apns.js`/`push-notifications.js`/历史 `.bak`/日志归档到 `/www/backup/node-backend-20261130-061320/`，`/www/wwwroot/trash` 只剩 `data/` 与 `config.local.json`。回滚 = 从该归档恢复文件并重建 unit。
- 第三方 key 在 `/etc/citro-api.env`（600 root:www，从 `config.local.json` 继承）；APNs 私钥复制到 `/etc/citro-api/apns.p8`（640 root:www），因为 `www` 读不到 `/root` 下 600 的原始文件。
- **数据文件属主必须 `www`**：Node 以 root 写出的 `data/*.json` 里 `push-devices.json` 是 `0600 root`，不改属主会读不到推送设备。
- 部署脚本 `deploy/bt-deploy.sh`（systemd/pm2 双识别、备份、冒烟 10004、失败自动回滚），文档 `docs/citro-Rust后端部署.md`。
- 2026-11-30 运维整理：journald 加 `/etc/systemd/journald.conf.d/99-size.conf`（`SystemMaxUse=200M`，1.2G → 165M）；`data/` 里遗留的 `index.html`/`README.md` 移到 `/www/backup/citro-data-tidy-*`；`*.json` 统一 `644 www:www`（`push-devices.json` 保持 `600`）。
- 2026-12-16：全量迁 Cloudflare 并停用本服务器源站；以上路径仅作为归档备份参考，不再运行。2026-12-18 生产已切到香港服务器，见上文「生产架构（2026-12-18 起：香港服务器 191.40.41.126）」。

## 已知差异与后续

- CiCi（`server-rust/src/bot.rs`）与 APNs（`server-rust/src/push_delivery.rs`）已按 Node 行为移植：候选 30 条 / 每轮 4 条 / 每天 24 条、`ciciChecked` 打标、单帖 6 条回复、ES256 token 缓存 1800 秒、仅 410 三重匹配摘设备。
- 方法不匹配统一回 404（Node 没有 405）；畸形 `{id}` 也已改为纯文本 404（CORS 中间件前置拦截），与 Node 一致。
- 超 32 MB 的请求体统一回 `413 {"err":"内容太大了"}`；各路由仍有更严格的限额。
- `/api/history/today` 的文件结构以 Node 实现为准：`history-today.json` 直接是数组时按“今日历史条目列表”处理。
- 三个 parity 脚本（`compare` / `flows` / `flows2`）覆盖匿名读、账号全流程、登录后功能流程；新增路由时同步补 spec。
- 尚未实测的上游成功路径：GLM `/api/ai`、`/api/asr`、SHOWAPI 天气/运势、`astro.py` 引擎（测试环境无密钥/无引擎）。
- Worker 实现的已知差异：限流用 D1 `rate_hits`（`INSERT ... SELECT ... WHERE count < max` 原子判断，键 `cf-connecting-ip:scope`，Cron 每小时清 1 小时前记录）；二维码登录状态存 D1 文档 `qr-logins`（多 isolate 共享）；CiCi pass/reply 队列与锁按 isolate 串行 + `ctx.waitUntil`，用 `ciciChecked`/每日上限抑制跨 isolate 重复；APNs 用 WebCrypto ES256 + fetch（未做真机端到端验收）；星盘返回与旧生产相同的 503（原服务器也没有 `astro.py`）；测试页/下载站/主站为 Workers Assets；静态产物已剔除 `main.dart.wasm`/`.mjs` 与 `.gz`，只保留 `main.dart.js` + `canvaskit`。
- 2026-12-16 验证：`https://citro.cn/trashapi/` 200（posts 33 / users 28）；站点/下载站/test/val 200，`obs.citro.cn/APK/update.json` 200、APK Range 206；限流第 31 次 429 且伪造 `x-real-ip` 不绕过；发布上传令牌 PUT/DELETE 成功。仍待人工：华为云控制台释放 ECS、删除 OBS 桶与确认 DNS zone 删除、确认 Workers Paid/R2 计费、真机 APNs/GLM SSE 回归。
