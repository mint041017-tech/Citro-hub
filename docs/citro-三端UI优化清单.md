# Citro 三端 UI / 排版优化清单

> 评估对象：手机（iPhone 6.3" / 6.9" 竖屏）、iPad（11" / 13"，横竖屏）、Windows 桌面端（780×560 ~ 1600×900+）
> 评估方式：**代码审查 + 实际渲染截图**两条线互相印证，不单独依赖任何一条。
> 截图目录：`docs/shots-ui-review/`（23 张，Web 构建产物在 headless Chrome 中按真实尺寸渲染）

---

## 0. 方法和局限（先看这段，避免误读结论）

**渲染环境**：Linux 容器里没有 Flutter / Windows / iOS 构建链，所以「Windows 原生」和「真机 iPad」无法在本机跑起来。这次实际渲染的是仓库里已有的 `flutter/build/web/` 产物（Flutter 3.47 Web 构建，与移动端共享同一套 `flutter/lib/` 页面代码），在 headless Chrome 中按以下尺寸出图：

- 手机：375×812、390×844、430×932（iPhone UA）
- 桌面窗口：780×560（Windows 最小尺寸）、900×600、1024×768、1200×720、1600×900

**真机参考**：仓库内 `app dist/screenshots/final/` 有 iPhone 6.3"（1206×2622）和 iPad 13"（2064×2752）的 ASC 截图，用于校验 Web 渲染看不出的一些原生差异（状态栏、安全区、真实字体）。

**必须注意的两处「渲染结果 ≠ 真机结果」**：

1. **Web 宽屏 ≠ Windows / iPad 原生**。`flutter/lib/widgets/home_layout.dart:276` 用 `if (kIsWeb)` 把默认首页布局分成两套：Web 是 12 列密集版（`277-293`），Windows / iPad 原生是两列大卡版（`295-307`）。所以本文档里所有 1200 / 1600 宽的截图看到的是 **Web 版布局**，不能直接当作 Windows 真机效果；Windows 原生一列的结论以代码为准。
2. **iPad 的 ASC 截图（v1.9.9）用的是用户自定义布局**，不是代码默认布局。截图里是「天气+食谱 → 摸鱼+星象 → 日历+一言」，而代码默认是「四小卡 → 待办+天气 → 食谱+日历 → 星象+一言 → 心情」。所以那张截图能说明视觉风格，**不能**用来判断默认布局的栅格行为。

---

## 1. 结论速览

| 端 | 最该先解决的 3 件事 | 优先级 |
| --- | --- | --- |
| 手机 | ① 底部 Tab 栏固定 520 宽，375 屏贴边；② 装饰胶带和 CiCi 悬浮钮压住卡片内容；③ 默认首页 11 张卡排到 27 行，首屏只能看到 2~3 张 | P0 / P0 / P1 |
| iPad | ① 11" 竖屏（内容 612）走 6 列紧凑栅格、13" 竖屏（内容 824）走 12 列宽屏栅格，同尺寸段体验割裂；②「我的」浮窗 720×760 在 13" 横屏几乎顶满，内部还强制双列；③ 侧栏 208pt 在 834 宽上占 25%，但只放 4 个入口 + 2 个二级入口 | P1 |
| Windows | ① 780~899 宽区间出现「底部 Tab 栏（手机导航）+ 12 列密集栅格（桌面导航语言）」混用；② 顶部 30pt 窗控留白与页面自身 48pt 顶部留白叠加，首屏被压低 78pt；③ 窗控 32×32 固定尺寸，在 125%/150% 缩放下命中区偏小 | P1 / P1 / P2 |
| 三端共性 | ① 断点阈值散落在 560/620/680/700/760/780/834/900/920/1025/1180 十余处，同一窗口宽度在不同页面会切换不同的导航/栅格语言；② 阅读宽度有 760/840/900/1040/1120/1180/1200 七档以上且无统一标尺；③ 字号下限压到 8~9.5px，低于正文字号建议；④ 胶带系统形状/颜色/位置/尺寸四个维度全部单一，小卡上胶带占卡宽 53% | P0 / P1 |

---

## 2. 三端共性问题（建议先做，收益最大）

### 2.1 断点阈值各自为政 —— 结构性问题

`flutter/lib/` 里宽度判断的取值分布（grep 统计）：

```
width >= 900    ×13    width >= 780   ×1
width >= 1100   ×4     width >= 760   ×3
width >= 1025   ×3     width >= 700   ×3
width >= 560    ×2     width >= 680   ×1
shortestSide >= 600 ×4
```

同一个 900 在三个地方含义不同：

- `theme/breakpoints.dart:31-32`：`tabletNav`（是否显示侧栏；另有只给 iPad 用的 `padNav`，宽 ≥ 760）
- `pages/cook_page.dart:504`：`tablet`（是否显示食谱页侧栏）
- `ledger/ledger_page.dart:70`：`wide`（是否显示记账侧栏）

而 780（`pages/home_page.dart:91` 决定首页是否 12 列宽屏栅格）、700（`pages/me_page.dart:128` 决定是否双列）、680/920/1180（`pages/games_page.dart:38` 决定游戏列数）又是另外四套。

**后果**：Windows 窗口在 780~899 之间（含最小窗口 780×560），RootShell 走「底部 Tab 栏」（因为 `tabletNav` 要 900），但首页走「12 列宽屏栅格」（因为 `width >= 780`），记账/食谱页走「手机版式」。用户在同一个窗口里会同时看到手机导航和桌面栅格。

**建议**：把断点收敛成一套常量，放在 `theme/breakpoints.dart`：

```dart
class CitroBreakpoint {
  static const double phone = 600;   // 手机 → 平板
  static const double compact = 780; // 窄桌面窗口下沿
  static const double sideBar = 900; // 侧栏出现
  static const double wide = 1025;   // 宽屏网页 / 桌面
}
```

所有页面只读这套常量，不再各自写魔数。这是本次审查里**性价比最高的一处改动**。

### 2.2 阅读宽度没有统一标尺

`maxWidth` 实际取值（grep 结果，摘关键项）：

| 位置 | 值 |
| --- | --- |
| `pages/home_page.dart:92` | 1120（wide）/ 760（compact） |
| `pages/games_page.dart:31` | 1120 / 840 |
| `pages/community_page.dart:544` | 1180 / 760 |
| `pages/me_page.dart:129,147` | 1040 / 760，内部再套 1040 |
| `pages/search_page.dart:20` | 固定 760 |
| `pages/res_page.dart:43` | 1120 / 840 |
| `theme/app_theme.dart:148`（全局 bottomSheet） | 固定 760 |

**后果**：1600×900 窗口下，「我的」页内容被限制在 1040，搜索页只有限制在 760，社区 feed 却放到 1180 —— 同一屏里三种阅读宽度，视线落点反复横跳。设置类页面（搜索、我的）在宽屏下始终是单列长列表，右侧留白 400px+。

**建议**：定义 3 档阅读宽度并全局复用：

- `reading = 760`（正文/设置/搜索，手机与窄窗口）
- `readingWide = 920`（>1280 的设置页、搜索页）
- `canvas = 1120`（首页栅格、游戏、资源等卡片流）

同时把设置类页面（`me_page`、`search_page`）在 >1280 时改成双列（左导航 + 右内容），避免单列长列表。

### 2.3 字号下限过低

`theme/tokens.dart:338-386` 定义了 8 档字号（`micro 8` → `poster 48`），但代码里大量出现**超出刻度范围**的小字：

```
pages/home_page.dart:1142        size: 8.5   （日历卡里的节日标注）
widgets/ledger_home_card.dart:173  size: 8.5
pages/cook_page.dart:726,914,1086,1378,1445,1482,2738  size: 9
pages/home_page.dart:1448,1467,1528,1551                 size: 9
pages/me_page.dart:643, play_page.dart:661, res_page.dart:508  size: 9
```

8.5px 的中文在 375pt 宽的屏幕上约等于 6.4 物理像素高的笔画，已经不可读。这些小字目前主要落在「邮票/胶带/角标」这类装饰位（符合 `tokens.dart:335-337` 的设计意图），但其中一部分是**功能性文字**（cook_page 的分类标签、home_page 的日历节日），不该用装饰字号。

**建议**：

- 正文/功能性文字最小锁到 `caption = 11`；
- 装饰性小字允许到 `micro = 8`，但必须只在固定尺寸容器内（邮票、胶带），且不接受系统字体放大；
- 把散落的 8.5 / 9 / 9.5 全部归到 `micro` 或 `small` 两档。

### 2.4 系统字体放大只做了全局 clamp，栅格高度没跟上

`main.dart:318-320` 用 `MediaQuery.withClampedTextScaling(min: 0.9, max: 1.15)` 把字体锁在 1.15 倍以内。但首页栅格的高度是按固定 `rowUnit`（`widgets/home_layout.dart:43`：wide 50 / compact 48）算的，卡片高度 = `slot.h * rowUnit + (h-1)*gap`（`home_bento.dart:111-113`），**文字放大不会让卡片长高**。

实测 `docs/shots-ui-review/phone-me-115.png`：1.15 倍字体下「我的」页已经接近临界，长昵称（`me_page.dart` 的 `maxLines: 1` + `ellipsis`）会截断；社区昵称、帖子正文在 1.15 倍时更容易触发截断。

**建议**：对带长文本的卡片（社区昵称、帖子正文、食谱标题、记账备注）改用 `maxLines: 2` + `overflow: ellipsis`，或让卡片高度按内容自适应（至少允许 `h` 在 1.15 倍时 +1 行）。

### 2.5 底部弹层宽度三套标准

`theme/app_theme.dart:148` 全局 bottomSheet 限宽 760，但各页又各自设：

- `overlays/ai_chat.dart:348` → 1600
- `overlays/composer_sheet.dart:77` → 1400
- `overlays/cook_editor.dart:371,404` → 2400
- `overlays/lantern_sheet.dart:323` → compact 460 / wide 1000

在 1600 窗口里，AI 对话和发帖编辑器会被拉到 1400~2400（实际顶到全屏宽），而天气、抽签等小弹层只有 400 —— 弹层尺度差异过大，视觉重心不稳。

**建议**：统一成两档：小弹层 400~460，全宽弹层 `min(1400, 屏宽-64)`。

### 2.6 胶带系统：样式 / 颜色 / 位置 / 尺寸四个维度全都单一 —— P1

胶带是手账视觉里出现频率最高的装饰元素，一共 **30 处调用**，但四个维度的变化几乎为零：

| 维度 | 现状 | 量化 |
| --- | --- | --- |
| 形状 | 只有「斜切四边形」一种 | 4 处 clipper 定义，其中 3 处逐行几乎相同 |
| 颜色 | 只有 3 个色 | `tape` ×9、`tape2` ×9、`tape3` ×12 |
| 位置 | 只有「顶部居中」一种 | `tapeTop` 参数 0 处使用，全部吃默认 `-9` |
| 尺寸 | 只有 92×24 一种 | `tapeWidth/Height` 仅 1 处使用（`home_page.dart:1312` 的 96×22） |

**形状**：4 个 clipper 定义分散在 4 个文件，且都硬编码 `shouldReclip => false`（永不按尺寸重算）：

- `widgets/paper.dart:169-179`
- `pages/games_page.dart:546-556`
- `pages/community_page.dart:1107-1117`
- `widgets/tab_bar.dart:258-270`（唯一的多边形变体，五边）

`Tape` 组件还留了一个 `torn` 参数（`widgets/paper.dart:119,130`），但 `true` / `false` 两条分支走的是**同一个斜切路径**，并没有真撕边。

**颜色**：只有 3 个 pastel 色，且**暗色模式下更淡**（`theme/tokens.dart:161-163` vs `196-198`）：

| | 亮色 | 暗色 |
| --- | --- | --- |
| `tape`（粉） | `0x9EF0B0B8`（62%） | `0x33E2A0AA`（20%） |
| `tape2`（蓝） | `0x9496C4E2`（58%） | `0x2E96BEDC`（18%） |
| `tape3`（黄） | `0x99F4D678`（60%） | `0x2EE2C878`（18%） |

暗色下 18~20% 的不透明度基本看不见，胶带在深色模式里等于消失了。颜色也没有语义 —— 待办、记账、打卡、天气各自的颜色是随手分配的，不是按卡片语义配的。

**位置**：30 处全部 `Alignment.topCenter`（`widgets/paper.dart:280-303`）。`tapeTop` 参数存在但没人用。没有左上斜贴、右上、双角贴、底边封条等变化。

**尺寸**：固定 92×24，导致**胶带占卡宽的比例在小卡上严重失控**。按栅格参数（`widgets/home_layout.dart:38-43`）算：

| 场景 | 卡宽 | 胶带 92 占比 |
| --- | --- | --- |
| 手机 compact，w=3 卡 | `(359-50)/6*3 + 20 ≈ 174` | **53%** |
| 手机 compact，w=6 卡 | 359 | 26% |
| 宽屏 wide，w=3 卡 | `(816-154)/12*3 + 28 ≈ 194` | **47%** |
| 宽屏 wide，w=6 卡 | 401 | 23% |

