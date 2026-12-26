@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0" || exit /b 2
set "runtime=%~dp0runtime\node.exe"
if not exist "%runtime%" for %%N in (node.exe) do set "runtime=%%~$PATH:N"
if not exist "%runtime%" exit /b 2
if /i "%~1"=="--check" goto check
"%runtime%" "%~dp0workspace.cjs"
if errorlevel 1 goto failed
"%runtime%" "%~dp0wechat.cjs" --password listen
if errorlevel 1 goto failed
exit /b 0
:failed
echo Listener stopped. Check the message above.
pause
exit /b 1
:check
"%runtime%" "%~dp0wechat.cjs" --check-launcher
exit /b %errorlevel%
