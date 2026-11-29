# 响应级对拍（Node ↔ Rust）

生产环境自 2026-11-30 起只运行 Rust（`server-rust/`），Node 源码已从工作区删除。本目录脚本仍保留，但**运行前需要取回 Node 实现**：

```powershell
# 从 git 历史恢复 Node 源码（含 trash.js / apns.js / push-notifications.js）
git checkout 9563294 -- trash/
# 用完删掉：git rm -r --cached trash; Remove-Item -Recurse trash
```

或直接使用服务器备份 `/www/backup/node-backend-20261130-061320/`。`trash/data` 从未入库，对拍用的数据快照需自行准备（`-Prepare` 会复制 `trash/data`）。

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
