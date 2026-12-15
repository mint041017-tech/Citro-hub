# Citro 域名迁移到 citro.cn 执行手册

> 生成日期：2026-12-15，更新：2026-12-16。仓库文本替换、DNS、Cloudflare、宝塔/nginx、证书与 OBS 代理已于 2026-12-15 执行；随后因华为云未备案阻断，2026-12-16 已将后端/数据/静态站/下载站/对象存储**全量迁移到 Cloudflare Workers/D1/R2 并停用华为云源站**。本手册记录域名迁移与阻断事件的历史及最终结果；当前生产架构见 `cloudflare/README.md` 与 `docs/citro-后端搬迁Cloudflare-可行性评估.md`。

## 一、域名映射

| 旧 | 新 | 说明 |
| --- | --- | --- |
| `chimu-claw.xyz` | `citro.cn` | 主站与 API（默认 API `https://citro.cn/trashapi`） |
| `www.chimu-claw.xyz` | `www.citro.cn` | Web 站点 |
| `obs.chimu-claw.xyz` | `obs.citro.cn` | APK / EXE / Web 包 / 更新清单（华为 OBS 自定义域名） |
| `dl.chimu-claw.xyz` | `dl.citro.cn` | 下载站 |
| `share.chimu-claw.xyz` | `share.citro.cn` | 预留（屏幕分享） |
| `test.chimu-claw.xyz` | `test.citro.cn` | 测试环境（如有） |
| `share.mint1017.cn`、`mint1017.cn`（WebView 白名单） | `citro.cn` 及 `*.citro.cn` | 白名单合并 |
| `citro.obs.cn-south-1.myhuaweicloud.com`（直连 OBS 的驱动链接） | `obs.citro.cn` | 统一走 OBS 自定义域名 |
| `citro-screen-share.citro.workers.dev` | 暂保留 | 独立 Cloudflare Worker，仅文档中出现；可后续绑定 `share.citro.cn` 自定义域 |
| `shache.org`、`shuntou.top`、`mslab.gg` 等 | 不改 | 第三方站点，不属于本项目域名 |

## 二、仓库内已完成

- 全仓文本替换（UTF-8 严格校验，保持 BOM 与换行），共约 145 个文件（含此前已有的未提交改动）。排除：`.git`、`.parity`（归档 Node 快照）、`.smoke`、`memory/agents/*.jsonl`（只追加历史）、`flutter/build` 与 `WIN`（旧构建产物）、`docs/nginx/backup`（历史备份）、日志与 zip/apk/exe/图片等二进制。
- 关键代码：
  - `server-rust/src/api/ai.rs:1130-1132`：AI 图片 URL 白名单前缀 → `https://obs.citro.cn/`
  - `server-rust/src/api/zodiac.rs:307`：`/www/wwwroot/citro.cn/zodiac-ai.json`
  - `server-rust/src/auth.rs:240`：同站判定 → `https://citro.cn`
  - `server-rust/src/http.rs:209-213`：CORS 白名单 → `https://citro.cn`、`https://www.citro.cn`、`https://obs.citro.cn`（测试同步）
  - `flutter/lib/services/api.dart:26`：默认 API；`flutter/lib/pages/in_app_web_native.dart:328-346`：WebView 白名单；`flutter/lib/data/resources.dart`、`cards.dart`、`flutter/web/index.html`、`flutter/assets/cards_index.json`、`flutter/web/tingyu-audio-engine.js`、更新器与测试
  - `miniprogram/utils/api.js:4` 等
  - `download-site/`（`app.js`、`index.html`、`dist/`、打包脚本）、`web/downloads.json`、`web/latest.json`、打包脚本
  - `APK/update.json`、`exe/update.json`
  - `.github/workflows/windows-build.yml`、`flutter/build.js`、`flutter/tool/build_windows.js`、`devtools/{release-and-upload.ps1,upload-obs.mjs}`
  - `docs/nginx/chimu-claw.xyz.conf` 已改名为 `docs/nginx/citro.cn.conf`，内容（server_name/root/cert/include/日志路径）同步更新；`docs/nginx/README.txt` 的备份文件名仍指向历史备份 `backup/chimu-claw.xyz.conf.bak.2026-10-24-190644`
- 有意保留旧域名的位置：`.parity` 归档、`memory/agents/*.jsonl` 历史、`docs/nginx/backup/`、`flutter/build/`、`WIN/`、`docs/citro-屏幕共享-运维手册.md:118`（workers.dev 实际地址）。

