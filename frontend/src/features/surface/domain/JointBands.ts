/**
 * 탑재 이음부(블록 조인트) 띠 찾기.
 *
 * 실제 도크의 선체 사진을 보면 보수 도장이 끝난 면은
 *  - 맞대기(butt)·심(seam) 용접선을 따라 곧게 뻗은 회색 띠 (판 끝까지 끊기지 않고 옆 칸과 이어져 격자를 이룸)
 *  - 띠 양옆의 밝은 테두리 선
 *  - 러그(취부 피스) 떼어낸 자리의 작은 사각 땜질
 * 로 이루어진다. 판 사진의 맨 강판 구역은 3 mm 칸 계단 모양이라, 그대로 칠 범위로 쓰면 띠 가장자리가 들쭉날쭉하고
 * 판 끝에 여백이 남는다. 여기서는 맨 강판 + 흰 경계(마스킹 여백) 칸을 모아 곧은 띠 사각형과 작은 땜질 사각형으로 바꾼다.
 * 모든 공정(블라스트·진공·롤러·스프레이)이 이 사각형을 기준으로 판 가장자리까지 빠짐없이 작업한다.
 */
import type { BaseSurfaceData } from "../infrastructure/SurfaceWorkRenderer";

export type RectMm = [number, number, number, number];

export interface JointLayout {
  /** 판을 가로지르는 이음부 띠 (판 mm). 이음이 판 끝 가까이까지 오면 판 끝(0/300, 0/200)까지 늘린다 */
  bands: RectMm[];
  /** 띠 밖의 작은 맨 강판 자리·러그 자국 땜질 */
  patches: RectMm[];
  /** bands + patches */
  all: RectMm[];
}

const PLATE_W = 300;
const PLATE_H = 200;
const CELL_MM = 2;
/** 띠 끝이 판 끝에서 이만큼 안이면 판 끝까지 이어진 이음으로 본다 */
const SNAP_MM = 4;
/** 밝은 테두리 폭 (판 mm). 회색 도막은 띠 사각형에서 이만큼 안쪽까지만 칠한다 */
export const JOINT_RIM_MM = 2;
/** 한 이음부 띠 안의 비드 줄 틈 (칸 수). 이보다 좁게 갈린 줄들은 같은 띠로 본다 */
const BEAD_GAP = 3;

type Cell = 0 | 1 | 2; // 0 = 도막(빨강·남색), 1 = 흰 경계, 2 = 맨 강판

function classify(base: BaseSurfaceData): { cols: number; rows: number; cell: Uint8Array } {
  const { width: w, height: h, data } = base;
  const pxPerMm = w / PLATE_W;
  const cp = Math.max(1, Math.round(CELL_MM * pxPerMm));
  const cols = Math.floor(w / cp), rows = Math.floor(h / cp);
  const cell = new Uint8Array(cols * rows);
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      let n = 0, white = 0, bare = 0;
      for (let y = gy * cp; y < (gy + 1) * cp; y += 2) {
        for (let x = gx * cp; x < (gx + 1) * cp; x += 2) {
          const o = (y * w + x) * 4;
          const r = data[o], g = data[o + 1], b = data[o + 2];
          n++;
          if (r > 188 && g > 182 && b > 172) white++;
          else if (!(b - r > 16 || (r - b > 24 && r - g > 12))) bare++;
        }
      }
      cell[gy * cols + gx] = (bare > n * 0.5 ? 2 : white + bare > n * 0.5 ? 1 : 0) as Cell;
    }
  }
  return { cols, rows, cell };
}

/** on[i] 구간들 (짧은 틈 gap 이하는 잇는다) */
function runs(on: (i: number) => boolean, n: number, gap: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let start = -1;
  for (let i = 0; i <= n; i++) {
    const v = i < n && on(i);
    if (v && start < 0) start = i;
    if (!v && start >= 0) {
      const last = out[out.length - 1];
      if (last && start - last[1] <= gap) last[1] = i;
      else out.push([start, i]);
      start = -1;
    }
  }
  return out;
}

