import { BLAST_CONE, grindSparkDir, PLATE_GRAVITY, SPRAY_FAN, TOOL_CONTACT_R_PLATE_MM, TOOL_TILT_DEG } from "../../tooling/domain/toolCatalog";
import { WIPER_TOOL_ID, refillWiper, wipeEfficacy } from "../../tooling/domain/wiperState";

export interface BaseSurfaceData {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  steelRgb: [number, number, number];
  /** 용접 비드 단면 높이 (0 = 비드 아님, 255 = 비드 꼭대기). 기본 이미지에서 길게 이어진 어두운 띠로 찾는다 */
  beadMask?: Uint8Array;
  /** 사진에서 찾은 용접선 (판 mm). 공정 계획이 용접선을 따라가는 경로를 만들 때 쓴다 */
  beadLines?: BeadLine[];
  /** 도막이 없는 맨 강판 구역 지도 (3 mm 칸, 1 = 맨 강판). 블라스팅 범위를 정할 때 쓴다 */
  bareGrid?: BareGrid;
}

export interface BareGrid {
  cellMm: number;
  cols: number;
  rows: number;
  bare: Uint8Array;
}

/** 사진을 3 mm 칸으로 나눠, 칸의 60% 이상이 도막 아닌 픽셀이면 맨 강판 칸으로 본다 */
function detectBareGrid(data: Uint8ClampedArray, w: number, h: number): BareGrid {
  const cellMm = 3;
  const pxPerMm = w / 300;
  const cp = Math.max(1, Math.round(cellMm * pxPerMm));
  const cols = Math.floor(w / cp), rows = Math.floor(h / cp);
  const bare = new Uint8Array(cols * rows);
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      let n = 0, nb = 0;
      for (let y = gy * cp; y < (gy + 1) * cp; y += 2) {
        for (let x = gx * cp; x < (gx + 1) * cp; x += 2) {
          const o = (y * w + x) * 4;
          const r = data[o], g = data[o + 1], b = data[o + 2];
          const paint = b - r > 16 || (r - b > 24 && r - g > 12) || (r > 188 && g > 182 && b > 172);
          n++;
          if (!paint) nb++;
        }
      }
      bare[gy * cols + gx] = nb > n * 0.6 ? 1 : 0;
    }
  }
  return { cellMm, cols, rows, bare };
}

/** 용접선 하나: 가로(h)면 posMm = 세로 위치, from/to = 가로 범위. 세로(v)면 반대 */
export interface BeadLine {
  dir: "h" | "v";
  posMm: number;
  fromMm: number;
  toMm: number;
}

export interface SurfaceStrokeParams {
  toolId: string;
  x0Mm: number;
  y0Mm: number;
  x1Mm: number;
  y1Mm: number;
  pxPerMm: number;
  fallbackNormal?: [number, number];
  exactNormal?: [number, number];
  baseSurface?: BaseSurfaceData | null;
  /** Optional clip rectangles in full-plate mm (0..300 x 0..200) for canvas at 4 px/plate-mm */
  clipRectsMm?: Array<[number, number, number, number]>;
  /** 이 도구로는 떨어지지 않는 결함 영역(판 mm). 이 안의 픽셀은 건드리지 않는다 */
  protectBoxesMm?: Array<[number, number, number, number]>;
  /** 작업 금지(마스킹) 영역(판 mm). 이 안의 픽셀은 색과 상관없이 전혀 건드리지 않는다 */
  maskBoxesMm?: Array<[number, number, number, number]>;
  /**
   * 기울여 쓰는 디스크 그라인더: 원판 가장자리만 면에 닿는다.
   * dir = 원판 중심 → 닿는 점 방향(판 좌표 단위벡터), discRadiusMm = 원판 반지름(판 mm).
   * 주면 둥근 자국 대신, 닿는 점 둘레의 좁은 초승달 띠 + 원판 중심을 축으로 한 호 모양 연삭 결을 남긴다.
   */
  grindRim?: { dir: [number, number]; discRadiusMm: number };
  /** 누르는 힘 (0~1, 펜 압력 등). 없으면 0.6. 클수록 같은 시간에 더 깊이 깎인다 (지금은 그라인더만) */
  pressure?: number;
  /** 분진 레이어. 주면 그라인더 연삭 분진이 날이 튀는 방향으로 표면에 다시 묻는다 */
  dustCtx?: CanvasRenderingContext2D | null;
}

/**
 * 기울인 원판이 면에 닿는 자리(판 mm): 원주 방향 반길이, 반지름 방향 반폭.
 * 125 mm 원판(판 반지름 6.3 mm)을 20° 눕히면 날이 약 70 mm 호 × 20 mm 폭으로 닿는다 (판 1 mm = 9.9 mm)
 */
const RIM_HALF_LEN_MM = 3.5;
/** 그라인더로 깎은 맨 강판 색 (밝은 은회색, 살짝 푸름) */
const STEEL_GROUND: [number, number, number] = [134, 139, 146]; // 연마도만큼 × 1.16 까지 밝아짐 → 약 155~170
/** 연삭 결 간격 (판 mm). 실물 사진처럼 촘촘한 가는 줄 */
const GRIND_SCRATCH_MM = 0.3;
/**
 * 연삭 결 밝기: 결 번호마다 깊이가 다르고(줄마다 밝기 차이), 가끔 빛을 받아 밝게 튀는 줄, 줄 안에서 가는 결.
 * u = 결과 직각 방향 좌표 / 결 간격. 판 좌표에 고정이라 공구가 움직여도 결이 번지지 않는다
 */
function grindScratch(u: number, px: number, py: number): number {
  const id = Math.floor(u);
  const depth = fastHash(id, 7) - 0.5;
  const glint = fastHash(id, 19) > 0.8 ? 16 : 0;
  const fine = Math.sin((u - id) * Math.PI * 2);
  const grain = (fastHash(px, py) - 0.5) * 5;
  return depth * 26 + glint + fine * 3 + grain;
}
const RIM_HALF_WIDTH_MM = 1.1;

type CoatingTextureKey = "stripeWhite" | "sprayPrimer";

interface CoatingBank {
  canvases: Record<CoatingTextureKey, HTMLCanvasElement>;
}

const TEX_SIZE = 256;
let cachedBank: CoatingBank | null = null;
const patternCache = new WeakMap<
  CanvasRenderingContext2D,
  Partial<Record<CoatingTextureKey, CanvasPattern | null>>
>();

