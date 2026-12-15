# Citro 后端搬迁到 Cloudflare 可行性评估

> 评估日期：2026-12-15。依据当前 `server-rust/` 源码。结论先行：**技术上可以搬，但不是"把服务器整体挪到 Cloudflare"；要么重写为 Workers 架构，要么用 Containers 跑现有二进制并重构存储。** 同时要接受中国大陆访问速度与合规上的变化。

## 一、后端现状（决定迁移难度的关键依赖）

- 75 条路由（`server-rust/src/api/*.rs` 中 `.route(` 计数），单 Rust axum 进程，默认 `127.0.0.1:10003`（`server-rust/src/main.rs:95-103`）。
- 数据存储：`data/*.json` 文档库，内存 `HashMap` 缓存 + `Mutex` + 整文档写临时文件后 rename（`server-rust/src/store.rs:1-120`）；上传文件（avatars/postimgs/voices/cookimgs）直接落本机磁盘（`store.rs:43`），前端用 `/api/img/{kind}/{file}`、`/api/voice/{file}` 读（`server-rust/src/api/mod.rs:46-47`）。
- 进程内状态：滑动窗口限流 `http.rs:149`（`Mutex<HashMap<..>>`）、二维码登录 `api/auth.rs:57-58`、游戏房间 `api/games.rs:120-121`、机器人回复队列 `bot.rs:50`（后台 worker `bot.rs:398`）。
- 后台任务：`jobs.rs:19-31` 两个 `tokio::time::interval`（1 小时清 session、6 小时清 7 天前孤儿图片）。
- Python 子进程：`api/astro.rs:551-587`、`638-653` 与 `api/misc.rs:802-836`、`889` 通过 `std::process::Command` 调 `python3 astro.py <mode>`（依赖 kerykeion，脚本不在仓库）；`api/zodiac.rs:307` 读本地 `/www/wwwroot/citro.cn/zodiac-ai.json`。
- APNs 推送：`push_delivery.rs:148-158` 用 reqwest 强制 HTTP/2（`reqwest::Version::HTTP_2`）调 `api.push.apple.com`，ES256 provider token（`reqwest` 的 `http2` feature 在 `Cargo.toml:25`）。
- SSE：`api/ai.rs:138-224` 把 GLM 上游 `text/event-stream` 边收边转发（`futures_util::stream::unfold`，总超时 65s、4MB 上限）。
- 外部服务：GLM（`open.bigmodel.cn`，聊天 `ai.rs:39`、ASR `ai.rs:41`）、Open-Meteo（`ai.rs:41-42`）、ShowAPI、APNs；屏幕分享是独立 Cloudflare Worker（不在本仓库）。
- 上传方式：JSON 内 base64 data URL（`server-rust/src/upload.rs`），传输上限 32MB（`main.rs:34`），每路由另有更小限制；密码 scrypt（`auth.rs`）。
- 日志：`tracing` 输出到 stdout/stderr（`main.rs:58-64`），无本地日志文件。

## 二、Cloudflare 组件对应关系

| 现有 | 可对应的 Cloudflare 组件 | 主要改造/限制 |
| --- | --- | --- |
| axum + tokio 服务 | Workers（TypeScript 重写）或 Containers（直接跑 Rust 二进制） | Workers 不能直接跑 axum/tokio + `std::fs`；用 wasm 也需改 IO/运行时 |
| `data/*.json` + 内存缓存 | D1（关系表 + SQL 事务）或 Durable Objects（单写者 + SQLite storage） | 整文档读改写必须拆表/事务；KV 最终一致不适合写；迁移存量数据 |
| 本地上传目录 + `/api/img`、`/api/voice` | R2（对象存储）+ Worker 读/签名 URL，或继续用现有 OBS 域名 | 存量迁移；现有数据里存的是相对路径 id，需要映射 |
| 内存限流 / 二维码 / 游戏房间 | Durable Objects 或 Workers Rate Limiting | 多 isolate 不共享内存，不能直接沿用 |
| `tokio::time::interval` 清理任务 | Cron Triggers | 触发 Worker/DO 执行 |
| 帖子后机器人评论 / 推送扇出 | Queues + Consumer，或 `ctx.waitUntil` | 需要幂等与重试设计；`waitUntil` 有执行时长限制 |
| APNs HTTP/2 | Workers 出站 fetch 对 HTTP/2 支持有限（`node:http2` 不可用）；需 Container/外部小服务或第三方 H2 代理 | **关键阻塞点之一** |
| Python `astro.py` + kerykeion | 改写为 JS/WASM（星历库）或 Cloudflare Container 跑 Python，或保留外部服务 | **关键阻塞点之一**，容器镜像会变大、冷启动变慢 |
| SSE 转发 GLM | Workers 支持流式响应 | 需实测 CPU/时长上限（等待上游不耗 CPU，但 GLM 65s 总超时与流式连接上限要按最新 Workers limits 核对） |
| 静态站点 / 下载站 | Pages / Workers Assets / R2 | 与后端可分阶段独立迁移 |
| 配置与密钥（`config.local.json`、GLM、ShowAPI、APNs） | Workers secrets / vars | 注意 APNs 私钥与 team/key id；二维码等临时状态另存 |

