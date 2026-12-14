@echo off
setlocal
cd /d "%~dp0"
".\workbench.exe" -open %*
if errorlevel 1 pause
