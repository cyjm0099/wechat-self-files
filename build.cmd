@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0" || exit /b 2
set "compiler=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%compiler%" exit /b 2
"%compiler%" /nologo /codepage:65001 /target:winexe /optimize+ /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:Microsoft.CSharp.dll /out:"微信取件.exe" Tray.cs SetupWindow.cs
exit /b %errorlevel%
