#!/usr/bin/env bash
# Citro Rust backend — one-shot deploy for a BT (宝塔) panel Linux server.
#
# Usage (as root on the server):
#   bash bt-deploy.sh --source /root/Citro-NEXT/server-rust        # build on the server
#   bash bt-deploy.sh --binary /root/citro-api                     # use a prebuilt Linux binary
#   bash bt-deploy.sh --source ... --no-cutover                    # install + smoke test only
#
# What it does, in order:
#   1. preflight (root, www user, data dir, port 10003 owner, Node service detection)
#   2. backup the live data dir to /www/backup
#   3. install (or build) the citro-api binary
#   4. install /etc/citro-api.env (only if missing) + systemd unit
#   5. smoke test on port 10004 against a COPY of the data dir
#   6. cut over: stop the Node service -> systemctl start citro-api -> health check
#      (automatic rollback to Node if the health check fails)
#
# It never writes to the live data dir, and it never deletes the Node install.
set -euo pipefail

APP_DIR="/www/wwwroot/citro-api"
NODE_DIR="/www/wwwroot/trash"
DATA_DIR=""
ENV_FILE="/etc/citro-api.env"
SERVICE="citro-api"
APP_PORT="10003"
SMOKE_PORT="10004"
SMOKE_DIR="/www/citro-smoke"
BINARY=""
SOURCE=""
CUTOVER=1
BACKUP=1
ASSUME_YES=0

log()  { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[!]\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[x]\033[0m %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --binary)     BINARY="${2:?}"; shift 2 ;;
    --source)     SOURCE="${2:?}"; shift 2 ;;
    --node-dir)   NODE_DIR="${2:?}"; shift 2 ;;
    --data-dir)   DATA_DIR="${2:?}"; shift 2 ;;
    --port)       APP_PORT="${2:?}"; shift 2 ;;
    --no-cutover) CUTOVER=0; shift ;;
    --no-backup)  BACKUP=0; shift ;;
    --yes|-y)     ASSUME_YES=1; shift ;;
    -h|--help)    sed -n '2,20p' "$0"; exit 0 ;;
    *)            die "unknown argument: $1" ;;
  esac
done

[ -z "$DATA_DIR" ] && DATA_DIR="$NODE_DIR/data"
[ -n "$BINARY" ] || [ -n "$SOURCE" ] || die "--source or --binary is required"

# ---------------------------------------------------------------- preflight
[ "$(id -u)" -eq 0 ] || die "run me as root (sudo -i)"
command -v systemctl >/dev/null || die "systemd not found"
id www >/dev/null 2>&1 || die "user 'www' not found (BT panel usually creates it)"
[ -d "$DATA_DIR" ] || die "data dir not found: $DATA_DIR (pass --data-dir)"
[ -d "$DATA_DIR/avatars" ] || warn "no avatars/ under $DATA_DIR — first boot will create it"
[ -d "$NODE_DIR" ] || warn "node dir not found: $NODE_DIR"

PM2="$(command -v pm2 2>/dev/null || true)"
if [ -z "$PM2" ]; then
  for candidate in /www/server/nodejs/*/bin/pm2 /root/.nvm/versions/node/*/bin/pm2; do
    [ -x "$candidate" ] && PM2="$candidate" && break
  done
fi

# Node 的守护方式：本仓生产机是 systemd（chimu-trash.service，root 运行），
# 老文档里是 pm2（进程名 trash）。两种都识别，切换时按实际存在的那个来。
NODE_UNIT=""
for candidate in chimu-trash.service trash.service citro-node.service; do
  if systemctl list-unit-files "$candidate" --no-legend 2>/dev/null | grep -q "$candidate"; then
    NODE_UNIT="$candidate"
    break
  fi
done

NODE_RUNNING=0
NODE_MANAGER=""
if [ -n "$NODE_UNIT" ] && systemctl is-active --quiet "$NODE_UNIT"; then
  NODE_RUNNING=1
  NODE_MANAGER="systemd:$NODE_UNIT"
  log "found Node backend under systemd ($NODE_UNIT)"