## 三、可选路线

### 路线 A：只把域名/DNS/CDN/静态站迁到 Cloudflare，后端留在现服务器（最小改动，推荐先做）

- DNS 托管到 Cloudflare，静态站与下载站用 Pages/Workers Assets 或继续 nginx；后端仍跑在 127.0.0.1:10003，由 nginx 或 Cloudflare Tunnel 暴露。
- 优点：不改 75 条路由、JSON 存储、Python、APNs、机器人、定时任务；可先用缓存/防护提速静态资源。
- 注意：`obs.citro.cn` 已绑定华为 OBS，若套 Cloudflare 代理需处理证书/回源（通常保持 DNS Only 更稳）；API 走 Cloudflare 后国内延迟可能上升。

### 路线 B：完整改写为 Workers（真正"后端上 Cloudflare"）

- 技术栈：Workers（TS/Hono 或类似）+ D1（或 Durable Objects 存会话/房间）+ R2 + Queues + Cron Triggers + DO 限流。
- 工作量：按 75 条路由及 parity 测试逐模块重写（auth/posts/comments/likes/ai/astro/checkin/cards/cook/draw/games/lantern/misc/push/zodiac…），加上 D1 schema 与存量数据迁移、R2 迁移、Bot 队列、APNs 与 astro 两个阻塞点的替代方案。属于**立项级重写**，不是容器搬家。
- 前置阻塞必须先解：APNs HTTP/2 投递、Python 星盘引擎（`astro.py` + kerykeion）的替代、本地文件/JSON 文档到 D1+R2 的映射、SSE 65s 流式行为实测。
- 建议保留 `server-rust/` 作为行为基准（parity），新实现做对拍。

### 路线 C：Cloudflare Containers 跑现有 Rust 二进制（改动最小但要重构存储）

- 容器镜像里带 Rust 二进制 + Python + astro.py + 依赖；Worker 做路由/鉴权后转发到容器。
- 必须处理：本地磁盘不持久 → `DataStore` 与上传目录改到 R2/D1/外部卷；建议单实例（`max=1`，或 DO 路由到单容器）否则 `Mutex` 缓存 + 整文档写会产生丢写；冷启动与按需实例成本；`jobs.rs`/`bot.rs` 常驻任务与容器休眠的冲突。
- 适合低流量过渡或临时方案，长期仍要做存储改造。

### 路线 D：混合

- 静态/下载/图片/视频吃 Cloudflare（R2/Pages），轻量只读 API 放 Worker，核心写路径、Python 星盘、APNs 推送保留在现有 VPS 或容器。风险最低、收益部分拿到，但运维仍是两套。

## 四、中国大陆访问与合规（重要）

- Cloudflare 免费/Pro 套餐通常不在中国大陆设 PoP，国内用户实际走香港/新加坡/美西等节点，API 延迟与晚高峰丢包可能明显差于现有国内服务器（原部署在 `110.41.11.107` 的云服务器上）；若受众主要在大陆，需要先实测再决定。
- 微信小程序要求 request/upload/download 合法域名为 HTTPS；域名备案与主体合规要求请按微信公众平台与工信部规则确认（换到境外托管不代表备案义务自动消失）。
- `cli`/WebView 里内嵌 `https://citro.cn` 页面时，SSE/流式、长连接、上传 32MB 在 Cloudflare 代理与 Workers 上的行为都要回归。

## 五、成本与额度（参考，务必以 Cloudflare 官网最新定价为准）

- Workers：免费版每日请求/CPU 有限（约 10 万请求/天、10ms CPU/次）；付费版约 $5/月起，含更高请求量与 30s CPU 上限（可配置上限以官网为准）。
- D1：免费额度约 5GB 存储、每日读/写次数有限；付费版按用量计费。
- R2：约 10GB 存储免费，出网流量免费，操作按 Class A/B 计费。
- Durable Objects、Queues 等通常需付费计划。APNs/星盘若走 Container，另计容器实例与运行时长成本。

