# Citro

> 游戏 Mod 与实用工具、15 款小游戏、食谱日记和同频社区。不卷段位，随缘开黑。

新版 Web、Android / iOS 与 Windows 桌面端共用 `flutter/lib/` 中的 Flutter 页面、游戏和业务逻辑。
后端已迁到 Cloudflare Workers（`cloudflare/`，JS + D1 + R2）；2026-12-17 已将 `server-rust/` + 宝塔 Nginx + MariaDB（新建 `citro` 库、文档存入 MySQL `docs` 表）+ OBS 源站重建到华为云 ECS 并验证回环可用，但 `citro.cn` 未完成 ICP 备案、华为侧仍阻断公网访问，线上流量暂留 Cloudflare（回迁记录与切换步骤见 [`docs/citro-华为云回迁-20261217.md`](docs/citro-华为云回迁-20261217.md)）。Windows 桌面端采用 iPad 同款界面与动效，并增加无边框窗口与右上角悬浮窗控、
全量资源库与应用内更新；Web 宽屏与其他端共用同一套响应式布局与侧栏导航。

- 线上站点：<https://citro.cn>
- 新版前端：Flutter Web，`bash tool/build_web.sh` 构建（本地 CanvasKit、裁剪未用渲染器并预压缩）
- 后端：Cloudflare Workers `citro-api`（`cloudflare/api/`）+ D1 + R2，对象存储 `obs.citro.cn`，Cron 清理任务；静态站/下载站/对象域均为 Workers

---

## 功能

| 模块 | 说明 |
| --- | --- |
| Windows 桌面端 | iPad 同款界面与动效、完全无边框 + 右上角悬浮窗控、多比例自适应、全量资源库、应用内下载/静默安装/自动重启 |
| 首页 | 可编排的 Bento 卡片布局、天气 / 日历 / 星象 / 待办 / 记账等模块、每日一言 |
| 资源下载 | 游戏 Mod 封面卡片、小工具与外设驱动的下载直链（外链到服务器） |
| 小游戏 | 2048、记忆卡牌、数独、Nonogram、滑动拼图、贪吃蛇、羊了个羊、跳一跳、碰碰、刹车挑战、咕噜果冻、铃渡等 15 款 |
| 文字游戏 | 成语接龙、飞花令、中秋猜灯谜 |
| 食谱日记 | 「吃什么」随机推荐、菜谱、步骤图上传 |
| 社区 | 注册 / 登录、发帖（实名或匿名）、点赞、评论回复；内置 CiCi 机器人会主动评论、也会回复 @ 它的用户 |
| 星象 | 今日运势、星盘、行运（依赖后端与第三方接口） |
| 推送 | iOS 设备注册、通知列表与已读；动态被赞 / 评论 / 回复时经 APNs 下发 |
| 小工具 | 天气、历史上的今天、便签、摸鱼配置等 |

## 界面截图（3.1.67 · Windows 桌面端）

| 首页 | 计划 | 游戏 |
| --- | --- | --- |
| <img src="scr-3.1.67/01-home.png" width="280" alt="首页"> | <img src="scr-3.1.67/02-plan.png" width="280" alt="计划"> | <img src="scr-3.1.67/03-games.png" width="280" alt="游戏"> |

| 数独对局 | 社区 | 资源库 |
| --- | --- | --- |
| <img src="scr-3.1.67/06-game-sudoku.png" width="280" alt="数独对局"> | <img src="scr-3.1.67/04-community.png" width="280" alt="社区"> | <img src="scr-3.1.67/05-resources.png" width="280" alt="资源库"> |

## 技术栈

