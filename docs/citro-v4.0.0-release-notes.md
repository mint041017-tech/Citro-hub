# Citro v4.0.0 发版说明

- 版本：`4.0.0+4000`（`flutter/pubspec.yaml` 是唯一版本源）
- 日期：2026-12-11
- 上一版：3.9.5（Windows / 下载站）、3.9.17（Android 内测）

## 本版内容

1. **全站 iOS 27 液态玻璃**：按钮、开关、滑块、下拉选择框统一成液态玻璃；以透明玻璃为主，强调色用着色玻璃。所有弹窗压暗并模糊背景。
2. **底部导航**：向下滚动自动收起、向上滚动出现；镜片主动抬起；开启「减弱动态效果」时不错位。
3. **横屏首页改版**：背景整幅铺满；左栏新增「今日卡面」区（当天抽到的卡面铺满，底部写类别与收集进度，点一下进卡面收藏）；卡面区与卡片区宽度各占一半；卡片起点与问候语齐平，去掉多余的面板框。
4. **卡片**：首页卡与社区动态卡统一成同一块玻璃，可点卡片带按压倾斜；社区卡片不倾斜，点赞 / 评论按钮放大。
5. **CiCi 页**：输入栏与右上角三枚按钮改为液态玻璃，语音收进输入框、发送在右侧；页面背景磨砂半透明。
6. **自定义背景**：修复大片显示错误，自定义图按暗部 / 亮部自适应罩面。
7. **性能（主要 Android）**：滚动时卡片不再带透视矩阵；玻璃按钮去掉逐帧重算的模糊阴影；卡片阴影减为一层；横屏背景与卡面图各自单独成层，下拉回弹只重新合成缓存图层；设置页每个分组单独成层。

## 各端产物

| 端 | 产物 | 位置 |
| --- | --- | --- |
| Android（arm64-v8a） | `Citro-v4.0.0-release.apk` + `update.json` | `APK/` → OBS `APK/` → GitHub Release |
| Windows x64 | 由 GitHub `windows-latest` 构建便携版与 Inno Setup 安装包，已上传 Release（`Citro-v4.0.0-win64-setup.exe` + `update.json`） | GitHub Release v4.0.0 / Actions artifacts |
| Web | `Citro-web-4.0.0.zip` + `latest.json` | `web/` → OBS `web/` → GitHub Release |
| 下载站 | `Citro-downloads-4.0.0.zip` + `downloads.json` | `download-site/`、`web/` → OBS `web/` 与站点根 → GitHub Release |
| iOS / iPadOS | 由 tag `v4.0.0` 触发 TestFlight CI 生成 IPA | GitHub Actions |

签名证书 SHA-256（Android，与历史版本一致，可覆盖升级）：
`ca153bfe2517f2520fb600afb727fd4f08136cd721fa66eea9d2f2cc0ed7f656`

## iOS 预打包清单

本机为 Windows，无法产出 IPA；预打包指「把 iOS 这一版准备到只差 Mac 出包」的状态。

- [x] `pubspec.yaml` 为 `4.0.0+4000`；`Info.plist` 的 `CFBundleShortVersionString` / `CFBundleVersion` 读 `FLUTTER_BUILD_NAME` / `FLUTTER_BUILD_NUMBER`
- [x] `ios/build_ipa.sh` 存在，读取 pubspec 版本后执行 `flutter build ipa --release --export-method app-store`
- [x] Bundle Identifier `com.chimu.crew`，TimerWidget `com.chimu.crew.TimerWidget`
- [x] `ITSAppUsesNonExemptEncryption=false`（出口合规自动回答）
- [x] 代码通过 `flutter analyze`（无 error / warning）与 `flutter test`（587 项全过）
- [x] CI 校验脚本 `test_ci_release_metadata.py` 通过（tag 名 = `v4.0.0`，HEAD 为 origin/main 祖先）
- [x] 推送 `main` 并打 tag `v4.0.0`，触发 `.github/workflows/ios-testflight.yml`
- [ ] CI 出包后到 App Store Connect → TestFlight 内部测试，验证登录、社区、CiCi、通知、iPad 布局、深色模式
- [ ] 确认无误后提交 App Store 审核

## 发版结果

- 代码：`main` 已推到 `01c5fa8`（合并了远端 3.9.5 提交，冲突的 4 个元数据文件取 4.0.0 版本；3.9.5 的三处代码修复——食谱卡 76px 行高、浅色玻璃压灰、横屏近白底垫淡背景——在 4.0.0 树里已存在）。
- 标签与 Release：`v4.0.0`，Release「Citro 4.0.0 · 液态玻璃」已发布，附件 APK / Web zip / 下载站 zip 三个。
- OBS：`APK/update.json`、`web/latest.json`、`web/downloads.json`、站点根 `index.html`，以及 `exe/update.json` + `Citro-v4.0.0-win64-setup.exe` 均为 4.0.0（Windows 安装包由 CI 直接上传，详见下方）。
- 站点覆盖：`chimu-claw.xyz` 与 `dl.chimu-claw.xyz` 都已由本机用 `~/.ssh/citro_deploy` 直接覆盖（详见下方「公网站点覆盖」）。

## 公网站点覆盖（2026-12-11 22:00–22:06）

