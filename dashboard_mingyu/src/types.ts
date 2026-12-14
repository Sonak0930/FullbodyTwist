// DDD 모듈화(2026-12-14) 뒤 남겨 둔 타입 입구. 예전 import 경로가 그대로 동작한다.
// 실제 정의 위치:
//   공유 기본 타입 (FSMState, DataSourceMode, LLMEngineMode, ZoneRect) → src/shared/domain/types.ts
//   로봇 (RobotTelemetry, SceneLiveSample, Revolver…)              → src/features/robot/domain/types.ts
//   QA 리포트 (QAMessage, ReportResult)                            → src/features/qa-report/domain/types.ts
//   앱 설정 (AppSettings)                                          → src/app/settings.ts
//   텔레메트리 (ProgressData, ResultsData …)                         → src/features/telemetry/types.ts
export type * from "./shared/domain/types";
export type * from "./features/robot/domain/types";
export type * from "./features/qa-report/domain/types";
export type * from "./app/settings";
export type {
  EnvironmentGate,
  ProcessItem,
  ProgressData,
  InspectionItem,
  LogEntry,
  ResultsData,
} from "./features/telemetry/types";
