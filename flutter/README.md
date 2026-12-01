# Citro · Flutter 原生版（v1.9.5）

Chimu Crew 的 Web / Android / iOS / Windows 客户端。页面与游戏均用 Flutter Widget 原生实现，
视觉按站点 393×852 手账 UI 逐页对齐；Web 的「极限刹车」使用 Flutter 3D 场景，
Android / iOS / Windows 使用内嵌 WebView（Windows 为 WebView2）。

## 功能

- 首页：账号 / 打卡、实时时钟、天气、食谱入口、摸鱼日历、农历日历、今日星象、每日一言
- 游戏：2048、记忆卡牌、数独、数织、数字华容道、贪吃蛇、羊了个羊、跳一跳、淘气小球、极限刹车、成语接龙、飞花令，含成绩榜与「正在玩」在线面板
- 社区：登录/注册、发帖（图文/语音/匿名）、点赞/抱抱/评论回复、收件箱、搜索与筛选
- 食谱日记：食谱库、广场、找菜、冰箱、购物清单、今天吃什么、分步编辑 / 计时 / 下厨日记
- 星象：每日运势、幸运指数与 AI 星语；抽签、灵敏度换算、我的、笔记、资料修改、深浅主题
- 「资源库」：Mod / 工具 / 外设驱动聚合页（iPad 从游戏页底部入口进入；Windows 侧栏/底栏直接进入）
- Windows 桌面端：iPad 同款界面与动效、无边框自绘标题栏、单实例、多比例布局、全站搜索、应用内更新

## 构建

```bash
# 中文路径推荐先映射到 ASCII 盘符
subst X: "C:\网站web\Citro"
cd X:\flutter
node build.js release
```

产物：`../APK/Citro-v1.9.5-release.apk`（versionCode 1905 / versionName 1.9.5，签名与 v1.1.1 相同，可覆盖升级）。
Android 与 iOS 构建脚本通过 `APP_VERSION` 设置应用版本并使用常规 Flutter 构建参数；无需读取本地 key 文件或嵌入 AI provider key。

Windows 构建需要 VS 2022 Build Tools（C++ 工作负载）、NuGet CLI 与 Inno Setup 6：

```powershell
# 在 flutter/ 目录
node tool/build_windows.js
# ../WIN/Citro-v1.9.5-win64/            便携版
# ../exe/Citro-v1.9.5-win64-setup.exe   用户级安装包
# ../exe/update.json                    应用内更新清单（含 SHA-256）
```

## Web

```bash
flutter run -d web-server --web-hostname=127.0.0.1 --web-port=8019
bash tool/build_web.sh
```

Release 产物为 `build/web/`。桌面宽屏使用侧栏，窄屏使用底部导航；PWA manifest、启动加载页与 Citro 图标位于 `web/`。发布请使用 `tool/build_web.sh`：它固定本地 CanvasKit、删除未使用的 Skwasm/Wimp/WebParagraph 资源并生成 gzip 预压缩文件。Nginx 参考 `../docs/nginx-citro-web.conf` 开启 `gzip_static` 与缓存。

- 浏览器定位需要 HTTPS 或 localhost；拒绝授权后继续使用默认城市天气。
- Web 录音使用浏览器 Opus/WebM，图片选择、语音播放与截图分享使用浏览器能力。
- Web 不包含 Android 应用内更新；浏览器通知需要用户手动授权。
- AI 统一使用 `glm-5.3-flash`、启用 thinking 和 low reasoning effort，浏览器只访问同源 `/trashapi/api/ai`，密钥仅由 Node 服务从 `GLM_API_KEY` 读取。CiCi 对话使用 SSE 流式输出；运势、成语和飞花令等单次判断使用非流式响应。

## 应用内更新（Android）

- App 启动 3 秒后静默检查，只对高于当前 `versionCode` 的版本弹窗；「我的 → 关于 → 检查更新」可手动检查，支持下载进度、取消、跳过此版本和失败重试。
- 版本源：`https://obs.chimu-claw.xyz/APK/update.json`。该文件不存在时回退读取同一 OBS 的 `APK/` 对象列表，所以只上传新 APK 也能被发现。
- `node build.js release` 会生成 `../APK/update.json`，**请和 APK 一起上传**。更新说明每条一行写在 `flutter/update_notes.txt`（可选）；需要强制更新时在生成的 JSON 里把 `force` 改为 `true`。
- 下载完成后通过 FileProvider 拉起系统安装器；Android 8+ 首次需在系统设置中允许 Citro 安装未知应用。

## 应用内更新（Windows）

