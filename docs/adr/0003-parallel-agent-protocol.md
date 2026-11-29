# ADR-0003: 多 agent 并行迁移协议

- 状态：已接受
- 日期：2026-11-30

## 背景

后端有 70+ 路由、十几个领域，单 agent 串行迁移周期长。并行 agent 的主要风险不是写代码慢，而是：接口漂移、文件互相覆盖、决策失忆、重复踩坑。

## 决定

1. **所有权表**：`server-rust/CONTRACT.md` 明确每个文件只有一个 owner；`server-rust/src/main.rs`、`server-rust/src/api/mod.rs`、`server-rust/Cargo.toml` 由 lead 独占。
2. **统一 handler 契约**：固定 extractor 顺序与返回类型，共享 helper 只增不改；feature 文件只导出 `routes()`。
3. **追加式记忆**：`memory/agents/<agent>.jsonl` 每 agent 一个分片，append-only，git 合并零冲突；`devtools/memory/memory.mjs` 提供 log/list/search/digest/verify。
4. **行为基准**：Node 源码是唯一事实来源；偏离必须在报告里逐条说明。
5. **合并门禁**：`cargo check` + `clippy -D warnings` + `cargo test`，CI 同款。

## 后果

- agent 之间不需要互相等待，只需要在共享层变更时由 lead 广播。
- 记忆是“过程知识”，不是代码注释的替代品；能从代码读出的内容不写入记忆。
- 分片文件会随时间变多，`digest` 负责压缩成可注入的摘要。

## 备选方案

- 单一 `memory.jsonl` 全员追加：git 合并冲突概率高，弃用。
- 只用聊天上下文：跨 session / 换模型即丢失，弃用。