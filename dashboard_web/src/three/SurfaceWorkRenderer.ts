export interface BaseSurfaceData {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  steelRgb: [number, number, number];
  /** 용접 비드 단면 높이 (0 = 비드 아님, 255 = 비드 꼭대기). 기본 이미지에서 길게 이어진 어두운 띠로 찾는다 */
  beadMask?: Uint8Array;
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
}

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
function detectWeldBeads(data: Uint8ClampedArray, w: number, h: number): Uint8Array {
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
  const mark = (c0: number, c1: number, along: number, idx: (a: number, c: number) => number) => {
    const mid = (c0 + c1) / 2, half = Math.max(1, (c1 - c0) / 2);
    for (let c = c0; c <= c1; c++) {
      const crown = Math.round(255 * Math.sqrt(Math.max(0, 1 - ((c - mid) / half) ** 2)));
      for (let a = 0; a < along; a++) {
        const i = idx(a, c);
        if (isPaint(i * 4)) continue;
        if (crown > mask[i]) mask[i] = crown;
      }
    }
  };
  for (const [y0, y1] of bands(w, h, (a, c) => c * w + a)) mark(y0, y1, w, (a, c) => c * w + a);
  for (const [x0, x1] of bands(h, w, (a, c) => a * w + c)) mark(x0, x1, h, (a, c) => a * w + c);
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

    const beadMask = detectWeldBeads(data, width, height);
    return { width, height, data, steelRgb, beadMask };
  } catch {
    return null;
  }
}

