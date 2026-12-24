# AGENTS.md

本仓库是 Citro（吃木）的**完整项目仓库**。**当前生产后端是香港服务器上的 Rust 二进制（`server-rust/`）**：香港服务器 `191.40.41.126` 的 Nginx 将 `citro.cn/trashapi`（及 `api.citro.cn`）反代到本机 `127.0.0.1:10003` 的 `citro-api.service`，数据存 MySQL `docs` 表 + `/www/wwwroot/trash/data` 上传目录（2026-12-18 切流、2026-12-24 实测确认）。`cloudflare/` Workers/D1/R2 保留为备用与回滚实现（自定义域名已解绑，当前不承接线上 API 流量）。

## 先读什么

1. `cloudflare/README.md` 顶部「2026-12-18 生产已切到香港服务器」段落 —— **当前实际线上拓扑**（下文 Workers 资源表为回滚参考）。
2. `docs/citro-Rust后端部署.md` —— Rust 后端构建、二进制部署与回滚步骤（`deploy/bt-deploy.sh`）。
3. `docs/citro-华为云回迁-20261217.md` 与 `memory/PROJECT.md` —— 回迁背景与项目长期记忆。
4. `server-rust/CONTRACT.md` —— 接口契约基准（改接口或对齐行为时读）。
5. `docs/CODE-STANDARDS.md` —— 代码规范与评审清单。
6. `docs/adr/` —— 已定架构决策，不要推翻。

## 构建与验证

`server-rust/`（**当前线上生产**，Rust 后端）：

```powershell
$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"   # cargo 不在默认 PATH
cd server-rust
cargo check
cargo clippy --all-targets -- -D warnings
cargo test            # Windows 本机若 MinGW 链接报错可用 bash ../scripts/rust-check.sh，或在服务器 Linux 环境跑
cargo run             # 默认 127.0.0.1:10003；DATA_DIR 默认 ./data（PORT / HOST 可用环境变量覆盖）
```

香港服务器上线与冒烟（SSH 用 `ssh -i ~/.ssh/citro_deploy root@191.40.41.126`）：

- 服务器本身未把 cargo 装进系统 PATH；2026-12-24 已在 `/tmp/citro-rust`（`RUSTUP_HOME=/tmp/citro-rust/rustup`、`CARGO_HOME=/tmp/citro-rust/cargo`）装好 minimal stable 工具链，`/tmp/citro-rust-src` 有缓存源码与增量编译产物。1.9GB 内存机器上编译需临时挂 swap 且完事 `swapoff` 清理，别在高峰占满线上内存。
- 新二进制先在备用端口 + 独立临时 `DATA_DIR` 冒烟（设 `CITRO_CONFIG` 指向不存在文件避免误读线上 `config.local.json`），再备份 `/www/wwwroot/citro-api/citro-api`、用 `install` + `mv` 原子替换、`systemctl restart citro-api` 并做 10 秒健康检查（失败立即还原备份再重启）。也可参考 `deploy/bt-deploy.sh --binary` / `docs/citro-Rust后端部署.md`。
- 活动 H5 静态页放在 `/www/wwwroot/citro.cn/activity/<name>/`（`https://citro.cn/activity/<name>/`，与 `/trashapi` 同源）；活动卡片热更清单放在 `/www/wwwroot/obs.citro.cn/activity/current.json`（公网 `https://obs.citro.cn/activity/current.json`），源码与说明见 `activity/`。

Cloudflare Workers（备用 / 回滚实现，本地联调与部署）：

```powershell
cd cloudflare
node --check api/src/api/<feature>.js     # 对改动的 JS 文件逐个 node --check
$wr = "C:\webflu\Lume\server\node_modules\wrangler\bin\wrangler.js"
node $wr dev --config api/wrangler.toml --local --port 8792   # 本地 D1 + R2 联调
node $wr deploy --config api/wrangler.toml                    # 部署 Worker（不会自动把 citro.cn 切回 Worker，需另改域名绑定/DNS）
# 静态资源重建：node tools/build-site.mjs
```

想在同一份数据上与旧 Node 实现逐字段对拍：`devtools/parity/run-parity.ps1 -Prepare -Flows`（脚本会自动准备 Node 副本：优先用与线上完全一致的快照 `..\_citro-dirty-20261130\trash\trash.js`，缺失时回退 git 历史 `9563294`，见 `devtools/parity/README.md`）。

