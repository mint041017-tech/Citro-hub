# 跑一次 Node ↔ Rust 行为对比（自带临时数据副本，不碰真实数据）。
#
# 用法：
#   pwsh -File devtools/parity/run-parity.ps1 -Prepare        # 首次：准备 Node 参考实现与 data
#   pwsh -File devtools/parity/run-parity.ps1                 # 日常：只跑 compare
#   pwsh -File devtools/parity/run-parity.ps1 -Flows          # 追加 flows / flows2（登录态业务流）
#
# Node 参考实现已从工作区移除，源码归档在 git 历史 $NodeRef（默认 9563294）；
# -Prepare 时优先用同级目录 ..\Citro\trash（如果还在），否则自动 git archive 取回。
# Node 的数据目录写死在 trash.js 所在目录，所以必须跑副本：
#   .parity/node       = Node 参考实现的完整副本（Node 从这里的 data/ 读写）
#   .parity/rust-data  = 同一份 data/ 的副本（Rust 用 DATA_DIR 指向它）

param(
    [int]$NodePort = 10103,
    [int]$RustPort = 10203,
    [string]$NodeRef = '9563294',
    [switch]$Prepare,
    [switch]$Flows
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $root

$parity = Join-Path $root '.parity'
$nodeDir = Join-Path $parity 'node'
$rustData = Join-Path $parity 'rust-data'
$parentDir = Split-Path -Parent $root
# 线上 Node 源码先找工作区副本，再找删除前的未提交快照（与线上 trash.js 完全一致），
# 最后才回退到 git 历史 $NodeRef（那份比线上旧，例如没有 /api/play/puns）。
$nodeSource = @(
    (Join-Path $parentDir 'Citro\trash'),
    (Join-Path $parentDir '_citro-dirty-20261130\trash')
) | Where-Object { Test-Path (Join-Path $_ 'trash.js') } | Select-Object -First 1

if ($Prepare) {
    # Base layer: the git archive always has the full file set (apns.js,
    # push-notifications.js, test/*).  The production snapshot only differs in
    # trash.js, so copy it on top as the override layer.
    Write-Host "从 git 历史 $NodeRef 取回 Node 归档源码"
    $archiveRoot = Join-Path $parity 'node-archive'
    $archiveFile = Join-Path $parity 'node-src.tar'
    Remove-Item $archiveRoot -Recurse -Force -ErrorAction SilentlyContinue
    New-Item -ItemType Directory -Force -Path $archiveRoot | Out-Null
    cmd /c "cd /d `"$root`" && git archive --format=tar -o `"$archiveFile`" $NodeRef trash"
    if ($LASTEXITCODE -ne 0) { throw "git archive $NodeRef 失败" }
    cmd /c "tar -xf `"$archiveFile`" -C `"$archiveRoot`""
    if ($LASTEXITCODE -ne 0) { throw "解包 $archiveFile 失败" }
    Remove-Item $archiveFile -Force -ErrorAction SilentlyContinue
    $archiveTrash = Join-Path $archiveRoot 'trash'
    if (-not (Test-Path (Join-Path $archiveTrash 'trash.js'))) { throw "归档里没有 trash/trash.js" }

    Write-Host "复制 Node 参考实现 → $nodeDir"
    Remove-Item $nodeDir, $rustData -Recurse -Force -ErrorAction SilentlyContinue
    New-Item -ItemType Directory -Force -Path $parity | Out-Null
    Copy-Item $archiveTrash $nodeDir -Recurse
    if ($nodeSource) {
        Write-Host "用线上快照覆盖 trash.js（$nodeSource）"
        Copy-Item (Join-Path $nodeSource 'trash.js') (Join-Path $nodeDir 'trash.js') -Force
    }

    $srcData = Join-Path $nodeSource 'data'
    if ($nodeSource -and (Test-Path $srcData)) {
        Copy-Item $srcData $rustData -Recurse
    } else {
        New-Item -ItemType Directory -Force -Path $rustData | Out-Null
    }
    # 两侧都补齐上传目录，避免首次写入时因为缺目录而报错。
    foreach ($name in 'avatars', 'postimgs', 'voices', 'cookimgs') {
        New-Item -ItemType Directory -Force -Path (Join-Path $rustData $name) | Out-Null
        New-Item -ItemType Directory -Force -Path (Join-Path $nodeDir "data\$name") | Out-Null
    }
}

if (-not (Test-Path $rustData)) { throw "缺少数据副本 $rustData，先加 -Prepare 跑一次" }
New-Item -ItemType Directory -Force -Path $parity | Out-Null

# 上一次跑崩掉时可能留下仍占着端口的 node / citro-api。脚本会「探测到端口可用就复用」，
# 复用旧进程会读到上一份数据，表现为 posts 数量这类假差异，所以 -Prepare 时先清场。
if ($Prepare) {
    foreach ($port in @($NodePort, $RustPort)) {
        $owners = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
            Select-Object -ExpandProperty OwningProcess -Unique
        foreach ($owner in $owners) {
            $proc = Get-Process -Id $owner -ErrorAction SilentlyContinue
            if ($proc -and ($proc.ProcessName -eq 'node' -or $proc.ProcessName -eq 'citro-api')) {
                Write-Host "移除占用端口 $port 的旧进程（$($proc.ProcessName) #$owner）"
                Stop-Process -Id $owner -Force -ErrorAction SilentlyContinue
            }
        }
    }
    Start-Sleep -Milliseconds 500
}

$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"

# ---------- Node ----------
$nodeProc = $null
$nodeUp = $false
try {
    $probe = Invoke-WebRequest -Uri "http://127.0.0.1:$NodePort/" -UseBasicParsing -TimeoutSec 2
    $nodeUp = $probe.StatusCode -eq 200
} catch { }

if (-not $nodeUp) {
    if (-not (Test-Path $nodeDir)) { throw "Node 副本不存在：$nodeDir（先加 -Prepare）" }
    Write-Host "启动 Node 服务 :$NodePort（$nodeDir）"
    $env:PORT = "$NodePort"
    $env:HOST = '127.0.0.1'
    $nodeProc = Start-Process -FilePath 'node' -ArgumentList 'trash.js' -WorkingDirectory $nodeDir -PassThru -NoNewWindow `
        -RedirectStandardOutput "$parity\node-stdout.log" -RedirectStandardError "$parity\node-stderr.log"
    for ($i = 0; $i -lt 40; $i++) {
        Start-Sleep -Milliseconds 250
        try {
            $probe = Invoke-WebRequest -Uri "http://127.0.0.1:$NodePort/" -UseBasicParsing -TimeoutSec 2
            if ($probe.StatusCode -eq 200) { $nodeUp = $true; break }
        } catch { }
        if ($nodeProc.HasExited) { break }
    }
    if (-not $nodeUp) { throw "Node 服务未能就绪（端口 $NodePort）" }
}

# ---------- Rust ----------
$env:DATA_DIR = $rustData
$env:PORT = "$RustPort"
$env:HOST = '127.0.0.1'
$env:RUST_LOG = 'warn'

$exe = Join-Path $root 'server-rust\target\debug\citro-api.exe'
Write-Host '构建 Rust 服务…'
cmd /c "cd /d `"$root\server-rust`" && cargo build --quiet"
if ($LASTEXITCODE -ne 0) { throw 'cargo build 失败' }
if (-not (Test-Path $exe)) { throw "没有构建产物：$exe" }

Write-Host "启动 Rust 服务 :$RustPort (DATA_DIR=$rustData)"
$rustProc = Start-Process -FilePath $exe -PassThru -NoNewWindow `
    -RedirectStandardOutput "$parity\rust-stdout.log" -RedirectStandardError "$parity\rust-stderr.log"

try {
    $ready = $false
    for ($i = 0; $i -lt 40; $i++) {
        Start-Sleep -Milliseconds 250
        try {
            $probe = Invoke-WebRequest -Uri "http://127.0.0.1:$RustPort/" -UseBasicParsing -TimeoutSec 2
            if ($probe.StatusCode -eq 200) { $ready = $true; break }
        } catch { }
        if ($rustProc.HasExited) { break }
    }
    if (-not $ready) {
        Write-Host '--- stderr ---'
        $errLog = "$parity\rust-stderr.log"
        if (Test-Path $errLog) { Get-Content $errLog -Tail 40 }
        throw "Rust 服务未能就绪（端口 $RustPort）"
    }

    $a = "http://127.0.0.1:$NodePort"
    $b = "http://127.0.0.1:$RustPort"
    $code = 0

    node devtools/parity/compare.mjs --a $a --b $b
    if ($LASTEXITCODE -ne 0) { $code = $LASTEXITCODE }

    if ($Flows) {
        node devtools/parity/flows.mjs --a $a --b $b
        if ($LASTEXITCODE -ne 0) { $code = $LASTEXITCODE }
        node devtools/parity/flows2.mjs --a $a --b $b
        if ($LASTEXITCODE -ne 0) { $code = $LASTEXITCODE }
    }

    Write-Host "对比退出码: $code"
    exit $code
} finally {
    if ($rustProc -and -not $rustProc.HasExited) { Stop-Process -Id $rustProc.Id -Force }
    if ($nodeProc -and -not $nodeProc.HasExited) { Stop-Process -Id $nodeProc.Id -Force }
    Remove-Item Env:DATA_DIR -ErrorAction SilentlyContinue
}
