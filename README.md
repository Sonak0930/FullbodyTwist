# FullbodyTwist · 선박 보호도장 로봇

선체를 칸으로 나눠 결함을 찾고, 할 작업을 정해 로봇팔(SO-101)로 시연하고, 결과를 검사·기록하는 시스템이다.
실물 시연은 선체 대신 펜 태블릿(Kamvas) 화면 위에서 한다.

## 전체 흐름

```mermaid
flowchart LR
  CV["cv<br/>결함 탐지 모델 학습"] -->|가중치| SUP
  ENV["device<br/>온습도 센서(지금은 가짜)"] -->|환경 값| SUP
  UI["frontend :5174<br/>대시보드 · 태블릿 화면"] -->|작업 시작| SUP["backend/supervisor<br/>탐지 → 판단 → 경로 → 검사"]
  SUP -->|실행 결과 파일| UI
  SUP -->|관절 명령| ARM["Sim-to-Real/so101_control<br/>로봇팔 제어"]
  ARM -->|펜 접촉| TAB["Kamvas 태블릿"]
  TAB -->|pen_hid.py| SIM["Sim-to-Real 서버 :8770<br/>팔·펜 상태, 정지"]
  SIM <-->|/api/robot| UI
  SUP -->|"실물 작업 기록<br/>POST /ingest"| API["backend :8000<br/>FastAPI, Q&A"]
  SIM -->|"로봇 상태 /ws/robot"| API
  API <--> DB[("backend/data<br/>SQLite · 이미지")]
  API -->|"조회 GET /api"| UI
```

## 폴더

| 폴더 | 역할 | 설명서 |
|---|---|---|
| `frontend/` | 3D 관제 대시보드와 태블릿 화면 (React). **대시보드는 이 폴더만 고친다** | [README](frontend/README.md) |
| `backend/` | 조회·기록 API, DB, Q&A·보고서 (FastAPI) | `main.py` 첫머리 |
| `backend/supervisor/` | 결함 탐지 → 작업 판단 → 경로 → 실행 → 재검사 | [README](backend/supervisor/README.md) |
| `Sim-to-Real/` | 로봇팔 제어, 보정, 시뮬레이터 서버, 실험 기록 | [README](Sim-to-Real/README.md) |
| `cv/` | 결함 탐지 모델 라벨링·학습·평가 | [README](cv/README.md) |
| `device/` | 환경 센서 (지금은 기상청 데이터로 흉내) | |
| `fabrication/` | 직접 제작하는 부품의 3D 프린팅 파일 (펜 공구) | [README](fabrication/README.md) |
| `docs/` | 보고서, 발표 자료 | |
| (`archive` 브랜치) | 더 쓰지 않는 예전 버전. main에서 빼고 [`archive` 브랜치](https://github.com/Sonak0930/FullbodyTwist/tree/archive/archive)에만 둔다. 고치지 않는다 | [README](https://github.com/Sonak0930/FullbodyTwist/blob/archive/archive/README.md) |

## 켜는 법

터미널을 따로 열어 저장소 루트에서 하나씩 실행한다.

| 순서 | 무엇 | 명령 | 필요한 때 |
|---|---|---|---|
| 1 | 팔·태블릿 서버 (8770) | `cd Sim-to-Real; python llm_check/sim_server.py --no-browser` | 실물 팔, 태블릿 |
| 2 | 펜 입력 | `cd Sim-to-Real; python llm_check/pen_hid.py` | 실물 팔, 태블릿 |
| 3 | 백엔드 (8000) | `cd backend; uvicorn main:app --port 8000` | 관제 기록, Q&A |
| 4 | 화면 (5174) | `cd frontend; npm install; npm run dev` | 항상 |

- 대시보드: <http://localhost:5174>, 태블릿: <http://localhost:5174/tablet.html>
- 백엔드 설정은 `backend/.env.example`을 `backend/.env`로 복사해 채운다. 기본은 가짜 데이터다. 실제 작업을 기록하려면 `PROCESS_SOURCE=ingest`, `ROBOT_SOURCE=sim_ws`로 둔다.
- DB(`backend/data/work.db`)와 사진은 백엔드를 켠 PC에만 있다 (git에 올라가지 않음). 쓰기도 읽기도 API를 거친다. `recorder.py`는 가짜 데이터를 넣는 개발용이다.
- 대시보드에서는 **실물 팔 작업만** DB에 기록한다. 가상 작업은 화면에서만 재생된다. 백엔드가 꺼져 있으면 작업은 그대로 돌지만 기록은 남지 않는다.
- 기록을 시험할 때는 명령줄에서 `--backend`를 직접 준다. 실물이 아니면 출처가 `fake`로 남는다.
- 화면의 포트나 백엔드 주소를 바꾸려면 `frontend/.env.local`에 `VITE_PORT`, `VITE_API_TARGET`을 적는다 (git에 올라가지 않는다).
- 실물 팔을 움직이기 전에 태블릿이 전체화면인지, 펜 신호가 들어오는지 확인한다. 긴급 정지는 F4.

## 폴더 사이의 약속

한쪽을 바꾸면 다른 쪽도 같이 봐야 하는 곳이다.

| 파일 | 같이 쓰는 곳 |
|---|---|
| `backend/supervisor/contract.json` | 공구·단계·결함 이름. supervisor와 frontend |
| `backend/supervisor/schema.py` | 작업·경로 형식. supervisor와 frontend |
| `Sim-to-Real/sim_local/tool_buttons.json` | 태블릿 공구 칸 위치. frontend와 로봇팔 제어 |
| `frontend/public/assets/rendered_tiles/` | 칸 사진과 정답 라벨. frontend, supervisor, cv |

## 아직 이어지지 않은 곳 (2026-12-15)

1. **관리자 확인에 답해도 작업이 이어지지 않는다.** 답은 DB에 저장되지만 수퍼바이저가 읽지 않는다.
2. **대시보드 비상정지 버튼은 대시보드에서 시작한 실물 작업에만 팔까지 전달된다.** 다른 스크립트로 움직이는 팔은 F4로 멈춘다. 화면이 부르는 `POST /estop`은 백엔드에 없다.
3. **LIVE 모드의 기본 로봇 주소가 맞지 않는다.** 화면은 8000번의 `/ws/robot`에 붙지만, 이 주소는 8770번 서버에 있다.
4. **개발 서버가 작업 실행까지 맡고 있다.** 수퍼바이저 실행과 태블릿 중계가 `vite.config.ts` 안에 있어, 빌드한 화면만으로는 동작하지 않는다.
5. **웹과 수퍼바이저의 경로가 3개 작업에서 다르다** (`blast`, `vacuum_blow`, `spray_coat`). `python -m backend.supervisor.tests.test_web_paths`로 확인한다.
6. **검사 값 일부와 환경 센서는 모의 값이다.**