## 三、上线前人工步骤（按顺序）

### 1. DNS 与证书

- 为 `citro.cn`、`www.citro.cn`、`obs.citro.cn`、`dl.citro.cn`（以及需要的 `share.citro.cn`、`test.citro.cn`）添加解析。
- `obs.citro.cn`：在**华为云 OBS 控制台**绑定自定义域名（CNAME 指向桶域名），上传/配置证书；只加 DNS 不够。
- 服务器（宝塔面板）为 `citro.cn` / `www.citro.cn` 申请证书，路径按 `docs/nginx/citro.cn.conf:70-71`：
  - `/www/server/panel/vhost/cert/citro.cn/fullchain.pem`
  - `/www/server/panel/vhost/cert/citro.cn/privkey.pem`

### 2. 服务器目录与 nginx

- 迁移站点目录（`zodiac.rs` 硬编码读 `/www/wwwroot/citro.cn/zodiac-ai.json`，数据与上传目录也在其中）：
  - `mv /www/wwwroot/chimu-claw.xyz /www/wwwroot/citro.cn`
- 同步配置（参考 `docs/nginx/README.txt`）：
  - `docs/nginx/citro.cn.conf` → `/www/server/panel/vhost/nginx/citro.cn.conf`
  - `proxy/citro.cn/trashapi.conf` → `/www/server/panel/vhost/nginx/proxy/citro.cn/trashapi.conf`（`proxy_pass http://127.0.0.1:10003`，`proxy_buffering off`、`proxy_read_timeout 300s`、`proxy_send_timeout 300s`、`client_max_body_size 30m`）
  - 面板还有 `well-known/citro.cn.conf`、`extension/citro.cn/`、`rewrite/citro.cn.conf` 等 include，需同步创建/移动。
  - `nginx -t && nginx -s reload`
- **旧域名过渡**：旧安装包内嵌的是 `chimu-claw.xyz` 与 `obs.chimu-claw.xyz`：
  - `chimu-claw.xyz` 的 nginx vhost 暂时保留；`/trashapi` 继续反代到 `127.0.0.1:10003`（不要 301，POST 会丢 body），静态页面可 301 → `https://citro.cn`。
  - 华为 OBS 上的 `obs.chimu-claw.xyz` 旧自定义域名绑定保留到旧客户端基本升级完。

### 3. 重新构建与发布（仓库改动只对新构建生效）

- Web：`flutter build web` 后上传/部署到 `/www/wwwroot/citro.cn`（清旧 `main.dart.js` 分片与 `.gz`）。
- 下载站：`download-site` 重新打包 `dist/` 并部署到 `dl.citro.cn`。
- Android / iOS / Windows：重新构建并发布；重新生成并上传 `APK/update.json`、`exe/update.json`、`web/latest.json`、`web/downloads.json` 到 OBS（`obs.citro.cn`）。
- 小程序：重新上传代码，并在微信公众平台把 `https://citro.cn`、`https://obs.citro.cn`（以及需要的话 `https://dl.citro.cn`）加入 request/upload/download 合法域名与业务域名；旧域名保留到旧版本淘汰。
- 更新 GitHub Actions 变量/发布脚本里的地址（仓库已改默认值；若仓库 Secrets/Variables 或 CI 环境覆盖了 `UPDATE_BASE_URL`，需同步改）。

### 4. 验证清单

- `curl -i https://citro.cn/trashapi/status` 与 `https://citro.cn/api/status`；CORS 响应头来自新域名。
- 上传图片/语音、发帖、评论、登录（cookie 域）、分享卡、AI 对话（含 SSE）、更新检查（`obs.citro.cn/APK/update.json`、`exe/update.json`）、星盘接口（`/www/wwwroot/citro.cn/zodiac-ai.json`）。
- `https://obs.citro.cn/<已知文件>` 证书与下载正常；`dl.citro.cn` 页面与 OBS 跳链正常。
- 微信后台域名校验通过。

## 四、执行记录（2026-12-15）

### 1. DNS 与 Cloudflare

