/**
 * 텔레메트리 모듈의 데이터 계약 (GET /progress · GET /results).
 *
 * 앱의 다른 부분(QA 리포트, 상태 표시, 3D 관제)은 이 타입만 보고 텔레메트리 값을 읽는다.
 * 필드를 바꾸면 그쪽도 영향을 받으니, 추가는 자유롭게 · 삭제/이름 변경은 팀에 먼저 알려 주세요.
 * (src/types.ts 가 이 파일을 그대로 다시 내보내서 예전 import 경로도 계속 동작한다.)
 */
import type { DataSourceMode, FSMState } from "../../types";

export interface EnvironmentGate {
  temperature_c: number | null;
  humidity_rh: number | null;
  steel_temp_c: number | null;
  dew_point_c: number | null;
  gate_ok: boolean | null;
}

export interface ProcessItem {
  no: number;
  name: string;
  progress: number;
  status: string;
  target_criteria: string;
}

export interface ProgressData {
  overall_progress: number;
  current_step: string;
  fsm_state: FSMState | string;
  environment: EnvironmentGate;
  processes: ProcessItem[];
  raw: unknown;
}

export interface InspectionItem {
  no: number;
  process: string;
  score: number;
  threshold: number;
  passed: boolean;
  rework_count: number;
  image_id: string;
  timestamp: string;
}

export interface LogEntry {
  timestamp: string;
  level: string;
  process: string;
  fsm_state: string;
  message: string;
}

export interface ResultsData {
  inspections: InspectionItem[];
  logs: LogEntry[];
  raw: unknown;
}

/** useTelemetry 에 넘기는 연결 설정 (앱 설정에서 그대로 가져온다) */
export interface TelemetryOptions {
  dataSource: DataSourceMode;
  fastapiUrl: string;
  autoRefresh: boolean;
}

/** useTelemetry 가 돌려주는 값. 앱의 나머지는 progress/results 만 읽는다. */
export interface TelemetryState {
  progress: ProgressData | null;
  results: ResultsData | null;
  /** 마지막 조회 실패 메시지 (없으면 "") */
  error: string;
  /** GET /reviews?status=all 원본 (진행률 트리의 관리자 확인 줄). DEMO 이거나 못 받으면 null */
  reviewsRaw?: unknown;
  /** 즉시 한 번 다시 조회 */
  refresh: () => void;
}
