// DDD 모듈화(2026-12-14) 뒤 남겨 둔 재수출 입구. 실제 위치:
//   공정 정의 PROCESS_SPECS · FSM_STATES → src/shared/domain/process.ts
//   DEMO 영역 · 경로점              → src/features/robot/infrastructure/demoMotion.ts
//   DEMO QA 답변 · 보고서 · 이미지   → src/features/qa-report/infrastructure/demoQa.ts
export * from "../shared/domain/process";
export * from "../features/robot/infrastructure/demoMotion";
export * from "../features/qa-report/infrastructure/demoQa";
