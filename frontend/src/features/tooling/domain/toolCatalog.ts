import contractJson from "../../../../../backend/supervisor/contract.json";
import type { RevolverSlotId } from "../../robot/domain/types";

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
    mount: "검사기 리볼버 원형틀 (근접 비접촉)",
  },
  {
    id: "CAM-3",
    name_ko: "레이저 라인 3D · scanCONTROL 25x0",
    nodes: "B3, B4",
    target: "용접선 따라 스캔한 단면 형상",
    output: "비드 덧살 높이, 모서리 R",
    accuracy: "±0.1 mm",
    mount: "검사기 리볼버 원형틀 (근접 비접촉)",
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
    mount: "검사기 리볼버 원형틀 (접촉 · 밀어내기 축)",
  },
  {
    id: "INS-3",
    name_ko: "분진 테이프 · ISO 8502-3 롤러",
    nodes: "C1",
    methodTime: "접촉(붙였다 뗌) · CAM-2 판독",
    output: "분진량 등급",
    accuracy: "경계 등급 오판",
    mount: "검사기 리볼버 원형틀 (접촉 · 밀어내기 축)",
  },
  {
    id: "INS-4",
    name_ko: "염분 측정 셀 (자동 Bresle)",
    nodes: "C2",
    methodTime: "접촉 · 한 점에 몇 분",
    output: "NaCl(mg/m²)",
    accuracy: "±10 %",
    mount: "검사기 리볼버 원형틀 (접촉 · 밀어내기 축)",
  },
  {
    id: "INS-5",
    name_ko: "도막 두께 · Elcometer 456 F 프로브",
    nodes: "E2",
    methodTime: "접촉 · 점당 약 1초",
    output: "점별 DFT(μm) → 90/10 판정",
    accuracy: "±(2 % + 2 μm)",
    mount: "검사기 리볼버 원형틀 (접촉 · 밀어내기 축)",
  },
];

export const END_EFFECTOR_CATALOG: EndEffectorMeta[] = [
  { id: "pen_v41", name_ko: "펜 v4.1 (태블릿 모사)", tier: "모사", process: "Kamvas 펜 접촉 모사", tcpMm: [37, 0, -44.5], trailColor: "rgba(16, 185, 129, 0.82)", trailWidth: 9, anim: "none", cone: "none", spinPart: "" },
  { id: "09_solvent_wiper", name_ko: "롤식 용제 와이퍼 (국부 탈지)", tier: "2·접촉", process: "유분 · 그리스 국부 탈지 (펠트 리본 공급식)", tcpMm: [0, 0, -104], trailColor: "rgba(125, 211, 252, 0.5)", trailWidth: 18, anim: "none", cone: "none", spinPart: "" },
  { id: "01_needle_scaler", name_ko: "니들 스케일러", tier: "2·접촉", process: "슬래그 치핑 및 박리", tcpMm: [0, 0, -110], trailColor: "rgba(148, 163, 184, 0.82)", trailWidth: 10, anim: "vibrate", cone: "none", spinPart: "" },
  { id: "02_disc_grinder", name_ko: "디스크 그라인더", tier: "2·접촉", process: "비드 · 모서리 R≥2 · 스패터 · 재연마", tcpMm: [0, 0, -92], trailColor: "rgba(203, 213, 225, 0.86)", trailWidth: 16, anim: "spin_z", cone: "none", spinPart: "abrasive_disc" },
  { id: "03_power_wire_brush", name_ko: "파워 와이어 브러시", tier: "2·접촉", process: "열영향부 탄화 · 고착 녹 제거", tcpMm: [0, 0, -96], trailColor: "rgba(180, 192, 206, 0.82)", trailWidth: 14, anim: "spin_z", cone: "none", spinPart: "wire_steel" },
  { id: "04_blasting_nozzle", name_ko: "블라스팅 노즐", tier: "1·비접촉", process: "Sa 2.5 · 조도 30–75 μm", tcpMm: [0, 0, -106], trailColor: "rgba(100, 116, 139, 0.78)", trailWidth: 22, anim: "none", cone: "blast", spinPart: "" },
  { id: "05_vacuum_air_nozzle", name_ko: "진공+에어 복합 노즐", tier: "1·비접촉", process: "연마재 · 분진 제거 (등급 ≤ 1)", tcpMm: [0, 0, -90], trailColor: "rgba(56, 189, 248, 0.48)", trailWidth: 24, anim: "none", cone: "vacuum", spinPart: "" },
  { id: "06_pressure_fed_stripe_brush", name_ko: "압력식 스트라이프 롤러", tier: "2·접촉", process: "1·2차 스트라이프 코트 (미니 롤러)", tcpMm: [0, 0, -105], trailColor: "rgba(244, 247, 250, 0.92)", trailWidth: 36, anim: "none", cone: "none", spinPart: "" },
  { id: "07_airless_spray_gun", name_ko: "에어리스 스프레이 건", tier: "1·비접촉", process: "1차 방청 프라이머 · 상도 도장", tcpMm: [0, 0, -106], trailColor: "rgba(140, 146, 154, 0.82)", trailWidth: 50, anim: "none", cone: "spray", spinPart: "" },
  { id: "08_multi_inspector", name_ko: "만능 검사기 (6구 리볼버)", tier: "검사·계측", process: "6구 리볼버 (CAM-2/3 근접 · INS-2~5 밀어내기 접촉)", tcpMm: [13.5, 0, -98], trailColor: "rgba(34, 211, 238, 0.72)", trailWidth: 8, anim: "none", cone: "none", spinPart: "" },
];

