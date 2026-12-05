@echo off
rem Open the Weather Style web app at http://localhost:8000 (needed for Google Drive sign-in).
rem Google sign-in only works on https:// pages or http://localhost, not on file:// pages.
rem Keep this window open while using the app. Close it to stop.
cd /d "%~dp0"
set "PORT=8000"
set "PY="
where py >nul 2>nul && set "PY=py -3"
if not defined PY if exist "%USERPROFILE%\anaconda3\python.exe" set "PY="%USERPROFILE%\anaconda3\python.exe""
if not defined PY if exist "%USERPROFILE%\miniconda3\python.exe" set "PY="%USERPROFILE%\miniconda3\python.exe""
if not defined PY if exist "%ProgramData%\anaconda3\python.exe" set "PY="%ProgramData%\anaconda3\python.exe""
if not defined PY if exist "%LocalAppData%\Programs\Python\Python313\python.exe" set "PY="%LocalAppData%\Programs\Python\Python313\python.exe""
if not defined PY if exist "%LocalAppData%\Programs\Python\Python312\python.exe" set "PY="%LocalAppData%\Programs\Python\Python312\python.exe""
if not defined PY if exist "%LocalAppData%\Programs\Python\Python311\python.exe" set "PY="%LocalAppData%\Programs\Python\Python311\python.exe""
if not defined PY python -c "import sys" >nul 2>nul && set "PY=python"
if not defined PY (
  echo Python was not found on this PC.
  echo Install Python from https://www.python.org or use the GitHub Pages address instead.
  echo See README section 5.
  pause
  exit /b 1
)
echo Starting local server: http://localhost:%PORT%/index.html
echo Keep this window open while using the app. Press Ctrl+C or close the window to stop.
start "" /b cmd /c "ping -n 3 127.0.0.1 >nul & start http://localhost:%PORT%/index.html"
%PY% -m http.server %PORT% --bind 127.0.0.1
pause
