@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title 梦研学习规划 · 源码运行

where node.exe >nul 2>nul
if errorlevel 1 goto nonode

node.exe -e "const [major,minor]=process.versions.node.split('.').map(Number);process.exit(major===24&&minor>=14?0:1)"
if errorlevel 1 goto unsupportednode

set "STATIC_DIR=%CD%\build\study-web"
if exist "%STATIC_DIR%\pc\index.html" goto frontendready
set "STATIC_DIR=%CD%\dist"
if not exist "%STATIC_DIR%\pc\index.html" goto nobuild

:frontendready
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
node.exe "desktop\service.mjs" --port %PORT% --data-dir "%CD%\profile\data" --seed-db "%CD%\fixtures\judge\mengyan.sqlite" --static-dir "%STATIC_DIR%" --instance-id dev-%RANDOM%%RANDOM%
exit /b %errorlevel%

:nonode
echo.
echo   没有找到 Node.js。
echo   请先安装 Node.js 24.14.0 或更新的 24.x 版本：
echo   https://nodejs.org/zh-cn/download
echo.
pause
exit /b 1

:unsupportednode
echo.
echo   需要 Node.js 24.14.0 或更新的 24.x 版本。
echo   下载地址：https://nodejs.org/zh-cn/download
echo.
pause
exit /b 1

:nobuild
echo.
echo   没有找到评委版前端页面。请在仓库目录执行：
echo     npm ci
echo     npm run build
echo   构建完成后重新启动。
echo.
pause
exit /b 1

:noport
echo.
echo   4339-4359 端口都被占用，请关闭其它实例后重试。
echo.
pause
exit /b 1
