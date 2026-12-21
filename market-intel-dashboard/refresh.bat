@echo off
cd /d "%~dp0"
echo Refreshing Market Intel Dashboard (Free Public Sources)...
node fetch_intel.mjs
if errorlevel 1 (
  echo Refresh failed.
  pause
  exit /b 1
)
echo Done! Open index.html in your browser.
timeout /t 3 >nul
