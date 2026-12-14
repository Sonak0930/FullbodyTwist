import type { WorkQuadrant } from "../../../shared/domain/workCell";
import { lowerDefect, defectRemainingRatio, type DefectLayers } from "../domain/DefectLayer";
import { WIPER_TOOL_ID, consumeWipe, wipeEfficacy } from "../../tooling/domain/wiperState";
import type { BareGrid, BaseSurfaceData, BeadLine } from "../infrastructure/SurfaceWorkRenderer";
import { detectJointLayout, insetRect, rectRaster, rimLines, type JointLayout } from "../domain/JointBands";
import { TOOL_CONTACT_R_PLATE_MM } from "../../tooling/domain/toolCatalog";
import {
  CONTAM_TYPES,
  LOOSE_REMOVAL,
  LOOSE_TOOL_R_MM,
  isContamSurface,
  type ContamSurface,
  type ContamType,
} from "../domain/Contamination";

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
 * - 기름: 용제 탈지 (T1 롤식 용제 와이퍼로 국부 처리)
 */
export const TOOLS_FOR_DEFECT: Record<string, string[]> = {
  spatter: ["01_needle_scaler", "02_disc_grinder"],
  slag: ["01_needle_scaler", "02_disc_grinder"],
  excess_weld: ["02_disc_grinder"],
  lug_mark: ["02_disc_grinder"],
  marking: ["02_disc_grinder", "04_blasting_nozzle"],
  white_rust: ["03_power_wire_brush", "04_blasting_nozzle"],
  oil: ["09_solvent_wiper"],
  no_work: [],
};

/**
 * 위 TOOLS_FOR_DEFECT는 '공정에서 이 결함을 어느 공구에 맡기나'(계획용)이고,
 * 이 표는 '공구가 닿으면 실제로 떨어지나'(물리용)이다. 공구는 닿은 곳을 이 표대로 깎기만 하고,
 * 어디를 어떤 공구로 갈지는 공정 계획이 정한다. 잘못 고른 공구도 실제와 같은 결과가 나온다.
 *   1    닿으면 제거
 *   0.35 일부만 (여러 번 지나가야 제거)
 *   0    안 떨어짐 → 보호 영역
 * 표에 없는 공구(진공·롤러·스프레이·검사기)는 결함을 떼지 않는다.
 */
export const PHYSICAL_REMOVAL: Record<string, Record<string, number>> = {
  //               니들 스케일러          그라인더             와이어 브러시             블라스트
  slag:        { "01_needle_scaler": 1,    "02_disc_grinder": 1, "03_power_wire_brush": 0.35, "04_blasting_nozzle": 0.35 },
  spatter:     { "01_needle_scaler": 0,    "02_disc_grinder": 1, "03_power_wire_brush": 0,    "04_blasting_nozzle": 0 },    // 융착
  excess_weld: { "01_needle_scaler": 0,    "02_disc_grinder": 1, "03_power_wire_brush": 0,    "04_blasting_nozzle": 0 },
  lug_mark:    { "01_needle_scaler": 0,    "02_disc_grinder": 1, "03_power_wire_brush": 0,    "04_blasting_nozzle": 0 },
  marking:     { "01_needle_scaler": 0,    "02_disc_grinder": 1, "03_power_wire_brush": 0.35, "04_blasting_nozzle": 1 },
  white_rust:  { "01_needle_scaler": 0,    "02_disc_grinder": 1, "03_power_wire_brush": 1,    "04_blasting_nozzle": 1 },
  oil:         { "01_needle_scaler": 0,    "02_disc_grinder": 0, "03_power_wire_brush": 0,    "04_blasting_nozzle": 0, "09_solvent_wiper": 1 }, // 용제 탈지만 (와이퍼는 새 천 비율만큼)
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
  slag: { "01_needle_scaler": TOOL_CONTACT_R_PLATE_MM["01_needle_scaler"] },
};

/**
 * 결함 레이어가 있을 때: 모든 공구가 '지나간 띠' 안의 결함 픽셀만 떼어 낸다 (상자째 사라지는 네모 모양이 생기지 않게).
 * 값 = 띠 반지름(mm, 판 기준). 한 번 지나갈 때 띠 안 픽셀 알파는 (1 − 제거 배율)만큼 남는다.
 */