function getCoatingBank(): CoatingBank {
  if (cachedBank) return cachedBank;

  // 1. Stripe Brush — creamy titanium-white marine epoxy with wet bristle tracks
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
  protectBoxesMm?: Array<[number, number, number, number]>
): void {
  const cw = ctx.canvas.width;
  const ch = ctx.canvas.height;
  const basePxPerPlateMm = cw / 300;
  const protectPx = protectBoxesMm && protectBoxesMm.length
    ? protectBoxesMm.map(([a, b, c, e]) => [a * basePxPerPlateMm, b * basePxPerPlateMm, c * basePxPerPlateMm, e * basePxPerPlateMm])
    : null;

  let radiusPx = 10 * pxPerMm;
  if (toolId === "01_needle_scaler") radiusPx = 7.9 * pxPerMm;
  else if (toolId === "02_disc_grinder") radiusPx = 11.2 * pxPerMm;
  else if (toolId === "03_power_wire_brush") radiusPx = 15.5 * pxPerMm;
  else if (toolId === "04_blasting_nozzle") radiusPx = 12.2 * pxPerMm;

  const pad = Math.ceil(radiusPx + 2);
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
      const dist = Math.hypot(ox, oy);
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
        // 니들 스케일러: 바늘 19개가 두드려 녹·슬래그를 깨뜨림.
        //  · 녹·슬래그: 덩어리째 떨어져 나가고 바닥은 잔 딤플이 찍힌 회색 강판
        //  · 건전한 도막: 매끈하게 벗겨지지 않고 조각조각 깨져 떨어짐(셀마다 벗겨짐/남음)
        //  · 맨 강판: 색은 그대로, 바늘 자국(작은 어두운 점)만 남음
        //  · 비드: 비드 사이 슬래그를 털어내지만 비드 형상(리플)은 그대로
        const cellX = Math.floor(px * 0.34);
        const cellY = Math.floor(py * 0.34);
        const cellHash = fastHash(cellX, cellY);
        const effNorm = normDist + (cellHash - 0.5) * 0.24;
        if (effNorm > 1.0) continue;
        const falloff = Math.pow(1 - Math.max(0, effNorm), 0.72);
        const fx = px * 0.34 - cellX - 0.5;
        const fy = py * 0.34 - cellY - 0.5;
        const pitR = Math.hypot(fx, fy);
        const dimple = pitR < 0.34 ? (fx + fy < -0.08 ? 10 : -13) * (1 - pitR * 2.2) : (h - 0.5) * 6;
        const beadShade = bead > 0 ? beadLight + ripple : 0;
        targR = sR * 0.97 + relief + dimple + beadShade;
        targG = sG * 0.97 + relief + dimple + beadShade;
        targB = sB * 0.96 + relief + dimple + beadShade;
        if (isLoose) mix = 0.9 * falloff;
        else if (isSoundCoat) {
          // 도막이 깨져 나가는 조각: 부드러운 값 노이즈 두 겹으로 불규칙한 조각 모양
          const flake = valueNoise(px * 0.09, py * 0.09) * 0.65 + valueNoise(px * 0.31, py * 0.31) * 0.35;
          mix = flake > 0.47 ? 0.9 * falloff : 0;
        } else if (bead > 0) mix = 0.55 * falloff;
        else mix = (pitR < 0.3 ? 0.3 : 0.06) * falloff;
      } else if (toolId === "02_disc_grinder") {
        // 디스크 그라인더: 회전 방향 원호 긁힘이 남는 밝은 금속면.
        //  · 비드: 덧살이 깎여 평평해짐(비드 명암을 지움), 가장자리에 열변색(밀짚색→푸른색) 띠
        //  · 도막: 중심은 완전히 벗겨지고 가장자리는 도막이 얇아지며 번짐(페더링)
        //  · 맨 강판: 밝은 소용돌이 연마 자국
        const edgeJitter = (fastHash(px >> 1, py >> 1) - 0.5) * 0.14;
        const effNorm = normDist + edgeJitter;
        if (effNorm > 1.0) continue;
        const falloff = Math.pow(1 - Math.max(0, effNorm), 0.75);
        const discCx = projX + nx * radiusPx * 0.72;
        const discCy = projY + ny * radiusPx * 0.72;
        const rDisc = Math.hypot(px - discCx, py - discCy);
        const angDisc = Math.atan2(py - discCy, px - discCx);
        const scratch1 = Math.sin(rDisc * 2.35 + Math.sin(angDisc * 7) * 0.8);
        const scratch2 = Math.sin(rDisc * 4.9 + angDisc * 3.0);
        const grooves = scratch1 * 7.5 + scratch2 * 4.0 + (h - 0.5) * 7.0;
        // 연삭면은 밝은 은색(무채색에 가깝고 살짝 푸름). 비드는 깎여 평평 → 비드 명암을 거의 지움
        const flatRelief = relief * (bead > 0 ? 0.1 : 0.5) + beadLight * 0.15;
        const silver = (sR + sG + sB) / 3 + 46;
        targR = silver - 3 + flatRelief + grooves;
        targG = silver - 1 + flatRelief + grooves;
        targB = silver + 3 + flatRelief + grooves;
        if (bead > 0 && normDist > 0.72) {
          // 열변색: 바깥쪽일수록 푸른색, 안쪽은 밀짚색
          const tEdge = (normDist - 0.72) / 0.28;
          targR += 18 * (1 - tEdge) - 22 * tEdge;
          targG += 6 * (1 - tEdge) - 10 * tEdge;
          targB += -20 * (1 - tEdge) + 24 * tEdge;
        }
        if (bead > 0) mix = 0.95 * falloff;
        else if (isSoundCoat || isLoose) mix = (normDist < 0.65 ? 0.95 : 0.55) * falloff;
        else mix = 0.62 * falloff;
      } else if (toolId === "03_power_wire_brush") {
        // 와이어 브러시: 들뜬 녹·흰 녹·그을음은 닦이고, 건전한 도막은 거의 남음(긁힌 줄만).
        //  · 맨 강판: 약간 어둡고 윤기 나는 금속광택(SP3 수준), 브러시 방향 줄무늬
        //  · 비드: 산화막·스패터만 닦이고 비드 형상은 그대로
        const falloff = Math.pow(1 - normDist * normDist, 1.35);
        const perp = ox * nx + oy * ny;
        const along = ox * tx + oy * ty;
        const bristle = Math.sin(perp * 2.4 + fastHash(Math.floor(perp), Math.floor(along * 0.12)) * 3.0) * 5.5 + (h - 0.5) * 5.0;
        if (isSoundCoat) {
          // 도막 위: 색은 유지, 가는 밝은 긁힘만
          targR = curR + 10 + bristle;
          targG = curG + 10 + bristle;
          targB = curB + 10 + bristle;
          mix = (Math.abs(bristle) > 5 ? 0.22 : 0.04) * falloff;
        } else {
          const sheen = -6;
          const beadShade = bead > 0 ? beadLight + ripple : 0;
          targR = sR + sheen + relief + bristle + beadShade;
          targG = sG + sheen + relief + bristle + beadShade;
          targB = sB + sheen + 2 + relief + bristle + beadShade;
          mix = (isLoose ? 0.86 : bead > 0 ? 0.6 : 0.3) * falloff;
        }
      } else if (toolId === "04_blasting_nozzle") {
        // 블라스팅 Sa 2.5: 도막·녹·슬래그 모두 벗겨진 균일한 무광 회색(약간 푸른 기), 조도 때문에 거칠게 보임.
        // 비드 형상은 남아 그림자가 더 또렷해짐.
        const falloff = Math.pow(1 - normDist * normDist, 1.15);
        const grit = (h - 0.5) * 19.0 + (fastHash(px >> 1, py >> 1) - 0.5) * 8.0;
        const weldRelief = bead > 0 ? beadLight * 1.3 + ripple * 0.6 : Math.max(-10, Math.min(10, (baseLum - steelLum) * 0.18));
        targR = sR + 10 + weldRelief + grit;
        targG = sG + 13 + weldRelief + grit;
        targB = sB + 16 + weldRelief + grit;
        mix = (isSoundCoat ? 0.8 : isLoose ? 0.85 : 0.58) * falloff;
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
    dustCtx.lineWidth = 24 * pxPerMm;
    dustCtx.beginPath();
    dustCtx.moveTo(x0, y0);
    dustCtx.lineTo(x1, y1);
    dustCtx.stroke();

    // Deterministic scattered spent garnet/steel grit specks sitting on top of freshly blasted steel
    const segLenMm = Math.hypot(x1Mm - x0Mm, y1Mm - y0Mm);
    const steps = Math.max(1, Math.ceil(segLenMm / 2.5));
    const halfSpreadPx = 13 * pxPerMm;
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
  const radiusPx = 22 * pxPerMm;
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
  dustCtx.lineWidth = 50 * pxPerMm;
  dustCtx.beginPath();
  dustCtx.moveTo(x0, y0);
  dustCtx.lineTo(x1, y1);
  dustCtx.stroke();

  dustCtx.globalAlpha = 1.0;
  dustCtx.lineWidth = 38 * pxPerMm;
  dustCtx.beginPath();
  dustCtx.moveTo(x0, y0);
  dustCtx.lineTo(x1, y1);
  dustCtx.stroke();

  dustCtx.restore();
  return true;
}

