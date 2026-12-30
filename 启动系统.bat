@echo off
chcp 936 >nul
setlocal EnableDelayedExpansion
title VC11 体育馆预约系统 - 启动器 v1.4.1

REM ========== 1. 定位项目根目录 ==========
set "ROOT="
if exist "%~dp0server.js" set "ROOT=%~dp0"
if not defined ROOT if exist "%~dp0..\server.js" for %%I in ("%~dp0..") do set "ROOT=%%~fI\"
if not defined ROOT for /d %%D in ("%~dp0*") do if not defined ROOT if exist "%%~fD\server.js" set "ROOT=%%~fD\"
if not defined ROOT for /d %%D in ("%~dp0..\*") do if not defined ROOT if exist "%%~fD\server.js" set "ROOT=%%~fD\"
if not defined ROOT goto no_root
cd /d "%ROOT%"
if not exist "%ROOT%logs" mkdir "%ROOT%logs" >nul 2>nul

REM ========== 2. 读取 .env 的 PORT ==========
set "PORT=3001"
if exist ".env" for /f "usebackq tokens=1,* delims==" %%A in (".env") do if /i "%%A"=="PORT" if not "%%B"=="" set "PORT=%%B"

echo ========================================
echo    VC11 体育馆预约系统 - 一键进入
echo ========================================
echo   项目目录：%ROOT%
echo   服务端口：%PORT%
echo   启动器：v1.4.1（无 Node 自动准备）
echo.
echo [%date% %time%] launcher start ROOT=%ROOT% PORT=%PORT%>>"%ROOT%logs\launcher.log"

REM ========== 3. 找 Node.js ==========
set "NODE_EXE="
for /f "delims=" %%i in ('where node 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%i"
if not defined NODE_EXE call :scan_common

set "NODE_OK=0"
if defined NODE_EXE call :check_node
if "!NODE_OK!"=="0" (
  echo [..] 未检测到可用的 Node.js（需要 22.5+），正在准备便携版运行时（首次需联网，约 33MB）...
  call :ensure_runtime
)
if "!NODE_OK!"=="0" goto node_fail

for %%I in ("%NODE_EXE%") do set "NODE_DIR=%%~dpI"
set "PATH=%NODE_DIR%;%PATH%"
set "NODE_VER="
for /f "delims=" %%v in ('"%NODE_EXE%" -v 2^>nul') do set "NODE_VER=%%v"
echo [OK] 1/3  Node.js 已就绪（%NODE_VER%，%NODE_EXE%）
echo [%date% %time%] node=%NODE_EXE% %NODE_VER%>>"%ROOT%logs\launcher.log"

REM ========== 4. 依赖 ==========
if exist "node_modules\express" goto deps_ok
echo [..] 首次运行，正在安装依赖，请稍候...
call "%NODE_DIR%npm.cmd" install
if errorlevel 1 goto deps_fail
:deps_ok
echo [OK] 2/3  项目依赖已就绪

REM ========== 5. 是否已在运行 ==========
curl -s -m 2 http://127.0.0.1:%PORT%/api/health 2>nul | findstr /C:"status" | findstr /C:"ok" >nul 2>nul
if not errorlevel 1 goto already_running

netstat -ano | findstr "LISTENING" | findstr ":%PORT%" >nul 2>nul
if not errorlevel 1 goto port_busy

echo [..] 正在启动本地服务器...
start "VC11 服务器 - 请勿关闭此窗口" cmd /k ""%NODE_EXE%" %SQLITE_FLAG% --disable-warning=ExperimentalWarning server.js"
goto open_page

:port_busy
echo [X] 端口 %PORT% 已被其他程序占用（不是本系统）。
echo     请关闭占用程序，或在 .env 中改 PORT 后重试。
goto end_fail

:already_running
echo [OK] 3/3  本系统已在运行，无需重复启动

:open_page
echo.
echo [..] 正在打开启动等待界面（就绪后自动进入系统）...
if "%VC11_NO_OPEN%"=="1" goto after_open
set "WAITPAGE="
if exist "%ROOT%启动等待.html" set "WAITPAGE=%ROOT%启动等待.html"
if not defined WAITPAGE if exist "%ROOT%scripts\启动等待.html" set "WAITPAGE=%ROOT%scripts\启动等待.html"
if not defined WAITPAGE if exist "%~dp0启动等待.html" set "WAITPAGE=%~dp0启动等待.html"
if not defined WAITPAGE if exist "%~dp0scripts\启动等待.html" set "WAITPAGE=%~dp0scripts\启动等待.html"
if defined WAITPAGE (
  REM 不能把 ?port= 拼在本地文件路径后给 start（Windows 会当成文件名去找，报“找不到文件”）
  REM 用 PowerShell 转成 file:/// URL 再带查询参数打开；失败则直接打开文件（页面会自动探测 3001~3010）
  powershell -NoProfile -Command "Start-Process ('file:///' + ('%WAITPAGE%'.Replace('\','/') -replace ' ','%20') + '?port=%PORT%')" >nul 2>nul
  if errorlevel 1 start "" "%WAITPAGE%"
) else (
  echo [提示] 未找到 启动等待.html（可能解压不完整），直接打开浏览器。
  start "" http://localhost:%PORT%
)
:after_open
echo.
echo ========================================
echo   本机访问：http://localhost:%PORT%
echo   1. 「VC11 服务器」窗口是服务进程，请勿关闭
echo   2. 本窗口可直接关闭，服务会继续运行
echo   3. 停止服务请运行「停止系统.bat」
echo   4. 其他设备访问：http://本机局域网IP:%PORT%
echo   5. 诊断日志：logs\launcher.log
echo ========================================
echo.
if "%VC11_NO_PAUSE%"=="1" exit /b 0
pause
exit /b 0

REM ========== 子程序 ==========
:scan_common
for %%P in (
  "%ProgramFiles%\nodejs\node.exe"
  "%ProgramFiles(x86)%\nodejs\node.exe"
  "%LOCALAPPDATA%\Programs\nodejs\node.exe"
  "%APPDATA%\nvm\*\node.exe"
  "%USERPROFILE%\.volta\bin\node.exe"
  "%USERPROFILE%\scoop\apps\nodejs-lts\current\node.exe"
  "%ROOT%runtime\node\node.exe"
  "%ROOT%runtime\node-v*\node.exe"
) do if not defined NODE_EXE if exist "%%~fP" set "NODE_EXE=%%~fP"
exit /b 0

:check_node
REM 版本 >= 22.5
"%NODE_EXE%" -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=5)?0:1)" >nul 2>nul
if errorlevel 1 (
  echo [提示] 检测到的 Node.js 版本低于 22.5，将自动准备便携版运行时。
  set "NODE_EXE="
  exit /b 0
)
set "NODE_OK=1"
REM 22.5~22.12 的 node:sqlite 需要开关；22.13+ 不需要
set "SQLITE_FLAG="
"%NODE_EXE%" -e "require('node:sqlite')" >nul 2>nul
if errorlevel 1 set "SQLITE_FLAG=--experimental-sqlite"
exit /b 0

