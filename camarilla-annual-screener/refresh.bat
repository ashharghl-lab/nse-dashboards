@echo off
cd /d "%~dp0"
echo Refreshing Annual Camarilla S3 & S4 Screener (Nifty 500)...
node fetch_annual_data.mjs
if errorlevel 1 (
  echo Refresh failed.
  pause
  exit /b 1
)
echo Done! Open index.html in your browser.
timeout /t 3 >nul
