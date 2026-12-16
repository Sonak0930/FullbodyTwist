@echo off
chcp 65001 >nul
cd /d "%~dp0"
title YOLO training pipeline

set "PYTHON=%~dp0..\..\..\..\..\.venv_yolo\Scripts\python.exe"
if not exist "%PYTHON%" (
    echo The project's .venv_yolo environment is missing.
    echo Install the pipeline dependencies before running this launcher.
    pause
    exit /b 1
)

"%PYTHON%" "%~dp0serve.py"
if errorlevel 1 pause
