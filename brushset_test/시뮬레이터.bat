@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Surface treatment simulator

where python >nul 2>nul
if not errorlevel 1 (
    python "%~dp0serve.py"
) else (
    where py >nul 2>nul
    if errorlevel 1 (
        echo Python is required to run this simulator.
    ) else (
        py -3 "%~dp0serve.py"
    )
)

if errorlevel 1 pause