/** 0..1 부드러운 값 노이즈 (격자 해시를 쌍선형 보간) */
function valueNoise(x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = fastHash(xi, yi), b = fastHash(xi + 1, yi), c = fastHash(xi, yi + 1), d = fastHash(xi + 1, yi + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function fastHash(x: number, y: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function makeRng(seedInit: number): () => number {
  let a = seedInit >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeTileCanvas(
  draw: (ctx: CanvasRenderingContext2D, r: () => number) => void,
  seed: number
): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = TEX_SIZE;
  cv.height = TEX_SIZE;
  const ctx = cv.getContext("2d");
  if (ctx) {
    draw(ctx, makeRng(seed));
  }
  return cv;
}

/**
 * Extracts a cached pixel buffer from the rendered hull tile image and estimates
 * the plate's true warm bare-steel RGB so abrasive tools reveal authentic steel underneath.
 */
/**
 * 용접 비드 찾기: 도장되지 않은 부분에서 어두운 픽셀이 가로(또는 세로)로 길게 이어진 띠.
 * 한 줄짜리 경계선(도장 테두리)은 버리고 5줄 이상 이어진 띠만 비드로 본다.
 * 띠 가운데가 비드 꼭대기(255), 가장자리로 갈수록 낮아지는 볼록한 단면을 기록한다.
 */
function detectWeldBeads(data: Uint8ClampedArray, w: number, h: number, linesOut?: BeadLine[]): Uint8Array {
  const mask = new Uint8Array(w * h);
  const isPaint = (o: number) => {
    const r = data[o], g = data[o + 1], b = data[o + 2];
    return b - r > 16 || (r - b > 24 && r - g > 12) || (r > 188 && g > 182 && b > 172);
  };
  const lumAt = (o: number) => 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
  // 맨 강판 밝기 중앙값
  const samples: number[] = [];
  for (let i = 0; i < w * h; i += 97) {
    const o = i * 4;
    if (!isPaint(o)) samples.push(lumAt(o));
  }
  if (samples.length < 50) return mask;
  samples.sort((a, b) => a - b);
  const darkCut = samples[Math.floor(samples.length / 2)] - 38;

  const bands = (along: number, across: number, idx: (a: number, c: number) => number) => {
    const frac = new Float32Array(across);
    for (let c = 0; c < across; c++) {
      let valid = 0, dark = 0;
      for (let a = 0; a < along; a += 2) {
        const o = idx(a, c) * 4;
        if (isPaint(o)) continue;
        valid++;
        if (lumAt(o) < darkCut) dark++;
      }
      frac[c] = valid > along * 0.12 ? dark / valid : 0;
    }
    const out: Array<[number, number]> = [];
    let start = -1;
    for (let c = 0; c <= across; c++) {
      const on = c < across && frac[c] > 0.2;
      if (on && start < 0) start = c;
      if (!on && start >= 0) {
        if (c - start >= 5) out.push([Math.max(0, start - 3), Math.min(across - 1, c + 2)]);
        start = -1;
      }
    }
    return out;
  };
  // 실측 용접 비드 단면 (BAM WID615 L6 스캔, scripts/fit_bead_profile.py 로 맞춘 값; 사진에서 찾은 어두운 줄은 비드 가운데(이음매)로만 쓴다).
  //   깨끗한 구간 774개 단면 중앙값: 밑폭(최고높이의 15 %) 34.4 mm, 가운데 높이 약 2.05 mm (최고 2.40 mm),
  //   모양은 윗면이 넓고 평평한 h = A·(1 − |t|^3.82)^0.5 (t = 가운데에서 가장자리까지 −1..1, A = 0.85), 단면 오차 0.033 (예전 cos^1.4 는 0.272).
  //   길이 방향: 높이 변동 CV ≈ 0.28, 폭 CV ≈ 0.09, 중심 표준편차 ≈ 1.4 mm, 잔물결(3 mm 이하) 표준편차 ≈ 0.10 mm. 데이터: Zenodo 21824586 (CC-BY 4.0)
  const pxPerMm = w / 300;
  const BEAD_HALF_W_MM = 17.2;
  const BEAD_H_MM = 2.05;
  const PROFILE_A = 3.82, PROFILE_B = 0.5;
  const RIPPLE_PITCH_MM = 1.6; // 피치는 스캔에서 재지 않은 값 (진폭만 실측)
  const RIPPLE_AMP_MM = 0.14; // 표준편차 0.10 mm 인 사인파의 진폭
  const MASK_FULL_MM = 3.2; // beadMask 255 = GRIND.beadMaxMm
  const wob = (a: number, seed: number) =>
    Math.sin(a * 0.013 + seed) * 0.6 + Math.sin(a * 0.041 + seed * 2.3) * 0.3 + Math.sin(a * 0.117 + seed * 5.1) * 0.1;
  const mark = (c0: number, c1: number, along: number, across: number, idx: (a: number, c: number) => number) => {
    const mid0 = (c0 + c1) / 2;
    const seed = mid0 * 0.37;
    for (let a = 0; a < along; a++) {
      const hw = BEAD_HALF_W_MM * pxPerMm * (1 + 0.19 * wob(a, seed));
      const H = BEAD_H_MM * (1 + 0.55 * wob(a, seed + 1.7));
      const mid = mid0 + 2.0 * pxPerMm * wob(a, seed + 3.1);
      const cA = Math.max(0, Math.floor(mid - hw)), cB = Math.min(across - 1, Math.ceil(mid + hw));
      for (let c = cA; c <= cB; c++) {
        const t = (c - mid) / hw;
        if (t <= -1 || t >= 1) continue;
        const prof = Math.pow(1 - Math.pow(Math.abs(t), PROFILE_A), PROFILE_B);
        const ripple = RIPPLE_AMP_MM * Math.sin(2 * Math.PI * (a / (RIPPLE_PITCH_MM * pxPerMm) + 0.9 * t * t)) * (1 - t * t);
        const hMm = H * prof + (prof > 0.05 ? ripple : 0);
        const v = Math.max(0, Math.min(255, Math.round((255 * hMm) / MASK_FULL_MM)));
        const i = idx(a, c);
        if (v > mask[i]) mask[i] = v;
      }
    }
  };
  /** 판 가장자리에 붙은 줄은 사진 테두리 그늘이라 비드로 보지 않는다 */
  const inner = (c0: number, c1: number, across: number) => c0 > across * 0.02 && c1 < across * 0.98;
  /** 띠 안에서 어두운 이음매가 실제로 이어지는 범위 (양 끝 2%는 잡티로 보고 버림) */
  const extent = (c0: number, c1: number, along: number, idx: (a: number, c: number) => number): [number, number] => {
    const hits: number[] = [];
    for (let a = 0; a < along; a++) {
      for (let c = c0; c <= c1; c++) {
        const o = idx(a, c) * 4;
        if (!isPaint(o) && lumAt(o) < darkCut) { hits.push(a); break; }
      }
    }
    if (hits.length < 8) return [0, along - 1];
    return [hits[Math.floor(hits.length * 0.02)], hits[Math.floor(hits.length * 0.98)]];
  };
  for (const [y0, y1] of bands(w, h, (a, c) => c * w + a)) {
    if (!inner(y0, y1, h)) continue;
    mark(y0, y1, w, h, (a, c) => c * w + a);
    const [a0, a1] = extent(y0, y1, w, (a, c) => c * w + a);
    linesOut?.push({ dir: "h", posMm: (y0 + y1) / 2 / pxPerMm, fromMm: a0 / pxPerMm, toMm: a1 / pxPerMm });
  }
  for (const [x0, x1] of bands(h, w, (a, c) => a * w + c)) {
    if (!inner(x0, x1, w)) continue;
    mark(x0, x1, h, w, (a, c) => a * w + c);
    const [a0, a1] = extent(x0, x1, h, (a, c) => a * w + c);
    linesOut?.push({ dir: "v", posMm: (x0 + x1) / 2 / pxPerMm, fromMm: a0 / pxPerMm, toMm: a1 / pxPerMm });
  }
  return mask;
}

export function extractBaseSurfaceData(
  img: HTMLImageElement | null,
  width = 1200,
  height = 800
): BaseSurfaceData | null {
  if (!img || !img.complete || img.naturalWidth <= 0) return null;
  try {
    const cv = document.createElement("canvas");
    cv.width = width;
    cv.height = height;
    const ctx = cv.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, width, height);
    const data = ctx.getImageData(0, 0, width, height).data;

    const rs: number[] = [];
    const gs: number[] = [];
    const bs: number[] = [];
    for (let y = 0; y < height; y += 16) {
      for (let x = 0; x < width; x += 16) {
        const off = (y * width + x) * 4;
        const r = data[off];
        const g = data[off + 1];
        const b = data[off + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        // Skip blue paint, red paint, white margin/chalk, dark slag, or vivid rust
        if (b - r > 16) continue;
        if (r - b > 24 && r - g > 12) continue;
        if (r > 188 && g > 182 && b > 172) continue;
        if (lum < 96 || lum > 178) continue;
        rs.push(r);
        gs.push(g);
        bs.push(b);
      }
    }

    let steelRgb: [number, number, number] = [139, 131, 123];
    if (rs.length >= 12) {
      rs.sort((a, b) => a - b);
      gs.sort((a, b) => a - b);
      bs.sort((a, b) => a - b);
      const mid = Math.floor(rs.length / 2);
      steelRgb = [rs[mid], gs[mid], bs[mid]];
    }

    const beadLines: BeadLine[] = [];
    const beadMask = detectWeldBeads(data, width, height, beadLines);
    return { width, height, data, steelRgb, beadMask, beadLines, bareGrid: detectBareGrid(data, width, height) };
  } catch {
    return null;
  }
}

function getCoatingBank(): CoatingBank {
  if (cachedBank) return cachedBank;

  // 1. Stripe Roller (T7, 예전 붓) — creamy titanium-white marine epoxy
  const stripeWhite = makeTileCanvas((ctx, r) => {
    ctx.fillStyle = "#f2f6fa";
    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    for (let i = 0; i < 420; i++) {
      const x = r() * TEX_SIZE;
      const y = r() * TEX_SIZE;
      const len = 24 + r() * 72;
      const tone = r();
      ctx.strokeStyle =
        tone > 0.52
          ? "rgba(255, 255, 255, 0.75)"
          : tone > 0.2
            ? "rgba(214, 224, 236, 0.62)"
            : "rgba(182, 196, 214, 0.44)";
      ctx.lineWidth = 1.0 + r() * 1.6;
      for (const ox of [-TEX_SIZE, 0, TEX_SIZE]) {
        ctx.beginPath();
        ctx.moveTo(x + ox, y);
        ctx.lineTo(x + ox + len, y);
        ctx.stroke();
      }
    }
  }, 606);

  // 2. Airless Spray Gun — fine atomized shipyard neutral grey primer mist droplets
  const sprayPrimer = makeTileCanvas((ctx, r) => {
    ctx.fillStyle = "#8c929a";
    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    for (let i = 0; i < 4000; i++) {
      const x = r() * TEX_SIZE;
      const y = r() * TEX_SIZE;
      const rad = 0.7 + r() * 1.3;
      const tone = r();
      ctx.fillStyle =
        tone > 0.65
          ? "rgba(164, 170, 178, 0.48)"
          : tone > 0.3
            ? "rgba(124, 130, 138, 0.46)"
            : "rgba(104, 110, 118, 0.36)";
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  }, 707);

  cachedBank = {
    canvases: { stripeWhite, sprayPrimer },
  };
  return cachedBank;
}

function getPattern(ctx: CanvasRenderingContext2D, key: CoatingTextureKey): CanvasPattern | null {
  let map = patternCache.get(ctx);
  if (!map) {
    map = {};
    patternCache.set(ctx, map);
  }
  if (key in map) {
    return map[key] ?? null;
  }
  const bank = getCoatingBank();
  const pat = ctx.createPattern(bank.canvases[key], "repeat");
  map[key] = pat;
  return pat;
}

function resolveNormal(
  dx: number,
  dy: number,
  len: number,
  fallbackNormal?: [number, number]
): [number, number] {
  if (len >= 0.4) {
    return [-dy / len, dx / len];
  }
  if (fallbackNormal) {
    const nLen = Math.hypot(fallbackNormal[0], fallbackNormal[1]);
    if (nLen > 1e-4) return [fallbackNormal[0] / nLen, fallbackNormal[1] / nLen];
  }
  return [1, 0];
}

function drawPolygonQuad(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  nx: number,
  ny: number,
  halfW: number
): void {
  ctx.beginPath();
  ctx.moveTo(x0 - nx * halfW, y0 - ny * halfW);
  ctx.lineTo(x0 + nx * halfW, y0 + ny * halfW);
  ctx.lineTo(x1 + nx * halfW, y1 + ny * halfW);
  ctx.lineTo(x1 - nx * halfW, y1 - ny * halfW);
  ctx.closePath();
}

export interface DustStrokeParams {
  toolId: string;
  x0Mm: number;
  y0Mm: number;
  x1Mm: number;
  y1Mm: number;
  pxPerMm: number;
  clipRectsMm?: Array<[number, number, number, number]>;
  /** 이 도구로는 떨어지지 않는 결함 영역(판 mm). 이 안의 픽셀은 건드리지 않는다 */
  protectBoxesMm?: Array<[number, number, number, number]>;
}

/**
 * T2 니들 스케일러 값 (FullbodyTwist brushset_test/tools.js PHYS.needle · MATRIX 'n' 열에서 옮김).
 * 바늘 Ø3 mm × 19개, 4000 bpm (CP7125 사양서). 다발 지름은 toolCatalog(≈ 40 mm 실제 = 판 반지름 2 mm).
 * 재질별 제거 비율·gain은 brushset_test에서도 문서 근거 없는 임시값.
 */
/** 블라스팅 (brushset_test 'blast'): 노즐 패턴 가운데 픽셀이 한 마디(판 약 0.6 mm)에 맞는 평균 알갱이 수 */
const BLAST = { hitsPerCall: 1.1 };

const NEEDLE = {
  /** 한 번 내려칠 때 바늘 19개(접촉 반지름 = 지름 × 0.45)가 다발 원 면적에서 차지하는 비율: 19 × (1.35 / 20)² */
  hitShare: 19 * (1.35 / 20) ** 2,
  /** 타격 간격(판 mm): 4000 bpm(≈ 67 Hz)에 팔 속도 약 100 mm/s → 실제 1.5 mm = 판 0.15 mm */
  strikeEveryPlateMm: 0.15,
  maxStrikesPerCall: 80,
  /** 한 번 맞을 때 깨져 나가는 조각 크기(작업층 px, 4 px = 판 1 mm = 실제 약 10 mm) */
  chipPx: 3,
  /** brushset_test 바늘 하나의 세기(임시) */
  gain: 0.45,
  /** 재질별 제거 비율 (brushset_test MATRIX: 녹·스케일 0.8 문서 근거, 슬래그 0.7 · 도막 0.6 임시) */
  remove: { rust: 0.8, slag: 0.7, paint: 0.6 },
};

export function isSubtractiveTool(toolId: string): boolean {
  return (
    toolId === "01_needle_scaler" ||
    toolId === "02_disc_grinder" ||
    toolId === "03_power_wire_brush" ||
    toolId === "04_blasting_nozzle"
  );
}

function insideClipPx(
  px: number,
  py: number,
  clipPx: Array<[number, number, number, number]>
): boolean {
  for (let i = 0; i < clipPx.length; i++) {
    const r = clipPx[i];
    if (px >= r[0] && px <= r[2] && py >= r[1] && py <= r[3]) return true;
  }
  return false;
}

/**
 * Physically scrapes/strips surface contamination & coatings on real pixels from `baseSurface`
 * and `ctx` (the work layer), revealing authentic underlying bare steel + tool-specific micro-finish
 * instead of painting opaque flat marker lines on top.
 */
function applySubtractiveAbrasion(
  ctx: CanvasRenderingContext2D,
  toolId: string,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  pxPerMm: number,
  baseSurface: BaseSurfaceData | null | undefined,
  clipRectsMm: Array<[number, number, number, number]> | undefined,
  protectBoxesMm?: Array<[number, number, number, number]>,
  grindRim?: SurfaceStrokeParams["grindRim"],
  maskBoxesMm?: Array<[number, number, number, number]>
): void {
  const cw = ctx.canvas.width;
  const ch = ctx.canvas.height;
  const basePxPerPlateMm = cw / 300;
  const protectPx = protectBoxesMm && protectBoxesMm.length
    ? protectBoxesMm.map(([a, b, c, e]) => [a * basePxPerPlateMm, b * basePxPerPlateMm, c * basePxPerPlateMm, e * basePxPerPlateMm])
    : null;

  // 그라인더로 이미 도막·녹이 다 벗겨진(강판이 드러난) 자리는 니들·와이어 브러시가 더 떼어낼 것이 없어 그대로 둔다
  const grind =
    baseSurface &&
    (toolId === "01_needle_scaler" || toolId === "03_power_wire_brush") &&
    baseSurface.width === cw &&
    baseSurface.height === ch
      ? grindStates.get(baseSurface) ?? null
      : null;
  const maskPx = maskBoxesMm && maskBoxesMm.length
    ? maskBoxesMm.map(([a, b, c, e]) => [a * basePxPerPlateMm, b * basePxPerPlateMm, c * basePxPerPlateMm, e * basePxPerPlateMm])
    : null;
  // 닿는 반지름: 실제 공구 크기 기준 판 mm (보기 배율과 상관없음). 그라인더는 아래 날 호로 따로 정한다
  let radiusPx = 10 * pxPerMm;
  if (toolId === "02_disc_grinder") radiusPx = 11.2 * pxPerMm;
  else if (TOOL_CONTACT_R_PLATE_MM[toolId]) radiusPx = TOOL_CONTACT_R_PLATE_MM[toolId] * basePxPerPlateMm;
  // 기울인 그라인더: 닿는 자리는 원판 가장자리의 짧은 호. 원판 중심은 닿는 점에서 dir 반대쪽으로 반지름만큼
  const rim = toolId === "02_disc_grinder" && grindRim ? grindRim : null;
  const rimDx = rim ? rim.dir[0] : 0, rimDy = rim ? rim.dir[1] : 0;
  const rimR = rim ? rim.discRadiusMm * pxPerMm : 0;
  const rimHalfLen = RIM_HALF_LEN_MM * pxPerMm, rimHalfW = RIM_HALF_WIDTH_MM * pxPerMm;
  if (rim) radiusPx = rimHalfLen + rimHalfW;
  // 블라스트: 진행 방향으로 길쭉한 원뿔 타원 (가로 반지름 = radiusPx, 진행 방향은 그보다 길다)
  const isBlast = toolId === "04_blasting_nozzle";
  const blastAlongScale = isBlast ? BLAST_CONE.halfAcrossPlateMm / BLAST_CONE.halfAlongPlateMm : 1;
  if (isBlast) radiusPx = BLAST_CONE.halfAcrossPlateMm * basePxPerPlateMm;

  const pad = Math.ceil(radiusPx / blastAlongScale + 2);
  const rx0 = Math.max(0, Math.floor(Math.min(x0, x1) - pad));
  const ry0 = Math.max(0, Math.floor(Math.min(y0, y1) - pad));
  const rx1 = Math.min(cw - 1, Math.ceil(Math.max(x0, x1) + pad));
  const ry1 = Math.min(ch - 1, Math.ceil(Math.max(y0, y1) + pad));
  const rw = rx1 - rx0 + 1;
  const rh = ry1 - ry0 + 1;
  if (rw <= 0 || rh <= 0) return;

  const clipPx =
    clipRectsMm && clipRectsMm.length > 0
      ? clipRectsMm.map(
          ([cx0, cy0, cx1, cy1]): [number, number, number, number] => [
            cx0 * basePxPerPlateMm,
            cy0 * basePxPerPlateMm,
            cx1 * basePxPerPlateMm,
            cy1 * basePxPerPlateMm,
          ]
        )
      : null;

  const imgData = ctx.getImageData(rx0, ry0, rw, rh);
  const out = imgData.data;

  const hasBase = Boolean(baseSurface && baseSurface.width === cw && baseSurface.height === ch);
  const beadMask = hasBase ? baseSurface!.beadMask ?? null : null;
  const baseData = hasBase ? baseSurface!.data : null;
  const [sR, sG, sB] = baseSurface?.steelRgb ?? [139, 131, 123];
  const steelLum = 0.299 * sR + 0.587 * sG + 0.114 * sB;

  const segDx = x1 - x0;
  const segDy = y1 - y0;
  const segLenSq = segDx * segDx + segDy * segDy;
  const segLen = Math.sqrt(segLenSq);
  const tx = segLen > 0.25 ? segDx / segLen : 1;
  const ty = segLen > 0.25 ? segDy / segLen : 0;
  const nx = -ty;
  const ny = tx;

  const invRadius = 1 / Math.max(1, radiusPx);

  // 니들(T2) 타격 수: 이번 마디 동안 다발이 몇 번 내려치나 (brushset_test 방식: 타격마다 바늘 위치를 다발 안에서 새로 뽑는다)
  // 한 픽셀이 이번 마디에 바늘에 맞는 평균 횟수 (타격 수 × 바늘 19개가 다발 면적에서 차지하는 비율)
  let needleLambda = 0;
  if (toolId === "01_needle_scaler") {
    const segPlateMm = segLen / basePxPerPlateMm;
    const strikes = Math.max(1, Math.min(NEEDLE.maxStrikesPerCall, Math.round(segPlateMm / NEEDLE.strikeEveryPlateMm)));
    needleLambda = strikes * NEEDLE.hitShare;
  }
  const needleExpL = Math.exp(-needleLambda);
  // 이번 마디의 무작위 칸 어긋남: 깨져 나가는 조각 자리가 마디마다 달라진다
  const needleSeedX = (Math.random() * 4096) | 0, needleSeedY = (Math.random() * 4096) | 0;
  const needleOffX = Math.random() * NEEDLE.chipPx, needleOffY = Math.random() * NEEDLE.chipPx;

  for (let ly = 0; ly < rh; ly++) {
    const py = ry0 + ly;
    const rowOff = ly * rw;
    const baseRowOff = py * cw;
    for (let lx = 0; lx < rw; lx++) {
      const px = rx0 + lx;
      if (clipPx && !insideClipPx(px, py, clipPx)) continue;

      let t = 0;
      if (segLenSq > 0.01) {
        t = ((px - x0) * segDx + (py - y0) * segDy) / segLenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
      }
      const projX = x0 + segDx * t;
      const projY = y0 + segDy * t;
      const ox = px - projX;
      const oy = py - projY;
      // 블라스트 타원: 진행 방향 성분을 줄여서 재면 진행 방향으로 길쭉한 타원 안쪽만 남는다
      const dist = isBlast
        ? Math.hypot(ox * nx + oy * ny, (ox * tx + oy * ty) * blastAlongScale)
        : Math.hypot(ox, oy);
      if (dist > radiusPx) continue;

      const normDist = dist * invRadius;
      const off = (rowOff + lx) * 4;

      let bR = sR;
      let bG = sG;
      let bB = sB;
      if (baseData) {
        const bOff = (baseRowOff + px) * 4;
        bR = baseData[bOff];
        bG = baseData[bOff + 1];
        bB = baseData[bOff + 2];
      }

      if (maskPx) {
        let masked = false;
        for (const q of maskPx) if (px >= q[0] && px <= q[2] && py >= q[1] && py <= q[3]) { masked = true; break; }
        if (masked) continue;
      }
      if (grind) {
        const gi = py * cw + px;
        if (grind.removed[gi] > 0 && grind.removed[gi] >= grind.coat[gi] * 0.8) continue;
      }
      if (protectPx) {
        // 이 도구로 안 떨어지는 결함: 상자 안에서도 결함 자체(바탕 강판과 색이 다른 픽셀)만 그대로 둔다
        let prot = false;
        for (const q of protectPx) if (px >= q[0] && px <= q[2] && py >= q[1] && py <= q[3]) { prot = true; break; }
        if (prot) {
          const bl = 0.299 * bR + 0.587 * bG + 0.114 * bB;
          if (Math.abs(bl - steelLum) > 16 || bR - bB > 18) continue;
        }
      }

      const wA = out[off + 3] / 255;
      const curR = wA > 0 ? bR * (1 - wA) + out[off] * wA : bR;
      const curG = wA > 0 ? bG * (1 - wA) + out[off + 1] * wA : bG;
      const curB = wA > 0 ? bB * (1 - wA) + out[off + 2] * wA : bB;

      const curLum = 0.299 * curR + 0.587 * curG + 0.114 * curB;
      const baseLum = 0.299 * bR + 0.587 * bG + 0.114 * bB;

      const isBluePaint = curB - curR > 16 && curB > 55;
      const isRedPaint = curR - curB > 24 && curR - curG > 14 && curR > 85;
      const isWhiteCoat = curR > 184 && curG > 179 && curB > 170;
      const isRust = !isRedPaint && curR - curB > 15 && curR > 68;
      const isDarkSlag = curLum < 96;

      const reliefScale = isDarkSlag || isWhiteCoat || isBluePaint || isRedPaint ? 0.14 : 0.34;
      const relief = Math.max(-18, Math.min(18, (baseLum - steelLum) * reliefScale));

      const h = fastHash(px, py);
      let targR = curR;
      let targG = curG;
      let targB = curB;
      let mix = 0;

      // 표면 상태는 원래 표면(base) 색으로 판단한다. 지금 색으로 판단하면 한 번 벗겨진 곳이
      // 다음 패스에서 맨 강판으로 바뀌어, 깨져 남아야 할 도막까지 계속 벗겨진다.
      const bead = beadMask ? beadMask[baseRowOff + px] / 255 : 0;
      const baseBlue = bB - bR > 16 && bB > 55;
      const baseRed = bR - bB > 24 && bR - bG > 14 && bR > 85;
      const baseWhite = bR > 184 && bG > 179 && bB > 170;
      const isSoundCoat = baseData ? baseBlue || baseRed || baseWhite : isBluePaint || isRedPaint || isWhiteCoat;
      // 비드 단면 기울기 → 위쪽 빛 기준 명암 (비드가 볼록하게 보이도록)
      let beadSlope = 0;
      if (beadMask && bead > 0) {
        const up = py > 2 ? beadMask[(py - 2) * cw + px] : 0;
        const dn = py < ch - 3 ? beadMask[(py + 2) * cw + px] : 0;
        const lf = px > 2 ? beadMask[baseRowOff + px - 2] : 0;
        const rt = px < cw - 3 ? beadMask[baseRowOff + px + 2] : 0;
        beadSlope = ((up - dn) + (lf - rt)) / 255;
      }
      const beadLight = beadSlope * -55 + (bead > 0.15 ? 8 * bead : 0);
      // 들뜬 오염(녹·슬래그): 도막이 아닌 곳에서만. (어두운 남색 도막을 슬래그로 착각하지 않게)
      const isLoose = !isSoundCoat && (isRust || isDarkSlag);
      // 비드 표면 물결(리플): 비드 방향과 직각으로 반복되는 반달 무늬의 명암
      const ripple = bead > 0 ? Math.sin((px + py) * 0.9) * 6 * bead : 0;

      if (toolId === "01_needle_scaler") {
        // 니들 스케일러 (FullbodyTwist brushset_test/tools.js 'needle' 방식을 옮김):
        // 바늘 19개(Ø3 mm, 4000 bpm)는 표면 굴곡에 따라 따로 움직이므로 타격마다 다발 안 아무 데나 떨어진다.
        // 그래서 고정 무늬가 아니라, 이번 마디에 바늘에 맞은 픽셀만 재질별 비율만큼 떨어져 나간다.
        //  · 붉은 녹·들뜬 슬래그: 맞을 때마다 크게 깨져 나감 → 바늘 딤플 찍힌 회색 강판
        //  · 건전한 도막: 맞은 자리만 조각조각 깨짐 (여러 번 지나가야 다 벗겨짐)
        //  · 맨 강판: 색은 그대로, 거친 바늘 자국만
        //  · 용접 비드: 형상은 그대로 (비드 높이는 니들로 줄지 않음)
        // 바늘 끝(실제 Ø3 mm)은 판에서 1 px보다 작지만, 녹·도막은 맞은 자리 둘레가 조각(실제 수 mm)으로 깨져 나간다.
        // 그래서 맞았는지는 조각 칸(NEEDLE.chipPx, 값 노이즈로 모양을 비틂) 단위로 정하고, 칸마다 맞은 횟수를 푸아송으로 뽑는다.
        const wx = px + needleOffX + (valueNoise(px * 0.21 + needleSeedX, py * 0.21) - 0.5) * NEEDLE.chipPx * 1.4;
        const wy = py + needleOffY + (valueNoise(px * 0.21, py * 0.21 + needleSeedY) - 0.5) * NEEDLE.chipPx * 1.4;
        const u = fastHash(Math.floor(wx / NEEDLE.chipPx) + needleSeedX, Math.floor(wy / NEEDLE.chipPx) + needleSeedY);
        let hits = 0;
        for (let pk = needleExpL, cdf = pk; u > cdf && hits < 10; ) { hits++; pk *= needleLambda / hits; cdf += pk; }
        if (hits <= 0) continue; // 이번에는 안 맞음 → 깨진 조각 사이에 도막·녹이 남는다
        const w = (1 - normDist * normDist) * NEEDLE.gain;
        const once = (m: number) => 1 - Math.pow(1 - Math.min(1, m), hits); // 한 번에 m만큼, hits번 맞음
        const pit = (Math.random() - 0.62) * 26; // 바늘 자국: 대부분 눌린(어두운) 점, 가끔 밝게 튄 가장자리
        if (isLoose || isSoundCoat) {
          // 깨져 나간 자리: 딤플 찍힌 회색 강판
          targR = sR * 0.97 + relief + pit;
          targG = sG * 0.97 + relief + pit;
          targB = sB * 0.96 + relief + pit;
          mix = isLoose
            ? once(1.6 * w * (isRust ? NEEDLE.remove.rust : NEEDLE.remove.slag))
            : once(1.6 * w * NEEDLE.remove.paint);
        } else if (bead > 0) continue;
        else {
          // 맨 강판: 결은 그대로 두고 바늘 자국만 (평평한 강판 색으로 덮지 않는다)
          targR = curR + pit;
          targG = curG + pit;
          targB = curB + pit;
          mix = once(0.5 * w);
        }
      } else if (toolId === "02_disc_grinder") {
        // 디스크 그라인더: 회전 방향 원호 긁힘이 남는 밝은 금속면.
        //  · 비드: 덧살이 깎여 평평해짐(비드 명암을 지움), 가장자리에 열변색(밀짚색→푸른색) 띠
        //  · 도막: 중심은 완전히 벗겨지고 가장자리는 도막이 얇아지며 번짐(페더링)
        //  · 맨 강판: 밝은 소용돌이 연마 자국
        const edgeJitter = (fastHash(px >> 1, py >> 1) - 0.5) * 0.14;
        let effNorm = normDist + edgeJitter;
        let discCx = projX + nx * radiusPx * 0.72;
        let discCy = projY + ny * radiusPx * 0.72;
        let grooves: number;
        if (rim) {
          // 원판 중심에서의 거리가 반지름 근처(±반폭)이고, 원주 방향으로 반길이 안인 픽셀만 = 초승달 띠
          discCx = projX - rimDx * rimR;
          discCy = projY - rimDy * rimR;
          const rDisc = Math.hypot(px - discCx, py - discCy);
          const radial = (rDisc - rimR) / rimHalfW;
          const tang = ((px - projX) * -rimDy + (py - projY) * rimDx) / rimHalfLen;
          effNorm = Math.hypot(radial, tang) + edgeJitter;
          if (effNorm > 1.0) continue;
          // 연삭 결: 닿는 자리에서 원판 가장자리를 따라가는 짧은 호(원주 방향, 원판 곡률로 살짝 휨).
          // 판 좌표에 고정된 결이라 공구가 움직여도 번지지 않고, 지나간 자리마다 호가 겹쳐 쌓인다
          const tl = (px - projX) * -rimDy + (py - projY) * rimDx;
          const sAlong = px * rimDx + py * rimDy + (tl * tl) / (2 * rimR);
          grooves = grindScratch(sAlong / (GRIND_SCRATCH_MM * pxPerMm), px, py);
        } else {
          if (effNorm > 1.0) continue;
          // 원판 중심 둘레의 원호 결 (회전 방향)
          const rDisc = Math.hypot(px - discCx, py - discCy);
          grooves = grindScratch(rDisc / (GRIND_SCRATCH_MM * pxPerMm), px, py);
        }
        const falloff = Math.pow(1 - Math.max(0, effNorm), rim ? 0.45 : 0.75);
        // 연삭면은 밝은 은색(무채색에 가깝고 살짝 푸름). 비드는 깎여 평평 → 비드 명암을 거의 지움
        // 그라인더가 지나간 자리 = 녹·프라이머·도장이 하나도 없는 쇠 그 자체 (바탕 색을 따르지 않는다)
        const flatRelief = relief * 0.12 + beadLight * 0.1;
        const mottle = (fastHash(px >> 3, py >> 3) - 0.5) * 6; // 넓은 얼룩: 쇠 면이 완전히 균일하진 않게
        targR = STEEL_GROUND[0] + mottle + flatRelief + grooves;
        targG = STEEL_GROUND[1] + mottle + flatRelief + grooves;
        targB = STEEL_GROUND[2] + mottle + flatRelief + grooves;
        if (bead > 0 && effNorm > 0.72) {
          // 열변색: 바깥쪽일수록 푸른색, 안쪽은 밀짚색
          const tEdge = Math.min(1, (effNorm - 0.72) / 0.28);
          targR += 18 * (1 - tEdge) - 22 * tEdge;
          targG += 6 * (1 - tEdge) - 10 * tEdge;
          targB += -20 * (1 - tEdge) + 24 * tEdge;
        }
        mix = Math.min(1, (effNorm < 0.7 ? 1 : 0.7) * falloff * 1.1);
      } else if (toolId === "03_power_wire_brush") {
        // 와이어 컵 브러시 (FullbodyTwist brushset_test/tools.js 'wire' 방식을 옮김):
        //  · 붉은 녹·흰 녹: 잘 떨어짐 (MATRIX 0.8, 문서 근거) → 문질린 강판, 결이 진행 방향으로 난 줄무늬
        //  · 슬래그 0.25 · 스패터 0.12: 거의 안 떨어짐 (와이어로는 못 뗌 → 니들·그라인더 몫)
        //  · 건전한 도막 0.5: 한 번에 조금씩, 철사가 지나간 줄을 따라 벗겨짐
        //  · 맨 강판: 광이 남 (ABS 2017: 와이어 브러싱은 광택화로 표면을 매끈하게 만들 수 있음)
        //  · 비드: 형상은 그대로, 산화막만 닦임
        const falloff = Math.pow(Math.max(0, 1 - normDist * normDist), 1.35);
        const perp = ox * nx + oy * ny;
        const along = ox * tx + oy * ty;
        // 철사 줄: 진행 방향과 나란한 가는 줄 (brushset_test: floor(v·5) 해시), 판에 고정
        const lane = Math.floor((px * nx + py * ny) * 1.6);
        const streak = (fastHash(lane, 11) - 0.5) * 9;
        void perp; void along;
        // 녹이 떨어진 자리 = 판의 강판 색, 문질린 만큼 조금 밝게 (brushset_test: 색 × (1 + 0.16·연마))
        const beadShade = bead > 0 ? beadLight + ripple : 0;
        if (isSoundCoat) {
          // 도막 위: 철사가 지나간 줄을 따라 조금씩 벗겨짐 (도막 0.5, 한 번에 일부만)
          const onWire = fastHash(lane, 13) > 0.6 ? 1 : 0.2;
          targR = sR * 1.06 + streak; targG = sG * 1.06 + streak; targB = sB * 1.06 + streak;
          mix = 0.08 * onWire * falloff;
        } else if (isLoose) {
          const m = isRust && !isDarkSlag ? 0.8 : 0.25; // 녹 0.8 · 슬래그 0.25 (brushset_test MATRIX)
          targR = sR * 1.06 + streak + relief * 0.5 + beadShade;
          targG = sG * 1.06 + streak + relief * 0.5 + beadShade;
          targB = sB * 1.06 + streak + relief * 0.5 + beadShade;
          mix = Math.min(0.92, 1.15 * m) * falloff;
        } else {
          // 맨 강판·비드: 바탕 결은 그대로, 광이 나서 조금 밝고 줄무늬만
          // (지금 색이 아니라 원래 판 색 기준: 여러 번 지나가도 하얗게 타지 않게)
          targR = Math.min(bR * 1.08, bR + 14) + streak + beadShade * 0.5;
          targG = Math.min(bG * 1.08, bG + 14) + streak + beadShade * 0.5;
          targB = Math.min(bB * 1.08, bB + 14) + streak + beadShade * 0.5;
          mix = (bead > 0 ? 0.45 : 0.35) * falloff;
        }
      } else if (toolId === "04_blasting_nozzle") {
        // 블라스팅 (brushset_test/tools.js 'blast' 방식을 옮김): 노즐 패턴 안에 연마재 알갱이가 가우스 분포로 떨어진다.
        // 이번 마디에 맞은 알갱이 수를 픽셀마다 푸아송으로 뽑고, 맞은 만큼 녹·도막·슬래그가 떨어지고 강판이
        // 밝은 무광 회색(Sa 2.5, brushset_test Bl → 172 회색)으로 하얘진다. 지나갈수록 고르게 하얘짐.
        // 비드 형상은 그대로 남아 그림자가 또렷하다.
        const sig = 1 / 2.2; // 패턴 지름 ≈ 반지름 × 2, 시그마 = 패턴 / 4.5
        const wG = Math.exp(-(normDist * normDist) / (2 * sig * sig));
        const lam = BLAST.hitsPerCall * wG * Math.max(0.6, Math.min(2.5, segLen / (0.6 * basePxPerPlateMm)));
        const u = fastHash(px + needleSeedX, py + needleSeedY);
        let hits = 0;
        for (let pk = Math.exp(-lam), cdf = pk; u > cdf && hits < 12; ) { hits++; pk *= lam / hits; cdf += pk; }
        if (hits <= 0) continue;
        const once = (m: number) => 1 - Math.pow(1 - Math.min(1, m), hits);
        const l = 0.8 + (baseLum / 255) * 0.25;
        const grit = (h - 0.5) * 16 + (fastHash(px >> 1, py >> 1) - 0.5) * 6; // 조도: 알갱이 자국
        const weldRelief = bead > 0 ? beadLight * 1.3 + ripple * 0.6 : Math.max(-8, Math.min(8, (baseLum - steelLum) * 0.12));
        targR = 172 * l + weldRelief + grit;
        targG = 172 * l + weldRelief + grit;
        targB = 170 * l + 2 + weldRelief + grit;
        // 재질별 (brushset_test MATRIX 블라스팅: 녹·도막 1.0, 슬래그 0.6, 맨 강판은 백색화만)
        const m = isSoundCoat ? 0.4 : isLoose ? (isDarkSlag ? 0.6 * 0.4 : 0.5) : 0.14 * 2.2;
        mix = once(m);
      }

      if (mix <= 0.004) continue;

      const outR = clamp255(curR + (targR - curR) * mix);
      const outG = clamp255(curG + (targG - curG) * mix);
      const outB = clamp255(curB + (targB - curB) * mix);

      const newA = Math.min(1, wA + (1 - wA) * Math.min(1, mix * 1.45));
      if (newA <= 0.004) continue;

      if (newA >= 0.995) {
        out[off] = Math.round(outR);
        out[off + 1] = Math.round(outG);
        out[off + 2] = Math.round(outB);
        out[off + 3] = 255;
      } else {
        const invA = 1 / newA;
        out[off] = Math.round(clamp255((outR - bR * (1 - newA)) * invA));
        out[off + 1] = Math.round(clamp255((outG - bG * (1 - newA)) * invA));
        out[off + 2] = Math.round(clamp255((outB - bB * (1 - newA)) * invA));
        out[off + 3] = Math.round(newA * 255);
      }
    }
  }

  ctx.putImageData(imgData, rx0, ry0);
}

/**
 * Manages the loose blasting dust & spent abrasive grit layer (`fullDustCanvas`) above the steel/work layer:
 * - `04_blasting_nozzle` deposits spent abrasive grit + dusty haze along the blast swath
 * - `05_vacuum_air_nozzle` vacuums existing dust away (returns true only if dust was actually picked up)
 */
export function applyDustLayerStroke(
  dustCtx: CanvasRenderingContext2D,
  params: DustStrokeParams
): boolean {
  const { toolId, x0Mm, y0Mm, x1Mm, y1Mm, pxPerMm, clipRectsMm } = params;
  if (toolId !== "04_blasting_nozzle" && toolId !== "05_vacuum_air_nozzle") {
    return false;
  }

  const cw = dustCtx.canvas.width;
  const ch = dustCtx.canvas.height;
  const basePxPerPlateMm = cw / 300;
  const x0 = x0Mm * pxPerMm;
  const y0 = y0Mm * pxPerMm;
  const x1 = x1Mm * pxPerMm;
  const y1 = y1Mm * pxPerMm;

  if (toolId === "04_blasting_nozzle") {
    dustCtx.save();
    if (clipRectsMm && clipRectsMm.length > 0) {
      dustCtx.beginPath();
      for (const [cx0, cy0, cx1, cy1] of clipRectsMm) {
        dustCtx.rect(
          cx0 * basePxPerPlateMm,
          cy0 * basePxPerPlateMm,
          (cx1 - cx0) * basePxPerPlateMm,
          (cy1 - cy0) * basePxPerPlateMm
        );
      }
      dustCtx.clip();
    }

    // Soft translucent dusty haze
    dustCtx.lineCap = "round";
    dustCtx.lineJoin = "round";
    dustCtx.globalAlpha = 0.13;
    dustCtx.strokeStyle = "rgb(154, 141, 126)";
    const blastR = TOOL_CONTACT_R_PLATE_MM["04_blasting_nozzle"] * basePxPerPlateMm;
    dustCtx.lineWidth = blastR * 2;
    dustCtx.beginPath();
    dustCtx.moveTo(x0, y0);
    dustCtx.lineTo(x1, y1);
    dustCtx.stroke();

    // Deterministic scattered spent garnet/steel grit specks sitting on top of freshly blasted steel
    const segLenMm = Math.hypot(x1Mm - x0Mm, y1Mm - y0Mm);
    const steps = Math.max(1, Math.ceil(segLenMm / 2.5));
    const halfSpreadPx = blastR * 1.1;
    const gritColors = ["#6e5f50", "#9c8d7d", "#4f463e"];

    for (let s = 0; s <= steps; s++) {
      const t = steps === 0 ? 0 : s / steps;
      const mx = x0 + (x1 - x0) * t;
      const my = y0 + (y1 - y0) * t;
      for (let k = 0; k < 10; k++) {
        const sx = Math.round(mx * 13.7 + my * 7.3 + k * 29);
        const sy = Math.round(my * 11.1 + mx * 5.9 + k * 41);
        const h1 = fastHash(sx, sy);
        const h2 = fastHash(sx + 17, sy + 31);
        const h3 = fastHash(sx + 53, sy + 71);
        const ang = h1 * Math.PI * 2;
        const r = Math.sqrt(h2) * halfSpreadPx;
        const gx = mx + Math.cos(ang) * r;
        const gy = my + Math.sin(ang) * r;
        const rad = 0.7 + h3 * 1.0;
        dustCtx.globalAlpha = 0.42 + h3 * 0.34;
        dustCtx.fillStyle = gritColors[(k + Math.floor(h1 * 3)) % gritColors.length];
        dustCtx.beginPath();
        dustCtx.arc(gx, gy, rad, 0, Math.PI * 2);
        dustCtx.fill();
      }
    }

    dustCtx.restore();
    return true;
  }

  // 05_vacuum_air_nozzle: inspect whether loose dust actually exists within 22 mm nozzle skirt radius
  const radiusPx = TOOL_CONTACT_R_PLATE_MM["05_vacuum_air_nozzle"] * basePxPerPlateMm;
  const pad = Math.ceil(radiusPx + 2);
  const rx0 = Math.max(0, Math.floor(Math.min(x0, x1) - pad));
  const ry0 = Math.max(0, Math.floor(Math.min(y0, y1) - pad));
  const rx1 = Math.min(cw - 1, Math.ceil(Math.max(x0, x1) + pad));
  const ry1 = Math.min(ch - 1, Math.ceil(Math.max(y0, y1) + pad));
  const rw = rx1 - rx0 + 1;
  const rh = ry1 - ry0 + 1;
  if (rw <= 0 || rh <= 0) return false;

  const data = dustCtx.getImageData(rx0, ry0, rw, rh).data;
  const segDx = x1 - x0;
  const segDy = y1 - y0;
  const segLenSq = segDx * segDx + segDy * segDy;
  const rSq = radiusPx * radiusPx;
  let foundDust = false;

  for (let ly = 0; ly < rh && !foundDust; ly += 2) {
    const py = ry0 + ly;
    const rowOff = ly * rw;
    for (let lx = 0; lx < rw; lx += 2) {
      const a = data[(rowOff + lx) * 4 + 3];
      if (a <= 8) continue;
      const px = rx0 + lx;
      let t = 0;
      if (segLenSq > 0.01) {
        t = ((px - x0) * segDx + (py - y0) * segDy) / segLenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
      }
      const dx = px - (x0 + segDx * t);
      const dy = py - (y0 + segDy * t);
      if (dx * dx + dy * dy <= rSq) {
        foundDust = true;
        break;
      }
    }
  }

  if (!foundDust) return false;

  dustCtx.save();
  if (clipRectsMm && clipRectsMm.length > 0) {
    dustCtx.beginPath();
    for (const [cx0, cy0, cx1, cy1] of clipRectsMm) {
      dustCtx.rect(
        cx0 * basePxPerPlateMm,
        cy0 * basePxPerPlateMm,
        (cx1 - cx0) * basePxPerPlateMm,
        (cy1 - cy0) * basePxPerPlateMm
      );
    }
    dustCtx.clip();
  }
  dustCtx.globalCompositeOperation = "destination-out";
  dustCtx.lineCap = "round";
  dustCtx.lineJoin = "round";

  dustCtx.globalAlpha = 0.55;
  dustCtx.strokeStyle = "#000000";
  dustCtx.lineWidth = radiusPx * 2.3;
  dustCtx.beginPath();
  dustCtx.moveTo(x0, y0);
  dustCtx.lineTo(x1, y1);
  dustCtx.stroke();

  dustCtx.globalAlpha = 1.0;
  dustCtx.lineWidth = radiusPx * 1.75;
  dustCtx.beginPath();
  dustCtx.moveTo(x0, y0);
  dustCtx.lineTo(x1, y1);
  dustCtx.stroke();

  dustCtx.restore();
  return true;
}

/**
 * 도막 올리기 (T7 스트라이프 롤러, T8 에어리스 스프레이) — 도막 두께(DFT, μm) 기반.
 *
 * 픽셀마다 건조 도막 두께를 쌓고, 보이는 색은 두께로 정한다:
 *  - 얇으면 은폐가 덜 돼 바탕(강판·프라이머)이 비친다: 은폐율 = 1 - exp(-두께 / HIDE_UM)
 *  - 규격(NDFT) 근처면 도료 색으로 꽉 덮인다
 *  - 규격 2배를 넘는 과도막은 조금 짙어지고 광택·흘러내림(sag) 결이 생긴다
 * 롤러 자국 가장자리의 도료 턱(tram line)도 실제로 두께가 더 두꺼운 것으로 표현한다.
 * 한 번 지나가는 동안 같은 자리는 한 번만 받는다(마디 이음매·코너 안쪽 중복 없음). 다음 줄·다시 칠하기는 쌓인다.
 * 다른 공구가 도막을 갈아 내면(작업층 픽셀이 바뀌면) 그 자리 두께는 0부터 다시 센다.
 */
/** 공칭 건조 도막 두께 (선체 외판 에폭시 계열, PSPC 기준 320 μm) */
export const NDFT_UM = 320;
/** 90/10 규칙의 하한: 어떤 점도 NDFT의 90 % 아래면 안 된다 */
export const DFT_MIN_UM = NDFT_UM * 0.9;
/** 과도막 기준 (NDFT 2배) */
export const DFT_MAX_UM = NDFT_UM * 2;
/** 은폐 길이: 이 두께에서 바탕이 1/e(37 %) 비친다. 160 μm 한 번이면 약 10 %, 320 μm(규격)면 1 % 비침 */
const HIDE_UM = 70;
/** 도료별 색과 한 번 지나갈 때 올라가는 건조 두께. 0번은 비움 */
const COATS: Array<{ rgb: [number, number, number]; passUm: number } | null> = [
  null,
  { rgb: [236, 239, 242], passUm: 110 }, // 1: T7 스트라이프 롤러 (흰 에폭시, 붓·롤러 한 번 ≈ 100–125 μm)
  { rgb: [140, 146, 153], passUm: 160 }, // 2: T8 에어리스 스프레이 (회색 프라이머, 50 % 겹침 한 번 = 160 μm, 2회 = NDFT)
];
const STRIPE_COAT = 1;
const SPRAY_COAT = 2;

/**
 * 플랫 팬(부채꼴) 노즐 분무 단면: 가운데가 가장 두껍고 양 끝으로 갈수록 cos²로 얇아진다.
 * cos²는 반폭(=줄 간격, 50 % 겹침)만큼 옮겨 겹치면 cos² + sin² = 1이라 겹친 자리 두께가 고르게 된다.
 * 미스트(오버스프레이)는 분무 폭 바깥 조금까지만 점으로 날린다.
 */
const SPRAY_MIST_REACH = 1.12;

interface DftMap {
  w: number;
  h: number;
  /** 도막이 처음 올라갈 때의 바탕 색 */
  sub: Uint8ClampedArray;
  /** 마지막으로 이 모듈이 쓴 색 (작업층이 다른 공구로 바뀌었는지 알아보는 데 씀) */
  last: Uint8ClampedArray;
  /** 도료별 두께 μm: [롤러, 스프레이] */
  dft: Float32Array;
  /** 맨 위 도료 번호 */
  top: Uint8Array;
  heat: HTMLCanvasElement | null;
}
const dftMaps = new WeakMap<object, DftMap>();

function dftMapFor(canvas: HTMLCanvasElement | OffscreenCanvas): DftMap {
  const w = canvas.width, h = canvas.height;
  let m = dftMaps.get(canvas);
  if (!m || m.w !== w || m.h !== h) {
    const n = w * h;
    m = { w, h, sub: new Uint8ClampedArray(n * 3), last: new Uint8ClampedArray(n * 3), dft: new Float32Array(n * 2), top: new Uint8Array(n), heat: null };
    dftMaps.set(canvas, m);
  }
  return m;
}

/** 한 번 이어 칠하기(마디가 끊기지 않고 이어지는 동안). 같은 번에는 한 자리에 가장 큰 양만 들어간다 */
interface PassChain {
  id: number;
  toolId: string;
  x: number;
  y: number;
  ux: number;
  uy: number;
  /** 스프레이 부채꼴 축 각도 (rad) */
  axis: number;
  /** 이번 번 시작점 (px). 축을 정하기 전(pending)에는 시작점에서 SPRAY_AXIS_TRUST_PLATE_MM 갈 때까지 칠하지 않는다 */
  sx: number;
  sy: number;
  pending: boolean;
  /** 지나온 경로 길이 (px) */
  dist: number;
  amt: Float32Array;
  stamp: Int32Array;
  at: Float32Array;
}
const passChains = new WeakMap<object, PassChain>();
let passSeq = 1;

function passChainFor(canvas: HTMLCanvasElement | OffscreenCanvas): PassChain {
  const n = canvas.width * canvas.height;
  let c = passChains.get(canvas);
  if (!c || c.amt.length !== n) {
    c = { id: 0, toolId: "", x: NaN, y: NaN, ux: 1, uy: 0, axis: 0, sx: NaN, sy: NaN, pending: true, dist: 0, amt: new Float32Array(n), stamp: new Int32Array(n), at: new Float32Array(n) };
    passChains.set(canvas, c);
  }
  return c;
}

/** 이 마디가 직전 마디에 이어지면 true. 아니면 새 번을 시작한다 */
function joinPass(c: PassChain, toolId: string, x0: number, y0: number): boolean {
  const joined = c.id > 0 && c.toolId === toolId && Math.hypot(x0 - c.x, y0 - c.y) < 1.5;
  if (!joined) {
    c.id = passSeq++;
    c.toolId = toolId;
    c.dist = 0;
  }
  return joined;
}

/** 같은 번에 이미 받은 양을 빼고 이번에 더할 양 (0이면 건너뜀) */
function passIncrement(c: PassChain, gi: number, amount: number, distHere: number, windowPx: number): number {
  const same = c.stamp[gi] === c.id && distHere - c.at[gi] < windowPx;
  const had = same ? c.amt[gi] : 0;
  if (amount <= had) return 0;
  if (!same) c.at[gi] = distHere;
  c.stamp[gi] = c.id;
  c.amt[gi] = amount;
  return amount - had;
}

function heatColor(total: number): [number, number, number, number] {
  if (total <= 0.5) return [0, 0, 0, 0];
  if (total < DFT_MIN_UM) {
    // 미달: 얇을수록 진한 빨강
    const k = 1 - total / DFT_MIN_UM;
    return [239, 68 + Math.round(90 * (1 - k)), 68, 150 + Math.round(70 * k)];
  }
  if (total <= DFT_MAX_UM) return [34, 197, 94, 165];
  return [168, 85, 247, 200];
}

/**
 * 한 픽셀에 도막 두께를 더하고 두께에 맞는 색으로 다시 칠한다.
 * d·i: 작업층 ImageData와 그 픽셀 위치, gi: 판 전체 픽셀 번호, shade: 맨 위 도료의 질감 명암(오렌지필·롤러 스티플·비드 굴곡)
 */
function depositDft(
  m: DftMap,
  d: Uint8ClampedArray,
  i: number,
  gi: number,
  px: number,
  py: number,
  coat: number,
  addUm: number,
  shade: number,
  baseData: Uint8ClampedArray | null,
  heat: { data: Uint8ClampedArray; x: number; y: number; w: number } | null
): void {
  const n3 = gi * 3, k = gi * 2;
  let tot = m.dft[k] + m.dft[k + 1];
  const ours = d[i + 3] === 255 && d[i] === m.last[n3] && d[i + 1] === m.last[n3 + 1] && d[i + 2] === m.last[n3 + 2];
  if (tot > 0 && !ours) {
    m.dft[k] = 0;
    m.dft[k + 1] = 0;
    tot = 0;
  }
  if (tot === 0) {
    // 바탕 = 지금 보이는 색 (바탕 사진 위에 작업층을 합성한 색)
    const wa = d[i + 3] / 255;
    let br = 139, bg = 131, bb = 123;
    if (baseData) { const o = gi * 4; br = baseData[o]; bg = baseData[o + 1]; bb = baseData[o + 2]; }
    m.sub[n3] = br * (1 - wa) + d[i] * wa;
    m.sub[n3 + 1] = bg * (1 - wa) + d[i + 1] * wa;
    m.sub[n3 + 2] = bb * (1 - wa) + d[i + 2] * wa;
  }
  m.dft[k + coat - 1] += addUm;
  m.top[gi] = coat;
  tot += addUm;

  let r = m.sub[n3], g = m.sub[n3 + 1], b = m.sub[n3 + 2];
  const under = coat === STRIPE_COAT ? SPRAY_COAT : STRIPE_COAT;
  const du = m.dft[k + under - 1];
  if (du > 0) {
    const h = 1 - Math.exp(-du / HIDE_UM);
    const u = COATS[under]!.rgb;
    r += (u[0] - r) * h; g += (u[1] - g) * h; b += (u[2] - b) * h;
  }
  const dt = m.dft[k + coat - 1];
  const h = 1 - Math.exp(-dt / HIDE_UM);
  const c = COATS[coat]!.rgb;
  r += (c[0] + shade - r) * h; g += (c[1] + shade - g) * h; b += (c[2] + shade - b) * h;
  if (tot > DFT_MAX_UM) {
    // 과도막: 짙어지고(두꺼운 층의 그늘) 광택 반점과 아래로 흘러내린 결(sag)이 생긴다
    const f = Math.min(1, (tot - DFT_MAX_UM) / DFT_MAX_UM);
    const sag = (valueNoise(px * 0.55 + 9.1, py * 0.045) - 0.5) * 16 * f;
    const gloss = valueNoise(px * 0.21 + 1.7, py * 0.21 + 4.2) > 0.72 ? 14 * f : 0;
    const dark = 1 - 0.13 * f;
    r = r * dark + sag + gloss; g = g * dark + sag + gloss; b = b * dark + sag + gloss;
  }
  d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
  m.last[n3] = d[i]; m.last[n3 + 1] = d[i + 1]; m.last[n3 + 2] = d[i + 2];
  if (heat) {
    const hi = ((py - heat.y) * heat.w + (px - heat.x)) * 4;
    const hc = heatColor(tot);
    heat.data[hi] = hc[0]; heat.data[hi + 1] = hc[1]; heat.data[hi + 2] = hc[2]; heat.data[hi + 3] = hc[3];
  }
}

function heatBegin(m: DftMap, x: number, y: number, w: number, h: number) {
  if (!m.heat) return null;
  const hctx = m.heat.getContext("2d");
  if (!hctx) return null;
  const img = hctx.getImageData(x, y, w, h);
  return { ctx: hctx, img, data: img.data, x, y, w };
}

function beadRelief(beadMask: Uint8Array | Uint8ClampedArray | null, cw: number, ch: number, px: number, py: number): number {
  if (!beadMask) return 0;
  const row = py * cw;
  const bead = beadMask[row + px] / 255;
  if (bead <= 0) return 0;
  const up = py > 2 ? beadMask[(py - 2) * cw + px] : 0;
  const dn = py < ch - 3 ? beadMask[(py + 2) * cw + px] : 0;
  const lf = px > 2 ? beadMask[row + px - 2] : 0;
  const rt = px < cw - 3 ? beadMask[row + px + 2] : 0;
  return Math.max(-14, Math.min(14, ((up - dn) + (lf - rt)) / 255 * -24)) + 4 * bead;
}

/** DFT 색 지도(미달 빨강 · 규격 초록 · 초과 보라)를 켜거나 끈다. 켜면 지도 캔버스(작업층과 같은 크기)를 돌려준다 */
export function setDftHeatmap(canvas: HTMLCanvasElement, on: boolean): HTMLCanvasElement | null {
  const m = dftMapFor(canvas);
  if (!on) { m.heat = null; return null; }
  if (!m.heat) {
    const hc = document.createElement("canvas");
    hc.width = m.w; hc.height = m.h;
    const hctx = hc.getContext("2d")!;
    const img = hctx.createImageData(m.w, m.h);
    const wctx = canvas.getContext("2d");
    const work = wctx ? wctx.getImageData(0, 0, m.w, m.h).data : null;
    for (let gi = 0; gi < m.w * m.h; gi++) {
      let tot = m.dft[gi * 2] + m.dft[gi * 2 + 1];
      if (tot > 0 && work) {
        // 다른 공구가 갈아 낸 자리는 0으로 본다
        const i = gi * 4, n3 = gi * 3;
        if (!(work[i + 3] === 255 && work[i] === m.last[n3] && work[i + 1] === m.last[n3 + 1] && work[i + 2] === m.last[n3 + 2])) tot = 0;
      }
      const c = heatColor(tot);
      img.data.set(c, gi * 4);
    }
    hctx.putImageData(img, 0, 0);
    m.heat = hc;
  }
  return m.heat;
}

/** 판 좌표(mm) 둘레 반지름 rMm 안의 평균 건조 도막 두께 μm (INS-5 DFT 게이지용). 도막이 없으면 0 */
export function sampleDftUm(canvas: HTMLCanvasElement, xMm: number, yMm: number, rMm = 0.8): number {
  const m = dftMaps.get(canvas);
  if (!m) return 0;
  const k = m.w / 300;
  const cx = xMm * k, cy = yMm * k, r = Math.max(0.5, rMm * k);
  let sum = 0, n = 0;
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      if (x < 0 || y < 0 || x >= m.w || y >= m.h || Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > r) continue;
      sum += m.dft[(y * m.w + x) * 2] + m.dft[(y * m.w + x) * 2 + 1];
      n++;
    }
  }
  return n ? sum / n : 0;
}

/** 작업층을 비울 때 같이 부른다 (도막 두께·지도 초기화) */
export function clearDft(canvas: HTMLCanvasElement): void {
  const m = dftMaps.get(canvas);
  if (!m) return;
  m.dft.fill(0);
  m.top.fill(0);
  if (m.heat) m.heat.getContext("2d")?.clearRect(0, 0, m.w, m.h);
}

/**
 * T8 에어리스 스프레이: 플랫 팬 노즐의 분무 자국(가늘고 긴 타원)을 경로를 따라 쓸어 칠한다.
 * - 자국: 폭 = SPRAY_FAN 반폭 × 2 (약 40 cm), 단면 cos² (가운데 두껍고 끝으로 얇게) → 50 % 겹침이면 두께가 고름.
 * - 부채꼴 방향: 진행 방향에 직각. 번을 시작해 8 판mm 간 방향으로 정하고 그 번 안에서는 고정 (앞 8 mm는 칠하지 않음).
 *   (래스터 끝 되돌기에서 작업 칸 밖으로 나간 분무는 공정의 작업 칸 clip이 잘라 낸다)
 * - 한 번 지나가는 동안 같은 자리는 가장 큰 분무량만 받는다(경로상 분무 폭 2배 안쪽 거리).
 */
/** 새 번의 첫 마디가 이보다 길어야 그 진행 방향으로 팬 축을 정한다 (판 mm) */
const SPRAY_AXIS_TRUST_PLATE_MM = 8;

function applySprayFanSweep(
  ctx: CanvasRenderingContext2D,
  x0: number, y0: number, x1: number, y1: number,
  baseSurface: BaseSurfaceData | null | undefined,
  clipRectsMm: Array<[number, number, number, number]> | undefined
): void {
  const cw = ctx.canvas.width, ch = ctx.canvas.height;
  const dx = x1 - x0, dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (len < 0.4) {
    // 한 자리에 머문 분무: 태블릿이 머문 시간마다(DWELL_MS) 제자리 획을 보내면 그 자리에 조금씩 쌓인다
    applySprayDwell(ctx, x1, y1, baseSurface, clipRectsMm);
    return;
  }
  const platePx = cw / 300;
  const halfW = SPRAY_FAN.halfWidthPlateMm * platePx;
  const reach = halfW * SPRAY_MIST_REACH;

  const chain = passChainFor(ctx.canvas);
  // 새 번은 시작점에서 SPRAY_AXIS_TRUST_PLATE_MM 나아간 뒤에 그 방향으로 팬 축을 정하고 칠하기 시작한다.
  // 예전에는 첫 마디(펜이 내려앉으며 옆으로 조금 밀린 1 mm) 방향으로 바로 축을 정해, 획 끝마다 40 cm 부채꼴이
  // 엉뚱한 방향으로 쓸려 흰 띠·빨강까지 가시처럼 뻗었음 (2026-12-21 외판 실물 5차)
  if (!joinPass(chain, "07_airless_spray_gun", x0, y0)) {
    chain.sx = x0;
    chain.sy = y0;
    chain.pending = true;
  }
  if (chain.pending) {
    const gx = x1 - chain.sx, gy = y1 - chain.sy;
    chain.x = x1;
    chain.y = y1;
    if (Math.hypot(gx, gy) < SPRAY_AXIS_TRUST_PLATE_MM * platePx) {
      chain.dist += len;
      return;
    }
    chain.axis = Math.atan2(gy, gx) + Math.PI / 2;
    chain.pending = false;
    // 기다린 앞부분(시작점 → 지금)을 정한 축으로 한 번에 칠한다 (띠 가장자리 쪽이 비지 않게)
    chain.x = chain.sx;
    chain.y = chain.sy;
    chain.dist = 0;
    applySprayFanSweep(ctx, chain.sx, chain.sy, x1, y1, baseSurface, clipRectsMm);
    return;
  }
  const distHere = chain.dist;
  chain.dist += len;
  const samePassPx = reach * 2;
  // 축: 한 번 안에서는 고정. 손목을 지나간 거리만큼 돌리던 것(1 판mm당 3°)은 실물 펜의 작은 흔들림·획 끝 굽음에도
  // 40 cm 부채꼴 끝이 와이퍼처럼 쓸려 흰 띠·빨강까지 쐐기 모양으로 칠했음 (2026-12-21 외판 실물 5차).
  // 래스터 되돌기(180°)는 축이 그대로라 고정해도 같다
  const a0 = chain.axis, a1 = chain.axis;
  chain.axis = a1;
  chain.x = x1;
  chain.y = y1;

  const minX = Math.max(0, Math.floor(Math.min(x0, x1) - reach - 2));
  const maxX = Math.min(cw - 1, Math.ceil(Math.max(x0, x1) + reach + 2));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1) - reach - 2));
  const maxY = Math.min(ch - 1, Math.ceil(Math.max(y0, y1) + reach + 2));
  if (maxX < minX || maxY < minY) return;
  const bw = maxX - minX + 1, bh = maxY - minY + 1;
  const img = ctx.getImageData(minX, minY, bw, bh);
  const d = img.data;
  const clips = clipRectsMm && clipRectsMm.length ? clipRectsMm.map(([a, b, c, e]) => [a * platePx, b * platePx, c * platePx, e * platePx]) : null;
  const hasBase = Boolean(baseSurface && baseSurface.width === cw && baseSurface.height === ch);
  const beadMask = hasBase ? baseSurface!.beadMask ?? null : null;
  const baseData = hasBase ? baseSurface!.data : null;
  const m = dftMapFor(ctx.canvas);
  const heat = heatBegin(m, minX, minY, bw, bh);

  // 이 마디에서 각 픽셀이 받는 분무량(최대값)을 먼저 모은다: 얇은 타원을 촘촘히 옮겨 찍는다
  const segAmt = new Float32Array(bw * bh);
  // 찍는 간격: 진행 방향·회전 끝 모두 0.5 px 이하 (빈틈 없이). 실제 두께(몇 cm → 판 0.3 mm)는 1 px보다 얇아 선으로 찍는다
  const nStamp = Math.max(1, Math.ceil(len / 0.5));
  const steps = Math.ceil(reach / 0.5);
  for (let k = 0; k <= nStamp; k++) {
    const f = k / nStamp;
    const cx = x0 + dx * f, cy = y0 + dy * f;
    const ang = a0 + (a1 - a0) * f;
    const bx = Math.cos(ang), by = Math.sin(ang); // 팬 축
    for (let j = -steps; j <= steps; j++) {
      const sv = (j / steps) * reach;
      const as = Math.abs(sv) / halfW;
      const px = Math.round(cx + bx * sv - 0.5);
      const py = Math.round(cy + by * sv - 0.5);
      if (px < minX || px > maxX || py < minY || py > maxY) continue;
      let prof = as < 1 ? Math.cos(as * (Math.PI / 2)) ** 2 : 0;
      if (as > 0.8 && as < SPRAY_MIST_REACH) {
        // 미스트(오버스프레이): 분무 폭 끝 근처 작은 방울 점
        const hm = fastHash(px * 3 + 11, py * 5 + 7);
        const dens = 0.07 * (1 - (as - 0.8) / (SPRAY_MIST_REACH - 0.8));
        if (hm < dens) prof = Math.max(prof, 0.2 + hm * 2);
      }
      if (prof <= 0) continue;
      const li = (py - minY) * bw + (px - minX);
      if (prof > segAmt[li]) segAmt[li] = prof;
    }
  }

  for (let py = minY; py <= maxY; py++) {
    for (let px = minX; px <= maxX; px++) {
      const li = (py - minY) * bw + (px - minX);
      const prof = segAmt[li];
      if (prof <= 0) continue;
      if (clips) {
        let inside = false;
        for (const c of clips) if (px >= c[0] && px < c[2] && py >= c[1] && py < c[3]) { inside = true; break; }
        if (!inside) continue;
      }
      // 분무량이 고르지 않은 얼룩 (±6 %, 위치로 정해짐)
      const mottle = 0.94 + 0.12 * valueNoise(px * 0.09, py * 0.09);
      const gi = py * cw + px;
      const inc = passIncrement(chain, gi, prof * mottle, distHere, samePassPx);
      if (inc <= 0) continue;
      const peel = (valueNoise(px * 0.32, py * 0.32) - 0.5) * 6 + (valueNoise(px * 0.06, py * 0.06) - 0.5) * 3;
      const shade = peel + beadRelief(beadMask, cw, ch, px, py);
      depositDft(m, d, li * 4, gi, px, py, SPRAY_COAT, COATS[SPRAY_COAT]!.passUm * inc, shade, baseData, heat);
    }
  }
  ctx.putImageData(img, minX, minY);
  if (heat) heat.ctx.putImageData(heat.img, minX, minY);
}

