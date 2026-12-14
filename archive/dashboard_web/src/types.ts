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

export interface ZoneRect {
  label: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface RobotTelemetry {
  x: number;
  y: number;
  z: number;
  joints: number[]; // 6 joint angles in radians
  jointsDeg: number[]; // 6 joint angles in degrees
  fsm_state: string;
  process: string;
  pressure: number;
  velocity: number;
  contact: boolean;
  masking_zones: ZoneRect[];
  target_zones: ZoneRect[];
  planned_path: [number, number][];
  timestamp: string;
  tool_id?: string;
  tile_id?: string;
  surface_url?: string;
  clear_trail?: boolean;
}

export interface TabletSceneState {
  tile_id?: string;
  surface_url?: string;
  tool_id?: string;
  rot180?: boolean;
  clear_trail?: boolean;
  process?: string;
  fsm_state?: string;
}

export interface QAMessage {
  role: "user" | "assistant";
  content: string;
  image_ids: string[];
}

export interface ReportResult {
  report: string;
  image_ids: string[];
  generated_at: string;
  model?: string;
}

export interface AppSettings {
  dataSource: DataSourceMode;
  fastapiUrl: string;
  wsUrl: string;
  autoRefresh: boolean;
  llmEngine: LLMEngineMode;
  ollamaUrl: string;
  ollamaModel: string;
}

export type RevolverSlotId = "CAM-2" | "CAM-3" | "INS-2" | "INS-3" | "INS-4" | "INS-5";

export interface RevolverLiveState {
  activeSlot: RevolverSlotId;
  targetSlot: RevolverSlotId;
  angleDeg: number;
  rotating: boolean;
  pushStrokeMm: number;
  lastSwitchSec: number;
  totalSwitchSec: number;
  tcpOffsetMm: [number, number, number];
  decisionReason: string;
}

export interface SceneLiveSample {
  jointsRad: number[];
  jointsDeg: number[];
  tipMm: [number, number, number];
  ikErrMm: number;
  contact: boolean;
  atcState?: string;
  toolYaw?: number;
  /** 팔에 붙어 있는 공구 ("" = 빈 커플러) */
  mountedToolId?: string;
  /** 공구 교체 중 VESSEL LOCATOR 붐 단계: go(거치대로) · at(거치대) · back(칸으로) */
  atcBoom?: "go" | "at" | "back";
  revolver?: RevolverLiveState;
  debug?: {
    press: number;
    bendXMm: number;
    bendYMm: number;
    tipSpeedMmS: number;
    glowParticles: number;
    matteParticles: number;
    spinRpm: number;
  };
}
