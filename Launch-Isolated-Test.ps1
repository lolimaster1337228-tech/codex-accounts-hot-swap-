param([string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'CodexAccountsPortable'))
$ErrorActionPreference = 'Stop'
$testRoot = Join-Path $env:TEMP 'CodexAccountsPortable-Test'
$appExecutable = Join-Path $InstallDir 'app\ChatGPT.exe'
New-Item -ItemType Directory -Force -Path (Join-Path $testRoot 'codex-home') | Out-Null
$previousCodexHome = $env:CODEX_HOME
try {
    $env:CODEX_HOME = Join-Path $testRoot 'codex-home'
    Start-Process -FilePath $appExecutable -ArgumentList @('--user-data-dir="' + (Join-Path $testRoot 'electron-profile') + '"') -WindowStyle Normal
} finally {
    $env:CODEX_HOME = $previousCodexHome
}
