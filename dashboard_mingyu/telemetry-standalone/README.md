# 텔레메트리 탭 단독 보기 (디자인 비교용)
`jaemin-telemetry` 브랜치의 관제·로그 탭만 DEMO 데이터로 띄우는 미리 빌드된 정적 폴더. 백엔드 불필요.

    cd telemetry-standalone
    python -m http.server 8001      # → http://localhost:8001

다른 브랜치 서버(예: 5174)와 포트만 다르게 열어 두 창을 나란히 비교하면 된다.
다시 만들려면 dashboard_mingyu 에서 `npx vite build -c <임시 설정>` 대신, 소스 쪽 진입점 `telemetry.html` + `src/telemetry-only/main.tsx` 를 사용 (`npm run dev` 후 /telemetry.html).