elif [ -n "$PM2" ] && "$PM2" describe trash >/dev/null 2>&1; then
  NODE_RUNNING=1
  NODE_MANAGER="pm2:trash"
  log "found Node backend under pm2 (process 'trash')"
else
  warn "no managed Node backend found (systemd/pm2) — assuming it is already stopped"
fi

stop_node() {
  case "$NODE_MANAGER" in
    systemd:*) systemctl stop "${NODE_MANAGER#systemd:}" ;;
    pm2:*)     "$PM2" stop trash >/dev/null ;;
  esac
}

start_node() {
  case "$NODE_MANAGER" in
    systemd:*) systemctl start "${NODE_MANAGER#systemd:}" ;;
    pm2:*)     "$PM2" start trash >/dev/null ;;
  esac
}

port_owner() {
  if command -v ss >/dev/null; then ss -ltnp "sport = :$1" 2>/dev/null | tail -n +2
  elif command -v netstat >/dev/null; then netstat -ltnp 2>/dev/null | grep ":$1 "
  fi
}
if [ -n "$(port_owner "$APP_PORT")" ] && [ "$NODE_RUNNING" -eq 0 ]; then
  warn "port $APP_PORT is already in use by something else:"
  port_owner "$APP_PORT" || true
  [ "$ASSUME_YES" -eq 1 ] || die "stop it first, or re-run with --yes if you know what it is"
fi

log "data dir : $DATA_DIR"
log "app dir  : $APP_DIR"
log "port     : $APP_PORT (smoke test on $SMOKE_PORT)"

# ---------------------------------------------------------------- backup
if [ "$BACKUP" -eq 1 ]; then
  mkdir -p /www/backup
  ARCHIVE="/www/backup/citro-data-$(date +%F-%H%M%S).tgz"
  log "backing up data -> $ARCHIVE"
  tar czf "$ARCHIVE" -C "$(dirname "$DATA_DIR")" "$(basename "$DATA_DIR")"
  log "backup size: $(du -h "$ARCHIVE" | cut -f1)"
fi

# ---------------------------------------------------------------- binary
mkdir -p "$APP_DIR"
if [ -n "$BINARY" ]; then
  [ -f "$BINARY" ] || die "binary not found: $BINARY"
  file "$BINARY" 2>/dev/null | grep -q ELF || die "$BINARY is not a Linux ELF binary"
  NEW_BIN="$BINARY"
else
  [ -f "$SOURCE/Cargo.toml" ] || die "no Cargo.toml under $SOURCE"
  export PATH="/root/.cargo/bin:$PATH"
  if ! command -v cargo >/dev/null; then
    log "installing Rust toolchain (rustup, minimal profile)"
    command -v curl >/dev/null || die "curl is required to install rustup"
    curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
    # shellcheck disable=SC1091
    . /root/.cargo/env
  fi
  command -v cc >/dev/null || command -v gcc >/dev/null || die "no C compiler: install gcc / build-essential"
  log "building release binary (this can take a few minutes)"
  ( cd "$SOURCE" && cargo build --release --locked )
  NEW_BIN="$SOURCE/target/release/citro-api"
fi
[ -x "$NEW_BIN" ] || die "built binary not executable: $NEW_BIN"
log "binary size: $(du -h "$NEW_BIN" | cut -f1)"

if [ -f "$APP_DIR/citro-api" ]; then
  cp -p "$APP_DIR/citro-api" "$APP_DIR/citro-api.prev"
  log "kept previous binary as $APP_DIR/citro-api.prev"
fi
install -m 755 -o root -g root "$NEW_BIN" "$APP_DIR/citro-api.new"
mv -f "$APP_DIR/citro-api.new" "$APP_DIR/citro-api"

# ---------------------------------------------------------------- config + unit
if [ ! -f "$ENV_FILE" ]; then
  log "creating $ENV_FILE (fill in the keys, then restart the service)"
  cat >"$ENV_FILE" <<EOF
PORT=$APP_PORT
HOST=127.0.0.1
DATA_DIR=$DATA_DIR
RUST_LOG=info

# third-party keys — leave empty to disable those features
SHOWAPI_KEY=
GLM_API_KEY=

