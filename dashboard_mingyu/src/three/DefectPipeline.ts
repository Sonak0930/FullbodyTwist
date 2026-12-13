import type { WorkQuadrant } from "../utils/tabletSync";
import { lowerDefect, defectRemainingRatio, type DefectLayers } from "./DefectLayer";

export type RectMm = [number, number, number, number];

export interface BareSteelZoneSpec {
  quadrant: WorkQuadrant;
  blastClipRects: RectMm[];
  primerClipRects: RectMm[];
  protectedPaintRects: RectMm[];
}

export const P_C25_R03_Q3_ZONE: BareSteelZoneSpec = {
  quadrant: "q3",
  blastClipRects: [
    [0, 100, 17.8, 200],
    [0, 145, 150, 181.8],
  ],
  // 프라이머는 블라스트 면을 덮고 기존 도막(보호 구역) 가장자리까지 1.5 mm 겹쳐 올라간다.
  // (블라스트하지 않은 틈이 맨 바탕으로 남아 지저분해 보이지 않게)
  primerClipRects: [
    [0, 100, 33, 200],
    [0, 131, 150, 195],
  ],
  protectedPaintRects: [
    [31.5, 100, 150, 132.5],
    [22, 193.5, 150, 200],
  ],
};

export interface RawTileDefect {
  cls: string;
  boxMm: [number, number, number, number];
  remnant?: boolean;
  source?: string;
}

export interface ActiveDefect extends RawTileDefect {
  id: number;
  requiredTool: string;
  progress: number;
  removed: boolean;
  cleanColor: [number, number, number];
  confidence: number;
  inScope: boolean;
}

export interface MotionSegment {
  kind: "point" | "line" | "area";
  points: [number, number][];
  contact: boolean;
}

export interface PipelineStage {
  idx: number;
  key: string;
  phase?: string;
  node?: string;
  shortLabel: string;
  label: string;
  toolId: string;
  motionLabel: string;
  criteria?: string;
  inspector?: string;
  fsmState?: string;
  dwellSec?: number;
  clipRects?: RectMm[];
  segments: MotionSegment[];
}

export interface PipelineStatus {
  running: boolean;
  completed: boolean;
  stageIdx: number;
  stageLabel: string;
  phase?: string;
  node?: string;
  criteria?: string;
  inspector?: string;
  toolId: string;
  motionLabel: string;
  fsmState: string;
  scenarioLabel?: string;
  yoloActive?: boolean;
  quadrant: WorkQuadrant;
  overallPct: number;
  removedCount: number;
  totalRemovable: number;
  stages: Array<{
    idx: number;
    shortLabel: string;
    node?: string;
    phase?: string;
    toolId: string;
    done: boolean;
    active: boolean;
  }>;
}

/**
 * 결함 종류별로 실제로 떼어 낼 수 있는 도구 (조선소 표면처리 관행 기준).
 * - 스패터: 니들 스케일러로 치핑(붙은 알갱이를 쳐서 떼어 냄) 또는 그라인더. 융착이라 블라스트로는 안 떨어짐
 * - 슬래그: 니들 치핑. 단단히 붙은 것은 그라인더
 * - 덧살·러그 자국: 그라인더로만 평탄화
 * - 마킹: 그라인더 또는 블라스트
 * - 백청: 와이어브러시 또는 블라스트
 * - 기름: 용제 탈지(공구 아님)
 */
export const TOOLS_FOR_DEFECT: Record<string, string[]> = {
  spatter: ["01_needle_scaler", "02_disc_grinder"],
  slag: ["01_needle_scaler", "02_disc_grinder"],
  excess_weld: ["02_disc_grinder"],
  lug_mark: ["02_disc_grinder"],
  marking: ["02_disc_grinder", "04_blasting_nozzle"],
  white_rust: ["03_power_wire_brush", "04_blasting_nozzle"],
  oil: [],
  no_work: [],
};

/**
 * 위 TOOLS_FOR_DEFECT는 '공정에서 이 결함을 어느 공구에 맡기나'(계획용)이고,
 * 이 표는 '공구가 닿으면 실제로 떨어지나'(물리용)이다. 공구는 닿은 곳을 이 표대로 깎기만 하고,
 * 어디를 어떤 공구로 갈지는 공정 계획이 정한다. 잘못 고른 공구도 실제와 같은 결과가 나온다.
 *   1    닿으면 제거
 *   0.35 일부만 (여러 번 지나가야 제거)
 *   0    안 떨어짐 → 보호 영역
 * 표에 없는 공구(진공·붓·스프레이·검사기)는 결함을 떼지 않는다.
 */
export const PHYSICAL_REMOVAL: Record<string, Record<string, number>> = {
  //               니들 스케일러          그라인더             와이어 브러시             블라스트
  slag:        { "01_needle_scaler": 1,    "02_disc_grinder": 1, "03_power_wire_brush": 0.35, "04_blasting_nozzle": 0.35 },
  spatter:     { "01_needle_scaler": 0,    "02_disc_grinder": 1, "03_power_wire_brush": 0,    "04_blasting_nozzle": 0 },    // 융착
  excess_weld: { "01_needle_scaler": 0,    "02_disc_grinder": 1, "03_power_wire_brush": 0,    "04_blasting_nozzle": 0 },
  lug_mark:    { "01_needle_scaler": 0,    "02_disc_grinder": 1, "03_power_wire_brush": 0,    "04_blasting_nozzle": 0 },
  marking:     { "01_needle_scaler": 0,    "02_disc_grinder": 1, "03_power_wire_brush": 0.35, "04_blasting_nozzle": 1 },
  white_rust:  { "01_needle_scaler": 0,    "02_disc_grinder": 1, "03_power_wire_brush": 1,    "04_blasting_nozzle": 1 },
  oil:         { "01_needle_scaler": 0,    "02_disc_grinder": 0, "03_power_wire_brush": 0,    "04_blasting_nozzle": 0 },    // 용제 탈지만
};

/**
 * 몇 번 '지나가야' 한꺼번에 떨어지는 조합. 그 전까지는 아무 변화가 없다 (붙어 있다가 N번째에 툭 떨어짐).
 * 한 번 지나감 = 공구가 결함 범위에 들어왔다가 나가는 것 (머물러 있는 동안은 한 번)
 */
export const PASSES_TO_REMOVE: Record<string, Record<string, number>> = {};

/**
 * 지나간 자리만 떨어지는 조합: 결함 상자 전체가 아니라 공구가 지나간 띠 안의 결함 픽셀만 떨어진다.
 * (용접선을 따라 길게 붙은 슬래그를 니들로 조금씩 쪼아 내는 동작)
 */
export const PARTIAL_REMOVAL: Record<string, Record<string, number>> = {
  // 레이어가 없을 때(판 이미지 못 받음)만 쓰는 예전 방식: 슬래그 × 니들
  slag: { "01_needle_scaler": 7.9 * (2 / 3) },
};

/**
 * 결함 레이어가 있을 때: 모든 공구가 '지나간 띠' 안의 결함 픽셀만 떼어 낸다 (상자째 사라지는 네모 모양이 생기지 않게).
 * 값 = 띠 반지름(mm, 판 기준). 한 번 지나갈 때 띠 안 픽셀 알파는 (1 − 제거 배율)만큼 남는다.
 */
export const TOOL_BAND_R_MM: Record<string, number> = {
  "01_needle_scaler": 7.9 * (2 / 3), // 니들 다발 × 커서 배율 (태블릿 커서와 같음)
  "02_disc_grinder": 6, // 기운 원판이 닿는 잘린 호
  "03_power_wire_brush": 15.5 * 0.5, // 문질러지는 범위(태블릿 mm 15.5) → 판 mm (2배 보기 기준)
  "04_blasting_nozzle": 9,
};
/** 상자 칸(1mm) 중 이 비율 이상 지나가면 그 결함은 '제거됨' */
const PARTIAL_DONE_RATIO = 0.95;

