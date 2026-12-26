@echo off
setlocal
cd /d "%~dp0" || exit /b 2
chcp 65001 >nul
set "runtime=%~dp0runtime\node.exe"
if not exist "%runtime%" for %%N in (node.exe) do set "runtime=%%~$PATH:N"
if not exist "%runtime%" exit /b 2
"%runtime%" "%~dp0dsh-check.cjs"
set "rc=%errorlevel%"
pause
exit /b %rc%