- **Web**：Flutter 3.47 原生 Widget，与移动端共享页面和状态；浏览器定位、录音等能力通过条件导入适配
- **Windows**：Flutter 3.47 Windows 原生构建（Impeller），`window_manager` 无边框窗口，Inno Setup 用户级安装与静默更新；WebView2 运行「极限刹车」
- **后端**：Cloudflare Workers（JS，`cloudflare/api/`）+ D1（`docs` 文档库 + `rate_hits` 限流）+ R2（上传目录与旧 OBS 对象）；81 条路由、文档 JSON 形状、scrypt 密码哈希与 httpOnly Cookie 会话与旧实现对齐。原 Rust + axum + tokio 实现保留在 `server-rust/` 作为行为基准与对拍（不再部署）
- **Android / iOS**：与 Web 共用 Flutter 原生 Widget 实现，全部页面 / 游戏 / 社区 / 食谱 / 星象均为原生 UI

## 目录结构

```
Citro/
├─ cloudflare/                # 生产：Workers（API + 静态站/下载站/OBS/测试页）
│  ├─ api/                    #   citro-api：81 条路由、D1、R2、Cron
│  ├─ web/ dl/ obs/ test/ val/#   Workers Assets 与对象代理
│  └─ README.md               #   线上资源、构建部署与验证记录
├─ server-rust/               # 旧 Rust 后端（行为基准/parity，不再部署）
│  ├─ src/                    #   入口、路由装配、业务模块（src/api/*.rs）
│  ├─ src/bot.rs              #   CiCi 社区机器人
│  ├─ src/push_delivery.rs    #   APNs 推送投递
│  ├─ assets/cici.jpg         #   CiCi 头像（首次启动写入数据目录）
│  ├─ Cargo.toml              #   单 crate：citro-api
│  ├─ CONTRACT.md             #   并行开发接口契约
│  └─ MIGRATION.md            #   路由清单与已知差异
├─ flutter/                   # Flutter Web / Android / iOS / Windows
│  ├─ build.js                #   Android 一键打包脚本
│  ├─ lib/                    #   共享页面 / 游戏 / 组件 / 状态 / API 与平台适配
│  ├─ web/                    #   Web 入口、PWA manifest 与品牌图标
│  ├─ windows/                #   Windows runner（无边框窗口、单实例、高性能 GPU）
│  ├─ tool/build_windows.js   #   Windows 构建 + Inno Setup 安装包 + 更新清单
│  └─ android/                #   包名 com.chimu.crew、签名与启动资源
├─ deploy/                    # systemd unit、env 样例、宝塔一键部署脚本
├─ devtools/                  # 字体子集、图标、图片压缩、记忆 CLI、接口对拍等脚本
├─ memory/                    # 多 agent 长期记忆（append-only JSONL + 人读摘要）
├─ docs/                      # 设计规范、部署步骤、发版记录、ADR
├─ WIN/                       # Windows 便携版构建产物（不入库）
├─ exe/                       # Windows 安装包与 update.json（不入库，上传 OBS）
└─ APK/                       # 站内提供下载的安装包
```

## 本地运行

### 1. 运行 Flutter Web（新版）

```bash
cd flutter
flutter run -d web-server --web-hostname=127.0.0.1 --web-port=8019
```

打开 <http://127.0.0.1:8019/>。Release 构建：

```bash
cd flutter
bash tool/build_web.sh
# 产物：flutter/build/web/，包含本地 CanvasKit、gzip 预压缩文件并已裁剪未用渲染器
```

部署时保留服务端 `/trashapi` 与 `/api` 反向代理，并将前端路由回退到 Flutter Web 构建产物里的 `index.html`。
Nginx 请启用 `gzip_static` 并参考 [`docs/nginx-citro-web.conf`](docs/nginx-citro-web.conf) 设置压缩与缓存；
线上完整 vhost 与 `/trashapi` 反代配置见 [`docs/nginx/`](docs/nginx/)（含修改前备份）。
Edge 与 Safari 会使用本站 CanvasKit，不再请求 CDN。

### 2. Windows 桌面端（开发）