/** 공구가 결함을 친 순간 알림 (떨어져 나가는 조각 모션용). removed = 이번에 완전히 떨어짐 */
export interface DefectHit {
  cls: string;
  toolId: string;
  /** 맞은 자리(판 mm) */
  xMm: number;
  yMm: number;
  /** 결함 크기(판 mm, 긴 변) */
  sizeMm: number;
  removed: boolean;
  boxMm: [number, number, number, number];
  cleanColor: [number, number, number];
  /** 지나간 자리만 떨어지는 경우: 이번에 떨어진 띠(판 mm)와 새로 떨어진 픽셀 수 */
  seg?: KnockSeg;
  knockedPx?: number;
  /** 이번에 새로 들어온 지나감인지 (머무는 동안 계속 맞는 것과 구분) */
  newPass: boolean;
}
let defectHitListener: ((hit: DefectHit) => void) | null = null;
export function setDefectHitListener(fn: ((hit: DefectHit) => void) | null): void {
  defectHitListener = fn;
}

/** 작업 금지(마스킹 테이프) 영역: 어떤 공구도 건드리지 않는다 */
const MASK_CLASSES = new Set(["no_work"]);

/** 공구가 이 결함에 닿았을 때 떨어지는 정도 (0~1). 표에 없는 결함 종류는 그라인더·블라스트만 1 */
export function removalFactor(cls: string, toolId: string): number {
  if (MASK_CLASSES.has(cls)) return 0;
  const row = PHYSICAL_REMOVAL[cls];
  if (!row) return toolId === "02_disc_grinder" || toolId === "04_blasting_nozzle" ? 1 : 0;
  return row[toolId] ?? 0;
}

export function canToolRemove(cls: string, toolId: string): boolean {
  return removalFactor(cls, toolId) > 0;
}

/** 작업 금지(마스킹) 영역 상자(판 mm). 렌더러가 이 안은 전혀 건드리지 않는다 */
export function maskBoxes(defects: ActiveDefect[]): Array<[number, number, number, number]> {
  return defects.filter((d) => MASK_CLASSES.has(d.cls)).map((d) => d.boxMm);
}

/** 이 도구로 떨어지지 않는, 아직 남은 결함의 상자(판 mm). 도구 자국이 결함 픽셀을 지우지 않게 보호 */
export function protectedDefectBoxes(defects: ActiveDefect[], toolId: string): Array<[number, number, number, number]> {
  const out: Array<[number, number, number, number]> = [];
  for (const d of defects) {
    if (d.removed || MASK_CLASSES.has(d.cls)) continue;
    // 못 떼는 결함, 그리고 N번 지나가야 떨어지는 결함(아직 안 떨어짐)은 결함 픽셀을 그대로 둔다
    if (!canToolRemove(d.cls, toolId) || PASSES_TO_REMOVE[d.cls]?.[toolId]) out.push(d.boxMm);
  }
  return out;
}

export interface KnockSeg {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  r: number;
}

/** 방금 떨어진 결함 자리에만 그 도구의 실제 자국을 남긴다 */
export function stampRemovalMarks(
  _ctx: CanvasRenderingContext2D,
  defects: ActiveDefect[],
  _pxPerMm: number
): void {
  // 결함이 떨어진 모습은 결함 레이어(DefectLayer)가, 공구 자국은 공구 스트로크가 지나간 자리에만 그린다.
  // 여기서 결함 상자 크기로 도장을 찍으면 작업하지 않은 곳까지 네모로 바뀌어 보이므로, 표시만 지운다.
  for (const d of defects) delete (d as ActiveDefect & { removedBy?: string }).removedBy;
}

export function mapDefectToTool(cls: string): string {
  switch (cls) {
    case "oil":
      return "manual_degrease";
    case "slag":
      return "01_needle_scaler";
    case "spatter":
    case "excess_weld":
    case "lug_mark":
    case "marking":
      return "02_disc_grinder";
    case "white_rust":
      return "03_power_wire_brush";
    case "no_work":
      return "mask";
    default:
      return "02_disc_grinder";
  }
}

function sampleRingCleanColor(
  pixels: Uint8ClampedArray | null,
  w: number,
  h: number,
  box: [number, number, number, number]
): [number, number, number] {
  const fallback: [number, number, number] = [148, 152, 145];
  if (!pixels) return fallback;

  const bx0 = Math.max(0, Math.floor(box[0]));
  const by0 = Math.max(0, Math.floor(box[1]));
  const bx1 = Math.min(w - 1, Math.ceil(box[2]));
  const by1 = Math.min(h - 1, Math.ceil(box[3]));
  const pad = 4;
  const rx0 = Math.max(0, bx0 - pad);
  const ry0 = Math.max(0, by0 - pad);
  const rx1 = Math.min(w - 1, bx1 + pad);
  const ry1 = Math.min(h - 1, by1 + pad);

  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];

  for (let y = ry0; y <= ry1; y++) {
    for (let x = rx0; x <= rx1; x++) {
      if (x >= bx0 && x <= bx1 && y >= by0 && y <= by1) continue;
      const off = (y * w + x) * 4;
      const r = pixels[off];
      const g = pixels[off + 1];
      const b = pixels[off + 2];
      const lum = r + g + b;
      // Exclude dark oil/slag edges & harsh bright chalk artifacts
      if (lum < 140 || lum > 700) continue;
      rs.push(r);
      gs.push(g);
      bs.push(b);
    }
  }

  if (rs.length < 4) return fallback;
  rs.sort((a, b) => a - b);
  gs.sort((a, b) => a - b);
  bs.sort((a, b) => a - b);
  const mid = Math.floor(rs.length / 2);
  return [rs[mid], gs[mid], bs[mid]];
}

function deterministicConfidence(idx: number, cls: string): number {
  let h = idx * 37;
  for (let i = 0; i < cls.length; i++) {
    h = (h * 31 + cls.charCodeAt(i)) & 0xffff;
  }
  return Number((0.94 + (h % 6) * 0.01).toFixed(2));
}

export function prepareActiveDefects(
  raw: RawTileDefect[],
  surfaceImg: HTMLImageElement | null,
  scopeRect?: RectMm
): ActiveDefect[] {
  let pixels: Uint8ClampedArray | null = null;
  const w = 300;
  const h = 200;

  if (surfaceImg && surfaceImg.complete && surfaceImg.naturalWidth > 0) {
    try {
      const cv = document.createElement("canvas");
      cv.width = w;
      cv.height = h;
      const ctx = cv.getContext("2d");
      if (ctx) {
        ctx.drawImage(surfaceImg, 0, 0, w, h);
        pixels = ctx.getImageData(0, 0, w, h).data;
      }
    } catch {
      pixels = null;
    }
  }

  return raw.map((d, idx) => {
    let inScope = true;
    let effectiveBox: [number, number, number, number] = [
      d.boxMm[0],
      d.boxMm[1],
      d.boxMm[2],
      d.boxMm[3],
    ];
    if (scopeRect) {
      const ix0 = Math.max(d.boxMm[0], scopeRect[0]);
      const iy0 = Math.max(d.boxMm[1], scopeRect[1]);
      const ix1 = Math.min(d.boxMm[2], scopeRect[2]);
      const iy1 = Math.min(d.boxMm[3], scopeRect[3]);
      inScope = ix1 > ix0 && iy1 > iy0;
      if (inScope) {
        effectiveBox = [ix0, iy0, ix1, iy1];
      }
    }
    return {
      ...d,
      boxMm: effectiveBox,
      id: idx,
      requiredTool: mapDefectToTool(d.cls),
      progress: 0,
      removed: false,
      cleanColor: sampleRingCleanColor(pixels, w, h, effectiveBox),
      confidence: deterministicConfidence(idx, d.cls),
      inScope,
    };
  });
}

