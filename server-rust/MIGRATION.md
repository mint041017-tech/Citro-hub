# Rust 迁移清单（路由级）

状态图例：✅ 已移植并对照 Node 验证；🧪 已移植待对比；✅ 进行中。
「模块」指 `src/` 下的文件；`api/` 前缀省略。

数据文件与 Node 完全一致（见 `CONTRACT.md` 与 ADR-0002），不迁移、不改名。

## 基础设施

| 能力 | 位置 | 状态 |
| --- | --- | --- |
| 配置（env + config.local.json） | `config.rs` | ✅ |
| JSON 文件存储（原子写） | `store.rs` | ✅ |
| 错误响应 `{"err": "..."}` | `error.rs` | ✅ |
| CORS / OPTIONS / no-store | `http.rs` | ✅ |
| 客户端 IP / 限流 | `http.rs` | ✅ |
| Cookie 签发与校验 | `auth.rs` | ✅ |
| 上传解析（图片/音频） | `upload.rs` | ✅ |
| 静态图片 / 语音（ETag、Range） | `upload.rs` | ✅ |
| 定时清理（会话、孤儿食谱图） | `jobs.rs` | ✅ |
| `/trashapi` 前缀双挂载 | `main.rs` | ✅ |

## 认证

| 路由 | 方法 | 模块 | 状态 |
| --- | --- | --- | --- |
| `/api/auth/qr/create` | POST | `api/auth.rs` | ✅ |
| `/api/auth/qr/confirm` | POST | `api/auth.rs` | ✅ |
| `/api/auth/qr/poll` | GET | `api/auth.rs` | ✅ |
| `/api/auth/me` | GET | `api/auth.rs` | ✅ |
| `/api/auth/register` | POST | `api/auth.rs` | ✅ |
| `/api/auth/login` | POST | `api/auth.rs` | ✅ |
| `/api/auth/name` | POST | `api/auth.rs` | ✅ |
| `/api/auth/profile` | POST | `api/auth.rs` | ✅ |
| `/api/auth/logout` | POST | `api/auth.rs` | ✅ |
| `/api/auth/delete` | POST | `api/auth.rs` | ✅ |
| `/api/auth/avatar` | POST | `api/auth.rs` | ✅ |

`devtools/parity/flows.mjs` 覆盖注册/登录/改名/生日/登出/注销全链路（15 步全等）。

## 社区

| 路由 | 方法 | 模块 | 状态 |
| --- | --- | --- | --- |
| `/api/posts` | GET / POST | `api/posts.rs` | ✅ |
| `/api/posts/{id}` | DELETE | `api/posts.rs` | ✅ |
| `/api/posts/{id}/like` | POST | `api/posts.rs` | ✅ |
| `/api/posts/{id}/hug` | POST | `api/posts.rs` | ✅ |
| `/api/posts/{id}/comment` | POST | `api/posts.rs` | ✅ |
| `/api/posts/{id}/comments` | GET | `api/posts.rs` | ✅ |
| `/api/posts/{id}/comments/{cid}` | DELETE | `api/posts.rs` | ✅ |
| `/api/report` | POST | `api/posts.rs` | ✅ |
| `/api/notes` | GET / POST | `api/posts.rs` | ✅ |
| `/api/notes/{id}` | DELETE | `api/posts.rs` | ✅ |

## 每日玩法

| 路由 | 方法 | 模块 | 状态 |
| --- | --- | --- | --- |
| `/api/checkin` | POST | `api/checkin.rs` | ✅ |
| `/api/checkin/action` | PUT | `api/checkin.rs` | ✅ |
| `/api/checkin/reflection` | PUT | `api/checkin.rs` | ✅ |
| `/api/checkin/stats` | GET | `api/checkin.rs` | ✅ |
| `/api/checkin/bootstrap` | GET | `api/checkin.rs` | ✅ |
| `/api/checkin/history` | GET | `api/checkin.rs` | ✅ |
| `/api/lantern` | GET | `api/lantern.rs` | ✅ |
| `/api/lantern/answer` | POST | `api/lantern.rs` | ✅ |
| `/api/lantern/emoji/draw` | POST | `api/lantern.rs` | ✅ |
| `/api/lantern/emoji/answer` | POST | `api/lantern.rs` | ✅ |
| `/api/zodiac` | GET / POST | `api/zodiac.rs` | ✅ |
| `/api/zodiac/ai` | GET | `api/zodiac.rs` | ✅ |
| `/api/zodiac/fortune` | GET | `api/zodiac.rs` | ✅ |
| `/api/draw` | GET / POST | `api/draw.rs` | ✅ |
| `/api/draw/reroll` | POST | `api/draw.rs` | ✅ |

