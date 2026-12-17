# Citro Rust 后端部署上线

> 目标：把 `server-rust/` 编出的单个二进制 `citro-api` 部署到现有宝塔服务器，**替换 Node 版 `trash.js`**，Nginx、前端、App 都不用改。
> 前置认知：Rust 版与 Node 版读写**同一套 `data/*.json` + 上传目录**，所以切换是「换进程」而不是「迁数据」，随时可以切回 Node。

## 0. 上线后的拓扑

```
浏览器 / App
   │  https://citro.cn/trashapi/...
   ▼
Nginx（docs/nginx/citro.cn.conf，现有配置不改）
   │  location ^~ /trashapi  →  proxy_pass http://127.0.0.1:10003
   ▼
citro-api（systemd，用户 www，单进程多线程）
   ├─ /www/wwwroot/trash/data/          用户、帖子、会话、食谱……（沿用 Node 的目录）
   └─ ../zodiac-ai/astro.py              星象引擎（沿用 Node 的查找规则）
```

只有一个硬约束：**Node 与 Rust 不能同时运行**，两边都会整份重写 JSON，会互相覆盖。

---

## 0.5 一键脚本（推荐，宝塔环境专用）

[`deploy/bt-deploy.sh`](../deploy/bt-deploy.sh) 把下面第 1–6 节串成了一条命令，并且**失败会自动回滚**：

```bash
# 在服务器上以 root 执行（把源码或 Linux 二进制先传上去）
bash deploy/bt-deploy.sh --source /root/Citro-NEXT/server-rust   # 服务器上编译
# 或
bash deploy/bt-deploy.sh --binary /root/citro-api                # 用现成的 Linux 二进制
```

它会依次：检查环境（root / www 用户 / data 目录 / 10003 端口 / Node 的守护方式：systemd
`chimu-trash.service` 或 pm2 进程 `trash`）→ 备份 data → 编译或安装二进制（旧版留作
`citro-api.prev`）→ 写 `/etc/citro-api.env`（会从 `config.local.json` 继承第三方 key，并把
`www` 读不到的 APNs 私钥复制到 `/etc/citro-api/apns.p8`）与 systemd 单元 → 用 **data 副本**
在 10004 端口冒烟 → 停掉 Node → 启服务 → 健康检查，**失败则自动 `systemctl stop` 并把 Node 拉回来**。

常用开关：`--no-cutover`（只安装+冒烟，不动线上）、`--node-dir`、`--data-dir`、`--port`、`--yes`。
装完记得编辑 `/etc/citro-api.env` 填 `GLM_API_KEY` 等，然后 `systemctl restart citro-api`。

> 脚本不写线上 data、不删 Node、不改 Nginx；想手工控制每一步就按下面的 1–6 节走。

---

## 1. 构建二进制

服务器是 Linux，推荐**直接在服务器上构建**（glibc 版本天然匹配，产物体积约 7 MB）。

### 方式 A：服务器上构建（推荐）

```bash
# 一次性：装 Rust 与链接器
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
source "$HOME/.cargo/env"
# Debian/Ubuntu: apt install -y build-essential；CentOS: yum install -y gcc
gcc --version

# 把源码放到服务器（任选其一）
git clone <你的仓库> /opt/citro-src          # 有远程仓库时
# 或在本地执行：rsync -av --exclude target server-rust/ root@server:/opt/citro-src/server-rust/

cd /opt/citro-src/server-rust
cargo build --release --locked
ls -lh target/release/citro-api
```

### 方式 B：用 CI 产物

在 GitHub Actions（ubuntu-latest）里 `cargo build --release`，下载 artifact。
注意 runner 的 glibc 较新（2.35+），**服务器必须是 Ubuntu 22.04+ / Debian 12+**，否则会报
`version 'GLIBC_2.34' not found`。老系统请用方式 A。

### 方式 C：Windows 交叉编译

