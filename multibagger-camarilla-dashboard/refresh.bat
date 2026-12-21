@echo off
cd /d "%~dp0"
echo Refreshing Multibagger + Dual Camarilla Dashboard...
node fetch_multibagger.mjs
echo.
echo Done! Open index.html in your browser.
pause