**证据**：`docs/shots-ui-review/crop-tape1.png`（375 屏「打卡」卡，粉色胶带几乎横跨卡顶一半）、`crop-tape3.png`（「待办」宽卡，黄色胶带只占 26%）。视觉上是「同一条胶带复制了 30 次」，而且在大卡上存在感不足、小卡上又过于醒目。

**材质**：胶带是纯色 `BoxDecoration`（`widgets/paper.dart:294-304`），没有和纸该有的半透明叠影、高光边、纤维毛边。全站只有 `GameTape`（`games/game_ui.dart:1367-1392`）画了一条 1px 高光线，主站的 `Tape` 没有。

**建议**：把胶带升级成一套有语义的小系统，统一放 `widgets/paper.dart`，替掉 4 处重复 clipper。

1. **形状 4 档**（`variant`）：
   - `paper`：现成的斜切四边形（默认，保持兼容）
   - `torn`：真撕边（锯齿路径，8~12 个齿）
   - `stamp`：邮票齿孔边（半圆序列）
   - `band`：无斜切的长条（用于底边封条）

2. **颜色 6 档 + 2 种材质**（`tone`）：在现有 3 色基础上新增 `tapeMint`（接 `mint`）、`tapeStamp`（接 `stamp` 红，用于提醒类卡片）、`tapeInk`（深色，用于标题条 / 封条）。暗色模式单独给值，不透明度提到 35~45%（现在是 18~20%，几乎不可见）。

3. **位置按卡片语义分配**（`align`）：

   | 卡片类型 | 位置 | 角度 |
   | --- | --- | --- |
   | 小卡（w ≤ 3 列） | 顶部居中 | -2.5° |
   | 功能卡（待办 / 记账 / 打卡） | 左上角斜贴 | -3° |
   | 信息卡（天气 / 星象 / 摸鱼） | 右上角 | +2.5° |
   | 大卡（w ≥ 6 列） | 左上短条 + 右下短条（双贴） | -2° / +2° |
   | 通栏卡（每日一言） | 底边封条 | 0° |

4. **尺寸按卡宽自适应**：`width = clamp(cardWidth * 0.3, 52, 104)`，小卡上从 53% 降到 30% 左右，大卡上从 23% 升到 30%，视觉权重趋于一致。

5. **材质细节**：给 `Tape` 加一条 1px 高光（复用 `GameTape` 的 `Colors.white.withValues(alpha: 0.12)` 做法）+ 0.5px 暗边；`torn` 档用 `MaskFilter.blur(BlurStyle.solid, 0.6)` 做纤维毛边。

---

## 3. 手机端（iPhone 6.3" / 6.9" 竖屏）

### 3.1 底部 Tab 栏固定宽度，窄屏贴边 —— P0

`widgets/tab_bar.dart:25-29`：

```dart
final barWidth = platform.isWindows ? 560.0 : 520.0;
final side = math.max(0.0, (MediaQuery.sizeOf(context).width - barWidth) / 2);
```

375pt 屏：`(375 - 520)/2 = -72.5 → side = 0`，于是 `Positioned(left: 8, right: 8)`（`tab_bar.dart:41-42`），Tab 栏宽度 359，左右各留 8pt。430pt 屏才有 5pt 缝隙。

**证据**：`docs/shots-ui-review/phone-375-home.png`、`phone-430-games.png` 对比，375 的 Tab 栏明显更贴边。

**建议**：`barWidth` 改成 `math.min(isWindows ? 560.0 : 520.0, screenWidth - 24)`，窄屏时自然收窄，而不是靠 `side` 夹紧。

### 3.2 装饰胶带悬在 Tab 栏外，压住卡片 —— P0

`widgets/tab_bar.dart:123-152`：胶带用 `Positioned(top: -9, ...)` 挂在 Tab 栏**上方** 9pt，并旋转 -1.8°。它的父级是 `SizedBox(height: AppSpacing.navBar)` 的 `Stack`（`tab_bar.dart:46-49`），`clipBehavior: Clip.none`，所以胶带会画到 Tab 栏之外，正好落在滚动内容上。

**证据**：`docs/shots-ui-review/phone-390x844.png`、`phone-375-home.png` 里，胶带正好压住「摸鱼日历」卡的标题左侧。桌面端截图（`win-1200x720.png`）因为内容区在侧栏右侧、Tab 栏不出现，所以看不到这个问题。

**建议**：胶带改成 `Positioned(top: -6)` 并只在 `width >= 400 && !sideNav` 时显示；或者直接收进 Tab 栏内部（`top: 2`），不再溢出。

### 3.3 CiCi 悬浮钮位置偏低，压住首页卡片 —— P0

`pages/home_page.dart:226-231`：

```dart
Positioned(
  right: math.max(18.0, (width - maxWidth) / 2 + 18),
  bottom: MediaQuery.paddingOf(context).bottom + 92,
  child: const AiHomeButton(),   // 56×56，ai_chat.dart:1603-1640
)
```

`bottom: 92` 是按「Tab 栏高 64 + 间距」估的，但 Tab 栏自身还额外下移了 `bottom + AppSpacing.x1`（`tab_bar.dart:43`），实际 Tab 栏顶边在 `safeBottom + 8 + 64 = safeBottom + 72`。92 只比 72 高 20pt，而按钮高 56 → 按钮底边落在 Tab 栏顶边上方 20pt，**按钮本身覆盖了 Tab 栏上方的卡片区域**。

**证据**：`phone-390x844.png` 中，CiCi 圆钮正好叠在「摸鱼日历」卡右下角，遮住了卡片里的箭头按钮。

**建议**：`bottom` 改成 `MediaQuery.paddingOf(context).bottom + AppSpacing.navBar + AppSpacing.x2`（即 safeBottom + 80），并在滚动时隐藏（监听 `_scroll` 的 offset）。

### 3.4 默认首页排布过长，首屏信息量少 —— P1

`widgets/home_layout.dart:309-322` 的 compact 默认布局一共 11 张卡，从 row 0 排到 row 27（`mood` 在 row 27，h=4 → 底部 row 31）。栅格高度 `_y(31) - gap = 31*58 - 10 = 1788pt`（compact rowUnit 48 + gap 10）。iPhone 6.3" 可视高度约 780pt，**首屏只能看到前 27%**。

**证据**：`phone-375-home.png` 首屏只到「待办」卡的中部；ASC 真机截图 `iphone-6.3-01-home.jpg` 首屏也只到「日历」。

**建议**：把 compact 默认布局里三张高卡压矮：

- `calendar` h: 6 → 4
- `zodiac` h: 5 → 3
- `quote` h: 4 → 3

这样栅格高度从 1788 降到约 1450pt，首屏能多露出 1~2 张卡。

### 3.5 游戏页列数阈值过宽，卡片偏小 —— P1

`pages/games_page.dart:36-39`：

```dart
final gameColumns = duo
    ? (width >= 900 ? 6 : (width >= 640 ? 5 : (width >= 460 ? 4 : 3)))
    : (width >= 1180 ? 7 : (width >= 920 ? 6 : (width >= 680 ? 5 : 3)));
```

非 Duo 分支从 680 直接跳到 5 列，375/390/430 全部落 3 列。375 屏卡片宽约 `(359-20)/3 ≈ 113pt`，图标区（`childAspectRatio: 1.06`，`games_page.dart:196-199`）高约 107pt，上下结构（图标 + 标题）显得局促。

**证据**：`phone-375-games.png` 对比 `ipad-games.png`（5 列），手机端的图标相对标题明显更小。

**建议**：非 Duo 改成 `width >= 920 ? 6 : (width >= 620 ? 5 : (width >= 400 ? 4 : 3))`，让 400pt 以上的大屏手机（6.7"）也能吃到 4 列。

### 3.6 社区登录空态的 CTA 过宽 —— P2

`pages/community_page.dart:796` 把空态卡限制在 `maxWidth: 600`，卡内「登录 / 注册」按钮是通栏 `AccentButton`。iPad 上这条按钮约 560pt 宽，视觉上是一块巨大的橙色矩形。

**证据**：`ipad-trash.png`、`win-trash.png`。

**建议**：给按钮单独加 `constraints: BoxConstraints(maxWidth: 360)` + `Center` 包裹。

### 3.7 「我的」页在手机上是整页路由 + 返回胶囊，与 iPad/Windows 浮窗不一致 —— P2

`pages/me_page.dart:93-103`：只有 Windows 和 iPad（`padSize`）走 `showMeWindow` 浮窗，手机走 `pushNamed('/me')` 整页。整页顶部再放一个 32pt 的「返回」胶囊（`me_page.dart:215-224`）。

**证据**：`phone-me.png` 顶部左侧的「← 返回」胶囊。

**建议**：手机端底部已有 Tab 栏，「返回」胶囊是冗余的。要么去掉（点底部 Tab 即可回首页），要么把它做成与状态栏对齐的顶部返回箭头，而不是一个带文字的胶囊。

### 3.8 首页顶栏层级偏平 —— P2

`pages/home_page.dart:130-181`：日期用 `heading(size: 20)`、星期用 `body(size: 11)`，两者间距 2pt；紧接着 `SizedBox(height: 12)` 就是卡片（`home_page.dart:181`）。375pt 屏上日期行高 48（固定 `SizedBox(height: 48)`），与卡片之间只有 12pt，层级偏挤。

**建议**：把 `SizedBox(height: 48)` 改成按内容高度，并把卡片间距拉到 16；或者给日期行加一个极淡的底色分隔。

---

## 4. iPad（11" / 13"，横竖屏）

### 4.1 同尺寸段体验割裂：11" 竖屏 vs 13" 竖屏 —— P1

`pages/home_page.dart:91` 用 `width >= 780` 判断是否走 12 列宽屏栅格，这里的 `width` 是**内容区宽度**（已减去 208pt 侧栏）：

| 设备 | 竖屏宽 | 内容宽 | `wide` | 实际栅格 |
| --- | --- | --- | --- | --- |
| iPad 11" | 820 | 612 | false | 6 列紧凑栅格 |
| iPad 13" | 1032 | 824 | true | 12 列宽屏栅格 |

**后果**：同样竖屏，11" 每张卡约 94pt 宽（6 列），13" 每张卡约 49pt 宽（12 列，但卡片跨 3 列 → 约 178pt）。两者卡片尺寸差一倍，视觉密度完全不同。

**建议**：把 `wide` 阈值下移到 600（`width >= 600`），让 11" 竖屏也走宽屏栅格；或者反过来把 13" 的卡片改为跨 4 列，让两档的卡片物理尺寸接近。

### 4.2 「我的」浮窗在横屏几乎顶满，内部还强制双列 —— P1

`pages/me_page.dart:46-47`：

```dart
final width = math.min(720.0, media.size.width - 48);
final height = math.min(760.0, media.size.height - 48);
```

iPad 13" 横屏逻辑尺寸 1376×1032 → 浮窗 720×760，上下各留 136pt，尚可。但 iPad 11" 横屏 1180×820 → 浮窗高 760，上下只剩 **30pt**；竖屏 820×1180 → 浮窗高 760，上下剩 210pt。

同时浮窗内 `MediaQuery` 被改写成 `Size(width, height)`（`me_page.dart:66`），于是 `twoColumn = width >= 700`（`me_page.dart:128`）在浮窗内恒为 true → 强制双列：左列 288pt（`me_page.dart:158`）+ 22pt 间距 + 右列 `Expanded`。720 宽下右列只有约 410pt，设置项（`隐私政策`、`用户协议`、`账号注销说明`）文字加右侧箭头会显得拥挤。

**证据**：`ipad-me.png`、`win-me.png` 的双列布局；11" 横屏的 30pt 边距在代码里可直接推出来。

**建议**：浮窗尺寸改成按短边比例（`height = media.size.height * 0.86`），并在浮窗内 `twoColumn = width >= 760`（让 720 宽的浮窗走单列滚动）。

### 4.3 侧栏信息密度低 —— P1

`widgets/tablet_shell.dart`：侧栏宽 208（`pages/root_shell.dart:40`），内容只有：

- 顶部 Logo + 标语（`100-140`）
- 「逛一逛」分组：首页 / 游戏 / 社区（+ Windows 的资源库）（`150-196`）
- 非 Web 追加「全站搜索」（`197-204`）
- 「我的 Citro」分组：食谱日记 / CiCi AI（`216-241`）
- 底部账号卡（`247-309`）

在 13" 竖屏（内容高 1376pt）里，侧栏只用了约 700pt，**下方约 600pt 是空白网格背景**。ASC 截图 `ipad-13-01-home.jpg` 也能看到侧栏底部只有一张账号卡，大片空白。

**建议**：把侧栏改成可滚动后，在中间补一个「快捷入口」分组（待办、记账、日历、星象），或者把账号卡固定在底部、中间用 `Spacer()` 撑开（现在已经有 `Expanded` 包着 `SingleChildScrollView`，`tablet_shell.dart:143-245`，但账号卡在 `Expanded` 外面、`SizedBox(height: 8)` 之上，所以确实贴底了 —— 空白其实来自分组本身太少）。补 4 个快捷入口即可填满。

### 4.4 游戏页在 iPad 用 5 列，图标偏小 —— P2

