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
$runner = Join-Path $repo 'Run-Prepared-Update.ps1'
$arguments = @(
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $runner + '"'),
    '-Python', ('"' + $python + '"'),
    '-InstallDir', ('"' + [IO.Path]::GetFullPath($InstallDir) + '"'),
    '-StagedArchive', ('"' + [IO.Path]::GetFullPath($StagedArchive) + '"'),
    '-BackupDir', ('"' + [IO.Path]::GetFullPath($BackupDir) + '"')
) -join ' '
if ($AutoClose) { $arguments += ' -AutoClose' }
Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -WorkingDirectory $repo -WindowStyle Normal
Write-Host 'Открыто окно обновления. Следуйте инструкциям в нём.'
