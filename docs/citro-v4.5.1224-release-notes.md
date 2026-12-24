# Citro 4.5.1224

- 版本：`4.5.1224+5724`
- 变更：
  - 冬日活动大厅：首页卡片调整保留唯一「活动卡片」，点击进入活动大厅，以两张独立活动卡片分别进入「共享圣诞树」（全站上传照片装饰同一棵树、云端实时同步）与「圣诞手札」（原圣诞贺卡，五款冬日纸雕封面、定制祝福与云端分享，App 内自动同步 Citro 登录态）；活动清单 `current.json` 与首次进入指引弹窗 `notice.json` 均支持云端热更新。
  - 新游戏「极夜拾光」（`winter`）：冬日 3D 小游戏接入游戏中心与 `winter` 云端分模式排行榜，优化人物 / 场景 / 雪人建模、实体碰撞与流畅度。
  - 冬日氛围：仅在四个主 Tab 展示无拖尾飘雪与贴合圆角的渐进累积积雪，摇晃手机（Android 传感器 / iOS CoreMotion / Web 运动事件）可抖落积雪；Tab 栏与二级页面不积雪、不飘雪。
  - 首页卡片与权限精简：移除天气卡片（同步删除天气服务与定位权限），心情卡移至原天气位，食谱日记卡改为与听隅同尺寸移至原心情位；视野 Live 下线，卡片收藏移至原视野 Live 位置。
  - iOS 预打包：版本、Info.plist 权限清理（无定位用途文案）、CoreMotion 摇晃桥接与构建配置已核对；IPA 由 macOS TestFlight CI 按 tag 构建上传。

## 构建产物

- Android：`Citro-v4.5.1224-release.apk`
- Windows 安装包：`Citro-v4.5.1224-win64-setup.exe`
- Web：`Citro-web-4.5.1224.zip`
- 下载站：`Citro-downloads-4.5.1224.zip`

## iOS

推送 `main` 与 tag `v4.5.1224` 后由 `.github/workflows/ios-testflight.yml` 自动构建并上传 TestFlight（`4.5.1224+5724`，构建号按 TestFlight 已有构建自增）。