/** 머문 분무 한 번에 쌓이는 양: 한 번 지나갈 때(passUm)의 이 비율. DWELL_MS 100이면 1초에 한 번 지나간 만큼 */
const SPRAY_DWELL_FRAC = 0.1;

/**
 * T8 스프레이를 움직이지 않고 대고 있을 때: 분무 폭 원 안에 cos² 단면으로 SPRAY_DWELL_FRAC씩 쌓는다.
 * 지나가는 분무와 달리 같은 번 중복 막기(passIncrement)를 거치지 않아, 머문 시간만큼 두꺼워지고 짙어진다.
 */
function applySprayDwell(
  ctx: CanvasRenderingContext2D,
  cx: number, cy: number,
  baseSurface: BaseSurfaceData | null | undefined,
  clipRectsMm: Array<[number, number, number, number]> | undefined
): void {
  const cw = ctx.canvas.width, ch = ctx.canvas.height;
  const platePx = cw / 300;
  const rFan = SPRAY_FAN.halfWidthPlateMm * platePx;
  // 머문 분무도 부채꼴(가늘고 긴 타원) 모양: 축은 직전 번의 팬 축. 예전 원(반지름 = 팬 반폭 20 mm)은 실물 팔이
  // 획 끝에서 잠깐 멈출 때마다 흰 띠를 넘어 빨강까지 칠했음 (2026-12-21 외판 실물 4차)
  const chain = passChainFor(ctx.canvas);
  const ax = chain.axis;
  const ux = Math.cos(ax), uy = Math.sin(ax);
  const rt = Math.max(SPRAY_FAN.halfThickPlateMm * platePx * 3, 2 * platePx);
  // 축을 아직 못 정한 번(내려앉은 채 머묾)은 방향을 모르니 작은 원(반지름 rt)만
  const r = chain.pending ? rt : rFan;
  const minX = Math.max(0, Math.floor(cx - r - 1));
  const maxX = Math.min(cw - 1, Math.ceil(cx + r + 1));
  const minY = Math.max(0, Math.floor(cy - r - 1));
  const maxY = Math.min(ch - 1, Math.ceil(cy + r + 1));
  if (maxX < minX || maxY < minY) return;
  const bw = maxX - minX + 1, bh = maxY - minY + 1;
  const img = ctx.getImageData(minX, minY, bw, bh);
  const d = img.data;
  const clips = clipRectsMm && clipRectsMm.length ? clipRectsMm.map(([a, b, c, e]) => [a * platePx, b * platePx, c * platePx, e * platePx]) : null;
  const hasBase = Boolean(baseSurface && baseSurface.width === cw && baseSurface.height === ch);
  const beadMask = hasBase ? baseSurface!.beadMask ?? null : null;
  const baseData = hasBase ? baseSurface!.data : null;
  const m = dftMapFor(ctx.canvas);
  const heat = heatBegin(m, minX, minY, bw, bh);
  for (let py = minY; py <= maxY; py++) {
    for (let px = minX; px <= maxX; px++) {
      const ddx = px + 0.5 - cx, ddy = py + 0.5 - cy;
      const along = (ddx * ux + ddy * uy) / r, across = (-ddx * uy + ddy * ux) / rt;
      const as = Math.hypot(along, across);
      if (as >= 1) continue;
      if (clips) {
        let inside = false;
        for (const c of clips) if (px >= c[0] && px < c[2] && py >= c[1] && py < c[3]) { inside = true; break; }
        if (!inside) continue;
      }
      const prof = Math.cos(as * (Math.PI / 2)) ** 2 * (0.94 + 0.12 * valueNoise(px * 0.09, py * 0.09));
      const li = (py - minY) * bw + (px - minX);
      const peel = (valueNoise(px * 0.32, py * 0.32) - 0.5) * 6 + (valueNoise(px * 0.06, py * 0.06) - 0.5) * 3;
      const shade = peel + beadRelief(beadMask, cw, ch, px, py);
      depositDft(m, d, li * 4, py * cw + px, px, py, SPRAY_COAT, COATS[SPRAY_COAT]!.passUm * SPRAY_DWELL_FRAC * prof, shade, baseData, heat);
    }
  }
  ctx.putImageData(img, minX, minY);
  if (heat) heat.ctx.putImageData(heat.img, minX, minY);
}