`pages/games_page.dart:38`：iPad 横屏内容宽 816 → `width >= 680` → 5 列，卡片约 `(816-40)/5 = 155pt`。竖屏内容宽 824 同样 5 列。

**证据**：`ipad-games.png`（5 列）对比 `win-games.png`（7 列，1200 窗口）。

**建议**：iPad 固定 4 列 + 更大图标（把 `childAspectRatio` 从 1.06 降到 1.15），或按 `padSize` 单独判断。

### 4.5 社区 feed 在 iPad 被拉宽 —— P2

`pages/community_page.dart:544-552`：`maxFeed = 1180`，iPad 上 `side = max(8, (824-1180)/2) = 8`，于是双列 feed 占满 824 宽 → 每列约 404pt。图片类帖子会被拉到 404pt 宽，像素和加载体积都不划算。

**建议**：`maxFeed` 在 `pad` 分支降到 `820`，与内容宽对齐。

### 4.6 侧栏分组标题字号过小 —— P2

`widgets/tablet_shell.dart:150-159`、`218-226`：分组标题用 `size: 11` + `letterSpacing: .8` + `w700`。11pt 加 0.8 字距的侧栏分组标题，在 iPad 的 2x 屏幕上约 22 物理像素高，接近可读性下限。

**建议**：提到 12（`CitroType.meta`），字距降到 0.5。

---

## 5. Windows 桌面端

### 5.1 780~899 宽区间导航语言混用 —— P1

`widgets/desktop_shell_io.dart:36-37`：默认 1200×720，最小 **780×560**。
`theme/breakpoints.dart:31-32`：`tabletNav` 要 `width >= 900`。

**后果**：窗口在 780~899（含最小窗口）时，RootShell 走**底部 Tab 栏**（`root_shell.dart:417-432`），但首页因为 `home_page.dart:91` 的 `width >= 780` 成立，走 **12 列宽屏栅格**。同一屏里手机导航 + 桌面栅格并存。

**证据**：`docs/shots-ui-review/win-780x560.png`（底部 Tab 栏 + 4 小卡横排）对比 `win-900x600.png`（侧栏 + 卡片）。

**建议**：把 `tabletNav` 下移到 `width >= 760`，与桌面壳最小宽度对齐；或把首页 `wide` 阈值提到 900，与侧栏一致。

### 5.2 顶部留白叠加，首屏被压低 —— P1

`widgets/desktop_shell_io.dart:20, 88-93` 把 `MediaQuery.padding.top` 强制抬到 `titleBarHeight = 30`，供 SafeArea 避开悬浮窗控。但各页又自己加顶部留白：

- `pages/home_page.dart:101`：`topPadding = width >= 700 ? 48 : 8`
- `pages/games_page.dart:120`：`AppSpacing.pageTop(width)` = 48
- `pages/calendar/calendar_page.dart:75`：同样 48
- `pages/search_page.dart:24`：`AppSpacing.pageTop(...)` = 48

Windows 内容宽 ≥780 恒为 48 → **实际顶部留白 = 30（SafeArea）+ 48（页面）= 78pt**，占 720 窗口高度的 **11%**。iPad 上 SafeArea 顶是状态栏（约 20~54），叠加后更明显但 iPad 更高所以不突兀；Windows 720 高就很吃紧。

**建议**：`CitroDesktopShell` 注入的 30pt 应该替代页面自己的 `pageTop`，而不是叠加。做法：页面改成 `AppSpacing.pageTop(width) - (isWindows ? titleBarHeight : 0)`，或把 `titleBarHeight` 从 `MediaQuery.padding.top` 里扣除。

### 5.3 默认首页布局在 Windows 上信息密度低于 Web —— P1

同一窗口尺寸（1200×720）：

- **Web**（`home_layout.dart:277-293`）：12 列 4 排，栅格高 `_y(13) - 14 = 13*64 - 14 = 818pt`，720 高基本一屏看完。
- **Windows / iPad 原生**（`home_layout.dart:295-307`）：12 列但卡片跨 6 列，排到 row 18（`mood` row 14 h4），栅格高 `_y(18) - 14 = 1138pt`，**720 高要滚 1.6 屏**。

**证据**：`win-1200x720.png`（Web，一屏看完）对比代码里的原生默认布局行数。

**建议**：Windows 默认布局直接复用 Web 的 12 列版本（把 `if (kIsWeb)` 的分支判断改成按 `platform.isWindows || kIsWeb`），或在 Windows 上把 `rowUnit` 从 50 降到 44。

### 5.4 窗控命中区在高 DPI 下偏小 —— P2

`widgets/windows_title_bar.dart:180-183`：`_WindowControl` 固定 `SizedBox(width: 32, height: 32)`，内部圆钮 28×28。Windows 用户常用 125%/150% 缩放，1200 逻辑宽的窗口在 150% 下物理尺寸只有 800px，32pt 的按钮物理上只有约 21px。

另外注释写「三枚 26px 圆钮 + 间距 + 右边距」（`desktop_shell_io.dart:22`），但实际是 28px 圆钮且**三个按钮之间没有间距**（`Row` 直接排三个 `_WindowControl`，`windows_title_bar.dart:110-130`），相邻圆钮之间只有 4pt 空隙，容易误点。

**建议**：

- 按钮之间加 `SizedBox(width: 4)`，整体宽度常量同步更新；
- 命中区按 `MediaQuery.devicePixelRatio` 或 `textScaler` 放大到 ≥40。

### 5.5 无边框窗口缩放边与 Win11 Snap 手势冲突 —— P2

`widgets/desktop_shell_io.dart:97-98`：`DragToResizeArea(resizeEdgeSize: 6)`。Win11 的贴靠布局在鼠标拖到屏幕边缘时触发，与 Flutter 的 6pt 缩放边同时响应，拖拽时会出现「窗口一边被拉伸、一边触发系统贴靠」的抖动。

**建议**：`resizeEdgeSize` 降到 4，并在 `_maximized` 时跳过（`CitroWindowControls` 已经知道 `_maximized`，把它传给外层即可）。

### 5.6 桌面端快捷键不足 —— P2

`widgets/desktop_shell_io.dart:177-182` 只绑定了返回（Esc / BrowserBack / Alt+←）。桌面用户预期至少还有：

- `Ctrl + K` / `Ctrl + F` → 全站搜索
- `Alt + 1~5` → 切 Tab
- `F5` / `Ctrl + R` → 刷新当前页数据

**建议**：在 `_DesktopShortcuts` 里补齐，并把 `Ctrl+K` 作为全局搜索入口（目前搜索只在侧栏，`tablet_shell.dart:197-204`）。

### 5.7 资源 Tab 只在 Windows 原生存在（潜在脆弱点）

`pages/root_shell.dart:56-57`：`_showResources => !kIsWeb && platform.isWindows`，`_tabCount` 随之在 4/5 之间变。但路由同步写死了一个 4 元素列表：

```dart
// root_shell.dart:240
syncWebRoute(const ['/home', '/games', '/trash', '/me'][i]);
```

目前不会崩，因为 `syncWebRoute` 只在 `kIsWeb` 时调用，而 Web 上 `_showResources` 恒为 false（`i` 最大 3）。但 `_pages` 固定 `List.generate(5, _pageAt)`（`root_shell.dart:67`）、`_visited` 也是 5 个（`root_shell.dart:64`），非 Windows 时 `index 3` 和 `index 4` 都会构造出 `MePage(embedded: true)`（`root_shell.dart:329-333`）。

**现状**：非 Windows 时 `index 4` 永远不会被 `_warmPage` 预热（只热 1/2/3，`root_shell.dart:91-93`），所以第 5 个 MePage 不会真正挂载，**暂时无害**。

**风险**：如果以后 Web 加第 5 个 Tab，`i = 4` 会直接 `RangeError`。

**建议**：把路由表改成 `_tabRoutes` 按 `_showResources` 动态生成，`_pages` / `_visited` 也按 `_tabCount` 生成，去掉硬编码的 5。

---

## 6. 优先级汇总

### P0（影响可用性 / 正确性，建议本周改）

| # | 问题 | 位置 | 端 |
| --- | --- | --- | --- |
| 1 | 断点阈值散落 10+ 处，同一窗口宽度在不同页面切换导航/栅格语言 | 全局 | 三端 |
| 2 | 底部 Tab 栏固定 520 宽，375 屏贴边 | `widgets/tab_bar.dart:25-29` | 手机 |
| 3 | 装饰胶带悬于 Tab 栏外，压住卡片 | `widgets/tab_bar.dart:123-152` | 手机 |
| 4 | CiCi 悬浮钮压住「摸鱼日历」卡 | `pages/home_page.dart:226-231` | 手机 |
| 5 | 阅读宽度七档并存，设置页在宽屏仍是 760 单列 | `pages/me_page.dart:129`、`pages/search_page.dart:20` 等 | 三端 |

### P1（明显观感问题）

| # | 问题 | 位置 | 端 |
| --- | --- | --- | --- |
| 6 | 默认首页 11 张卡排到 row 27，首屏只见 27% | `widgets/home_layout.dart:309-322` | 手机 |
| 7 | 游戏列数阈值过宽，大屏手机仍是 3 列 | `pages/games_page.dart:36-39` | 手机 |
| 8 | iPad 11" 竖屏 6 列 / 13" 竖屏 12 列，卡片尺寸差一倍 | `pages/home_page.dart:91` | iPad |
| 9 | 「我的」浮窗 760 高在 11" 横屏几乎顶满，内部强制双列 | `pages/me_page.dart:46-47,66,128` | iPad / Windows |
| 10 | 侧栏只填了 700pt，下方 600pt 空白 | `widgets/tablet_shell.dart` | iPad |
| 11 | 780~899 窗口「底部 Tab 栏 + 12 列栅格」混用 | `theme/breakpoints.dart:31-32` vs `pages/home_page.dart:91` | Windows |
| 12 | 顶部 30pt + 页面 48pt 叠加，占 720 高的 11% | `widgets/desktop_shell_io.dart:20,88-93` + `home_page.dart:101` | Windows |
| 13 | Windows 原生默认布局 1138pt 高，720 高要滚 1.6 屏 | `widgets/home_layout.dart:295-307` | Windows |
| 14 | 胶带系统形状/颜色/位置/尺寸四维度全单一，小卡上胶带占卡宽 53% | `widgets/paper.dart:111-167,280-303`、`theme/tokens.dart:161-163,196-198` | 三端 |

### P2（打磨项）

| # | 问题 | 位置 |
| --- | --- | --- |
| 14 | 字号下限压到 8~9.5px，含功能性文字 | `tokens.dart:338-386` + 散落各处 |
| 15 | 1.15 倍字体下卡片高度不跟上，长文本截断 | `main.dart:318-320` + `home_bento.dart:111-113` |
| 16 | 底部弹层宽度三套标准（400~2400） | `theme/app_theme.dart:148` 等 |
| 17 | 社区登录 CTA 通栏 560pt 宽 | `pages/community_page.dart:796` |
| 18 | 手机「我的」整页 + 返回胶囊与浮窗不一致 | `pages/me_page.dart:93-103,215-224` |
| 19 | 游戏页 iPad 5 列，图标偏小 | `pages/games_page.dart:38` |
| 20 | 社区 feed 在 iPad 被拉到 824 宽 | `pages/community_page.dart:544` |
| 21 | 侧栏分组标题 11pt + 0.8 字距偏小 | `widgets/tablet_shell.dart:150-159` |
| 22 | 窗控 32×32 无间距，高 DPI 下命中区偏小 | `widgets/windows_title_bar.dart:110-130,180-183` |
| 23 | 缩放边 6pt 与 Win11 Snap 冲突 | `widgets/desktop_shell_io.dart:97-98` |
| 24 | 缺 Ctrl+K / Alt+1~5 等桌面快捷键 | `widgets/desktop_shell_io.dart:177-182` |
| 25 | `_pages`/`_visited` 硬编码 5，路由表硬编码 4 | `pages/root_shell.dart:64,67,240` |
| 26 | 胶带 clipper 4 处重复定义且 `shouldReclip` 全硬编码 `false` | `paper.dart:169`、`games_page.dart:546`、`community_page.dart:1107`、`tab_bar.dart:258` |
| 27 | 暗色模式胶带不透明度仅 18~20%，近乎不可见 | `theme/tokens.dart:196-198` |
| 28 | `Tape.torn` 参数名存实亡，两分支同一形状 | `widgets/paper.dart:119,130,136` |

---

## 7. 建议的落地顺序

1. **先收断点**（P0-#1）：在 `theme/breakpoints.dart` 定义统一常量，把 `tabletNav`、`home_page`、`cook_page`、`ledger_page`、`games_page`、`community_page` 的魔数全部替换。这一步会同时修掉 P1-#11，是投入产出比最高的改动。
2. **再修手机两处遮挡**（P0-#3、#4）：胶带和 CiCi 按钮都是几行改动，用户感知最强。
3. **然后统一阅读宽度**（P0-#5）：定义 3 档 `reading / readingWide / canvas`，替换 15 处 `maxWidth`。
4. **补齐 iPad / Windows 的默认布局**（P1-#8、#9、#10、#13）：iPad 侧栏补快捷入口、浮窗高度按比例、Windows 默认布局复用 Web 版本。
5. **升级胶带系统**（P1-#14）：统一 `CitroTape` 组件（4 档形状 / 6 档语义色 / 5 种位置 / 尺寸按卡宽自适应），替掉 4 处重复 clipper，顺带补暗色模式色值（P2-#26、#27、#28）。胶带是手账视觉里出现频率最高的元素，改一处组件就能同时影响 30 个调用点。
6. **最后做 P2 打磨**：字号归档、窗控间距、快捷键、弹层宽度。

