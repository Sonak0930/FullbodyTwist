import type { RevolverSlotId } from "../types";

export interface EndEffectorMeta {
  id: string;
  name_ko: string;
  tier: "모사" | "1·비접촉" | "2·접촉" | "검사·계측";
  process: string;
  tcpMm: [number, number, number];
  trailColor: string;
  trailWidth: number;
  anim: "none" | "spin_z" | "vibrate";
  cone: "none" | "blast" | "vacuum" | "spray";
  spinPart: string;
}

export interface CameraSpec {
  id: string;
  name_ko: string;
  nodes: string;
  target: string;
  output: string;
  accuracy: string;
  mount: string;
}

export interface InspectorSpec {
  id: string;
  name_ko: string;
  nodes: string;
  methodTime: string;
  output: string;
  accuracy: string;
  mount: string;
}

export interface RevolverSlotSpec {
  id: RevolverSlotId;
  slotIndex: number;
  angleDeg: number;
  name_ko: string;
  contact: boolean;
  standoffMm: number;
  pushStrokeMm: number;
  tcpOffsetMm: [number, number, number];
  switchCostSec: number;
  decisionHint: string;
  colorHex: string;
}

export const REVOLVER_SLOTS: readonly RevolverSlotSpec[] = [
  {
    id: "CAM-2",
    slotIndex: 0,
    angleDeg: 0,
    name_ko: "근접 RGB + 4모드 조명 링",
    contact: false,
    standoffMm: 22,
    pushStrokeMm: 0,
    tcpOffsetMm: [13.5, 0, -96],
    switchCostSec: 1.2,
    decisionHint: "표면·유분(UV)·누락 근접 정밀 재판정 → CAM-2 회전",
    colorHex: "#a855f7",
  },
  {
    id: "CAM-3",
    slotIndex: 1,
    angleDeg: 60,
    name_ko: "레이저 라인 3D 프로파일러",
    contact: false,
    standoffMm: 25,
    pushStrokeMm: 0,
    tcpOffsetMm: [13.5, 0, -98],
    switchCostSec: 1.2,
    decisionHint: "덧살 높이·모서리 반경(R≥2mm) 애매 → CAM-3 레이저 전환",
    colorHex: "#f87171",
  },
  {
    id: "INS-2",
    slotIndex: 2,
    angleDeg: 120,
    name_ko: "조도 게이지 (침형)",
    contact: true,
    standoffMm: 0,
    pushStrokeMm: 12,
    tcpOffsetMm: [13.5, 0, -108],
    switchCostSec: 1.2,
    decisionHint: "블라스팅 후 조도(30–75 μm) 계측 → INS-2 침형 밀어내기",
    colorHex: "#e2e8f0",
  },
  {
    id: "INS-3",
    slotIndex: 3,
    angleDeg: 180,
    name_ko: "분진 테이프 유닛",
    contact: true,
    standoffMm: 0,
    pushStrokeMm: 12,
    tcpOffsetMm: [13.5, 0, -108],
    switchCostSec: 1.2,
    decisionHint: "청소 후 분진 등급(≤1) 채취 → INS-3 테이프 압착 전환",
    colorHex: "#fef08a",
  },
  {
    id: "INS-4",
    slotIndex: 4,
    angleDeg: -120,
    name_ko: "염분 측정 셀 (Bresle)",
    contact: true,
    standoffMm: 0,
    pushStrokeMm: 12,
    tcpOffsetMm: [13.5, 0, -108],
    switchCostSec: 1.2,
    decisionHint: "가용성 염분(NaCl ≤ 50 mg/m²) 측정 → INS-4 Bresle 밀착",
    colorHex: "#22d3ee",
  },
  {
    id: "INS-5",
    slotIndex: 5,
    angleDeg: -60,
    name_ko: "도막 두께 게이지 (DFT)",
    contact: true,
    standoffMm: 0,
    pushStrokeMm: 12,
    tcpOffsetMm: [13.5, 0, -108],
    switchCostSec: 1.2,
    decisionHint: "90/10 규칙 · NDFT 320 μm 격자 측정 → INS-5 프로브 인출",
    colorHex: "#f87171",
  },
];