/**
 * T7 스트라이프 롤러: 커버 폭만큼 한 번에 고르게 칠한다(한 번 ≈ 110 μm). 커버 양 끝 도료 턱(tram line)은 더 두껍다.
 * 띠의 가로 방향은 이 마디의 진행 방향에 직각(공구 축이 늦게 따라오는 값을 쓰면 가장자리가 톱니처럼 된다).
 * 꺾인 자리는 이음점 둘레 부채꼴까지 칠해 바깥쪽 쐐기 빈틈이 없다. 멈춰 누르면 바닥에 눌린 접촉 띠만 칠해진다.
 */
function applyCoatingDeposit(
  ctx: CanvasRenderingContext2D,
  toolId: string,
  x0: number, y0: number, x1: number, y1: number,
  bx: number, by: number,
  baseSurface: BaseSurfaceData | null | undefined,
  clipRectsMm: Array<[number, number, number, number]> | undefined
): void {
  const cw = ctx.canvas.width, ch = ctx.canvas.height;
  const segDx = x1 - x0, segDy = y1 - y0;
  const segLen = Math.hypot(segDx, segDy);
  const moving = segLen >= 0.4;
  if (moving) { bx = -segDy / segLen; by = segDx / segLen; }
  const platePx = cw / 300;
  const halfW = TOOL_CONTACT_R_PLATE_MM[toolId] * platePx;
  const halfT = 2.6 * platePx;
  const ux = moving ? segDx / segLen : -by;
  const uy = moving ? segDy / segLen : bx;
  // 칠하는 영역: p = a + t*u + s*b  (t: 0..len, s: -halfW..halfW)
  const ax = moving ? x0 : x1 - ux * halfT;
  const ay = moving ? y0 : y1 - uy * halfT;
  const tLen = moving ? segLen : halfT * 2;
  const det = ux * by - uy * bx;
  if (Math.abs(det) < 1e-3) return;
  const pad = halfW + 2;
  const minX = Math.max(0, Math.floor(Math.min(ax, ax + ux * tLen) - pad));
  const maxX = Math.min(cw - 1, Math.ceil(Math.max(ax, ax + ux * tLen) + pad));
  const minY = Math.max(0, Math.floor(Math.min(ay, ay + uy * tLen) - pad));
  const maxY = Math.min(ch - 1, Math.ceil(Math.max(ay, ay + uy * tLen) + pad));
  if (maxX < minX || maxY < minY) return;
  const bw = maxX - minX + 1, bh = maxY - minY + 1;
  const img = ctx.getImageData(minX, minY, bw, bh);
  const d = img.data;
  const clips = clipRectsMm && clipRectsMm.length ? clipRectsMm.map(([a, b, c, e]) => [a * platePx, b * platePx, c * platePx, e * platePx]) : null;
  const hasBase = Boolean(baseSurface && baseSurface.width === cw && baseSurface.height === ch);
  const beadMask = hasBase ? baseSurface!.beadMask ?? null : null;
  const baseData = hasBase ? baseSurface!.data : null;
  const m = dftMapFor(ctx.canvas);
  const heat = heatBegin(m, minX, minY, bw, bh);
  // 커버 끝 도료 턱의 폭 (판 mm 0.6)
  const ridgePx = 0.6 * platePx;

  // 직전 마디와 이어지면(끝점 1.5 px 안) 꺾인 자리 부채꼴도 칠한다
  const chain = passChainFor(ctx.canvas);
  const joined = joinPass(chain, toolId, x0, y0);
  let joint: { pux: number; puy: number } | null = null;
  if (moving && joined && chain.ux * ux + chain.uy * uy < 0.99995) joint = { pux: chain.ux, puy: chain.uy };
  const distHere = chain.dist;
  chain.dist += segLen;
  if (moving) { chain.ux = ux; chain.uy = uy; }
  chain.x = x1;
  chain.y = y1;
  const samePassPx = (halfW + halfT) * 2;

  for (let py = minY; py <= maxY; py++) {
    for (let px = minX; px <= maxX; px++) {
      const rx = px + 0.5 - ax, ry = py + 0.5 - ay;
      const t = (rx * by - ry * bx) / det;
      const s = (ux * ry - uy * rx) / det;
      // 마디 앞뒤 끝을 1 px씩 겹쳐 꽉 칠한다(같은 번 중복은 passIncrement가 막는다)
      const covT = moving ? (t >= -1 && t <= tLen + 1 ? 1 : 0) : Math.min(1, Math.max(0, t + 0.5), Math.max(0, tLen - t + 0.5));
      let cov = Math.min(1, Math.max(0, halfW - Math.abs(s) + 0.5)) * covT;
      let sEff = s;
      if (joint && cov < 1) {
        // 꺾인 자리 부채꼴: 직전 마디 끝보다 앞이고 이번 마디 시작보다 뒤인 이음점 둘레
        const jx = px + 0.5 - x0, jy = py + 0.5 - y0;
        if (jx * joint.pux + jy * joint.puy >= -0.5 && jx * ux + jy * uy <= 0.5) {
          const r = Math.hypot(jx, jy);
          const wc = Math.min(1, Math.max(0, halfW - r + 0.5));
          if (wc > cov) { cov = wc; sEff = (jx * bx + jy * by >= 0 ? 1 : -1) * r; }
        }
      }
      if (cov <= 0) continue;
      if (clips) {
        let inside = false;
        for (const c of clips) if (px >= c[0] && px < c[2] && py >= c[1] && py < c[3]) { inside = true; break; }
        if (!inside) continue;
      }
      // 커버 양 끝에 밀려 나온 도료 턱: 두께 +45 %
      const edgeIn = halfW - Math.abs(sEff);
      const ridge = edgeIn < ridgePx ? 1 - Math.max(0, edgeIn) / ridgePx : 0;
      // 커버 털(nap)이 찍은 스티플: 두께 ±8 %
      const nap = 1 + (valueNoise(px * 0.85 + 3.1, py * 0.85 + 7.7) - 0.5) * 0.16;
      const gi = py * cw + px;
      const inc = passIncrement(chain, gi, cov * nap * (1 + 0.45 * ridge), distHere, samePassPx);
      if (inc <= 0) continue;
      const stipple = (valueNoise(px * 0.85 + 3.1, py * 0.85 + 7.7) - 0.5) * 7 + (fastHash(px, py) - 0.5) * 3;
      const peel = (valueNoise(px * 0.32, py * 0.32) - 0.5) * 4 + (valueNoise(px * 0.06, py * 0.06) - 0.5) * 3;
      const shade = peel * 0.6 + beadRelief(beadMask, cw, ch, px, py) * 0.8 + stipple + (ridge > 0 ? (sEff > 0 ? -5 : 3) * ridge : 0);
      depositDft(m, d, ((py - minY) * bw + (px - minX)) * 4, gi, px, py, STRIPE_COAT, COATS[STRIPE_COAT]!.passUm * inc, shade, baseData, heat);
    }
  }
  ctx.putImageData(img, minX, minY);
  if (heat) heat.ctx.putImageData(heat.img, minX, minY);
}