---

## 8. 验证方式

改完后建议按同一套尺寸重新出图对比，仓库里已有 `flutter/tool/build_web.sh` 可以产出 `flutter/build/web/`。本文档的截图就是用该产物在 headless Chrome 中渲染的，脚本逻辑可复用：

| 端 | 尺寸 | 重点看 |
| --- | --- | --- |
| 手机 | 375×812 / 390×844 / 430×932 | Tab 栏边距、胶带是否压卡、CiCi 位置、首屏卡片数 |
| 平板 | 834×1194 / 1024×768 | 侧栏占比、卡片列数、浮窗边距 |
| 桌面 | 780×560 / 900×600 / 1200×720 / 1600×900 | 断点切换点、顶部留白、栅格密度、窗控 |
| 胶带专项 | 375 / 834 / 1200 各一张 | 胶带占卡宽比例（目标 ≤30%）、同一屏内胶带颜色/位置是否有变化、暗色模式是否可见 |

真机（Windows / iOS）建议在改完后各跑一次，重点验证：Windows 最小窗口下的导航形态、iPad 横竖屏切换时首页栅格是否跳变、iPhone 系统字体调到「较大」时卡片是否截断。

---

## 9. 执行记录（2026-11-10 已改）

### 9.1 改了什么

**P0**

| 项 | 改动 | 位置 |
| --- | --- | --- |
| 断点收敛 | 新增 `CitroBreakpoint`（sideBar 760 / wideGrid 780 / desktopCanvas 1025 / twoColumn 700 / readingWide 1120）与 `CitroReading`（reading 760 / readingWide 920 / canvas 1120 / feed 1180） | `theme/breakpoints.dart` |
| 断点替换 | cook / ledger / calendar / todo / gnono / gsheep / gsnake / card_collection 的 900 与 760 全部改用常量；community / games 的 1025、760 也改用常量 | 12 个文件 |
| Tab 栏边距 | `side` 保底 `AppSpacing.x1`，375 屏从 8pt 边距变成 16pt | `widgets/tab_bar.dart` |
| Tab 栏胶带 | 从 `top: -9`（探出栏外压住卡片）改成 `top: 2`（收进栏内顶部） | `widgets/tab_bar.dart` |
| CiCi 悬浮钮 | 移除压在「摸鱼日历」数字上的 56pt 悬浮按钮，改成页头右侧的 40pt 圆形按钮 | `pages/home_page.dart` |
| 阅读宽度 | home / games / community / res / search / me 统一走 `CitroReading`；设置类页面在 >1120 放宽到 920 | 6 个文件 |

**P1**

| 项 | 改动 | 位置 |
| --- | --- | --- |
| 胶带系统 | 新增 `CitroTape`（4 形状 × 6 语义色 × 自定义角度/尺寸/阴影）+ `_CitroTapePainter`（高光边、真撕边、邮票齿孔）；`PaperCard` 胶带宽度按卡宽 `clamp(卡宽*.3, 52, 104)` 自适应 | `widgets/paper.dart` |
| 胶带去重 | 删掉 5 份重复的 `_TapeClipper` / `_TapeClip`，全部改用 `CitroTape` | paper / games_page / community_page / modal / tab_bar |
| 暗色胶带 | 暗色下 `tape` / `tape2` / `tape3` 不透明度从 18~20% 提到 35% | `theme/tokens.dart` |
| 紧凑首页默认布局 | 日历 6→4、星象 5→3、一言 4→3，栅格从 1788pt 压到 1498pt | `widgets/home_layout.dart` |
| 游戏列数 | 非 Duo 增加 400~619 档（4 列），大屏手机不再只有 3 列 | `pages/games_page.dart` |
| 小工具列数 | Web 与原生统一成 `(all.length/2).ceil()`，原生不再 7 列挤成一行 | `pages/games_page.dart` |
| 侧栏密度 | 新增「快捷入口」分组（待办清单 / 记账本 / 日历 / 听隅），分组标题 11→12 | `widgets/tablet_shell.dart` |
| Windows 顶部留白 | `AppSpacing.chromeTopInset` 让 `pageTop()` 扣掉壳注入的 30pt，首屏从 78pt 降到 48pt | `theme/tokens.dart`、`widgets/desktop_shell_io.dart` |
| 我的浮窗 | 高度按 `min(760, 屏高*.86)`，浮窗内强制单列滚动 | `pages/me_page.dart` |
| iPad 侧栏 | 新增只给 iPad 用的 `CitroForm.padNav`（宽 ≥ 760 且短边 ≥ 600），iPad 11" 竖屏（820pt）也有悬浮侧栏，和 13"、横屏一致；`tabletNav` 本身仍要 900，Android 平板与 Windows 窄窗口不受影响 | `theme/breakpoints.dart`、`theme/desktop_visual.dart`、`pages/root_shell.dart` |

**P2**

| 项 | 改动 | 位置 |
| --- | --- | --- |
| 窗控间距 | 三枚窗控之间加 4pt，整体宽度 118→116 | `widgets/windows_title_bar.dart`、`desktop_shell_io.dart` |
| 桌面快捷键 | 补 Ctrl/⌘+K 搜索、Alt+1~5 切 Tab | `widgets/desktop_shell_io.dart` |
| 缩放边 | `resizeEdgeSize` 6→4，减少与 Win11 贴靠抢鼠标 | `widgets/desktop_shell_io.dart` |
| Tab 路由 | `_tabRoutes` 动态取，`_pages` / `_visited` 按 `_tabCount` 生成 | `pages/root_shell.dart` |
| 弹层宽度 | ai_chat 1600→1400、cook_editor 2400→1400 | `overlays/ai_chat.dart`、`overlays/cook_editor.dart` |
| 登录 CTA | 社区空态按钮从通栏 560pt 收到 360 居中 | `pages/community_page.dart` |

### 9.2 三处与原清单估计不同的地方（修正）

1. **「375 屏 Tab 栏贴边」没有那么严重。** 实测 375 屏下 `side = 0`，但 `Positioned` 两侧还有 `x1 = 8`，所以实际是左右各 8pt 边距，不是完全贴边。改动后保底 16pt，属于打磨而非修复。
2. **Windows 窗控不需要按 DPR 放大。** Windows 的显示缩放会体现在 `devicePixelRatio` 上（150% → 1.5），固定 32 逻辑像素的按钮在 150% 下是 48 物理像素，和 Windows 原生标题栏按钮（100% 下 30px → 150% 下 45px）基本一致。原清单「高 DPI 下命中区偏小」的判断是错的，只保留了按钮间距的改动。
3. **Windows 默认首页布局故意和 Web 不同，不该改。** README 明确写「Windows 桌面端采用 iPad 同款界面与动效；Web 宽屏继续使用手账桌面布局」，所以两列大卡（Windows / iPad）与 12 列密集（Web）的差异是设计意图。原清单 P1-#13 把它当成密度 bug 是误判，未改。

### 9.3 刻意保留的行为

- **Windows 最小窗口 780×560 仍是底部 Tab 栏。** `tabletNav` 除了宽度还要求 `shortestSide >= 600`（否则横握手机也会弹出侧栏）。560 高不满足，所以最小窗口没有侧栏。这是有意的折中：560pt 高的窗口塞 208pt 侧栏，内容区只剩 572×560，过于局促。改动后 800×600 及以上的窗口都会显示侧栏。
- **手机「我的」页仍有返回胶囊。** 底部 Tab 栏已在同一屏，胶囊和 Tab 语义重复；但它同时承担「返回顶部」的视觉锚点作用，且改动会牵涉 `popOrHome` 的所有调用方，本次未动。

### 9.4 未完成的项

| 项 | 原因 |
| --- | --- |
| 字号下限归档（P2-#14） | 涉及 20+ 处 `size: 8.5 / 9 / 9.5`，部分在固定尺寸容器里，改动后需要逐屏核对是否溢出，留待下一轮 |
| 1.15 倍字体下卡片高度（P2-#15） | 栅格高度由 `rowUnit` 固定，改动会影响拖拽吸附逻辑，风险较高 |
| 社区 feed 在 iPad 收窄（P2-#20） | 实测双列各 404pt，可读性可接受，收益不大 |
| iPad 游戏 4 列（P2-#19） | 5 列在 816pt 内容宽下每张卡 155pt， already 合理 |

### 9.5 验证

- `flutter analyze`：改动前后均为 **162 issues / 3 errors**，3 个 error 全部在 `test/web_desktop_test.dart`（引用已删除的 `lib/pages/web_home.dart`），**属改动前就存在**，非本次引入。
- `flutter build web --release`：通过（Flutter 3.47.7，与项目 `.metadata` 的 revision 一致）。
- 截图对比：改动前在 `docs/shots-ui-review/`，改动后在 `docs/shots-ui-review/after/`（21 张，含手机 375/390/430、平板 834/1024、桌面 780/900/1200/1600，以及暗色模式）。
- **需要真机复核的两点**：① iPad 11" 竖屏现在会显示侧栏（原先没有），这是有意的变更，请在真机确认首页栅格在 626pt 内容宽下是否拥挤；② Windows 最小窗口仍是底部 Tab 栏，确认这个折中可接受。

## 10. iPad 接入电脑端新视觉 + 卡片入口玻璃分组（2026-12-01）

用户反馈三件事：iPad 上没有液态玻璃悬浮侧栏、没有全局统一背景、进入听隅 / 食谱日记 / 待办 / 记账有概率卡死。三者根因不同：

### 10.1 侧栏与背景：作用域开关漏了 iPad

`theme/desktop_visual.dart` 的 `CitroDesktopVisual.active` 原先只认 Windows / Linux / Fuchsia 与 Web 宽屏，iOS 一律 false —— 所以 iPad 虽然走的是同一套 `RootShell` tablet 分支，侧栏却回落到 `_legacySidebar`：那条 208pt 的平栏自己套了一层 `CitroBackground`，并且各 tab 页各自铺自己的背景，于是侧栏是一条硬边色块，全站也看不出「一张图铺满」的观感。

现在：
- `theme/breakpoints.dart` 新增 `CitroForm.padNav(size)`（宽 ≥ 760 且短边 ≥ 600）。`tabletNav` 保持 900 不变，Android 平板与 Windows 窄窗口行为不动。
- `active` 的 iOS 分支改成 `padNav && !duoInner`：iPad 11" 竖屏（820pt）与 13"、横屏一起启用悬浮侧栏 / 统一背景 / 32 圆角；iPhone、iPad 分屏 1/2（678）、1/3（478）、iPad mini 竖屏（744）、Duo 内屏（669×951）仍旧视觉。
- `pages/root_shell.dart` 的 tablet 判定补一层 `CitroOrientation.padSize(size) && (tabletNav || padNav)`，让 760~900 之间的 iPad 竖屏也进 tablet 分支。

结果：侧栏变成 `CitroTabletSidebar` 的悬浮玻璃（`CitroFloatingGlass`，四周留 12pt 让背景透出来），底座就是 `RootShell` 铺的那张沉浸背景；各 tab 页传 `color: Colors.transparent` 的保持透明，全站共用一张图。

### 10.2 卡死：卡片入口少了 `CitroGlassGroup`

`liquid_glass_renderer` 的原生光学在 iOS / Android 上是「每块玻璃自建一个整屏捕获层」（`LiquidGlass.withOwnLayer`，包内注释原文：*On Impeller, each independent backdrop capture reads back the screen*）。听隅 40+ 块、食谱 30+ 块玻璃，一帧里建几十个捕获层，iPad 上就是整机假死，而且面板越多越必现 —— 所以是「有概率」。

命名路由版本（`routes.dart` 的 `/tingyu`、`/todo`、`/ledger`、`/cook` 等）一直有 `CitroGlassGroup`，但首页卡片入口走的是 `CitroCardMorph.openCardPage`，它的 `pageBuilder` 直接 `builder(ctx)`，没有分组。现在：

- `widgets/card_morph.dart` 的 `pageBuilder` 统一包一层 `CitroGlassGroup`，所有卡片入口（听隅 / 待办 / 记账 / 食谱 / 游戏 / MBTI）一起修好；
- `pages/home_page.dart` 里食谱卡「rect 未就绪」的 `MaterialPageRoute` 回退分支同样补上分组。

### 10.3 测试

- 新增 `test/ipad_visual_scope_test.dart`：钉死 `padNav` 与 `active` 在各平台 / 各尺寸上的取值。
- `test/ipad_layout_smoke_test.dart` 新增 iPad 11" 竖屏（820×1180）用例：悬浮侧栏只应出现一张 `CitroFloatingGlass`，首页照常渲染。
- `test/home_layout_smoke_test.dart` 新增 820×1180 / 内容宽 612 的首页用例。