前置：Windows 10 1809+ / Windows 11 x64、VS 2022 Build Tools（勾选 **Desktop development with C++**）、
NuGet CLI（`flutter_inappwebview_windows` 构建 WebView2 时需要）、Microsoft Edge WebView2 Runtime（Win10/11 通常已内置）。
直接运行：

```powershell
cd flutter
flutter pub get
flutter run -d windows
```

窗口默认 1200×720、最小 780×560；支持完全无边框拖拽、双击标题栏最大化、四周缩放、单实例；
全站搜索只保留侧栏入口，不显示滚动条；“我的”为圆角浮窗。桌面端数独用 1–9 / 方向键 / 退格，
贪吃蛇用 WASD / 方向键，跳一跳支持空格；成语接龙与飞花令选好输入法候选词后点“接”提交。
Windows 版使用 iPad 界面，与其他端共用同一套响应式版式。

### 3. 后端（Cloudflare 生产 / 本地 Rust 参考）

生产后端是 Cloudflare Workers，部署、资源与本地开发命令见 [`cloudflare/README.md`](cloudflare/README.md)（前端通过 `https://citro.cn/trashapi` 访问；本地可用 `wrangler dev --config api/wrangler.toml`）。

本地 Rust 参考实现（行为基准/对拍，不再部署）：

```powershell
$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"   # cargo 不在默认 PATH
cd server-rust
cargo run --release
# 默认监听 127.0.0.1:10003，对外暴露 /api/*
```

前端通过 `/trashapi` 前缀访问后端（生产由 Workers 路由 `citro.cn/trashapi/*` 与 `www.citro.cn/trashapi/*` 接管）。纯本地静态预览时社区/登录功能不可用，控制台出现 `/trashapi` 404 属正常现象。

`server-rust/data/` 会在首次启动时自动创建，无需手工准备数据。改动后端后请依次执行
`cargo fmt --all -- --check`、`cargo clippy --all-targets -- -D warnings`、`cargo test`（当前 109 项）。

线上流量目前仍由 Cloudflare Workers 承载（见 [`cloudflare/README.md`](cloudflare/README.md)）；华为云源站已于 2026-12-17 重建并通过验证，因 ICP 备案与域名阻断暂未切回（见 [`docs/citro-华为云回迁-20261217.md`](docs/citro-华为云回迁-20261217.md)）。原 Linux + systemd + Nginx 部署文档 [`docs/citro-Rust后端部署.md`](docs/citro-Rust后端部署.md) 与 `deploy/` 仍适用。

## 配置

敏感配置**不写进代码**。生产 Worker 的密钥用 `wrangler secret put` 配置（`GLM_API_KEY`、`SHOWAPI_KEY`、`APNS_PRIVATE_KEY`，见 `cloudflare/README.md`）；本地 Rust 参考实现优先读环境变量，其次读 `server-rust/config.local.json`（该文件已被 `.gitignore` 排除）：

| 变量 | 用途 | 不配置时 |
| --- | --- | --- |
| `SHOWAPI_KEY` | 万维易源 appKey（星座运势接口） | 运势接口不可用，其它功能正常 |
| `GLM_API_KEY` | 智谱 GLM Key，供 `/trashapi/api/ai`、`/api/asr` 服务端代理与 CiCi 机器人使用 | Web AI 返回“暂未配置”，CiCi 关闭，其它功能正常 |
| `PORT` / `HOST` | 监听端口（默认 10003）与地址（默认 127.0.0.1） | 本地开发默认值 |
| `DATA_DIR` | JSON 数据与上传文件目录 | `./data` |
| `CITRO_CONFIG` | 指定 `config.local.json` 路径 | 依次查找 `./`、可执行文件目录 |
| `APNS_TEAM_ID` / `APNS_KEY_ID` / `APNS_BUNDLE_ID` | Apple 推送凭据（`.p8` 密钥用 `APNS_PRIVATE_KEY_FILE` 或 `APNS_PRIVATE_KEY_B64` 提供） | 推送投递静默关闭，通知列表仍可用 |