## 食谱与游戏

| 路由 | 方法 | 模块 | 状态 |
| --- | --- | --- | --- |
| `/api/cook` | GET / POST | `api/cook.rs` | ✅ |
| `/api/cook/square` | GET | `api/cook.rs` | ✅ |
| `/api/cook/img` | POST | `api/cook.rs` | ✅ |
| `/api/cook/recipe` | POST | `api/cook.rs` | ✅ |
| `/api/cook/recipe/delete` | POST | `api/cook.rs` | ✅ |
| `/api/cook/shopping` | POST | `api/cook.rs` | ✅ |
| `/api/cook/fridge` | POST | `api/cook.rs` | ✅ |
| `/api/games/score` | POST | `api/games.rs` | ✅ |
| `/api/games/board` | GET | `api/games.rs` | ✅ |
| `/api/games/live` | POST | `api/games.rs` | ✅ |

## 外部代理与推送

| 路由 | 方法 | 模块 | 状态 |
| --- | --- | --- | --- |
| `/api/ai` | POST | `api/ai.rs` | ✅ |
| `/api/asr` | POST | `api/ai.rs` | ✅ |
| `/api/weather` | GET | `api/ai.rs` | ✅ |
| `/api/weather/geocode` | GET | `api/ai.rs` | ✅ |
| `/api/play` | GET / POST / OPTIONS | `api/ai.rs` | ✅ |
| `/api/play/puns` | GET | `api/ai.rs` | ✅ |
| `/api/push/devices` | POST / DELETE | `api/push.rs` | ✅ |
| `/api/notifications` | GET | `api/push.rs` | ✅ |
| `/api/notifications/read` | POST | `api/push.rs` | ✅ |

## 占星 / 卡牌 / 杂项

| 路由 | 方法 | 模块 | 状态 |
| --- | --- | --- | --- |
| `/api/astro/natal` | POST | `api/astro.rs` | ✅ |
| `/api/astro/transit` | POST | `api/astro.rs` | ✅ |
| `/api/astro/interpret` | POST | `api/astro.rs` | ✅ |
| `/api/astro/birth` | POST | `api/astro.rs` | ✅ |
| `/api/astro/version` | GET | `api/astro.rs` | ✅ |
| `/api/cards/sync` | POST | `api/cards.rs` | ✅ |
| `/api/cards/today` | POST | `api/cards.rs` | ✅ |
| `/api/cards/draw` | POST | `api/cards.rs` | ✅ |
| `/api/cards/grant` | POST | `api/cards.rs` | ✅ |
| `/api/home/layout` | GET | `api/misc.rs` | ✅ |
| `/api/todo` | GET / POST | `api/misc.rs` | ✅ |
| `/api/calendar` | GET / POST | `api/misc.rs` | ✅ |
| `/api/ledger` | GET / POST | `api/misc.rs` | ✅ |
| `/api/mbti` | GET / POST | `api/misc.rs` | ✅ |
| `/api/kei` | GET / POST | `api/misc.rs` | ✅ |
| `/api/moyu/config` | GET | `api/misc.rs` | ✅ |
| `/api/history/today` | GET | `api/misc.rs` | ✅ |

## 其它

| 路由 | 方法 | 模块 | 状态 |
| --- | --- | --- | --- |
| `/` | GET | `api/mod.rs` | ✅ |
| `/api/img/{bucket}/{file}` | GET / HEAD | `api/mod.rs` + `upload.rs` | ✅ |
| `/api/voice/{file}` | GET / HEAD | `api/mod.rs` + `upload.rs` | ✅ |
| 未匹配路径 | * | `main.rs` | ✅（`Not Found` 纯文本） |

## 对照验证结论

三套脚本都跑在「Node 10103 / Rust 10203，同一份 `trash/data` 副本」上：

| 脚本 | 覆盖 | 结果 |
| --- | --- | --- |
| `devtools/parity/compare.mjs` | 30 个匿名 GET（含 404、静态资源、CORS） | 30/30 |
| `devtools/parity/flows.mjs` | 注册→改名→生日→头像→登出→注销（含级联删除） | 15/15 |
| `devtools/parity/flows2.mjs` | 65 步登录态业务流：社区/笔记/打卡/灯笼/星座/抽签/食谱/游戏/卡牌/杂项/推送 | 65/65 |

