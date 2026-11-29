# AGENTS.md

本仓库是 Citro（吃木）的**完整项目仓库**，后端为 Rust 实现（`server-rust/`），也是唯一后端。

## 先读什么

1. `server-rust/CONTRACT.md` —— 并行开发的接口契约（handler 模板、helper、数据形状、禁止事项）。
2. `docs/CODE-STANDARDS.md` —— 代码规范与评审清单。
3. `memory/PROJECT.md` —— 项目长期记忆（目标、架构、当前进度）。
4. `docs/adr/` —— 已定架构决策，不要推翻。

## 构建与验证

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

- `server-rust/` —— Rust 后端（唯一后端，唯一活跃开发目标），业务模块在 `server-rust/src/api/<feature>.rs`
  - `server-rust/src/bot.rs` —— CiCi 社区机器人：发帖后主动评论、回复 @CiCi 或回复它的人（无 `GLM_API_KEY` 时关闭）
  - `server-rust/src/push_delivery.rs` —— APNs 投递：ES256 token + HTTP/2，仅 410 时摘除设备（无 `APNS_*` 时静默）
  - `server-rust/assets/cici.jpg` —— CiCi 头像，首次启动写入 `avatars/cici.jpg`
- `flutter/`、`web/`、`miniprogram/`、`APK/`、`IPA/` —— 客户端与产物
- `docs/`、`material/`、`design-mockups/` —— 文档、素材、设计稿
- `memory/` —— 多 agent 长期记忆（append-only JSONL + 人读摘要）
- `devtools/` —— 构建脚本 + 对拍脚本（parity）+ 记忆 CLI

## 工作规则（摘要）

- 只改自己负责的 `server-rust/src/api/<feature>.rs`；`server-rust/src/main.rs`、`server-rust/src/api/mod.rs`、`server-rust/Cargo.toml` 由 lead 维护。
- 行为基准是已归档的**线上** Node 实现（快照 `..\_citro-dirty-20261130\trash\trash.js`，sha256 `a26a3aa4…c77f6`；git 历史 `9563294` 是它的较早版本，缺 `/api/play/puns` 等未提交改动）：字段、状态码、中文文案、限流参数、请求体上限逐项对齐。
- 禁止 `unwrap`/`expect`/`panic`/`todo`，禁止新增依赖，禁止跨 `.await` 持锁。
- 完成后：`cargo check` + `cargo test` 通过，并在 `memory/agents/<你的名字>.jsonl` 记一条 progress。

## 记忆协议

任何会影响他人的决定、踩过的坑、进度变化，用：

```powershell
node devtools/memory/memory.mjs log --agent <name> --kind decision --text "..." --ref server-rust/src/api/x.rs:42
node devtools/memory/memory.mjs digest      # 开工前读
node devtools/memory/memory.mjs search 限流  # 查历史
```

`memory/agents/*.jsonl` 每行一条，append-only；禁止改写历史行。详见 `memory/README.md`。

## 完成定义 (DoD)

- 目标路由全部注册、行为与归档实现对齐、有测试；
- `cargo fmt --check`、`clippy -D warnings`、`cargo test` 全绿；
- `CONTRACT.md` / `memory/` 已更新（若接口或认知有变）。
