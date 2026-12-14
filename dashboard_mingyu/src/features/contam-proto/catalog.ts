/**
 * 오염물 프로토타입 (A: 종류별 레이어 / B: RGBA 채널 패킹) 공통 표.
 * 기존 앱 파일은 건드리지 않는다. 결과를 보고 한 방식을 고르면 그때 본 앱에 옮긴다.
 */

/** 오염물 종류. 순서 = 쌓이는 순서(아래 → 위) = B안 채널 순서 (텍스처 0: 0..3, 1: 4..7, 2: 8..) */
export const CONTAM_TYPES = [
  "excess_weld",
  "lug_mark",
  "slag",
  "spatter",
  "marking",
  "white_rust",
  "oil",
  "salt",
  "dust",
] as const;
export type ContamType = (typeof CONTAM_TYPES)[number];
export const NT = CONTAM_TYPES.length;
export const TI: Record<ContamType, number> = Object.fromEntries(CONTAM_TYPES.map((t, i) => [t, i])) as Record<ContamType, number>;

export const CONTAM_KO: Record<ContamType, string> = {
  excess_weld: "용접 과다",
  lug_mark: "러그 자국",
  slag: "슬래그",
  spatter: "스패터",
  marking: "마킹",
  white_rust: "백청",
  oil: "기름",
  salt: "염분",
  dust: "분진",
};

/** 표시할 때 그 종류 색을 얼마나 덮어 그리나 (양 1일 때) */
export const CONTAM_OPACITY: Record<ContamType, number> = {
  excess_weld: 1, lug_mark: 1, slag: 1, spatter: 1, marking: 1, white_rust: 1, oil: 1,
  salt: 0.6,
  dust: 0.9,
};

export interface ToolDef {
  id: string;
  ko: string;
  /** 닿는 띠 반지름 (판 mm) */
  r: number;
  /** 한 번 지날 때(스트로크 한 조각) 종류별로 떼어 내는 비율 0..1. 없는 종류는 못 뗀다 */
  remove: Partial<Record<ContamType, number>>;
  /** 지나간 자리 둘레에 분진을 뿌림: 반경(mm)과 한 조각당 양 */
  spawnDust?: { r: number; amount: number };
  /** 도장 공구: 칠하기 전에 남은 오염을 검사 */
  paint?: boolean;
}

// 반지름은 toolCatalog TOOL_CONTACT_R_PLATE_MM / DefectPipeline TOOL_BAND_R_MM 값을 그대로 옮김
// 제거 비율은 DefectPipeline PHYSICAL_REMOVAL과 같고, 염분·분진 열과 세척·진공 공구를 새로 더함
export const TOOLS: ToolDef[] = [
  { id: "01_needle_scaler", ko: "니들 스케일러", r: 2, remove: { slag: 1 } },
  {
    id: "02_disc_grinder", ko: "디스크 그라인더", r: 6,
    remove: { slag: 1, spatter: 1, excess_weld: 1, lug_mark: 1, marking: 1, white_rust: 1 },
    spawnDust: { r: 20, amount: 0.22 },
  },
  { id: "03_power_wire_brush", ko: "와이어 브러시", r: 4.5, remove: { slag: 0.35, marking: 0.35, white_rust: 1 } },
  {
    id: "04_blasting_nozzle", ko: "블라스트", r: 6,
    remove: { slag: 0.35, marking: 1, white_rust: 1 },
    spawnDust: { r: 14, amount: 0.15 },
  },
  { id: "05_vacuum_air_nozzle", ko: "진공 흡입", r: 7.5, remove: { dust: 0.9 } },
  { id: "09_solvent_wiper", ko: "용제 와이퍼", r: 9, remove: { oil: 1 } },
  { id: "10_freshwater_wash", ko: "청수 세척(새로 추가)", r: 10, remove: { salt: 0.8, dust: 0.5 } },
  { id: "06_pressure_fed_stripe_brush", ko: "롤러 도장(검사만)", r: 5, remove: {}, paint: true },
];
export const TOOL_BY_ID = Object.fromEntries(TOOLS.map((t) => [t.id, t])) as Record<string, ToolDef>;

/** 도장 직전 허용치: 띠 안 평균 오염 양이 이보다 크면 칠하지 않는다 */
export const PAINT_MAX_CONTAM = 0.02;

export interface Seg {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export const PLATE_W_MM = 300;
export const PLATE_H_MM = 200;
export const PX_PER_MM = 4;
export const W = PLATE_W_MM * PX_PER_MM; // 1200
export const H = PLATE_H_MM * PX_PER_MM; // 800

/** 정수 좌표 해시 → 0..1 (분진 알갱이) */
export function hash01(x: number, y: number): number {
  let h = (Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1)) | 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
