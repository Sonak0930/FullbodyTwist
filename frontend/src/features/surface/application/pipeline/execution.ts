// 작업 실행 효과 (수퍼바이저 nodes/control/node.py + 작업 후 영상에 해당): 공구가 지나간 띠 안의 결함을 실제로 떼어 낸다.
import { lowerDefect, defectRemainingRatio, type DefectLayers } from "../../domain/DefectLayer";
import { WIPER_TOOL_ID, consumeWipe } from "../../../tooling/domain/wiperState";
import { TOOL_CONTACT_R_PLATE_MM } from "../../../tooling/domain/toolCatalog";
import type { ActiveDefect } from "./types";
import { PASSES_TO_REMOVE, removalFactor } from "./decision";
import {
  CONTAM_TYPES,
  LOOSE_REMOVAL,
  LOOSE_TOOL_R_MM,
  isContamSurface,
  type ContamSurface,
  type ContamType,
} from "../../domain/Contamination";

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
  layers?: DefectLayers | ContamSurface | null,
  /** true: 조각 튀는 모션 알림 없이 진행만 (로봇이 아는 결함 목록을 실제와 따로 셀 때) */
  quiet = false
): number {
  // B안 오염 저장소: 종류별 양을 한 번에 줄이고(분진·염분 포함), 판정은 마지막 표본 값으로
  if (isContamSurface(layers)) return eraseContamAlongStroke(layers, defects, toolId, px0, py0, px1, py1, quiet);
  if (!defects.length) return 0;
  const hit = quiet ? null : defectHitListener;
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
      if (hit) {
        const hx = Math.max(bx0, Math.min(bx1, px1));
        const hy = Math.max(by0, Math.min(by1, py1));
        hit({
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
      if (hit) {
        const hx = Math.max(bx0, Math.min(bx1, px1));
        const hy = Math.max(by0, Math.min(by1, py1));
        hit({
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
      if (hit) {
        // 맞은 자리 = 공구 끝을 결함 상자 안으로 끌어당긴 점
        const hx = Math.max(bx0, Math.min(bx1, px1));
        const hy = Math.max(by0, Math.min(by1, py1));
        hit({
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
  py1: number,
  quiet = false
): number {
  if (toolId === WIPER_TOOL_ID) consumeWipe(Math.hypot(px1 - px0, py1 - py0));
  const bandR = TOOL_BAND_R_MM[toolId] ?? LOOSE_TOOL_R_MM[toolId] ?? 0;
  const segLen = Math.hypot(px1 - px0, py1 - py0);
  // 제자리 콕 누르기(점 작업: 스패터·비드 점 연삭 등)는 길이 0이라 예전엔 아무것도 안 떨어졌다 → 실물 7차 블라스트 빈자리(R41).
  // 길이 0 = 그 자리를 한 번 지나간 것으로 본다
  const passLen = segLen < 0.05 ? 2 * Math.max(0.5, bandR) : segLen;
  // 한 점 위를 한 번 지나가는 동안(띠 지름만큼 이동) 합쳐서 (1 − 제거 배율)만큼 남도록 이동 거리에 비례해 뗀다
  const perSeg = (f: number) => (f >= 1 ? 1 : f <= 0 ? 0 : 1 - Math.pow(1 - f, Math.min(1, passLen / (2 * Math.max(0.5, bandR)))));
  const rates: Partial<Record<ContamType, number>> = {};
  for (const t of CONTAM_TYPES) {
    const f = t === "dust" || t === "salt" ? LOOSE_REMOVAL[toolId]?.[t] ?? 0 : removalFactor(t, toolId);
    if (f > 0) rates[t] = perSeg(f);
  }
  field.stroke(toolId, { x0: px0, y0: py0, x1: px1, y1: py1 }, rates, bandR);

  const hit = quiet ? null : defectHitListener;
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
    if (hit) {
      hit({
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