### 10.4 已知遗留

- iPad 11" 竖屏内容区只有 612pt，首页走紧凑单列（`wide` 要 780），分栏排版不启用；如果真机觉得挤，再把首页 `wide` 阈值降到 600。
- iPad 竖屏首页仍然自己铺一层英雄背景（设计上就是「顶部大图」），与壳层那张低清背景在侧栏边界上是两种处理，不是同一次裁切；要彻底同源，得让首页在 `tabletNav` 下改成透明、由壳层供图。

## 11. 玻璃范围收紧 + 纯色背景（2026-12-10，第三轮口径）

本节按用户最新三条规则重写，覆盖此前的「tab 栏 / 标签栏 / 浮层」版本：

1. 背景默认纯白 / 纯黑，只有用户自己长按或双击换过背景图才铺图；
2. 玻璃只用在 tab 栏、标签栏，以及按钮 / 搜索框这类控件上，**弹窗一律不用玻璃**；
3. 其余视觉细节由实现方判断美化。

### 11.1 背景

| 位置 | 做法 |
|---|---|
| `theme/tokens.dart` | `light.bg = 0xFFFFFFFF`、`dark.bg = 0xFF000000`（`bg2` 未动） |
| `widgets/home_background.dart` | 新增 `_userPicked`：只有用户显式选图 / 切换才算自定义，自动套用的卡面不算；用 `citroBackdropActive`（`theme/glass.dart` 的 `ValueNotifier<bool>`）对外广播 |
| `CitroAmbientBackground` / `CitroBackground` | 未激活时直接返回纯色 `ColoredBox`；取色、预取、precache 全部跳过，`clearCustom()` 额外复位主题色 |
| 首页头图 | 纯色底上问候语改用 `c.ink / c.ink2`，头像加 `c.line` 描边 |

### 11.2 玻璃范围

| 位置 | 做法 |
|---|---|
| tab 栏（底部 Tab 栏、Dock、iPad/Windows 悬浮侧栏、听隅 / 食谱侧栏、记账 / 待办 / 专注模块栏） | 玻璃，`scope: CitroGlassScope.tabBar` |
| 标签栏（分段切换栏、食谱 / 听隅分类胶囊行） | 玻璃，`scope: CitroGlassScope.tagBar` |
| 控件（圆形图标按钮、中性按钮 surface/outline、页面级搜索框与输入框、胶囊小按钮） | 玻璃，`scope: CitroGlassScope.control` |
| 内容层（卡片、面板、侧栏里的账户卡） | 实心 `CitroSolidSurface`：`c.sheet` 底 + 发丝描边 + 卡片投影；嵌在另一块实心表面内时关掉投影 |
| 弹窗（弹层、对话框、抽屉、气泡、图片查看器、居中预览） | 一律实心：根部包 `CitroPopupScope`，子树里任何 `scope` 都被压成实心 |

实现要点：

- `CitroGlassScope` 由 `tabBar / tagBar / overlay` 改为 `tabBar / tagBar / control`；`citroGlassAllowed = scope != null && !CitroPopupScope.of(context)`。
- 纯色底上玻璃表面补一条 `c.line` 发丝描边，否则白底白玻璃会整块消失；平板玻璃的投影压低一档并收紧偏移，避免小控件下面拖一圈脏灰。
- 弹窗里自绘的磨砂层全部清掉：CiCi 面板（`_CiciGlassPanel`）、弹窗路由的整屏 18σ 模糊、番茄钟弹窗的 28σ 模糊；底页只留压暗遮罩。
- CiCi 面板改成不透明表面后，气泡 / 输入框 / 建议胶囊的半透明白底会看不见，统一改为把 `surface2` 压到面板底上的浅灰实心。
- 主按钮、强调 / 薄荷 / 危险 / ghost 按钮保持实心，避免品牌色被玻璃冲淡；`CitroChip` 等原本实心的标签胶囊不变。

### 11.3 验证

`flutter analyze` 无 error / warning（30 条既有 info）；`flutter test --update-goldens` 584 个用例全过，黄金图已按新口径刷新。

## 12. 时段背景 + 卡片固定色 + 文字随背景翻转（2026-12-10，第四轮口径）

用户新三条规则：

1. 双击切换背景的旧机制没删干净——删掉；背景改为**从早晨到晚上逐级变化**；
2. 卡片**固定颜色**，不再通过背景取色；
3. 文字**根据背景实时切换黑 / 白**。

### 12.1 时段背景

新增 `theme/day_cycle.dart`：`CitroDayCycle` 定义 9 档色阶（清晨 5 点 → 深夜 23 点），按小时连续插值，每分钟重算一次，所以是逐级变过去的，没有跳变。

| 位置 | 做法 |
|---|---|
| `theme/day_cycle.dart` | 色阶表 `stages`、`colorsAt(hour)`、`isDarkAt(hour)`、`revision`（分钟级 tick）、`onBackdropDark`、`start()`（测试里不建定时器） |
| `widgets/home_background.dart` | `CitroAmbientBackground` 删掉双击 `cycle()`、内置时段背景图、卡面随机背景与取色 / 预取；默认渲染时段渐变，用户长按换的自定义图仍然优先（并量它的平均亮度） |
| `widgets/paper.dart` | `CitroBackground` 默认底改成同一条时段渐变；`_ImmersiveBackdrop` 删除 |
| `pages/home_page.dart` | 双击切换手势删除；长按换图保留，SnackBar 增加「恢复默认」 |

### 12.2 卡片固定颜色

`main.dart` 不再调用 `AmbientPalette`（背景取色派生主题），主题直接用 `CitroColors.light / darkColors`；卡片、色场、面板全部回到固定令牌色。`theme/ambient_palette.dart` 与它的单测保留，但不再参与界面。

### 12.3 文字随背景翻转

- `buildCitroTheme` 里按 `CitroDayCycle.inkFor` 决定墨色：背景偏暗（平均亮度 < 0.30）时 `ink / ink2 / inkSoft / line / line2` 翻成白色，否则保持主题墨色。
- 玻璃是半透明的，光学明暗也跟背景走（`_buildSurface` 用 `context.c.dark || CitroDayCycle.backdropDark`），夜里玻璃控件自动换成深色玻璃 + 白字。
- 固定颜色的表面用 `CitroFixedInk` 把墨色钉回主题默认：实心表面 `CitroSolidSurface`、实心卡片 `CitroSolidCard`、以及整个弹窗子树（`CitroPopupScope` 现在同时负责「不用玻璃」和「墨色钉住」）。
- 父层捕获了 `c` 再把颜色传进固定表面的地方（首页头像、设置页圆形关闭按钮）改为在表面内部用 `Builder` 重新读 `context`。

### 12.4 验证

`flutter analyze` 无 error / warning；`flutter test --update-goldens` 585 个用例全过，黄金图已刷新。duo 预览钉在 21:30（夜晚）逐张看过：首页、食谱、游戏、社区、「我的」弹窗、CiCi 弹层、吃什么弹层，背景与文字明暗都对得上，卡片保持固定颜色。

## 13. 恢复背景取色 + 背景入口进设置页 + 设置页按钮上玻璃（2026-12-10，第五轮口径）

用户新三条：

1. 还是要背景取色；
2. 更换自定义背景的入口改到设置页；
3. 设置页的按钮没有用玻璃效果。

### 13.1 背景取色恢复

- `main.dart` 主题改回 `buildCitroTheme(AmbientPalette.light / dark)`，并重新监听 `AmbientPalette.revision`。
- `widgets/home_background.dart`：时段渐变取「更饱和的那一端」当种子交给 `AmbientPalette.apply`（分钟级刷新时同步重算）；几乎无彩（正午近白）时交回默认令牌。自定义图用 `infoForBytes` 提取的主色。
- 结果：强调色一族（按钮、选中态、色场）与页面底轻微偏色都跟着背景走；夜里是深蓝系，傍晚是橙粉系，白天回到默认青瓷。

### 13.2 背景入口挪到设置页

- 首页删掉长按换背景的手势、`_pickCustomBackground` 与两处 `Listener`。
- 设置页「偏好」分组新增 `_BackgroundRows`：「自定义背景」（右侧显示「跟随时段 / 已自定义」）与「恢复默认背景」（仅在已自定义时出现），状态读 `citroBackdropActive`。

### 13.3 设置页按钮上玻璃

- 「我的」抽屉不再包 `CitroPopupScope`：它是页面而不是弹窗，声明过作用域的控件照常出玻璃。
- 圆形图标按钮（关闭 / 扫码）显式 `scope: CitroGlassScope.control`；主题、玻璃样式分段控件回到 `tagBar` 玻璃。
- 分组卡仍是内容层，保持实心。

### 13.4 验证

`flutter analyze` 无 error / warning；`flutter test --update-goldens` 585 个用例全过，黄金图已刷新。

## 14. 12 张背景图轮换 + 深色版 + 二级页面不套背景（2026-12-10，第六轮口径）

用户新三条：

1. 背景改为 `material/backdrop` 里 12 张图片轮换，并给每张设计深色模式版本；
2. 设置页不用背景，改为纯白 / 纯黑；
3. 所有二级页面都不套用背景。

### 14.1 资源加工（`tool/make_backdrops.dart`）

`dart run tool/make_backdrops.dart` 把 12 张原图加工成：

| 产物 | 说明 |
|---|---|
| `assets/images/backdrop/backdrop_XX.jpg` | 浅色模式用，长边压到 1600，JPEG q84 |
| `assets/images/backdrop/backdrop_XX_dark.jpg` | 深色模式用的「夜色版」：降饱和 28% → 幂曲线压到 34% 亮度 → 冷蓝偏移 + 抬黑位到深海军蓝 |
| `lib/theme/backdrop_data.dart` | 每张图的资源名、整图平均亮度（`luma` / `darkLuma`）、整图主色（`accent`） |

亮度决定压在背景上的文字走黑还是白；主色交给 `AmbientPalette` 做背景取色。

### 14.2 轮换与明暗

- `theme/day_cycle.dart` 改成「档位」模型：一天 24 小时分 12 档、每档两小时，`slot = (hour ~/ 2) % 12`；分钟级 tick 跨档时 `AnimatedSwitcher` 淡入淡出换图。
- 深色模式（`buildCitroTheme` 里同步 `CitroDayCycle.darkMode`）自动换成夜色版；文字翻转与背景取色都读表里的亮度 / 主色，自定义图仍走实时测量。

### 14.3 哪些页面有背景

- `CitroBackground` 新增 `backdrop` 开关：默认是纯白 / 纯黑（主题底色），只有壳层三处与首页显式传 `backdrop: true` / 自己铺 `CitroAmbientBackground`。
- 设置页（「我的」抽屉）去掉悬浮面板里的背景图与薄白罩面，整页纯白 / 纯黑。
- 二级页面（食谱、待办、记账、日历、搜索、测试、游戏详情等）默认不铺背景。

### 14.4 验证

`flutter analyze` 无 error / warning；`flutter test --update-goldens` 586 个用例全过，黄金图已刷新。duo 预览改为与正式壳层一致（壳层铺背景），逐张确认：首页 / 社区 / 游戏有背景图且文字为深色，设置页为纯白。

## 15. 玻璃着色方向修正 + 取色只管强调色（2026-12-10，第七轮）

用户新五条：

1. 玻璃颜色反了：浅色模式用深色玻璃、深色模式用浅色玻璃；
2. 背景取色逻辑不对；
3. 背景轮换改为随机，双击可切换；
4. 首页卡片区域下方的遮罩加回来；
5. 主题 / 玻璃样式两枚切换控件同宽同高，自定义背景也用玻璃按钮。

### 15.1 玻璃着色为什么是反的

两条叠加，方向正好相反：

| 位置 | 问题 | 现象 |
|---|---|---|
| `theme/glass.dart` `_CitroFlatGlass` | 平板玻璃把调用方 tint 的 alpha 写死成 `.34 / .22` | 调用方传的 `.16~.24` 全部被放大成 34%，浅色玻璃被压成深灰、深色玻璃被抬成浅灰 |
| `widgets/paper.dart` `CitroButton` | surface 按钮的玻璃着色用 `c.surface2`（两个模式都是中灰） | 浅色模式下是「深色玻璃按钮」，深色模式下是「浅色玻璃按钮」 |

修法：平板玻璃按调用方给的 alpha 原样着色（与原生 / widgets 两条路径一致）；surface 按钮的着色改成跟玻璃本体同向 —— 浅色玻璃只提亮（`0x14FFFFFF`），深色玻璃只压暗（`0x22000000`）。

### 15.2 取色只管强调色

`theme/ambient_palette.dart` 的 `_derive` 不再改 `bg / bg2 / surface / tintNeutral`：换背景图只换强调色一族（accent / accent2 / accentLt / accentInk / onAccent / hl / hlInk / tintBlue），页面底、材质底与内嵌中性色保持主题固定令牌。

### 15.3 其余三条

