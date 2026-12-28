@echo off
title InkSheet PDF Editor (Web)
cd /d "%~dp0"
if not exist "dist\index.html" (
  echo Building InkSheet website for the first time...
  call npm run build
)
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 1 http://127.0.0.1:4173/health; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }"
if %ERRORLEVEL% EQU 0 (
  start "" "http://127.0.0.1:4173"
  exit /b 0
)
node server.js --open
