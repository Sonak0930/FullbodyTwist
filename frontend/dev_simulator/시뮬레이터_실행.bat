@echo off
chcp 65001 > nul
cd /d "%~dp0"
title SO-101 시뮬레이터 서버
set PY=python
where python > nul 2> nul
if not %errorlevel%==0 set PY=py
echo 1) 로봇 연결 서버(8770)를 새 창으로 켭니다: 실물 팔 · 펜 값 · 정지. 옵션 예: 시뮬레이터_실행.bat --robot COM5
start "SO-101 로봇 연결 서버 (8770)" %PY% ..\..\backend\supervisor\nodes\control\robot\robot_server.py %*
timeout /t 2 > nul
echo 2) 개발 시뮬레이터 서버(8771)를 켭니다. 브라우저는 8770 주소로 열려요.
echo 코드가 바뀌면 개발 서버만 다시 켜지고, 로봇 연결은 끊기지 않아요. 끄려면 두 창을 닫거나 Ctrl+C.
echo.
%PY% server\sim_server.py
echo.
echo 서버가 꺼졌어요.
pause