- Cloudflare 账号 `mint10177@outlook.com` 下 zone `citro.cn`（id `1d68d6f98a3d84fd814bc6fa19168d52`）已由注册商侧改为 Cloudflare NS `fonzie.ns.cloudflare.com` / `monika.ns.cloudflare.com`，状态 active。
- 记录：`citro.cn`、`www.citro.cn`、`dl.citro.cn`、`test.citro.cn` A → 服务器并开橙云；`obs.citro.cn` 走 Worker `citro-obs` 路由；`pull.citro.cn` A → 服务器、灰云（面板 8888）。
- 源站证书：Cloudflare Origin CA（`citro.cn` + `*.citro.cn`，有效期至 2041-12-11），已装入 `/www/server/panel/vhost/cert/{citro.cn,dl.citro.cn,test.citro.cn,val.citro.cn}/`；CF SSL/TLS 模式为 Full (strict)。
- 已验证：CF 边缘访问 `https://citro.cn/`、`/trashapi/`、`https://www.citro.cn/`、`https://dl.citro.cn/`、`https://obs.citro.cn/` 均 200，HTTP 自动 301 到 HTTPS。

### 2. 服务器（宝塔 / nginx / 后端）

- 站点根目录已迁移：`/www/wwwroot/chimu-claw.xyz` → `/www/wwwroot/citro.cn`，`dl` / `test` / `val` 同理；nginx vhost、include（proxy / extension / rewrite / well-known / cert）均已按新域名生成；旧域名 vhost 与站点根目录归档至 `/root/old-domain-backup-20261215214145/`。
- 新增默认 server：旧域名（含未知 Host）HTTP/HTTPS 一律 301 → `https://citro.cn$request_uri`。
- 后端重新构建并部署：源码上传 `/www/wwwroot/citro-build/`，`cargo build --release --locked` 产物替换 `/www/wwwroot/citro-api/citro-api`（旧二进制备份 `.bak.*`），`citro-api` 服务 active，本机与 CF 边缘 `https://citro.cn/trashapi/` 均 200。
- 宝塔面板：域名改为 `pull.citro.cn`（`/www/server/panel/data/domain.conf`），通过宝塔 `acme_v2` 申请 Let's Encrypt 证书（CN `pull.citro.cn`，有效期至 2027-03-15），装入 `/www/server/panel/ssl/{certificate.pem,privateKey.pem}`，`pull.citro.cn:8888/91d80a12` 浏览器访问 200；旧域名访问面板 403。宝塔 DB（`/www/server/panel/data/db/{site,default,ssl_data}.db`）中的站点/域名/证书记录已同步更新。
- 已清理 `openlitespeed/listen` 等面板残留配置中的旧域名引用；`/www/server/panel/vhost/` 与 `nginx -T` 中不再有 `chimu-claw` 引用。

### 3. OBS

- Cloudflare Worker `citro-obs` 已部署并绑定路由 `obs.citro.cn/*`，代理到 OBS 桶（上传/下载/列表均验证通过，DELETE 204；测试上传探针文件已删除）。
- OBS 桶标准端点直连已用匿名 PUT/GET/DELETE 验证（`citro.obs.cn-south-1.myhuaweicloud.com` 公开读写）。

### 4. 遗留 / 需人工处理

- **华为云侧**：`chimu-claw.xyz` 的 DNS zone 已删除；OBS 旧自定义域名绑定 `obs.chimu-claw.xyz` 已删除；**华为云 `citro.cn` DNS zone 仍存在**，需在控制台手动删除。旧域名不再解析。
- **客户端**：仓库内默认域名已替换为 `citro.cn`；旧版安装包仍内嵌 `chimu-claw.xyz`，旧域名不再解析，需升级到新构建；微信公众平台合法域名需更新为 `citro.cn` / `obs.citro.cn` / `dl.citro.cn`。
- 仓库改动尚未提交 git；`docs/nginx/README.txt` 中历史备份文件名 `backup/chimu-claw.xyz.conf.bak.2026-10-24-190644` 属归档历史，保留。

## 五、2026-12-15 22:00 阻断事件：华为云未备案阻断

- 21:56 前 CF 边缘访问 `citro.cn` / `dl.citro.cn` / `obs.citro.cn` / `/trashapi/` 均正常（200/204）。
- 之后出现 `https://citro.cn/` 返回 Cloudflare **525**、`https://obs.citro.cn/` 仍 200。
- 定位过程：
  - 源站本机 curl（--resolve 127.0.0.1）各站点与 `/trashapi/` 均 200，nginx/证书/后端正常。
  - 抓包显示 CF→源站 TLS：ClientHello 后源站发完整 ServerHello 证书 flight，随后连接被中间层 RST；nginx TLS error log 无记录。
  - 将 CF SSL 临时调为 `flexible` 时，CF 返回 **403** HTML「非法阻断 2191」，iframe 指向 `http://114.115.192.246:9080/error.html`；源站访问日志同期仍记录 301/正常响应，说明是华为云网络侧在 HTTP 响应层插入阻断页、HTTPS 层注入 RST。
  - 阻断页文案：「网站未备案或备案信息不一致…请联系您的服务提供商进行网站备案」，服务器 IP `110.41.11.107` 位于华为云广州（ipinfo: CN/Guangdong/Guangzhou, AS55990 Huawei Cloud）。