export const TOOL_BAND_R_MM: Record<string, number> = {
  // 실제 공구 크기 기준 (toolCatalog TOOL_CONTACT_R_PLATE_MM, 판 1 mm = 실제 9.9 mm)
  "01_needle_scaler": TOOL_CONTACT_R_PLATE_MM["01_needle_scaler"], // 바늘 다발 지름 ≈ 40 mm
  "02_disc_grinder": 6, // 기운 원판이 닿는 잘린 호
  "03_power_wire_brush": TOOL_CONTACT_R_PLATE_MM["03_power_wire_brush"], // 컵 브러시 지름 ≈ 90 mm
  "04_blasting_nozzle": TOOL_CONTACT_R_PLATE_MM["04_blasting_nozzle"], // 분사 자국 지름 ≈ 120 mm
  "09_solvent_wiper": 9, // 펠트 리본 폭 18 mm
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
  // 와이퍼: 새 천·용제 상태만큼만 닦인다 (천이 떨어지면 0)
  if (toolId === WIPER_TOOL_ID) return (row[toolId] ?? 0) * wipeEfficacy();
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
      return "09_solvent_wiper";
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
    case "09_solvent_wiper":
      return 9;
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
  layers?: DefectLayers | ContamSurface | null
): number {
  // B안 오염 저장소: 종류별 양을 한 번에 줄이고(분진·염분 포함), 판정은 마지막 표본 값으로
  if (isContamSurface(layers)) return eraseContamAlongStroke(layers, defects, toolId, px0, py0, px1, py1);
  if (!defects.length) return 0;
  if (
    toolId !== "01_needle_scaler" &&
    toolId !== "02_disc_grinder" &&
    toolId !== "03_power_wire_brush" &&
    toolId !== "04_blasting_nozzle" &&
    toolId !== WIPER_TOOL_ID
  ) {
    return 0;
  }
  // 와이퍼: 닦은 거리만큼 천이 풀리고 용제가 준다 (기름이 없는 곳을 닦아도 쓴다)
  if (toolId === WIPER_TOOL_ID) consumeWipe(Math.hypot(px1 - px0, py1 - py0));

  const reach = toolReachMm(toolId);
  let touched = 0;

  for (const d of defects) {
    if (!d.inScope || d.removed || d.requiredTool === "mask") continue;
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

/**
 * B안(ContamField) 경로. 공구 한 조각마다 GPU 띠 지우기 한 번 + 결함별 맞음 알림.
 * 결함 progress는 저장소의 마지막 표본(sample) 값이다: 표본은 공정 단계마다·작업 중 띄엄띄엄 뜬다.
 */
function eraseContamAlongStroke(
  field: ContamSurface,
  defects: ActiveDefect[],
  toolId: string,
  px0: number,
  py0: number,
  px1: number,
  py1: number
): number {
  if (toolId === WIPER_TOOL_ID) consumeWipe(Math.hypot(px1 - px0, py1 - py0));
  const bandR = TOOL_BAND_R_MM[toolId] ?? LOOSE_TOOL_R_MM[toolId] ?? 0;
  const segLen = Math.hypot(px1 - px0, py1 - py0);
  // 한 점 위를 한 번 지나가는 동안(띠 지름만큼 이동) 합쳐서 (1 − 제거 배율)만큼 남도록 이동 거리에 비례해 뗀다
  const perSeg = (f: number) => (f >= 1 ? 1 : f <= 0 ? 0 : 1 - Math.pow(1 - f, Math.min(1, segLen / (2 * Math.max(0.5, bandR)))));
  const rates: Partial<Record<ContamType, number>> = {};
  for (const t of CONTAM_TYPES) {
    const f = t === "dust" || t === "salt" ? LOOSE_REMOVAL[toolId]?.[t] ?? 0 : removalFactor(t, toolId);
    if (f > 0) rates[t] = perSeg(f);
  }
  field.stroke(toolId, { x0: px0, y0: py0, x1: px1, y1: py1 }, rates, bandR);

  let touched = 0;
  if (!bandR) return 0;
  for (const d of defects) {
    if (!d.inScope || d.removed || d.requiredTool === "mask" || !field.hasDefect(d.id)) continue;
    const factor = removalFactor(d.cls, toolId);
    if (factor <= 0) continue;
    const dd = d as ActiveDefect & { removedBy?: string; hitBy?: string; partial?: boolean };
    if (pointToBoxDistSq(px0, py0, px1, py1, d.boxMm) > bandR * bandR) {
      if (dd.hitBy === toolId) dd.hitBy = undefined;
      continue;
    }
    const newPass = dd.hitBy !== toolId;
    dd.hitBy = toolId;
    dd.partial = true;
    const rem = field.remainingOf(d.id);
    if (rem !== undefined) d.progress = Math.max(d.progress, 1 - rem);
    if (d.progress >= PARTIAL_DONE_RATIO) {
      d.removed = true;
      dd.removedBy = toolId;
      field.clearDefects([d.id]);
    }
    const [bx0, by0, bx1, by1] = d.boxMm;
    // 떨어진 픽셀 수 추정 (조각 모션 양): 띠가 덮은 상자 넓이 × 4 px/mm² × 제거 배율 × 남은 비율
    const ox = Math.max(0, Math.min(bx1, Math.max(px0, px1) + bandR) - Math.max(bx0, Math.min(px0, px1) - bandR));
    const oy = Math.max(0, Math.min(by1, Math.max(py0, py1) + bandR) - Math.max(by0, Math.min(py0, py1) - bandR));
    const knockedPx = Math.round(ox * oy * 16 * 0.25 * perSeg(factor) * (1 - d.progress));
    if (defectHitListener) {
      defectHitListener({
        cls: d.cls, toolId,
        xMm: Math.max(bx0, Math.min(bx1, px1)), yMm: Math.max(by0, Math.min(by1, py1)),
        sizeMm: Math.max(bx1 - bx0, by1 - by0),
        removed: d.removed, newPass, boxMm: d.boxMm, cleanColor: d.cleanColor,
        seg: { x0: px0, y0: py0, x1: px1, y1: py1, r: bandR }, knockedPx,
      });
    }
    touched++;
  }
  return touched;
}

/** B안 표본 뒤: 저장소 값으로 결함 progress·removed를 맞춘다 (다 떨어진 결함은 화면에서도 걷어 냄) */
export function applyContamSample(field: ContamSurface, defects: ActiveDefect[]): number {
  let newly = 0;
  const done: number[] = [];
  for (const d of defects) {
    if (!field.hasDefect(d.id) || d.requiredTool === "mask") continue;
    const rem = field.remainingOf(d.id);
    if (rem === undefined) continue;
    d.progress = 1 - rem;
    if (!d.removed && d.progress >= PARTIAL_DONE_RATIO) {
      d.removed = true;
      newly++;
      done.push(d.id);
    }
  }
  if (done.length) field.clearDefects(done);
  return newly;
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

/** 맨 강판 지도의 칸이 구역 안인지. grow < 0: 둘레 |grow|칸이 전부 맨 강판이어야 함, grow > 0: 둘레 grow칸 안에 맨 강판이 있으면 됨 */
function zoneCell(grid: BareGrid, gx: number, gy: number, grow: number): boolean {
  const { cols, rows, bare } = grid;
  const n = Math.abs(grow);
  for (let dy = -n; dy <= n; dy++) {
    for (let dx = -n; dx <= n; dx++) {
      const x = gx + dx, y = gy + dy;
      const out = x < 0 || y < 0 || x >= cols || y >= rows;
      // 판 밖: 줄일 때는 맨 강판으로 쳐서 가장자리가 깎이지 않게, 넓힐 때는 없는 것으로 친다
      const v = out ? grow < 0 : bare[y * cols + x] === 1;
      if (grow <= 0 && !v) return false;
      if (grow > 0 && v) return true;
    }
  }
  return grow <= 0;
}

/**
 * 도장 범위 상자들 (판 mm): 맨 강판 구역 + 기존 도막과 겹치는 폭(grow칸).
 * 스트라이프·스프레이가 이 밖(멀쩡한 기존 도막)에는 칠해지지 않게 막는 데 쓴다.
 */
function buildCoatZoneRects(grid: BareGrid, grow: number): RectMm[] {
  const { cellMm, cols, rows } = grid;
  const open = new Map<string, RectMm>();
  const out: RectMm[] = [];
  for (let gy = 0; gy <= rows; gy++) {
    const seen = new Set<string>();
    let start = -1;
    for (let gx = 0; gx <= cols; gx++) {
      const on = gy < rows && gx < cols && zoneCell(grid, gx, gy, grow);
      if (on && start < 0) start = gx;
      if (!on && start >= 0) {
        const key = `${start}:${gx}`;
        seen.add(key);
        const r = open.get(key);
        // 판 끝 칸은 판 가장자리까지 늘린다 (칸 나눗셈에서 남는 자투리)
        const x1 = gx >= cols ? 300 : gx * cellMm;
        const y1 = gy + 1 >= rows ? 200 : (gy + 1) * cellMm;
        if (r) r[3] = y1;
        else open.set(key, [start * cellMm, gy * cellMm, x1, y1]);
        start = -1;
      }
    }
    for (const [key, r] of open) {
      if (!seen.has(key)) {
        out.push(r);
        open.delete(key);
      }
    }
  }
  return out;
}

/**
 * 맨 강판 구역만 훑는 경로 (블라스팅·분진 제거용).
 * 탑재 이음부 2차 표면처리는 도막이 없는 이음부·손상부에만 하고, 멀쩡한 도막은 벗기지 않는다.
 * 줄 중심은 맨 강판 가장자리에서 한 칸(3 mm) 안쪽까지만 가므로, 노즐 자국이 도막 쪽으로 넘어가는 폭이
 * 경계 겹침(페더링)이 된다.
 */
function buildBareAreaSegments(
  grid: BareGrid,
  pitchMm: number,
  masks: ActiveDefect[],
  opt: { grow?: number; yStart?: number; minLenMm?: number } = {}
): MotionSegment[] {
  const { cellMm, cols, rows } = grid;
  const grow = opt.grow ?? -1; // 음수: 맨 강판 안쪽으로 줄임, 양수: 도막 쪽으로 넓힘 (칸 수)
  const minLen = opt.minLenMm ?? 0;
  const core = (gx: number, gy: number) => zoneCell(grid, gx, gy, grow);
  // 판 끝 칸까지 공구 중심이 간다 (예전 4 mm 여백 때문에 판 가장자리가 작업되지 않았다)
  const cx = (v: number) => Math.max(0, Math.min(300, v));
  const segs: MotionSegment[] = [];
  let flip = false;
  const ys: number[] = [];
  for (let y = opt.yStart ?? 0; y < 200 + pitchMm / 2; y += pitchMm) ys.push(Math.min(200, y));
  for (const y of ys) {
    const gy = Math.min(rows - 1, Math.floor(y / cellMm));
    // 이 줄에서 맨 강판이 이어지는 구간들 (9 mm 이하로 끊긴 곳은 잇는다)
    const runs: Array<[number, number]> = [];
    let start = -1;
    for (let gx = 0; gx <= cols; gx++) {
      const on = gx < cols && core(gx, gy);
      if (on && start < 0) start = gx;
      if (!on && start >= 0) {
        const a = start * cellMm, b = gx * cellMm;
        const last = runs[runs.length - 1];
        if (last && a - last[1] <= 9) last[1] = b;
        else runs.push([a, b]);
        start = -1;
      }
    }
    const rowSegs: MotionSegment[] = [];
    for (const run of runs) {
      let [a, b] = run;
      if (b - a < minLen) {
        // 너무 짧은 구간은 최소 길이까지 늘린다 (스프레이는 움직여야 뿌려진다)
        const mid = Math.max(minLen / 2, Math.min(300 - minLen / 2, (a + b) / 2));
        a = mid - minLen / 2;
        b = mid + minLen / 2;
      }
      if (masks.length && insideAnyMask((a + b) * 0.5, y, masks)) continue;
      rowSegs.push(
        b - a < 6
          ? { kind: "point", points: [[cx((a + b) * 0.5), y]], contact: true }
          : { kind: "line", points: flip ? [[cx(b), y], [cx(a), y]] : [[cx(a), y], [cx(b), y]], contact: true }
      );
    }
    if (!rowSegs.length) continue;
    if (flip) rowSegs.reverse();
    segs.push(...rowSegs);
    flip = !flip;
  }
  return segs;
}

/**
 * 와이어브러시(흰 녹) 경로.
 * 녹 라벨 상자들은 이음부 띠를 따라 서로 크게 겹쳐 있어서, 상자마다 따로 훑으면 같은 곳을 여러 번 문지르고
 * 라벨 순서대로 판 끝과 끝을 오간다. 그래서
 *  1) 녹 상자들(+2 mm)을 3 mm 칸 지도 하나로 합치고, 맨 강판 구역(+1칸 겹침) 밖은 지운다 (멀쩡한 도막은 안 건드림)
 *  2) 서로 붙은 칸끼리 덩어리로 묶어 (6 mm 이하 틈은 이음)
 *  3) 덩어리마다 브러시 지름(판 9 mm)의 2/3 간격으로 한 번씩 지그재그로 훑고
 *  4) 앞 덩어리가 끝난 곳에서 가장 가까운 덩어리로 옮겨 간다.
 */
function buildRustBrushSegments(
  rusts: ActiveDefect[],
  bareGrid: BareGrid | undefined,
  masks: ActiveDefect[],
  pitchMm = 6 // 컵 브러시 반지름 4.5 mm(판)로 줄 사이가 빠지지 않게
): MotionSegment[] {
  const cellMm = bareGrid?.cellMm ?? 3;
  const cols = bareGrid?.cols ?? Math.ceil(300 / cellMm);
  const rows = bareGrid?.rows ?? Math.ceil(200 / cellMm);
  const on = new Uint8Array(cols * rows);
  const pad = 2;
  for (const r of rusts) {
    const [x0, y0, x1, y1] = r.boxMm;
    const gx0 = Math.max(0, Math.floor((x0 - pad) / cellMm)), gx1 = Math.min(cols - 1, Math.floor((x1 + pad) / cellMm));
    const gy0 = Math.max(0, Math.floor((y0 - pad) / cellMm)), gy1 = Math.min(rows - 1, Math.floor((y1 + pad) / cellMm));
    for (let gy = gy0; gy <= gy1; gy++) {
      for (let gx = gx0; gx <= gx1; gx++) {
        if (bareGrid && !zoneCell(bareGrid, gx, gy, 1)) continue;
        on[gy * cols + gx] = 1;
      }
    }
  }
  // 덩어리 묶기 (2칸 = 6 mm 이하 틈은 같은 덩어리)
  const label = new Int32Array(cols * rows).fill(-1);
  const clusters: { cells: number[]; x0: number; y0: number; x1: number; y1: number }[] = [];
  const bridge = 2;
  for (let i = 0; i < on.length; i++) {
    if (!on[i] || label[i] >= 0) continue;
    const id = clusters.length;
    const c = { cells: [] as number[], x0: 1e9, y0: 1e9, x1: -1, y1: -1 };
    const stack = [i];
    label[i] = id;
    while (stack.length) {
      const k = stack.pop()!;
      c.cells.push(k);
      const kx = k % cols, ky = Math.floor(k / cols);
      c.x0 = Math.min(c.x0, kx); c.x1 = Math.max(c.x1, kx);
      c.y0 = Math.min(c.y0, ky); c.y1 = Math.max(c.y1, ky);
      for (let dy = -bridge; dy <= bridge; dy++) {
        for (let dx = -bridge; dx <= bridge; dx++) {
          const nx = kx + dx, ny = ky + dy;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const n = ny * cols + nx;
          if (on[n] && label[n] < 0) {
            label[n] = id;
            stack.push(n);
          }
        }
      }
    }
    clusters.push(c);
  }
  // 덩어리별 지그재그
  const perCluster = clusters.map((c) => {
    const bare = new Uint8Array(cols * rows);
    for (const k of c.cells) bare[k] = 1;
    const sub: BareGrid = { cellMm, cols, rows, bare };
    const top = c.y0 * cellMm, h = (c.y1 + 1 - c.y0) * cellMm;
    return buildBareAreaSegments(sub, pitchMm, masks, { grow: 0, yStart: top + Math.min(pitchMm / 2, h / 2) });
  }).filter((sg) => sg.length > 0);
  // 가까운 덩어리 순서로 잇기 (판 왼쪽 위에서 출발)
  const ends = (sg: MotionSegment[]) => {
    const a = sg[0].points[0];
    const lastSeg = sg[sg.length - 1];
    const b = lastSeg.points[lastSeg.points.length - 1];
    return [a, b] as const;
  };
  const out: MotionSegment[] = [];
  let at: [number, number] = [0, 0];
  const left = perCluster.slice();
  while (left.length) {
    let best = 0, bestD = Infinity;
    left.forEach((sg, i) => {
      const [a] = ends(sg);
      const d = Math.hypot(a[0] - at[0], a[1] - at[1]);
      if (d < bestD) { bestD = d; best = i; }
    });
    const sg = left.splice(best, 1)[0];
    out.push(...sg);
    at = ends(sg)[1] as [number, number];
  }
  return out;
}

/**
 * 결함 상자를 반지름 r 공구로 빠짐없이 덮는 경로: 상자가 공구 안에 들어가면 한 점,
 * 아니면 긴 쪽 방향 줄을 1.5r 간격으로 그어 짧은 쪽 폭을 다 덮는다 (줄 끝은 상자 끝에서 r/2 안쪽).
 */
function boxCoverSegments(d: ActiveDefect, r: number): MotionSegment[] {
  const [x0, y0, x1, y1] = d.boxMm;
  const w = Math.max(0.5, x1 - x0), h = Math.max(0.5, y1 - y0);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  if (Math.hypot(w, h) <= 2 * r) return [{ kind: "point", points: [[cx, cy]], contact: true }];
  const horiz = w >= h;
  const across = horiz ? h : w;
  const n = Math.max(1, Math.ceil((across - r) / (1.5 * r)) + 1);
  const step = n > 1 ? (across - r) / (n - 1) : 0;
  const a0 = (horiz ? y0 : x0) + (n > 1 ? r / 2 : across / 2);
  const s0 = (horiz ? x0 : y0) + Math.min(r / 2, (horiz ? w : h) / 2);
  const s1 = (horiz ? x1 : y1) - Math.min(r / 2, (horiz ? w : h) / 2);
  const out: MotionSegment[] = [];
  for (let i = 0; i < n; i++) {
    const a = a0 + i * step;
    const [p, q] = i % 2 === 0 ? [s0, s1] : [s1, s0];
    out.push({
      kind: "line",
      points: horiz ? [[p, a], [q, a]] : [[a, p], [a, q]],
      contact: true,
    });
  }
  return out;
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

/**
 * 용접선 경로. 사진에서 찾은 용접 비드(beadLines)가 있으면 그것을 그대로 따라간다:
 * 실제로 비드가 보이는 자리·구간만 간다. 판 이미지를 못 받았을 때만 결함 위치로 추정한다.
 */
function detectWeldSeamLines(defects: ActiveDefect[], beadLines?: BeadLine[]): MotionSegment[] {
  if (beadLines) {
    const cx = (v: number) => Math.max(0, Math.min(300, v));
    const cy = (v: number) => Math.max(0, Math.min(200, v));
    // 이음은 옆 칸으로 이어진다: 판 끝 가까이(20 mm)까지 온 용접선은 판 끝까지 따라간다 (가장자리 여백 없이)
    const reachEdge = (l: BeadLine): BeadLine => {
      const max = l.dir === "h" ? 300 : 200;
      return { ...l, fromMm: l.fromMm <= 20 ? 0 : l.fromMm, toMm: l.toMm >= max - 20 ? max : l.toMm };
    };
    return beadLines
      .filter((l) => l.toMm - l.fromMm >= 30) // 짧은 조각은 용접선으로 보지 않는다
      .map(reachEdge)
      .map((l) => ({
        kind: "line" as const,
        points:
          l.dir === "h"
            ? ([[cx(l.fromMm), cy(l.posMm)], [cx(l.toMm), cy(l.posMm)]] as [number, number][])
            : ([[cx(l.posMm), cy(l.fromMm)], [cx(l.posMm), cy(l.toMm)]] as [number, number][]),
        contact: true,
      }));
  }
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

  // 용접선이라면 그 선을 따라 결함이 길게 늘어서 있어야 한다. 가로 용접선에 붙은 결함 몇 개가
  // 우연히 같은 x 칸에 모였다고 세로 용접선으로 보면, 용접선이 없는 도장면을 위에서 아래까지 갈아 버린다.
  const spanAlong = (axis: 0 | 1, bin: number): number => {
    let lo = Infinity, hi = -Infinity;
    for (const d of weldBoxes) {
      const c = axis === 0 ? (d.boxMm[0] + d.boxMm[2]) * 0.5 : (d.boxMm[1] + d.boxMm[3]) * 0.5;
      if (Math.round(c / 18) * 18 !== bin) continue;
      // 선 방향(다른 축)으로 결함이 퍼진 범위
      lo = Math.min(lo, axis === 0 ? d.boxMm[1] : d.boxMm[0]);
      hi = Math.max(hi, axis === 0 ? d.boxMm[3] : d.boxMm[2]);
    }
    return hi - lo;
  };
  if (bestXCnt >= 2 && spanAlong(0, bestX) >= 90) {
    segs.push({ kind: "line", points: [[bestX, 18], [bestX, 184]], contact: true });
  }
  if (bestYCnt >= 2 && spanAlong(1, bestY) >= 120) {
    segs.push({ kind: "line", points: [[18, bestY], [282, bestY]], contact: true });
  }
  // 용접선을 못 찾으면 지어내지 않는다 (예전에는 판 가운데 십자를 기본값으로 갈았다)
  return segs;
}

function buildEdgeRoundingSegments(weldSegs: MotionSegment[], passes = 3): MotionSegment[] {
  const baseSegs = weldSegs; // 용접선이 없으면 다듬을 모서리도 없다 (지어낸 선을 갈지 않는다)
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

/**
 * B0 사전 탈지: 기름 자국마다 그 자리만 한 방향으로 밀어 닦는다 (돌아올 때는 띄워서 온다).
 * 줄 간격 12 mm (리본 폭 18 mm가 겹치게), 자국 양끝 밖 8 mm까지.
 */
export function buildDegreaseSegments(oils: ActiveDefect[]): MotionSegment[] {
  const segs: MotionSegment[] = [];
  const cl = (v: number, hi: number) => Math.max(2, Math.min(hi - 2, v));
  for (const d of oils) {
    const [x0, y0, x1, y1] = d.boxMm;
    const w = x1 - x0, h = y1 - y0;
    if (w >= h) {
      const rows = Math.max(1, Math.ceil(h / 12));
      for (let r = 0; r < rows; r++) {
        const y = cl(y0 + ((r + 0.5) * h) / rows, 200);
        segs.push({ kind: "line", points: [[cl(x0 - 8, 300), y], [cl(x1 + 8, 300), y]], contact: true });
      }
    } else {
      const cols = Math.max(1, Math.ceil(w / 12));
      for (let c = 0; c < cols; c++) {
        const x = cl(x0 + ((c + 0.5) * w) / cols, 300);
        segs.push({ kind: "line", points: [[x, cl(y0 - 8, 200)], [x, cl(y1 + 8, 200)]], contact: true });
      }
    }
  }
  return segs;
}

/** 표면처리 맨 앞에 B0 사전 탈지 단계를 끼우고 단계 번호를 다시 매긴다 (기름 자국이 없으면 넣지 않는다) */
function withDegreaseStage(stages: PipelineStage[], defects: ActiveDefect[]): PipelineStage[] {
  const oils = defects.filter((d) => d.inScope && d.cls === "oil" && !d.removed);
  const out = stages.slice();
  if (oils.length) {
    const at = Math.max(0, out.findIndex((st) => st.key !== "yolo_detect"));
    out.splice(at, 0, {
      idx: 0,
      key: "b0_degrease",
      phase: "① 표면처리",
      node: "B0",
      shortLabel: "B0·탈지",
      label: "B0 사전 탈지 · T1 롤식 용제 와이퍼 (국부)",
      toolId: WIPER_TOOL_ID,
      motionLabel: "한 방향 밀어 닦기",
      criteria: "유분 없음 (남으면 다시 닦기)",
      inspector: "CAM-2(UV)",
      fsmState: "Execution",
      clipRects: out[at]?.clipRects,
      segments: buildDegreaseSegments(oils),
    });
  }
  return out.map((st, i) => ({ ...st, idx: i }));
}

export function buildFullProcessStages(
  defects: ActiveDefect[],
  beadLines?: BeadLine[],
  bareGrid?: BareGrid,
  baseSurface?: BaseSurfaceData | null
): PipelineStage[] {
  const lugs = defects.filter((d) => d.cls === "lug_mark").map((d) => d.boxMm as RectMm);
  const joints = detectJointLayout(baseSurface, lugs);
  return withDegreaseStage(buildFullProcessStagesCore(defects, beadLines, bareGrid, joints), defects);
}

/** 이음부 사각형들을 공구로 판 끝까지 빠짐없이 훑는 경로 (마스킹 구역 줄은 건너뜀) */
function rectsRasterSegments(
  rects: RectMm[],
  pitchMm: number,
  masks: ActiveDefect[],
  opt: { offsetFrac?: number; minLenMm?: number } = {}
): MotionSegment[] {
  const segs: MotionSegment[] = [];
  for (const r of rects) {
    for (const [p, q] of rectRaster(r, pitchMm, opt)) {
      if (masks.length && insideAnyMask((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, masks)) continue;
      segs.push({ kind: "line", points: [p, q], contact: true });
    }
  }
  return segs;
}

export function buildP_c25_r03_Q3YoloStages(
  defects: ActiveDefect[],
  baseSurface?: BaseSurfaceData | null
): PipelineStage[] {
  const stages = buildQ3YoloStagesCore(defects);
  // 판 사진에서 이음부 띠를 찾으면, 손으로 잡아 둔 T자 구역(가장자리 여백이 남던 값) 대신
  // 같은 띠 사각형을 좌하(Q3) 칸으로 잘라 블라스트·진공·롤러·스프레이가 칸 끝까지 빠짐없이 작업하게 한다.
  const lugs = defects.filter((d) => d.cls === "lug_mark").map((d) => d.boxMm as RectMm);
  const joints = detectJointLayout(baseSurface, lugs);
  if (joints && joints.all.length) {
    const Q: RectMm = [0, 100, 150, 200];
    const cut = (r: RectMm): RectMm | null => {
      const o: RectMm = [Math.max(r[0], Q[0]), Math.max(r[1], Q[1]), Math.min(r[2], Q[2]), Math.min(r[3], Q[3])];
      return o[2] - o[0] > 1 && o[3] - o[1] > 1 ? o : null;
    };
    const masks = defects.filter((d) => d.inScope && d.requiredTool === "mask");
    const full = joints.all;
    const rects = full.map(cut).filter((r): r is RectMm => !!r);
    const grey = full.map((r) => cut(insetRect(r, full))).filter((r): r is RectMm => !!r);
    const rims: MotionSegment[] = [];
    for (const r of full) {
      for (const [p, q] of rimLines(r, full)) {
        // 변(가로 또는 세로 선분)을 Q3 칸 안으로 자른다
        const x0 = Math.max(Q[0], Math.min(p[0], q[0])), x1 = Math.min(Q[2], Math.max(p[0], q[0]));
        const y0 = Math.max(Q[1], Math.min(p[1], q[1])), y1 = Math.min(Q[3], Math.max(p[1], q[1]));
        if (x1 < x0 || y1 < y0 || (x1 - x0 < 1 && y1 - y0 < 1)) continue;
        rims.push({ kind: "line", points: [[x0, y0], [x1, y1]], contact: true });
      }
    }
    for (const st of stages) {
      if (st.key === "b6_q1_blast") { st.segments = rectsRasterSegments(rects, 6, masks); st.clipRects = rects; }
      else if (st.key === "c1_vacuum") { st.segments = rectsRasterSegments(rects, 12, masks); st.clipRects = rects; }
      else if (st.key === "d1_stripe") { st.segments = [...st.segments, ...rims]; st.clipRects = [...(st.clipRects ?? []), ...rects]; }
      else if (st.key === "d1_spray") {
        st.segments = [
          ...rectsRasterSegments(grey, 10, masks, { minLenMm: 24 }),
          ...rectsRasterSegments(grey, 10, masks, { minLenMm: 24, offsetFrac: 0.5 }),
        ];
        st.clipRects = grey;
      }
    }
  }
  return withDegreaseStage(stages, defects);
}

function buildFullProcessStagesCore(
  defects: ActiveDefect[],
  beadLines?: BeadLine[],
  bareGrid?: BareGrid,
  joints?: JointLayout | null
): PipelineStage[] {
  // 이음부 띠·땜질 사각형 (판 끝까지 곧게). 못 찾으면 예전 맨 강판 칸 지도 방식으로 돌아간다
  const jointRects = joints && joints.all.length ? joints.all : null;
  const masks = defects.filter((d) => d.requiredTool === "mask");
  const slags = defects.filter((d) => d.requiredTool === "01_needle_scaler");
  const spatters = defects.filter((d) => d.cls === "spatter");
  const linearGrind = defects.filter(
    (d) => d.requiredTool === "02_disc_grinder" && d.cls !== "spatter"
  );
  const rusts = defects.filter((d) => d.requiredTool === "03_power_wire_brush");
  const weldSegs = detectWeldSeamLines(defects, beadLines);

  // B1: Needle scaler (slag area/line repeated passes)
  const b1Segs: MotionSegment[] = slags.flatMap((d) => boxCoverSegments(d, TOOL_CONTACT_R_PLATE_MM["01_needle_scaler"]));

  // B2: Disc grinder (spatter point clusters)
  const spatterPts = spatterClusterCenters(spatters);
  const b2Segs: MotionSegment[] = spatterPts.map(
    (pt): MotionSegment => ({ kind: "point", points: [pt], contact: true })
  );

  // B3: Disc grinder (linear weld bead & lug follow)
  const b3Segs: MotionSegment[] = linearGrind.map(boxToLineOrPoint);

  // B4: Disc grinder (edge rounding — 3 passes or R >= 2 mm)
  const b4Segs = buildEdgeRoundingSegments(weldSegs, 3);

  // B5: Power brush (primer damage / local rust)
  // 녹 상자를 합쳐 덩어리마다 한 번씩 훑는다. 녹이 없으면 이 단계는 건너뛴다 (예전처럼 판 한가운데를 지어내 훑지 않음)
  const b5Segs: MotionSegment[] = buildRustBrushSegments(rusts, bareGrid, masks);
  // 브러시가 맨 강판 구역(+경계 겹침 1칸) 밖의 멀쩡한 도막을 문지르지 않게
  const brushClip = jointRects
    ? [...jointRects, ...(bareGrid ? buildCoatZoneRects(bareGrid, 1) : [])]
    : bareGrid ? buildCoatZoneRects(bareGrid, 1) : undefined;

  // B6·Q1: Blasting raster
  // 이음부 띠 전체를 판 끝까지 (첫 줄·끝 줄이 띠 가장자리에 오도록) 훑는다. 띠를 못 찾으면 맨 강판 칸 지도로.
  const bareBlast = jointRects
    ? rectsRasterSegments(jointRects, 6, masks)
    : bareGrid ? buildBareAreaSegments(bareGrid, 6, masks) : [];
  const b6Segs = bareBlast; // 맨 강판 구역이 없으면 블라스트할 곳도 없다 (판 전체를 훑지 않음)
  const blastClip = jointRects ?? undefined;
  // C1: Top-to-bottom vacuum & air sweep (y increases from top to bottom)
  const bareVac = jointRects
    ? rectsRasterSegments(jointRects, 12, masks)
    : bareGrid ? buildBareAreaSegments(bareGrid, 12, masks) : [];
  const c1Segs = bareVac; // 블라스트한 곳만 진공
  // D1: Multi-layer coating (Stripe x2 -> Spray x2)
  // 스트라이프 코트는 취약부 보강: 용접 비드, 취부 피스(러그) 자국만 롤러로 미리 칠한다. 처리한 면 전체가 아니다.
  const lugMarks = defects.filter((d) => d.cls === "lug_mark");
  const d1StripeSegs: MotionSegment[] = [
    ...weldSegs,
    ...weldSegs.map((s) => ({
      ...s,
      points: s.points.slice().reverse() as [number, number][],
    })),
    ...lugMarks.map(boxToLineOrPoint),
  ];
  // 롤러(커버 폭 35 mm)는 실제 크기인데 판 사진은 약 1/10 축척이라, 롤러 폭대로 칠하면 이음부 전체가 덮인다.
  // 칠이 묻는 범위를 비드(폭 11 mm) 양옆 2.5 mm, 러그 자국 둘레 2 mm로 막는다.
  const STRIPE_HALF_MM = 8;
  const stripeClip: RectMm[] = [
    ...weldSegs.map((s): RectMm => {
      const [[ax, ay], [bx, by]] = s.points as [[number, number], [number, number]];
      return [
        Math.min(ax, bx) - STRIPE_HALF_MM,
        Math.min(ay, by) - STRIPE_HALF_MM,
        Math.max(ax, bx) + STRIPE_HALF_MM,
        Math.max(ay, by) + STRIPE_HALF_MM,
      ];
    }),
    ...lugMarks.map((d): RectMm => [d.boxMm[0] - 2, d.boxMm[1] - 2, d.boxMm[2] + 2, d.boxMm[3] + 2]),
  ];
  // 보수 도장: 처리한 이음부(맨 강판)와 기존 도막에 겹치는 폭(6 mm)까지만 칠한다. 멀쩡한 기존 도막은 덮지 않는다
  const COAT_OVERLAP_CELLS = 2;
  const coatZone = bareGrid ? buildCoatZoneRects(bareGrid, COAT_OVERLAP_CELLS) : [];
  const zoneSpray = bareGrid
    ? [
        ...buildBareAreaSegments(bareGrid, 19.4, masks, { grow: COAT_OVERLAP_CELLS, yStart: 5, minLenMm: 24 }),
        ...buildBareAreaSegments(bareGrid, 19.4, masks, { grow: COAT_OVERLAP_CELLS, yStart: 14.7, minLenMm: 24 }),
      ]
    : [];
  // 보수 도장은 이음부(맨 강판 구역)에만. 구역을 모르면 판 전체를 칠하지 않는다
  let d1SpraySegs: MotionSegment[] = zoneSpray;
  let coatClip = zoneSpray.length && coatZone.length ? coatZone : undefined;
  if (jointRects) {
    // 실제 도크 사진처럼: 이음부 띠는 곧은 회색 띠, 양옆은 밝은 테두리, 판 끝까지 끊김 없이 옆 칸과 이어진다.
    // 롤러가 띠 가장자리를 먼저 밝게 칠하고(테두리), 스프레이 회색은 테두리 폭만큼 안쪽까지만 2층으로 덮는다.
    for (const r of jointRects) {
      for (const [p, q] of rimLines(r, jointRects)) d1StripeSegs.push({ kind: "line", points: [p, q], contact: true });
    }
    stripeClip.push(...jointRects);
    const greyRects = jointRects.map((r) => insetRect(r, jointRects));
    d1SpraySegs = [
      // 실물 사진처럼 바탕이 비치지 않는 고른 회색이 되도록 팬 반폭의 절반(10 mm) 간격으로 2층
      ...rectsRasterSegments(greyRects, 10, masks, { minLenMm: 24 }),
      ...rectsRasterSegments(greyRects, 10, masks, { minLenMm: 24, offsetFrac: 0.5 }),
    ];
    coatClip = greyRects;
  }
  // E2: DFT measurement grid (6 points)
  const e2DftSegs = buildDftGridSegments([28, 28, 272, 172], 3, 2);

  return [
    {
      idx: 0,
      key: "b1_slag",
      phase: "① 표면처리",
      node: "B1",
      shortLabel: "B1·슬래그",
      label: "B1 슬래그 치핑·박리 · T2 니들 스케일러",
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
      label: "B2 스패터 긁기·국소 연삭 · T3 그라인더",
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
      label: "B3 비드 덧살 연삭 · T3 그라인더",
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
      label: "B4 모서리 라운딩 · T3 그라인더 (3회 연삭)",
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
      label: "B5 프라이머 손상·녹 국부 전처리 · T4 파워 브러시",
      toolId: "03_power_wire_brush",
      motionLabel: "선형 / 면형",
      criteria: "재인식 시 미검출",
      inspector: "CAM-2",
      fsmState: "Execution",
      clipRects: brushClip,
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
      label: "B6·Q1 블라스팅 → 청정도·조도 검사 · T5 블라스팅 노즐",
      toolId: "04_blasting_nozzle",
      motionLabel: "면형 래스터",
      criteria: "Sa 2.5, 조도 30–75 μm",
      inspector: "CAM-2(표준 조명), INS-2",
      fsmState: "Execution",
      clipRects: blastClip,
      segments: b6Segs,
    },
    {
      idx: 7,
      key: "c1_vacuum",
      phase: "② 청소",
      node: "C1",
      shortLabel: "C1·분진청소",
      label: "C1 연마재·분진 제거 · T6 진공·에어 노즐",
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
      shortLabel: "C2·염분",
      label: "C2 염분 측정 (유분은 B0에서 제거)",
      toolId: "05_vacuum_air_nozzle",
      motionLabel: "오염 영역 국소",
      criteria: "NaCl ≤ 50 mg/m²",
      inspector: "INS-4",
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
      label: "D1 층별 도장(1/2) · T7 스트라이프 롤러 (2회 이상)",
      toolId: "06_pressure_fed_stripe_brush",
      motionLabel: "선형 2회 (층별)",
      criteria: "스트라이프·스프레이 각 2회 이상",
      inspector: "층수 로그, CAM-2(누락)",
      fsmState: "Execution",
      segments: d1StripeSegs,
      clipRects: stripeClip.length ? stripeClip : coatClip,
    },
    {
      idx: 11,
      key: "d1_spray",
      phase: "③ 도장",
      node: "D1",
      shortLabel: "D1·스프레이",
      label: "D1 층별 도장(2/2) · T8 에어리스 스프레이 (2회 이상)",
      toolId: "07_airless_spray_gun",
      motionLabel: "면형 래스터 2회",
      criteria: "스트라이프·스프레이 각 2회 이상",
      inspector: "층수 로그, CAM-2(누락)",
      fsmState: "Execution",
      segments: d1SpraySegs,
      clipRects: coatClip,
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
      label: "E2 도막 두께 측정 · 만능 검사기 (INS-5)",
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
      label: "E4·E5 최종 품질 판정 PASS (불합격 시 T3→T7/T8 재작업)",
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

function buildQ3YoloStagesCore(defects: ActiveDefect[]): PipelineStage[] {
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
  // 니들 다발(지름 ≈ 40 mm)은 좁아서, 슬래그 상자마다 폭 전체를 몇 줄로 덮는다
  for (const s of slags) {
    for (const sg of boxCoverSegments(s, TOOL_CONTACT_R_PLATE_MM["01_needle_scaler"])) {
      b1Segs.push(clampSegmentToRect(sg, safeRect));
    }
  }

  // B2: Disc grinder — spatter point clusters (7.2 mm radius)
  const spatterPts = spatterClusterCenters(spatters, 7.2).map((p) => clampPtToRect(p, safeRect));
  const b2Segs: MotionSegment[] = spatterPts.map(
    (pt): MotionSegment => ({ kind: "point", points: [pt], contact: true })
  );

  // B3: Disc grinder — excess_weld, lug_mark, marking linear grind
  const b3Segs: MotionSegment[] = linearGrind.map((d) =>
    clampSegmentToRect(boxToLineOrPoint(d), safeRect)
  );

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
    b5Segs.push(...buildRasterSegments(sx0, sy0, sx1, sy1, 6, masks));
  }

  // B6·Q1: Blasting (T5) — strictly T-shaped grey bare-steel weld zone only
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

  // C1: Vacuum + air (T6) — top-to-bottom within T-shaped grey bare-steel weld zone
  const c1Segs: MotionSegment[] = [
    { kind: "area", points: [[9.0, 102], [9.0, 198]], contact: true },
    { kind: "area", points: [[4, 156], [147, 156], [147, 171], [4, 171]], contact: true },
  ];

  // D1 Stripe (T7) — T-weld centerlines x2 (white epoxy)
  const d1StripeSegs: MotionSegment[] = [
    { kind: "line", points: [[3.5, 102], [3.5, 198], [3.5, 102]], contact: true },
    { kind: "line", points: [[3.5, 163.5], [147, 163.5], [3.5, 163.5]], contact: true },
  ];

  // D1 Spray (T8) — T-shaped bare-steel zone x2 (grey primer)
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
      label: "B1 슬래그 치핑·박리 · T2 니들 스케일러",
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
      label: "B2 스패터 긁기·국소 연삭 · T3 그라인더",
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
      label: "B3 비드 덧살 연삭 · T3 그라인더",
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
      label: "B4 모서리 라운딩 · T3 그라인더 (3회 연삭)",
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
      label: "B5 프라이머 손상·녹 국부 전처리 · T4 파워 브러시",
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
      label: "C1 연마재·분진 제거 · T6 진공·에어 노즐",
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
      shortLabel: "C2·염분",
      label: "C2 염분 측정 (유분은 B0에서 제거)",
      toolId: "05_vacuum_air_nozzle",
      motionLabel: "오염 영역 국소",
      criteria: "NaCl ≤ 50 mg/m²",
      inspector: "INS-4",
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
      label: "D1 층별 도장(1/2) · T7 T자 용접선 스트라이프 (2회)",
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
      label: "D1 층별 도장(2/2) · T8 회색 프라이머 스프레이 (2회)",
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
      label: "E2 도막 두께 측정 · 만능 검사기 (INS-5)",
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