`flows2.mjs` 里抽签、卡面这类**真随机**步骤只比较「状态类别 + 响应字段集合」，不比具体值；
其余步骤逐字段深比较（仅忽略 id/token/时间戳等两侧必然不同的字段）。

## 数据文件兼容（部署前必读）

`DATA_DIR` 下的 JSON 文件名必须与 Node 逐字一致，写错单复数会读到空文档并另写一份新文件，
线上表现为「历史数据看起来丢了」：

| 内容 | 文件名 |
| --- | --- |
| 抽签记录 | `zodiac-draws.json`（复数） |
| 运签缓存 | `zodiac-fortunes.json`（复数） |
| 星盘解读缓存 | `astro-interprets.json`（复数） |
| 其余 | `users / sessions / posts / notes / checkin-days / cook / lantern / notif-read / push-devices / reports / play / games / zodiac-signs / history-today` |

空数据环境里单复数写错也能“对拍一致”（两边都是空文档），所以验证必须用生产数据快照：
`devtools/parity/compare.mjs`（匿名 GET）+ 带真实 token 的读取探针（抽签/运签/星盘等）。

## 已补齐的 Node 行为

原「已知差异」里的三项已被补齐，不再是差异：
1. **CiCi 社区机器人**（`src/bot.rs`）：启动时 `ensure_cici_user`（写 `avatars/cici.jpg`、修复
   `bot`/`av` 标记），发帖后异步扫当天动态（最多 30 条候选、最多挑 4 条、全站每天 24 条上限、
   `ciciChecked` 打标、失败文案 `CiCi 刚刚走神了`），有人回复 CiCi 或 `@CiCi` 时进入串行回复队列
   （单帖最多 6 条回复）。无 `GLM_API_KEY` 时与 Node 一样整体关闭。
2. **APNs 推送投递**（`src/push_delivery.rs`）：ES256 provider token（缓存 1800 秒）、HTTP/2
   `POST /3/device/<token>`、`apns-topic`/`apns-priority` 头、5 秒超时、仅 410 时按
   `uid+environment+updated` 三重匹配删除设备；`like` / `reply` / `comment` 三类 payload 与
   `truncate` 省略号规则一致。未配置 `APNS_*` 时是静默空操作。
3. **畸形路径参数**：`/api/posts/<非 [A-Za-z0-9] 的 id>`、`/api/notes/<同上>` 现在由 CORS 中间件
   提前返回纯文本 `Not Found`，与 Node 正则不匹配时的行为一致。
4. **超限请求体**：全局 32 MB 传输保护触发时，响应改写为 `413 {"err":"内容太大了"}`（各路由仍有
   自己更严格的限额与文案）；JSON 落盘改为 `preserve_order` + 两空格缩进 + 结尾换行，
   `push-devices.json` 在 POSIX 上以 `0600` 写入 —— 均与 Node 的 `saveJson` 一致。

## 仍存在的差异（有意保留）

1. **405 → 404**：Node 没有 405，任何方法+路径不匹配都落到 `Not Found` 文本；Rust 侧在 CORS
   中间件把 axum 的 405 改写成同样的 404，因此对外仍只有 200/4xx 业务语义。
2. **静态资源 404**：Node 的 `serveImg`/`serveVoice` 未命中时是裸 `nope`（无头）；axum 会自动补
   `content-length: 4`，状态码与正文一致。
3. **`astro.py` / Python 解释器路径**：`/api/astro/*` 与 `/api/history/today` 的 503 报错文本里
   会带各自仓库根的绝对路径，属于部署环境差异，不是行为差异；`compare.mjs` 已归一化。
4. **运行时形态**：日志用 `tracing`（结构化、可 `RUST_LOG` 过滤）替代 `console.log`；tokio 多线程
   运行时替代单线程事件循环；单个静态二进制替代 `node trash.js`。HTTP 语义不变。
5. **游戏在线状态的清理时机**：Node 用 60 秒定时器 `livePrune`，Rust 改成读取时惰性清理，
   `LIVE_TTL=20s` 的判定结果一致。
6. **未实测的上游成功路径**：`/api/ai`、`/api/asr`、`/api/weather*`、`/api/zodiac/fortune` 与
   `astro.py` 引擎在无密钥/无引擎环境下只验证了错误分支；协议与超时、上限均已按 Node 实现。