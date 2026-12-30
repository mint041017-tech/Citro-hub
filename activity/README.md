# Citro 活动卡片与全屏活动页热更新

首页**只保留一张「活动卡片」**（`HomeCardId.activity`，在「测试」卡片右侧），点击打开 `/activity` **活动大厅**；活动大厅展示多张独立的活动卡片（当前主推 **2027 许愿空间**，另有 **圣诞手札**、**共享圣诞树**），点击各自进入对应的全屏 H5 活动页。活动页内**没有 tab 切换胶囊栏**：

- 大厅列表来自 `[manifest, ...manifest.otherActivities]`（顶层是主推活动 2027 许愿空间 `key: "newyear"`，`activities` 数组放圣诞手札 `key: "card"` 与共享圣诞树 `key: "tree"`）。只有一项活动时跳过直接展示该项。
- 大厅顶栏与引导文案已去掉季节写死文案（`活动大厅` / `云端实时更新` / `共 N 个活动…`），子活动副标题、加载文案同理（源码在 `flutter/lib/activity/activity_page.dart`）。
- **大厅卡片深色模式**：`_HubActivityCard` 在浅色模式沿用 `softHex` 浅底渐变；深色模式改用主题 `c.sheet` 混入少量 `accent` 的深色渐变底，标签 `accent` 提亮 40% 白，标题/副标题/倒计时用 `c.ink` / `c.inkSoft`（白字配浅底问题已修）。**注意：大厅是原生 Flutter 组件，`current.json` 的 `softHex` 改不了文字颜色逻辑，深色模式适配需随下次 App 发版生效（项目未接 Shorebird 等 Dart 热更）。**
- 从大厅点进某活动后：页面返回键（及系统返回手势）先退回大厅；再点返回才回首页。带 `?initialKey` / 路由参数 `{'key': 'card'}` 直达的活动页（如指引弹窗主按钮直达「圣诞手札」）返回时直接退出活动页。
- **加载过渡动画**：内嵌 H5（`ActivityWebEmbed`）在 iframe `load`（原生为 `onLoadStop`）回调前先展示全屏冬日加载动画（呼吸图标 + 环绕雪点，至少展示 380ms 后 360ms 渐隐，15s 兜底），加载完成后淡出消失，避免打开活动先白屏。
- **跨年「起飞」视频导出**：`flight-to-2027` 控制栏「导出」录制完整 32s 配乐循环（含本人 12 张照片卡点与字幕），H5 侧完成合成与预览（MP4 编码异常自动重试并回退 WebM，文件后缀与真实容器一致）；原生端 `ActivityWebEmbed` 提供 `citroSaveVideo` JS handler（分块接收 base64，桌面端 `FilePicker.saveFile` 另存，Android/iOS 走 `SharePlus` 系统分享保存相册），支持 iframe 经父页面 `flight:save-video` 中转调用；该原生 handler 需 App 下次打包后生效，纯 H5 的浏览器录制与下载热更即时可用；旧版 App 未注册原生 handler 时有 3.5 秒握手超时与中转超时保护，自动降级系统分享/下载。

`ActivityCard` 点击时 `pushNamed('/activity')` 并异步强刷清单。活动展示名统一为**圣诞手札**（`key` 仍为 `card`，H5 地址不变）。

活动配置与 H5 内容都在云端静态托管，**改文件上传即上线，不需要重新发版 App**。活动页内嵌 H5 会自动同步 Citro 登录态：原生端通过 `initialUserScripts`（AT_DOCUMENT_START）+ `onLoadStart`/`onLoadStop` 注入脚本，Web 端通过 iframe `load` 事件与延迟重试 `postMessage({__citroAuth: 1, token, userName})` 投递；贺卡 H5（`citro-card.js`）接收后写入 `window.__CITRO_TOKEN__` 与 `localStorage.citro_card_token` 并预填落款昵称。

## 冬日氛围展示范围与热更新指引弹窗

