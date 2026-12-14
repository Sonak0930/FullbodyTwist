// 공유 커널: 여러 모듈이 같이 쓰는 기본 타입

export type FSMState =
  | "Idle"
  | "Perception"
  | "Planning"
  | "Execution"
  | "Inspection"
  | "Rework"
  | "Completed"
  | "Hold";

export type DataSourceMode = "demo" | "fastapi";
export type LLMEngineMode = "fastapi" | "ollama";

export interface ZoneRect {
  label: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
