@echo off
cd /d "%~dp0"
echo ==========================================
echo        STOKPINTAR NEURAL - STARTUP
echo ==========================================
where python >nul 2>nul
if errorlevel 1 (
  echo Python was not found. Install Python 3.10-3.12 first.
  pause
  exit /b 1
)
if not exist .venv (
  echo Creating virtual environment...
  python -m venv .venv
)
call .venv\Scripts\activate.bat
 echo Installing / checking dependencies...
python -m pip install --upgrade pip
pip install -r requirements.txt
if errorlevel 1 (
  echo Dependency installation failed. Check your internet connection and Python version.
  pause
  exit /b 1
)
echo Starting StokPintar Neural...
echo Open http://127.0.0.1:5000 in your browser.
python app.py
pause