/**
 * Renders tool-specific physical surface effects onto a 0..300 x 0..200 mm work canvas:
 * - T2~T5 (니들·그라인더·와이어·블라스트): true subtractive scraping/abrasion on underlying pixels
 * - T6 진공: zero direct impact on steel/paint (strictly vacuums blasting dust layer via applyDustLayerStroke)
 * - T7·T8 (롤러·스프레이): additive marine coating deposition (white stripe epoxy & grey anti-corrosive primer)
 */
void getPattern; void drawPolygonQuad;

export function applyToolSurfaceStroke(
  ctx: CanvasRenderingContext2D,
  params: SurfaceStrokeParams
): void {
  if (params.toolId === "05_vacuum_air_nozzle" || params.toolId === "08_multi_inspector") {
    return;
  }
  const {
    toolId,
    x0Mm,
    y0Mm,
    x1Mm,
    y1Mm,
    pxPerMm,
    fallbackNormal,
    exactNormal,
    baseSurface,
    clipRectsMm,
    protectBoxesMm,
  } = params;
  const x0 = x0Mm * pxPerMm;
  const y0 = y0Mm * pxPerMm;
  const x1 = x1Mm * pxPerMm;
  const y1 = y1Mm * pxPerMm;

  // 용제 와이퍼: 판 색은 바꾸지 않는다 (기름은 결함 레이어에서 닦여 나간다).
  // 새 천이 닿지 않으면(천·용제 부족) 닦이지 않고 쓰던 천의 기름이 얇게 번진 줄이 남는다.
  if (toolId === WIPER_TOOL_ID) {
    const eff = wipeEfficacy();
    const len = Math.hypot(x1 - x0, y1 - y0);
    if (eff < 0.95 && len > 0.4) {
      ctx.save();
      ctx.globalAlpha = Math.min(0.2, (1 - eff) * 0.07);
      ctx.strokeStyle = "rgb(58, 46, 30)";
      ctx.lineWidth = 16 * pxPerMm;
      ctx.lineCap = "butt";
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      ctx.restore();
    }
    return;
  }

  // 니들 스케일러(T2): 결함 레이어의 슬래그는 DefectPipeline이 떼어 내고, 판 그림은 아래 applySubtractiveAbrasion이
  // 바늘 타격 효과를 그린다: 붉은 녹·슬래그(판 사진에 찍힌 것)는 깨져 나가 딤플 찍힌 강판,
  // 건전한 도막은 조각조각 깨짐, 맨 강판은 바늘 자국만. 이 도구로 안 떨어지는 결함(스패터 등)은 보호 상자로 지킨다.

  // 그라인더: 깊이 지도 방식 (판 이미지 정보가 있을 때)
  if (toolId === "02_disc_grinder" && baseSurface && baseSurface.width === ctx.canvas.width && baseSurface.height === ctx.canvas.height) {
    applyGrinderDepthStroke(ctx, x0, y0, x1, y1, pxPerMm, baseSurface, params);
    return;
  }
  if (isSubtractiveTool(toolId)) {
    applySubtractiveAbrasion(ctx, toolId, x0, y0, x1, y1, pxPerMm, baseSurface, clipRectsMm, protectBoxesMm, params.grindRim, params.maskBoxesMm);
    return;
  }

  const dx = x1 - x0;
  const dy = y1 - y0;
  const segLenPx = Math.hypot(dx, dy);
  const [nx, ny] = resolveNormal(dx, dy, segLenPx, fallbackNormal);

  if (toolId === "06_pressure_fed_stripe_brush" || toolId === "07_airless_spray_gun") {
    let bx = nx, by = ny;
    if (toolId === "06_pressure_fed_stripe_brush" && exactNormal) {
      const eLen = Math.hypot(exactNormal[0], exactNormal[1]);
      if (eLen > 1e-4) { bx = exactNormal[0] / eLen; by = exactNormal[1] / eLen; }
    }
    if (toolId === "07_airless_spray_gun") {
      applySprayFanSweep(ctx, x0, y0, x1, y1, baseSurface, clipRectsMm);
    } else {
      applyCoatingDeposit(ctx, toolId, x0, y0, x1, y1, bx, by, baseSurface, clipRectsMm);
    }
    return;
  }

  ctx.save();
  // pen_v41 fallback calibration stroke
  ctx.strokeStyle = "rgba(16, 185, 129, 0.82)";
  ctx.lineWidth = Math.max(2, 4.5 * pxPerMm);
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 깊이 지도 기반 그라인딩
//
// 판 픽셀마다 '깎인 깊이'(실제 mm)를 쌓는다. 같은 자리를 여러 번·천천히·세게 갈수록 깊어지고,
// 깊이에 따라 모양이 바뀐다:
//   깊이 < 도막 두께             도막이 얇아지며 번짐 (덜 깎임)
//   도막 ≤ 깊이 < 도막 + 비드 높이 비드가 깎여 낮아짐 (덧살 평탄화)
//   그보다 깊음                  모재가 패임 (가우징): 패인 깊이로 음영·테두리
// 열도 깊이처럼 쌓여, 한 자리를 오래 갈면 밀짚색 → 푸른색 열변색이 남는다.
// 상태는 판 이미지(BaseSurfaceData)에 붙어 있어, 판이 바뀌면 새로 시작한다. 초기화는 resetSurfaceWork.
// ─────────────────────────────────────────────────────────────────────────────

interface GrindState {
  removed: Float32Array; // 깎인 깊이 mm
  heat: Float32Array; // 쌓인 열 (깎인 양과 같은 단위)
  polish: Float32Array; // 연마도 0..1 (원판이 닿은 시간만큼, brushset_test Pol) → 광택·옅은 열변색
  coat: Float32Array; // 원래 도막·녹·슬래그 두께 mm
  bead: Float32Array; // 원래 비드 높이 mm
}

/** 재질 두께(실제 mm, 추정값) */
const GRIND = {
  coatMm: 0.3, // 도장 도막 (파랑·빨강·흰색)
  looseMm: 0.15, // 녹·들뜬 오염
  slagMm: 0.6, // 어두운 슬래그
  beadMaxMm: 3.2, // 비드 꼭대기 높이 (beadMask 255 = 이 값, detectWeldBeads 의 MASK_FULL_MM 과 같아야 한다)
  ratePerCallMm: 1.4, // 필압 기본값으로 날 한가운데가 한 번 지날 때 깎이는 깊이. B3 경로(가운데 선 한 번 왕복 = 2번)로 비드 2.5 + 도막 0.3 mm 가 평평해지게 (2026-12-15, 예전 0.4 = 7번)
  /**
   * 거의 안 움직이고 한 자리에 댈 때(스패터 점 작업 등)의 한 번 깊이. 비드를 미는 세기(ratePerCallMm)를 그대로 쓰면
   * 스패터 하나 떼려다 비드·모재까지 깊게 팠다. 예전 값(0.4 × 0.25)과 같게 얕게 둔다
   */
  dabRateMm: 0.1,
  /** 한 번 그은 길이가 이보다 짧으면(판 mm) 한 자리에 댄 것으로 본다 */
  dabMoveMm: 0.5,
  basePressure: 0.6, // pressure 기본값 (이 값일 때 rate 그대로)
  gougeShade: 0.9,
  /** 원래 강판 면 아래로 파일 수 있는 최대 깊이(mm) */
  maxGougeMm: 3, // 패임 음영 세기
  /** 모재(강판)는 도막·녹·비드 덧살보다 훨씬 덜 깎인다 (brushset_test: 그라인더는 모재 위 재료만 떼어 냄) */
  baseMetalRate: 0.15,
  /** 한 번 닿을 때 쌓이는 연마도 (날 가운데 기준) */
  polishPerCall: 0.45,
};

const grindStates = new WeakMap<BaseSurfaceData, GrindState>();

/** 마지막으로 가져간 뒤 그라인더가 깎아 낸 양 (깊이 mm × 판 mm²). 불꽃 양을 깎인 양에 맞출 때 쓴다 (brushset_test: 불꽃 수 = 깎인 부피 × 90 + 접촉 시간) */
let grindRemovedAcc = 0;
export function takeGrindRemoved(): number {
  const v = grindRemovedAcc;
  grindRemovedAcc = 0;
  return v;
}

function grindStateOf(base: BaseSurfaceData): GrindState {
  let st = grindStates.get(base);
  if (st) return st;
  const n = base.width * base.height;
  const coat = new Float32Array(n);
  const bead = new Float32Array(n);
  const d = base.data;
  for (let i = 0; i < n; i++) {
    const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const blue = b - r > 16 && b > 55;
    const red = r - b > 24 && r - g > 14 && r > 85;
    const white = r > 184 && g > 179 && b > 170;
    if (blue || red || white) coat[i] = GRIND.coatMm;
    else if (lum < 96) coat[i] = GRIND.slagMm;
    else if (r - b > 15 && r > 68) coat[i] = GRIND.looseMm;
    if (base.beadMask) bead[i] = (base.beadMask[i] / 255) * GRIND.beadMaxMm;
  }
  st = { removed: new Float32Array(n), heat: new Float32Array(n), polish: new Float32Array(n), coat, bead };
  grindStates.set(base, st);
  return st;
}

/** 작업 초기화: 깎인 깊이·열을 비운다 (작업 레이어를 지울 때 같이 부른다) */
export function resetSurfaceWork(base: BaseSurfaceData | null | undefined): void {
  refillWiper(); // 작업을 처음부터 다시: 새 천 롤·새 용제
  if (!base) return;
  const st = grindStates.get(base);
  if (st) {
    st.removed.fill(0);
    st.heat.fill(0);
    st.polish.fill(0);
  }
}

/** 깎인 깊이 조회 (판 mm 좌표, 실제 mm). 결함 제거 판정 등에 쓴다 */
export function grindDepthAt(base: BaseSurfaceData | null | undefined, xMm: number, yMm: number): number {
  if (!base) return 0;
  const st = grindStates.get(base);
  if (!st) return 0;
  const k = base.width / 300;
  const px = Math.max(0, Math.min(base.width - 1, Math.round(xMm * k)));
  const py = Math.max(0, Math.min(base.height - 1, Math.round(yMm * k)));
  return st.removed[py * base.width + px];
}

function inBoxes(px: number, py: number, boxes: number[][] | null): boolean {
  if (!boxes) return false;
  for (const q of boxes) if (px >= q[0] && px <= q[2] && py >= q[1] && py <= q[3]) return true;
  return false;
}

function applyGrinderDepthStroke(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  pxPerMm: number,
  base: BaseSurfaceData,
  params: SurfaceStrokeParams
): void {
  const cw = ctx.canvas.width;
  const ch = ctx.canvas.height;
  const st = grindStateOf(base);
  const k = cw / 300; // 판 mm → 캔버스 px
  const toPx = (b: Array<[number, number, number, number]> | undefined) =>
    b && b.length ? b.map(([a, c, e, f]) => [a * k, c * k, e * k, f * k]) : null;
  const maskPx = toPx(params.maskBoxesMm);
  const clipPx = toPx(params.clipRectsMm);
  const [sR, sG, sB] = base.steelRgb;

  // 닿는 자리 모양: 기울인 원판이면 가장자리 초승달, 아니면 원
  const RIM_LIFT_MM = 0.35; // 날 가장자리(반지름 방향)가 가운데보다 떠 있는 높이
  const rim = params.grindRim;
  const rimDx = rim ? rim.dir[0] : 0, rimDy = rim ? rim.dir[1] : 0;
  const rimR = rim ? rim.discRadiusMm * pxPerMm : 0;
  const halfW = RIM_HALF_WIDTH_MM * pxPerMm;
  // 날 방향 단면: 기울인 원판 가장자리는 닿는 점에서 날 방향으로 t만큼 떨어지면 sinθ·(R − √(R² − t²))만큼 떠 있다 (R = 실제 원판 반지름).
  // 그래서 닿는 점이 주변보다 d만큼 파여 있으면 날이 닿는 길이가 2·√(2Rd/sinθ − (d/sinθ)²)꼴로 늘어난다.
  const tiltRad = ((TOOL_TILT_DEG["02_disc_grinder"]?.deg ?? 20) * Math.PI) / 180;
  const trueR = rimR / Math.cos(tiltRad); // 실제 원판 반지름 (px)
  const rimRiseMm = (tPx: number) => (Math.sin(tiltRad) * (trueR - Math.sqrt(Math.max(0, trueR * trueR - tPx * tPx)))) / k;
  const rimSag = (tPx: number) => rimR - Math.sqrt(Math.max(0, rimR * rimR - tPx * tPx)); // 호가 닿는 점에서 원판 중심 쪽으로 휘는 양 (px)
  const baseHalfLen = RIM_HALF_LEN_MM * pxPerMm;
  // 날 방향으로 t만큼 떨어진 곳의 날 높이(mm): 기본 접촉 길이 안에서는 예전처럼 부드러운 종 모양, 그 밖은 원판 곡률
  const tangLiftMm = (tPx: number) => {
    const n2 = Math.min(1, (tPx * tPx) / (baseHalfLen * baseHalfLen));
    return Math.max(rimRiseMm(tPx), RIM_LIFT_MM * (1 - (1 - n2) * (1 - n2)));
  };
  // 접촉 길이는 고정: 파인 깊이에 따라 늘리던 계산은 뺐다 (2026-12-15). 한 번에 깊게 깎으면(ratePerCallMm 1.4)
  // 매 호출 끝이 파여 다음 호출에서 접촉 길이가 갑자기 늘었다 줄어, 띠에 갈비뼈 같은 초승달이 튀어나왔다
  const halfLen = baseHalfLen;
  const discR = 11.2 * pxPerMm;
  const reach = rim ? Math.hypot(halfLen, rimSag(halfLen)) + halfW : discR;

  const pad = Math.ceil(reach + 3);
  const rx0 = Math.max(1, Math.floor(Math.min(x0, x1) - pad));
  const ry0 = Math.max(1, Math.floor(Math.min(y0, y1) - pad));
  const rx1 = Math.min(cw - 2, Math.ceil(Math.max(x0, x1) + pad));
  const ry1 = Math.min(ch - 2, Math.ceil(Math.max(y0, y1) + pad));
  if (rx1 < rx0 || ry1 < ry0) return;

  const segDx = x1 - x0, segDy = y1 - y0;
  const segLenSq = segDx * segDx + segDy * segDy;
  const pressure = Math.max(0, params.pressure ?? GRIND.basePressure) / GRIND.basePressure;
  const rate = (Math.sqrt(segLenSq) / pxPerMm < GRIND.dabMoveMm ? GRIND.dabRateMm : GRIND.ratePerCallMm) * pressure;

  // 1) 깊이·열 쌓기
  const touched: number[] = [];
  const weights: number[] = [];
  const lifts: number[] = []; // 그 픽셀에서 원판 날이 가장 낮은 점보다 떠 있는 높이 (mm)
  for (let py = ry0; py <= ry1; py++) {
    for (let px = rx0; px <= rx1; px++) {
      if (clipPx && !inBoxes(px, py, clipPx)) continue;
      if (inBoxes(px, py, maskPx)) continue;
      let t = 0;
      if (segLenSq > 0.01) {
        t = ((px - x0) * segDx + (py - y0) * segDy) / segLenSq;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
      }
      const projX = x0 + segDx * t, projY = y0 + segDy * t;
      let norm: number;
      let liftMm = -1;
      if (rim) {
        const cx = projX - rimDx * rimR, cy = projY - rimDy * rimR;
        const radial = (Math.hypot(px - cx, py - cy) - rimR) / halfW;
        const tangPx = (px - projX) * -rimDy + (py - projY) * rimDx;
        // 닿을 수 있는 범위는 띠 모양(반폭 × 접촉 길이). 띠 안에서 실제로 어디까지 깎이는지는 아래 날 높이(liftMm)가 정한다
        // → 끝이 둥근 렌즈 모양은 그대로 나오고, 접촉 길이가 늘 때 덜 깎인 모서리가 새로 끼어들어 원판을 받치는 일이 없다
        // (가장자리 거칠기는 반지름 방향에만: 날 방향 끝은 날 높이로 자연스럽게 끝난다)
        norm = Math.max(Math.abs(radial), Math.abs(tangPx) / halfLen);
        // 반지름 방향은 날 두께만큼 둥글게, 날 방향은 tangLiftMm (접촉 길이가 늘어도 같은 자리는 같은 높이)
        const r2 = Math.min(1, radial * radial);
        liftMm = RIM_LIFT_MM * (1 - (1 - r2) * (1 - r2)) + tangLiftMm(Math.abs(tangPx));
      } else {
        norm = Math.hypot(px - projX, py - projY) / discR;
      }
      if (norm >= 1) continue;
      const i = py * cw + px;
      // (그라인더는 물리적으로 닿는 것은 다 깎으므로 결함 보호 상자는 무시. no_work 마스크만 지킨다)
      // 날 가운데일수록 세게 닿음 (부드러운 종 모양)
      touched.push(i);
      const w = (1 - norm * norm) * (1 - norm * norm);
      weights.push(w);
      lifts.push(liftMm >= 0 ? liftMm : RIM_LIFT_MM * (1 - w));
    }
  }
  if (!touched.length) return;
  // 원판 날 단면: 가운데가 가장 낮고 가장자리로 갈수록 올라간다 (lifts: 반지름 방향 RIM_LIFT_MM + 날 방향 원판 곡률).
  // 원판은 이 단면이 표면 어디에도 파고들지 않는 가장 낮은 높이에 얹히고, 거기서 한 번 절삭량(rate)만큼 더 내려가 깎는다.
  // → 비드 꼭대기처럼 솟은 곳만 깎이며 평평해지고, 다 평평해진 뒤에야 주변·모재까지 같이 깎인다.
  let removedSum = 0; // 깎인 깊이 합(mm·픽셀) → 분진 양
  const rw2 = rx1 - rx0 + 3, rh2 = ry1 - ry0 + 3;
  const changed = new Uint8Array(rw2 * rh2);
  const heightAt = (i: number) => st.coat[i] + st.bead[i] - st.removed[i];
  let rest = -Infinity;
  for (let k = 0; k < touched.length; k++) rest = Math.max(rest, heightAt(touched[k]) - lifts[k]);
  const level = rest - rate;
  for (let k = 0; k < touched.length; k++) {
    const i = touched[k], w = weights[k];
    // 모재를 GRIND.maxGougeMm보다 깊게 파지는 않는다 (원판 몸통이 판에 걸림)
    let cut = Math.min(heightAt(i) - (level + lifts[k]), heightAt(i) + GRIND.maxGougeMm);
    // 원판이 닿은 자리는 깎이지 않아도 문질러져 광이 난다 (brushset_test: Pol += 접촉 × 1.6)
    const lx = (i % cw) - (rx0 - 1), ly = Math.floor(i / cw) - (ry0 - 1);
    const touchedNow = w > 0.15;
    if (touchedNow) {
      st.polish[i] = Math.min(1, st.polish[i] + GRIND.polishPerCall * w);
      // 원판에 문질린 도막·녹·슬래그는 높이를 다 깎지 않아도 금방 걷힌다 (brushset_test bareCheck · 도막 Pt −= 접촉 × 8)
      const coatLeft = st.coat[i] - st.removed[i];
      if (coatLeft > 0) {
        const strip = Math.min(coatLeft, st.coat[i] * 2 * GRIND.polishPerCall * w);
        st.removed[i] += strip;
        removedSum += strip;
      }
    }
    if (cut > 0) {
      // 모재 위 재료(도막·녹·슬래그·비드 덧살)는 그대로, 강판 면 아래로 파고드는 몫은 훨씬 덜 깎인다
      const above = Math.max(0, heightAt(i));
      if (cut > above) cut = above + (cut - above) * GRIND.baseMetalRate;
      st.removed[i] += cut;
      removedSum += cut;
      if (!touchedNow) st.polish[i] = Math.min(1, st.polish[i] + GRIND.polishPerCall * w);
      st.heat[i] += cut + rate * 0.15 * w; // 깎인 만큼 + 마찰열 조금
    } else if (!touchedNow) continue;
    // 이번에 깎이거나 문질린 픽셀과 그 이웃(음영이 바뀜)만 다시 칠한다
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const qx = lx + dx, qy = ly + dy;
      if (qx >= 0 && qy >= 0 && qx < rw2 && qy < rh2) changed[qy * rw2 + qx] = 1;
    }
  }

  // 2) 깊이로 색·음영 다시 그리기 (닿은 픽셀과 그 테두리 1px)
  const img = ctx.getImageData(rx0 - 1, ry0 - 1, rx1 - rx0 + 3, ry1 - ry0 + 3);
  const out = img.data;
  const iw = rx1 - rx0 + 3;
  // 연삭된 강판 색: 녹·프라이머·도장이 하나도 없는 쇠 그 자체의 은빛 (바탕 색을 따르지 않는다, 2026-12-15).
  // 연마도만큼 밝게(× 1 + 0.16·연마도), 그 위에 열변색을 곱한다
  void sR; void sG; void sB;
  const [gR, gG, gB] = STEEL_GROUND;
  // 원판 중심 (연삭 결 = 원판 중심에 동심인 호, 마지막으로 지나간 원판 기준)
  const discCx = rim ? x1 - rimDx * rimR : x1, discCy = rim ? y1 - rimDy * rimR : y1;
  const ringPx = GRIND_SCRATCH_MM * pxPerMm;
  // 모재가 패인 깊이 (도막·비드를 다 지나서 더 깎인 만큼)
  const gouge = (i: number) => Math.max(0, st.removed[i] - st.coat[i] - st.bead[i]);
  // 지금 표면 높이 (원래 꼭대기 기준 음수)
  const height = (i: number) => st.coat[i] + st.bead[i] - st.removed[i];
  const sm = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
  const mixc = (a: number, b: number, t: number) => a + (b - a) * t;

  for (let py = ry0 - 1; py <= ry1 + 1; py++) {
    for (let px = rx0 - 1; px <= rx1 + 1; px++) {
      if (!changed[(py - (ry0 - 1)) * rw2 + (px - (rx0 - 1))]) continue;
      const i = py * cw + px;
      const d = st.removed[i];
      const pol = st.polish[i];
      if (d <= 0 && pol <= 0) continue;
      const o = ((py - (ry0 - 1)) * iw + (px - (rx0 - 1))) * 4;
      const bo = i * 4;
      const bR = base.data[bo], bG = base.data[bo + 1], bB = base.data[bo + 2];
      const coat = st.coat[i], bead = st.bead[i];

      // 연삭 결: 원판 중심에 동심인 가는 호 = 날 방향 스크래치 (줄마다 깊이가 다르고 가끔 빛을 받아 튐)
      const rr = Math.hypot(px - discCx, py - discCy) / ringPx;
      const grain = grindScratch(rr, px, py) * (0.6 + 0.4 * pol);

      // 빛: 위에서 비스듬히 → 높이 기울기로 명암 (깎인 턱·남은 비드·패인 곳의 테두리)
      const hx = height(i - 1) - height(i + 1);
      const hy = height(i - cw) - height(i + cw);
      const light = Math.max(-30, Math.min(30, (hx + hy) * 70 * GRIND.gougeShade));

      // 드러난 강판: 연마도만큼 밝고, 넓은 반사(작업장 조명이 비친 얼룩)가 살짝
      const sheen = pol * 12 * (valueNoise(px * 0.035, py * 0.035) - 0.35);
      const polF = 1 + 0.16 * pol;
      const g0 = gouge(i);
      const dark = 1 - Math.min(0.3, g0 * 0.08);
      const beadLeft = bead > 0 ? Math.max(0, (coat + bead - d) / bead) : 0;
      let r = (gR * polF + grain + sheen) * dark - beadLeft * 5;
      let g = (gG * polF + grain + sheen) * dark - beadLeft * 5;
      let b = (gB * polF + grain + sheen) * dark - beadLeft * 5;
      // 드러난 정도: 도막·녹이 덜 벗겨졌으면 바탕색, 맨 강판은 문질린 만큼 (판 사진의 밀스케일·그을음이 걷힘)
      const reveal = coat > 0 ? sm((d / coat) * 2) : sm(pol * 3);
      r = mixc(bR, r, reveal); g = mixc(bG, g, reveal); b = mixc(bB, b, reveal);
      const lit = light * (0.3 + 0.7 * reveal);
      r += lit; g += lit; b += lit;

      // 열변색 (brushset_test surface.js 식): 닿은 만큼 옅은 밀짚색(최대 0.3),
      // 도막을 지난 뒤에도 같은 자리를 오래 갈면 더 올라가 갈색 → 푸른색
      const over = Math.max(0, st.heat[i] - coat - bead - 1.5) / 5;
      const hT = Math.min(1, 0.16 * pol + over * 0.8);
      if (hT > 0.01) {
        const s2 = Math.min(1, hT * 1.4) * 0.6;
        const tr = hT < 0.5 ? mixc(1.0, 0.72, hT * 2) : mixc(0.72, 0.45, (hT - 0.5) * 2);
        const tg = hT < 0.5 ? mixc(0.86, 0.5, hT * 2) : mixc(0.5, 0.62, (hT - 0.5) * 2);
        const tb = hT < 0.5 ? mixc(0.5, 0.85, hT * 2) : mixc(0.85, 1.0, (hT - 0.5) * 2);
        r *= mixc(1, tr, s2); g *= mixc(1, tg, s2); b *= mixc(1, tb, s2);
      }
      out[o] = clamp255(r);
      out[o + 1] = clamp255(g);
      out[o + 2] = clamp255(b);
      out[o + 3] = 255;
    }
  }
  ctx.putImageData(img, rx0 - 1, ry0 - 1);

  grindRemovedAcc += removedSum / (pxPerMm * pxPerMm);

  // 3) 연삭 분진이 날이 튀는 방향으로 날아가 표면에 다시 묻는다
  if (params.dustCtx && removedSum > 0) {
    const lean: [number, number] = rim ? [rimDx, rimDy] : [1, 0];
    const volumeMm3 = removedSum / (pxPerMm * pxPerMm);
    depositGrindDust(params.dustCtx, x1, y1, pxPerMm, grindSparkDir(lean), volumeMm3, base, st);
  }
}

