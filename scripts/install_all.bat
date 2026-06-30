@echo off
setlocal EnableExtensions

set "SCRIPT_DIR=%~dp0"
set "ROOT_DIR=%SCRIPT_DIR%.."
set "REQ_FILE=%ROOT_DIR%\native\requirements.txt"
set "AUTOSTART_SCRIPT=%SCRIPT_DIR%install_autostart.ps1"
set "PYTHON_EXE="
set "CHECK_ONLY="

if /I "%~1"=="--check" set "CHECK_ONLY=1"

echo.
echo ========================================
echo Image Copy and Stitch Tool - Installer
echo ========================================
echo.

call :find_python
if not defined PYTHON_EXE (
  echo [INFO] Python was not found. Trying to install Python 3.11 with winget...
  if defined CHECK_ONLY (
    echo [CHECK] Skipping winget install in check mode.
    exit /b 0
  )

  where winget >nul 2>nul
  if errorlevel 1 (
    echo [ERROR] winget was not found, so Python cannot be installed automatically.
    echo Please install Python 3.11 or newer, then run this file again.
    echo https://www.python.org/downloads/windows/
    pause
    exit /b 1
  )

  winget install --id Python.Python.3.11 --source winget --silent --accept-package-agreements --accept-source-agreements
  if errorlevel 1 (
    echo [ERROR] Python installation failed.
    echo Please install Python 3.11 or newer manually, then run this file again.
    pause
    exit /b 1
  )

  call :find_python
)

if not defined PYTHON_EXE (
  echo [ERROR] Python may be installed, but this script still cannot find python.exe.
  echo Close this window and run install_all.bat again, or add Python to PATH.
  pause
  exit /b 1
)

echo [OK] Python: %PYTHON_EXE%

if defined CHECK_ONLY (
  echo [CHECK] Batch structure looks OK.
  exit /b 0
)

echo.
echo [INFO] Preparing pip...
"%PYTHON_EXE%" -m ensurepip --upgrade
if errorlevel 1 (
  echo [ERROR] Failed to prepare pip.
  pause
  exit /b 1
)

echo.
echo [INFO] Upgrading pip...
"%PYTHON_EXE%" -m pip install --upgrade pip
if errorlevel 1 (
  echo [ERROR] Failed to upgrade pip.
  pause
  exit /b 1
)

echo.
echo [INFO] Installing Python dependencies...
"%PYTHON_EXE%" -m pip install -r "%REQ_FILE%"
if errorlevel 1 (
  echo [ERROR] Failed to install dependencies. Check your network and Python environment.
  pause
  exit /b 1
)

echo.
echo [INFO] Installing autostart shortcut and starting local server...
powershell -NoProfile -ExecutionPolicy Bypass -File "%AUTOSTART_SCRIPT%"
if errorlevel 1 (
  echo [ERROR] Failed to install autostart shortcut.
  pause
  exit /b 1
)

echo.
echo [OK] Done.
echo.
echo Next steps:
echo 1. Open chrome://extensions
echo 2. Enable Developer mode
echo 3. Click "Load unpacked"
echo 4. Select this project folder:
echo    %ROOT_DIR%
echo.
pause
exit /b 0

:find_python
set "PYTHON_EXE="

for %%P in (
  "%LocalAppData%\Programs\Python\Python311\python.exe"
  "%LocalAppData%\Programs\Python\Python312\python.exe"
  "%LocalAppData%\Programs\Python\Python313\python.exe"
  "%ProgramFiles%\Python311\python.exe"
  "%ProgramFiles%\Python312\python.exe"
  "%ProgramFiles%\Python313\python.exe"
) do (
  if exist "%%~P" (
    set "PYTHON_EXE=%%~P"
    exit /b 0
  )
)

where py >nul 2>nul
if not errorlevel 1 (
  for /f "usebackq delims=" %%P in (`py -3 -c "import sys; print(sys.executable)" 2^>nul`) do (
    set "PYTHON_EXE=%%P"
    exit /b 0
  )
)

where python >nul 2>nul
if not errorlevel 1 (
  for /f "usebackq delims=" %%P in (`python -c "import sys; print(sys.executable)" 2^>nul`) do (
    set "PYTHON_EXE=%%P"
    exit /b 0
  )
)

exit /b 0