- **飘雪与积雪范围**：只在四个 Tab 主页面（`RootShell` 挂载且路由为 `/home`、`/plan`、`/games`、`/trash`）展示；进入任何二级页面、登录页、启动页即隐藏并暂停动画与传感器订阅。雪点只画纯圆点，无拖尾线。底部 Tab 栏不积雪。
- **启动活动指引弹窗（热更新）**：首次进入新版 App 时，若 `notice.json` 的 `version` 与本机已读版本不同且 `enabled: true`，会在启动约 1.6s 后（确认当前在主 Tab 且无其它弹窗压着）自动弹出；点关闭/次按钮/主按钮即记录该 `version` 为已读。
  - 默认地址：`https://obs.citro.cn/activity/notice.json`（构建时可用 `--dart-define=NOTICE_MANIFEST_URL=<url>` 覆盖）。
  - 服务端文件：`/www/wwwroot/obs.citro.cn/activity/notice.json`（仓库源文件 `activity/notice.json`）。
  - **推送新指引**：改 `notice.json` 的 `version`（如 `2026.12-winter-guide-2`）并上传即会对所有用户再次弹窗；`enabled: false` 立即停止推送。60s 拉取节流 + 本机缓存兜底，不阻塞首帧。

### `notice.json` 字段说明

| 字段 | 说明 |
| --- | --- |
| `version` | 必填，指引版本号；每次想重新推送就改它 |
| `enabled` | 默认 `true`；`false` 立即关闭自动弹窗 |
| `emoji` / `title` / `subtitle` | 顶部主题卡文案（`title` 必填，`emoji` 默认 ❄️） |
| `accentHex` / `softHex` | 主题强调色 / 浅底色（默认 `#B8432A` / `#FCEBE6`） |
| `imageUrl` | 可选横幅图（http/https），加载失败自动隐藏 |
| `points` | 要点数组（最多 6 条，`{title, desc}`，也可直接写字符串） |
| `primaryText` | 主按钮文案（默认「去看看」，无跳转目标时默认「知道啦」） |
| `primaryRoute` / `primaryActivityKey` | 主按钮内部跳转路由（如 `/activity`）与目标活动 key（如 `card`/`tree`） |
| `primaryUrl` | 主按钮外链（http/https 时优先于内部路由，用内置网页容器打开） |
| `secondaryText` | 次按钮文案（默认「稍后再看」，设为空字符串可隐藏次按钮让主按钮独占一行） |
| `footer` | 底部说明小字 |

## 托管位置与拉取时机

- 默认清单地址：`https://obs.citro.cn/activity/current.json`
  - 可用 `--dart-define=ACTIVITY_MANIFEST_URL=<自定义JSON地址>` 在构建时覆盖（测试 / 灰度很方便）。
  - `obs.citro.cn` 已带 CORS 跨域头，Android / iOS / Windows / Flutter Web 均可直接跨域读取。
- 拉取时机与防缓存：
  - 客户端每次拉取都会自动追加微秒级 `_cb` 查询参数防 CDN / 浏览器旧缓存；**刻意不带自定义请求头**，保持「跨域简单 GET」不触发 OPTIONS 预检（OBS / 静态 Nginx 对预检通常不返回 CORS 头）。
  - 首页卡片挂载时静默拉一次（60 秒内节流）；点击卡片会立即强刷；全屏活动页支持下拉刷新和顶栏刷新按钮（按钮也会重载 H5）。
  - 拉取成功会把原始 JSON 缓存在本机 `Prefs`（`citro_activity_manifest_cache`），下次离线或冷启动先用最近一次成功的云端活动；若远程返回非 200、非 JSON 或缺少 `title`，客户端拒绝覆盖当前清单。

## 发布到 OBS（当前生产香港服务器）

`obs.citro.cn` 由香港服务器 Nginx 直出 `/www/wwwroot/obs.citro.cn`：

```bash
# 在本机把清单和 H5 静态目录传到服务器（保留目录结构）
ssh root@191.40.41.126 'mkdir -p /www/wwwroot/obs.citro.cn/activity/winter-h5'
scp activity/current.json root@191.40.41.126:/www/wwwroot/obs.citro.cn/activity/current.json
scp activity/winter-h5/index.html root@191.40.41.126:/www/wwwroot/obs.citro.cn/activity/winter-h5/index.html
```

