# 代码规范 (Code Standards)

适用于本仓库全部 Rust 代码（`server-rust/src/`），以及新增的文档、脚本。违反规范的 PR 不予合并；CI 会在 `fmt` / `clippy -D warnings` / `test` 三道关卡拦截。

## 1. 目录与分层

```
server-rust/src/
├── main.rs        进程入口：配置、路由装配、优雅退出（仅 lead 修改）
├── config.rs      环境变量 + config.local.json
├── state.rs       AppState（配置、数据、HTTP 客户端、限流器）
├── store.rs       JSON 文档存储 + 上传目录
├── http.rs        响应、查询串、限流、CORS 等 HTTP 基础设施
├── auth.rs        会话/Cookie/口令散列/随机 id
├── error.rs       ApiError（唯一错误类型）
├── upload.rs      图片/语音解析与静态文件服务
├── time.rs        UTC+8 日期工具
├── jobs.rs        后台定时任务
└── api/
    ├── mod.rs     路由表装配（仅 lead 修改）
    ├── users.rs   用户查询与跨模块迁移（共享）
    ├── auth.rs    账号域
    └── <feature>.rs  其余领域，每个文件一个 feature
```

规则：

- 一个 feature 一个文件；文件超过 800 行时按“读/写”拆子模块，但对外仍只暴露一个 `routes()`。
- 领域模块之间只通过 `crate::api::users`、`crate::store`、`crate::time` 这些共享层交互，不互相 `use` 对方 handler。
- 共享代码放在共享层；发现三处重复再抽象，不要提前抽象。

## 2. 命名

- 模块/文件：`snake_case`，领域名词（`checkin`、`zodiac`、`cook`），不加 `handler_` 前缀。
- 函数：动词开头（`list_posts`、`create_note`、`parse_range`）；布尔返回用 `is_` / `has_` / `can_`。
- 类型：`UpperCamelCase`；常量：`SCREAMING_SNAKE_CASE`；生命周期/泛型：短名 `'a`、`T`、`F`。
- 与 Node 对齐的概念沿用原字段名（`uid`、`nick`、`createdAt`），不要“美化”成 `user_id`。

## 3. 错误处理

- 对外错误只用 `ApiError`，消息为面向前端的中文原文；内部细节只进日志。
- 禁止 `unwrap()` / `expect()` / `panic!` / `todo!()`（clippy deny）。确实不可能失败时用 `unwrap_or_else` + 安全默认值，或 `let Some(x) = ... else { return ... }`。
- `?` 优先；需要补充上下文时用 `map_err`，不要把 `io::Error` 文本直接回给客户端。
- 所有 JSON 错误响应形如 `{"err": "..."}`；状态码必须与 Node 一致（400/401/403/404/409/413/429/500/502/503）。
- 内部异常一律 500 `服务器内部错误`，并 `tracing::error!` 记录原因。

## 4. 异步与并发

- 禁止跨 `.await` 持有 `std::sync::Mutex` / `DataStore` 内部锁。先 `get` 出数据副本，异步操作结束后再 `update` 落盘。
- CPU 密集（scrypt、图片解码）放 `tokio::task::spawn_blocking`。
- 后台任务用 `tokio::spawn` + `interval`，必须处理 `JoinHandle` 的生命周期（进程退出即结束）。
- 不允许 `std::thread::sleep`；用 `tokio::time::sleep`。

## 5. HTTP 与协议兼容

