# citro-api (Rust)

`..\..\Citro\trash\trash.js`（Node，单文件 ~5.8k 行）的 Rust 重写：单 crate、单二进制，沿用与 Node 版完全相同的 `data/*.json` 布局（可直接读线上数据，便于回滚）。2026-11-30 起生产只运行本二进制。

Node 参考实现**不在本仓库**，已下线并归档在同级 `..\..\Citro\trash\`（`trash.js`），只读不改；服务器上的副本已归档到 `/www/backup/node-backend-20261130-061320`。

- 协作契约：[`CONTRACT.md`](CONTRACT.md)
- 代码规范：[`../docs/CODE-STANDARDS.md`](../docs/CODE-STANDARDS.md)
- 架构决策：[`../docs/adr/`](../docs/adr/)
- 迁移清单与差异：[`MIGRATION.md`](MIGRATION.md)
- 进度快照：[`../memory/PROJECT.md`](../memory/PROJECT.md)

## 构建与运行

```powershell
$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"   # cargo 不在默认 PATH
cargo run                     # 127.0.0.1:10003
cargo test
cargo clippy --all-targets -- -D warnings
cargo build --release         # target/release/citro-api.exe
```

## 配置

环境变量优先，其次 `config.local.json`（查找顺序：`$CITRO_CONFIG`、`./config.local.json`、`../trash/config.local.json`、`../../Citro/trash/config.local.json`、可执行文件目录）。

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 监听地址 |
| `PORT` | `10003` | 监听端口 |
| `DATA_DIR` | `./data` | 数据与上传目录（接生产数据时指向 `..\Citro\trash\data`） |
| `GLM_API_KEY` | 空 | 未设置时 `/api/ai`、`/api/asr` 返回 503 `AI 服务暂未配置` |
| `GLM_MODEL` | `glm-5.3-flash` | 文本模型 |
| `SHOWAPI_KEY` | 空 | 天气/黄历 |
| `APNS_*` | 空 | 推送（可选） |

## 行为约定（与 Node 一致）

- 路由同时挂在 `/` 与 `/trashapi`（Node 会剥离该前缀）。
- 所有响应 JSON；错误统一 `{"err":"中文"}`；未匹配路由 404 纯文本 `Not Found`。
- Cookie `trash_token`（HttpOnly，30 天），`X-Trash-Token` 兜底。
- 图片/语音以 base64 data URL 提交，落盘为 `avatars/ postimgs/ voices/ cookimgs/`。
- 日期按 UTC+8。

## 目录

```
src/
├── main.rs      进程入口与路由装配
├── api/         领域模块（每个文件一个 feature，导出 routes()）
├── auth.rs      会话 / Cookie / scrypt
├── config.rs    配置加载
├── error.rs     ApiError
├── http.rs      响应 / 查询串 / 限流 / CORS
├── jobs.rs      后台清理任务
├── state.rs     AppState
├── store.rs     JSON 文档存储
├── time.rs      UTC+8 时间工具
└── upload.rs    上传解析与静态资源
```

## 迁移状态

74 条路由全部迁移；`devtools/parity/` 三套对拍脚本对 Node 全绿（30/30、15/15、65/65）。
逐模块状态与已知差异见 [`MIGRATION.md`](MIGRATION.md)。
