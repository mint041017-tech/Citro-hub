# AGENTS.md

本仓库是 Citro（吃木）的**完整项目仓库**。**生产后端为 Cloudflare Workers（`cloudflare/`，JS + D1 + R2）**；`server-rust/` 保留为行为基准与 parity 参考（已不再部署）。

## 先读什么

1. `cloudflare/README.md` —— 生产架构、Cloudflare 资源、构建/部署与验证记录。
2. `docs/citro-后端搬迁Cloudflare-可行性评估.md` —— 搬迁评估与实施结果。
3. `memory/PROJECT.md` —— 项目长期记忆（目标、架构、当前进度）。
4. `server-rust/CONTRACT.md` —— 行为基准接口契约（改 Rust 或对齐行为时读）。
5. `docs/CODE-STANDARDS.md` —— 代码规范与评审清单。
6. `docs/adr/` —— 已定架构决策，不要推翻。

## 构建与验证

Cloudflare 生产（当前主要开发目标）：

```powershell
cd cloudflare
node --check api/src/index.js            # 对改动的 JS 文件逐个 node --check
node tools/build-site.mjs                # 从 Flutter/下载站构建产物生成 web/dl 静态资源
$wr = "C:\webflu\Lume\server\node_modules\wrangler\bin\wrangler.js"
node $wr deploy --config api/wrangler.toml
# web / dl / obs / test / val 同法：node $wr deploy --config <name>/wrangler.toml
```

`server-rust/`（行为基准与本地 parity，不再部署）：

```powershell
$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"   # cargo 不在默认 PATH
cd server-rust
cargo check
cargo clippy --all-targets -- -D warnings
cargo test
cargo run            # 默认 127.0.0.1:10003；DATA_DIR 默认 ./data
```

想在同一份数据上与旧 Node 实现逐字段对拍：`devtools/parity/run-parity.ps1 -Prepare -Flows`（脚本会自动准备 Node 副本：优先用与线上完全一致的快照 `..\_citro-dirty-20261130\trash\trash.js`，缺失时回退 git 历史 `9563294`，见 `devtools/parity/README.md`）。

## 目录

- `server-rust/` —— Rust 后端（行为基准与 parity 参考，不再部署），业务模块在 `server-rust/src/api/<feature>.rs`
  - `server-rust/src/bot.rs` —— CiCi 社区机器人：发帖后主动评论、回复 @CiCi 或回复它的人（无 `GLM_API_KEY` 时关闭）
  - `server-rust/src/push_delivery.rs` —— APNs 投递：ES256 token + HTTP/2，仅 410 时摘除设备（无 `APNS_*` 时静默）
  - `server-rust/assets/cici.jpg` —— CiCi 头像，首次启动写入 `avatars/cici.jpg`
- `cloudflare/` —— **生产实现**：`api/`（Worker + D1，对应 81 条路由）、`web/`、`dl/`、`obs/`、`test/`、`val/`（Workers Assets/代理）、`tools/`（静态构建、导入工具）；部署与资源见 `cloudflare/README.md`
- `flutter/`、`web/`、`miniprogram/`、`APK/`、`IPA/` —— 客户端与产物
- `docs/`、`material/`、`design-mockups/` —— 文档、素材、设计稿
- `memory/` —— 多 agent 长期记忆（append-only JSONL + 人读摘要）
- `devtools/` —— 构建脚本 + 对拍脚本（parity）+ 记忆 CLI

## 工作规则（摘要）

- 生产行为改动在 `cloudflare/api/src/api/<feature>.js` 等模块；`cloudflare/api/src/{index,core,auth,store,router,config,upload,users,routes}.js` 由 lead 维护。`server-rust/src/` 是行为基准，只在需要对齐/补测试时改。
- 行为基准是已归档的**线上** Node 实现（快照 `..\_citro-dirty-20261130\trash\trash.js`，sha256 `a26a3aa4…c77f6`；git 历史 `9563294` 是它的较早版本，缺 `/api/play/puns` 等未提交改动）：字段、状态码、中文文案、限流参数、请求体上限逐项对齐。
- Rust 侧禁止 `unwrap`/`expect`/`panic`/`todo`，禁止新增依赖，禁止跨 `.await` 持锁。
- 禁止提交密钥与迁移期敏感文件：`~/.citro/obs-upload-token.txt`、`cloudflare/api/seed.sql`、`.wrangler/` 状态、`config.local.json`、`server-rust/data/`。
- 完成后：改动的 JS 全部 `node --check` 通过；涉及生产路由则部署对应 worker 并冒烟（见 `cloudflare/README.md`）；Rust 变更仍需 `cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`、`cargo test` 全绿；并在 `memory/agents/<你的名字>.jsonl` 记一条 progress。

## 记忆协议

任何会影响他人的决定、踩过的坑、进度变化，用：

```powershell
node devtools/memory/memory.mjs log --agent <name> --kind decision --text "..." --ref server-rust/src/api/x.rs:42
node devtools/memory/memory.mjs digest      # 开工前读
node devtools/memory/memory.mjs search 限流  # 查历史
```

`memory/agents/*.jsonl` 每行一条，append-only；禁止改写历史行。详见 `memory/README.md`。

## 完成定义 (DoD)

- 目标路由全部注册、行为与归档实现对齐，部署后的 Worker 冒烟通过；
- 改动 JS `node --check` 通过；Rust 改动 `cargo fmt --check`、`clippy -D warnings`、`cargo test` 全绿；
- `cloudflare/README.md` / `CONTRACT.md` / `memory/` 已更新（若接口或认知有变）。
