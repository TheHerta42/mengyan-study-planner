@echo off
setlocal
start "" /min "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0desktop\StudyLauncher.ps1" --profile "%~dp0profile" %*