- 随机轮换 + 双击：`theme/day_cycle.dart` 的 `nextRandom()`（一定换到与当前不同的图）+ 首页英雄区 `onDoubleTap`；旧的时段轮换已无调用点。
- 卡片区遮罩：`pages/home_page.dart` 卡片面板上叠一层 `c.bg` 渐变罩面（顶部 30% 渐入到满值）。
- 控件尺寸：主题与玻璃样式两枚分段控件都是 156 × 44；「自定义背景」入口是 `CitroButton`（surface 走玻璃）。

## 16. 卡片区抬高 / tab 按压 / 去掉玻璃样式开关 / 大标题 / 玻璃滑块（2026-12-11，第八轮）

1. **首页卡片区起点抬高**：`pages/home_page.dart` 新增 `_panelLift = 28`，英雄区高度（`bgHeight`）在原基础上减掉这一截，卡片面板顶边整体上移，首屏多露出一排卡片；问候语仍是底部对齐，不会被裁。
2. **tab 栏按压反馈**：`widgets/tab_bar.dart` 的 `CitroTabStrip` 增加 `_pressed` 状态（用 `Listener` 拿按下 / 松开，不抢 `Pressable` 的手势竞技场）：按下哪一格就在哪一格铺一层半透明胶囊，按下的是当前选中格时指示胶囊再撑开一圈，格子本身缩放从 .96 调到 .94 —— 和主题分段控件的按压观感对齐。
3. **移除玻璃样式开关**：`pages/me_page.dart` 删掉 `_GlassStyleRow`（色调 / 透明）与它的分隔线；`state/app_state.dart` 启动时固定 `CitroGlassVariant.tinted` 并把旧的 `transparent / frosted` 存档覆写掉，用户不会卡在没有入口的外观里。
4. **日历 / 待办 / 记账标题放大**：三页页头标题从 26pt（记账 28pt）改成 34pt 粗体 + 收紧字距，和首页 / 计划的大标题同一档。
5. **按钮与滑块玻璃化**：
   - 新增 `widgets/paper.dart` 的 `CitroGlassSlider`：整条轨道是一枚玻璃胶囊，滑钮是带落地影的白色圆钮；没有 `CitroSkin` 的子树（听隅）会自动补一层主题。全部 6 处 Material `Slider`（番茄钟长休、听隅 4 处、待办专注混音）都已替换。
   - `CitroButton` 的 `ghost` 也走玻璃（原来只有 surface / outline）。
   - 登录页的「登录 / 注册」自拼分段控件换成 `CitroSegmentedControl`，「扫码登录」入口换成玻璃面板；搜索面板的「清空」、懒加载失败页的「重新加载」、启动错误页的「重试」都换成玻璃按钮。
   - 有意保留实心的：弹窗 / 抽屉里的按钮（`CitroPopupScope` 按设计压成实心）、带品牌色与语义色的主按钮（玻璃会把强调色冲淡）、输入框内部的清除小图标。

## 17. 全站 UI 巡检与统一（2026-12-11，第九轮）

这一轮没有用户点单，按「把每个界面过一遍」自己找问题：临时写了一个截图巡检用例，把 17 个页面 + 壳层在 390×844（浅 / 深）各渲染一张，逐张看图找问题，改完再渲染一次对照。巡检用例与截图用完即删，不进仓库。

### 17.1 页头统一

| 页面 | 原来 | 现在 |
|---|---|---|
| 食谱库 `pages/cook_page.dart` | 标题 20pt、眉标 9pt | 34pt 大标题 + 13pt 眉标 |
| 全站搜索 `pages/search_page.dart` | 标题 28pt | 34pt 大标题 |
| 待办 `todo/todo_page.dart` | 标题与日期横排，日期被「新建」挤成省略号 | 标题在上、日期在下，不再截断 |
| 测试 / 十二系 / 16 型 | 标题居中 30~34pt | 左对齐 34pt，和其它二级页面同一套 |

### 17.2 布局问题

- **搜索页整体居中**：`Center` 把不足一屏的内容往页面中间推，页头飘在半空 → 改成 `Align(topCenter)`。
- **计划页窄窗口并排**：Windows 分支无条件走「待办 + 记账」两栏并排，窗口宽度 < 560 时每张卡只剩一百多像素、内容被挤成省略号 → 加宽度门槛，窄窗口退回竖排（竖排下两张卡的统计块能完整展开）。
- **首页心情卡空状态**：文字顶在上沿，和右邻听隅卡的重心不对齐 → 空状态在剩余空间里垂直居中。

### 17.3 手账风残留

- 全站搜索框的**虚线描边**（`_SearchBorderPainter`）改成实线，并补上放大镜前缀 —— 虚线是手账风时代的遗留，和现在的玻璃语言不一致；提示文案也缩短，避免在窄屏被截断。
- 打卡长卷的空位格（`_EmptyCell`）从**虚线框**改成实线浅灰卡，高度 74 → 66，一屏能多放一格；`_DashedBoxPainter` 随之删除。

### 17.4 图标统一

日历页的月份切换原本用 Material `Icons.chevron_left/right_rounded`，和全站的 `AppIcons` 线性图标不是一套，且点击区域只有 30px → 换成 `AppIcons.chevronLeft / chevronRight`，命中区提到 34×34。

### 17.5 验证

`flutter analyze lib` 无 error / warning（30 条既有 info）；计划页 / 日历 / 记账 / 搜索 / tab 栏 / 首页布局 / 十二系 / MBTI 相关用例 37 个全过。视觉黄金图（`test/**/goldens`）未刷新，需要时跑 `flutter test --update-goldens`。

## 18. 抬起镜片 / 软体玻璃 / iOS 27 滑块（2026-12-11，第十轮）

这一轮按用户给的两个包文档重做玻璃的「动」的部分：`liquid_glass_widgets`（升到 1.28）负责面板与分段控件的 iOS 27 预设，新增 `liquid_glass_easy` 5.2.0 负责会形变的镜片（tab 栏、滑块、按钮）。

### 18.1 依赖与平台

- `pubspec.yaml`：`liquid_glass_widgets ^1.25.2`（实际解析到 1.28.0）+ 新增 `liquid_glass_easy ^5.2.0`。
- `main.dart`：原生光学可用时额外预热 `LiquidGlassShaders.ensureLoaded()`；桌面 / Web 没有 Flutter GPU，启动时置 `LiquidGlassEngine.liteGlassOnSkia = true` —— 所有 easy 镜片走 lite 玻璃（霜面 + 着色 + 亮边，无着色器、无背景抓取），不碰会让 Windows 崩掉的抓取路线。

### 18.2 tab 栏：主动抬起镜片

`widgets/tab_bar.dart` 的 `CitroTabDock` + `CitroTabStrip`（纯色滑动胶囊）整体换成 `CitroLiftedNav`，内部是 `liquid_glass_easy` 的 `LiquidGlassTabBar`：

- 手指按到哪一格，镜片立刻从当前格**抬起**（变宽变高、变成真折射玻璃）并飞过去，途中被速度拉长压扁，落位弹一下；
- 镜片盖住的图标 / 文字放大一档（22 → 25 / 10.5 → 11.5），读起来是「镜片在放大」；
- 整条胶囊在镜片抬起期间轻微外扩；手指不离开直接在格子间滑动，镜片跟着走；
- 右侧 CICI 入口换成 `LiquidGlassTabBarAction`，自带软体形变；
- 图标改成 builder（`CitroNavItem.icon`）：镜片内 / 镜片外两层用不同尺寸重画同一枚图标，`underGlass` 用来只在镜片外那层挂 key；
- 「减弱动态效果」时退回 `LiquidGlassPillMode.none`，不做抬起与飞行。

`widgets/glass_tab_bar.dart`（待办 / 记账 / 食谱 / 听隅的模块导航）同步切到 `CitroLiftedNav`。

### 18.3 软体玻璃

新增 `widgets/soft_glass.dart` 的 `CitroSoftGlass`：`liquid_glass_easy` 的 `LiquidGlassLens` + `LiquidGlassTouch.flexing(LiquidGlassFlex.subtle())` —— 按下去陷进去、拖动被拉长（体积守恒，横向拉长就真的变薄）、松手弹回。作用域规则与 `CitroGlass` 完全一致（没声明 scope 或在弹窗里 → 实心）；桌面 / Web 走 lite 玻璃。

接入：`CitroButton` 的 surface / outline / ghost、`CitroGlassIconButton`（返回、关闭、扫码等全部圆形玻璃按钮）。这些控件的 `Pressable` 缩放改成 1，按压反馈交给镜片，避免「缩放 + 形变」叠两遍。

### 18.4 滑块：iOS 27 样式

`CitroGlassSlider` 内部从「玻璃胶囊轨道 + Material 滑钮」换成 `LiquidGlassSlider`：轨道是实心细条，滑钮静止时是实心胶囊，手指按上去**抬起**成清透玻璃镜片，拖着走时跟着加速度形变。6 处调用点（番茄钟长休、听隅 4 处、待办专注混音）接口不变。

### 18.5 验证

`flutter analyze lib` 无 error / warning；tab 栏 / 计划 / 日历 / 记账 / 搜索 / 首页 / 听隅 / 十二系 / MBTI / 游戏交互共 47 个用例全过（含新增的「导航浮层不挡页面上的按钮」——浮层铺满整屏，但点击仍能穿透到页面）。









## 19. 真机反馈修正：玻璃渲染路径、导航居中、卡片倾斜、全量玻璃（2026-12-11，第十一轮）

用户装上 3.9.8 后给了一张真机截图（「我的 → 自定义背景」那一行）并提了 5 条。这一轮按截图证据改。

### 19.1 「自定义背景」整行玻璃按钮样式错乱

截图里那一行是一整块白雾 + 右侧一整块深灰半圆。原因在渲染路径：真机走 Impeller，`liquid_glass_easy` 的镜片会**读实时背景并折射**，整行按钮又宽又贴着屏幕边，镜片右端把屏幕边缘的灰色区域整块拉了进来；接触阴影画在玻璃内部，又给整圈糊了一层灰。

改法：`CitroSoftGlass` 默认不再走着色器折射，内容层控件一律 **lite 玻璃**（着色 + 亮边，霜层默认 0，一次背景都不读），接触阴影只画在轮廓外。真折射只留给上游自带调好的组件（tab 栏镜片、滑块滑钮、开关滑钮）。副作用是好的：一屏几十个按钮都玻璃化时不会掉帧。

### 19.2 底部导航往中间靠

之前四格胶囊贴左、CICI 贴右，胶囊宽度直接吃满可用宽度（上限 290），看上去就是「往两边散开」。现在：

- 胶囊宽度上限收到 256（每格 64），CICI 尺寸不变；
- 胶囊 + 间距 + CICI 作为**一组整体居中**，两侧留出呼吸；
- 模块页导航（`GlassTabBar`）每格 70 → 64，同样整组居中。

### 19.3 卡片按压倾斜

新增 `widgets/tilt.dart` 的 `CitroTilt`：按下时朝按压点方向做透视倾斜（最大 6°）+ 轻微缩放，松手弹回；用 `Listener` 实现，不进手势竞技场，卡片自己的点击 / 长按和卡片里的按钮都不受影响；手指移动超过 9px 立刻回正，滚动时不会满屏乱晃；「减弱动态效果」时整体关闭。接到 `CitroCard` / `CitroSolidCard` 上，全站卡片（首页、计划、记账、社区、听隅、MBTI…）一次到位。

### 19.4 开关改 iOS 27

新增 `CitroSwitch`（`liquid_glass_easy` 的 `LiquidGlassSwitch`）：滑钮静止是实心小胶囊，按上去抬起成更大的玻璃镜片并 1:1 跟手，拖到边缘提前翻转。替换了「我的」设置行、待办专注混音、打卡海报 3 处 Material / Cupertino 开关。

### 19.5 全部按钮玻璃

- `CitroButton` 七种样式全部玻璃：主次只靠着色区分（主按钮 = 强调色 88% 着色，accent / mint / danger 同理），不再有「实心 vs 玻璃」两种材质；
- `CitroGlassIconButton` 补上 `enabled` 与 `Tooltip`，并把听隅、食谱编辑器、全局搜索里残留的 10 处 Material `IconButton` 全部换掉；
- Material 的 TextButton / FilledButton / OutlinedButton / ElevatedButton 走主题 `backgroundBuilder` 统一挂上玻璃层（`citroGlassButtonLayer`），调用点一行不用改，调用点自己传的背景色仍然生效。
  - 这一层**不能**包 `LayoutBuilder`（为了拿按钮高度算胶囊圆角）：它在语义刷新时会让子节点「还在排版」，直接触发框架断言 `!childSemantics.renderObject._needsLayout`（转运测试里一次抛出 110 条）。改成给一个超大圆角，形状在绘制时被夹到短边的一半，正好是胶囊；玻璃层另外包 `ExcludeSemantics`，只当背景，不进语义树。

### 19.6 验证

`flutter analyze lib` 无 error / warning；全量 `flutter test` 通过；临时巡检截图确认按钮 / 开关 / 卡片 / 导航在明暗两套主题下的实际观感，巡检用例与截图已删除。

## 20. 第十二轮（3.9.10）

