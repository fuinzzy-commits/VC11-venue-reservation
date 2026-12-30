@echo off
chcp 936 >nul
title 安装 VC11 每周清理任务
set "ROOT="
if exist "%~dp0..\server.js" for %%I in ("%~dp0..") do set "ROOT=%%~fI"
if not defined ROOT for /d %%D in ("%~dp0..\*") do if not defined ROOT if exist "%%~fD\server.js" set "ROOT=%%~fD"
if not defined ROOT goto no_root
set "SCRIPT=%ROOT%\scripts\cleanup-reservations.js"
set "NODE="
for /f "delims=" %%N in ('where node 2^>nul') do if not defined NODE set "NODE=%%N"
if not defined NODE goto no_node
echo 项目目录：%ROOT%
echo Node：%NODE%
schtasks /Create /F /SC WEEKLY /D SUN /ST 03:00 /TN "VC11-每周清理预约记录" /TR "\"%NODE%\" \"%SCRIPT%\" --days 30 --quiet"
if errorlevel 1 goto fail
echo.
echo [OK] 已创建计划任务「VC11-每周清理预约记录」：每周日 03:00 删除 30 天前的预约/候补/时段/通知
echo      手动立即清理一次：node scripts\cleanup-reservations.js --days 30
echo      查看任务：schtasks /Query /TN "VC11-每周清理预约记录" /V /FO LIST
goto end
:no_root
echo [X] 未找到项目根目录（server.js）
goto end
:no_node
echo [X] 未找到 node，请先安装 Node.js 22.5+
goto end
:fail
echo [X] 创建计划任务失败（可尝试右键以管理员身份运行）
:end
echo.
pause
