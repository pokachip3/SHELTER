@echo off
chcp 65001 >nul
python -B "%~dp0tools\serve.py" --open-browser %*
if errorlevel 1 pause