1. **设置页「自定义背景」**：`me_page.dart` 的 `_BackgroundRows` 从独立的 `CitroButton`（surface 样式、52 高）改成和其余设置项同款的 `_GroupCard` + `_SettingsRow`（图标 `AppIcons.image`、标题「自定义背景」、右侧值「12 张随机 / 已自定义」）；已自定义时追加 `_RowDivider` + 危险行「恢复默认背景」。整行不再是一条孤零零的大按钮，和上下分组卡风格统一。
2. **社区页按钮玻璃化**（`community_page.dart`）：新增顶层 `_GlassPill`（`Pressable` + `CitroSoftGlass`，30 高胶囊，danger 变体带红色着色），替换「取消回复 / 结束 / 清除」三处自绘胶囊；「发送」按钮从 ink 实底改成 ink 着色玻璃；帖子动作计数胶囊（`_action`：点赞 / 评论 / 分享）未激活态也从「无底色」改成中性玻璃，激活态用强调色 / 小红心着色玻璃；评论区图片 / 录音圆钮（`_commentAction`）改成圆形玻璃按钮。
3. **卡片按压倾斜**（`widgets/tilt.dart`）：
   - 方向修正。透视用 `setEntry(3, 2, +perspective)`，w' = 1 + z·p，所以 **+z 是远离视线**；`rotateX(a)`（a>0）让上边靠近视线、`rotateY(b)`（b>0）让右边靠近视线。原来写 `rotateX(-dy·max)` / `rotateY(dx·max)`，等于把按压侧**抬起来**；改为 `rotateX(dy·max)` / `rotateY(-dx·max)`，按哪边哪边往屏幕里沉。数值验证：200×140 卡片按左上角，左上角投影从 (-90,-60) 收到 (-87.5,-57.1)。
   - 力度加大：默认 `maxAngle` 6 → 8、`perspective` .0016 → .0018。
   - **修复「要点两下才进」**：`AnimatedBuilder` 原来静止时 `return child!`、按下后才切成 `Transform(child: child)`，widget 树形状变化导致整棵子树被卸载重建，卡片自己的点击手势跟着没了。现在**始终**返回 `Transform`（静止时是单位矩阵，不占合成层）。单次点击回归用例通过。
4. 验证：`flutter analyze lib` 无 error/warning（30 条既有 info）；全量 `flutter test` 587 个全过；`duo_preview` 三张「我的」黄金图已刷新（自定义背景行已和其余行一致）。构建 3.9.10（arm64-v8a，签名与历史包一致，可覆盖 3.9.9）。

## 21. 第十三轮（3.9.11）

1. **玻璃更通透 + 着色玻璃**（`widgets/soft_glass.dart`、`widgets/paper.dart`）：
   - `CitroSoftGlass` 默认着色从 `0x38FFFFFF`（22% 白雾）/ `0x30000000` 降到 10%：iOS 的透明玻璃靠亮边和接触阴影读出体积，不靠白雾；高光同步加强（specular 1 → 1.1，glow .6 → .65）。
   - `CitroButton` 七种样式里带品牌色的四种改成**着色玻璃**：primary `accent2@.34`、accent `accent@.24`（对齐社区「发布」按钮）、mint `mint@.26`、danger `danger@.20`；文字改用该色的深墨版（`accentInk` / `mintInk` / `danger`），不再用「实心色块上的反色」。outline / ghost / surface 是纯透明玻璃。
2. **卡片附着玻璃元素**：新增 `widgets/sheen.dart` 的 `CitroSurfaceSheen`（斜向薄亮 + 上亮下隐的 1px 亮边，只画在表面范围内，不吃点击、不进语义树）。挂在 `CitroSolidSurface` 上 —— 因此内容层的所有卡片 / 面板 / 弹窗表面都带一点玻璃质感；`CitroSolidCard` 自己再包一层。卡片本体仍是实心 `c.sheet`，文字对比度不变。
3. **打卡页**（`pages/checkin_scroll_page.dart`）：`CitroBackground(color: c.bg)` → `CitroBackground(backdrop: true)`，不再垫白底。
4. **页面切换动画**：
   - 食谱日记（`pages/cook_page.dart`）：Android 分支以前直接 `return child`（没有动画、换页硬切），现在只保留位移（`SlideTransition`，Transform 不需要离屏合成），方向沿用原有的 `_bodyDir`；其它平台不变。
   - 听隅（`tingyu/tingyu_page.dart`）：新旧两页以前共用同一个起点，旧页会跟着新页一起往右飘然后突然消失；现在新页从右滑入、旧页向左滑出（`isNew` 按 key 判断）。
5. **听隅**：百分比读数去掉玻璃包裹（改成 `Pressable` + 纯文字）；5 处 `_pomoSwitch` 与保存组合面板里的 2 处 `SwitchListTile.adaptive` 全部换成 `CitroSwitch`（新增 `switchRow` 公共行，`CitroSwitch` 加 `colors` 参数绕开 `context.c`）；卡片圆角统一成 `CitroColors.radii.card`（场景卡不再随色场变 26，「正在播放」卡不再 +4，`settingSection` 显式传半径）。
6. **CiCi**（`overlays/ai_chat.dart`、`widgets/cici_composer.dart`）：手机端输入栏与桌面端输入框都改 `CitroSoftGlass`（液态玻璃，`scope: control`）；右上角性格 / 新对话 / 关闭三枚圆钮 36 → 44、图标 18 → 20，着色改成 8% 透明玻璃。
7. 验证：`flutter analyze lib` 无 error/warning（30 条既有 info）；全量 `flutter test` 587 个全过（黄金图已随玻璃与卡片高光刷新）。构建 3.9.11。

## 22. 第十四轮（3.9.12）

1. **CiCi 输入框 = tab 栏同款玻璃**：`widgets/soft_glass.dart` 新增 `citroNavGlassStyle()`（与 `CitroLiftedNav` 的 `LiquidGlassStyle` 完全同一套：着色 `0xADFFFFFF` / `0x8C1C1C1F`、饱和 2 / 1.2、模糊 2.5、折射 1.2 / 16、阴影 24 / .12、连续圆角）与 `CitroNavGlass` 组件；手机端输入栏（`widgets/cici_composer.dart`）和桌面端输入框（`overlays/ai_chat.dart`）都换用它，不再是软体镜片的另一套观感。
2. **玻璃按钮按颜色区分**：
   - `CitroButton`：primary `accent2@.40`、accent `accent@.24`、mint `mint@.26`、danger `danger@.22`；没有品牌色的三种也各给一层强调色薄雾（outline `.10` / ghost `.05` / surface `.14`），和纯白的卡片、页面底色分开。
   - `CitroSoftGlass` 默认着色从「10% 白」改成「8%~10% 强调色」：所有玻璃控件都带一点颜色，不再和白底融成一片。
3. **翻页动画对齐主页**：听隅（`tingyu_page.dart`）与食谱日记（`pages/cook_page.dart`）的 `AnimatedSwitcher` 改成和壳层切 Tab 同一套 —— `CitroMotion.tabSlide`（260ms）+ `CitroMotion.tabSlideCurve`、新旧两页**整宽并排横移**（`begin: Offset(±1, 0)`）、首尾相接不重叠、不做透明度；听隅新增 `_pageDir` / `_lastPage`，只在页码真正变化的那一帧更新方向，往后翻从右进、往回翻从左进。共享元素飞行时仍然只淡入。
4. 验证：`flutter analyze lib` 无 error/warning（30 条既有 info）；全量 `flutter test` 587 个全过（黄金图已随着色刷新）。构建 3.9.12。

## 23. 第十五轮（3.9.13）

1. **社区页剩下的按钮全部玻璃化**（`pages/community_page.dart`）：
   - 「收件箱」胶囊原来是 `CitroGlassPanel` **没传 scope**（内容层退化成实心白块），现在换成 `Pressable` + `CitroSoftGlass`，和搜索圆钮同一档玻璃。
   - 动态卡右上角的「删除动态」「更多操作」两枚图标按钮换成 `CitroGlassIconButton`（删除走危险色着色玻璃）。
   - 操作面板里的菜单行 `_sheetAction` 从 `GestureDetector` + 裸 `Row` 改成玻璃胶囊行（弹窗里按 `CitroPopupScope` 退化成着色片）。
   - 评论输入框从实心 `c.surface2` 色块改成玻璃；发送按钮从近乎实心的 `ink@.9` 改成跟随主强调色的 `accent@.30` + `accentInk`。
2. **打卡弹窗去掉整屏白底**（`overlays/fortune_sheet.dart`）：`showFortuneOverlay` 的 `transitionBuilder` 里那层 `Positioned.fill(Container(color: ctx.c.sheet))` 删掉，只留一块透明的可点区域（`HitTestBehavior.opaque`，点空白处关闭），弹窗直接浮在首页上。`citroOpaqueSurface` 只钉弹层的墨色配色、不画底，所以弹层本身仍然不透明、不会透出底下的页面。
3. **设置页侧栏收窄**（`pages/me_page.dart`）：悬浮抽屉与旧版抽屉统一 —— 宽屏 `min(420, 50%)` → `min(380, 46%)`，手机 `88%` → `82%`。
4. **食谱日记标签 / 按钮跟随主强调色**（`pages/cook_page.dart`）：原来选中态与主操作按钮都用中性 `ink@.16~.18`，现在改成 `accent@.24` + `accentInk`（分类胶囊、已选食材标签、食材可选胶囊、「＋ 新食谱」「加入购物清单」「＋ 记一笔」「加入」）；购物清单的加号圆钮从实心墨色圆改成着色玻璃圆钮。
5. **Android 性能**：
   - `widgets/tilt.dart`：去掉每张卡一个 `LayoutBuilder`（重排边界，列表滚动时每张卡都要在布局阶段重建一次），改成按下瞬间用 `context.findRenderObject()` 取一次尺寸；`Listener` + `AnimatedBuilder` + `Transform` 的结构不变（不会回到「要点两下才进」）。
   - `widgets/sheen.dart`：斜向薄亮直接 `drawRRect`，去掉 `save` + 抗锯齿 `clipRRect` + `restore`，每张卡每帧少一次 AA clip。
   - `widgets/home_background.dart`：整屏背景（内置图与自定义图）包一层 `RepaintBoundary`，内容重绘（卡片倾斜、切 Tab、滚动）时不再重新光栅化背景图。
6. 验证：`flutter analyze lib` 无 error/warning（30 条既有 info）；全量 `flutter test` 587 个全过（黄金图已刷新）。构建 3.9.13（versionCode 3913，签名与历史包一致）。

## 24. 第十六轮（3.9.14）

1. **滚动性能（社区 / 设置页）**：
   - `widgets/tilt.dart`：透视项改成 `perspective * t`，卡片静止时是严格的单位矩阵。原来每张卡静止时也带着透视分量，整卡的文字和阴影一直走带透视的绘制路径。倾斜幅度同时调低：`maxAngle` 8 → 4.5、`scale` .98 → .99。
   - `widgets/soft_glass.dart`：lite 玻璃不再带接触阴影（`shadow` 只在真折射玻璃上开）。那层阴影是一次高斯模糊，信息流里一条动态有四五块玻璃，滚动时每帧都要重算。
   - `theme/tokens.dart`：Android 上卡片阴影由两层减为一层（接触影的分量并入环境影）；其他平台不变。
   - `pages/me_page.dart`：设置页是整张长滚动页，现在每个分组各自包一层 `RepaintBoundary`。
   - 说明：以上是按绘制成本逐项削减，没有连真机做帧率测量，实际改善程度需要装包确认。
2. **举报入口改为液态玻璃下拉菜单**（`pages/community_page.dart`）：动态右上角「更多」圆钮换成 liquid_glass_widgets 的 `GlassPullDownButton`，选项为「举报内容」和「拉黑 / 隐藏此昵称」，两者都不可用时不显示。评论长按的操作面板没动。
3. **发布按钮**：着色 `accent@.18` → `accent@.78`，图标改用 `accentInk`。
4. **CiCi 页背景**（`overlays/ai_chat.dart` 的 `_CiciGlassPanel`）：Android / iOS / macOS 上是 `BackdropFilter`（sigma 26）+ 半透明雾面（浅色 82%、深色 74%）；Windows / Linux / Web 不读背景，面板保持不透明。
5. 验证：`flutter analyze lib` 无 error/warning（30 条既有 info）；全量 `flutter test` 587 个全过。构建 3.9.14（versionCode 3914，签名与历史包一致）。

## 25. 第十七轮（3.9.15）：弹窗压暗模糊、全站按钮 / 下拉统一玻璃

