# 텔레메트리 모듈 (`src/features/telemetry`)

텔레메트리 탭(진행률 · 합격률 · 4대 공정/15노드 B1~E5 · 재검사 이력 · 시간순 로그 · 2초 갱신 · DEMO/LIVE)을
**이 폴더 하나**가 맡습니다. 담당자는 이 폴더 안을 자유롭게 고치면 되고, 다른 사람 작업과 겹치지 않습니다.

## 폴더 구성 (파일 하나 = 역할 하나)

| 파일 | 하는 일 |
|---|---|
| `index.ts` | **공개 입구.** 앱의 다른 파일은 여기서만 import 한다 |
| `types.ts` | 데이터 계약: `ProgressData`, `ResultsData`, `TelemetryState` … |
| `api/telemetryApi.ts` | 데이터 출처: DEMO 데이터 또는 FastAPI `GET /progress`, `GET /results`, `GET /reviews?status=all` |
| `api/normalize.ts` | 서버 JSON → 타입 변환 (필드 별칭 처리) |
| `api/demoData.ts` | DEMO 모드 가짜 데이터 |
| `hooks/useTelemetry.ts` | 상태: 2초 자동 조회, DEMO/LIVE 전환, 실패 메시지 |
| `components/TelemetryView.tsx` | 탭 화면 배치 (빈 화면 · 오류 배너 · 아래 칸들) |
| `components/KpiCards.tsx` | 상단 KPI 4칸 |
| `components/ProgressTree.tsx` | 진행률 트리: 날짜(작업 수·완료·통과·통과율) → 작업 → 단계 → 시도 → 관리자 확인, 눌러서 펼침 |
| `api/progressTree.ts` | `/progress`(runs) · `/results`(items) · `/reviews` 를 트리로 묶기 |
| `api/progressTreeDemo.ts` | DEMO 모드 트리 가짜 데이터 |
| `stages.ts` | 트리 단계 순서·이름 (백엔드 db.STAGES 16단계와 같게), 시도 한도, 기본 합격 기준(남은 비율 ≤ 10%) |
| `components/FlowProcessTable.tsx` | 흐름도 기준 15단계 표 |
| `components/WorkLogTable.tsx` | 시간순 로그 · 필터 · 원시 JSON |
| `telemetry.css` | 이 탭에서만 쓰는 스타일 |

## 바깥과 닿는 곳 (여기만 바꿀 때 팀에 알리기)

**밖으로 내보내는 것** (`index.ts`)
- `useTelemetry({ dataSource, fastapiUrl, autoRefresh })` → `{ progress, results, reviewsRaw, error, refresh }`
  - `App.tsx`가 한 번 호출하고, `progress`/`results`를 상태 표시(FSM·환경 게이트), 3D 관제, QA 리포트가 **읽기만** 한다.
- `<TelemetryView dataSource telemetry onSwitchDemo />`
- 타입: `ProgressData`, `ResultsData`, `ProcessItem`, `InspectionItem`, `LogEntry`, `EnvironmentGate`
  (`src/types.ts`가 같은 타입을 다시 내보내 예전 import 경로도 그대로 동작)

**밖에서 가져오는 것** (읽기만)
- `src/types.ts`의 `DataSourceMode`, `FSMState`
- `src/api/mockData.ts`의 `PROCESS_SPECS` (흐름도 15노드 정의, 공정 흐름 패널과 같이 씀)
- `src/styles.css`의 공용 클래스 (`.panel`, `.block-head`, `.table-wrap`, `.lvl-tag`, `.btn` …)

## 규칙
- 다른 파일에서 `features/telemetry/...` 안쪽 파일을 직접 import 하지 않는다. `features/telemetry`만.
- `types.ts`의 필드는 추가는 자유, 삭제·이름 변경은 QA 리포트·상태 표시가 쓰므로 먼저 알린다.
- 15노드 정의(`PROCESS_SPECS`)를 바꿔야 하면 공용 파일이므로 따로 상의한다.
