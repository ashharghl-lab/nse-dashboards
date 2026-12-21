@echo off
setlocal
set LOGFILE=%~dp0refresh.log
echo ================================================== >> "%LOGFILE%"
echo [%DATE% %TIME%] Starting daily Camarilla + Market Intel refresh... >> "%LOGFILE%"

echo [%DATE% %TIME%] 1/3 Annual dashboard (Nifty 500 + annual_zones.json)... >> "%LOGFILE%"
node "C:\Users\ashar\.gemini\antigravity\scratch\camarilla-annual-screener\fetch_annual_data.mjs" >> "%LOGFILE%" 2>&1
if errorlevel 1 (
  echo [%DATE% %TIME%] ERROR: Annual fetch failed. >> "%LOGFILE%"
  exit /b 1
)

echo [%DATE% %TIME%] 2/3 Monthly dashboard (Nifty 500 + Official NSE Bhavcopy Delivery)... >> "%LOGFILE%"
node "C:\Users\ashar\.gemini\antigravity\scratch\camarilla-s3-screener\fetch_data.mjs" >> "%LOGFILE%" 2>&1
if errorlevel 1 (
  echo [%DATE% %TIME%] ERROR: Monthly fetch failed. >> "%LOGFILE%"
  exit /b 1
)

echo [%DATE% %TIME%] 3/3 Market Intel dashboard (Macro, NSE Flows, Fundamentals & Filtered News)... >> "%LOGFILE%"
node "C:\Users\ashar\.gemini\antigravity\scratch\market-intel-dashboard\fetch_intel.mjs" >> "%LOGFILE%" 2>&1
if errorlevel 1 (
  echo [%DATE% %TIME%] ERROR: Market Intel fetch failed. >> "%LOGFILE%"
  exit /b 1
)

echo [%DATE% %TIME%] All 3 dashboards refreshed! >> "%LOGFILE%"
endlocal
