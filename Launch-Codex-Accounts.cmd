@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Launch-Shared-Profile.ps1" %*
if errorlevel 1 pause