不推荐。需要 Linux 链接器与目标 glibc（`cargo zigbuild` / `cross`），配错时错误极难排查；
真要用就在 Docker 里 `cross build --release --target x86_64-unknown-linux-gnu`。

---

## 2. 放置文件

```bash
sudo mkdir -p /www/wwwroot/citro-api
sudo install -m 755 -o root -g root target/release/citro-api /www/wwwroot/citro-api/citro-api
```

数据目录**不要动**，继续用 `/www/wwwroot/trash/data`（Node 版一直在写的那份）。

---

## 3. 配置密钥与运行参数

复制仓库里的模板：

```bash
sudo install -m 600 -o root -g www deploy/citro-api.env.example /etc/citro-api.env
sudo vi /etc/citro-api.env        # 填 SHOWAPI_KEY / GLM_API_KEY 等
```

完整字段见 [`deploy/citro-api.env.example`](../deploy/citro-api.env.example)，关键几项：

| 变量 | 说明 | 不配置时 |
| --- | --- | --- |
| `PORT` / `HOST` | 保持 `10003` / `127.0.0.1`，Nginx 无需改 | 默认即此值 |
| `DATA_DIR` | `/www/wwwroot/trash/data` | 可执行文件旁的 `data/`，或当前目录 `data/` |
| `RUST_LOG` | `info`（默认）；排查时 `citro_api=debug,cici=debug` | 默认 `info` |
| `SHOWAPI_KEY` | 星座运势 | 运势接口 503 |
| `GLM_API_KEY` | AI、ASR、CiCi 机器人 | AI 503、CiCi 静默关闭 |
| `APNS_*` | iOS 推送投递 | 静默空操作，收件箱接口仍可用 |
| `ASTRO_SCRIPT` / `ASTRO_PY` / `ZODIAC_AI_JSON` | 星象引擎路径 | 按 Node 同款候选表自动查找 |

也可以完全不建 env 文件，直接复用 Node 的 `/www/wwwroot/trash/config.local.json`：服务的工作目录是
`/www/wwwroot/trash`，启动时会自动读到它（键名与 Node 完全一致）。
含密钥的文件权限建议 `chown www:www && chmod 640`。

### 3.1 使用 MySQL 存储文档（可选，宝塔新建数据库）

默认模式继续读写 `DATA_DIR/*.json`，与原 Node 版完全兼容。2026-12-17 起也支持把全部 JSON 文档存进
MySQL/MariaDB，只需在宝塔面板「数据库」新建一个库（或在服务器执行
`btcli database add citro --user citro --password <密码> --encoding utf8mb4 --address 127.0.0.1`），
然后在 `/etc/citro-api.env` 增加一行：

```bash
CITRO_DB_URL=mysql://citro:<密码>@127.0.0.1:3306/citro
```

- 配置后 `citro-api` 启动日志出现 `document store backend: mysql (docs table)`；所有 19 份文档
  （users / posts / sessions / cook / zodiac-* 等）存于 `docs(name VARCHAR(64) PRIMARY KEY, body LONGTEXT, updated_at BIGINT)`，
  `body` 是与 JSON 文件同形的完整文档；图片、语音上传仍落在 `DATA_DIR/{avatars,postimgs,cookimgs,voices}`。
- 首次切库：先备份 `DATA_DIR` → 停 `citro-api` → 用 `C:\webflu\citro-cf-migration\import_docs.py`
  （`python3 import_docs.py <data_dir> <db_user> <db_pass> <db_name> /usr/bin/mysql 127.0.0.1 3306`）
  把现有 `*.json` 导入 `docs` 表 → 写 `CITRO_DB_URL` → 启动并核对日志与 `/trashapi/` 的帖子/用户数。
- 删除 `CITRO_DB_URL` 即回到文件模式；两种模式不要同时写同一份数据，避免互相覆盖。

---

## 4. 安装 systemd 服务

```bash
sudo cp deploy/citro-api.service /etc/systemd/system/citro-api.service
sudo systemctl daemon-reload
```