function snap(a: number, b: number, max: number): [number, number] {
  return [a <= SNAP_MM ? 0 : a, b >= max - SNAP_MM ? max : b];
}

export function detectJointLayout(base: BaseSurfaceData | null | undefined, lugBoxes: RectMm[] = []): JointLayout | null {
  if (!base) return null;
  const { cols, rows, cell } = classify(base);
  const at = (gx: number, gy: number) => cell[gy * cols + gx];
  const joint = (gx: number, gy: number) => at(gx, gy) > 0;

  // 1) 가로 띠: 판 너비 대부분이 이음부(맨 강판·흰 경계)인 줄들
  const rowFrac = (gy: number) => {
    let j = 0;
    for (let gx = 0; gx < cols; gx++) if (joint(gx, gy)) j++;
    return j / cols;
  };
  const bands: RectMm[] = [];
  const inHBand = new Uint8Array(rows);
  // 틈 3칸(6 mm)까지 잇는다: 띠 가운데 용접 비드(녹·붉은 빛)가 도막으로 분류돼 띠가 둘로 갈리고 비드 줄만 안 칠해지던 문제
  for (const [r0, r1] of runs((gy) => rowFrac(gy) > 0.6, rows, BEAD_GAP)) {
    if ((r1 - r0) * CELL_MM < 8) continue;
    // 띠 안에 맨 강판이 있어야 이음부 (흰 경계만 있는 줄은 아님)
    let bare = 0;
    for (let gy = r0; gy < r1; gy++) for (let gx = 0; gx < cols; gx++) if (at(gx, gy) === 2) bare++;
    if (bare < (r1 - r0) * cols * 0.12) continue;
    // 가로 범위: 띠 줄들 안에서 이음부 칸이 절반 넘는 열
    const colOn = (gx: number) => {
      let j = 0;
      for (let gy = r0; gy < r1; gy++) if (joint(gx, gy)) j++;
      return j > (r1 - r0) * 0.5;
    };
    for (const [c0, c1] of runs(colOn, cols, 6)) {
      if ((c1 - c0) * CELL_MM < 40) continue;
      const [x0, x1] = snap(c0 * CELL_MM, c1 * CELL_MM, PLATE_W);
      const [y0, y1] = snap(r0 * CELL_MM, Math.min(PLATE_H, r1 * CELL_MM), PLATE_H);
      bands.push([x0, y0, x1, y1]);
    }
    for (let gy = r0; gy < r1; gy++) inHBand[gy] = 1;
  }

  // 2) 세로 띠: 가로 띠 밖의 줄에서 대부분 이음부인 열들
  const freeRows = [...Array(rows).keys()].filter((gy) => !inHBand[gy]);
  if (freeRows.length > 4) {
    const colFrac = (gx: number) => {
      let j = 0;
      for (const gy of freeRows) if (joint(gx, gy)) j++;
      return j / freeRows.length;
    };
    for (const [c0, c1] of runs((gx) => colFrac(gx) > 0.6, cols, BEAD_GAP)) {
      if ((c1 - c0) * CELL_MM < 8) continue;
      let bare = 0;
      for (const gy of freeRows) for (let gx = c0; gx < c1; gx++) if (at(gx, gy) === 2) bare++;
      if (bare < (c1 - c0) * freeRows.length * 0.12) continue;
      const rowOn = (gy: number) => {
        let j = 0;
        for (let gx = c0; gx < c1; gx++) if (joint(gx, gy)) j++;
        return j > (c1 - c0) * 0.5;
      };
      for (const [r0, r1] of runs(rowOn, rows, 6)) {
        if ((r1 - r0) * CELL_MM < 30) continue;
        const [x0, x1] = snap(c0 * CELL_MM, c1 * CELL_MM, PLATE_W);
        let [y0, y1] = snap(r0 * CELL_MM, Math.min(PLATE_H, r1 * CELL_MM), PLATE_H);
        // 가로 띠와 만나면 그 띠 끝까지 이어 붙인다 (T·十자 이음이 끊기지 않게)
        for (const b of bands) {
          if (b[2] - b[0] < 60) continue;
          if (Math.abs(y1 - b[1]) <= 8) y1 = Math.max(y1, b[1] + 6);
          if (Math.abs(y0 - b[3]) <= 8) y0 = Math.min(y0, b[3] - 6);
        }
        bands.push([x0, y0, x1, y1]);
      }
    }
  }

  // 3) 띠 밖에 남은 맨 강판 덩어리 → 작은 사각 땜질
  const inside = (xMm: number, yMm: number, rects: RectMm[], pad = 0) =>
    rects.some((r) => xMm >= r[0] - pad && xMm <= r[2] + pad && yMm >= r[1] - pad && yMm <= r[3] + pad);
  const left = new Uint8Array(cols * rows);
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      if (at(gx, gy) !== 2) continue;
      if (inside((gx + 0.5) * CELL_MM, (gy + 0.5) * CELL_MM, bands, CELL_MM)) continue;
      left[gy * cols + gx] = 1;
    }
  }
  const seen = new Uint8Array(cols * rows);
  const patches: RectMm[] = [];
  for (let i = 0; i < left.length; i++) {
    if (!left[i] || seen[i]) continue;
    let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, n = 0;
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const k = stack.pop()!;
      const kx = k % cols, ky = (k / cols) | 0;
      n++;
      x0 = Math.min(x0, kx); x1 = Math.max(x1, kx); y0 = Math.min(y0, ky); y1 = Math.max(y1, ky);
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const nx = kx + dx, ny = ky + dy;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const m = ny * cols + nx;
        // 맨 강판 덩어리에 붙은 흰 경계(마스킹 여백)도 같은 땜질로 덮는다 (크림색 테두리가 남지 않게)
        const whiteNear = cell[m] === 1 && Math.abs(dx) <= 1 && Math.abs(dy) <= 1 &&
          !inside((nx + 0.5) * CELL_MM, (ny + 0.5) * CELL_MM, bands, CELL_MM);
        if ((left[m] || whiteNear) && !seen[m]) { seen[m] = 1; stack.push(m); }
      }
    }
    if (n < 4) continue; // 잡티
    const pad = 2;
    const [px0, px1] = snap(Math.max(0, x0 * CELL_MM - pad), Math.min(PLATE_W, (x1 + 1) * CELL_MM + pad), PLATE_W);
    const [py0, py1] = snap(Math.max(0, y0 * CELL_MM - pad), Math.min(PLATE_H, (y1 + 1) * CELL_MM + pad), PLATE_H);
    patches.push([px0, py0, px1, py1]);
  }
  // 러그 자국: 띠 밖이면 작은 사각 땜질 (띠 안이면 띠 도장에 묻힌다)
  for (const [a, b, c, d] of lugBoxes) {
    if (inside((a + c) / 2, (b + d) / 2, bands)) continue;
    patches.push([Math.max(0, a - 3), Math.max(0, b - 3), Math.min(PLATE_W, c + 3), Math.min(PLATE_H, d + 3)]);
  }
  return { bands, patches, all: [...bands, ...patches] };
}

