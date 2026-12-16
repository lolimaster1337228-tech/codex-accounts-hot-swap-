param([string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'CodexAccountsPortable'))
$ErrorActionPreference = 'Stop'
$appExecutable = Join-Path $InstallDir 'app\ChatGPT.exe'
$sharedHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $env:USERPROFILE '.codex' }
if (-not (Test-Path -LiteralPath $appExecutable)) { throw 'Prepared Codex copy not found.' }
if (-not (Test-Path -LiteralPath (Join-Path $InstallDir 'manifest.json'))) { throw 'Prepared Codex manifest not found.' }
if (-not (Test-Path -LiteralPath (Join-Path $sharedHome 'state_5.sqlite'))) { throw 'The regular Codex profile was not found.' }
$otherCodex = Get-CimInstance Win32_Process | Where-Object {
    $_.Name -eq 'ChatGPT.exe' -and $_.ExecutablePath -ne $appExecutable -and
    $_.ExecutablePath -like '*\OpenAI.Codex_*\app\ChatGPT.exe' -and
    $_.CommandLine -notlike '*--type=*'
}
if ($otherCodex) { throw 'Close the regular Codex before opening the shared profile.' }
$previousCodexHome = $env:CODEX_HOME
try {
    $env:CODEX_HOME = $sharedHome
    Start-Process -FilePath $appExecutable -WindowStyle Normal
} finally {
    $env:CODEX_HOME = $previousCodexHome
}
