@echo off
chcp 936 >nul
schtasks /Delete /F /TN "VC11-每周清理预约记录"
echo.
pause
