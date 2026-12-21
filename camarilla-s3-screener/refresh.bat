@echo off
cd /d "%~dp0"
echo Refreshing Camarilla S3 Monthly Screener from Tapetide...
node fetch_data.mjs
if errorlevel 1 (
  echo Refresh failed.
  pause
  exit /b 1
)
echo Done! Open index.html in your browser to view the updated dashboard.
timeout /t 3 >nul