服务单元要点（完整内容见 [`deploy/citro-api.service`](../deploy/citro-api.service)）：

- `User=www`、`WorkingDirectory=/www/wwwroot/trash` —— 与 Node 的运行身份、目录一致；
- `EnvironmentFile=/etc/citro-api.env`；
- `Restart=always`，`KillSignal=SIGTERM` —— 二进制已实现优雅退出，正在写的 JSON 会写完再退；
- `ProtectSystem=strict` + `ReadWritePaths=/www/wwwroot/trash/data` —— 除数据目录外全盘只读；
  如果 `astro.py` 需要在自己目录写缓存，把 `/www/zodiac-ai` 追加进 `ReadWritePaths`。

先别启动，下一步先做一次**不影响线上**的冒烟。

---

## 5. 上线前冒烟（用数据副本，不碰线上）

```bash
sudo mkdir -p /www/citro-smoke
sudo rm -rf /www/citro-smoke/data && sudo cp -a /www/wwwroot/trash/data /www/citro-smoke/data
sudo -u www env PORT=10004 HOST=127.0.0.1 DATA_DIR=/www/citro-smoke/data \
  /www/wwwroot/citro-api/citro-api &

curl -s http://127.0.0.1:10004/ ; echo
# {"ok":true,"name":"chimu-api","date":"2026-11-30","posts":N,"users":N}

curl -s http://127.0.0.1:10004/api/checkin/stats | head -c 200; echo
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:10004/api/img/avatars/cici.jpg
kill %1
```

再用浏览器/App 指向 10004（改 Nginx 临时 upstream 或用 `curl` 模拟登录）验证登录与发帖；
或直接看第 6 步切换后在线上验证，回滚只要几秒。

---

## 6. 正式切换（停机窗口约 5 秒）

```bash
# 1) 备份数据（非常重要）
sudo tar czf /www/backup/citro-data-$(date +%F-%H%M).tgz -C /www/wwwroot/trash data

# 2) 停 Node，释放 10003
#    本仓生产机是 systemd（chimu-trash.service）；若你的机器用 pm2，则换成
#    `pm2 stop trash && pm2 save`
systemctl stop chimu-trash.service

# 3) 启 Rust
sudo systemctl enable --now citro-api
sudo systemctl status citro-api --no-pager

# 4) 本机自检
curl -s http://127.0.0.1:10003/ ; echo

# 5) 公网自检
curl -s https://citro.cn/trashapi/api/auth/me ; echo
```

Nginx **不需要 reload**：`/trashapi` 仍反代 `127.0.0.1:10003`。

---

## 7. 上线检查清单

按顺序过一遍，任何一项失败都可以立即回滚（第 8 步）：

1. `GET /trashapi/` 返回的 `posts` / `users` 与切换前接近；
2. **老账号能登录**（密码哈希是同一套 scrypt 参数，无需重置）；
3. 发一条带图动态：图片落到 `data/postimgs/`，`/api/img/posts/<file>` 返回 200 且带 `ETag`；
4. 语音：`/api/voice/<file>` 带 `Range: bytes=0-99` 返回 **206**；
5. 头像上传后 `/api/img/avatars/<file>` 正常，旧头像文件被删；
6. `journalctl -u citro-api -f` 里能看到请求日志与 `[cici]` 相关记录（配了 `GLM_API_KEY` 时，
   发帖约几秒后 CiCi 会来评论）；
7. 配了 `APNS_*` 时：iOS 注册设备 → 另一个账号点赞 → 手机收到通知；日志里出现 `apns` 目标；
8. 星象：`/trashapi/api/astro/version` 正常，`/api/zodiac/ai` 能返回运势（依赖 `astro.py` 与
   `zodiac-ai.json` 路径，见第 3 步）；
9. 社区举报、注销账号、食谱、打卡、抽签各点一次；
10. 手机端（Capacitor / iOS WebView）登录一次，确认跨站 Cookie 正常（`SameSite=None; Secure`）。

