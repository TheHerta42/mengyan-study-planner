@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title 梦研学习规划 · 源码运行

where node >nul 2>nul
if errorlevel 1 goto nonode

for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set NODE_MAJOR=%%v
if %NODE_MAJOR% LSS 22 goto oldnode

set PORT=4339
:probe
netstat -ano | findstr /C:"127.0.0.1:%PORT%" | findstr /C:"LISTENING" >nul
if errorlevel 1 goto run
set /a PORT=PORT+1
if %PORT% GTR 4359 goto noport
goto probe

:run
echo.
echo   梦研学习规划 · 评委体验版
echo   地址 http://127.0.0.1:%PORT%/pc/
echo   数据 %CD%\profile\data
echo   关闭本窗口即停止服务。
echo.
start "" cmd /c "timeout /t 2 >nul & rundll32 url.dll,FileProtocolHandler http://127.0.0.1:%PORT%/pc/"
node "desktop\service.mjs" --port %PORT% --data-dir "%CD%\profile\data" --instance-id dev-%RANDOM%%RANDOM%
goto end

:nonode
echo.
echo   没有找到 Node.js。
echo   本仓库不含随包运行时，请先安装 Node.js 22.5 或更高版本：
echo   https://nodejs.org/zh-cn/download
echo.
pause
exit /b 1

:oldnode
echo.
echo   当前 Node.js 版本过低（需要 22.5+，推荐 24 LTS）。
echo   请升级后重试：https://nodejs.org/zh-cn/download
echo.
pause
exit /b 1

:noport
echo.
echo   4339-4359 端口都被占用，请关闭其它实例后重试。
echo.
pause
exit /b 1

:end
endlocal
