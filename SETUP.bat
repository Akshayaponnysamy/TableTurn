@echo off
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 goto nonode
node setup.mjs
pause
exit /b

:nonode
echo Node.js install nahi hai. https://nodejs.org se LTS version install karo, phir dobara chalao.
pause
exit /b 1