/**
 * 도막 올리기 (#6 스트라이프 붓, #7 에어리스 스프레이).
 * 반투명 겹칠하기를 하지 않고, 칠할 픽셀마다 정해진 도막 색으로 바꾼다.
 * 같은 곳을 여러 번 지나가도 색이 짙어지지 않아 얼룩이 없고, 경계는 작업 칸(clip) 직선으로 끊긴다.
 * 도막은 바탕 굴곡을 따르므로 용접 비드의 볼록한 명암은 남긴다. 스프레이는 멈춘 자리에서 분사하지 않는다(트리거 오프).
 */
function applyCoatingDeposit(
  ctx: CanvasRenderingContext2D,
  toolId: string,
  x0: number, y0: number, x1: number, y1: number,
  bx: number, by: number,
  pxPerMm: number,
  baseSurface: BaseSurfaceData | null | undefined,
  clipRectsMm: Array<[number, number, number, number]> | undefined
): void {
  const isStripe = toolId === "06_pressure_fed_stripe_brush";
  const cw = ctx.canvas.width, ch = ctx.canvas.height;
  const segDx = x1 - x0, segDy = y1 - y0;
  const segLen = Math.hypot(segDx, segDy);
  if (!isStripe && segLen < 0.4) return;
  const halfW = (isStripe ? 17.8 : 25) * pxPerMm;
  const halfT = 5.3 * pxPerMm;
  // 진행 방향 단위벡터 (멈춘 붓은 붓 폭 방향과 직각)
  const ux = segLen >= 0.4 ? segDx / segLen : -by;
  const uy = segLen >= 0.4 ? segDy / segLen : bx;
  const lenPx = segLen >= 0.4 ? segLen : 0;
  // 칠하는 영역: p = a + t*u + s*b  (t: 0..len, s: -halfW..halfW). 멈춘 붓은 붓 단면 직사각형
  const ax = segLen >= 0.4 ? x0 : x1 - ux * halfT;
  const ay = segLen >= 0.4 ? y0 : y1 - uy * halfT;
  const tLen = segLen >= 0.4 ? lenPx : halfT * 2;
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
  const plate = cw / 300;
  const clips = clipRectsMm && clipRectsMm.length ? clipRectsMm.map(([a, b, c, e]) => [a * plate, b * plate, c * plate, e * plate]) : null;
  const hasBase = Boolean(baseSurface && baseSurface.width === cw && baseSurface.height === ch);
  const beadMask = hasBase ? baseSurface!.beadMask ?? null : null;
  const baseData = hasBase ? baseSurface!.data : null;
  const trackPitch = 0.9 * pxPerMm;
  for (let py = minY; py <= maxY; py++) {
    for (let px = minX; px <= maxX; px++) {
      const rx = px + 0.5 - ax, ry = py + 0.5 - ay;
      // (rx,ry) = t*u + s*b 풀기
      const t = (rx * by - ry * bx) / det;
      const s = (ux * ry - uy * rx) / det;
      // 가장자리 1 px 안티앨리어싱
      const cov = Math.min(1, Math.max(0, halfW - Math.abs(s) + 0.5)) * Math.min(1, Math.max(0, t + 0.5), Math.max(0, tLen - t + 0.5));
      if (cov <= 0) continue;
      if (clips) {
        let inside = false;
        for (const c of clips) if (px >= c[0] && px < c[2] && py >= c[1] && py < c[3]) { inside = true; break; }
        if (!inside) continue;
      }
      const i = ((py - minY) * bw + (px - minX)) * 4;
      // 작업층은 바탕 사진 위의 반투명 층: 지금 보이는 색 = 바탕과 합성한 색
      const wa = d[i + 3] / 255;
      let br = 139, bg = 131, bbv = 123;
      if (baseData) { const o = (py * cw + px) * 4; br = baseData[o]; bg = baseData[o + 1]; bbv = baseData[o + 2]; }
      const cr = br * (1 - wa) + d[i] * wa, cg = bg * (1 - wa) + d[i + 1] * wa, cb = bbv * (1 - wa) + d[i + 2] * wa;
      // 도막 질감: 아주 약한 오렌지필 (위치로 정해지는 값이라 겹쳐도 같음)
      const peel = (valueNoise(px * 0.32, py * 0.32) - 0.5) * (isStripe ? 4 : 6) + (valueNoise(px * 0.06, py * 0.06) - 0.5) * 3;
      let relief = 0;
      if (beadMask) {
        const row = py * cw;
        const bead = beadMask[row + px] / 255;
        if (bead > 0) {
          const up = py > 2 ? beadMask[(py - 2) * cw + px] : 0;
          const dn = py < ch - 3 ? beadMask[(py + 2) * cw + px] : 0;
          const lf = px > 2 ? beadMask[row + px - 2] : 0;
          const rt = px < cw - 3 ? beadMask[row + px + 2] : 0;
          relief = Math.max(-14, Math.min(14, ((up - dn) + (lf - rt)) / 255 * -24)) + 4 * bead;
        }
      }
      let tr: number, tg: number, tb: number;
      if (isStripe) {
        // 붓결: 진행 방향을 따라 아주 옅은 줄
        const track = (fastHash(Math.round(s / trackPitch), 17) - 0.5) * 4;
        const v = peel + relief * 0.8 + track;
        tr = 236 + v; tg = 239 + v; tb = 242 + v;
      } else {
                const v = peel + relief;
        tr = 140 + v; tg = 146 + v; tb = 153 + v;
      }
      d[i] = Math.round(cr + (tr - cr) * cov);
      d[i + 1] = Math.round(cg + (tg - cg) * cov);
      d[i + 2] = Math.round(cb + (tb - cb) * cov);
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, minX, minY);
}

/**
 * Renders tool-specific physical surface effects onto a 0..300 x 0..200 mm work canvas:
 * - #1..#4: true subtractive scraping/abrasion on underlying pixels
 * - #5: zero direct impact on steel/paint (strictly vacuums blasting dust layer via applyDustLayerStroke)
 * - #6..#7: additive marine coating deposition (white stripe epoxy & grey anti-corrosive primer)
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

  if (isSubtractiveTool(toolId)) {
    applySubtractiveAbrasion(ctx, toolId, x0, y0, x1, y1, pxPerMm, baseSurface, clipRectsMm, protectBoxesMm);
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
    applyCoatingDeposit(ctx, toolId, x0, y0, x1, y1, bx, by, pxPerMm, baseSurface, clipRectsMm);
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
