# 极夜拾光 · 冬日灯火小游戏

一款独立开发的冬日治愈系动作 Roguelite 网页小游戏。玩家扮演提灯守夜人，在结了冰的湖面上借助惯性滑行、冲刺破冰收集星屑、点亮古灯塔，在三夜尽头迎战「霜冠」。

**已正式并入 Citro 游戏中心**（卡片名「极夜拾光」，身份 key `gwinter`，路由 `/gwinter`，位于游戏中心「休闲」分组）。游戏内嵌页不引用任何外部图片、字体、音频或 CDN，完全离线运行；成绩与「正在玩」通过 Citro 现有 Cloudflare Worker + D1 接口云端同步。

唯一游戏源码目录为 **`flutter/assets/gwinter/`**（随 `pubspec.yaml` 资产打包到四端，原生 WebView 内联加载、Web 端同源 iframe 加载同一份文件）。外层界面统一使用 Flutter `GameScaffold` 标准游戏壳。

## 运行方式

- **在 Citro 里玩**：从游戏中心「休闲」分组点「极夜拾光」卡片；Web 端也可直接访问带 hash 路由的地址 `/#/gwinter`。
- **独立网页调试（不加 Flutter 外壳）**：
  - 直接双击 `flutter/assets/gwinter/index.html` 离线游玩；
  - 或运行 `node devtools/serve-winter.mjs`（默认 `http://127.0.0.1:4179`，自定义端口 `$env:PORT=4180`），该目录也是游戏 iframe 同源加载的源。

## 玩法与操作

核心循环：**收集星屑 → 靠近未点亮灯塔自动献灯 → 点亮本夜全部灯塔 → 三选一火芯升级 → 下一夜**。

- **三夜旅途（故事模式）**：第一夜「初雪」→ 第二夜「白毛风」→ 第三夜「极光夜」。前两夜点齐灯塔后挑选升级；第三夜点齐五座灯塔后，Boss「霜冠 · 极夜之心」苏醒，击败它即通关。
- **无尽雪原**：灯塔数量、敌人血量与刷怪频率逐夜提升，每三夜遭遇一次强化版霜冠，冲击最高分。

| 动作 | 键盘 / 鼠标 | 触屏 |
| --- | --- | --- |
| 滑行转向 | `WASD` / 方向键，或按住鼠标左键牵引（冰面有惯性） | 左半屏按住拖动（浮动摇杆） |
| 踏雪冲刺（无敌、破冰、撞碎冰弹、攻击） | `Space` / `Shift` / 底部「踏雪冲刺」按钮 | 右下「冲」按钮 |
| 暖光摇铃（范围击退、把敌方冰弹融成星屑、采集冰晶） | `E` / 鼠标右键 / 底部「暖光摇铃」按钮 | 右下「铃」按钮 |
| 暂停 / 继续 | `Esc` / `P` | 右上暂停按钮 |
| 静音切换 | `M` / 右上喇叭按钮 | 右上喇叭按钮 |
| 火芯三选一 | 鼠标点击卡牌或数字键 `1` `2` `3` | 点选卡牌 |

机制要点：

- 冰晶簇靠近会自动采集；用**冲刺撞碎**或**摇铃震波**收获更多星屑。
- 实体碰撞与物理挤压：火塘石圈、木凳、木箱、小屋主体与木柴棚、所有岩石、五座灯塔基座、湖岸灯柱、岛内树干均有实体碰撞，贴墙滑行顺滑不卡墙；角色之间会互相挤压分离，冲刺会把未死的小怪强力推开，撞上 Boss 冰甲会被弹停回退，不出现穿模重叠。
- 出生与受击保护不再闪人物本体，改为脚下平滑淡出的双色护幕光圈。
- 拾取星屑会微量恢复体温、刷新连击倒计时；连击越高，得分倍率越高（最高 ×8）。
- 受击会掉落一部分携带星屑（可再捡回）；站在已点亮灯塔或中央火塘附近会持续回血（难度上调后回血更克制）。
- 已点亮的灯塔会用光柱协助攻击敌人与 Boss；靠近未点亮灯塔时会出现虚线献灯范围圈。
- 屏幕边缘的金色数字徽章与箭头指向视野外的未点亮灯塔；角色走到松树或小屋后方被树冠遮挡时，会出现金色定位环防止丢失角色。
- 第二夜起会出现「白毛风」阵风事件（顺风加速、逆风难行）；Boss 落击后的「霜甲松动」阶段受到 1.5 倍伤害，是冲刺输出窗口。

