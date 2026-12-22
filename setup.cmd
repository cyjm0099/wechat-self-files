@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0" || exit /b 2
for %%N in (node.exe) do set "runtime=%%~$PATH:N"
if not exist "%runtime%" exit /b 2
"%runtime%" "%~dp0workspace.cjs"
set "rc=%errorlevel%"
pause
exit /b %rc%