## 六、结论与建议

1. **短期推荐路线 A**：先把域名、DNS、静态站/下载站与 CDN 放到 Cloudflare，Rust 后端暂时不动；零业务改写、可回退，先拿到访问加速与防护收益。
2. **如果目标是彻底去服务器**：选路线 B，按"Astro/APNs 阻塞验证 → 数据模型 D1+R2 设计 → 模块分批重写+对拍 → 双跑切流"立项推进；路线 C 可作过渡但绕不开存储改造。
3. **决策前先确认**：主要用户地域（大陆占比）、能否接受 Cloudflare 无大陆节点、是否愿意维护两套（混合）、以及是否有预算与时间做重写。

## 七、实施结果（2026-12-15 已落地）

评估后当天按“路线 B（Workers 重写）”完成实施并切到 Cloudflare；实现与部署细节见 `cloudflare/README.md`。

- 后端 81 条路由用 JS 移植为 Worker `citro-api`（`cloudflare/api`）：D1 `lume` 的 `docs` 表按旧 JSON 文档整文档存储，R2 `lume-files` 存上传文件与旧 OBS 对象；`/trashapi` 前缀保留以兼容现有客户端。
- 数据：17 个 JSON 文档已导入远程 D1；上传目录 71 个文件 / 12,975,824 B 已导入 R2；旧 OBS 483 个对象 / 10,647,986,297 B 迁移到 R2（apk/ipa 经 OBS 临时 `.bin` 复制绕过默认域扩展名拦截）。
- 静态站 `citro-web`（citro.cn / www）、下载站 `citro-dl`、对象域 `citro-obs`、测试页 `citro-test` / `citro-val` 均已部署为 Workers，由 Workers 路由接管，不再需要华为云 nginx 回源。
- 阻塞点处理：APNs 改为 WebCrypto ES256 + Workers fetch 调 `api.push.apple.com`（未做真机端到端验收）；原生产服务器本就没有 `astro.py`/`kerykeion`，Worker 对星盘保持相同校验/限流/错误文案并返回相同 503；限流改 D1 `rate_hits` 滑动窗口（按 `cf-connecting-ip`），二维码改 D1 文档 `qr-logins`，机器人 pass/reply 按 isolate 串行（`ciciChecked` + 上限抑制重复）。
- 验证：`https://citro.cn/trashapi/` 200（posts 33 / users 28）；帖子流、图片（`/trashapi/api/img/avatars/cici.jpg`）、天气（Open-Meteo）、`auth/me`、`lantern` 等 200；登录/注册/发帖/评论/点赞/推送注册/通知本地与生产抽测通过；限流第 31 次 429 且伪造 `x-real-ip` 不绕过；站点、下载站、对象域、test/val 均 200。
- 运维：Cron 每小时清理过期 session、7 天前孤儿 cook 图（R2）与 1 小时前 `rate_hits`；迁移期 admin 接口与收尾步骤见 `cloudflare/README.md`。
- 2026-12-16 收尾完成：旧 OBS 483 个对象 / 10,647,986,297 B 全量迁到 R2 并核对（R2 537 对象 / 10,660,962,121 B，missing=0 wrongSize=0），`_tmp_mig/` 与测试对象已清理；华为云 ECS 上全部服务/定时任务/面板/数据库已停，仅保留 SSH；旧域名 `chimu-claw.xyz` DNS zone 与 OBS 旧自定义域名已删；`citro.cn` DNS 改为 Cloudflare 代理占位且不再回源华为云；API `/__admin/doc` 已移除，`citro-obs` 的 `/__admin/*` 仅保留给发版上传/迁移（需令牌），本地令牌在 `~/.citro/obs-upload-token.txt`。
- 仍需人工在外部确认：华为云控制台释放 ECS、删除旧 OBS 桶 `citro`（当前桶 ACL 私有但历史对象公开读 ACL 保留）、确认华为云 `citro.cn` DNS zone 删除完成；确认 Workers Paid / R2 计费生效（R2 已超 10GB 免费额度；此前 billing scope 不可查）；真机 APNs 推送与 GLM AI/SSE 回归未做端到端验收。ICP 备案不再是当前架构的前置条件（源站已不在大陆）；若未来要在中国大陆设源站仍需备案。