难度与流畅性设计：

- **难度曲线**：第一夜 1.65s 刷怪间隔、24 只上限、献灯需求 10，10 秒后寒风灵加入；第二夜 1.2s 间隔、36 只上限、15 星屑需求；第三夜 1.0s 间隔、44 只上限、18 星屑需求。小怪速度、血量成长、冰弹速度、霜甲兽冲锋速度与出招间隔、精英比例及 Boss 血量（150）/弹幕密度/落击速度/召唤数量全面上调，拾取与灯塔治疗下调。无尽模式同样按更陡曲线成长。
- **流畅性**：物理采用「精确覆盖本帧真实时长的子步长积分」替代固定累加器（避免帧耗时波动丢时间造成顿挫，120/144Hz 下更平滑），围巾 Verlet 阻尼改为帧率无关指数阻尼；碰撞检测只遍历内圈实体树与预生成静态圆（带包围盒快速排除）；小怪采用 2x 离屏预渲染精灵缓存；高分屏 DPR 自动按画布面积限幅。

## 内容与技术特性

- **纯原生技术栈**：HTML5 + CSS3 + 原生 JavaScript（经典脚本按序加载，兼容 `file://`）+ Canvas 2D，无构建步骤、零第三方依赖。
- **精细 2.5D 分层人物模型**（`js/models.js`）：角色始终以脚底为原点直立呈现（转向时不再像纸片翻转），包含护耳针织帽（绞花纹、罗纹翻边、垂辫绒球、顶绒球）、12 瓣奶油毛领兜帽、朝向视线与眨眼/冲刺笑眼/受击表情、绗缝羽绒服（暗缝+亮线、拉链拉片、下摆抽绳）、外露帆布背包（卷毯、皮带铜扣、侧袋与指南针贴布）、8 节点 Verlet 流苏围巾与颈间巾尾、可摆动的黄铜玻璃提灯（玻璃高光与内芯火苗）、羊毛翻边皮靴与钢刃冰刀。
- **精细小怪与 Boss 模型**：雪团精重做立体雪球脚、高光煤扣、煤粒微笑与腮红、针织围巾侧结与条纹流苏尾、歪戴橘红绒帽配绒球、分叉树枝雪手、带脊纹锥体胡萝卜鼻（随朝向左右翻转）与摇晃挤压跳跃，精英为金枝红宝石冠；寒风灵有幽魂雾尾、霜绒毛帽边、环绕冰晶、漂浮手套与蓄力符文环；霜甲兽有四蹄交替步态、铆钉叠层甲壳、背棘冰晶、弯月象牙獠牙、蓄力发光目与鼻息霜雾；Boss「霜冠」为关节可动巨拳（施法/举锤落击/硬直下垂随状态变化）、雪绒披肩、冰凌胡、镶琥珀金箍七尖冰冠、四爪环抱的心核裂纹。
- **小怪预渲染精灵缓存**（`js/enemy-models.js`）：小怪材质与渐变在启动时 2x 离屏烘焙成精灵，每帧仅 `drawImage` 加轻量动态眼睛/表情/蓄力光晕。40 怪 + Boss 同屏在测试浏览器内从约 21 FPS 提升至约 44 FPS（接近该软件渲染环境约 53 FPS 的自身上限），画质无损。
- **精细场景模型与地貌**：5 种圆枝云雪松树（针叶细丝、不对称雪团、冰凌、树皮纹）与 4 种多切面雪岩精灵；不规则湖岸雪堤、近岸霜花蕨纹、月光冰面反光带与湖岸 28 盏引路铜灯（带冰面倒影）；三阶石座 + 铜绿攒尖顶 + 六角玻璃灯室的古代灯塔（铜铃、玻璃斜光与上升火星光柱）；3/4 立体原木小屋（年轮木端、姜饼雪檐、冰凌、四格窗帘暖窗与花箱、阁楼圆窗、圣诞花环、砖砌烟囱、柴堆木栅栏、门灯与雪地光晕）；带铁三脚架吊铜壶、雪顶圆石墙、木凳与搪瓷杯木箱的中央营地；灯串毛毡彩旗与半透明三面折光冰晶。
- **灯光与天气**：预烘焙辉光精灵 + 单次 `lighter` 合成批次、灯塔通天光柱、随点灯数增强的极光帘幕、三层视差飘雪、阵风与暴雪表现、受击暗角与暖光爆闪。
- **程序化音频（Web Audio API）**：FM 铜铃、五声音阶星屑音（随连击升调）、破风冲刺、冰晶碎裂、Boss 低吼、风声环境音（随天气调制）、篝火噼啪声，以及随点亮灯塔数量逐渐丰富的八音盒背景旋律。声音开关持久化在 `localStorage`。
- **12 种火芯升级**：冲刺充能、余波回响、拾取引力、体温上限、冲刺伤害、滑行极速、击杀星火追击、周期极光护盾、灯塔光柱强化、摇铃冷却、拾取回血与得分加成。
- **无障碍与体验细节**：完整键盘操作与焦点环、`aria-live` 事件播报、`prefers-reduced-motion` 自动识别及游戏内「标准/舒缓」动态切换、页面切后台自动暂停、键鼠与触屏自适应 HUD。
- **本地记录**：按模式分别保存最高分、最远抵达夜次与通关次数（`localStorage`，不可写时自动降级为当次运行内存态）。

