param(
    [Parameter(Mandatory=$true)][string]$InstallDir,
    [Parameter(Mandatory=$true)][string]$StagedArchive,
    [Parameter(Mandatory=$true)][string]$BackupDir
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $MyInvocation.MyCommand.Path
$python = (Get-Command python -ErrorAction Stop).Source
$script = Join-Path $repo 'update_prepared.py'
foreach ($path in @($script, $StagedArchive, (Join-Path $InstallDir 'manifest.json'))) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Required file missing: $path" }
}
if (Test-Path -LiteralPath $BackupDir) { throw 'Backup directory already exists; choose a new path.' }
$taskName = 'CodexAccountsUpdate-' + [guid]::NewGuid().ToString('N')
$arguments = @(
    ('"' + $script + '"'),
    '--install-dir', ('"' + [IO.Path]::GetFullPath($InstallDir) + '"'),
    '--staged', ('"' + [IO.Path]::GetFullPath($StagedArchive) + '"'),
    '--backup-dir', ('"' + [IO.Path]::GetFullPath($BackupDir) + '"'),
    '--wait', '--task-name', $taskName
) -join ' '
$action = New-ScheduledTaskAction -Execute $python -Argument $arguments -WorkingDirectory $repo
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1)
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -RunLevel Limited | Out-Null
Write-Host "Обновление поставлено в очередь: $taskName"
Write-Host 'Закройте Codex полностью и запустите его снова через ярлык. Обновление выполнится после закрытия, без прерывания работающего клиента.'