- 版本源：`https://obs.chimu-claw.xyz/exe/update.json`；`node tool/build_windows.js` 会生成 `../exe/update.json`，与安装包一起上传。
- 应用下载到临时目录后校验 `size` 与 SHA-256，再以 PowerShell 启动 Inno Setup；确认安装器已启动后应用退出，Setup 静默安装并自动拉起新版本。
- 安装包按用户级安装到 `%LOCALAPPDATA%\Programs\Citro`，无需管理员；便携版触发更新时会更新到该目录。
- 未配置代码签名，SmartScreen 可能提示未知发布者；正式分发建议接入 SignTool。
- 详细构建、发布与验证记录见根目录 [`README.md`](../README.md#windows-构建)。

## iOS / IPA

`ios/` 工程已生成并完成非 Mac 配置：Bundle ID `com.chimu.crew`、iPhone 竖屏 + iPad 横竖屏、
定位/麦克风/相机/相册权限文案、通知前台展示、120Hz ProMotion 开关、App 图标、
启动屏、`PrivacyInfo.xcprivacy`、CocoaPods Podfile，以及基于 geolocator/geocoding 的 iOS 定位实现。
首页/游戏/社区/我的/游戏页已加入 iPad 宽屏最大宽度与居中约束，iPad 上保持手机比例的内容区。

最终 IPA 必须在 macOS + Xcode 上签名构建，剩余步骤见
[`../docs/ios-mac-checklist.md`](../docs/ios-mac-checklist.md)。快捷构建脚本：
`bash ios/build_ipa.sh`（需先设置 Team 与 CocoaPods；AI provider key 只配置在 Node 服务端，不属于客户端构建配置）。

- 后端：`https://chimu-claw.xyz/trashapi`（`lib/services/api.dart`）
- 包名 / Bundle ID：`com.chimu.crew`；Android minSdk 24 / targetSdk 36；iOS 15.0+
- 字体子集：Kalam / ZCOOL KuaiLe / Caveat / Noto Sans SC（`assets/fonts`，按代码字符集裁剪）
- 测试：`flutter test`（583 个用例，含 golden 像素回归，goldens 在 `test/*/goldens/`）

## Flutter / Android 工具链（3.50.1）

- SDK：Flutter 3.50.1 stable（Dart 3.14.0）；Android 侧 Gradle 9.5.0、AGP 9.3.1、Kotlin 2.4.20。
- 3.50 起 `package:flutter/material.dart` 与 `cupertino.dart` 迁出 SDK，改用 `material_ui` / `cupertino_ui` 包（已在 `pubspec.yaml` 声明）。本地化 delegate 也随之一分为三：`GlobalMaterialLocalizations` 来自 material_ui，`GlobalCupertinoLocalizations` 来自 cupertino_ui，`GlobalWidgetsLocalizations` 仍来自 flutter_localizations（见 `lib/main.dart`）。
- AGP 9 会拒绝若干老插件的构建脚本（`proguard-android.txt`、`lintOptions`、条件性 apply kotlin 插件）。`node build.js` 构建前会自动跑 `tool/patch_android_plugins.mjs`，对 pub 缓存里的插件 `android/build.gradle` 做幂等改写：不改插件代码、不改版本号。直接 `flutter build apk` 而不经过 `build.js` 时，需要先手动执行一次该脚本。
- `android/gradle.properties` 显式保持 `android.builtInKotlin=false`：老插件靠 `kotlin-android` 插件编译，与 AGP 9 内置 Kotlin 互斥。
- golden 已按 3.50 引擎重生成（文字度量与玻璃阴影有 1~2px 级差异，视觉抽查无异常）。后续引擎升级若再动文字度量，用 `flutter test --update-goldens` 重跑并人工抽查。

### 插件升级（消除 Kotlin Gradle Plugin 告警）

3.50 起会警告「apply kotlin-android 的插件将来构建失败」。已把四个告警插件升到不带该写法的版本，`flutter build apk` 不再打印该告警：

| 插件 | 旧 | 新 | 迁移点 |
| --- | --- | --- | --- |
| package_info_plus | 9.0.1 | 10.2.2 | `PackageInfo.fromPlatform()` 不变，直接升 |
| share_plus | 10.1.4 | 13.3.1 | `Share.shareXFiles(files, text:, fileNameOverrides:, sharePositionOrigin:)` → `SharePlus.instance.share(ShareParams(files:, text:, fileNameOverrides:, sharePositionOrigin:))`（`lib/checkin/checkin_poster.dart`、`lib/kei/kei_page.dart`、`lib/mbti/mbti_page.dart`、`lib/pages/play_page.dart`） |
| file_picker | 11.0.3 | 13.4.1 | `pickFiles` 返回 `List<PlatformFile>`（非空、无 `withData`/`allowMultiple`），改 `pickFile`/`pickFiles` + `await file.readAsBytes()`（`lib/tingyu/tingyu_controller_native.dart`）；`saveFile` 返回 `Uri?` 且 `type`/`allowedExtensions` 已无效（`lib/checkin/checkin_poster.dart`） |
| mobile_scanner | 5.2.3 | 7.5.0 | `errorBuilder` 从三参 `(context, error, child)` 改两参 `(context, error)`（`lib/overlays/scan_modal.dart`）；`MobileScannerState`/`ValueListenableBuilder` 用法不变 |

`mobile_scanner 7` 要求 Android `minSdk 23`、`compileSdk 36`（本项目 Flutter 3.50 默认 `minSdk 24`、`compileSdk 36`，满足）。升级后 `tool/patch_android_plugins.mjs` 幂等执行结果为「无需改动」——脚本保留作兜底（未来新增老插件仍会命中），不再需要改任何插件的 `build.gradle`。

### 3.50 新特性评估（暂不采用）

- **HCPP 平台视图**（Android 14+ / API 34 且支持 Vulkan 才启用，否则自动回退）：能让内嵌 WebView 少一层纹理拷贝，但收益只在高端机型、且要在 WebView 宿主侧改平台视图配置，风险/收益比暂不划算。
- **桌面多窗口 API**（`RegularWindow`→`Window`、`shrinkWrap` 取代 `sizedToContent`）：项目未用多窗口，等真正需要时按新名称写。
- **Flutter GPU 2D texture array**：液态玻璃/精灵批渲染可省 draw call，但现有 `liquid_glass_renderer` 1.0.0-dev.3 未暴露该能力，需跟进上游再评估。
- **material_ui / cupertino_ui 迁移**已在本次升级完成（见上文）。


