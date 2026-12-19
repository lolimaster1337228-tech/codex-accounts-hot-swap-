param([Parameter(Mandatory=$true)][string]$InstallDir,
      [Parameter(Mandatory=$true)][string]$StagedArchive,
      [Parameter(Mandatory=$true)][string]$BackupDir,
      [switch]$AutoClose)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $MyInvocation.MyCommand.Path
$python = (Get-Command python -ErrorAction Stop).Source
$script = Join-Path $repo 'update_prepared.py'
foreach ($path in @($script, $StagedArchive, (Join-Path $InstallDir 'manifest.json'))) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Required file missing: $path" }
}
if (Test-Path -LiteralPath $BackupDir) { throw 'Backup directory already exists; choose a new path.' }
$runner = Join-Path $repo 'scripts\Run-Prepared-Update.ps1'
$arguments = @(
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $runner + '"'),
    '-Python', ('"' + $python + '"'),
    '-InstallDir', ('"' + [IO.Path]::GetFullPath($InstallDir) + '"'),
    '-StagedArchive', ('"' + [IO.Path]::GetFullPath($StagedArchive) + '"'),
    '-BackupDir', ('"' + [IO.Path]::GetFullPath($BackupDir) + '"')
) -join ' '
if ($AutoClose) { $arguments += ' -AutoClose' }
$taskName = 'CodexAccountsUpdate-' + [guid]::NewGuid().ToString('N')
$arguments += ' -TaskName ' + $taskName
$windowsPowerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$action = New-ScheduledTaskAction -Execute $windowsPowerShell -Argument $arguments -WorkingDirectory $repo
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive
Register-ScheduledTask -TaskName $taskName -Action $action -Principal $principal | Out-Null
try {
    Start-ScheduledTask -TaskName $taskName
} catch {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
    throw
}
Write-Host 'Задача обновления запущена. Следуйте инструкциям в её окне.'
