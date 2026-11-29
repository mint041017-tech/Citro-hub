# 通过 GitHub REST API 推送当前分支（绕过被重置的 git smart-HTTP）。
#
# 用法：
#   pwsh -File devtools/push-via-api.ps1 -Message "feat(server-rust): port backend"
#
# 前置：已在本地 commit 到 $Branch，且 $Base（默认 main）已存在于远端。

param(
    [string]$Base = 'main',
    [string]$Branch = 'feat/rust-backend',
    [string]$Owner = 'mint041017-tech',
    [string]$Repo = 'Citro-hub',
    [string]$Message = '',
    [string[]]$Paths = @('server-rust', 'docs', 'memory', 'AGENTS.md', '.github', 'devtools')
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$gh = 'C:\Program Files\GitHub CLI\gh.exe'
if (-not (Test-Path $gh)) { throw "找不到 gh CLI: $gh" }

$baseSha = (git rev-parse --verify $Base).Trim()
if (-not $baseSha) { throw "无法解析 $Base" }
Write-Host "base $Base = $($baseSha.Substring(0,8))"

if (-not $Message) {
    $Message = (git log -1 --pretty=%s).Trim()
}
if (-not $Message) { throw '提交信息为空，传 -Message' }

$diff = git diff --name-status --no-renames "$Base...HEAD" -- $Paths
$files = New-Object System.Collections.Generic.List[string]
$deletes = New-Object System.Collections.Generic.List[string]
foreach ($line in $diff) {
    if (-not $line.Trim()) { continue }
    $parts = $line -split "`t"
    if ($parts.Count -lt 2) { continue }
    $status = $parts[0]
    $relative = $parts[1]
    if ($status -eq 'D') { $deletes.Add($relative) } else { $files.Add($relative) }
}

if ($files.Count -eq 0 -and $deletes.Count -eq 0) {
    Write-Host '没有需要推送的文件变更（相对 base）'
    exit 0
}

$manifest = [ordered]@{
    owner   = $Owner
    repo    = $Repo
    branch  = $Branch
    base    = $baseSha
    message = $Message
    files   = @($files)
    deletes = @($deletes)
}
$manifestPath = Join-Path $root '.push-manifest.json'
$manifest | ConvertTo-Json -Depth 5 | Set-Content -NoNewline -Encoding UTF8 $manifestPath

Write-Host "准备推送 $($files.Count) 个文件 / $($deletes.Count) 个删除"

$env:GITHUB_TOKEN = (& $gh auth token).Trim()
if (-not $env:GITHUB_TOKEN) { throw 'gh auth token 为空，请先 gh auth login' }

node devtools/push-via-api.mjs --manifest $manifestPath
$code = $LASTEXITCODE
Remove-Item -Force $manifestPath -ErrorAction SilentlyContinue
if ($code -ne 0) { throw "推送失败 (exit $code)" }

# 校验远端 ref 指向的 commit
$remote = & $gh api "repos/$Owner/$Repo/git/ref/heads/$Branch" --jq '.object.sha' 2>$null
if ($remote) {
    Write-Host "远端 $Branch = $($remote.Substring(0,8))"
} else {
    Write-Warning "无法读取远端 ref，请手动确认 https://github.com/$Owner/$Repo/tree/$Branch"
}