/** 표시 번호 = 오른쪽 수납 칸 번호 (T1 탈지 와이퍼 ~ T8 스프레이). 내부 id의 숫자와는 다르다. 검사기는 T 번호 없이 "검사기", 검사 장비는 CAM-·INS- 이름으로 부른다 */
/** 공구 이름: 칸 번호 + 이름 하나로 어디서나 같게 (예: "T2 니들 스케일러", R4 흐름도 코드 기준).
 *  기준은 backend/supervisor/contract.json 의 rack(칸 → 공구 id)과 tool_names(칸 → 이름). DB 기록(steps.tool)도 같은 이름 */
export const SHORT_TOOL_NAMES: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(contractJson.rack as Record<string, string>)
      .filter(([k]) => !k.startsWith("_"))
      .map(([n, id]) => [id, `T${n} ${(contractJson.tool_names as Record<string, string>)[n]}`]),
  ),
  "08_multi_inspector": "만능검사",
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

/**
 * 오른쪽 수납 칸 8개. 칸 자리(번호·좌표)는 고정이고, 공정 순서대로 공구를 넣는다: 탈지가 표면처리의 첫 작업이라 1번.
 * 맨 아래 검사기 항목(T 번호 없음, 8번 자리를 빌려 씀)은 실제 칸이 없는 자리표시다 (검사 장비는 왼쪽 칸에 하나씩 수납).
 */