```powershell
# 环境变量方式
$env:GLM_API_KEY = 'xxx'; cd server-rust; cargo run
```

## Windows 构建

前置：VS 2022 Build Tools（C++ 桌面工作负载）、Windows 10 SDK、NuGet CLI、Inno Setup 6（仅打安装包需要）。
构建脚本会自动产出便携版、用户级安装包和更新清单：

```powershell
cd flutter
node tool/build_windows.js
# 产物（均已 gitignore，不入库）：
# WIN/Citro-v1.8.0-win64/            便携版（Citro.exe + data + DLL）
# exe/Citro-v1.8.0-win64-setup.exe   安装包（Inno Setup，安装到 %LOCALAPPDATA%\Programs\Citro，无需管理员）
# exe/update.json                    应用内更新清单（含 size 与 SHA-256）
# 只出便携版：node tool/build_windows.js --no-installer
```

安装器使用 Citro 主题和全中文向导：自定义欢迎 / 完成页插画、应用图标、中文语言文件与
“创建桌面快捷方式 / 启动 Citro”等全部文案；安装到当前用户目录，无需管理员权限。

安装包支持静默更新：应用内检查到新版本后，下载到临时目录 → 校验 size + SHA-256 → 启动 Inno Setup →
应用退出 → 静默安装 → 自动拉起新版本。更新安装脚本用 PowerShell 运行，确认 Setup 已启动后应用才退出，
避免脚本被一起结束或旧实例互斥锁挡住重启。

发布更新时，把 `exe/Citro-vX-win64-setup.exe` 和 `exe/update.json` 上传到
`https://obs.citro.cn/exe/`（清单中的 `url` 默认指向该目录）。对象存储已改为 Cloudflare R2（`citro-obs` Worker），不再公开写：
用 `node devtools/upload-obs.mjs exe exe/Citro-vX-win64-setup.exe exe/update.json` 上传，令牌从环境变量 `CITRO_OBS_TOKEN` 或本机 `~/.citro/obs-upload-token.txt` 读取。构建时可覆盖：

- `UPDATE_BASE_URL=https://your.host/exe`：修改清单里生成的下载地址
- `WINDOWS_UPDATE_MANIFEST_URL=https://your.host/exe/update.json`：修改应用内检查地址
- 清单字段：`version`、`versionCode`、`url`（HTTPS）、`size`、`sha256`、`notes`、`publishedAt`、`force`

**代码签名**：当前安装包与 exe 未签名，Windows SmartScreen 可能提示“未知发布者”。正式分发建议为
`Citro.exe` 和 setup 配置代码签名证书（Inno Setup 的 `SignTool`），不要在仓库中保存证书/口令。

Windows 端已验证：Win11 21H2 x64 上多比例窗口（800×600 / 1024×768 / 1200×720 / 1600×700 / 800×1000）、
最大化/最小化/还原/拖拽/缩放/单实例、资源库 3 列/2 列、WebView2 极限刹车、AI 代理、定位天气、
全局搜索、应用内更新全链路。Win10 未在真机逐项验证；如需最低版本兼容性验收，请在 Win10 1809+ 上复跑。

## Android 构建

前置：JDK 17+、Android SDK（在 `flutter/android/local.properties` 写 `sdk.dir=...`，该文件不入库）。

```bash
cd flutter
node build.js release     # 产出 ../APK/Citro-v1.8.0-release.apk
```

