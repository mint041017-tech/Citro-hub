# Citro on Cloudflare

2026-12-15 起，Citro 的后端、数据、静态站、下载站与对象存储全部迁移到 Cloudflare；
2026-12-16 完成全量对象迁移并停用华为云源站（服务/定时任务/面板/数据库一律停止，仅保留 SSH）。
2026-12-17 华为云 ECS 已重建并部署宝塔 Nginx + MariaDB + Rust API（见 `docs/citro-华为云回迁-20261217.md`），但 `citro.cn` 未备案仍被华为云按 Host/SNI 阻断，公网生产继续由 Cloudflare 承载。
`server-rust/` 保留为行为基准（parity 对照），线上实现以本目录为准。

## 线上资源

| 组件 | Worker / 资源 | 绑定与路由 |
| --- | --- | --- |
| Zone | `citro.cn`（Cloudflare DNS） | 账号 `526fc44a3aa7063fb5adda576a54f01a` |
| 主站静态 | `citro-web`（Workers Assets） | `citro.cn/*`、`www.citro.cn/*`，SPA fallback |
| API | `citro-api`（`api/src`） | `citro.cn/trashapi/*`、`www.citro.cn/trashapi/*`；D1 `DB=lume`、R2 `FILES=lume-files`；Cron `0 * * * *` |
| 下载站 | `citro-dl`（Workers Assets） | `dl.citro.cn/*`，404-page |
| 对象存储 | `citro-obs`（`obs/src`） | `obs.citro.cn/*`，R2 `FILES=lume-files`（公开只读 + 令牌保护的写入/发版上传接口） |
| 测试页 | `citro-test` / `citro-val`（Workers Assets） | `test.citro.cn/*` / `val.citro.cn/*` |

- D1 `lume`：`ffb4fb08-e16c-4171-91eb-da6a3f148dd3`，表 `docs`（沿用旧 JSON 文档形状，一文档一行）+ `rate_hits`。
- R2 `lume-files`：`uploads/<avatars|postimgs|cookimgs|voices>/<file>` 与旧 OBS 全部对象。
- 2026-12-15 已导入：17 个 JSON 文档；上传文件 71 个 / 12,975,824 B。
- 旧 OBS 共 483 个对象 / 10,647,986,297 B，已全部迁到 R2；逐对象核对 `expected=466 actual=537 totalBytes=10660962121 missing=0 wrongSize=0 uploads=71 otherExtra=0`（466 个迁移键 + 71 个上传文件 = 537）。被 OBS 默认域扩展名拦截的 apk/ipa 经 `_tmp_mig/` 复制绕过，临时对象已全部删除；迁移日志在服务器 `/root/obs-migrate2.log`、`/root/obs-migrated2.jsonl`。
- 华为云 DNS：旧 zone `chimu-claw.xyz` 已删除；`citro.cn` 的华为云 DNS zone 仍存在（NS 已切到 Cloudflare，需在华为云控制台手动删除）。`citro.cn` / `dl.citro.cn` / `obs.citro.cn` / `test.citro.cn` / `val.citro.cn` 的 A 记录为 **DNS Only** 指向 Cloudflare 优选边缘 IP `104.18.0.1`、`104.17.0.1`、`104.18.32.47`（TTL 60），`www.citro.cn` CNAME→`citro.cn` 也是 DNS Only；`pull.citro.cn` 已删除——已无源站可回源。**不要再改回 Proxied**：Cloudflare 为 zone 默认分配的 `104.21.17.154` / `172.67.177.14` 在部分大陆网络会被 TLS RST，客户端会表现为“登录失效/连接失败”；请求仍会到达 Cloudflare 边缘并按 zone 的路由执行 Workers，已实测 HTTPS、API、Range、301 跳转均正常。
- 华为云 ECS `110.41.11.107` 已停用：`citro-api` disabled/stopped、nginx/宝塔面板停止、root crontab 清空、`zodiac-pregen` 移除、Docker 与 MySQL 停止；监听端口仅剩 sshd 与 uniagentd。旧配置备份在 `/root/old-domain-backup-20261215214145/`。旧 OBS 桶 `citro` 仍保留，桶 ACL 已改私有、策略已删除（历史对象保留公开只读 ACL）；ECS 释放、桶删除与华为云 DNS zone 删除需在华为云控制台手动完成。

## Worker 行为与移植约定