/**
 * 연삭 분진 묻히기. 닿는 점(px)에서 접선 방향(tangent)으로 튀어, 멀리 갈수록 중력(PLATE_GRAVITY)으로 처지며 떨어진다.
 * 가까운 곳에 많이, 멀리 갈수록 드문드문. 색은 깎여 나온 재료(도막·녹·강) 색을 섞은 탁한 회갈색.
 */
function depositGrindDust(
  dctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  pxPerMm: number,
  tangent: [number, number],
  volumeMm3: number,
  base: BaseSurfaceData,
  st: GrindState
): void {
  const n = Math.min(70, Math.round(volumeMm3 * 0.9));
  if (n <= 0) return;
  const [tx, ty] = tangent;
  const nx = -ty, ny = tx;
  const [gx, gy] = PLATE_GRAVITY;
  const cw = dctx.canvas.width, ch = dctx.canvas.height;
  // 깎여 나온 재료 색: 닿는 점 원래 색(도막이 남아 있었으면 도막색)과 강 회색을 섞음
  const ci = Math.max(0, Math.min(cw * ch - 1, Math.round(cy) * cw + Math.round(cx)));
  const o = ci * 4;
  const coatShare = st.coat[ci] > 0 ? 0.45 : 0.15;
  const mr = base.data[o] * coatShare + 92 * (1 - coatShare);
  const mg = base.data[o + 1] * coatShare + 88 * (1 - coatShare);
  const mb = base.data[o + 2] * coatShare + 84 * (1 - coatShare);
  dctx.save();
  // 날 바로 앞의 엷은 분진 자국
  dctx.globalAlpha = Math.min(0.08, 0.01 + volumeMm3 * 0.002);
  dctx.fillStyle = `rgb(${mr | 0}, ${mg | 0}, ${mb | 0})`;
  dctx.beginPath();
  const hx = cx + (tx * 9 + gx * 1.5) * pxPerMm, hy = cy + (ty * 9 + gy * 1.5) * pxPerMm;
  dctx.ellipse(hx, hy, 9 * pxPerMm, 3.5 * pxPerMm, Math.atan2(ty, tx), 0, Math.PI * 2);
  dctx.fill();
  for (let k = 0; k < n; k++) {
    const d = 3 + 42 * Math.pow(Math.random(), 1.8); // 날아간 거리 mm
    const lat = (Math.random() - 0.5) * 0.45 * d;
    const sag = 0.006 * d * d; // 멀리 갈수록 중력으로 처짐
    const px = cx + (tx * d + nx * lat + gx * sag) * pxPerMm;
    const py = cy + (ty * d + ny * lat + gy * sag) * pxPerMm;
    if (px < 0 || py < 0 || px >= cw || py >= ch) continue;
    const shade = 0.75 + Math.random() * 0.4;
    dctx.globalAlpha = 0.25 + Math.random() * 0.4;
    dctx.fillStyle = `rgb(${(mr * shade) | 0}, ${(mg * shade) | 0}, ${(mb * shade) | 0})`;
    const rad = (0.18 + Math.random() * 0.35) * pxPerMm;
    dctx.fillRect(px - rad, py - rad, rad * 2, rad * 2);
  }
  dctx.restore();
}

