@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0build_flow_native_release.ps1"
exit /b %errorlevel%