// 실물 배치(frontend/dev_simulator/sim_local/tool_buttons.json)와 같은 자리: 칸 36 × 34 mm, 칸 사이 4 mm, 세로 2~150 mm.
// 예전 40 × 42 칸은 실물에서 8번째 자리(오른쪽 아래)에 팔이 닿지 않아 줄이고 로봇 쪽으로 당긴 것이다.
export const TOOL_RACK_SLOTS: ToolRackSlot[] = [
  { slotNo: 1, toolId: "09_solvent_wiper", key: "solvent_wiper", bxMm: 330, byMm: 19, range: [312, 2, 348, 36], dockYaw: 0 },
  { slotNo: 2, toolId: "01_needle_scaler", key: "needle_scaler", bxMm: 370, byMm: 19, range: [352, 2, 388, 36], dockYaw: PI },
  { slotNo: 3, toolId: "02_disc_grinder", key: "scraper", bxMm: 330, byMm: 57, range: [312, 40, 348, 74], dockYaw: PI },
  { slotNo: 4, toolId: "03_power_wire_brush", key: "disc_grinder", bxMm: 370, byMm: 57, range: [352, 40, 388, 74], dockYaw: -PI / 2 },
  { slotNo: 5, toolId: "04_blasting_nozzle", key: "tool4", bxMm: 330, byMm: 95, range: [312, 78, 348, 112], dockYaw: -PI / 2 },
  { slotNo: 6, toolId: "05_vacuum_air_nozzle", key: "tool5", bxMm: 370, byMm: 95, range: [352, 78, 388, 112], dockYaw: -PI / 2 },
  { slotNo: 7, toolId: "06_pressure_fed_stripe_brush", key: "tool6", bxMm: 330, byMm: 133, range: [312, 116, 348, 150], dockYaw: PI / 2 },
  { slotNo: 8, toolId: "07_airless_spray_gun", key: "tool7", bxMm: 370, byMm: 133, range: [352, 116, 388, 150], dockYaw: 0 },
  { slotNo: 8, toolId: "08_multi_inspector", key: "multi_inspector", bxMm: 370, byMm: 133, range: [352, 116, 388, 150], dockYaw: 0 },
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


/**
 * 공구가 면에 닿는 반지름 (판 mm). 판 1 mm = 실제 외판 9.9 mm (한 칸 2.97 m → 판 300 mm).
 * 실제 공구 크기를 기준으로 정해서 1배·2배 보기와 상관없이 판 위에서 늘 같은 크기로 작업한다.
 *  니들: 바늘 다발 지름 ≈ 40 mm / 와이어 컵 브러시 ≈ 90 mm / 블라스트 분사 자국 ≈ 120 mm /
 *  진공 노즐 입구 ≈ 150 mm / 스트라이프 미니 롤러 커버 폭 ≈ 100 mm / 에어리스 스프레이 분사 폭 ≈ 400 mm (SPRAY_FAN)
 */
export const TOOL_CONTACT_R_PLATE_MM: Record<string, number> = {
  "01_needle_scaler": 2.0,
  "03_power_wire_brush": 4.5,
  "04_blasting_nozzle": 6.0,
  "05_vacuum_air_nozzle": 7.5,
  "06_pressure_fed_stripe_brush": 5.0,
  "07_airless_spray_gun": 20, // = SPRAY_FAN.halfWidthPlateMm (분사 폭 약 40 cm)
};

/**
 * T8 에어리스 스프레이 플랫 팬 노즐. 판에 닿는 분무 자국과 3D 분무 부채꼴을 모두 이 값에서 만든다.
 * 실물: 팬 각 80° 팁(x21 계열 8번대)으로 약 24 cm 떨어져 뿌리면 폭 약 40 cm, 두께 몇 cm의 가늘고 긴 타원.
 * 판 1 mm = 외판 9.9 mm라 폭 40 cm = 판 20 mm(반폭). 노즐 높이(standoff) = 반폭 ÷ tan(팬 각/2).
 * 2배 보기에서는 판 1 mm가 태블릿 2 mm라 같은 팬 각으로 두 배 높이에서 뿌린다.
 */
/**
 * T5 블라스트 노즐 분사 자국: 노즐을 판에 수직에서 30° 눕혀(판과 60°) 진행 방향 쪽으로 쏘면
 * 원뿔이 판을 비스듬히 잘라 진행 방향으로 길쭉한 타원이 된다.
 * 진행 방향에 직각 반지름 = TOOL_CONTACT_R_PLATE_MM (Ø120 mm 실물), 진행 방향 반지름 = 그 ÷ cos(30°).
 */
export const BLAST_CONE = {
  tiltDeg: 30,
  halfAcrossPlateMm: 6.0,
  halfAlongPlateMm: 6.0 / Math.cos((30 * Math.PI) / 180),
} as const;

export const SPRAY_FAN = {
  fanDeg: 80,
  /** 노즐 끝 (공구 모델 z, mm): 구리색 팁 아래 끝 */
  nozzleZMm: -91.5,
  halfWidthPlateMm: 20,
  /** 판에 닿는 타원의 반두께 (판 mm, 실물 약 3 cm ÷ 9.9 → 0.3 mm는 화면에서 안 보여 1 mm로 그림) */
  halfThickPlateMm: 1.0,
} as const;

/** 보기 배율(scale: 1배·2배)에서 노즐 끝 → 판 거리 (태블릿 mm) */
export function sprayStandoffMm(scale = 1): number {
  return (SPRAY_FAN.halfWidthPlateMm * scale) / Math.tan(((SPRAY_FAN.fanDeg / 2) * Math.PI) / 180);
}

/** 디스크 그라인더 원판 반지름 (판 mm): 실물 125 mm 원판 ÷ 9.9 */
export const GRINDER_DISC_R_PLATE_MM = 6.3;

/**
 * 면에 기울여 쓰는 공구. radiusMm = 원판 반지름 (판 mm). 3D에서는 × 보기 배율(태블릿 mm)로 쓴다.
 * 3D 원판도 이 크기로 줄여 그린다 (So101Scene TIP_HEADS).
 */
export const TOOL_TILT_DEG: Record<string, { deg: number; radiusMm: number }> = {
  "02_disc_grinder": { deg: 20, radiusMm: GRINDER_DISC_R_PLATE_MM },
};

/** 로봇 받침(팬 축)의 판 좌표 mm. So101Scene의 PAN·KV로 계산한 값 (판 위쪽 바깥) */
export const ROBOT_BASE_PLATE_MM: [number, number] = [150, -103.1];

/**
 * 그라인더를 기울이는 방향(판 좌표 단위벡터) = 진행 방향.
 * 원판을 진행 방향으로 눕히면 닿는 가장자리(날)가 진행 방향에 수직으로 서서, 지나간 자리가 고른 폭의 띠가 된다.
 * 움직이지 않는 점(콕 누르기)은 fallback(직전 진행 방향), 그것도 없으면 로봇 몸 바깥쪽으로 눕힌다.
 */
export function grindLeanDir(
  x0: number, y0: number, x1: number, y1: number,
  fallback?: [number, number] | null
): [number, number] {
  const dx = x1 - x0, dy = y1 - y0;
  const n = Math.hypot(dx, dy);
  if (n > 0.3) return [dx / n, dy / n];
  if (fallback) return fallback;
  const ax = x1 - ROBOT_BASE_PLATE_MM[0], ay = y1 - ROBOT_BASE_PLATE_MM[1];
  const an = Math.hypot(ax, ay) || 1;
  return [ax / an, ay / an];
}

/**
 * 기울인 그라인더 자국용 값: 원판 중심 → 닿는 점 방향(= 기울이는 방향, 판 좌표 단위벡터)과
 * 바닥에 닿는 원판 반지름(획 좌표 단위).
 * x0Mm…pxPerMm는 applyToolSurfaceStroke에 넘기는 획 값 그대로 (판 mm = 값 × pxPerMm / 4).
 */
export function grindRimFor(
  toolId: string,
  x0Mm: number,
  y0Mm: number,
  x1Mm: number,
  y1Mm: number,
  pxPerMm: number,
  fallbackDir?: [number, number] | null
): { dir: [number, number]; discRadiusMm: number } | undefined {
  const tilt = TOOL_TILT_DEG[toolId];
  if (!tilt) return undefined;
  const toPlate = pxPerMm / 4;
  const [dx, dy] = grindLeanDir(x0Mm * toPlate, y0Mm * toPlate, x1Mm * toPlate, y1Mm * toPlate, fallbackDir);
  const horizR = tilt.radiusMm * Math.cos((tilt.deg * Math.PI) / 180);
  return { dir: [dx, dy], discRadiusMm: horizR / toPlate };
}

/**
 * 원판 회전 방향. 모터 쪽(위)에서 내려다볼 때 화면 기준 시계 방향 = +1.
 * 판에 닿는 날(원판 가장자리)은 기울이는 방향(lean)을 90° 돌린 쪽으로 움직이고,
 * 스파크와 연삭 분진은 그 방향(날이 판을 떠나는 접선 방향)으로 튄다.
 */
export const GRINDER_SPIN = 1;

/** 스파크·분진이 튀는 방향(판 좌표 단위벡터) = 닿는 날의 접선 방향 */
export function grindSparkDir(lean: [number, number]): [number, number] {
  return [-lean[1] * GRINDER_SPIN, lean[0] * GRINDER_SPIN];
}

/** 판(선체 외판)에서 중력 방향: 이미지 아래쪽(+y)이 배 아래쪽 */
export const PLATE_GRAVITY: [number, number] = [0, 1];

/** 수납 칸 덮개(원판)에 쓰는 이름. 3D 화면과 평면 태블릿 화면이 같은 이름을 쓴다 */
export const PAD_LABELS: Record<string, string> = {
  "09_solvent_wiper": "DEGREASE",
  "01_needle_scaler": "NEEDLE",
  "02_disc_grinder": "GRINDER",
  "03_power_wire_brush": "WIRE BRUSH",
  "04_blasting_nozzle": "BLAST",
  "05_vacuum_air_nozzle": "VACUUM",
  "06_pressure_fed_stripe_brush": "ROLLER",
  "07_airless_spray_gun": "SPRAY",
  "CAM-2": "RGB CAM",
  "CAM-3": "LASER 3D",
  "INS-2": "ROUGHNESS",
  "INS-3": "DUST",
  "INS-4": "SALT",
  "INS-5": "DFT",
  pen_v41: "STYLUS",
};

/** 검사 장비 짧은 이름 (태블릿 칸·사용 중 공구 카드) */
export const INSP_SHORT_NAMES: Record<RevolverSlotId, string> = {
  "CAM-2": "근접 카메라",
  "CAM-3": "3D 레이저",
  "INS-2": "조도",
  "INS-3": "분진",
  "INS-4": "염분",
  "INS-5": "도막 두께",
};
