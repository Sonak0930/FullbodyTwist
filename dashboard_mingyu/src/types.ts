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

// 텔레메트리(GET /progress · /results) 타입은 텔레메트리 모듈이 소유한다
export type {
  EnvironmentGate,
  ProcessItem,
  ProgressData,
  InspectionItem,
  LogEntry,
  ResultsData,
} from "./features/telemetry/types";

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
  revolver?: RevolverLiveState;
  /** 탈지 와이퍼를 달고 있을 때: 천·용제 잔량 등 */
  wiper?: import("./three/wiperState").WiperState;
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
