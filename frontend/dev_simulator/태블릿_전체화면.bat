@echo off
chcp 65001 > nul
cd /d "%~dp0"
title 태블릿 전체화면
rem 태블릿 작업 화면(tablet_weld.html)을 태블릿 모니터에 전체화면(키오스크)으로 띄움. 서버가 꺼져 있으면 먼저 켬.
curl -s -o nul -m 2 http://localhost:8770/api/robot/state
if errorlevel 1 (
  echo 시뮬레이터 서버가 꺼져 있어서 켭니다...
  start "SO-101 시뮬레이터 서버" "%~dp0시뮬레이터_실행.bat"
  for /l %%i in (1,1,30) do (
    timeout /t 1 /nobreak > nul
    curl -s -o nul -m 2 http://localhost:8770/api/robot/state && goto up
  )
  echo 서버가 30초 안에 안 켜졌어요. 시뮬레이터_실행.bat 창을 확인하세요.
  pause
  exit /b 1
)
:up
curl -s -m 5 -X POST -H "Content-Type: application/json" -d "{}" http://localhost:8770/api/robot/tablet_open
echo.
echo 태블릿 화면에 전체화면으로 띄웠어요. (닫기: 태블릿 창에서 Alt+F4)
timeout /t 3 > nul
