export interface BaseSurfaceData {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  steelRgb: [number, number, number];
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

    return { width, height, data, steelRgb };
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
  clipRectsMm: Array<[number, number, number, number]> | undefined
): void {
  const cw = ctx.canvas.width;
  const ch = ctx.canvas.height;
  const basePxPerPlateMm = cw / 300;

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
      const isPaintedOrContam = isBluePaint || isRedPaint || isWhiteCoat || isRust || isDarkSlag;

      const reliefScale = isDarkSlag || isWhiteCoat || isBluePaint || isRedPaint ? 0.14 : 0.34;
      const relief = Math.max(-18, Math.min(18, (baseLum - steelLum) * reliefScale));

      const h = fastHash(px, py);
      let targR = curR;
      let targG = curG;
      let targB = curB;
      let mix = 0;

      if (toolId === "01_needle_scaler") {
        // Organic 19-pin needle bundle edge (chipped, not a smooth vector circle)
        const cellX = Math.floor(px * 0.34);
        const cellY = Math.floor(py * 0.34);
        const cellHash = fastHash(cellX, cellY);
        const effNorm = normDist + (cellHash - 0.5) * 0.24;
        if (effNorm > 1.0) continue;

        const falloff = Math.pow(1 - Math.max(0, effNorm), 0.72);
        const fx = px * 0.34 - cellX - 0.5;
        const fy = py * 0.34 - cellY - 0.5;
        const pitR = Math.hypot(fx, fy);
        const dimple =
          pitR < 0.34 ? (fx + fy < -0.08 ? 10 : -11) * (1 - pitR * 2.2) : (h - 0.5) * 6;

        targR = sR * 0.99 + relief + dimple;
        targG = sG * 0.99 + relief + dimple;
        targB = sB * 0.98 + relief + dimple;
        mix = (isPaintedOrContam ? 0.86 : 0.28) * falloff;
      } else if (toolId === "02_disc_grinder") {
        // Realistic angle-grinder contact patch matching Blender jig_grind_arcs (#a29c96..#aea7a0)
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

        targR = sR + 27 + relief * 0.85 + grooves;
        targG = sG + 26 + relief * 0.85 + grooves;
        targB = sB + 25 + relief * 0.85 + grooves;
        mix = (isPaintedOrContam ? 0.92 : 0.68) * falloff;
      } else if (toolId === "03_power_wire_brush") {
        // Soft feathered cup-brush scrubbing white rust, surface rust & soot back to clean steel
        const falloff = Math.pow(1 - normDist * normDist, 1.35);
        const perp = ox * nx + oy * ny;
        const along = ox * tx + oy * ty;
        const bristle =
          Math.sin(perp * 2.4 + fastHash(Math.floor(perp), Math.floor(along * 0.12)) * 3.0) * 5.5 +
          (h - 0.5) * 5.0;

        targR = sR + 8 + relief + bristle;
        targG = sG + 8 + relief + bristle;
        targB = sB + 8 + relief + bristle;

        if (isWhiteCoat || isRust || isDarkSlag) {
          mix = 0.84 * falloff;
        } else if (isBluePaint || isRedPaint) {
          mix = 0.14 * falloff;
        } else {
          mix = 0.24 * falloff;
        }
      } else if (toolId === "04_blasting_nozzle") {
        // ISO Sa 2.5 uniform matte sandblasted bare steel (warm-neutral grit, preserves weld relief)
        const falloff = Math.pow(1 - normDist * normDist, 1.15);
        const grit = (h - 0.5) * 19.0 + (fastHash(px >> 1, py >> 1) - 0.5) * 8.0;
        const weldRelief = Math.max(-14, Math.min(14, (baseLum - steelLum) * 0.24));

        targR = sR + 13 + weldRelief + grit;
        targG = sG + 14 + weldRelief + grit;
        targB = sB + 14 + weldRelief + grit;
        mix = (isPaintedOrContam ? 0.72 : 0.54) * falloff;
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
 * Renders tool-specific physical surface effects onto a 0..300 x 0..200 mm work canvas:
 * - #1..#4: true subtractive scraping/abrasion on underlying pixels
 * - #5: zero direct impact on steel/paint (strictly vacuums blasting dust layer via applyDustLayerStroke)
 * - #6..#7: additive marine coating deposition (white stripe epoxy & grey anti-corrosive primer)
 */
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
  } = params;
  const x0 = x0Mm * pxPerMm;
  const y0 = y0Mm * pxPerMm;
  const x1 = x1Mm * pxPerMm;
  const y1 = y1Mm * pxPerMm;

  if (isSubtractiveTool(toolId)) {
    applySubtractiveAbrasion(ctx, toolId, x0, y0, x1, y1, pxPerMm, baseSurface, clipRectsMm);
    return;
  }

  const dx = x1 - x0;
  const dy = y1 - y0;
  const segLenPx = Math.hypot(dx, dy);
  const [nx, ny] = resolveNormal(dx, dy, segLenPx, fallbackNormal);

  ctx.save();
  if (clipRectsMm && clipRectsMm.length > 0) {
    const basePxPerPlateMm = ctx.canvas.width / 300;
    ctx.beginPath();
    for (const [cx0, cy0, cx1, cy1] of clipRectsMm) {
      ctx.rect(
        cx0 * basePxPerPlateMm,
        cy0 * basePxPerPlateMm,
        (cx1 - cx0) * basePxPerPlateMm,
        (cy1 - cy0) * basePxPerPlateMm
      );
    }
    ctx.clip();
  }

  if (toolId === "06_pressure_fed_stripe_brush") {
    // 1:1 CAD match: 35.6 mm width (halfW = 17.8 mm) x 10.6 mm thickness (halfT = 5.3 mm)
    const pat = getPattern(ctx, "stripeWhite");
    const halfW = 17.8 * pxPerMm;
    const halfT = 5.3 * pxPerMm;

    let bx = nx;
    let by = ny;
    if (exactNormal) {
      const eLen = Math.hypot(exactNormal[0], exactNormal[1]);
      if (eLen > 1e-4) {
        bx = exactNormal[0] / eLen;
        by = exactNormal[1] / eLen;
      }
    }
    if (bx * nx + by * ny < 0) {
      bx = -bx;
      by = -by;
    }

    if (segLenPx >= 0.4) {
      ctx.globalAlpha = 0.72;
      ctx.fillStyle = pat ?? "#f2f6fa";
      drawPolygonQuad(ctx, x0, y0, x1, y1, bx, by, halfW);
      ctx.fill();

      const brushAng = Math.atan2(by, bx);
      ctx.save();
      ctx.translate(x1, y1);
      ctx.rotate(brushAng);
      ctx.globalAlpha = 0.54;
      ctx.fillStyle = pat ?? "#f8fafc";
      ctx.beginPath();
      ctx.roundRect(-halfW, -halfT, halfW * 2, halfT * 2, halfT * 0.45);
      ctx.fill();
      ctx.restore();

      ctx.lineCap = "round";
      ctx.lineWidth = Math.max(1.0, 0.85 * pxPerMm);
      for (let k = -5; k <= 5; k++) {
        const frac = k * 0.175;
        const ox = bx * halfW * frac;
        const oy = by * halfW * frac;
        ctx.globalAlpha = k % 2 === 0 ? 0.38 : 0.28;
        ctx.strokeStyle = k % 2 === 0 ? "#ffffff" : "#cbd5e1";
        ctx.beginPath();
        ctx.moveTo(x0 + ox, y0 + oy);
        ctx.lineTo(x1 + ox, y1 + oy);
        ctx.stroke();
      }
    } else {
      const brushAng = Math.atan2(by, bx);
      ctx.translate(x1, y1);
      ctx.rotate(brushAng);
      ctx.globalAlpha = 0.78;
      ctx.fillStyle = pat ?? "#f8fafc";
      ctx.beginPath();
      ctx.roundRect(-halfW, -halfT, halfW * 2, halfT * 2, halfT * 0.45);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  if (toolId === "07_airless_spray_gun") {
    // 50 mm wide flat-fan atomized primer spray matching 49.5 mm 3D spray cone base
    const pat = getPattern(ctx, "sprayPrimer");
    const halfW = 25 * pxPerMm;
    if (segLenPx >= 0.4) {
      ctx.fillStyle = pat ?? "#8c929a";
      for (const [frac, alpha] of [
        [1.0, 0.22],
        [0.74, 0.28],
        [0.46, 0.32],
      ] as const) {
        ctx.globalAlpha = alpha;
        drawPolygonQuad(ctx, x0, y0, x1, y1, nx, ny, halfW * frac);
        ctx.fill();
      }
    } else {
      ctx.fillStyle = pat ?? "#8c929a";
      for (const [frac, alpha] of [
        [1.0, 0.20],
        [0.62, 0.28],
      ] as const) {
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc(x1, y1, halfW * frac, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
    return;
  }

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
