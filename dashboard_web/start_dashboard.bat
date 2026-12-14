@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo [오류] Node.js가 설치되어 있지 않습니다. https://nodejs.org 에서 LTS 버전을 설치하세요. & pause & exit /b 1)
if not exist node_modules (echo 패키지 설치 중... & call npm install || (pause & exit /b 1))
echo 대시보드 서버 시작: http://localhost:5173
call npm run dev
pause