- API 模块在 `api/src/api/*.js`，逐模块对应 `server-rust/src/api/*.rs`（共 81 条路由，`api/src/routes.js` 统一注册）。
- 文档存储：`DocStore.get/put/update/delete`，`docs(name, body, updated_at)`；D1 跨调用非事务，读改写放进一次 `update` 闭包。
- 限流：`RateLimiter.limited(ip, scope, max, windowMs)` 使用 D1 `rate_hits` 滑动窗口（`INSERT ... SELECT ... WHERE count < max` 原子判断），键为 `cf-connecting-ip:scope`；Cron 每小时清理 1 小时前的记录。
- 会话：`sessions` 文档，token cookie `trash_token` / `X-Trash-Token`；二维码登录状态存 D1 文档 `qr-logins`（多 isolate 共享）。
- 机器人 CiCi：`api/src/bot.js`（GLM 不可用时不启用）；pass/reply 队列与锁按 isolate 串行 + `ctx.waitUntil`，通过 `posts` 的 `ciciChecked`、每日/每帖上限抑制跨 isolate 重复。
- APNs：`api/src/api/push.js` 用 WebCrypto ES256 生成 provider token，`fetch` 投递 `api.push.apple.com`。
- AI：`api/src/api/ai.js` 保留 SSE 流式转发 GLM；`/api/asr`、天气/地理编码代理。
- 星盘：原生产服务器本就没有 `astro.py`/venv，Worker 按 Rust 相同逻辑校验后返回相同的 503 文案；`zodiac` 的符号/缓存/AI 数据集逻辑用 JS 重实现。
- 图片/语音：`/api/img/{avatars|posts|cook}/{file}` 与 `/api/voice/{file}` 从 R2 读取，保持 ETag/304、Range（语音）与嗅探 MIME。

## 构建与部署

```powershell
cd cloudflare

# 1. 从 Flutter 构建产物/下载站重新生成静态资源（过滤 wasm/mjs/gz，重写域名）
node tools/build-site.mjs        # 输出 web/public 与 dl/public

# 2. 部署（本机 wrangler 不在项目 node_modules 时用绝对路径）
$wr = "C:\webflu\Lume\server\node_modules\wrangler\bin\wrangler.js"
node $wr deploy --config api/wrangler.toml
node $wr deploy --config web/wrangler.toml
node $wr deploy --config dl/wrangler.toml
node $wr deploy --config obs/wrangler.toml
node $wr deploy --config test/wrangler.toml
node $wr deploy --config val/wrangler.toml
```

- API secrets（`wrangler secret put`）：`GLM_API_KEY`、`SHOWAPI_KEY`、`APNS_PRIVATE_KEY`；普通变量见 `api/wrangler.toml`（`INVITE_CODE`、`GLM_MODEL`、`APNS_TEAM_ID`、`APNS_KEY_ID`、`APNS_BUNDLE_ID`）。迁移用的 `/__admin/doc` 已从 API 代码移除。
- 对象存储发版上传：`citro-obs` 的 `ADMIN_TOKEN` secret 用于 `/__admin/object` 写入/删除（公开只读，匿名 PUT/DELETE 已禁止）。令牌保存在本机 `~/.citro/obs-upload-token.txt`（不进仓库）；`node devtools/upload-obs.mjs APK APK/Citro-vX.apk APK/update.json` 会自动读取，也可用环境变量 `CITRO_OBS_TOKEN` / `CITRO_OBS_TOKEN_FILE` 提供。其他迁移端点（`list` / `multipart/*` / `pull*`）仍受同一令牌保护。
- 若本机 wrangler OAuth 登录已过期，可用迁移工作区 `C:\webflu\citro-cf-migration\deploy_cf.mjs obs|api`（通过本机 Cloudflare MCP 代理上传，自动保留 secret/绑定）临时部署。
- D1 初始化：`api/migrations/0001_init.sql`（远程已执行；`rate_hits` 为 `id INTEGER PRIMARY KEY AUTOINCREMENT`，不要改回单列主键，否则滑动窗口只能存一条）。
- 本地开发：`node $wr dev --config api/wrangler.toml --port 8787`；静态站 `--config web/wrangler.toml --port 8788`。
- `cloudflare/tools/` 保留：`build-site.mjs`（静态构建）、`import-d1.mjs` / `import-data.mjs`（本地 D1/数据导入）、`set-secrets.mjs`（从迁移数据推送 API secrets）。一次性迁移脚本（远程文档导入、OBS 拉取/校验）不随仓库分发，位于 `C:\webflu\citro-cf-migration` 与服务器 `/root/`，任务已完成。
- 迁移期 admin 接口：API 的 `POST /__admin/doc` 已移除（现在返回 404）；`citro-obs` 的 `/__admin/{object,list,multipart/*}` 需要发布令牌，无令牌返回 403（已移除旧 OBS pull 端点与旧源站依赖）。
- 敏感文件：`api/seed.sql`（含生产会话/密码哈希/推送 token 的导出）已在 `.gitignore` 中，不要提交；本地 `.wrangler/` 状态同理。