/** 선분과 상자 사이 최소 거리의 제곱 (선분을 0.5mm 간격으로 짚어 본다) */
function pointToBoxDistSq(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  box: [number, number, number, number]
): number {
  const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 0.5));
  let best = Infinity;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
    const dx = Math.max(box[0] - x, 0, x - box[2]);
    const dy = Math.max(box[1] - y, 0, y - box[3]);
    best = Math.min(best, dx * dx + dy * dy);
    if (best === 0) break;
  }
  return best;
}

function pointToSegDistSq(
  px: number,
  py: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): number {
  const vx = x1 - x0;
  const vy = y1 - y0;
  const wx = px - x0;
  const wy = py - y0;
  const c1 = wx * vx + wy * vy;
  if (c1 <= 0) return wx * wx + wy * wy;
  const c2 = vx * vx + vy * vy;
  if (c2 <= c1) {
    const dx = px - x1;
    const dy = py - y1;
    return dx * dx + dy * dy;
  }
  const b = c1 / c2;
  const bx = x0 + b * vx;
  const by = y0 + b * vy;
  const dx = px - bx;
  const dy = py - by;
  return dx * dx + dy * dy;
}

function paintCleanSteelPatch(
  ctx: CanvasRenderingContext2D,
  d: ActiveDefect,
  pxPerMm: number,
  alpha: number
): void {
  const [x0, y0, x1, y1] = d.boxMm;
  const padMm = 1.6;
  const rx0 = Math.max(0, x0 - padMm) * pxPerMm;
  const ry0 = Math.max(0, y0 - padMm) * pxPerMm;
  const rx1 = Math.min(300, x1 + padMm) * pxPerMm;
  const ry1 = Math.min(200, y1 + padMm) * pxPerMm;
  const cx = (rx0 + rx1) * 0.5;
  const cy = (ry0 + ry1) * 0.5;
  const rw = Math.max(4, rx1 - rx0);
  const rh = Math.max(4, ry1 - ry0);
  const rad = Math.max(rw, rh) * 0.58;
  const [r, g, b] = d.cleanColor;

  ctx.save();
  const grad = ctx.createRadialGradient(cx, cy, rad * 0.35, cx, cy, rad);
  grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${alpha})`);
  grad.addColorStop(0.75, `rgba(${r}, ${g}, ${b}, ${alpha * 0.88})`);
  grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
  ctx.fillStyle = grad;
  ctx.fillRect(rx0, ry0, rw, rh);
  ctx.restore();
}

function toolReachMm(toolId: string): number {
  switch (toolId) {
    case "01_needle_scaler":
      return 6.5;
    case "02_disc_grinder":
      return 8.5;
    case "03_power_wire_brush":
      return 9.5;
    case "04_blasting_nozzle":
      return 14.5;
    default:
      return 6.0;
  }
}

/**
 * Updates matching JSON defect removal progress along tool stroke `(px0, py0) -> (px1, py1)` in full-plate mm.
 * Visual scraping is performed directly on pixels by SurfaceWorkRenderer so no flat radial blob covers tool texture.
 */
export function eraseDefectsAlongStroke(
  _ctx: CanvasRenderingContext2D | null,
  defects: ActiveDefect[],
  toolId: string,
  px0: number,
  py0: number,
  px1: number,
  py1: number,
  _pxPerMm: number,
  layers?: DefectLayers | null
): number {
  if (!defects.length) return 0;
  if (
    toolId !== "01_needle_scaler" &&
    toolId !== "02_disc_grinder" &&
    toolId !== "03_power_wire_brush" &&
    toolId !== "04_blasting_nozzle"
  ) {
    return 0;
  }

  const reach = toolReachMm(toolId);
  let touched = 0;

  for (const d of defects) {
    if (!d.inScope || d.removed || d.requiredTool === "mask" || d.requiredTool === "manual_degrease") continue;
    const factor = removalFactor(d.cls, toolId);
    if (factor <= 0) continue;

    const [bx0, by0, bx1, by1] = d.boxMm;
    const cx = (bx0 + bx1) * 0.5;
    const cy = (by0 + by1) * 0.5;
    const halfSpan = Math.min(18, Math.max(bx1 - bx0, by1 - by0) * 0.35);
    const maxDist = reach + halfSpan;

    // Also quick check if stroke endpoints fall inside expanded box (for long boxes)
    const inExpandedBox =
      (px1 >= bx0 - reach && px1 <= bx1 + reach && py1 >= by0 - reach && py1 <= by1 + reach) ||
      (px0 >= bx0 - reach && px0 <= bx1 + reach && py0 >= by0 - reach && py0 <= by1 + reach);

    const distSq = inExpandedBox ? 0 : pointToSegDistSq(cx, cy, px0, py0, px1, py1);
    const dd = d as ActiveDefect & {
      removedBy?: string; hitBy?: string; passes?: number; partial?: boolean; cover?: Uint8Array;
    };
    // 결함 레이어 방식: 띠 안 픽셀만, 제거 배율만큼 흐리게(1이면 바로 떨어짐)
    const bandR = layers ? TOOL_BAND_R_MM[toolId] : undefined;
    if (layers && bandR && layers.rects.has(d.id)) {
      if (pointToBoxDistSq(px0, py0, px1, py1, d.boxMm) > bandR * bandR) {
        if (dd.hitBy === toolId) dd.hitBy = undefined;
        continue;
      }
      const newPass = dd.hitBy !== toolId;
      dd.hitBy = toolId;
      dd.partial = true;
      const seg: KnockSeg = { x0: px0, y0: py0, x1: px1, y1: py1, r: bandR };
      // 한 점 위를 한 번 지나가는 동안(띠 지름만큼 이동) 합쳐서 (1 − 제거 배율)만큼 남도록, 이동 거리에 비례해 흐린다.
      // 제자리에 머물면 더 옅어지지 않는다 (제거 배율 1인 공구는 닿자마자 떨어짐)
      const segLen = Math.hypot(px1 - px0, py1 - py0);
      const mul = factor >= 1 ? 0 : Math.pow(1 - factor, Math.min(1, segLen / (2 * bandR)));
      const knockedPx = mul < 1 ? lowerDefect(layers, d.id, { mul }, seg) : 0;
      const remaining = defectRemainingRatio(layers, d.id) ?? 0;
      d.progress = 1 - remaining;
      if (d.progress >= PARTIAL_DONE_RATIO) {
        d.removed = true;
        dd.removedBy = toolId;
        lowerDefect(layers, d.id, { max: 0 });
      }
      if (defectHitListener) {
        const hx = Math.max(bx0, Math.min(bx1, px1));
        const hy = Math.max(by0, Math.min(by1, py1));
        defectHitListener({
          cls: d.cls, toolId, xMm: hx, yMm: hy,
          sizeMm: Math.max(bx1 - bx0, by1 - by0),
          removed: d.removed, newPass, boxMm: d.boxMm, cleanColor: d.cleanColor,
          seg, knockedPx,
        });
      }
      touched++;
      continue;
    }
    const partialR = PARTIAL_REMOVAL[d.cls]?.[toolId];
    if (partialR) {
      // 지나간 띠가 상자에 닿을 때만: 그 띠 안의 결함 픽셀만 떨어진다
      if (pointToBoxDistSq(px0, py0, px1, py1, d.boxMm) > partialR * partialR) {
        if (dd.hitBy === toolId) dd.hitBy = undefined;
        continue;
      }
      const newPass = dd.hitBy !== toolId;
      dd.hitBy = toolId;
      dd.partial = true;
      const seg: KnockSeg = { x0: px0, y0: py0, x1: px1, y1: py1, r: partialR };
      // 결함 레이어에서 띠 안의 이 결함 픽셀만 걷어 낸다
      const knockedPx = layers ? lowerDefect(layers, d.id, { max: 0 }, seg) : 0;
      const remaining = layers ? defectRemainingRatio(layers, d.id) : undefined;
      // 레이어가 없으면: 상자를 1mm 칸으로 나눠 띠가 지나간 칸을 센다
      const gw = Math.max(1, Math.ceil(bx1 - bx0)), gh = Math.max(1, Math.ceil(by1 - by0));
      if (!dd.cover) dd.cover = new Uint8Array(gw * gh);
      let covered = 0;
      for (let gy = 0; gy < gh; gy++) {
        for (let gx = 0; gx < gw; gx++) {
          const i = gy * gw + gx;
          if (!dd.cover[i]) {
            const mx = Math.min(bx1, bx0 + gx + 0.5), my = Math.min(by1, by0 + gy + 0.5);
            if (pointToSegDistSq(mx, my, px0, py0, px1, py1) <= partialR * partialR) dd.cover[i] = 1;
          }
          covered += dd.cover[i];
        }
      }
      d.progress = remaining !== undefined ? 1 - remaining : covered / (gw * gh);
      if (d.progress >= PARTIAL_DONE_RATIO) {
        d.removed = true;
        dd.removedBy = toolId;
      }
      if (defectHitListener) {
        const hx = Math.max(bx0, Math.min(bx1, px1));
        const hy = Math.max(by0, Math.min(by1, py1));
        defectHitListener({
          cls: d.cls, toolId, xMm: hx, yMm: hy,
          sizeMm: Math.max(bx1 - bx0, by1 - by0),
          removed: d.removed, newPass, boxMm: d.boxMm, cleanColor: d.cleanColor,
          seg, knockedPx,
        });
      }
      touched++;
      continue;
    }
    if (distSq <= maxDist * maxDist) {
      const newPass = dd.hitBy !== toolId;
      dd.hitBy = toolId;
      const passesNeeded = PASSES_TO_REMOVE[d.cls]?.[toolId];
      if (passesNeeded) {
        // N번 지나갈 때까지는 그대로, N번째에 한꺼번에 떨어짐
        if (newPass) dd.passes = (dd.passes ?? 0) + 1;
        if ((dd.passes ?? 0) >= passesNeeded) d.progress = 1;
      } else {
        const step = (toolId === "04_blasting_nozzle" || inExpandedBox ? 1.0 : 0.85) * factor;
        d.progress = Math.min(1, d.progress + step);
      }
      if (d.progress >= 0.92) {
        d.removed = true;
        dd.removedBy = toolId;
      }
      // 결함 레이어: 떨어진 만큼 흐려지고, 다 떨어지면 사라진다 (와이어 브러시·블라스트는 서서히)
      if (layers) lowerDefect(layers, d.id, { max: d.removed ? 0 : 1 - d.progress });
      if (defectHitListener) {
        // 맞은 자리 = 공구 끝을 결함 상자 안으로 끌어당긴 점
        const hx = Math.max(bx0, Math.min(bx1, px1));
        const hy = Math.max(by0, Math.min(by1, py1));
        defectHitListener({
          cls: d.cls, toolId, xMm: hx, yMm: hy,
          sizeMm: Math.max(bx1 - bx0, by1 - by0),
          removed: d.removed, newPass, boxMm: d.boxMm, cleanColor: d.cleanColor,
        });
      }
      touched++;
    } else if (dd.hitBy === toolId) {
      dd.hitBy = undefined; // 범위를 벗어남 → 다음에 들어오면 새 지나감
    }
  }

  return touched;
}

export function eraseOilDefectsInstant(
  ctx: CanvasRenderingContext2D,
  defects: ActiveDefect[],
  pxPerMm: number
): number {
  let count = 0;
  for (const d of defects) {
    if (d.inScope && d.cls === "oil" && !d.removed) {
      d.progress = 1;
      d.removed = true;
      paintCleanSteelPatch(ctx, d, pxPerMm, 0.94);
      count++;
    }
  }
  return count;
}

function insideAnyMask(x: number, y: number, masks: ActiveDefect[]): boolean {
  for (const m of masks) {
    const [x0, y0, x1, y1] = m.boxMm;
    if (x >= x0 - 4 && x <= x1 + 4 && y >= y0 - 4 && y <= y1 + 4) return true;
  }
  return false;
}

function buildRasterSegments(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  pitchMm: number,
  masks: ActiveDefect[]
): MotionSegment[] {
  const segs: MotionSegment[] = [];
  const rows = Math.max(2, Math.round((y1 - y0) / pitchMm));
  const stepY = (y1 - y0) / rows;
  const curPts: [number, number][] = [];

  for (let r = 0; r <= rows; r++) {
    const y = y0 + r * stepY;
    const leftToRight = r % 2 === 0;
    const ax = leftToRight ? x0 : x1;
    const bx = leftToRight ? x1 : x0;
    if (masks.length && insideAnyMask((ax + bx) * 0.5, y, masks)) {
      if (curPts.length >= 2) {
        segs.push({ kind: "area", points: curPts.slice(), contact: true });
      }
      curPts.length = 0;
      continue;
    }
    curPts.push([ax, y], [bx, y]);
  }
  if (curPts.length >= 2) {
    segs.push({ kind: "area", points: curPts, contact: true });
  }
  return segs;
}

function boxToLineOrPoint(d: ActiveDefect): MotionSegment {
  const [x0, y0, x1, y1] = d.boxMm;
  const w = Math.max(0.5, x1 - x0);
  const h = Math.max(0.5, y1 - y0);
  const cx = (x0 + x1) * 0.5;
  const cy = (y0 + y1) * 0.5;
  if (Math.max(w, h) <= 7.5) {
    return { kind: "point", points: [[cx, cy]], contact: true };
  }
  if (w >= h) {
    return {
      kind: "line",
      points: [
        [Math.min(x0 + 2, cx), cy],
        [Math.max(x1 - 2, cx), cy],
        [Math.min(x0 + 2, cx), cy],
      ],
      contact: true,
    };
  }
  return {
    kind: "line",
    points: [
      [cx, Math.min(y0 + 2, cy)],
      [cx, Math.max(y1 - 2, cy)],
      [cx, Math.min(y0 + 2, cy)],
    ],
    contact: true,
  };
}

function clusterPoints(pts: Array<[number, number]>, radiusMm: number): Array<[number, number]> {
  const clusters: Array<[number, number]> = [];
  const used = new Array<boolean>(pts.length).fill(false);

  for (let i = 0; i < pts.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    let sx = pts[i][0];
    let sy = pts[i][1];
    let cnt = 1;
    for (let j = i + 1; j < pts.length; j++) {
      if (used[j]) continue;
      if (Math.hypot(pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]) <= radiusMm) {
        used[j] = true;
        sx += pts[j][0];
        sy += pts[j][1];
        cnt++;
      }
    }
    clusters.push([sx / cnt, sy / cnt]);
  }

  // Nearest-neighbor ordering
  if (clusters.length <= 2) return clusters;
  const ordered: Array<[number, number]> = [clusters.shift()!];
  while (clusters.length) {
    const last = ordered[ordered.length - 1];
    let bestIdx = 0;
    let bestD = Infinity;
    for (let i = 0; i < clusters.length; i++) {
      const d = (clusters[i][0] - last[0]) ** 2 + (clusters[i][1] - last[1]) ** 2;
      if (d < bestD) {
        bestD = d;
        bestIdx = i;
      }
    }
    ordered.push(clusters.splice(bestIdx, 1)[0]);
  }
  return ordered;
}

function detectWeldSeamLines(defects: ActiveDefect[]): MotionSegment[] {
  const weldBoxes = defects.filter(
    (d) =>
      d.cls === "slag" ||
      d.cls === "excess_weld" ||
      d.cls === "lug_mark" ||
      d.cls === "white_rust"
  );

  // Cluster centers along X (vertical seam) and Y (horizontal seam)
  const xs = weldBoxes.map((d) => (d.boxMm[0] + d.boxMm[2]) * 0.5);
  const ys = weldBoxes.map((d) => (d.boxMm[1] + d.boxMm[3]) * 0.5);

  const histX = new Map<number, number>();
  const histY = new Map<number, number>();
  for (const x of xs) {
    const bin = Math.round(x / 18) * 18;
    histX.set(bin, (histX.get(bin) ?? 0) + 1);
  }
  for (const y of ys) {
    const bin = Math.round(y / 18) * 18;
    histY.set(bin, (histY.get(bin) ?? 0) + 1);
  }

  const segs: MotionSegment[] = [];
  let bestX = 152;
  let bestXCnt = 0;
  for (const [bin, cnt] of histX.entries()) {
    if (cnt > bestXCnt && bin > 22 && bin < 278) {
      bestXCnt = cnt;
      bestX = bin;
    }
  }

  let bestY = 166;
  let bestYCnt = 0;
  for (const [bin, cnt] of histY.entries()) {
    if (cnt > bestYCnt && bin > 22 && bin < 182) {
      bestYCnt = cnt;
      bestY = bin;
    }
  }

  if (bestXCnt >= 2) {
    segs.push({ kind: "line", points: [[bestX, 18], [bestX, 184]], contact: true });
  }
  if (bestYCnt >= 2) {
    segs.push({ kind: "line", points: [[18, bestY], [282, bestY]], contact: true });
  }
  if (!segs.length) {
    segs.push({ kind: "line", points: [[152, 22], [152, 178]], contact: true });
    segs.push({ kind: "line", points: [[28, 100], [272, 100]], contact: true });
  }
  return segs;
}

function buildEdgeRoundingSegments(weldSegs: MotionSegment[], passes = 3): MotionSegment[] {
  const baseSegs = weldSegs.length
    ? weldSegs
    : [{ kind: "line" as const, points: [[152, 22], [152, 178]] as [number, number][], contact: true }];
  const out: MotionSegment[] = [];
  for (let p = 0; p < passes; p++) {
    const offset = (p - 1) * 1.6;
    for (const seg of baseSegs) {
      out.push({
        kind: "line",
        points: seg.points.map(([x, y]) => [x + offset, y + offset * 0.5]),
        contact: true,
      });
    }
  }
  return out;
}

function buildDftGridSegments(rect: RectMm, cols = 3, rows = 2): MotionSegment[] {
  const [x0, y0, x1, y1] = rect;
  const segs: MotionSegment[] = [];
  for (let r = 0; r < rows; r++) {
    const ry = rows === 1 ? (y0 + y1) * 0.5 : y0 + ((y1 - y0) * (r + 0.5)) / rows;
    for (let c = 0; c < cols; c++) {
      const col = r % 2 === 0 ? c : cols - 1 - c;
      const cx = cols === 1 ? (x0 + x1) * 0.5 : x0 + ((x1 - x0) * (col + 0.5)) / cols;
      segs.push({ kind: "point", points: [[cx, ry]], contact: true });
    }
  }
  return segs;
}

export function buildFullProcessStages(defects: ActiveDefect[]): PipelineStage[] {
  const masks = defects.filter((d) => d.requiredTool === "mask");
  const slags = defects.filter((d) => d.requiredTool === "01_needle_scaler");
  const spatters = defects.filter((d) => d.cls === "spatter");
  const linearGrind = defects.filter(
    (d) => d.requiredTool === "02_disc_grinder" && d.cls !== "spatter"
  );
  const rusts = defects.filter((d) => d.requiredTool === "03_power_wire_brush");
  const weldSegs = detectWeldSeamLines(defects);

  // B1: Needle scaler (slag area/line repeated passes)
  const b1Segs: MotionSegment[] = slags.map(boxToLineOrPoint);
  if (!b1Segs.length) {
    b1Segs.push({ kind: "line", points: [[150, 40], [150, 160], [150, 40]], contact: true });
  }

  // B2: Disc grinder (spatter point clusters)
  const spatterPts = spatterClusterCenters(spatters);
  const b2Segs: MotionSegment[] = spatterPts.map(
    (pt): MotionSegment => ({ kind: "point", points: [pt], contact: true })
  );
  if (!b2Segs.length) {
    b2Segs.push(
      { kind: "point", points: [[138, 72]], contact: true },
      { kind: "point", points: [[166, 128]], contact: true }
    );
  }

  // B3: Disc grinder (linear weld bead & lug follow)
  const b3Segs: MotionSegment[] = linearGrind.map(boxToLineOrPoint);
  if (!b3Segs.length) {
    b3Segs.push(...weldSegs);
  }

  // B4: Disc grinder (edge rounding — 3 passes or R >= 2 mm)
  const b4Segs = buildEdgeRoundingSegments(weldSegs, 3);

  // B5: Power brush (primer damage / local rust)
  const b5Segs: MotionSegment[] = [];
  for (const r of rusts) {
    const [x0, y0, x1, y1] = r.boxMm;
    const pad = 2;
    const sx0 = Math.max(6, x0 + pad);
    const sx1 = Math.min(294, Math.max(sx0 + 4, x1 - pad));
    const sy0 = Math.max(6, y0 + pad);
    const sy1 = Math.min(194, Math.max(sy0 + 4, y1 - pad));
    b5Segs.push(...buildRasterSegments(sx0, sy0, sx1, sy1, 8, masks));
  }
  if (!b5Segs.length) {
    b5Segs.push(...buildRasterSegments(120, 45, 184, 155, 11, masks));
  }

  // B6·Q1: Blasting raster
  const b6Segs = buildRasterSegments(14, 16, 286, 184, 21, masks);
  // C1: Top-to-bottom vacuum & air sweep (y increases from top to bottom)
  const c1Segs = buildRasterSegments(16, 18, 284, 182, 24, masks);
  // D1: Multi-layer coating (Stripe x2 -> Spray x2)
  const d1StripeSegs: MotionSegment[] = [
    ...weldSegs,
    ...weldSegs.map((s) => ({
      ...s,
      points: s.points.slice().reverse() as [number, number][],
    })),
  ];
  const d1SpraySegs: MotionSegment[] = [
    ...buildRasterSegments(14, 14, 286, 186, 26, masks),
    ...buildRasterSegments(14, 18, 286, 182, 28, masks),
  ];
  // E2: DFT measurement grid (6 points)
  const e2DftSegs = buildDftGridSegments([28, 28, 272, 172], 3, 2);

  return [
    {
      idx: 0,
      key: "b1_slag",
      phase: "① 표면처리",
      node: "B1",
      shortLabel: "B1·슬래그",
      label: "B1 슬래그 치핑·박리 · T1 니들 스케일러",
      toolId: "01_needle_scaler",
      motionLabel: "면형 반복",
      criteria: "재인식 시 미검출",
      inspector: "CAM-1, CAM-2",
      fsmState: "Execution",
      segments: b1Segs,
    },
    {
      idx: 1,
      key: "b2_spatter",
      phase: "① 표면처리",
      node: "B2",
      shortLabel: "B2·스패터",
      label: "B2 스패터 긁기·국소 연삭 · T2 그라인더",
      toolId: "02_disc_grinder",
      motionLabel: "점형 국소",
      criteria: "재인식 시 미검출",
      inspector: "CAM-2",
      fsmState: "Execution",
      segments: b2Segs,
    },
    {
      idx: 2,
      key: "b3_bead",
      phase: "① 표면처리",
      node: "B3",
      shortLabel: "B3·비드",
      label: "B3 비드 덧살 연삭 · T2 그라인더",
      toolId: "02_disc_grinder",
      motionLabel: "선형 추종",
      criteria: "재인식 시 미검출, 덧살 높이",
      inspector: "CAM-2, CAM-3",
      fsmState: "Execution",
      segments: b3Segs,
    },
    {
      idx: 3,
      key: "b4_edge",
      phase: "① 표면처리",
      node: "B4",
      shortLabel: "B4·모서리",
      label: "B4 모서리 라운딩 · T2 그라인더 (3회 연삭)",
      toolId: "02_disc_grinder",
      motionLabel: "선형 추종 (3회)",
      criteria: "R ≥ 2 mm 또는 3회 연삭",
      inspector: "CAM-3, 패스 로그",
      fsmState: "Execution",
      segments: b4Segs,
    },
    {
      idx: 4,
      key: "b5_rust",
      phase: "① 표면처리",
      node: "B5",
      shortLabel: "B5·녹전처리",
      label: "B5 프라이머 손상·녹 국부 전처리 · T3 파워 브러시",
      toolId: "03_power_wire_brush",
      motionLabel: "선형 / 면형",
      criteria: "재인식 시 미검출",
      inspector: "CAM-2",
      fsmState: "Execution",
      segments: b5Segs,
    },
    {
      idx: 5,
      key: "be_env",
      phase: "① 표면처리",
      node: "BE",
      shortLabel: "BE·환경확인",
      label: "BE 블라스팅 환경 확인 (RH ≤ 85%, 강판 ≥ 이슬점 + 3℃)",
      toolId: "04_blasting_nozzle",
      motionLabel: "환경 게이트",
      criteria: "RH ≤ 85 %, 강판 ≥ 이슬점 + 3 ℃",
      inspector: "INS-1, CAM-4",
      fsmState: "Inspection",
      dwellSec: 0.7,
      segments: [],
    },
    {
      idx: 6,
      key: "b6_q1_blast",
      phase: "① 표면처리",
      node: "B6·Q1",
      shortLabel: "B6·블라스트",
      label: "B6·Q1 블라스팅 → 청정도·조도 검사 · T4 노즐",
      toolId: "04_blasting_nozzle",
      motionLabel: "면형 래스터",
      criteria: "Sa 2.5, 조도 30–75 μm",
      inspector: "CAM-2(표준 조명), INS-2",
      fsmState: "Execution",
      segments: b6Segs,
    },
    {
      idx: 7,
      key: "c1_vacuum",
      phase: "② 청소",
      node: "C1",
      shortLabel: "C1·분진청소",
      label: "C1 연마재·분진 제거 · T5 진공·에어 노즐",
      toolId: "05_vacuum_air_nozzle",
      motionLabel: "상부→하부 면형",
      criteria: "분진량 등급 ≤ 1",
      inspector: "INS-3",
      fsmState: "Execution",
      segments: c1Segs,
    },
    {
      idx: 8,
      key: "c2_oil_salt",
      phase: "② 청소",
      node: "C2",
      shortLabel: "C2·유분염분",
      label: "C2 유분·염분 제거 · 오염 영역 국소 세정",
      toolId: "05_vacuum_air_nozzle",
      motionLabel: "오염 영역 국소",
      criteria: "NaCl ≤ 50 mg/m², 유분 없음",
      inspector: "CAM-2(UV), INS-4",
      fsmState: "Execution",
      dwellSec: 0.75,
      segments: [],
    },
    {
      idx: 9,
      key: "d0_env",
      phase: "③ 도장",
      node: "D0",
      shortLabel: "D0·도장환경",
      label: "D0 도장 환경 확인 (RH ≤ 85%, 강판 ≥ 이슬점 + 3℃)",
      toolId: "06_pressure_fed_stripe_brush",
      motionLabel: "환경 게이트",
      criteria: "RH ≤ 85 %, 강판 ≥ 이슬점 + 3 ℃",
      inspector: "INS-1, CAM-4",
      fsmState: "Inspection",
      dwellSec: 0.65,
      segments: [],
    },
    {
      idx: 10,
      key: "d1_stripe",
      phase: "③ 도장",
      node: "D1",
      shortLabel: "D1·스트라이프",
      label: "D1 층별 도장(1/2) · T6 스트라이프 붓 (2회 이상)",
      toolId: "06_pressure_fed_stripe_brush",
      motionLabel: "선형 2회 (층별)",
      criteria: "스트라이프·스프레이 각 2회 이상",
      inspector: "층수 로그, CAM-2(누락)",
      fsmState: "Execution",
      segments: d1StripeSegs,
    },
    {
      idx: 11,
      key: "d1_spray",
      phase: "③ 도장",
      node: "D1",
      shortLabel: "D1·스프레이",
      label: "D1 층별 도장(2/2) · T7 에어리스 스프레이 (2회 이상)",
      toolId: "07_airless_spray_gun",
      motionLabel: "면형 래스터 2회",
      criteria: "스트라이프·스프레이 각 2회 이상",
      inspector: "층수 로그, CAM-2(누락)",
      fsmState: "Execution",
      segments: d1SpraySegs,
    },
    {
      idx: 12,
      key: "e1_surface",
      phase: "④ 검사·후속",
      node: "E1",
      shortLabel: "E1·표면확인",
      label: "E1 표면 상태 확인 · CAM-2 면형 스캔",
      toolId: "08_multi_inspector",
      motionLabel: "면형 스캔",
      criteria: "미도장부·오염 없음",
      inspector: "CAM-2",
      fsmState: "Inspection",
      dwellSec: 0.65,
      segments: [],
    },
    {
      idx: 13,
      key: "e2_dft",
      phase: "④ 검사·후속",
      node: "E2",
      shortLabel: "E2·도막두께",
      label: "E2 도막 두께 측정 · T8 만능 검사기 (INS-5)",
      toolId: "08_multi_inspector",
      motionLabel: "측정점 격자",
      criteria: "90/10 규칙, NDFT 320 μm",
      inspector: "INS-5",
      fsmState: "Inspection",
      segments: e2DftSegs,
    },
    {
      idx: 14,
      key: "e3_defect",
      phase: "④ 검사·후속",
      node: "E3",
      shortLabel: "E3·결함판별",
      label: "E3 도장 결함 판별 · 비스듬 조명 스캔",
      toolId: "08_multi_inspector",
      motionLabel: "면형 스캔",
      criteria: "핀홀·흘러내림·들뜸·과도막 없음",
      inspector: "CAM-2(비스듬 조명), INS-5",
      fsmState: "Inspection",
      dwellSec: 0.65,
      segments: [],
    },
    {
      idx: 15,
      key: "e4_e5_qa",
      phase: "④ 검사·후속",
      node: "E4·E5",
      shortLabel: "E4·품질판정",
      label: "E4·E5 최종 품질 판정 PASS (불합격 시 T2→T6/T7 재작업)",
      toolId: "08_multi_inspector",
      motionLabel: "재검사 합격",
      criteria: "재검사 합격",
      inspector: "CAM-1~4, INS-1~5",
      fsmState: "Completed",
      dwellSec: 0.9,
      segments: [],
    },
  ];
}

function clampPtToRect(pt: [number, number], rect: RectMm): [number, number] {
  return [
    Math.max(rect[0], Math.min(rect[2], pt[0])),
    Math.max(rect[1], Math.min(rect[3], pt[1])),
  ];
}

function clampSegmentToRect(seg: MotionSegment, rect: RectMm): MotionSegment {
  return {
    ...seg,
    points: seg.points.map((p) => clampPtToRect(p, rect)),
  };
}

export function buildP_c25_r03_Q3YoloStages(defects: ActiveDefect[]): PipelineStage[] {
  const safeRect: RectMm = [2.5, 102.5, 147.5, 197.5];
  const scoped = defects.filter((d) => d.inScope);
  const masks = scoped.filter((d) => d.requiredTool === "mask");
  const slags = scoped.filter((d) => d.requiredTool === "01_needle_scaler");
  const spatters = scoped.filter((d) => d.cls === "spatter");
  const linearGrind = scoped.filter(
    (d) => d.requiredTool === "02_disc_grinder" && d.cls !== "spatter"
  );
  const rusts = scoped.filter((d) => d.requiredTool === "03_power_wire_brush");

  // B1: Needle scaler — horizontal weld-line slag stripping
  const b1Segs: MotionSegment[] = [
    { kind: "line", points: [[3, 164.2], [147, 164.2], [3, 164.2]], contact: true },
  ];
  for (const s of slags) {
    const cy = (s.boxMm[1] + s.boxMm[3]) * 0.5;
    if (Math.abs(cy - 164.2) > 6) {
      b1Segs.push(clampSegmentToRect(boxToLineOrPoint(s), safeRect));
    }
  }

  // B2: Disc grinder — spatter point clusters (7.2 mm radius)
  const spatterPts = spatterClusterCenters(spatters, 7.2).map((p) => clampPtToRect(p, safeRect));
  const b2Segs: MotionSegment[] = spatterPts.map(
    (pt): MotionSegment => ({ kind: "point", points: [pt], contact: true })
  );
  if (!b2Segs.length) {
    b2Segs.push(
      { kind: "point", points: [[42, 162]], contact: true },
      { kind: "point", points: [[110, 166]], contact: true }
    );
  }

  // B3: Disc grinder — excess_weld, lug_mark, marking linear grind
  const b3Segs: MotionSegment[] = linearGrind.map((d) =>
    clampSegmentToRect(boxToLineOrPoint(d), safeRect)
  );
  if (!b3Segs.length) {
    b3Segs.push({ kind: "line", points: [[4, 163.5], [147, 163.5]], contact: true });
  }

  // B4: Disc grinder — T-weld edge rounding (3 passes)
  const b4Segs = buildEdgeRoundingSegments(
    [
      { kind: "line", points: [[6, 108], [6, 192]], contact: true },
      { kind: "line", points: [[4, 163.5], [147, 163.5]], contact: true },
    ],
    3
  ).map((seg) => clampSegmentToRect(seg, safeRect));

  // B5: Power brush — white_rust area rasters clamped cleanly inside Q3
  const b5Segs: MotionSegment[] = [];
  for (const r of rusts) {
    const [x0, y0, x1, y1] = r.boxMm;
    const sx0 = Math.max(safeRect[0], x0 + 1.5);
    const sx1 = Math.min(safeRect[2], Math.max(sx0 + 3, x1 - 1.5));
    const sy0 = Math.max(safeRect[1], y0 + 1.5);
    const sy1 = Math.min(safeRect[3], Math.max(sy0 + 3, y1 - 1.5));
    b5Segs.push(...buildRasterSegments(sx0, sy0, sx1, sy1, 6.5, masks));
  }
  if (!b5Segs.length) {
    b5Segs.push(...buildRasterSegments(4, 168, 146, 184, 6.5, masks));
  }

  // B6·Q1: Blasting (#4) — strictly T-shaped grey bare-steel weld zone only
  const b6Segs: MotionSegment[] = [
    { kind: "area", points: [[4.5, 102], [4.5, 198], [12.0, 198], [12.0, 102]], contact: true },
    {
      kind: "area",
      points: [
        [4, 151],
        [147, 151],
        [147, 159.5],
        [4, 159.5],
        [4, 168],
        [147, 168],
        [147, 176],
        [4, 176],
      ],
      contact: true,
    },
  ];

  // C1: Vacuum + air (#5) — top-to-bottom within T-shaped grey bare-steel weld zone
  const c1Segs: MotionSegment[] = [
    { kind: "area", points: [[9.0, 102], [9.0, 198]], contact: true },
    { kind: "area", points: [[4, 156], [147, 156], [147, 171], [4, 171]], contact: true },
  ];

  // D1 Stripe (#6) — T-weld centerlines x2 (white epoxy)
  const d1StripeSegs: MotionSegment[] = [
    { kind: "line", points: [[3.5, 102], [3.5, 198], [3.5, 102]], contact: true },
    { kind: "line", points: [[3.5, 163.5], [147, 163.5], [3.5, 163.5]], contact: true },
  ];

  // D1 Spray (#7) — T-shaped bare-steel zone x2 (grey primer)
  const d1SpraySegs: MotionSegment[] = [
    { kind: "area", points: [[7.5, 102], [7.5, 198], [10.0, 198], [10.0, 102]], contact: true },
    {
      kind: "area",
      points: [
        [4, 156.5],
        [147, 156.5],
        [147, 170.5],
        [4, 170.5],
        [4, 158],
        [147, 158],
      ],
      contact: true,
    },
  ];

  // E2: DFT grid strictly along T-weld bare steel zone
  const e2DftSegs = buildDftGridSegments([14, 154, 140, 174], 3, 2);

  return [
    {
      idx: 0,
      key: "yolo_detect",
      phase: "인지",
      node: "A",
      shortLabel: "A·인지",
      label: "CAM-1 YOLO 인지 · Q3 결함 및 나철 회색영역 분할",
      toolId: "08_multi_inspector",
      motionLabel: "광각 RGB-D 스캔",
      criteria: "결함 위치·면적 산출",
      inspector: "CAM-1",
      fsmState: "Perception",
      dwellSec: 1.4,
      segments: [],
    },
    {
      idx: 1,
      key: "b1_slag",
      phase: "① 표면처리",
      node: "B1",
      shortLabel: "B1·슬래그",
      label: "B1 슬래그 치핑·박리 · T1 니들 스케일러",
      toolId: "01_needle_scaler",
      motionLabel: "면형 반복",
      criteria: "재인식 시 미검출",
      inspector: "CAM-1, CAM-2",
      fsmState: "Execution",
      segments: b1Segs,
    },
    {
      idx: 2,
      key: "b2_spatter",
      phase: "① 표면처리",
      node: "B2",
      shortLabel: "B2·스패터",
      label: "B2 스패터 긁기·국소 연삭 · T2 그라인더",
      toolId: "02_disc_grinder",
      motionLabel: "점형 국소",
      criteria: "재인식 시 미검출",
      inspector: "CAM-2",
      fsmState: "Execution",
      segments: b2Segs,
    },
    {
      idx: 3,
      key: "b3_bead",
      phase: "① 표면처리",
      node: "B3",
      shortLabel: "B3·비드",
      label: "B3 비드 덧살 연삭 · T2 그라인더",
      toolId: "02_disc_grinder",
      motionLabel: "선형 추종",
      criteria: "재인식 시 미검출, 덧살 높이",
      inspector: "CAM-2, CAM-3",
      fsmState: "Execution",
      segments: b3Segs,
    },
    {
      idx: 4,
      key: "b4_edge",
      phase: "① 표면처리",
      node: "B4",
      shortLabel: "B4·모서리",
      label: "B4 모서리 라운딩 · T2 그라인더 (3회 연삭)",
      toolId: "02_disc_grinder",
      motionLabel: "선형 추종 (3회)",
      criteria: "R ≥ 2 mm 또는 3회 연삭",
      inspector: "CAM-3, 패스 로그",
      fsmState: "Execution",
      segments: b4Segs,
    },
    {
      idx: 5,
      key: "b5_rust",
      phase: "① 표면처리",
      node: "B5",
      shortLabel: "B5·녹전처리",
      label: "B5 프라이머 손상·녹 국부 전처리 · T3 파워 브러시",
      toolId: "03_power_wire_brush",
      motionLabel: "선형 / 면형",
      criteria: "재인식 시 미검출",
      inspector: "CAM-2",
      fsmState: "Execution",
      segments: b5Segs,
    },
    {
      idx: 6,
      key: "be_env",
      phase: "① 표면처리",
      node: "BE",
      shortLabel: "BE·환경확인",
      label: "BE 블라스팅 환경 확인 · INS-1 · CAM-4",
      toolId: "04_blasting_nozzle",
      motionLabel: "환경 게이트",
      criteria: "RH ≤ 85 %, 강판 ≥ 이슬점 + 3 ℃",
      inspector: "INS-1, CAM-4",
      fsmState: "Inspection",
      dwellSec: 0.65,
      segments: [],
    },
    {
      idx: 7,
      key: "b6_q1_blast",
      phase: "① 표면처리",
      node: "B6·Q1",
      shortLabel: "B6·블라스트",
      label: "B6·Q1 블라스팅(회색영역) → 청정도·조도 검사",
      toolId: "04_blasting_nozzle",
      motionLabel: "면형 래스터 (회색영역)",
      criteria: "Sa 2.5, 조도 30–75 μm",
      inspector: "CAM-2(표준 조명), INS-2",
      fsmState: "Execution",
      clipRects: P_C25_R03_Q3_ZONE.blastClipRects,
      segments: b6Segs,
    },
    {
      idx: 8,
      key: "c1_vacuum",
      phase: "② 청소",
      node: "C1",
      shortLabel: "C1·분진청소",
      label: "C1 연마재·분진 제거 · T5 진공·에어 노즐",
      toolId: "05_vacuum_air_nozzle",
      motionLabel: "상부→하부 면형",
      criteria: "분진량 등급 ≤ 1",
      inspector: "INS-3",
      fsmState: "Execution",
      clipRects: P_C25_R03_Q3_ZONE.blastClipRects,
      segments: c1Segs,
    },
    {
      idx: 9,
      key: "c2_oil_salt",
      phase: "② 청소",
      node: "C2",
      shortLabel: "C2·유분염분",
      label: "C2 유분·염분 제거 · 오염 영역 국소 세정",
      toolId: "05_vacuum_air_nozzle",
      motionLabel: "오염 영역 국소",
      criteria: "NaCl ≤ 50 mg/m², 유분 없음",
      inspector: "CAM-2(UV), INS-4",
      fsmState: "Execution",
      dwellSec: 0.75,
      segments: [],
    },
    {
      idx: 10,
      key: "d0_env",
      phase: "③ 도장",
      node: "D0",
      shortLabel: "D0·도장환경",
      label: "D0 도장 환경 확인 · INS-1 · CAM-4",
      toolId: "06_pressure_fed_stripe_brush",
      motionLabel: "환경 게이트",
      criteria: "RH ≤ 85 %, 강판 ≥ 이슬점 + 3 ℃",
      inspector: "INS-1, CAM-4",
      fsmState: "Inspection",
      dwellSec: 0.65,
      segments: [],
    },
    {
      idx: 11,
      key: "d1_stripe",
      phase: "③ 도장",
      node: "D1",
      shortLabel: "D1·스트라이프",
      label: "D1 층별 도장(1/2) · T6 T자 용접선 스트라이프 (2회)",
      toolId: "06_pressure_fed_stripe_brush",
      motionLabel: "선형 2회 (T용접선)",
      criteria: "스트라이프·스프레이 각 2회 이상",
      inspector: "층수 로그, CAM-2(누락)",
      fsmState: "Execution",
      clipRects: P_C25_R03_Q3_ZONE.primerClipRects,
      segments: d1StripeSegs,
    },
    {
      idx: 12,
      key: "d1_spray",
      phase: "③ 도장",
      node: "D1",
      shortLabel: "D1·스프레이",
      label: "D1 층별 도장(2/2) · T7 회색 프라이머 스프레이 (2회)",
      toolId: "07_airless_spray_gun",
      motionLabel: "면형 래스터 2회",
      criteria: "스트라이프·스프레이 각 2회 이상",
      inspector: "층수 로그, CAM-2(누락)",
      fsmState: "Execution",
      clipRects: P_C25_R03_Q3_ZONE.primerClipRects,
      segments: d1SpraySegs,
    },
    {
      idx: 13,
      key: "e1_surface",
      phase: "④ 검사·후속",
      node: "E1",
      shortLabel: "E1·표면확인",
      label: "E1 표면 상태 확인 · CAM-2 면형 스캔",
      toolId: "08_multi_inspector",
      motionLabel: "면형 스캔",
      criteria: "미도장부·오염 없음",
      inspector: "CAM-2",
      fsmState: "Inspection",
      dwellSec: 0.65,
      segments: [],
    },
    {
      idx: 14,
      key: "e2_dft",
      phase: "④ 검사·후속",
      node: "E2",
      shortLabel: "E2·도막두께",
      label: "E2 도막 두께 측정 · T8 만능 검사기 (INS-5)",
      toolId: "08_multi_inspector",
      motionLabel: "측정점 격자",
      criteria: "90/10 규칙, NDFT 320 μm",
      inspector: "INS-5",
      fsmState: "Inspection",
      segments: e2DftSegs,
    },
    {
      idx: 15,
      key: "e3_defect",
      phase: "④ 검사·후속",
      node: "E3",
      shortLabel: "E3·결함판별",
      label: "E3 도장 결함 판별 · 비스듬 조명 스캔",
      toolId: "08_multi_inspector",
      motionLabel: "면형 스캔",
      criteria: "핀홀·흘러내림·들뜸·과도막 없음",
      inspector: "CAM-2(비스듬 조명), INS-5",
      fsmState: "Inspection",
      dwellSec: 0.65,
      segments: [],
    },
    {
      idx: 16,
      key: "e4_e5_qa",
      phase: "④ 검사·후속",
      node: "E4·E5",
      shortLabel: "E4·품질판정",
      label: "E4·E5 최종 품질 판정 PASS (재검사 합격)",
      toolId: "08_multi_inspector",
      motionLabel: "재검사 합격",
      criteria: "재검사 합격",
      inspector: "CAM-1~4, INS-1~5",
      fsmState: "Completed",
      dwellSec: 0.9,
      segments: [],
    },
  ];
}

function spatterClusterCenters(
  spatters: ActiveDefect[],
  radiusMm = 11.5
): Array<[number, number]> {
  const pts: Array<[number, number]> = spatters.map((s) => [
    (s.boxMm[0] + s.boxMm[2]) * 0.5,
    (s.boxMm[1] + s.boxMm[3]) * 0.5,
  ]);
  return clusterPoints(pts, radiusMm);
}
