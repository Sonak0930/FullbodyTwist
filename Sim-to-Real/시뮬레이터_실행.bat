@echo off
chcp 65001 > nul
cd /d "%~dp0"
title SO-101 시뮬레이터 서버
echo SO-101 시뮬레이터 서버를 켭니다. 브라우저가 열려요.
echo 코드가 바뀌면 서버가 알아서 다시 켜져요. 끄려면 이 창을 닫거나 Ctrl+C.
echo.
where python > nul 2> nul
if %errorlevel%==0 (
  python llm_check\sim_server.py %*
) else (
  py llm_check\sim_server.py %*
)
echo.
echo 서버가 꺼졌어요.
pause
