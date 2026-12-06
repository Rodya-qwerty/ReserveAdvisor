@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 24 or newer is required.
  pause
  exit /b 1
)
echo Open http://127.0.0.1:3080 after ReserveAdvisor announces it is ready.
node server\index.js
if errorlevel 1 pause