const atEdge = (v: number, max: number) => v <= 0.01 || v >= max - 0.01;

/**
 * 회색 도막 범위: 판 끝이 아닌 쪽 가장자리만 rim만큼 안으로 (밝은 테두리가 남게).
 * 다른 띠 안으로 들어가 이어지는 변은 줄이지 않는다 (이음끼리 만나는 자리에 테두리 선이 가로막지 않게).
 */
export function insetRect(r: RectMm, others: RectMm[] = [], rim = JOINT_RIM_MM): RectMm {
  const [x0, y0, x1, y1] = r;
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  const inOther = (x: number, y: number) =>
    others.some((o) => o !== r && x > o[0] && x < o[2] && y > o[1] && y < o[3]);
  return [
    atEdge(x0, PLATE_W) || inOther(x0, my) ? x0 : x0 + rim,
    atEdge(y0, PLATE_H) || inOther(mx, y0) ? y0 : y0 + rim,
    atEdge(x1, PLATE_W) || inOther(x1, my) ? x1 : x1 - rim,
    atEdge(y1, PLATE_H) || inOther(mx, y1) ? y1 : y1 - rim,
  ];
}

/**
 * 사각형 하나를 공구로 빠짐없이 훑는 래스터 (판 mm). 긴 쪽 방향으로 줄을 긋고,
 * 첫 줄과 끝 줄이 사각형 가장자리에 오게 간격을 맞춘다 → 판 끝·띠 끝까지 여백 없이 덮인다.
 * offsetFrac: 줄 위치를 간격의 이 비율만큼 밀기 (두 번째 도장 층을 엇갈리게)
 */
