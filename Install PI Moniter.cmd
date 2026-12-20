@echo off
pwsh.exe -NoProfile -STA -File "%~dp0bridge\install-local.ps1" -Mode Install
pause