export const CAMERA_SPECS: CameraSpec[] = [
  {
    id: "CAM-1",
    name_ko: "광각 RGB-D · OAK-D Pro W",
    nodes: "A, B1–B5 후보",
    target: "작업 칸 전체(2.97×2.10 m) 결함·위치·면적",
    output: "검출 박스, 깊이 맵",
    accuracy: "작은 스패터 누락 보완",
    mount: "헤드 상단 고정 (2.2 m · 상시 ON)",
  },
  {
    id: "CAM-2",
    name_ko: "근접 RGB · Basler ace 2 + CCS 링조명",
    nodes: "B1,B2,B5 · Q1 · C2 · E1,E3",
    target: "일반/비스듬한/UV/표준 조명 근접 판정",
    output: "결함 마스크, Sa, 유분 형광",
    accuracy: "분류 혼동·UV 오검출",
    mount: "#8 리볼버 원형틀 (근접 비접촉)",
  },
  {
    id: "CAM-3",
    name_ko: "레이저 라인 3D · scanCONTROL 25x0",
    nodes: "B3, B4",
    target: "용접선 따라 스캔한 단면 형상",
    output: "비드 덧살 높이, 모서리 R",
    accuracy: "±0.1 mm",
    mount: "#8 리볼버 원형틀 (근접 비접촉)",
  },
  {
    id: "CAM-4",
    name_ko: "열화상 · FLIR A50 (95° 렌즈)",
    nodes: "BE, D0",
    target: "강판 표면 온도 분포",
    output: "온도 맵(℃)",
    accuracy: "±0.5 ℃",
    mount: "헤드 상단 고정 (2.2 m · RGB 중첩)",
  },
];

export const INSPECTOR_SPECS: InspectorSpec[] = [
  {
    id: "INS-1",
    name_ko: "온습도 · Vaisala HMP110",
    nodes: "BE, D0",
    methodTime: "비접촉·즉시 (CAM-4 합산 이슬점)",
    output: "상대습도, 기온, 이슬점",
    accuracy: "±2 %RH",
    mount: "헤드 몸체 고정 (거리 무관)",
  },
  {
    id: "INS-2",
    name_ko: "조도 · Elcometer 224 프로브",
    nodes: "Q1",
    methodTime: "접촉 · 점당 약 2초",
    output: "조도(μm)",
    accuracy: "±5 μm",
    mount: "#8 리볼버 원형틀 (접촉 · 밀어내기 축)",
  },
  {
    id: "INS-3",
    name_ko: "분진 테이프 · ISO 8502-3 롤러",
    nodes: "C1",
    methodTime: "접촉(붙였다 뗌) · CAM-2 판독",
    output: "분진량 등급",
    accuracy: "경계 등급 오판",
    mount: "#8 리볼버 원형틀 (접촉 · 밀어내기 축)",
  },
  {
    id: "INS-4",
    name_ko: "염분 측정 셀 (자동 Bresle)",
    nodes: "C2",
    methodTime: "접촉 · 한 점에 몇 분",
    output: "NaCl(mg/m²)",
    accuracy: "±10 %",
    mount: "#8 리볼버 원형틀 (접촉 · 밀어내기 축)",
  },
  {
    id: "INS-5",
    name_ko: "도막 두께 · Elcometer 456 F 프로브",
    nodes: "E2",
    methodTime: "접촉 · 점당 약 1초",
    output: "점별 DFT(μm) → 90/10 판정",
    accuracy: "±(2 % + 2 μm)",
    mount: "#8 리볼버 원형틀 (접촉 · 밀어내기 축)",
  },
];

