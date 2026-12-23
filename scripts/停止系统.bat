@echo off
chcp 65001 >nul
title 停止 VC11 系统

echo ========================================
echo    停止 VC11 体育馆预约系统
echo ========================================
echo.

netstat -ano | findstr "LISTENING" | findstr ":3001" >nul 2>nul
if errorlevel 1 goto not_running

echo 停止后浏览器将无法访问 http://localhost:3001
echo.
set /p CONFIRM=确认停止服务器？(输入 Y 确认，其他任意键取消) :
if /i not "%CONFIRM%"=="Y" goto cancelled
echo.

set FOUND=0
for /f "tokens=5" %%p in ('netstat -ano ^| findstr "LISTENING" ^| findstr ":3001"') do (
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
echo [提示] 服务器当前未运行，无需停止。
echo        如需使用，请运行「启动系统.bat」
echo.
pause
exit /b 0