:ensure_runtime
if not exist "%ROOT%runtime" mkdir "%ROOT%runtime" >nul 2>nul
set "ZIP=%ROOT%runtime\node.zip"
if exist "%ZIP%" goto extract_zip

set "NVER=v22.14.0"
set "FNAME=node-%NVER%-win-x64.zip"
set "OK=0"
call :try_dl "https://cdn.npmmirror.com/binaries/node/%NVER%/%FNAME%"
if "!OK!"=="0" call :try_dl "https://nodejs.org/dist/%NVER%/%FNAME%"
if "!OK!"=="0" (
  echo [X] 下载失败（网络不可用或被拦截）。可手动下载 %FNAME% 放到 runtime\node.zip 后重试。
  echo [%date% %time%] download failed>>"%ROOT%logs\launcher.log"
  exit /b 0
)
goto extract_zip

:try_dl
set "U=%~1"
if "!OK!"=="1" exit /b 0
echo [..] 下载 !U!
echo [%date% %time%] download !U!>>"%ROOT%logs\launcher.log"
where curl >nul 2>nul
if not errorlevel 1 (
  curl -L -m 300 -o "%ZIP%" "!U!"
  if not exist "%ZIP%" curl -L --ssl-no-revoke -m 300 -o "%ZIP%" "!U!"
)
if exist "%ZIP%" for %%F in ("%ZIP%") do if %%~zF GTR 10000000 set "OK=1"
if "!OK!"=="0" (
  echo [..] 改用 PowerShell 下载...
  powershell -NoProfile -Command "try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -Uri '!U!' -OutFile '%ZIP%' -UseBasicParsing -TimeoutSec 300 } catch { exit 1 }"
  if exist "%ZIP%" for %%F in ("%ZIP%") do if %%~zF GTR 10000000 set "OK=1"
)
exit /b 0

:extract_zip
echo [..] 正在解压运行时...
if exist "%ROOT%runtime\node" rd /s /q "%ROOT%runtime\node" >nul 2>nul
if exist "%ROOT%runtime\_x" rd /s /q "%ROOT%runtime\_x" >nul 2>nul
mkdir "%ROOT%runtime\_x" >nul 2>nul
tar -xf "%ZIP%" -C "%ROOT%runtime\_x" >nul 2>nul
if not exist "%ROOT%runtime\_x\node-*" powershell -NoProfile -Command "Expand-Archive -LiteralPath '%ZIP%' -DestinationPath '%ROOT%runtime\_x' -Force" >nul 2>nul
for /d %%D in ("%ROOT%runtime\_x\node-*") do if not exist "%ROOT%runtime\node" move "%%~fD" "%ROOT%runtime\node" >nul
rd /s /q "%ROOT%runtime\_x" >nul 2>nul
if not exist "%ROOT%runtime\node\node.exe" (
  echo [X] 解压失败，请手动解压 %ZIP% 并把 node.exe 放到 runtime\node\ 下。
  exit /b 0
)
set "NODE_EXE=%ROOT%runtime\node\node.exe"
call :check_node
echo [OK] 便携版 Node 已就绪：%NODE_EXE%
exit /b 0

:no_root
echo [X] 未找到 server.js（启动器需与项目目录在一起，或放在其上一层/子目录）。
echo     请把本脚本放回项目根目录（含 server.js 的文件夹）再运行。
if "%VC11_NO_PAUSE%"=="1" exit /b 1
pause
exit /b 1

:node_fail
echo [X] 未能准备 Node.js 运行时（详情见 logs\launcher.log）。
echo     1. 检查网络后重试
echo     2. 手动安装 Node.js 22.5+（https://nodejs.org/）后重试
echo     3. 用浏览器下载 node-v22.14.0-win-x64.zip 放到 runtime\node.zip 后重试
if "%VC11_NO_PAUSE%"=="1" exit /b 1
pause
exit /b 1

:deps_fail
echo [X] 依赖安装失败（npm install），请检查网络后重试。
echo     如网络较慢，可先执行：npm config set registry https://registry.npmmirror.com
if "%VC11_NO_PAUSE%"=="1" exit /b 1
pause
exit /b 1

:end_fail
if "%VC11_NO_PAUSE%"=="1" exit /b 1
pause
exit /b 1
