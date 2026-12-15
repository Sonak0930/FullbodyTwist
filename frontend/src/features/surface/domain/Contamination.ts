/**
 * 판 위 오염물 모델 (B안 · RGBA 채널 묶음, 2026-12-14 민규 결정).
 *
 * 오염 종류마다 픽셀별 '남은 양'(0..1)을 따로 들고, 공구는 자기가 뗄 수 있는 종류만 비율만큼 줄인다.
 * 그래서 한 자리에 여러 오염이 겹칠 수 있다 (백청 위에 그라인더 분진 → 진공은 분진만, 와이어는 백청만).
 * 실제 저장은 GPU 텍스처 3장(4종류씩 RGBA 채널)이고 구현은 infrastructure/ContamField.ts.
 * 판정(남은 비율)은 GPU에서 읽어 와야 하므로 공정 단계마다·작업 중 띄엄띄엄 표본을 뜬다.
 */

/** 오염 종류. 순서 = 쌓이는 순서(아래→위) = 채널 순서 (텍스처 0: 0..3, 1: 4..7, 2: 8..11) */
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
export const CONTAM_COUNT = CONTAM_TYPES.length;
export const CONTAM_INDEX: Record<string, number> = Object.fromEntries(CONTAM_TYPES.map((t, i) => [t, i]));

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

/** 양이 1일 때 그 종류 색이 판을 덮는 정도 (사진에서 떼어 낸 결함은 1 = 사진 그대로) */
export const CONTAM_OPACITY: Record<ContamType, number> = {
  excess_weld: 1, lug_mark: 1, slag: 1, spatter: 1, marking: 1, white_rust: 1, oil: 1,
  salt: 0.6,
  dust: 0.9,
};

/**
 * 사진 라벨에 없는 오염(분진·염분)을 공구가 떼는 비율. 라벨 결함은 DefectPipeline PHYSICAL_REMOVAL을 쓴다.
 * T9 청수 세척(10_freshwater_wash)은 제안 공구라 공구대에는 없고, C2에서 T6 노즐로 물을 뿌리는 것으로 돌린다.
 */
export const LOOSE_REMOVAL: Record<string, Partial<Record<"dust" | "salt", number>>> = {
  "05_vacuum_air_nozzle": { dust: 0.9 },
  "10_freshwater_wash": { salt: 0.8, dust: 0.5 },
  "04_blasting_nozzle": { dust: 0 },
};

/** 지나간 자리 둘레에 분진을 뿌리는 공구: 반경(판 mm)과 한 조각당 양 */
// 그라인더는 뺌 (2026-12-15): 지나갈 때마다 공구(6 mm)의 3배 넘는 반지름 20 mm 띠로 모래 같은 분진이 깔렸다.
// 태블릿 자체 렌더에는 없던 것이라 웹(3D 판)에서만 생겼음
export const DUST_SPAWN: Record<string, { r: number; amount: number }> = {
  "04_blasting_nozzle": { r: 14, amount: 0.15 },
};

/** 공구 띠 반지름(판 mm)이 따로 없는 공구 */
export const LOOSE_TOOL_R_MM: Record<string, number> = {
  "05_vacuum_air_nozzle": 7.5,
  "10_freshwater_wash": 10,
};

/** 검사 기준 (판 전체에서 그 종류가 덮은 넓이 비율). C1 분진(ISO 8502-3 등급 ≤ 1), C2 염분(NaCl ≤ 50 mg/m²)을 넓이로 단순화 */
export const CONTAM_LIMIT = { dust: 0.01, salt: 0.005 };

export interface ContamSeg {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** 판 표면 오염 저장소 (DefectPipeline이 이걸로 떼어 낸다) */
export interface ContamSurface {
  readonly kind: "contam";
  /** 이 결함 id를 저장소가 들고 있나 */
  hasDefect(id: number): boolean;
  /** 공구 한 조각: 종류별 제거 비율(0..1)만큼 띠 안을 줄이고, 분진을 뿌릴 공구면 뿌린다 */
  stroke(toolId: string, seg: ContamSeg, rates: Partial<Record<ContamType, number>>, bandR: number): void;
  /** 마지막 표본에서 이 결함이 남은 비율 (표본 전이면 1) */
  remainingOf(id: number): number | undefined;
  /** 결함을 판정상 '다 떨어짐'으로 만든 경우 화면에서도 걷어 낸다 */
  clearDefects(ids: number[]): void;
}

export function isContamSurface(x: unknown): x is ContamSurface {
  return !!x && (x as ContamSurface).kind === "contam";
}