确保 Nginx 对 `obs.citro.cn` 的 `.json` 返回 `application/json; charset=utf-8`，并保留 `Access-Control-Allow-Origin *`。之后只要覆盖 `current.json`（或替换 H5 文件），用户下一次进首页/点活动卡片或下拉刷新就能看到新活动。

## `current.json` 字段说明

| 字段 | 说明 |
| --- | --- |
| `version` | 配置版本号（展示在活动页顶栏副标题与底部，方便确认热更已生效） |
| `key` | 活动唯一标识（如 `card` / `tree`）；供大厅跳转、路由 `arguments: {'key': ...}` 或指引弹窗 `primaryActivityKey` 指定直达活动 |
| `enabled` | `false` 时卡片倒计时显示「敬请期待」，页面状态显示「暂未开放」 |
| `tag` | 卡片左上角胶囊文案（如「冬日限定」） |
| `title` / `subtitle` | 活动主标题（必填，缺了整份配置会被拒收）/ 副标题 |
| `startAt` / `endAt` | ISO 时间字符串（建议带时区，如 `2026-12-20T00:00:00+08:00`），用于自动计算「即将开始 / 进行中 / 已结束」与剩余天数；可留 `null` |
| `accentHex` / `softHex` | 主题强调色 / 浅底色（`#RRGGBB`） |
| `emoji` | 活动页大卡片右上角点缀图标字符 |
| `mode` | `native`：原生模板活动页（配下面亮点/规则/CTA 字段即可）；`web`：全屏活动页直接内嵌 H5 |
| `route` | `native` 模式下主按钮跳转的 App 内部路由，如 `/gwinter`、`/games`、`/cook`（优先于 `url`） |
| `url` | H5 地址：`mode: "web"` 时整页内嵌它；`native` 且 `route` 为空时主按钮打开它 |
| `ctaText` | 主按钮文案 |
| `secondaryText` / `secondaryRoute` / `secondaryUrl` | 可选第二按钮文案与跳转目标 |
| `highlights` | 亮点列表（最多 6 条，`{title, desc, badge}`） |
| `rules` | 活动规则文字数组（最多 10 条，自动编号） |
| `notice` | 底部说明小字 |
| `activities` | 可选：其他并行活动的配置对象数组（每项同上述卡片字段，**务必写 `key`**，只需填 `title`/`mode`/`url` 或 `route`/`accentHex`/`emoji` 等）。会作为第二张活动卡片出现在活动大厅里，与顶层主推活动并列展示 |

## 两种快速上新姿势

1. **五分钟文案/跳转上新（纯 JSON）**：直接编辑 `activity/current.json`（原生模板），改完标题、配色、`route` 或 `url` 上传即生效。
2. **复杂互动活动（H5）**：在 `activity/winter-h5/` 里开发自包含网页（不依赖外部 CDN 更稳），把整个文件夹传到 OBS，再把 `current.json` 换成 `activity/examples/web-mode.json` 的写法（`mode: "web"` + `url` 指向新 H5 地址）。需要「一键换肤」时也可先准备多个 JSON 文件（如 `newyear.json`），切换时把对应文件内容复制为线上的 `current.json` 即可。

## 第一个正式活动：共享圣诞树（activity/xmas）

