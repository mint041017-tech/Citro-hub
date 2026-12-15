# Citro 4.1.1216

- 版本：`4.1.1216+5316`
- 变更：
  - 全站域名切换到 `citro.cn`，后端、图片与下载资源整体迁移到 Cloudflare（Workers + D1 + R2）。
  - 修复 Android 小游戏（井字棋 / Othello 等）点击无响应（`MimicrySurface` 误吞指针）。
  - 接入 APNs 原生推送（后台 / 关闭应用可收；应用内仍不重复弹横幅）。
  - 液态玻璃性能优化（底部导航与 CiCi 入口共用一次背景采样；按钮与卡片复用玻璃配置和形状对象；观感不变）。
  - 保留 4.0.0 以来的全部修复（井字棋棋盘、Sudoku 任务页、封面裁切、Windows 更新等）。

## 构建产物

- Android：`Citro-v4.1.1216-release.apk`
- Windows 安装包：`Citro-v4.1.1216-win64-setup.exe`
- Web：`Citro-web-4.1.1216.zip`
- 下载站：`Citro-downloads-4.1.1216.zip`
- 版本清单：`update.json`

## iOS

推送 `main` 与 tag `v4.1.1216` 后由 `.github/workflows/ios-testflight.yml` 自动构建并上传 TestFlight（`4.1.1216+5316`）。