---

## 8. 回滚（1 分钟内）

```bash
sudo systemctl stop citro-api
# 本仓生产机：systemctl start chimu-trash.service；pm2 机器：pm2 start trash && pm2 save
systemctl start chimu-trash.service
curl -s http://127.0.0.1:10003/ ; echo
```

数据无需转换：Rust 只按原格式读写，唯一变化是 `push-devices.json` 在 Linux 上权限变为 `0600`，
Node 读取不受影响。建议保留 Node 版与其 service/pm2 配置至少一周再清理。

---

## 9. 日常运维

| 事项 | 做法 |
| --- | --- |
| 升级 | 传新二进制 → `sudo systemctl restart citro-api`（中断 1–2 秒） |
| 看日志 | `journalctl -u citro-api -f`；按模块过滤 `journalctl -u citro-api -o cat | grep apns` |
| 备份 | `tar czf` 打包 `data/`；JSON 采用「临时文件 + rename」原子写，直接拷贝基本安全 |
| 健康检查 | 宝塔计划任务每分钟 `curl -fsS http://127.0.0.1:10003/ >/dev/null`，失败告警 |
| 资源 | 单进程多线程；所有 JSON 常驻内存，内存随帖子/会话增长，内置每小时会话清理、每 6 小时孤儿菜图清理 |
| 端口 | 10003 只监听 127.0.0.1，不要对公网开放；防火墙只放 80/443 |

---

## 10. 常见问题

| 现象 | 原因与处理 |
| --- | --- |
| `Address already in use` | Node 还占着 10003：`systemctl stop chimu-trash.service`（pm2 机器：`pm2 stop trash && pm2 delete trash`） |
| 写数据报 `Permission denied` | `sudo chown -R www:www /www/wwwroot/trash/data`；`push-devices.json` 必须是 `www` 可读（Node 以 root 运行时它是 `0600 root`，切换前要一并改属主） |
| 所有 AI 接口 503 `AI 服务暂未配置` | `GLM_API_KEY` 没进进程环境：`sudo tr '\0' '\n' < /proc/$(systemctl show -p MainPID --value citro-api)/environ | grep GLM`；也可以直接看 `/etc/citro-api.env` 路径是否拼错 |
| `没找到 astro.py。已在这些位置查找：…` | 设 `ASTRO_SCRIPT`/`ASTRO_PY`，或确认 `/www/zodiac-ai/astro.py` 存在 |
| `version 'GLIBC_2.34' not found` | 二进制在更新的系统上构建：改在服务器上 `cargo build --release` |
| 上传大图返回 413 | 帖子图上限 20 MB；Nginx 已配 `client_max_body_size 30m`，不要调小 |
| 日志中文乱码 | `LANG=C.UTF-8 journalctl -u citro-api -f` |
| 重启后 Node 又起来了 | `systemctl disable chimu-trash.service` 没执行；pm2 机器则是 `pm2 save` 没执行 |

---

## 11. 建议的上线节奏

1. 当天：第 5 步冒烟 + 第 6 步切换，观察 24 小时；
2. 一周内：保留 Node 可回滚，确认 CiCi、推送、星象、图片/语音都正常；
3. 之后：`systemctl disable chimu-trash.service`（已完成并删除 unit，2026-11-30）。服务器上的 `trash.js`/`apns.js`/`push-notifications.js`/历史 `.bak`/`trash.log` 已整体归档到 `/www/backup/node-backend-20261130-061320/`，`/www/wwwroot/trash` 现在只剩 `data/` 与 `config.local.json`；
4. 需要再改行为时：以本仓库 `server-rust/` 为准；Node 实现只保留在删除前快照 `..\_citro-dirty-20261130\trash\trash.js`（与线上一致）、git 历史 `9563294` 与服务器备份 `/www/backup/node-backend-20261130-061320/`。
