// 작업 경로 설정 (수퍼바이저 nodes/planning/node.py 에 해당): 결함·구역 → 공구가 지나갈 점·선·면 경로.
import type { BareGrid, BeadLine } from "../../infrastructure/SurfaceWorkRenderer";
import { rectRaster } from "../../domain/JointBands";
import type { RectMm, ActiveDefect, MotionSegment, StageTask } from "./types";

function insideAnyMask(x: number, y: number, masks: ActiveDefect[]): boolean {
  for (const m of masks) {
    const [x0, y0, x1, y1] = m.boxMm;
    if (x >= x0 - 4 && x <= x1 + 4 && y >= y0 - 4 && y <= y1 + 4) return true;
  }
  return false;
}

export function buildRasterSegments(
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
export function buildCoatZoneRects(grid: BareGrid, grow: number): RectMm[] {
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
export function buildBareAreaSegments(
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
export function buildRustBrushSegments(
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
export function boxCoverSegments(d: ActiveDefect, r: number): MotionSegment[] {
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

export function boxToLineOrPoint(d: ActiveDefect): MotionSegment {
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

/** 경로 시작점: 수퍼바이저 PlanningNode 와 같은 판 가운데 (정규화 0.5, 0.5) */
export const PLAN_START_MM: [number, number] = [150, 100];

/** 결함 상자 가운데 (판 mm) */
export function boxCenter(d: ActiveDefect): [number, number] {
  return [(d.boxMm[0] + d.boxMm[2]) / 2, (d.boxMm[1] + d.boxMm[3]) / 2];
}

/** 최근접 순회 순서 (수퍼바이저 planning._nn_order 와 같음): pos 에서 가장 가까운 것부터, 고른 것 자리로 옮겨 가며 */
export function orderNearest<T>(items: T[], center: (t: T) => [number, number], start: [number, number]): T[] {
  const left = items.slice();
  const out: T[] = [];
  let pos = start;
  while (left.length) {
    let bi = 0, bd = Infinity;
    for (let i = 0; i < left.length; i++) {
      const [x, y] = center(left[i]);
      const d = (x - pos[0]) ** 2 + (y - pos[1]) ** 2;
      if (d < bd) { bd = d; bi = i; }
    }
    const it = left.splice(bi, 1)[0];
    out.push(it);
    pos = center(it);
  }
  return out;
}

/** 순서 개선 반복 상한 (수퍼바이저 MAX_PASSES 와 같음) */
const MAX_PASSES = 50;

/**
 * 순서 최적화: 이동 거리가 줄어드는 동안 구간 뒤집기(2-opt)와 1~3개 옮기기(or-opt)를 되풀이한다.
 * 수퍼바이저 planning._improve_order 와 같은 순서로 계산해야 결과가 같다 (한쪽을 고치면 같이 고친다).
 */
function improveOrder<T>(items: T[], center: (t: T) => [number, number], start: [number, number]): T[] {
  const s: { p: [number, number]; t?: T }[] = [{ p: start }, ...items.map((t) => ({ p: center(t), t }))];
  const n = s.length;
  const d = (i: number, j: number) => {
    if (j >= n) return 0; // 마지막 작업 뒤로는 갈 곳이 없음
    const dx = s[i].p[0] - s[j].p[0], dy = s[i].p[1] - s[j].p[1];
    return Math.sqrt(dx * dx + dy * dy);
  };
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    let better = false;
    for (let i = 1; i < n - 1; i++) {
      for (let j = i + 1; j < n; j++) {
        if (d(i - 1, j) + d(i, j + 1) < d(i - 1, i) + d(j, j + 1) - 1e-6) {
          s.splice(i, j - i + 1, ...s.slice(i, j + 1).reverse());
          better = true;
        }
      }
    }
    for (const size of [1, 2, 3]) {
      for (let i = 1; i <= n - size; i++) {
        const e = i + size - 1;
        const gain = d(i - 1, i) + d(e, e + 1) - d(i - 1, e + 1);
        for (let k = 0; k < n; k++) {
          if (k >= i - 1 && k <= e) continue;
          if (d(k, i) + d(e, k + 1) - d(k, k + 1) < gain - 1e-6) {
            const seg = s.splice(i, size);
            s.splice(k < i ? k + 1 : k + 1 - size, 0, ...seg);
            better = true;
            break;
          }
        }
      }
    }
    if (!better) break;
  }
  return s.slice(1).map((x) => x.t as T);
}

/** 작업 순서: 최근접 순서로 시작해 이동 거리를 줄인다 (수퍼바이저 planning._best_order) */
export function orderTargets<T>(items: T[], center: (t: T) => [number, number], start: [number, number]): T[] {
  return improveOrder(orderNearest(items, center, start), center, start);
}

/** 경로 묶음들의 마지막 점 (다음 작업 순서를 정할 때 지금 공구 위치로 씀) */
export function segsEnd(segs: MotionSegment[], fallback: [number, number]): [number, number] {
  for (let i = segs.length - 1; i >= 0; i--) {
    const p = segs[i].points;
    if (p.length) return p[p.length - 1];
  }
  return fallback;
}

/**
 * 대상마다 작업: 대상을 이동이 짧은 순서로 놓고 대상마다 경로를 만들어 이어 붙인다 (수퍼바이저 PlanningNode.__call__ 와 같은 순서 규칙).
 * 반환: 경로 묶음, 대상별 작업(경로 구간), 끝난 위치
 */
export function planPerTarget(
  targets: ActiveDefect[],
  build: (d: ActiveDefect) => MotionSegment[],
  start: [number, number]
): { segs: MotionSegment[]; tasks: StageTask[]; end: [number, number] } {
  const segs: MotionSegment[] = [];
  const tasks: StageTask[] = [];
  for (const d of orderTargets(targets, boxCenter, start)) {
    const from = segs.length;
    segs.push(...build(d));
    tasks.push({ targetIds: [d.id], segFrom: from, segTo: segs.length });
  }
  return { segs, tasks, end: segsEnd(segs, start) };
}

function clusterPoints(pts: Array<[number, number]>, radiusMm: number, start?: [number, number]): Array<[number, number]> {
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

  // start 를 주면 그 위치에서 이동이 짧은 순서로 (수퍼바이저와 같은 규칙), 없으면 최근접 순서
  if (start) return orderTargets(clusters, (p) => p, start);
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
export function detectWeldSeamLines(defects: ActiveDefect[], beadLines?: BeadLine[]): MotionSegment[] {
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

export function buildEdgeRoundingSegments(weldSegs: MotionSegment[], passes = 3): MotionSegment[] {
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

export function buildDftGridSegments(rect: RectMm, cols = 3, rows = 2): MotionSegment[] {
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

/** 이음부 사각형들을 공구로 판 끝까지 빠짐없이 훑는 경로 (마스킹 구역 줄은 건너뜀) */
export function rectsRasterSegments(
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

export function clampPtToRect(pt: [number, number], rect: RectMm): [number, number] {
  return [
    Math.max(rect[0], Math.min(rect[2], pt[0])),
    Math.max(rect[1], Math.min(rect[3], pt[1])),
  ];
}

export function clampSegmentToRect(seg: MotionSegment, rect: RectMm): MotionSegment {
  return {
    ...seg,
    points: seg.points.map((p) => clampPtToRect(p, rect)),
  };
}

export function spatterClusterCenters(
  spatters: ActiveDefect[],
  radiusMm = 5, // 2026-12-14: 11.5 → 5. 그라인더 띠 반지름(execution TOOL_BAND_R_MM 6 mm) 안이어야 묶음이 다 떨어짐 (수퍼바이저 spatter_cluster 와 같음)
  start?: [number, number]
): Array<[number, number]> {
  const pts: Array<[number, number]> = spatters.map((s) => [
    (s.boxMm[0] + s.boxMm[2]) * 0.5,
    (s.boxMm[1] + s.boxMm[3]) * 0.5,
  ]);
  return clusterPoints(pts, radiusMm, start);
}
