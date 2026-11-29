@echo off
setlocal
cd /d "%~dp0"
set PYTHONUTF8=1
set "PS=powershell.exe"
where pwsh.exe >nul 2>nul && set "PS=pwsh.exe"
%PS% -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-windows.ps1"
if errorlevel 1 (
  pause
  exit /b 1
)
