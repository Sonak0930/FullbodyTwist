# 모듈 구조 (DDD, 2026-12-14)

화면 기능을 **도메인(업무 덩어리)별 모듈**로 나눴습니다. 모듈마다 같은 4층을 씁니다.

| 층 | 들어가는 것 | 기대는 방향 |
|---|---|---|
| `domain/` | 업무 규칙 · 타입 · 상수 (React, three.js, fetch 없음) | 아무 데도 안 기댐 (공유 커널만) |
| `application/` | 여러 규칙을 묶어 흐름을 만드는 것 (공정 단계 만들기, 상태 훅) | domain |
| `infrastructure/` | 바깥과 닿는 것: three.js 장면, 캔버스 렌더, FastAPI/WS, DEMO 데이터 | domain, application |
| `ui/` | React 화면 | 셋 다 |

## 모듈 지도

```
src/
├─ App.tsx, main.tsx          앱 껍데기 (탭 4개 + E-STOP)
├─ app/                       설정 서랍 · AppSettings
├─ shared/                    공유 커널 (여러 모듈이 같이 씀, 바꿀 때 상의)
│  ├─ domain/process.ts         흐름도 15노드 PROCESS_SPECS · FSM_STATES
│  ├─ domain/workCell.ts        작업 칸 id · 사분면(q1~q4) · 태블릿 mm ↔ 판 mm
│  ├─ domain/types.ts           FSMState, DataSourceMode, LLMEngineMode, ZoneRect
│  ├─ infrastructure/apiClient.ts  FastAPI · Ollama · 로봇 WebSocket
│  └─ infrastructure/tabletSync.ts 대시보드 ↔ 태블릿 화면 동기화 채널
└─ features/
   ├─ vessel/      선체 · 작업 위치 (3D 관제 오른쪽 패널)
   │  └─ ui/ ShipContextPane, HoloShipMap(작업 위치 카드), LocMini
   ├─ surface/     표면 공정 · 결함 (판 위에서 일어나는 일)
   │  ├─ domain/ DefectLayer(결함 레이어), JointBands(용접 이음 띠)
   │  ├─ application/ DefectPipeline(결함 → 공구 → 공정 단계, 공개 입구)
   │  │   └─ pipeline/ 수퍼바이저 노드와 같은 이름으로 나눔 (2단계, 동작은 그대로):
   │  │      types(schema.py) · detection(detection.py) · decision(decision.py) · planning(planning.py)
   │  │      · execution(control.py + 작업 후 영상: 공구가 지나간 띠의 결함 떼기) · stages(supervisor.py 단계 루프)
   │  │      검사(inspection.py)에 해당하는 코드는 아직 So101Scene 안에 있음 (E1~E5 단계 처리)
   │  │      경로 규칙(2026-12-14): 작업 단위·순서는 수퍼바이저(대상마다 작업 = PipelineStage.tasks, 가까운 순),
   │  │      경로 모양·범위는 웹. 수퍼바이저 planning.py 가 같은 규칙 → backend/supervisor/tests/test_web_paths.py
   │  ├─ infrastructure/ SurfaceWorkRenderer(판 그리기 · DFT), retouchTile
   │  │   결함 두 목록 (So101Scene, 2026-12-14): activeDefects = 실제(칸 정답 라벨, tileDetections.fetchTruthDefects) → 공구 제거·결함 레이어·높이,
   │  │     perceivedDefects = 인식(고른 탐지 결과) → 판단·경로·라벨 표시·진행 수. 못 찾은 결함은 남고, 칠(06·07 공구)은 덮지만
   │  │     높이 지도(SurfaceWorkRenderer.setReliefDefects, DEFECT_HEIGHT_MM)에 남아 3D 판에 볼록하게 보인다. 끝까지 건너뛰기도 강제 제거 없음
   │  │   작업 시작(RobotSimView.handleStartFullPipeline) = 개발 서버 /supervisor-runs/<칸>?detect= 로 수퍼바이저 실행 → fromPlannedTasks 로 재생
   │  │   tileDetections: 탐지 방식 정답 / YOLO (기본) / YOLO (파인튜닝) → 수퍼바이저 DetectionNode 의 labels/base/finetune 모드 (개발 서버 /detection-node/<칸>?mode=)
   │  └─ ui/ ProcessFlow(공정 흐름 카드)
   ├─ tooling/     공구 · 검사 장비 (T1~T9, CAM, INS)
   │  ├─ domain/ toolCatalog, wiperState
   │  ├─ infrastructure/ ToolEffects, ToolSurfaceFX(PBR), Roller/Wiper/InspectionRig 빌더, RealDeviceModels
   │  └─ ui/ ToolDebugPanel
   ├─ robot/       SO-101 실행 셀 (3D 관제 · 모사 실험이 같은 RobotSimView를 씀)
   │  ├─ domain/ types (RobotTelemetry, SceneLiveSample, 리볼버)
   │  ├─ infrastructure/ So101Scene(장면 · IK), CollisionCheck, MountFixtureBuilder, demoMotion
   │  └─ ui/ RobotSimView, JointLabels3D
   ├─ supervisor/  수퍼바이저(backend/supervisor)와 같이 쓰는 계약 (1단계: 형식·이름 맞추기)
   │  ├─ domain/ contract (backend/supervisor/contract.json 을 그대로 읽음, schema.py 형식 타입)
   │  └─ application/ toPlannedTasks (웹 전공정 단계 → 수퍼바이저 PlannedTask, 경로는 그대로)
   │                  fromPlannedTasks (수퍼바이저 paths.json → 웹 단계 경로, '시연 → 수퍼바이저 경로 재생'.
   │                  실행 결과는 vite.config.ts 의 /supervisor-runs 가 backend/supervisor/output 에서 읽어 줌)
   ├─ telemetry/   텔레메트리 탭 (먼저 분리됨, 자기 README 규칙. api=infrastructure, hooks=application, components=ui)
   └─ qa-report/   QA 리포트 탭
      ├─ domain/ types (QAMessage, ReportResult)
      ├─ infrastructure/ demoQa (DEMO 답변 · 보고서)
      └─ ui/ QaReportView
```