export function rectRaster(
  r: RectMm,
  pitchMm: number,
  opt: { offsetFrac?: number; minLenMm?: number; flip?: boolean } = {}
): Array<[[number, number], [number, number]]> {
  let [x0, y0, x1, y1] = r;
  const w = x1 - x0, h = y1 - y0;
  if (w <= 0 || h <= 0) return [];
  const horiz = w >= h;
  // 너무 짧으면 (스프레이는 움직여야 뿌려진다) 최소 길이까지 늘린다 — 칠은 clip이 막는다
  const minLen = opt.minLenMm ?? 0;
  // 늘린 줄이 판 밖으로 나가지 않게 가운데를 판 안으로 민다 (2026-12-14, 수퍼바이저 joints.rect_raster 와 같음)
  const fit = (c: number, len: number) => Math.max(minLen / 2, Math.min(len - minLen / 2, c));
  if (horiz && w < minLen) { const c = fit((x0 + x1) / 2, PLATE_W); x0 = c - minLen / 2; x1 = c + minLen / 2; }
  if (!horiz && h < minLen) { const c = fit((y0 + y1) / 2, PLATE_H); y0 = c - minLen / 2; y1 = c + minLen / 2; }
  const a0 = horiz ? r[1] : r[0], a1 = horiz ? r[3] : r[2];
  const n = Math.max(1, Math.ceil((a1 - a0) / pitchMm));
  const step = (a1 - a0) / n;
  const off = (opt.offsetFrac ?? 0) * step;
  const lines: Array<[[number, number], [number, number]]> = [];
  const count = off > 0 ? n : n + 1;
  for (let i = 0; i < count; i++) {
    const a = a0 + off + i * step;
    const rev = (i % 2 === 1) !== !!opt.flip;
    const p: [number, number] = horiz ? [rev ? x1 : x0, a] : [a, rev ? y1 : y0];
    const q: [number, number] = horiz ? [rev ? x0 : x1, a] : [a, rev ? y0 : y1];
    lines.push([p, q]);
  }
  return lines;
}

/** 사각형 가장자리 중 판 끝이 아닌 변 (밝은 테두리용 롤러 경로) */
export function rimLines(r: RectMm, others: RectMm[] = []): Array<[[number, number], [number, number]]> {
  const [x0, y0, x1, y1] = r;
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  const inOther = (x: number, y: number) =>
    others.some((o) => o !== r && x > o[0] && x < o[2] && y > o[1] && y < o[3]);
  const out: Array<[[number, number], [number, number]]> = [];
  if (!atEdge(y0, PLATE_H) && !inOther(mx, y0)) out.push([[x0, y0], [x1, y0]]);
  if (!atEdge(x1, PLATE_W) && !inOther(x1, my)) out.push([[x1, y0], [x1, y1]]);
  if (!atEdge(y1, PLATE_H) && !inOther(mx, y1)) out.push([[x1, y1], [x0, y1]]);
  if (!atEdge(x0, PLATE_W) && !inOther(x0, my)) out.push([[x0, y1], [x0, y0]]);
  return out;
}
