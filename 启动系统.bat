@echo off
chcp 936 >nul
title VC11 体育馆预约系统 - 启动器

REM 自动定位项目根目录：脚本可放在 项目根目录 / scripts\ / 上层大文件夹 均可
set "ROOT="
if exist "%~dp0server.js" set "ROOT=%~dp0"
if not defined ROOT if exist "%~dp0..\server.js" for %%I in ("%~dp0..") do set "ROOT=%%~fI\"
if not defined ROOT for /d %%D in ("%~dp0*") do if not defined ROOT if exist "%%~fD\server.js" set "ROOT=%%~fD\"
if not defined ROOT for /d %%D in ("%~dp0..\*") do if not defined ROOT if exist "%%~fD\server.js" set "ROOT=%%~fD\"
if not defined ROOT goto no_root
if not "%VC11_DEBUG%"=="" echo [DEBUG] ROOT=%ROOT%
cd /d "%ROOT%"

echo ========================================
echo    VC11 体育馆预约系统 - 一键进入
echo ========================================
echo   项目目录：%CD%
echo.

where node >nul 2>nul
if errorlevel 1 goto no_node
echo [OK] 1/3  Node.js 已就绪

if exist "node_modules" goto deps_ok
echo [..] 首次运行，正在安装依赖，请稍候...
call npm install
if errorlevel 1 goto deps_fail
:deps_ok
echo [OK] 2/3  项目依赖已就绪

REM 以健康检查判断本系统是否在运行（比只看端口更准，避免被别的程序占端口误导）
curl -s -m 2 http://127.0.0.1:3001/api/health 2>nul | findstr /C:"status" | findstr /C:"ok" >nul 2>nul
if not errorlevel 1 goto already_running

netstat -ano | findstr "LISTENING" | findstr ":3001" >nul 2>nul
if not errorlevel 1 goto port_busy

echo [..] 正在启动本地服务器...
start "VC11 服务器 - 请勿关闭此窗口" cmd /k node server.js
goto open_page

:port_busy
echo [X] 端口 3001 已被其他程序占用（不是本系统）。
echo     请关闭占用程序，或改用其他端口：set PORT=3002 ^&^& node server.js
goto end_fail

:already_running
echo [OK] 3/3  本系统已在运行，无需重复启动

:open_page
echo.
echo [..] 正在打开启动等待界面（就绪后自动进入系统）...
if "%VC11_NO_OPEN%"=="1" goto after_open
if exist "%ROOT%启动等待.html" (start "" "%ROOT%启动等待.html") else if exist "%ROOT%scripts\启动等待.html" (start "" "%ROOT%scripts\启动等待.html") else start "" http://localhost:3001
:after_open
echo.
echo ========================================
echo   地址：http://localhost:3001
echo   1. 地址是 localhost，本机访问，全程不联网
echo   2. 「VC11 服务器」窗口是服务进程，请勿关闭
echo   3. 本窗口可直接关闭，服务会继续运行
echo   4. 停止服务请运行「停止系统.bat」
echo ========================================
echo.
if "%VC11_NO_PAUSE%"=="1" exit /b 0
pause
exit /b 0

:no_root
echo [X] 未找到 server.js（启动器需与项目目录在一起，或放在其上一层/子目录）。
echo     请把本脚本放回项目根目录（含 server.js 的文件夹）再运行。
echo.
if "%VC11_NO_PAUSE%"=="1" exit /b 1
pause
exit /b 1

:no_node
echo [X] 未检测到 Node.js，请先安装 Node.js 22.5 或更高版本：https://nodejs.org/
echo.
if "%VC11_NO_PAUSE%"=="1" exit /b 1
pause
exit /b 1

:deps_fail
echo [X] 依赖安装失败（npm install），请检查网络后重试。
echo.
if "%VC11_NO_PAUSE%"=="1" exit /b 1
pause
exit /b 1

:end_fail
echo.
if "%VC11_NO_PAUSE%"=="1" exit /b 1
pause
exit /b 1
