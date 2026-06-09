@echo off
setlocal
echo ============================================================
echo   XGBoost Roulette AI Prediction Service
echo   Starting Python server on port 3030...
echo ============================================================
echo.

REM Find Python - check 'python' first (Windows), then 'python3' (Linux/WSL)
set "PYTHON="

where python >nul 2>&1
if %errorlevel% equ 0 (
    set "PYTHON=python"
    echo [OK] Found: python
) else (
    where python3 >nul 2>&1
    if !errorlevel! equ 0 (
        set "PYTHON=python3"
        echo [OK] Found: python3
    )
)

if "%PYTHON%"=="" (
    echo.
    echo [ERROR] Python not found!
    echo.
    echo Please install Python 3.8+ from: https://www.python.org/downloads/
    echo.
    echo IMPORTANT: During installation, check:
    echo   [x] "Add Python to PATH"
    echo   [x] "Add Python to environment variables"
    echo.
    echo After installing, close and reopen this terminal, then run start.bat again.
    echo.
    pause
    exit /b 1
)

echo Using: %PYTHON%
%PYTHON% --version
echo.

REM Install dependencies
echo Installing dependencies...
%PYTHON% -m pip install xgboost flask flask-cors numpy scikit-learn --quiet
echo.

REM Start the server
echo Starting XGBoost Server...
echo.
echo ============================================================
echo   Server URL: http://localhost:3030
echo   Add this URL to Settings ^> Server URL in the app
echo ============================================================
echo.

cd /d "%~dp0"
%PYTHON% index.py

pause