## 目录

- `server-rust/` —— **当前生产实现**（Rust 后端，香港服务器运行），业务模块在 `server-rust/src/api/<feature>.rs`
  - `server-rust/src/bot.rs` —— CiCi 社区机器人：发帖后主动评论、回复 @CiCi 或回复它的人（无 `GLM_API_KEY` 时关闭）
  - `server-rust/src/push_delivery.rs` —— APNs 投递：ES256 token + HTTP/2，仅 410 时摘除设备（无 `APNS_*` 时静默）
  - `server-rust/assets/cici.jpg` —— CiCi 头像，首次启动写入 `avatars/cici.jpg`
- `cloudflare/` —— **备用 / 回滚实现**：`api/`（Worker + D1，与 Rust 同源契约）、`web/`、`dl/`、`obs/`、`test/`、`val/`（Workers Assets/代理）、`tools/`（静态构建、导入工具）；回滚与资源说明见 `cloudflare/README.md`
- `activity/` —— 活动卡片热更清单与活动 H5 源码（`xmas/` 共享圣诞树、`xmas-card/` 3D 圣诞贺卡及多活动并行清单 `current.json`，说明见 `activity/README.md`；其中贺卡为 PolyForm Noncommercial 非商业许可）
- `flutter/`、`web/`、`miniprogram/`、`APK/`、`IPA/` —— 客户端与产物
- `docs/`、`material/`、`design-mockups/` —— 文档、素材、设计稿
- `memory/` —— 多 agent 长期记忆（append-only JSONL + 人读摘要）
- `devtools/` —— 构建脚本 + 对拍脚本（parity）+ 记忆 CLI

## 工作规则（摘要）

- 生产行为改动在 `server-rust/src/api/<feature>.rs`（在 `server-rust/src/api/mod.rs` 注册）；`cloudflare/api/src/api/<feature>.js` 仅在需要同步维护 Worker 备用实现时改，`cloudflare/api/src/{index,core,auth,store,router,config,upload,users,routes}.js` 谨慎小步改（新模块在 `routes.js` 汇总注册）。
- 历史契约参考是已归档的旧 Node 实现（快照 `..\_citro-dirty-20261130\trash\trash.js`，sha256 `a26a3aa4…c77f6`；git 历史 `9563294`）：字段、状态码、中文文案、限流参数、请求体上限作为既有接口行为基准，不要为「对齐旧 Node」破坏线上已在用的改进。
- Rust 侧禁止 `unwrap`/`expect`/`panic`/`todo`，禁止新增依赖，禁止跨 `.await` 持锁。
- 禁止提交密钥与迁移期敏感文件：`~/.citro/obs-upload-token.txt`、`cloudflare/api/seed.sql`、`.wrangler/` 状态、`config.local.json`、`server-rust/data/`。
- 完成后：改动 Rust 需 `cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`、`cargo test` 全绿；改动 JS 全部 `node --check` 通过；涉及生产路由必须部署到香港 `citro-api.service` 并做公网 `/trashapi` 冒烟（仅改 Worker 备用代码时不等于线上已生效）；并在 `memory/agents/<你的名字>.jsonl` 记一条 progress。

## 记忆协议

任何会影响他人的决定、踩过的坑、进度变化，用：

```powershell
node devtools/memory/memory.mjs log --agent <name> --kind decision --text "..." --ref server-rust/src/api/x.rs:42
node devtools/memory/memory.mjs digest      # 开工前读
node devtools/memory/memory.mjs search 限流  # 查历史
```

`memory/agents/*.jsonl` 每行一条，append-only；禁止改写历史行。详见 `memory/README.md`。

## 完成定义 (DoD)

- 目标路由全部注册、与既有接口契约对齐，部署后的线上后端（香港 `citro-api`）公网冒烟通过（若同步改了 Worker 备用实现，本地 Worker 冒烟也通过）；
- 改动 JS `node --check` 通过；Rust 改动 `cargo fmt --check`、`clippy -D warnings`、`cargo test` 全绿；
- `cloudflare/README.md` / `CONTRACT.md` / `memory/` 已更新（若接口或认知有变）。
