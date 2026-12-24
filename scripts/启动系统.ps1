# VC11 体育馆预约系统启动器
# 使用方法：右键点击此文件，选择"使用 PowerShell 运行"
Set-Location (Join-Path $PSScriptRoot "..")

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  VC11 体育馆预约系统启动器" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
Write-Host ""

try {
    $nodeVersion = node --version 2>$null
    if (-not $nodeVersion) { throw "no node" }
    Write-Host "✅ Node.js 已安装: $nodeVersion" -ForegroundColor Green
} catch {
    Write-Host "❌ 错误：未找到 Node.js" -ForegroundColor Red
    Write-Host "请先安装 Node.js: https://nodejs.org/" -ForegroundColor Yellow
    Read-Host "按回车键退出"
    exit 1
}

if (-not (Test-Path "node_modules")) {
    Write-Host "📦 正在安装项目依赖..." -ForegroundColor Yellow
    npm install
    if ($LASTEXITCODE -ne 0) {
        Write-Host "❌ 依赖安装失败" -ForegroundColor Red
        Read-Host "按回车键退出"
        exit 1
    }
}

function Test-ServerRunning {
    $conn = Get-NetTCPConnection -LocalPort 3001 -State Listen -ErrorAction SilentlyContinue
    if ($conn) { return $true }
    $netstatLine = netstat -ano | Select-String "LISTENING" | Select-String ":3001"
    return [bool]$netstatLine
}

if (Test-ServerRunning) {
    Write-Host "[OK] 服务器已在运行，无需重复启动" -ForegroundColor Green
} else {
    Write-Host "🚀 正在后台启动服务器..." -ForegroundColor Green
    Start-Process -FilePath "node" -ArgumentList "server.js" -WindowStyle Minimized
}

Write-Host "[..] 正在打开启动等待界面（就绪后自动进入系统）..." -ForegroundColor Yellow
Start-Process (Join-Path $PSScriptRoot "启动等待.html")
Write-Host ""
Write-Host "说明：那个最小化的窗口是服务器进程，请勿关闭；用完后运行「停止系统.bat」。" -ForegroundColor Gray
Start-Sleep -Seconds 4
