# 선박 보호도장 Physical AI 3D 관제 대시보드 (React + Three.js)

클로드 아티팩트의 **SO-101 실제 CAD 3D 로봇팔 모델**(`parts.json` + `kits.json` + Kamvas 22 Plus 리깅)과 역기구학(IK)을 그대로 탑재한 **60fps 3D 관제 대시보드**입니다.


> 2026-12-14: `dashboard_mingyu/`를 복사해 만든 폴더. 팀원이 같은 날 올린 수정 중 버그 있는 것을 빼고 추가 수정을 더한 버전이다. `dashboard_mingyu/`는 팀원 작업용으로 그대로 둔다. 두 폴더는 개발 서버 포트(5174)가 같아 동시에 켜지 않는다.

---

## 1. 실행 방법

```powershell
cd frontend
npm run dev
```

- 브라우저에서 `http://localhost:5173` 접속
- 초기 실행 시 **데모 모드**로 즉시 동작하며, 업로드하신 선박 외판 이미지(`public/assets/hull_plate.jpg`) 위를 SO-101 로봇팔이 60fps로 주행합니다.
- 3D 태블릿 화면 위 임의 지점을 **클릭**하면 내장 IK(`So101Scene.solveIK`)로 해당 좌표까지 실시간 이동합니다.

---

## 2. 외부 FastAPI 서버 연동 및 `WS /ws/robot`

우측 상단 **설정** 또는 좌측 상단 `DEMO 모드` 배지를 클릭해 `LIVE FastAPI`로 전환하면 아래 6개 엔드포인트와 연동합니다. (`vite.config.ts`의 `/api` 프록시로 로컬 개발 시 CORS 문제를 우회합니다.)

- `GET /progress` · `GET /results`: 2초 주기 관제 그래프·검사 결과·로그 조회
- `WS /ws/robot`: 실시간 3D 로봇팔 제어 (두 가지 방식 모두 지원)
  - **관절 각도 직접 전송**: `joints` (`J1`~`J6` 또는 6원소 배열, 라디안/도 자동 판별)를 보내면 6축이 부드럽게 보간 구동
  - **목표 좌표 전송**: `x`, `y` (`0..300`, `0..200 mm`), `contact`만 보내도 내장 IK가 6축 자세를 자동 계산해 이동
- `POST /qa`, `POST /report`, `GET /images/{id}`: Q&A 질의응답 및 보고서 생성

> **참고**: FastAPI에서 다른 출처(`localhost:5173`)를 직접 호출할 경우에만 `CORSMiddleware`를 허용해 주세요.

---

## 3. 로컬 Qwen (Ollama) 연동

**설정 → Q&A · 리포트 LLM 엔진 → 로컬 Ollama (Qwen)** 선택 시 `/ollama` 프록시를 통해 `http://localhost:11434`의 Qwen 모델(`qwen2.5:7b`, `qwen3.5:9b`, `qwen3.5:4b` 등)과 읽기 전용 JSON 근거로 질의응답·보고서를 생성합니다.

## 슈퍼바이저 작업 후 영상 렌더 (`render.html`)

`render.html` (`src/render/main.ts`)은 화면용 페이지가 아니라 슈퍼바이저(`backend/supervisor/`)가 `--render` 옵션으로 부르는 렌더 전용 페이지다. 슈퍼바이저의 공구 경로(판 mm)를 `src/features/surface/infrastructure/SurfaceWorkRenderer.ts`로 판 이미지에 그려 돌려준다. `SurfaceWorkRenderer.ts`를 고치면 슈퍼바이저 결과 영상도 같이 바뀐다. 자세한 내용은 `backend/supervisor/README.md`의 '작업 후 영상 렌더'.

## 코드 구조

`src/MODULES.md` 참고: 도메인별 모듈(vessel · surface · tooling · robot · telemetry · qa-report)과 공유 커널(shared), 층(domain · application · infrastructure · ui).
