@echo off
chcp 936 >nul
title 停止 VC11 系统
set "HERE=%~dp0"
set "PORT=3001"
if exist "%HERE%.env" for /f "usebackq tokens=1,* delims==" %%A in ("%HERE%.env") do if /i "%%A"=="PORT" if not "%%B"=="" set "PORT=%%B"
if not exist "%HERE%.env" if exist "%HERE%..\.env" for /f "usebackq tokens=1,* delims==" %%A in ("%HERE%..\.env") do if /i "%%A"=="PORT" if not "%%B"=="" set "PORT=%%B"

echo ========================================
echo    停止 VC11 体育馆预约系统（端口 %PORT%）
echo ========================================
echo.

netstat -ano | findstr "LISTENING" | findstr ":%PORT%" >nul 2>nul
if errorlevel 1 goto not_running

echo 停止后浏览器将无法访问 http://localhost:%PORT%
echo.
set /p CONFIRM=确认停止服务器？(输入 Y 确认，其他任意键取消) :
if /i not "%CONFIRM%"=="Y" goto cancelled
echo.

set FOUND=0
for /f "tokens=5" %%p in ('netstat -ano ^| findstr "LISTENING" ^| findstr ":%PORT%"') do (
    echo 结束服务器进程 PID=%%p
    taskkill /PID %%p /F >nul 2>nul
    set FOUND=1
)

if "%FOUND%"=="0" goto not_running
echo.
echo [OK] 服务器已停止，数据已保存在 data.json
echo      下次使用请运行「启动系统.bat」
echo.
pause
exit /b 0

:cancelled
echo.
echo [已取消] 服务器保持运行，可直接刷新网页继续使用。
echo.
pause
exit /b 0

:not_running
echo [提示] 端口 %PORT% 当前没有本系统服务运行，无需停止。
echo.
pause
exit /b 0
