@echo off
chcp 936 >nul
title 允许其他设备访问 VC11 系统（防火墙放行）
net session >nul 2>&1
if errorlevel 1 (
    echo 需要管理员权限，正在请求提升……
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)
set "ROOT="
if exist "%~dp0..\server.js" for %%I in ("%~dp0..") do set "ROOT=%%~fI"
if not defined ROOT if exist "%~dp0server.js" for %%I in ("%~dp0") do set "ROOT=%%~fI"
if not defined ROOT for /d %%D in ("%~dp0..\*") do if not defined ROOT if exist "%%~fD\server.js" set "ROOT=%%~fD"
set "PORT=3001"
if defined ROOT if exist "%ROOT%\.env" for /f "usebackq tokens=1,* delims==" %%A in ("%ROOT%\.env") do if /i "%%A"=="PORT" if not "%%B"=="" set "PORT=%%B"

echo 正在放行 TCP 端口 %PORT% 的入站访问……
netsh advfirewall firewall delete rule name="VC11 体育馆预约系统" >nul 2>nul
netsh advfirewall firewall add rule name="VC11 体育馆预约系统" dir=in action=allow protocol=TCP localport=%PORT% profile=any enable=yes
if errorlevel 1 goto fail
echo.
echo [OK] 已添加防火墙入站规则「VC11 体育馆预约系统」(TCP %PORT%，所有网络配置)。
echo      其他设备（同一 Wi-Fi/热点）现在可用 http://本机IP:%PORT% 打开系统。
echo      本机 IP 可在启动后的服务器窗口或登录页底部看到。
goto end
:fail
echo [X] 添加失败，请检查防火墙服务是否开启。
:end
echo.
pause
