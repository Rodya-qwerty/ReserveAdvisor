@echo off
cd /d "%~dp0"
if exist .venv\Scripts\python.exe (
  .venv\Scripts\python -c "import sys" 2>nul
  if errorlevel 1 python -m venv .venv
)
if not exist .venv\Scripts\python.exe (
  if exist "%USERPROFILE%\AppData\Local\Programs\Python\Python311\python.exe" (
    "%USERPROFILE%\AppData\Local\Programs\Python\Python311\python.exe" -m venv .venv
  ) else (
    python -m venv .venv
  )
)
if not exist .venv\Scripts\python.exe goto fail
.venv\Scripts\python -c "import django" 2>nul || .venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python manage.py migrate || goto fail
echo http://127.0.0.1:8000/
.venv\Scripts\python manage.py runserver 127.0.0.1:8000 --noreload
:fail
pause
