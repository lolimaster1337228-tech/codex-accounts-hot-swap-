param([Parameter(Mandatory=$true)][string]$Python,
      [Parameter(Mandatory=$true)][string]$InstallDir,
      [Parameter(Mandatory=$true)][string]$StagedArchive,
      [Parameter(Mandatory=$true)][string]$BackupDir,
      [switch]$AutoClose,
      [string]$TaskName)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$env:PYTHONIOENCODING = 'utf-8'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
try {
    Write-Host 'Codex Accounts: отложенное обновление' -ForegroundColor Cyan
    if ($AutoClose) {
        Write-Host 'Подготовленный Codex закроется автоматически через 5 секунд.'
        Write-Host 'После установки обновлённая копия запустится автоматически.'
        Start-Sleep -Seconds 5
        $appExecutable = [IO.Path]::GetFullPath((Join-Path $InstallDir 'app\ChatGPT.exe'))
        $targets = Get-CimInstance Win32_Process -Filter "Name='ChatGPT.exe'" | Where-Object { $_.ExecutablePath -eq $appExecutable }
        foreach ($target in $targets) { Stop-Process -Id $target.ProcessId -Force -ErrorAction SilentlyContinue }
        Write-Host 'Старая копия закрыта. Устанавливаем обновление…'
    } else {
        Write-Host '1. Закройте подготовленный Codex сочетанием Ctrl+Q.'
        Write-Host '2. Дождитесь сообщения об установке. Не запускайте Codex вручную.'
        Write-Host '3. Обновлённая копия запустится автоматически.'
    }
    Write-Host ''
    & $Python -u (Join-Path $repo 'update_prepared.py') --install-dir $InstallDir --staged $StagedArchive --backup-dir $BackupDir --wait --launch
    if ($LASTEXITCODE -ne 0) { throw "Обновление завершилось с кодом $LASTEXITCODE" }
    Write-Host 'Готово. Обновлённый Codex запущен.' -ForegroundColor Green
    Start-Sleep -Seconds 4
} catch {
    Write-Host "Ошибка: $($_.Exception.Message)" -ForegroundColor Red
    Read-Host 'Нажмите Enter, чтобы закрыть окно'
    exit 1
} finally {
    if ($TaskName) { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false }
}
