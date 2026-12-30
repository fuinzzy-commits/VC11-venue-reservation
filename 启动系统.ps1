# VC11 体育馆预约系统启动器（PowerShell 版）：统一转调 启动系统.bat，避免两套逻辑不一致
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
$bat = Join-Path $root "启动系统.bat"
if (-not (Test-Path $bat)) {
    Write-Host "未找到 启动系统.bat，请保持项目文件完整。" -ForegroundColor Red
    Read-Host "按回车键退出"; exit 1
}
& cmd.exe /c "`"$bat`""