基于 MIT 开源项目 [Octy-10/xmas](https://github.com/Octy-10/xmas)（上游说明见 `activity/xmas/README.upstream.md`，许可 `activity/xmas/LICENSE`）。上游原版照片存在各自浏览器 IndexedDB，本仓库把它改成了**全站共享、云端同步的同一棵圣诞树**，作为活动卡片的首个活动。

- **线上 H5 地址**：`https://citro.cn/activity/xmas/`（与 `/trashapi` 同源，调接口零跨域；`index.html` 仅约 0.3MB，字体与手势 wasm 按需加载，`./assets/` 相对路径已适配子目录部署）。
- **热更清单**：`activity/current.json` 当前就是圣诞树配置（`mode: "web"`, `url: "https://citro.cn/activity/xmas/"`），上传到 `obs.citro.cn/activity/current.json` 即可把首页活动卡指向它。
- **构建 H5**（源码在 `activity/xmas/src`）：

  ```bash
  cd activity/xmas
  npm install --no-save --no-package-lock esbuild@0.28.2
  node scripts/build.mjs        # 输出 public/index.html、public/assets/、public/offline.html
  # 部署到服务器 Nginx 静态根目录子路径：
  # /www/wwwroot/citro.cn/activity/xmas/（scp 后 chown -R www:www）
  ```

- **共享云同步接口**（Rust 与 Cloudflare Worker 双实现，契约一致）：
  - `GET /api/activity/xmas`（公开无需登录）→ `{ ok, items: [{ id, url, caption, author, ts }], total, onTree, maxOnTree: 30, serverTime }`；`items` 按时间倒序给最近 30 张，`total` 为累计上传数；公开返回不含 `editHash` / `ownerName`。
  - `POST /api/activity/xmas` → `{ img: dataURL, caption? (≤20字), author? (≤12字) }`。登录用户强制使用账号昵称；未登录游客用自填昵称或默认「热心树友」。解码图片 ≤ 2MB，按 IP 限流 20 次 / 10 分钟。返回 `{ ok, item, editKey, total }`，`editKey` 仅回给上传者一次。
  - `POST /api/activity/xmas/delete` → `{ id, editKey }`。持有对应 `editKey` 或登录账号匹配上传者本人才能删（否则 403 `只能取下你自己挂的照片哦`）；删文档记录并删除图片文件。
  - `GET /api/activity/xmas/img/{file}` → 永久 immutable 缓存的图片字节（支持 `ETag`/304）。
  - 存储：文档 `activity-xmas` 存 `DataStore`（MySQL `docs` / D1）+ 图片目录 `data/xmasimgs`（Rust 本地磁盘）或 R2 `uploads/xmasimgs/`（Worker）；最多滚动保留 200 条元数据，最老的淘汰时同步清理图片文件。
- **前端交互细节**：上传前客户端压缩到长边 1080 JPEG；每 15 秒静默轮询（只增量下载未缓存的新照片 Blob，不重复拉整树）；每页 `?local=1` 可打开原版纯本机私有树用于对比调试；「取下」对自己的照片走云端删除、对别人的照片只在本机隐藏（`#hiddenCloud` 防止轮询加回）；「分享链接」复制公共树地址（不再调上游 `/api/share`）。
- **后端上线**：当前线上生产是香港服务器 Rust 二进制（`citro-api.service`）。Rust 源码在 `server-rust/src/api/activity.rs`（`mod.rs` 注册，`games.rs` 同时补了 `winter:story`/`winter:endless`/`gwinter` 白名单）；Worker 版在 `cloudflare/api/src/api/activity.js`（`routes.js` 注册）。

## 第二个正式活动：3D 圣诞贺卡（activity/xmas-card）

来自 [dongliang1993/3d-card-master](https://github.com/dongliang1993/3d-card-master)，**许可证是 PolyForm Noncommercial 1.0.0（仅限非商业 / 个人爱好用途，非 MIT）**。

- **署名与许可证约定**：页面上与贺卡上的「Made with」署名已通过作者官方开关 `card.credit = false` 并在 `app.js` 中强制移除（界面零署名展示）；按 PolyForm 条款，纯文本 `LICENSE`（含 `Required Notice: christmas-cards © 2026 dongliang`）保留在源码目录 `activity/xmas-card/LICENSE` 与线上静态目录 `https://citro.cn/activity/xmas-card/LICENSE` 随分发提供，不在 UI 显示。若 Citro 未来接入广告或收费商业化，需先取得原作者商业授权。
- **与原版区别**：原版只是 Python 脚本 + 离线静态贺卡模板，**没有登录系统也没有后端**。这里直接以 `site/` 静态目录部署到 **`https://citro.cn/activity/xmas-card/`**（香港服务器 `/www/wwwroot/citro.cn/activity/xmas-card/`），在 `site/citro-card.js` + `site/citro-card.css` 加上在线制作与云端能力（纯 ES Module 无打包步骤，改完文件原子覆盖对应静态文件即热更生效）。
- **功能**：
  - 制作面板可改封面标题（≤24 字）、称呼（≤24 字）、正文（≤120 字、≤10 行，超出服务端 400 拒收防止内页溢出）、落款（≤20 字），3 种字体（手写中文 `hand-zh` / 手写英文 `hand-en` / 典雅衬线 `serif`）与 3 种墨色（黑 / 红 / 金）。
  - 「预览 3D 效果」通过 `sessionStorage` 草稿刷新页面并自动翻开内页；「保存并生成链接」把卡片 JSON 存到云端并生成 `https://citro.cn/activity/xmas-card/?id=<16hex>` 分享链接；任何人打开该链接即可看到同一张 3D 贺卡（无需登录）。
  - 「我的贺卡」展示云端列表（`GET /api/activity/card/mine`），支持打开、复制链接、编辑（`POST /api/activity/card/edit` 原地更新链接内容）、两步确认收回（`POST /api/activity/card/delete`，收回后公开链接立即 404）。访客用 localStorage 的 `creatorKey` + 每卡一次性 `editKey` 识别本人；未授权修改/收回一律 403。
  - **接入 Citro 登录**：直接复用 Citro 账号体系（原仓库本身无登录）。`Auth` 提取器已认 `trash_token` Cookie 与 `X-Trash-Token` 头；同源 `citro.cn` 下若已登录会自动带上会话或读取 `flutter.chimu_auth_token`。在「我的贺卡」里也提供内嵌 Citro 登录表单（调 `POST /api/auth/login` `{ account, password }`，token 存本 `localStorage.citro_card_token`）。登录后卡片的 `ownerName` 记为 Citro 账号昵称、归属键为 `u:<name>` 的 SHA256，跨设备可同步管理与删除（无需 editKey）；游客归属键为 `g:<creatorKey>` 的哈希。
  - 本地背景音乐：`site/music/bgm.wav` 是用 Python 现场合成的公有领域《Silent Night》八音盒旋律（无第三方音频版权），首次翻开播放、可点喇叭静音。
- **后端接口（仅 Rust 线上实现，未再复制 Worker 版）**：都在 `server-rust/src/api/activity.rs` 的 `activity::routes()` 里注册：`GET/POST /api/activity/card`、`POST /api/activity/card/edit`、`POST /api/activity/card/delete`、`GET /api/activity/card/mine`。存储：每张卡一个独立小文档 `xmas-card-<id>`（`DataStore` / MySQL `docs`），每个作者一个索引文档 `xmas-card-list-<ownerHash前16位>`（最多 50 个 id，存 ID 列表所以编辑自动反映）；删除用 `{deleted: true}` 墓碑标记（`DataStore` 无物理删除方法）。单卡限流：建卡 30 次 / 10 分钟 / IP，编辑与收回各 30 次 / 分钟 / IP。公开返回不含 `editHash` / `ownerName` / `ownerKeyHash`。

## 五款冬日封面主题（`theme` 字段）

全部 5 款都是冬日 / 圣诞插画主题，内页统一奶油棉纸（深卡纸也不影响黑字可读），`card.theme` 存进云端卡片 JSON，分享链接打开后按同款封面渲染；老卡片无 `theme` 字段默认 `winter`。制作面板「贺卡样式（5 选 1）」展示五张封面缩略图，切换未手改过的默认标题时会自动换为该款默认标题；也可直接用 `https://citro.cn/activity/xmas-card/?theme=<key>` 直达预览某款封面：

| key | 名称 | 封面内容 / 色调 |
| --- | --- | --- |
| `winter` | 冬夜月光 | 奶白棉纸拱窗雪夜小屋 + 金月蝴蝶结（即上游模板原卡，位于 `site/art/`，兼容旧链接） |
| `forest-letter` | 森林来信 | 薄荷绿棉纸、提灯蝴蝶结与小鸟、拱窗暖灯小屋、红蜡封信封、松果花环（官方 `forest-letter`） |
| `gift-atelier` | 圣诞橱窗 | 深红棉纸金线框、红白条纹遮阳篷、橱窗雪景圣诞树、泰迪熊、姜饼人、礼物盒与拐杖糖、圣诞袜（官方 `gift-atelier`） |
| `snow-town` | 雪镇桥景 | 冰蓝棉纸金线框、顶部白蝴蝶结、花环圆窗雪镇石桥、红围巾雪人、暖路灯（官方 `snow-town`） |
| `pine-noel` | 松绿金夜 | 深圣诞松绿棉纸金线框配四角金芒 + 官方手绘雪月金饰重新排版（用官方底图与元素做的卡纸色变体） |

- **第 2～5 款资源位置**：`site/art/themes/<key>/`（各自独立 `layout.json`、`cover-base.webp`、`cover.webp`、`elements/`、`baked/` 浮雕与烫金贴图），`scene.js` 按白名单 `EXTRA_CARD_THEMES` 选择目录加载，`winter` 保持 `./art/` 不变。每套元素图与其官方 `box` 尺寸直接对应（不走重新裁切的 `assemble_theme.py`），浮雕贴图由上游 `bake_card.py --tooth 2.2 --relief 3.0` 烘焙。
- **重建工具**：`python activity/xmas-card/tools/fetch_official_themes.py` 从主站拉取官方 WebP 原图（用 Node fetch 绕过站点边缘对 Python urllib 默认指纹的 403）+ 提取 `track` 包里的官方 `box`/`lift` 参数 + 合成第 5 套松绿底纸 + 本地烘焙生成；单套重建可执行 `python .../fetch_official_themes.py pine-noel`。PolyForm 非商业条款同上：`LICENSE` 纯文本随目录保留不在 UI 显示。
- **加载稳定性修复**：原模板 `scene.js` 末尾 `await renderer.compileAsync(scene, camera)` 在部分 WebGL2 驱动上 Promise 一直不 resolve（场景卡在 `loading`），已改为同步 `renderer.compile(scene, camera)` 加 `try/catch`，实测 1–4 秒稳定进入 `webgl` 渲染，对 App 内手机 WebView 首次打开也更稳。

## 第三个正式活动：2027 许愿空间（`2027/newyear-site/`）

源码在项目根目录 `2027/newyear-site/`，线上 H5 地址 **`https://citro.cn/activity/newyear/`**（香港服务器 `/www/wwwroot/citro.cn/activity/newyear/`，与 `/trashapi` 同源）。部署时排除 `server.py`、`data/`、`__pycache__/`（`server.py` 仅供本地离线预览参考，线上数据与登录全部由 Rust 后端承载）。

- **活动时间**：2026-12-28 起至元宵节（2027-02-20）后一天，即 `endAt: 2027-02-21T23:59:59+08:00`。
- **热更清单**：`activity/current.json` 顶层主推 `key: "newyear"`（`mode: "web"`, `url: "https://citro.cn/activity/newyear/?v=..."`），`activities` 保留 `card`（圣诞手札）和 `tree`（共享圣诞树）。上传到 `/www/wwwroot/obs.citro.cn/activity/current.json` 即生效，无需重发 App。`notice.json` 的 `primaryActivityKey: "card"` 仍可通过 `forKey('card')` 命中大厅子项直达圣诞手札。
- **Citro 登录同步**（`2027/newyear-site/citro-api.js` + `auth-client.js`）：
  - API 基址：Citro 域名下 `location.origin + '/trashapi'`，其他域名默认 `https://citro.cn/trashapi`（支持 `?apiBase=` 覆盖）。
  - Token 读取顺序：`window.__CITRO_TOKEN__` → `localStorage.citro_card_token` → `localStorage['flutter.chimu_auth_token']`；同时监听 `postMessage({__citroAuth: 1, token, userName})`（仅接受 `window` / `window.parent` 来源），兼容 App 原生 WebView 注入脚本与 Web iframe `postMessage`。
  - 携带 `x-trash-token` 请求时统一用 `credentials: 'omit'` 不发送 Cookie：后端 `bearer_token` 按历史契约 **Cookie 优先于 header**，若浏览器残留失效 `trash_token` Cookie 会把有效 token 顶掉；无 token 时才用 `credentials: 'include'` 走 Cookie 会话。
  - 打开页面即带 token 请求 `GET /trashapi/api/auth/me` 校验并取账号昵称（无 token 时也尝试 `trash_token` Cookie）；自动同步成功顶部胶囊显示昵称并轻提示一次，照片署名输入框自动锁定为账号昵称。
  - 未自动同步时可在登录弹窗用 Citro 账号（手机号/邮箱）+ 密码调 `POST /trashapi/api/auth/login` 登录，也可选「以访客身份继续」。
  - **退出登录只清本页 H5 本地 token，绝不调用 `/api/auth/logout`**（服务端 logout 会撤销 token 本身，误调会把 Citro App 一起登出）。
- **后端接口（仅 Rust 线上实现，见 `server-rust/src/api/newyear.rs`）**：
  - `GET/POST /api/activity/newyear/photos`、`GET /api/activity/newyear/my-photos`（登录用户本人照片）、`GET /api/activity/newyear/img/{file}`、`GET/POST /api/activity/newyear/wishes`（契约详见 `server-rust/CONTRACT.md` 第 12 节）。照片原图放宽到 **30MB 以内**，前端选图后自动压缩（最长边 ≤1920 JPEG，兜底 ≤4MB），服务端接收解码图片 ≤5MB / JSON ≤12MB。
  - **「穿越」仅限本人 12 张**：解锁计数和传入子项目的 12 张照片只看当前用户自己上传的照片（登录用户走 `my-photos` 按 `ownerName` 识别；游客按本机记录的上传 ID 过滤），不再用全站共享照片凑数。
  - 照片全站共享（滚动 240 张），心愿全站共享弹幕（滚动 400 条）；登录用户上传照片强制使用 Citro 昵称，游客用自填署名或默认「匿名星友」；心愿公开展示不含署名。
  - **纯真实内容展示**：照片墙与心愿弹幕均已去掉前端内置种子（无 `Daria` 示例图与公共祝福弹幕），照片为 0 时显示「还没有人挂照片，来挂第一张」，心愿为 0 时不发射弹幕。
  - **照片墙分列规则**：固定手机 2 列、电脑 3 列无缝流动；每列基础序列高度始终大于列视口高度（最少张数 `floor(视口高/卡片外高)+1`）。照片足够（每列平均张数 ≥ 最少序列张数）时各列分到互不重叠的子集，跨列与同列可视区均不重复；照片少时允许重复，各列错开起点循环取样。
  - **相册按人筛选**：「查看相册」弹层顶部提供「全部」与各上传人（带张数）筛选胶囊，选中某人后只展示该人的照片，灯箱左右连翻也限定在此人照片内。
- **静态资源注意**：服务器 Nginx `mime.types` 未包含 `.mjs`，已将 `flight-to-2027/vendor/mediapipe/vision_bundle.mjs` 改名为 `vision_bundle.js` 并更新 `js/hand-model.js` 的 import，避免浏览器拒绝加载 ES module。前端 JS/CSS 带 `?v=` 查询参数配合 Nginx `/activity/` 的 `no-cache` 实现即时热更。

## 当前并行活动配置

`activity/current.json` 顶层是主推的「2027 许愿空间」（`key: "newyear"`），`activities` 数组里放了「圣诞手札」（`key: "card"`）和「共享圣诞树」（`key: "tree"`）：首页只展示一张「活动卡片」，点击进入 `/activity` 活动大厅，大厅内并列展示活动卡片分别进入对应 H5（无顶部 Tab 切换胶囊）。增减活动只需调整顶层字段或 `activities` 数组（最多解析 8 个子项，每项务必写唯一 `key`）并上传 `current.json`。