- 响应统一经 `http::json` / `ok` / `plain_404`，保证 `Content-Type: application/json; charset=utf-8` 与 `Cache-Control: no-store`。
- 查询参数用 `Qs`（first-wins，语义等同 `URLSearchParams.get`），不要手写 `split('&')`。
- 请求体大小限制按路由设置，超限返回 413 与 Node 相同的文案。
- Cookie：`trash_token`，`HttpOnly`、`Max-Age=2592000`、`SameSite`/`Secure` 逻辑集中在 `auth.rs`，业务代码不得手写 `Set-Cookie`。
- CORS 只在中间件里处理；handler 不要自行加 `Access-Control-*`（`/api/play` 的公开 CORS 除外）。
- 静态资源：图片名必须匹配 `^[A-Za-z0-9_-]+\.jpg$`，语音名必须匹配 `^[A-Za-z0-9_-]+\.(webm|mp4|m4a|ogg|oga|mp3|wav)$`；禁止把用户输入直接拼进路径。
- 时间：对外一律 UTC+8 的 `YYYY-MM-DD` / 毫秒时间戳，用 `time` 模块。

## 6. 日志

- 使用 `tracing`，结构化字段：`tracing::warn!(user = %name, error = %err, "…")`。
- 级别：`error` 仅用于需要人介入的失败；`warn` 用于可恢复异常（外部 API 失败、文件缺失）；`info` 用于启动/关闭/后台任务摘要；`debug` 用于排查细节。
- 禁止记录密码、token、完整 Cookie、用户手机号/邮箱。

## 7. 测试

- 每个模块至少：成功路径、参数校验失败、未登录（如适用）。
- 集成测试用 `tower::ServiceExt::oneshot` 直接打 `api::router()`，断言状态码 + 关键 JSON 字段 + 中文文案。
- 测试必须可并行、不依赖固定端口、不写仓库内文件（用 `std::env::temp_dir()` 下的唯一目录）。
- 不追求覆盖率数字；追求“Node 改一行，测试会红”。

## 8. 格式化与静态检查

- `cargo fmt` 后提交；CI 跑 `cargo fmt --all --check`。
- `cargo clippy --all-targets -- -D warnings` 必须通过；`unwrap_used`/`expect_used`/`panic`/`todo`/`dbg_macro` 已在 `Cargo.toml` 的 `[lints.clippy]` 中 deny。
- 新代码不得引入新的 `#[allow(...)]`；确需时在同行写理由注释，并在评审中说明。

## 9. 提交规范

Conventional Commits，scope 用模块名：

```
feat(posts): port like/hug/comment endpoints
fix(auth): keep SameSite=None for cross-origin preflight
docs(memory): document agent log protocol
test(checkin): cover streak reset after a missed day
chore(ci): cache cargo registry
```

- 一个提交只做一件事；格式化与逻辑改动分开。
- 提交信息用英文；正文可中文，解释“为什么”而不是“做了什么”。
- 不提交 `data/`、`target/`、`config.local.json`、密钥、APK、截图。

## 10. 评审清单

- [ ] 响应字段/状态码/中文文案与 Node 一致（对照 `trash.js` 行号）
- [ ] 限流 scope、max、window 与 Node 一致
- [ ] 请求体上限与超限文案一致
- [ ] 未登录、参数缺失、越权（改他人数据）三类分支都有处理
- [ ] 无跨 `.await` 持锁
- [ ] 无 `unwrap`/`panic`，无新增 `allow`
- [ ] 上传文件路径不可穿越；旧文件正确删除
- [ ] 新增行为有测试；`cargo test` 全绿
- [ ] 文档/记忆已更新（新决策写 ADR，新坑写 `memory/`）

## 11. 安全

- 口令散列参数必须与 Node 一致（scrypt N=16384, r=8, p=1, 64 字节），否则存量用户无法登录。
- 比较散列/令牌用常量时间比较（`constant_time_eq`）。
- 任何文件读取都先做 basename + 白名单校验；禁止 `..`、绝对路径、UNC 路径。
- 外部 URL（天气、LLM、APNs）失败时降级，不把上游错误原文透传给客户端。

## 12. 文档

- 架构决策写 `docs/adr/NNNN-*.md`（一页以内：背景、决定、后果）。
- 跨模块接口变更先改 `CONTRACT.md`，再改代码。
- 长期知识写进 `memory/`（见 `memory/README.md`），不要只留在聊天记录里。