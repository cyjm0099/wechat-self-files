@echo off
setlocal
chcp 65001 >nul
set "runtime=%~dp0runtime\node.exe"
if not exist "%runtime%" for %%N in (node.exe) do set "runtime=%%~$PATH:N"
if not exist "%runtime%" (
  echo Node.js 24 with npm is required.
  pause
  exit /b 2
)
"%runtime%" "%~dp0wechat.cjs" menu
set "rc=%errorlevel%"
pause
exit /b %rc%
