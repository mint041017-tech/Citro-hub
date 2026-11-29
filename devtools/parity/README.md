# 响应级对拍（Node ↔ Rust）

生产环境自 2026-11-30 起只运行 Rust（`server-rust/`）。本目录的脚本仍保留，但**运行前提是一份 Node 归档**：

- 本地仓库：同级 `..\Citro\trash\`（含 `trash.js`、`apns.js`、`push-notifications.js`、`data/`）；
- 或服务器归档：`/www/backup/node-backend-20261130-061320/`。

没有归档时脚本会直接报错退出，不影响 Rust 侧构建与测试。

## 用法

```powershell
# 准备 Node 副本 + Rust 数据副本，跑匿名 GET 对拍与登录态流程
powershell -NoProfile -ExecutionPolicy Bypass -File devtools\parity\run-parity.ps1 -Prepare -Flows
```

产物：`.parity\node`（Node 副本，10103）、`.parity\rust-data`（Rust 数据副本，10203）、日志。`.parity/` 已被 `.gitignore` 忽略，可随时删除。

## 文件

| 文件 | 作用 |
| --- | --- |
| `compare.mjs` + `spec.json` | 30 条匿名 GET 的逐字段 JSON 对比（忽略时间戳、随机 id、本机绝对路径） |
| `flows.mjs` | 15 步认证流程（注册 → 改资料 → 注销级联） |
| `flows2.mjs` | 65 步业务流（发帖/评论/打卡/做饭/抽签/卡面/推送设备），随机性接口只比状态类与字段集合 |
| `run-parity.ps1` | 构建 Rust、`-Prepare` 复制两份数据、启动两侧、跑脚本、收尾 |

历史结果：compare 30/30、flows 15/15、flows2 62/62；Rust 侧 `cargo test` 108 passed。