## 目录结构

```
flutter/assets/gwinter/
├── index.html      页面结构、标准壳标识与内联脚本入口
├── styles.css      纸张搪瓷牌视觉、响应式布局、citro-standard 外壳模式与减少动态
├── favicon.svg     星芒图标
└── js/
    ├── config.js   调色板、关卡参数、12 个升级定义与 SVG 图标、工具函数
    ├── bridge.js   localStorage 封装、Citro 成绩/实时状态上报与宿主指令通道
    ├── audio.js    Web Audio 程序化音效与自适应配乐
    ├── world.js    冰湖地图、装饰、冰晶、灯塔、刻痕层、实体碰撞列表与预渲染精灵
    ├── entities.js 玩家（围巾/提灯物理）、敌人、Boss、星屑、投射物
    ├── renderer.js 相机、2.5D 排序渲染、光柱、辉光、极光、飘雪与边缘指引
    ├── models.js   精细人物/场景/Boss 分层模型、受光池、营地与升级模型绘制
    ├── enemy-models.js 小怪 2x 离屏预渲染精灵缓存与动态眼睛/胡萝卜鼻覆盖
    └── game.js     游戏状态机、标准壳自启动、导演刷怪、物理分离、战斗结算与主循环
```

```
flutter/lib/games/
├── winter_web.dart          条件导出（dart.library.html 选 Web iframe 版）
├── winter_web_shell.dart    两端共用 GameScaffold 壳、尺寸折算、内联 HTML 组装、成绩提交去重
├── winter_web_native.dart   原生 WebView 内联包装（loadData + winter.local baseUrl）
└── winter_web_web.dart      Flutter Web 同源 iframe 包装（postMessage 成绩桥 + 实时 HUD）
```

## Citro 界面规范与云端同步架构

### 界面规范

- 页面外层统一由 Flutter `GameScaffold` 提供（与数独、贪吃蛇、果冻铺一致）：顶栏返回与标题、排行榜圆形入口、HUD `GameScorePill`（分数 / 最高分 / 夜次，手机竖屏自动收进顶栏读数）、`GameSegTabs` 模式切换（三夜旅途 / 无尽雪原）、操作行（重开 / 排行榜）、「正在玩」条，以及横屏 iPad / 桌面侧栏分榜。
- 内嵌网页带 `?shell=standard&mode=...` 进入标准壳模式：自动开局进入对局，隐藏网页自带的封面、顶部 HUD、底部能力条和「回到封面」按钮，只保留画布内的核心玩法反馈（灯塔标记、过场标题、摇铃提示、火芯三选一与结算卡片）。
- 切换模式或点「重开」时两端都重新加载本地内联页 / 同源 iframe 并把 `mode` 放进 URL，毫秒级重置整局，无残留状态。

### 云端同步与排行榜