- 结论：`citro.cn` 未在华为云完成 ICP 备案（或备案信息不一致），被华为云网站阻断。旧域名 `chimu-claw.xyz` 此前可用是因为已有备案。
- 临时状态：CF zone `citro.cn` 已恢复 `ssl=strict`、`tls_1_3=on`、`always_use_https=on`；测试 DNS `tlscheck.citro.cn`、测试 vhost/证书、临时 pcap、华为云凭据文件均已清理。
- 恢复选项（需人工决定）：
  1. 在华为云备案系统为 `citro.cn` 新增 ICP 备案（需域名实名主体一致；审核约 1~2 周），通过后无需改 DNS/服务器即可自动恢复；
  2. 把后端迁到境外/香港服务器（免 ICP 备案），再改 CF 回源；
  3. 临时过渡：用已备案旧域名作为 CF 回源 SNI/Host（Origin Rules 覆盖 Host/SNI）或临时恢复旧域名解析。属规避备案的方案，不建议长期使用，且需确认旧域名备案仍有效。

## 六、2026-12-16 全量迁移 Cloudflare（完成）

- 后端 81 条路由以 JS 移植为 Worker `citro-api`（`cloudflare/api/`）：D1 `lume` 的 `docs` + `rate_hits`、R2 `lume-files`；`/trashapi` 前缀保留；Cron 清理过期 session、7 天前孤儿菜图与 1 小时前限流记录。
- 数据：17 个 JSON 文档、71 个上传文件（12,975,824 B）、旧 OBS 483 个对象（10,647,986,297 B）全部迁到 Cloudflare（R2 537 对象 / 10,660,962,121 B，逐对象核对 `missing=0 wrongSize=0`）；`_tmp_mig` 与测试对象已清理。
- 静态站/下载站/对象域/测试页：`citro-web`、`citro-dl`、`citro-obs`、`citro-test`、`citro-val` 部署为 Workers 并由路由接管 `citro.cn`、`www.citro.cn`、`dl.citro.cn`、`obs.citro.cn`、`test.citro.cn`、`val.citro.cn`。
- DNS：`citro.cn`/`dl`/`obs`/`test`/`val` A 记录为 DNS Only 指向 Cloudflare 优选边缘 IP `104.18.0.1`、`104.17.0.1`、`104.18.32.47`（TTL 60），`www` CNAME→`citro.cn`（DNS Only），`pull.citro.cn` 删除；不再回源华为云。注意：默认分配的 `104.21.17.154`/`172.67.177.14` 在部分大陆网络会被 TLS RST，不能改回 Proxied。
- 华为云：`chimu-claw.xyz` zone 与 OBS 旧自定义域名已删除；ECS 上 `citro-api`/nginx/宝塔/cron/docker/mysql 全部停止（仅 SSH + uniagentd 监听），旧配置备份 `/root/old-domain-backup-20261215214145/`；旧 OBS 桶 `citro` 改为私有 ACL，历史对象公开读 ACL 仍在。待人工：控制台释放 ECS、删除桶 `citro`、确认华为云 `citro.cn` DNS zone 删除完成、确认 Workers Paid/R2 计费生效。
- 发版上传：`obs.citro.cn` 公开只读；写入走 `citro-obs` `/__admin/object` + `ADMIN_TOKEN`；令牌在本机 `~/.citro/obs-upload-token.txt`，`devtools/upload-obs.mjs` 已更新；API `/__admin/doc` 已移除。
- 验证：`https://citro.cn/trashapi/` 200（posts 33/users 28）；站点/下载站/test/val 200；`obs.citro.cn/APK/update.json` 200、APK Range 206；限流第 31 次 429（伪造 `x-real-ip` 不绕过）；发布上传令牌 PUT/DELETE 成功。
- 屏幕分享：用户确认功能已下线，不再迁移 `share.citro.cn`。

## 七、回退

- 仓库：`git diff` 审查后 `git checkout -- <文件>`（或反向替换三个模式）。
- 服务器：保留旧 vhost 与 `docs/nginx/backup/` 历史备份；在旧 DNS/证书未撤下前可快速切回。