# APNs (all four are required to actually deliver)
# APNS_TEAM_ID=
# APNS_KEY_ID=
# APNS_BUNDLE_ID=
# APNS_PRIVATE_KEY_FILE=

# star engine (optional; auto-detected like the Node version)
# ASTRO_SCRIPT=/www/zodiac-ai/astro.py
# ASTRO_PY=/www/zodiac-ai/venv/bin/python3
EOF
  chown root:www "$ENV_FILE"
  chmod 640 "$ENV_FILE"

  # 从 Node 的 config.local.json 继承第三方 key：切后端后 AI/天气/推送不该静默失效
  NODE_CFG="$NODE_DIR/config.local.json"
  if [ -f "$NODE_CFG" ] && command -v python3 >/dev/null 2>&1; then
    log "importing third-party keys from $NODE_CFG"
    python3 - "$NODE_CFG" "$ENV_FILE" <<'PY' || warn "could not import keys from config.local.json"
import json, shlex, sys

src, dst = sys.argv[1], sys.argv[2]
keys = [
    "SHOWAPI_KEY", "GLM_API_KEY",
    "APNS_TEAM_ID", "APNS_KEY_ID", "APNS_BUNDLE_ID",
    "APNS_PRIVATE_KEY_FILE", "APNS_PRIVATE_KEY_B64",
]
try:
    cfg = json.load(open(src, encoding="utf-8"))
except Exception:
    sys.exit(0)
lines = [f"{key}={shlex.quote(cfg[key])}" for key in keys
         if isinstance(cfg.get(key), str) and cfg[key]]
if lines:
    with open(dst, "a", encoding="utf-8") as fh:
        fh.write("\n" + "\n".join(lines) + "\n")
PY
  fi

  # APNs 私钥常被 Node 放在 /root（600），服务以 www 运行时读不到：复制一份并改路径
  KEY_SRC="$(grep '^APNS_PRIVATE_KEY_FILE=' "$ENV_FILE" 2>/dev/null | head -1 | cut -d= -f2- | tr -d "'\"" || true)"
  if [ -n "$KEY_SRC" ] && [ -f "$KEY_SRC" ] && ! sudo -u www test -r "$KEY_SRC" 2>/dev/null; then
    mkdir -p /etc/citro-api
    install -o root -g www -m 640 "$KEY_SRC" /etc/citro-api/apns.p8
    sed -i "s#^APNS_PRIVATE_KEY_FILE=.*#APNS_PRIVATE_KEY_FILE=/etc/citro-api/apns.p8#" "$ENV_FILE"
    log "copied APNs key to /etc/citro-api/apns.p8 (readable by www)"
  fi
else
  warn "$ENV_FILE already exists — leaving it untouched"
fi

UNIT_SRC="$(dirname "$0")/citro-api.service"
if [ -f "$UNIT_SRC" ]; then
  install -m 644 "$UNIT_SRC" "/etc/systemd/system/$SERVICE.service"
else
  cat >"/etc/systemd/system/$SERVICE.service" <<EOF
[Unit]
Description=Citro API (Rust backend)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=www
Group=www
WorkingDirectory=$NODE_DIR
EnvironmentFile=$ENV_FILE
ExecStart=$APP_DIR/citro-api
Restart=always
RestartSec=2
TimeoutStopSec=15
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
ReadWritePaths=$DATA_DIR
StandardOutput=journal
StandardError=journal
SyslogIdentifier=citro-api

[Install]
WantedBy=multi-user.target
EOF
fi
# keep the unit pointing at the real paths even if the template was copied from elsewhere
sed -i "s#^WorkingDirectory=.*#WorkingDirectory=$NODE_DIR#; s#^EnvironmentFile=.*#EnvironmentFile=$ENV_FILE#" \
  "/etc/systemd/system/$SERVICE.service" 2>/dev/null || true
systemctl daemon-reload

# ---------------------------------------------------------------- smoke test
log "smoke test on :$SMOKE_PORT with a copy of $DATA_DIR"
rm -rf "$SMOKE_DIR"
mkdir -p "$SMOKE_DIR/data/avatars" "$SMOKE_DIR/data/postimgs" \
  "$SMOKE_DIR/data/voices" "$SMOKE_DIR/data/cookimgs"