/**
 * 남은 결함의 높이(실제 mm, 결함 꼭대기). 결함 레이어 픽셀 알파(남은 만큼)를 곱해 높이 지도에 더한다 (2026-12-14).
 * 칠은 색만 덮으므로, 못 떼어 낸 결함은 도막 아래에서 그대로 솟아 3D 판에 볼록하게 보인다.
 * 기름·마킹은 두께가 없다고 본다. 덧살은 비드 높이(beadMask) 위에 더 솟은 만큼.
 */
export const DEFECT_HEIGHT_MM: Record<string, number> = {
  spatter: 1.2,
  slag: 1.0,
  excess_weld: 1.2,
  lug_mark: 1.5,
  white_rust: 0.25,
  marking: 0,
  oil: 0,
  no_work: 0,
};

interface ReliefDefects {
  owner: Int32Array;
  alpha: Uint8ClampedArray;
  hById: Float32Array;
}
const reliefDefects = new WeakMap<BaseSurfaceData, ReliefDefects>();

/** 실제 결함 레이어를 높이 지도에 연결한다 (레이어가 다시 만들어질 때·결함이 떨어질 때 부른다) */
export function setReliefDefects(
  base: BaseSurfaceData | null | undefined,
  layers: { w: number; h: number; owner: Int32Array; layerImg: ImageData } | null,
  defects: Array<{ id: number; cls: string; removed?: boolean; progress?: number }>
): void {
  if (!base) return;
  if (!layers || layers.w !== base.width || layers.h !== base.height) {
    reliefDefects.delete(base);
    return;
  }
  const maxId = defects.reduce((m, d) => Math.max(m, d.id), -1);
  const hById = new Float32Array(maxId + 1);
  // 오염 저장소(ContamField)는 처음 픽셀만 CPU에 있어서, 남은 비율(1 − progress)을 결함 단위로 곱한다
  for (const d of defects) hById[d.id] = d.removed ? 0 : (DEFECT_HEIGHT_MM[d.cls] ?? 0.5) * Math.max(0, 1 - (d.progress ?? 0));
  reliefDefects.set(base, { owner: layers.owner, alpha: layers.layerImg.data, hById });
}

/** 3D 표면 높이 지도 (실제 mm, 원래 바탕 강판 = 0). 도막·비드·남은 결함은 +, 깎인 만큼 −. 판이 없으면 null */
export function surfaceHeightMap(
  base: BaseSurfaceData | null | undefined
): { width: number; height: number; at: (i: number) => number } | null {
  if (!base) return null;
  const st = grindStateOf(base);
  const rd = reliefDefects.get(base);
  return {
    width: base.width,
    height: base.height,
    at: rd
      ? (i: number) => {
          const o = rd.owner[i];
          const dh = o >= 0 && o < rd.hById.length ? rd.hById[o] * (rd.alpha[i * 4 + 3] / 255) : 0;
          return st.coat[i] + st.bead[i] + dh - st.removed[i];
        }
      : (i: number) => st.coat[i] + st.bead[i] - st.removed[i],
  };
}
