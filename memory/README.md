# 多 agent 长期记忆 (Project Memory)

目的：让并行的多个 agent（以及未来接手的人）在不读完整聊天记录的前提下，知道**做过什么决定、踩过什么坑、进度到哪**。

## 结构

```
memory/
├── PROJECT.md          稳定事实：目标、架构、模块进度（人读，lead 维护）
├── README.md           本文：协议
└── agents/
    ├── lead.jsonl      每个 agent 一个分片，append-only
    ├── posts.jsonl
    └── ...
```

- **分片即隔离**：每个 agent 只追加自己的 `<name>.jsonl`，git 合并永不冲突。
- **append-only**：历史行不修改、不删除；纠错=追加一条新记录并引用旧 id。
- **一条一个事实**：不要把整段总结塞一行；摘要放 `PROJECT.md`，细节放记录。

## 记录格式（每行一个 JSON）

```json
{"v":1,"id":"m9x2k1-ab12cd34","ts":"2026-11-30T03:20:00.000Z","agent":"lead","kind":"decision","text":"保留 JSON 文件存储，不做 SQLite 迁移","tags":["storage","adr-0002"],"refs":["docs/adr/0002-json-file-storage.md"]}
```

`kind` 五类：

| kind | 用途 | 例子 |
| --- | --- | --- |
| `decision` | 定了什么、为什么 | “登录限流用 scope=auth 8/min，与 Node 一致” |
| `gotcha` | 坑/反直觉行为 | “Node 的 X-Forwarded-For 取最后一段，不是第一段” |
| `progress` | 进度/认领 | “checkin 模块 6 条路由全部完成，cargo test 通过” |
| `question` | 待确认 | “/api/history/today 的旧数据是数组还是对象？” |
| `review` | 评审结论 | “posts 模块缺少越权删除校验，已退回” |

## 命令

```powershell
node devtools/memory/memory.mjs log --agent lead --kind decision --text "..." --tag storage --ref docs/adr/0002-json-file-storage.md
node devtools/memory/memory.mjs list --kind gotcha --limit 10
node devtools/memory/memory.mjs search 限流
node devtools/memory/memory.mjs digest          # 注入 prompt 用
node devtools/memory/memory.mjs verify          # CI / 提交前
```

## 使用规则

1. **开工前**：`digest` 读一遍；搜一下自己模块的关键词，避免重复踩坑。
2. **收工前**：至少一条 `progress`；有决策/坑就补 `decision` / `gotcha`。
3. **不要记录**：密码、token、手机号、邮箱、完整 Cookie、大段日志、可从代码直接看出的内容。
4. **引用**：`--ref` 写 `path:line` 或 ADR 文件名，方便跳转。
5. **同步**：记忆随 git 提交同步；合并后跑一次 `verify`。

## 与 ADR 的分工

- ADR（`docs/adr/`）：一次性、需要评审的架构决定，正文完整、长期有效。
- `memory/`：高频、增量、可追加的过程知识；可以指向 ADR。
- `PROJECT.md`：当前状态的快照；每完成一个阶段由 lead 更新。