탭과 모듈: **3D 관제** = robot + vessel + surface(공정 흐름) · **모사 실험** = robot + tooling + surface · **텔레메트리** = telemetry · **QA 리포트** = qa-report.
`tablet/`(태블릿 전체 화면), `render/`(슈퍼바이저 렌더 페이지)는 별도 진입 페이지로 그대로 두고 모듈을 가져다 씁니다.

## 규칙
- 다른 모듈은 되도록 그 모듈의 `index.ts`(공개 입구)로 가져온다. 모듈 안쪽은 자유롭게 고친다.
- `domain/`에는 React · three.js · fetch를 넣지 않는다.
- 공유 커널(`shared/`)과 `features/telemetry`의 공개 타입은 여러 모듈이 쓰므로 바꿀 때 먼저 알린다.

## 옛 경로
`src/three/*`, `src/components/*`, `src/utils/tabletSync.ts`, `src/utils/retouchTile.ts`, `src/api/client.ts`는
새 위치를 다시 내보내는 한 줄짜리 파일(shim)로 남아 있습니다. 예전 import가 그대로 동작하지만, **코드는 새 위치에서 고칩니다.**
`src/types.ts`, `src/api/mockData.ts`도 같은 방식의 입구입니다. 진행 중인 작업이 다 옮겨 가면 shim은 지워도 됩니다.

## 다음에 나눌 것 (이번엔 파일 이동만, 동작은 그대로)
- `DefectPipeline.ts`: 결함→공구 규칙(domain)과 공정 단계 만들기(application)가 한 파일에 섞여 있음
- `So101Scene.ts`(약 4천 줄): IK · 공구 교환 · 장면 구성 · DFT 토글이 한 클래스에 있음
- `RobotSimView.tsx`: 3D 관제와 모사 실험 화면 배치가 같이 있음