- **成绩上报**：网页结算时通过 `W.Bridge.submitScore` 上报（原生 `callHandler('citroScore', body)`；Web iframe 发 `{ __citro: 1, name: 'citroScore', args: [body] }` 并收 `__citroReply`）。Flutter `WinterWebShellState.submitWinterScore` 按 `mode` 映射到榜单 key `winter:story`（三夜旅途）或 `winter:endless`（无尽雪原），调用 `AppState.submitScore`：
  - 本地立即通过 `Prefs` 保存该榜最高分（离线也不丢），累计游戏局数；
  - 调用生产 `/api/games/score`（Cloudflare `citro-api` Worker + D1 `games` 文档）同步到云端——登录用户按账号昵称、游客按昵称 + `gid` 去重保存个人最高分和名次；
  - 回执返回网页结算卡展示「已同步云端排行榜 · 当前第 X 名」，同时在 Flutter 侧弹出 `AppToast`；0 分局只计局数不计分，提交期间去重。
- **排行榜展示**：复用 `showGameLeaderboard(game: 'winter', difficulties: modeItems)` 和 `GameScaffold` 横屏侧栏（`rankGame: 'winter'`，`rankDifficulties` 对应 `winter:story` / `winter:endless`），数据从 `/api/games/board?game=...` 实时拉取。
- **正在玩**：`GameScaffold` 每 4 秒调用 `/api/games/live`，携带 `gameKey: 'gwinter'` 和网页实时上报的进度（如「第一夜 · 灯 1/3」「第三夜 · 霜冠 Boss」），退出页面自动上报 `leave: true`。
- **后端白名单**：`cloudflare/api/src/api/games.js` 的 `GAME_IDS` 新增 `winter:story`、`winter:endless`，`LIVE_GAMES` 新增 `gwinter`。

### App 冬日氛围与摇晃抖雪

- **全局飘雪**：`main.dart` 根 `Stack` 挂载 `WinterSnowfallOverlay`（`flutter/lib/widgets/winter_atmosphere.dart`），全程 `IgnorePointer` + `ExcludeSemantics` 不挡手势与语义；开启「减少动态」时静止。
- **卡片雪冠（贴合圆角、逐渐累积）**：`CitroCard` / `CitroSolidCard` 默认 `snowCap: true`，游戏中心 `_GameCard` 也挂载 `withWinterSnowCap`。内外曲线沿圆角圆弧与顶边包络收薄，Stack `Clip.none` 不占布局高度；正常环境从 12% 厚度用 22 秒线性累积到满雪后停住；满雪厚度保持薄雪观感：普通卡片 6px（`kWinterSnowCapThickness`，`withWinterSnowCap` 默认值）、游戏卡 5.5px，冷蓝底影随厚度等比缩放。雪冠为确定性几何与固定 seed（不依赖进程随机 `hashCode`）。
- **底部 Tab 栏不积雪**：`CitroLiftedNav` 胶囊与 CICI 圆钮不挂雪冠（按需求移除）。
- **摇晃抖落与重积**：基于加速度计线性加速度识别摇晃（比陀螺仪角速度更直接），相邻向量差 ≥ 8.5 m/s²、460ms 窗口内 ≥ 2 个有效峰触发，1.4s 冷却防连发，前后台自动注销/恢复传感器并清理断流窗口（引用计数 `retain/release`）。触发后所有雪冠在 880ms 内抖动掉落小雪块并掉到残雪，同时全屏播放一阵飞雪团并震动反馈，随后自动重新花 22 秒慢慢积满。
- **各端传感器桥接（无新增第三方依赖）**：
  - Android：`WinterShakeSensor.kt`（`Sensor.TYPE_ACCELEROMETER` + `SENSOR_DELAY_GAME`，`EventChannel('com.chimu.crew/winter_shake')` 按需注册，无需权限），在 `MainActivity` 注册与销毁。
  - iOS：`AppDelegate.swift` 内 `WinterShakeBridge`（`CoreMotion` 的 `CMMotionManager` 加速度计，G 值换算 m/s²，纯加速度无需 `NSMotionUsageDescription`）。
  - Web：`devicemotion` 事件（优先 `event.acceleration`，回退 `accelerationIncludingGravity`），iOS Safari 首次 `pointerup` 手势里调 `DeviceMotionEvent.requestPermission()`；桌面端可用 `Ctrl+Shift+S`（或 `Cmd+Shift+S`）模拟抖雪。

### 部署状态说明