export const END_EFFECTOR_CATALOG: EndEffectorMeta[] = [
  { id: "pen_v41", name_ko: "펜 v4.1 (태블릿 모사)", tier: "모사", process: "Kamvas 펜 접촉 모사", tcpMm: [37, 0, -44.5], trailColor: "rgba(16, 185, 129, 0.82)", trailWidth: 9, anim: "none", cone: "none", spinPart: "" },
  { id: "01_needle_scaler", name_ko: "니들 스케일러", tier: "2·접촉", process: "슬래그 치핑 및 박리", tcpMm: [0, 0, -110], trailColor: "rgba(148, 163, 184, 0.82)", trailWidth: 10, anim: "vibrate", cone: "none", spinPart: "" },
  { id: "02_disc_grinder", name_ko: "디스크 그라인더", tier: "2·접촉", process: "비드 · 모서리 R≥2 · 스패터 · 재연마", tcpMm: [0, 0, -92], trailColor: "rgba(203, 213, 225, 0.86)", trailWidth: 16, anim: "spin_z", cone: "none", spinPart: "abrasive_disc" },
  { id: "03_power_wire_brush", name_ko: "파워 와이어 브러시", tier: "2·접촉", process: "열영향부 탄화 · 고착 녹 제거", tcpMm: [0, 0, -96], trailColor: "rgba(180, 192, 206, 0.82)", trailWidth: 14, anim: "spin_z", cone: "none", spinPart: "wire_steel" },
  { id: "04_blasting_nozzle", name_ko: "블라스팅 노즐", tier: "1·비접촉", process: "Sa 2.5 · 조도 30–75 μm", tcpMm: [0, 0, -106], trailColor: "rgba(100, 116, 139, 0.78)", trailWidth: 22, anim: "none", cone: "blast", spinPart: "" },
  { id: "05_vacuum_air_nozzle", name_ko: "진공+에어 복합 노즐", tier: "1·비접촉", process: "연마재 · 분진 제거 (등급 ≤ 1)", tcpMm: [0, 0, -90], trailColor: "rgba(56, 189, 248, 0.48)", trailWidth: 24, anim: "none", cone: "vacuum", spinPart: "" },
  { id: "06_pressure_fed_stripe_brush", name_ko: "압력식 스트라이프 붓", tier: "2·접촉", process: "1·2차 스트라이프 코트 (붓)", tcpMm: [0, 0, -105], trailColor: "rgba(244, 247, 250, 0.92)", trailWidth: 36, anim: "none", cone: "none", spinPart: "" },
  { id: "07_airless_spray_gun", name_ko: "에어리스 스프레이 건", tier: "1·비접촉", process: "1차 방청 프라이머 · 상도 도장", tcpMm: [0, 0, -106], trailColor: "rgba(140, 146, 154, 0.82)", trailWidth: 50, anim: "none", cone: "spray", spinPart: "" },
  { id: "08_multi_inspector", name_ko: "만능 검사기 (6구 리볼버)", tier: "검사·계측", process: "6구 리볼버 (CAM-2/3 근접 · INS-2~5 밀어내기 접촉)", tcpMm: [13.5, 0, -98], trailColor: "rgba(34, 211, 238, 0.72)", trailWidth: 8, anim: "none", cone: "none", spinPart: "" },
];

export const SHORT_TOOL_NAMES: Record<string, string> = {
  "01_needle_scaler": "#1 니들",
  "02_disc_grinder": "#2 그라인더",
  "03_power_wire_brush": "#3 와이어붓",
  "04_blasting_nozzle": "#4 블라스트",
  "05_vacuum_air_nozzle": "#5 진공·에어",
  "06_pressure_fed_stripe_brush": "#6 스트라이프붓",
  "07_airless_spray_gun": "#7 스프레이",
  "08_multi_inspector": "#8 만능검사",
  pen_v41: "펜 모사",
};

export interface ToolRackSlot {
  slotNo: number;
  toolId: string;
  key: string;
  bxMm: number;
  byMm: number;
  range: [number, number, number, number];
  dockYaw: number;
}

const PI = Math.PI;

export const TOOL_RACK_SLOTS: ToolRackSlot[] = [
  { slotNo: 1, toolId: "01_needle_scaler", key: "needle_scaler", bxMm: 322, byMm: 23, range: [302, 2, 342, 44], dockYaw: PI },
  { slotNo: 2, toolId: "02_disc_grinder", key: "scraper", bxMm: 366, byMm: 23, range: [346, 2, 386, 44], dockYaw: PI },
  { slotNo: 3, toolId: "03_power_wire_brush", key: "disc_grinder", bxMm: 322, byMm: 71, range: [302, 50, 342, 92], dockYaw: -PI / 2 },
  { slotNo: 4, toolId: "04_blasting_nozzle", key: "tool4", bxMm: 366, byMm: 71, range: [346, 50, 386, 92], dockYaw: -PI / 2 },
  { slotNo: 5, toolId: "05_vacuum_air_nozzle", key: "tool5", bxMm: 322, byMm: 119, range: [302, 98, 342, 140], dockYaw: -PI / 2 },
  { slotNo: 6, toolId: "06_pressure_fed_stripe_brush", key: "tool6", bxMm: 366, byMm: 119, range: [346, 98, 386, 140], dockYaw: PI / 2 },
  { slotNo: 7, toolId: "07_airless_spray_gun", key: "tool7", bxMm: 322, byMm: 167, range: [302, 146, 342, 188], dockYaw: 0 },
  { slotNo: 8, toolId: "08_multi_inspector", key: "multi_inspector", bxMm: 366, byMm: 167, range: [346, 146, 386, 188], dockYaw: 0 },
];

export function detectToolSlotInCoords(bxMm: number, byMm: number): string | null {
  for (const slot of TOOL_RACK_SLOTS) {
    const [x0, y0, x1, y1] = slot.range;
    if (bxMm >= x0 && bxMm <= x1 && byMm >= y0 && byMm <= y1) {
      return slot.toolId;
    }
  }
  return null;
}