**根因（Web 端为何不像 4.0.0）**：`/www/wwwroot/chimu-claw.xyz` 里的 `main.dart.js` 早已是 4.0.0（5887327 B），但 nginx 开了 `gzip_static`，而旁边那份 `main.dart.js.gz` 是 12-01 留下的 3.9.x 旧文件（解压 5689515 B、sha256 `05fa9bf1…`）。浏览器请求 `/main.dart.js` 时 nginx 直接返回旧 `.gz`，所以站点实际跑的一直是上一版 JS，而 `index.html` 看起来又是新的。

- 重编：`flutter/tool/build_web.sh`（Flutter 3.50.1）从 `85c4189` 重新构建，`main.dart.js` 5887333 B、sha256 `6933cc0c…`，`main.dart.js.gz`/`flutter_bootstrap.js.gz`/分片 `.gz` 全部同步重做（build_web.sh 的 gzip 段落；本次还额外补压了 9 个时间戳落后于源文件的 `.gz`）。
- 部署：整包 tar → `/www/wwwroot/chimu-claw.xyz`，`assets/`、`canvaskit/`、`icons/` 整目录换新（旧目录备份后删除），根级文件逐个覆盖，并按新构建清单删掉不再引用的 `main.dart.js_*.part.js(.gz)`；线上 63 个分片与本地一致，`main.dart.js` 与 `main.dart.js.gz` 解压后哈希相同。
- 下载站：`download-site/index.html` 的 Windows 按钮从 `v3.9.5` 改指 `exe/Citro-v4.0.0-win64-setup.exe`（CI 已上传，41894798 B、sha256 `3750d89e…`），版本徽标与更新日志改为「Web 版与 Windows 安装包均已同步到 4.0.0」；`node build.mjs` + `pack_downloads_4.0.0.py` 重打整包后覆盖 `/www/wwwroot/dl.chimu-claw.xyz`。
- 清单/附件同步：OBS `web/Citro-web-4.0.0.zip`（49594409 B、sha256 `476d33cc…`、build_id `3dbd0e8d…`）+ `web/latest.json`、`web/Citro-downloads-4.0.0.zip`（1089694 B、sha256 `713464b8…`）+ `web/downloads.json`、站点根 `index.html`/`app.js`/`styles.css`/`manifest.webmanifest`；服务器根目录的 `Citro-web-4.0.0.zip` 与 GitHub Release `v4.0.0` 的两个 zip 附件一并换成新构建（`gh release upload --clobber`）。
- 验证：`https://chimu-claw.xyz/main.dart.js` 线上 sha256 = `6933cc0c…`（与本地构建一致）；`https://dl.chimu-claw.xyz/` 200、`index.html` 19704 B、Windows 按钮指向 v4.0.0。

## 构建修复（2026-12-11 晚）

首轮 CI 两端均失败，根因相同：`3140b92`（4.0.0 发布提交）在 `flutter/lib/widgets/card_morph.dart:126` 使用了 `CitroPopupScope`，但漏了 `import '../theme/glass.dart'`。本机 Android 与本地 Windows 构建发生在该提交之前，所以当时没暴露；GitHub 上从最终源码编译的 Windows 包与 iOS archive 都报 `Method not found: 'CitroPopupScope'`。

- `084456d`：补上缺失 import。`flutter analyze --no-pub` 30 条既有 info、无 error/warning；`flutter test --no-pub` 587 项全过。
- `ad5097e`：修正 `windows-build.yml` 手动 dispatch 时把产物传到名为 `main` 的 Release 的问题（改为按 pubspec 版本拼 `v4.0.0`）。
- Windows 第二轮（`48783095241`）暴露另一个独立问题：GitHub `windows-latest` 的 MSVC 14.52（VS 18）把 `<experimental/coroutine>` 标为 deprecated，而 `flutter_inappwebview_windows` 仍在使用，导致 `error C2338: error STL1011` 编译失败。`5c726d0` 在 `flutter/tool/build_windows.js` 的 flutter build 编译环境里注入 `/D_SILENCE_EXPERIMENTAL_COROUTINE_DEPRECATION_WARNINGS`（微软给出的临时抑制开关），本地与 CI 一并生效。
- `587c873`：让 `Upload to Release` 步骤在手动 dispatch 时也执行（原来只在 tag push 时执行），这样手动触发的 Windows 构建会直接发布到版本 Release。
- `c37ae23`：新增 `Upload to OBS` 步骤，用 `devtools/upload-obs.mjs` 把安装包与 `update.json` 上传到 OBS `exe/` 目录（该桶公开写，不需要 AK/SK），使应用内 Windows 更新能发现 4.0.0。
- 最终结果：Windows package `48784874223`（构建成功）、`48789962503`（构建并上传 Release 成功）、`48794150137`（构建并同步 Release + OBS 成功，OBS `exe/update.json` 与安装包已验证为 4.0.0）；iOS TestFlight `48783105313` 全绿，其中 `Upload to TestFlight` 成功，TestFlight build 36 已提交。

## 验证

- `flutter analyze`：30 条既有 info，无 error / warning。
- `flutter test --update-goldens`：587 项全过，黄金图已按本版界面刷新。
- Web：1239×891 宽窗实测横屏首页（左栏卡面、右栏卡片顶端与问候语齐平）。
- Android 无连接设备，性能改动为代码层面（减少逐帧重绘与阴影计算），未做真机帧率实测。