- 后端白名单改动已通过本地真实 `wrangler dev --local` + D1 迁移验证（两个分榜各自上报/取榜/刷新纪录、非法 key 400 拒绝、正在玩进退场）。
- **生产 `citro-api` Worker 部署前置条件**：执行本机 `wrangler login` 刷新 OAuth 登录（2026-12-24 检查本机 token 已过期且非交互刷新失败）。部署命令：

  ```powershell
  cd cloudflare
  $wr = "C:\webflu\Lume\server\node_modules\wrangler\bin\wrangler.js"
  node $wr login
  node $wr deploy --config api/wrangler.toml
  ```

- **客户端发版**：网页内嵌包随下次 `flutter build web` / 各端打包自动进入产物；生产 `citro-web` 当前仍由 `citro-closed` 接管根域静态页，是否恢复/发布生产网页由项目发版流程决定。

## 自动化验证钩子

浏览器控制台可通过 `window.__winterGame` 访问实例与测试辅助方法（不影响正常游玩）：

- `debugState()`：返回当前状态、夜数、得分、体温、灯塔点亮数、Boss 血量等快照。
- `debugGrantEmbers(n)`、`debugTeleportToBeacon(i)`、`debugLightAllActive()`、`debugSkipDelay()`、`debugDefeatBoss()`：用于快速跳转与验证流程。

## 已验证项目（Chromium 实测）

- 9 个 JS 文件全部通过 `node --check`；HTTP 加载与 `file://` 直开均正常进入游戏，控制台 0 error / 0 warning。
- Flutter 集成测试 `flutter/test/winter_game_test.dart`（8 项，与 `routes_test.dart` 合计 12 项）、布局矩阵回归 39 项（iPad / Duo / iPhone 遍历全部游戏卡片）、桌面布局与交互测试、受影响游戏中心 golden 全部通过；新增代码 `flutter analyze` 0 error / 0 warning。
- **真实 Flutter Web + 本地 Cloudflare Worker/D1 端到端联调通过**：使用 `--dart-define=API_BASE=http://127.0.0.1:8791` 构建 `flutter build web`，本地注册测试账号登录进入 `/#/gwinter`，内嵌 iframe 结算分数经 Flutter `postMessage` → `/api/games/score` 写入 D1，Flutter 弹出「已计入云端排行榜 · 第 1 名」，左栏榜单显示「冬夜旅人 6666 · 我的排名：第 1 名」，「正在玩」实时显示对局进度。
- **舞台尺寸放大实测**：桌面大横屏（视口 1600×949）内嵌画布达 **980×777**（原 920×571，面积增大约 43%），下方「重开」与左右侧栏完整一屏显示；手机 390×844 触屏模拟下画布达 **358×508**（原高约 422），内嵌「铃/冲」触控按钮与 Flutter 底部按钮/正在玩条互不遮挡。
- 滑行惯性、冲刺位移与充能消耗、摇铃冷却与范围效果、冰晶撞碎、星屑磁吸拾取、灯塔自动献灯点亮均实测通过。
- 故事模式完整链路：第一夜 → 升级三选一（数字键与点击）→ 第二夜（Esc 暂停/恢复）→ 第三夜 → 霜冠战（冲刺/摇铃扣血）→ 胜利结算、新纪录、存档与桥接写入。
- 失败结算、重开保留最高分、护盾抵挡、回封面纪录回显、「最远抵达」不被低夜重玩覆盖均通过。
- 无尽模式第 3 夜 Boss 击败后正确进入升级并推进到第 4 夜。
- 移动端 390×844（触控模拟）与窄面板 420×780：票券式开局卡路线文字高对比清晰、双次按钮同行等宽不折行、主按钮整条满宽；HUD 卡片无重叠、键盘提示隐藏、浮动摇杆与触控技能键可用；升级弹窗在窄屏改为单列。
- 实体碰撞断言：灯塔、火塘、岩石、树干的最小间距精确等于碰撞半径之和，42 个单位持续穿场滑行 2.2s 的物件穿模违规数为 0；玩家/小怪挤压分离与冲刺撞 Boss 回弹不进入 Boss 碰撞圈；无敌期内 `drawPlayer` 对 `globalAlpha` 写入次数为 0（不再闪烁）。
- 流畅性实测：高压混战下平均物理耗时约 0.48ms/步、平均绘制耗时约 4.47ms/帧（无头测试环境 rAF 上限本身约 46–55 FPS）。
