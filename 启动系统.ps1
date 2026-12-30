# VC11 体育馆预约系统启动器（可放项目根目录 / scripts\ / 上层大文件夹）
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$cands = @($here, (Split-Path -Parent $here))
foreach ($d in Get-ChildItem -Directory $here -ErrorAction SilentlyContinue) { $cands += $d.FullName }
$up = Split-Path -Parent $here
if ($up) { foreach ($d in Get-ChildItem -Directory $up -ErrorAction SilentlyContinue) { $cands += $d.FullName } }
$root = $cands | Where-Object { $_ -and (Test-Path (Join-Path $_ "server.js")) } | Select-Object -First 1
if (-not $root) {
    Write-Host "未找到 server.js：请把本脚本放回项目根目录（含 server.js 的文件夹）或它的上层/子目录。" -ForegroundColor Red
    Read-Host "按回车键退出"; exit 1
}
Set-Location $root

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  VC11 体育馆预约系统启动器" -ForegroundColor Cyan
Write-Host "  项目目录: $root" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
Write-Host ""

try {
    $nodeVersion = node --version 2>$null
    if (-not $nodeVersion) { throw "no node" }
    Write-Host "OK Node.js 已安装: $nodeVersion" -ForegroundColor Green
} catch {
    Write-Host "错误：未找到 Node.js（需 22.5+）" -ForegroundColor Red
    Read-Host "按回车键退出"; exit 1
}

if (-not (Test-Path "node_modules")) {
    Write-Host "正在安装项目依赖..." -ForegroundColor Yellow
    npm install
    if ($LASTEXITCODE -ne 0) { Write-Host "依赖安装失败" -ForegroundColor Red; Read-Host "按回车键退出"; exit 1 }
}

function Test-Health {
    try {
        $r = Invoke-WebRequest -Uri "http://127.0.0.1:3001/api/health" -TimeoutSec 2 -UseBasicParsing
        return ($r.Content -match '"status"\s*:\s*"ok"')
    } catch { return $false }
}

if (Test-Health) {
    Write-Host "[OK] 本系统已在运行，无需重复启动" -ForegroundColor Green
} else {
    $busy = netstat -ano | Select-String "LISTENING" | Select-String ":3001"
    if ($busy) {
        Write-Host "[X] 端口 3001 已被其他程序占用（不是本系统），请先释放端口。" -ForegroundColor Red
        Read-Host "按回车键退出"; exit 1
    }
    Write-Host "正在后台启动服务器..." -ForegroundColor Green
    Start-Process -FilePath "node" -ArgumentList "server.js" -WorkingDirectory $root -WindowStyle Minimized
}

Write-Host "[..] 正在打开启动等待界面（就绪后自动进入系统）..." -ForegroundColor Yellow
$wait = Join-Path $root "启动等待.html"
if (Test-Path $wait) { Start-Process $wait } else { Start-Process "http://localhost:3001" }
Write-Host ""
Write-Host "说明：那个最小化窗口是服务进程，请勿关闭；停止服务请运行 停止系统.bat" -ForegroundColor Gray
Start-Sleep -Seconds 2