# JSON only: the smoke test exercises the API, not the multi-GB upload tree
cp -a "$DATA_DIR"/*.json "$SMOKE_DIR/data/" 2>/dev/null || true
chown -R www:www "$SMOKE_DIR"
SMOKE_LOG="/tmp/citro-smoke.log"
: >"$SMOKE_LOG"
setsid sudo -u www env PORT="$SMOKE_PORT" HOST=127.0.0.1 DATA_DIR="$SMOKE_DIR/data" \
  "$APP_DIR/citro-api" >>"$SMOKE_LOG" 2>&1 &
SMOKE_PID=$!
cleanup_smoke() { kill -TERM -"$SMOKE_PID" 2>/dev/null || true; sleep 0.3; }
trap cleanup_smoke EXIT

SMOKE_OK=0
for _ in $(seq 1 40); do
  if curl -fsS "http://127.0.0.1:$SMOKE_PORT/" >/tmp/citro-smoke.out 2>/dev/null; then SMOKE_OK=1; break; fi
  sleep 0.5
done
if [ "$SMOKE_OK" -ne 1 ]; then
  warn "smoke test failed; last log lines:"
  tail -n 30 "$SMOKE_LOG" || true
  die "aborting before touching the live service"
fi
log "smoke health: $(cat /tmp/citro-smoke.out)"
curl -fsS "http://127.0.0.1:$SMOKE_PORT/api/checkin/stats" >/dev/null || warn "checkin/stats did not answer"
cleanup_smoke
trap - EXIT
rm -rf "$SMOKE_DIR"

if [ "$CUTOVER" -eq 0 ]; then
  log "installed. cutover skipped (--no-cutover)."
  log "when ready:  systemctl stop ${NODE_UNIT:-<node-unit>} ; systemctl enable --now $SERVICE"
  exit 0
fi

# ---------------------------------------------------------------- cutover
log "stopping Node backend"
if [ "$NODE_RUNNING" -eq 1 ]; then
  stop_node || warn "stopping the Node backend failed"
  if [ "$NODE_MANAGER" = "pm2:trash" ]; then "$PM2" save >/dev/null 2>&1 || true; fi
  # 端口必须真的空出来，否则 Rust 会以 EADDRINUSE 退出
  for _ in $(seq 1 20); do
    [ -z "$(port_owner "$APP_PORT")" ] && break
    sleep 0.25
  done
fi

log "starting $SERVICE"
systemctl enable --now "$SERVICE" >/dev/null 2>&1 || true

HEALTH_OK=0
for _ in $(seq 1 40); do
  if curl -fsS "http://127.0.0.1:$APP_PORT/" >/tmp/citro-health.out 2>/dev/null; then HEALTH_OK=1; break; fi
  sleep 0.5
done

if [ "$HEALTH_OK" -ne 1 ]; then
  warn "Rust backend did not become healthy; rolling back to Node"
  journalctl -u "$SERVICE" -n 30 --no-pager || true
  systemctl disable --now "$SERVICE" >/dev/null 2>&1 || true
  if [ "$NODE_RUNNING" -eq 1 ]; then
    start_node >/dev/null 2>&1 || warn "restarting the Node backend failed — start it manually!"
  fi
  die "rollback done; live traffic is back on Node (verify with: curl -s http://127.0.0.1:$APP_PORT/)"
fi

log "healthy: $(cat /tmp/citro-health.out)"
log "service: $(systemctl is-active "$SERVICE") / $(systemctl is-enabled "$SERVICE" 2>/dev/null || echo disabled)"
cat <<'EOF'

Next steps:
  journalctl -u citro-api -f          # watch logs (look for "cici" / "apns" targets)
  systemctl restart citro-api         # after editing /etc/citro-api.env
  curl -s https://<your-domain>/trashapi/

Rollback (any time):
  systemctl stop citro-api   # then start the Node backend the same way this box did before
  # systemd:  systemctl start chimu-trash.service
  # pm2:      pm2 start trash && pm2 save

Data backup taken this run:
  /www/backup/citro-data-*.tgz
EOF