- v1.8.0 在 v1.7.10 基础上新增 **App 内检查更新**：启动自动检查、应用内下载、进度 / 取消 / 跳过版本、FileProvider 拉起系统安装器；启动页保持纯插画，不显示版本号。v1.7.10 的账号注销、隐私政策 / 用户协议、注册同意勾选、AI 数据披露、社区举报与本地黑名单、120Hz 与小游戏优化全部保留。
- 12 个游戏页（2048 / 记忆卡牌 / 数独 / 数织 / 数字华容道 / 贪吃蛇 / 羊了个羊 / 跳一跳 / 淘气小球 / 极限刹车 / 成语接龙 / 飞花令）按 Web 原版逐像素复刻：390×844 下与 Chrome 参考图均差 0.97~3.65（0~255 灰度），标题 / HUD / 按钮 / 棋盘几何逐行对齐；成语接龙与飞花令的 AI 兜底走 GLM-5.3-Flash 轻度思考（`thinking.type=enabled` + `reasoning_effort=low`）。
- APK：`APK/Citro-v1.8.0-release.apk`（versionCode 1800，versionName 1.8.0，通用 ABI，release 签名与 v1.1.1 相同）；打卡抽签支持 12 张每日轮换卡背与 3D 翻面动画，星象运势全部由 AI 生成。
- 构建内存已限制为 3G 堆 / 768M Metaspace，关闭 Gradle daemon、并行与 VFS 监听；**不要同时运行模拟器和 Gradle 构建**，避免 16G 开发机进入内存/供电压力区。
- 工程路径含中文时，AOT 编译对路径编码敏感：请先执行 `subst X: "C:\webflu\Citro-NEXT"`，再从 `X:\flutter` 构建（`build.js` 会自动注入 UTF-8 JVM 参数）。
- 签名依赖 `flutter/android/app/key.properties` 与 `密钥/citro-release.jks`，两者只存在本地、**绝不入库**；
  缺失时只能产出 debug 签名的验证包。

## 仓库安全约定

本仓库**不包含**以下内容，克隆后请自行准备：

- 任何密钥、签名文件（`密钥/`、`*.jks`、`keystore.properties`、`.env`、`config.local.json`）
- 线上用户数据（`server-rust/data/` 下账号、会话、帖子、头像、语音等）
- 构建产物与缓存（`.gradle*`、`assets/www`、`*.apk` 除 `APK/` 内提供下载的版本）
- 第三方大文件下载资源（`小工具/`、`外设驱动/`，体积大且有版权风险，只在服务器上提供）
- 服务端 AI/星象组件（`zodiac-ai/` Python 星盘引擎）不在本仓库内，
  因此单独 clone 无法完整复现线上的 AI 星象能力

## 协作与文档

- [`AGENTS.md`](AGENTS.md)：目录、构建、工作规则、完成定义
- [`cloudflare/README.md`](cloudflare/README.md)：Cloudflare 生产资源、构建部署与验证记录
- [`docs/citro-后端搬迁Cloudflare-可行性评估.md`](docs/citro-后端搬迁Cloudflare-可行性评估.md)：搬迁评估与实施结果
- [`server-rust/CONTRACT.md`](server-rust/CONTRACT.md)：后端接口契约与并行开发约定
- [`docs/CODE-STANDARDS.md`](docs/CODE-STANDARDS.md)：代码规范与评审清单
- [`memory/`](memory/)：多 agent 长期记忆（`node devtools/memory/memory.mjs digest`）
- [`docs/adr/`](docs/adr/)：架构决策记录
- [`docs/citro-Rust后端部署.md`](docs/citro-Rust后端部署.md)：旧 Linux 生产部署与回滚（历史参考，已停用）
- [nosh 风格重设计](docs/citro-nosh-redesign.md)（**当前视觉**，2026-11 起）
- [旧版设计规范](docs/citro-design.md)（手账 Paper Desk，已退役，仅作历史对照）
- [素材与字体清单](docs/citro-assets.md)
- [Android 发版记录](docs/)（v1.1.3 起，`citro-android-v1.1.3-release.md` … `v1.7.*`）
- [功能规格](docs/compose/spec/)

## 说明

个人项目，代码可自由参考学习。站点内涉及的第三方素材（游戏 Mod 封面、字体子集、客户端图标等）
版权归各自作者所有，请勿直接商用。部署到公网前请务必替换为自己的域名、密钥与用户数据。