- **弹窗压暗 + 模糊**：`widgets/modal.dart` 新增 `citroModalScrim(context, animation, child)`，画在弹层自己的路由里（`buildTransitions`），盖住并模糊它之前绘制的一切（页面 / 壳层 / tab 栏），弹层内容画在它上面。三个入口全部接上：`_CitroDialogRoute`、`_CitroGeneralDialogRoute`、新写的 `_CitroSheetRoute`（继承 `ModalBottomSheetRoute`，抽屉手势 / 高度约束沿用上游），以及 `showCitroDatePicker` 的 builder。压暗 24% + 模糊 sigma 16，都跟着进出场动画走；「减弱动态效果」下不铺。
- **游戏卡片玻璃化**：`pages/games_page.dart` 的 `_GameCard` 从实心 `CitroGlassPanel` 换成 `CitroSoftGlass`（着色取游戏身份色），封面渐变压到 56% 透明度，让底下的玻璃读得出来。
- **全站按钮统一成社区「举报」入口那套玻璃**：`widgets/soft_glass.dart` 的 `CitroSoftGlass` 改用 liquid_glass_widgets 的 `AdaptiveGlass`（`GlassQuality.standard` + 显式 settings + `GlassBodyMode.clear` 灌色 + `useOwnLayer: false`），与上游 `GlassButton` / `GlassPullDownButton` 同一套本体；按压反馈由内置 `_PressScale`（`Listener` + `AnimatedScale`，不进手势竞技场，不抢滚动）给。`AccentButton`（主操作）也换成着色玻璃。
- **全站下拉选择框统一**：新增 `widgets/glass_menu.dart`（`CitroGlassMenu` / `CitroGlassMenuItem`，包上游 `GlassMenu`），替换掉 `web_scrapbook.dart` 主题切换、`tingyu_page.dart` 收藏排序与收藏「更多」、`todo_page.dart` 任务状态下拉四处 `PopupMenuButton`；触发器一律换成玻璃按钮。
- **CiCi 输入框修复**：`widgets/cici_composer.dart` 与 `overlays/ai_chat.dart` 的输入栏不再用 `CitroNavGlass`（真折射镜片在磨砂面板上读不出边），改 `CitroSoftGlass` + 强调色薄雾；图片 / 麦克风圆钮、「按住 说话」条全部玻璃化，激活态用着色玻璃。
- 验证：`flutter analyze lib` 30 条既有 info、无 error/warning；`flutter test` 587 全过（黄金图已刷新）；构建 3.9.15（70,866,234 字节，签名 `ca153bfe…`）。

## 26. 第十八轮（3.9.16）：全站按钮无着色透明玻璃、滚动收起导航、自定义背景罩面

1. **全站按钮一律无着色透明玻璃**（`widgets/soft_glass.dart`）：`CitroSoftGlass` 新增 `keepTint`（默认 `false`）。不保留灌色时玻璃本体是 `Colors.transparent`；调用点传的状态色（激活 / 选中 / 危险）不再灌进玻璃，改成**同色描边**（alpha ×2.4，上限 .85，线宽 1.2）。保留灌色的只有三类：游戏卡片（`pages/games_page.dart`）、图片上的遮罩按钮（`overlays/card_collection.dart`、`widgets/image_viewer.dart`）、弹窗里的主操作（`widgets/modal.dart` 的 `AccentButton`，弹窗里玻璃不出现，仍要实心强调色）。
2. **只要有交互就算按钮**（`widgets/paper.dart` + `widgets/press_marker.dart`）：新增 `CitroPressScope`（`Pressable` 包在子节点上，带上外层自己的按压缩放）与 `CitroPressInner`（软体玻璃包在自己外面）。`CitroGlassPanel` 读到 `CitroPressScope` 或自身 `scope == control` 时，不再走面板玻璃，改渲染 `CitroSoftGlass`（无着色 + 软体按压）；`CitroSoftGlass` 在外层 `Pressable` 已经缩放时不再叠自己的按压形变，套在另一块玻璃里的按钮保留自己的按压反馈。这一条把食谱日记、听隅、日历、待办、记账、平板侧栏 / 右侧导航里「用面板玻璃的按钮」一次性拉齐。
3. **仍然不是玻璃的按钮补齐**：`widgets/cici_chat_kit.dart`（桌面输入栏）与 `overlays/ai_chat.dart`（平板 / 桌面 CiCi 输入栏）的图片 / 麦克风 / 发送从实心 `Container` 换成玻璃圆钮；`widgets/tablet_shell.dart` 的 `_SidebarItem` 图标块与 `CitroDuoRailItem` 圆钮从实心 `AnimatedContainer` 换成玻璃（选中态走描边 + 强调色图标）。
4. **社区**（`pages/community_page.dart`）：动态卡 `tilt: false`（取消按压倾斜）；点赞 / 评论胶囊改成实心 `Container` 并加大（图标 18/21、文字 caption/label、minHeight 34/44、`Pressable(scale: .96)`），不再套玻璃；收件箱胶囊、搜索圆钮、发布 FAB 去掉着色。
5. **滚动收起底部导航**（`widgets/tab_bar.dart`、`pages/root_shell.dart`）：全局 `citroNavVisible` + `CitroNavScrollHost`（`NotificationListener<ScrollNotification>`，只认纵向；向下累计 28px 收起、向上 10px 放出来、滚到顶一定放出、方向翻转重新累计）。`CitroLiftedNav` 的 action 入口用 `AnimatedSlide` + `AnimatedOpacity` 一起收放；切 Tab 时强制放出。
6. **tab 栏**：`LiquidGlassStyle.color` 改成浅色 `0x8CFFFFFF` / 深色 `0x661C1C1F`（更通透）。「减弱动态效果」错位根因：上游 `LiquidGlassTabBar` 在 `glassPill == none` 时走 `_buildPlainBar`，那条分支只返回 `SizedBox(width, height)`，不吃 `alignment` / `margin` / 安全区，整条被甩到左上角 —— 现在 reduce 时自己用 `Stack + Positioned(bottom: bottomInset + x1) + Align(centerLeft) + Padding(left: left)` 摆一次，同时 `pillStyle.animated: !reduce`。
7. **游戏卡片更实**（`pages/games_page.dart`）：封面渐变 alpha `.56` → `.84`，卡片着色 `identity.primary@(dark .26 / light .20)`（`keepTint: true`）。
8. **自定义背景显示错误**（`theme/day_cycle.dart`、`widgets/home_background.dart`）：
   - 根因：自定义背景是裸 `Image.memory` 全屏 cover、完全没有罩面；墨色还按整图平均亮度（`customLuma < .30`）翻白 —— 中等亮度照片黑字读不清、局部亮暗混杂一半读不清，加了罩面再翻白字会变成「浅底白字」。
   - 现在：`CitroDayCycle.customLuma` 删除，改为 `customActive`（自定义背景一律按主题默认墨色）；`_infoForBytesSync` 在 isolate 里把图缩到 64px 宽后量暗部 / 亮部四分位平均色，写进 `_softStats['custom']` 并 `_softRevision++`；全屏 `_customBackdrop` 与柔化 `_softBuild` 的自定义分支都铺同一套自适应罩面 `washAlpha('custom', c.bg, c.dark, 0, max: .74)`（`washAlpha` 新增 `max` 参数）。
9. **CiCi 输入框重设计**（`widgets/cici_composer.dart`）：左 44 玻璃图片圆钮 | 中间独立玻璃胶囊（高 48、圆角 24，内含文本框 + 36 玻璃发送圆钮，有字才点亮）| 右 44 玻璃麦克风圆钮；语音模式「按住 说话」直接放在胶囊里。
10. 验证：`flutter analyze lib` 无 error/warning（30 条既有 info）；`flutter test` 587 全过（黄金图已刷新）；构建 3.9.16。

## 27. 第十九轮（3.9.17）：卡片玻璃统一、CiCi 玻璃恢复、导航整条收起

1. **卡片统一成一块玻璃**（`widgets/paper.dart` 的 `CitroCard`）：根因是第十八轮给 `CitroGlassPanel` 加的「只要有交互就算按钮」标记 —— 可点的 `CitroCard` 被 `Pressable` 包着，命中标记后变成无着色透明玻璃（太透）；社区动态卡不可点（`tilt: false`、无 `onTap`），仍是内容层实心面板（没有玻璃）。同一个根因造成「卡片太透」+「社区卡没玻璃」两个现象。现在 `CitroCard` 直接渲染 `CitroSoftGlass(keepTint: true, tint: c.sheet@(dark .86 / light .90), selfPress: false)`，可点与不可点、社区动态卡与首页卡完全同一套；玻璃本体保留亮边 / 折射 / 一点透感，文字对比度与实心卡片一致；外面垫一层 `CitroColors.shadows.card`。弹窗里（`CitroPopupScope`）退化成同色实心片 + 发丝边。
2. **不可点卡片不再自带按压形变**：`CitroSoftGlass` 新增 `selfPress`（默认 `true`）。卡片传 `false`：按压反馈只留给可点的卡片（外层 `Pressable` / `CitroTilt`），否则不可点卡片在列表里手指一碰就缩，滚动时整页跟着抽。`CitroPressInner` 标记照旧，套在卡片里的按钮保留自己的按压反馈。
3. **玻璃在任何底上都有轮廓**（`widgets/soft_glass.dart`）：允许玻璃时统一加一圈发丝描边（`ring ?? c.line`）+ 一道内圈亮边（浅色白 60% / 深色白 18%）。纯透明玻璃压在磨砂面板或纯色底上时只靠模糊是看不出来的（CiCi 输入栏上一版就是这样「消失」的），亮边是它唯一的轮廓。
4. **社区点赞 / 评论胶囊压回正常高度**（`pages/community_page.dart` 的 `_action`）：`ConstrainedBox(minHeight)` 之前写在 `padding` 里面，实际总高 = minHeight + 2×padding（手机 48、平板 64）。现在约束移到 `Container` 外面，minHeight 手机 32 / 平板 40，纵向内边距 4 / 7。
5. **CiCi 页玻璃恢复**（`theme/glass.dart`、`overlays/ai_chat.dart`）：CiCi 由 `showAiChat` 经 `showCitroSheet` 打开，整棵子树在 `CitroPopupScope` 里 → `citroGlassAllowed` 为 false → 输入栏与右上角三枚按钮退化成实心 `c.surface2` + 发丝边（用户反馈「玻璃效果都没了」）。新增 `CitroGlassExempt`（InheritedWidget），`citroGlassAllowed` 改为 `scope != null && (CitroGlassExempt.of(context) || !CitroPopupScope.of(context))`；`_AiChatSheet.build` 用它包住整块面板。其余弹窗（对话框、底部操作面板）照旧实心。
6. **CiCi 输入栏发送钮与语音钮互换**（`widgets/cici_composer.dart`）：左 44 图片圆钮 | 中间玻璃胶囊（文本 + 胶囊内 36 语音圆钮，和 iMessage 一样贴在输入框里）| 右 44 发送圆钮（有字才点亮）。语音模式「按住 说话」仍在胶囊里。
7. **底部导航整条收起**（`widgets/tab_bar.dart`）：根因是上游 `liquid_glass_easy-5.2.0` 的 `visibility` 只在 `_buildPlainBar`（纯胶囊分支）生效，真机 Impeller 走的 `_glassPillBar` 完全忽略它 —— 之前只有我自己收放的 CiCi 入口会隐藏。现在不再给上游传 `visibility`，整条胶囊用 `AnimatedSlide(offset: visible ? zero : (0, .25))` 自己滑出屏幕（平移不新建合成层，玻璃读背景不受影响）；CiCi 入口照旧单独收放。
8. 验证：`flutter analyze` 无 error/warning（30 条既有 info）；`flutter test --update-goldens` 587 全过；构建 3.9.17（versionCode 3917）。

## 28. 第二十轮（4.0.0）：横屏首页「今日卡面」区、卡片起点齐平、去掉多余面板框

1. **横屏首页左侧新增「今日卡面」区**（`pages/home_page.dart` 的 `_HomeCardFace`）：`_splitBody` 的左栏不再只是背景，而是一块 3:4 的卡面展示 —— 由 `AppState.ensureTodayCard()` 取当天卡面（云端口径优先，离线按本地目录抽一张），`CardFaceImage` 铺满整块，底部压一条黑渐变信息带（「今日卡面」/ 类别名 / 「已收集 10 / 111 · 轻点翻看」）；点一下走 `showCardCollection` 进卡面收藏。没抽到或还没加载完时给同色占位与细环进度，不撑破布局。
2. **卡面区与卡片区各占一半**：`half = max(160, (可用宽 − 2×16 − 14) / 2)`，左栏（问候语 + 卡面）与右栏（卡片滚动区）都取 `half` 宽，中间留 14 的呼吸缝；卡面本体再按 `min(可用宽, 可用高×3/4)` 取 3:4 等比、顶部对齐，窗口缩放时不跳。卡片栅格仍按每格约 65 在 compact6 / wide12 之间挑列数。
3. **卡片起点上抬到与问候语齐平**：问候语从「整幅宽 + 贴底」改为收进左栏顶部（`_HomeHeader` 新增 `fill`，横屏传 `false` 去掉 `Spacer`，按内容高度自然排布）；右栏卡片滚动区从内容区顶部起算，第一排卡片与问候语同一水平线，首屏多露一排卡。
4. **去掉卡片区多余的一层框**：`_cardsPanelWidget` 新增 `panel` 开关，横屏传 `false` 后不再套 `_CardsPanel`（顶部圆角裁切 + 8% 深色罩面）。背景已经整幅铺满，卡片直接浮在背景上，第二个框只会让右侧看起来像嵌了一块板。
5. 验证：`flutter analyze` 无 error/warning（30 条既有 info）；`flutter test --update-goldens` 全过（横屏黄金图随之刷新）；Web 构建后在 1239×891 宽窗实测左栏卡面 + 右栏齐平卡片。
