# AGENTS.md

本仓库是 Citro（吃木）后端的 **Rust 实现**；行为以 Node 参考实现 `..\Citro\trash\trash.js` 为唯一事实来源（只读，不改）。

## 先读什么

1. `CONTRACT.md` —— 并行开发的接口契约（handler 模板、helper、数据形状、禁止事项）。
2. `docs/CODE-STANDARDS.md` —— 代码规范与评审清单。
3. `memory/PROJECT.md` —— 项目长期记忆（目标、架构、当前进度）。
4. `docs/adr/` —— 已定架构决策，不要推翻。

## 构建与验证

```powershell
$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"   # cargo 不在默认 PATH
cargo check
cargo clippy --all-targets -- -D warnings
cargo test
cargo run            # 默认 127.0.0.1:10003；DATA_DIR 默认 ./data
```

Node 参考实现不在本仓库：`..\Citro\trash\`（`trash.js` + `data/`）。想在同一份数据上对拍，见 `devtools/parity/`。

## 目录

- `src/` Rust 后端（唯一活跃开发目标）；业务模块在 `src/api/<feature>.rs`
- `memory/` 多 agent 长期记忆（append-only JSONL + 人读摘要）
- `docs/` 规范与 ADR
- `devtools/` 对拍脚本（parity）、记忆 CLI、REST 推送兜底

## 工作规则（摘要）

- 只改自己负责的 `src/api/<feature>.rs`；`main.rs`、`api/mod.rs`、`Cargo.toml` 由 lead 维护。
- 行为以 Node 为准：字段、状态码、中文文案、限流参数、请求体上限逐项对齐。
- 禁止 `unwrap`/`expect`/`panic`/`todo`，禁止新增依赖，禁止跨 `.await` 持锁。
- 完成后：`cargo check` + `cargo test` 通过，并在 `memory/agents/<你的名字>.jsonl` 记一条 progress。

## 记忆协议

任何会影响他人的决定、踩过的坑、进度变化，用：

```powershell
node devtools/memory/memory.mjs log --agent <name> --kind decision --text "..." --ref src/api/x.rs:42
node devtools/memory/memory.mjs digest      # 开工前读
node devtools/memory/memory.mjs search 限流  # 查历史
```

`memory/agents/*.jsonl` 每行一条，append-only；禁止改写历史行。详见 `memory/README.md`。

## 完成定义 (DoD)

- 目标路由全部注册、行为与 Node 对齐、有测试；
- `cargo fmt --check`、`clippy -D warnings`、`cargo test` 全绿；
- `CONTRACT.md` / `memory/` 已更新（若接口或认知有变）。
