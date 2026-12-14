import type * as THREE from "three";
import { H, PX_PER_MM, W, type Seg, type ToolDef } from "./catalog";

export interface MemReport {
  /** CPU에 들고 있는 바이트 (타입 배열 + 2D 캔버스 뒷버퍼) */
  cpu: number;
  /** GPU 텍스처 바이트 */
  gpu: number;
  detail: string[];
}

export interface ContamEngine {
  name: string;
  /** 판 사각형에 씌울 재질 */
  material: THREE.Material;
  /** 공구 한 조각(선분) 지나감 */
  stroke(tool: ToolDef, seg: Seg): void;
  /** 그리기 직전 (바뀐 게 있으면 텍스처 올리기 등) */
  beforeRender(): void;
  /** 상자(판 mm) 안 종류별 평균 양 0..1 (CONTAM_TYPES 순서) */
  amountsIn(box: [number, number, number, number]): number[];
  memory(): MemReport;
  /** 이 방식이 실제로 다룰 수 있는 종류 */
  supports: Set<string>;
}

export const MB = 1024 * 1024;
export const RGBA_BYTES = W * H * 4;

/** 선분 띠(반지름 r mm)가 닿는 픽셀 범위 */
export function segBoundsPx(seg: Seg, r: number): [number, number, number, number] {
  const k = PX_PER_MM;
  return [
    Math.max(0, Math.floor((Math.min(seg.x0, seg.x1) - r) * k)),
    Math.max(0, Math.floor((Math.min(seg.y0, seg.y1) - r) * k)),
    Math.min(W - 1, Math.ceil((Math.max(seg.x0, seg.x1) + r) * k)),
    Math.min(H - 1, Math.ceil((Math.max(seg.y0, seg.y1) + r) * k)),
  ];
}

/** 픽셀 중심에서 선분까지 거리(mm) */
export function distToSegMm(px: number, py: number, s: Seg): number {
  const mx = (px + 0.5) / PX_PER_MM, my = (py + 0.5) / PX_PER_MM;
  const vx = s.x1 - s.x0, vy = s.y1 - s.y0;
  const l2 = vx * vx + vy * vy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((mx - s.x0) * vx + (my - s.y0) * vy) / l2)) : 0;
  const dx = mx - (s.x0 + vx * t), dy = my - (s.y0 + vy * t);
  return Math.sqrt(dx * dx + dy * dy);
}

export function boxPx(box: [number, number, number, number]): [number, number, number, number] {
  const k = PX_PER_MM;
  return [
    Math.max(0, Math.floor(box[0] * k)), Math.max(0, Math.floor(box[1] * k)),
    Math.min(W - 1, Math.ceil(box[2] * k) - 1), Math.min(H - 1, Math.ceil(box[3] * k) - 1),
  ];
}
