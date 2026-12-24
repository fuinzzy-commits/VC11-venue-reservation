# VC11 体育馆预约系统启动器
# 使用方法：右键点击此文件，选择"使用 PowerShell 运行"
Set-Location (Join-Path $PSScriptRoot "..")

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  VC11 体育馆预约系统启动器" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
Write-Host ""

# 检查 Node.js 是否安装
try {
    $nodeVersion = node --version 2>$null
    if (-not $nodeVersion) {
        Write-Host "❌ 错误：未找到 Node.js" -ForegroundColor Red
        Write-Host "请先安装 Node.js: https://nodejs.org/" -ForegroundColor Yellow
        Write-Host ""
        Pause
        exit 1
    }
    Write-Host "✅ Node.js 已安装: $nodeVersion" -ForegroundColor Green
    Write-Host ""
} catch {
    Write-Host "❌ 错误：未找到 Node.js" -ForegroundColor Red
    Write-Host "请先安装 Node.js: https://nodejs.org/" -ForegroundColor Yellow
    Write-Host ""
    Pause
    exit 1
}

# 检查依赖是否已安装
if (-not (Test-Path "node_modules")) {
    Write-Host "📦 正在安装项目依赖..." -ForegroundColor Yellow
    Write-Host ""
    npm install
    if ($LASTEXITCODE -ne 0) {
        Write-Host "❌ 依赖安装失败" -ForegroundColor Red
        Pause
        exit 1
    }
    Write-Host "✅ 依赖安装完成" -ForegroundColor Green
    Write-Host ""
} else {
    Write-Host "✅ 依赖已安装" -ForegroundColor Green
    Write-Host ""
}

# 检查数据文件
if (-not (Test-Path "data.json")) {
    Write-Host "⚠️  数据文件不存在，将使用默认数据" -ForegroundColor Yellow
    Write-Host ""
}

# 端口占用检测（兼容不同 PowerShell 版本）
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

    $waited = 0
    while ($waited -lt 15 -and -not (Test-ServerRunning)) {
        Start-Sleep -Seconds 1
        $waited++
    }

    if (-not (Test-ServerRunning)) {
        Write-Host "❌ 服务器启动超时，请手动执行 node server.js 检查错误" -ForegroundColor Red
        Read-Host "按回车键退出"
        exit 1
    }
    Write-Host "[OK] 服务器已启动" -ForegroundColor Green
}

Write-Host ""
Write-Host "[..] 正在打开系统页面..." -ForegroundColor Yellow
Start-Process "http://localhost:3001"

Write-Host ""
Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  已进入系统！请切到浏览器窗口使用。" -ForegroundColor Green
Write-Host ""
Write-Host "  说明：" -ForegroundColor Gray
Write-Host "  - localhost 是本机地址，全程不联网、不依赖外网" -ForegroundColor Gray
Write-Host "  - 数据保存在本地 data.json，重启不丢失" -ForegroundColor Gray
Write-Host "  - 那个最小化的窗口是服务器，请勿关闭" -ForegroundColor Gray
Write-Host "  - 用完后请运行「停止系统.bat」关闭服务" -ForegroundColor Gray
Write-Host "========================================" -ForegroundColor Cyan
Start-Sleep -Seconds 5