## 2026-12-17 访问优化与 Worker 更新

- `obs` Worker 重写：不再对无 `Range` 的整对象请求返回 206；正确支持 `Range`/`If-None-Match`（304）/HEAD/416；增加 CORS；补齐根路径 S3 列表 XML（`/?prefix=APK/&max-keys=1000`，修复旧客户端 listing 兜底）；按对象类型设置 `Cache-Control`（JSON 60s、`uploads/` 7 天、图片/字体/音频 30 天 immutable、apk/exe/zip 等 7 天、其余 1h）；≤64MB 完整对象走 Cache API，Range >16MB 的对象直接流式回源，不再整包拉取。
- `api` Worker：`env.DB.withSession()` 启用 D1 读复制会话（读/写同请求同 session），`statusHandler` 并行读取 `posts`/`users`；D1 `lume` 已开启 `read_replication.mode=auto`。
- 静态资源（仅 `citro.cn/www/dl/test/val` 的 png/jpg/jpeg/gif/webp/svg/ico/woff/woff2/ttf/otf/eot/mp3/wav/ogg/m4a）：Cache Rule `edge_ttl=604800` + `browser_ttl=604800`，响应头变换 `Cache-Control: public, max-age=604800, immutable`。未哈希的 js/css/wasm 有意排除，避免发版后长期陈旧。已验证 `www.citro.cn/assets/assets/fonts/rounded-400-app.ttf` 返回 `CF-Cache-Status: HIT` 且 `cache-control: public, max-age=604800, immutable`。
- Zone 设置：`tiered_caching=on`、`tiered_cache_smart_topology_enable=on`、`speed_brain=on`、`h2_prioritization=on`（均未付费）；`prefetch_preload` 免费计划不允许修改。原有 `http_response_headers_transform` 中的 `x-axisnow` 规则保留。
- 验证（2026-12-17 20:05 左右，经 104.18.32.47 / LAX POP）：`citro.cn/trashapi/` 200 `{"ok":true,"name":"chimu-api","date":"2026-12-17","posts":33,"users":28}`（TTFB 0.65–0.77s）；`obs.citro.cn/APK/update.json` 200 10236B `Cache-Control: public, max-age=60`；`/?prefix=APK/&max-keys=1000` 200 XML；`/web/Citro-web-4.1.1216.zip` Range 请求 206；`/uploads/avatars/cici.jpg` 200 4083B `max-age=604800`。
- 未能改善：大陆直连 Cloudflare 默认 Anycast IP（`104.21.17.154`/`172.67.177.14`）TLS 被重置、Free 计划无境内节点；用户侧仍需 IPv6/代理/优选 IP hosts。勿用 `matches` 正则（Free 计划 400）。

## 2026-12-16 验证记录

- 生产 `https://citro.cn/trashapi/` 200 `{"ok":true,"name":"chimu-api","date":"2026-12-16","posts":33,"users":28}`。
- 帖子流、登录后读/写、图片（`/trashapi/api/img/avatars/cici.jpg`）、天气、`auth/me`、`lantern` 等已验证；限流第 31 次触发 429（并验证伪造 `x-real-ip` 不绕过，使用 `cf-connecting-ip`）。
- 站点：`citro.cn/`、`main.dart.js`、`www.citro.cn/`、`dl.citro.cn/`、`test.citro.cn/`、`val.citro.cn/` 均 200（源站服务停止后仍由 Workers 承载）；`obs.citro.cn/APK/update.json` 200、APK Range 206。
- 发布上传：经 `devtools/upload-obs.mjs` 用令牌 PUT/DELETE 测试文件成功（200/200，匿名读取 200→删除后 404），测试文件已清理；无令牌访问 `/__admin/*` 为 403。
- 大陆网络连通性：本机到达默认 Anycast IP 时 TLS 被重置；DNS 切到优选 IP（DNS Only）后，本机 `https://citro.cn/trashapi/` 200、`version.json` 200、登录错误密码返回 401、`obs`/`dl` 200，server 端同样 200。
- 仍待人工处理：华为云控制台释放 ECS、删除旧 OBS 桶 `citro`、确认 `citro.cn` zone 删除完成；确认 Workers Paid / R2 计费已生效（R2 已超 10GB 免费额度）；真机推送（APNs）、GLM AI/SSE 回归未做端到端验收；如需大陆低延迟回源可另做 ICP 备案或选境外源。
