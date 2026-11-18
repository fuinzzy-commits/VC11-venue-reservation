@echo off
chcp 65001 >nul
title VC11 体育馆预约系统 - 启动器

echo ========================================
echo    VC11 体育馆预约系统 - 一键进入
echo ========================================
echo.

REM ---------- 1. 检查 Node.js ----------
where node >nul 2>nul
if errorlevel 1 goto no_node
echo [OK] 1/3  Node.js 已就绪

REM ---------- 2. 检查依赖 ----------
if exist "node_modules" goto deps_ok
echo [..] 首次运行，正在安装依赖，请稍候...
call npm install
if errorlevel 1 goto deps_fail
:deps_ok
echo [OK] 2/3  项目依赖已就绪

REM ---------- 3. 启动服务器（若未运行） ----------
netstat -ano | findstr "LISTENING" | findstr ":3001" >nul 2>nul
if not errorlevel 1 goto already_running

echo [..] 正在启动本地服务器...
start "VC11 服务器 - 请勿关闭此窗口" node server.js

set /a TRY=0
:waitloop
set /a TRY+=1
ping -n 2 127.0.0.1 >nul
netstat -ano | findstr "LISTENING" | findstr ":3001" >nul 2>nul
if not errorlevel 1 goto ready
if %TRY% GEQ 15 goto start_fail
goto waitloop

:ready
echo [OK] 3/3  服务器已就绪
goto open_page

:already_running
echo [OK] 3/3  服务器已在运行，无需重复启动

:open_page
echo.
echo [..] 正在打开系统页面...
start "" http://localhost:3001
echo.
echo ========================================
echo   已进入系统。
echo.
echo   重要说明：
echo   1. 地址必须是 http://localhost:3001 （带 :3001）
echo   2. localhost 是本机地址，全程不联网
echo   3. 「VC11 服务器」窗口是服务进程，请勿关闭
echo   4. 本窗口可直接关闭，服务会继续运行
echo   5. 只有需要停止服务时，才运行「停止系统.bat」
echo ========================================
echo.
pause
exit /b 0

:no_node
echo [X] 未检测到 Node.js，请先安装：https://nodejs.org/
echo.
pause
exit /b 1

:deps_fail
echo [X] 依赖安装失败，请检查网络或手动执行 npm install
echo.
pause
exit /b 1

:start_fail
echo [X] 服务器启动失败或超时。
echo     请查看弹出的「VC11 服务器」窗口中的报错信息。
echo     常见原因：端口 3001 被其他程序占用。
echo.
pause
exit /b 1
