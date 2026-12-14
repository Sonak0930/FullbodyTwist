// 로봇(SO-101 실행 셀) 도메인 타입: 실시간 프레임, 리볼버 검사 헤드, 장면 샘플
import type { ZoneRect } from "../../../shared/domain/types";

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
  /** 모터 온도(℃)·부하(%) — 백엔드 /ws/robot 이 보낼 때만 (관절 순서) */
  temp?: number[];
  load?: number[];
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
  wiper?: import("../../tooling/domain/wiperState").WiperState;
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
