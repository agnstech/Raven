@echo off
setlocal
cd /d "%~dp0"
if not exist "..\dist\accounting\index.html" (
  echo Raven needs its built web files. Run vp run build:accounting from the repository root.
  pause
  exit /b 1
)
node.exe --version >nul 2>&1
if errorlevel 1 (
  echo Install Node.js 24.22 or newer, then open this file again.
  pause
  exit /b 1
)
node.exe server\start.ts --open
if errorlevel 1 pause
