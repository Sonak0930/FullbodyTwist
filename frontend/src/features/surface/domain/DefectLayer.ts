/**
 * 결함 레이어: 판 사진에 박힌 결함 픽셀을 처음 한 번만 떼어 내 따로 들고 있는다.
 *
 *   clean  = 결함을 걷어 내고 그 자리를 주변 바탕색으로 메운 판
 *   layer  = 결함 픽셀만 (남은 만큼 알파). clean 위에 얹으면 원래 사진과 같다
 *   reveal = 결함이 떨어진 자리에 드러난 깨끗한 판만. 원래 사진 위에 얹으면 clean + layer와 같다
 *            (원래 사진을 그대로 쓰는 태블릿·선체 뷰에 보내는 용도)
 *   owner  = 픽셀마다 어느 결함 것인지 (결함 id, 없으면 -1)
 *
 * 결함을 떼어 내는 일은 layer의 알파를 내리는 것뿐이라, 색으로 추측할 필요가 없고
 * 용접 홈이나 다른 결함 픽셀은 건드릴 수 없다.
 */
import type { BaseSurfaceData } from "../infrastructure/SurfaceWorkRenderer";

interface DefectLike {
  id: number;
  cls: string;
  boxMm: [number, number, number, number];
  cleanColor: [number, number, number];
  requiredTool: string;
}

export interface DefectLayers {
  w: number;
  h: number;
  pxPerMm: number;
  clean: HTMLCanvasElement;
  layer: HTMLCanvasElement;
  reveal: HTMLCanvasElement;
  owner: Int32Array;
  /** 결함별 픽셀 상자 [x0, y0, x1, y1] (포함) */
  rects: Map<number, [number, number, number, number]>;
  total: Map<number, number>;
  left: Map<number, number>;
  cleanData: Uint8ClampedArray;
  layerImg: ImageData;
  revealImg: ImageData;
}

/**
 * 결함을 눈에 더 잘 띄게 그리는 배율 (1 = 사진 그대로).
 * 결함 픽셀 색을 바탕색에서 이만큼 더 멀어지게 하고, grow 픽셀만큼 둘레를 어둡게 넓힌다.
 */
export const DEFECT_VIS: Record<string, { contrast: number; grow: number; darken: number }> = {
  spatter: { contrast: 1.4, grow: 1, darken: 0.8 },
};

/** 상자 안을 통째로 결함으로 보는 종류 (용접선을 따라 덮인 슬래그: 색만으로는 덩어리 경계를 다 못 잡는다) */
const WHOLE_BOX = new Set(["slag"]);

/** 결함 종류별로 '바탕과 이만큼 다르면 결함 픽셀' 기준 (바탕색과 RGB 차이 합) */
function thresholdFor(cls: string): number {
  if (cls === "slag") return 26; // 바탕과 색이 비슷한 회청색 덩어리
  if (cls === "spatter") return 30;
  if (cls === "oil") return 9; // 옅은 기름막
  return 40;
}

/** 기름으로 볼 수 있는 색 차이 상한 (이보다 크게 다르면 도막·홈·녹 같은 다른 것) */
const OIL_MAX_DIFF = 75;
/** 기름 라벨인데 사진에서 잡힌 기름 픽셀이 이보다 적으면 상자 안에 옅은 기름막을 깐다 */
const OIL_MIN_PX = 40;

/**
 * 상자 둘레(ring px)에 실제로 있는 바탕색들 (32 단계로 묶어 둘레의 6% 이상인 색만).
 * cleanColor 는 둘레 중앙값 하나라 흰 도장 띠·붉은 도장에 걸친 상자에서는 그 도장이 결함으로 잡혀,
 * 결함을 떼면 상자 모양대로 cleanColor 가 칠해졌다 (각진 붉은 사각형). 이 색들과 비슷한 픽셀은 바탕으로 둔다.
 */
function ringPalette(src: Uint8ClampedArray, w: number, h: number, x0: number, y0: number, x1: number, y1: number, ring: number): [number, number, number][] {
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
  let total = 0;
  const rx0 = Math.max(0, x0 - ring), ry0 = Math.max(0, y0 - ring), rx1 = Math.min(w - 1, x1 + ring), ry1 = Math.min(h - 1, y1 + ring);
  for (let y = ry0; y <= ry1; y++) {
    for (let x = rx0; x <= rx1; x++) {
      if (x >= x0 && x <= x1 && y >= y0 && y <= y1) continue;
      const o = (y * w + x) * 4;
      const r = src[o], g = src[o + 1], b = src[o + 2];
      const k = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
      const e = bins.get(k) ?? { n: 0, r: 0, g: 0, b: 0 };
      e.n++; e.r += r; e.g += g; e.b += b;
      bins.set(k, e);
      total++;
    }
  }
  return [...bins.values()].filter((e) => e.n >= total * 0.06).map((e) => [e.r / e.n, e.g / e.n, e.b / e.n]);
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

export function buildDefectLayers(base: BaseSurfaceData, defects: DefectLike[], pxPerMm: number): DefectLayers {
  const w = base.width, h = base.height;
  const src = base.data;
  const cleanData = new Uint8ClampedArray(src);
  const layerImg = new ImageData(w, h);
  const revealImg = new ImageData(w, h);
  const owner = new Int32Array(w * h).fill(-1);
  const rects = new Map<number, [number, number, number, number]>();
  const total = new Map<number, number>();
  const pad = 0.3;

  // 기름은 맨 나중에 잡는다: 기름 상자는 넓어서 그 안의 스패터·러그 자국·백청이 먼저 제 픽셀을 가져가야
  // 와이퍼로 닦을 때 그것들까지 같이 지워지지 않는다.
  const ordered = [...defects.filter((d) => d.cls !== "oil"), ...defects.filter((d) => d.cls === "oil")];
  for (const d of ordered) {
    if (d.requiredTool === "mask") continue;
    let x0 = Math.max(0, Math.floor((d.boxMm[0] - pad) * pxPerMm));
    let y0 = Math.max(0, Math.floor((d.boxMm[1] - pad) * pxPerMm));
    let x1 = Math.min(w - 1, Math.ceil((d.boxMm[2] + pad) * pxPerMm));
    let y1 = Math.min(h - 1, Math.ceil((d.boxMm[3] + pad) * pxPerMm));
    if (x1 < x0 || y1 < y0) continue;
    rects.set(d.id, [x0, y0, x1, y1]);
    const [cr, cg, cb] = d.cleanColor;
    const cl = (cr * 3 + cg * 6 + cb) / 10;
    const thr = thresholdFor(d.cls);
    const palette = ringPalette(src, w, h, x0, y0, x1, y1, Math.max(3, Math.round(pxPerMm * 1.5)));
    const isBackground = (r: number, g: number, b: number) =>
      palette.some(([pr, pg, pb]) => Math.abs(r - pr) + Math.abs(g - pg) + Math.abs(b - pb) < thr);
    let n = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * w + x;
        if (owner[i] !== -1) continue;
        const o = i * 4;
        const r = src[o], g = src[o + 1], b = src[o + 2];
        const diff = Math.abs(r - cr) + Math.abs(g - cg) + Math.abs(b - cb);
        const lum = (r * 3 + g * 6 + b) / 10;
        // 상자 통째 결함(슬래그): 상자 안 픽셀을 전부 이 결함 것으로 잡는다. 바탕과 비슷한 픽셀은 떨어져도 그대로 보이고,
        // 다른 픽셀(슬래그 덩어리·슬래그에 덮인 어두운 줄)은 떨어지면 깨끗한 비드로 바뀐다 → 띠 안에 찌꺼기가 남지 않는다
        const whole = WHOLE_BOX.has(d.cls);
        const bg = diff < thr || isBackground(r, g, b); // 둘레에 있는 바탕(도장 띠 포함)과 같은 색
        if (!whole && bg) continue;
        // 기름막: 바탕보다 조금 어둡게 비치는 얼룩만 기름이다. 색이 크게 다른 픽셀(도막·용접 홈·녹)은
        // 상자 안에 있어도 기름이 아니므로 잡지 않는다 (와이퍼는 기름만 닦는다)
        if (d.cls === "oil" && (diff > OIL_MAX_DIFF || lum > cl - 2)) continue;
        const keep = whole && bg; // 바탕과 같은 픽셀: clean = 원본
        owner[i] = d.id;
        n++;
        // layer = 원래 결함 픽셀
        layerImg.data[o] = r;
        layerImg.data[o + 1] = g;
        layerImg.data[o + 2] = b;
        layerImg.data[o + 3] = 255;
        // clean = 바탕색 + 원래 밝기 결 조금 + 잔무늬 (평평한 얼룩처럼 보이지 않게)
        if (!keep) {
          // 슬래그를 걷어 낸 자리는 용접 비드: 어두운 이음매 줄은 남겨(−) 비드처럼 보이게
          const tex = whole
            ? Math.max(-48, Math.min(12, (lum - cl) * 0.6))
            : Math.max(-10, Math.min(10, (lum - cl) * 0.25));
          const nz = (((x * 73856093) ^ (y * 19349663)) & 15) - 8;
          cleanData[o] = cr + tex + nz;
          cleanData[o + 1] = cg + tex + nz;
          cleanData[o + 2] = cb + tex + nz;
          cleanData[o + 3] = 255;
        }
        // reveal = 아직 아무것도 안 떨어졌으니 비어 있음 (색만 미리 채워 둠)
        revealImg.data[o] = cleanData[o];
        revealImg.data[o + 1] = cleanData[o + 1];
        revealImg.data[o + 2] = cleanData[o + 2];
        revealImg.data[o + 3] = 0;
      }
    }
    // 잘 안 보이는 결함은 대비를 키우고 둘레를 넓혀 그린다 (레이어에만, 판 정보·판정은 그대로)
    const vis = DEFECT_VIS[d.cls];
    if (vis && n > 0) {
      const core: number[] = [];
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (owner[y * w + x] === d.id) core.push(y * w + x);
      for (const i of core) {
        const o = i * 4;
        for (let c = 0; c < 3; c++) {
          const v = d.cleanColor[c] + (src[o + c] - d.cleanColor[c]) * vis.contrast;
          layerImg.data[o + c] = v * (1 - (1 - vis.darken) * 0.6);
        }
      }
      // 둘레 넓히기: 코어에서 grow 픽셀 안의 바탕 픽셀을 어두운 쇳방울 테두리로
      const gx0 = Math.max(0, x0 - vis.grow), gy0 = Math.max(0, y0 - vis.grow);
      const gx1 = Math.min(w - 1, x1 + vis.grow), gy1 = Math.min(h - 1, y1 + vis.grow);
      const isCore = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && owner[y * w + x] === d.id && layerImg.data[(y * w + x) * 4 + 3] === 255;
      const added: number[] = [];
      for (let y = gy0; y <= gy1; y++) {
        for (let x = gx0; x <= gx1; x++) {
          const i = y * w + x;
          if (owner[i] !== -1) continue;
          let near = false;
          for (let dy = -vis.grow; dy <= vis.grow && !near; dy++)
            for (let dx = -vis.grow; dx <= vis.grow && !near; dx++)
              if (dx * dx + dy * dy <= vis.grow * vis.grow && isCore(x + dx, y + dy)) near = true;
          if (near) added.push(i);
        }
      }
      for (const i of added) {
        owner[i] = d.id;
        n += 200 / 255; // 테두리는 알파 200: 다 떨어질 때 남은 양(left)이 200/255 줄어드므로 전체도 그만큼만 센다 (예전엔 1로 세서 작은 스패터가 87%에서 멈춤)
        const o = i * 4;
        for (let c = 0; c < 3; c++) {
          layerImg.data[o + c] = src[o + c] * vis.darken;
          revealImg.data[o + c] = src[o + c];
        }
        layerImg.data[o + 3] = 200;
        revealImg.data[o + 3] = 0;
        // 둘레는 원래 바탕이라 clean은 원본 그대로
      }
      if (added.length) {
        x0 = gx0; y0 = gy0; x1 = gx1; y1 = gy1;
        rects.set(d.id, [x0, y0, x1, y1]);
      }
    }
    // 사진에서 기름막이 거의 안 보이는 기름 라벨: 픽셀이 없으면 처음 닿자마자 '제거됨'이 된다.
    // 라벨 상자 안 타원에 옅은 기름막(바탕보다 조금 어둡고 가장자리로 갈수록 옅음)을 깔아 실제로 닦아야 없어지게 한다.
    if (d.cls === "oil" && n < OIL_MIN_PX) {
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      const rx = Math.max(1, (x1 - x0) / 2), ry = Math.max(1, (y1 - y0) / 2);
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const i = y * w + x;
          if (owner[i] !== -1) continue;
          const q = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
          // 가장자리를 불규칙하게 (얼룩처럼): 위치 해시로 ±15 %
          const jag = ((((x * 2654435761) ^ (y * 40503)) >>> 0) % 1000) / 1000;
          if (q > 0.85 + 0.3 * jag) continue;
          const o = i * 4;
          const k = 0.82 + 0.1 * q; // 가운데가 더 어두움
          owner[i] = d.id;
          n++;
          layerImg.data[o] = src[o] * k;
          layerImg.data[o + 1] = src[o + 1] * k;
          layerImg.data[o + 2] = src[o + 2] * (k - 0.02);
          layerImg.data[o + 3] = 255;
          // clean = 사진 그대로 (닦으면 원래 판이 보인다)
          revealImg.data[o] = src[o];
          revealImg.data[o + 1] = src[o + 1];
          revealImg.data[o + 2] = src[o + 2];
          revealImg.data[o + 3] = 0;
        }
      }
    }
    total.set(d.id, n);
  }

  const clean = makeCanvas(w, h);
  clean.getContext("2d")?.putImageData(new ImageData(cleanData, w, h), 0, 0);
  const layer = makeCanvas(w, h);
  layer.getContext("2d")?.putImageData(layerImg, 0, 0);
  const reveal = makeCanvas(w, h);
  reveal.getContext("2d")?.putImageData(revealImg, 0, 0);
  return {
    w, h, pxPerMm, clean, layer, reveal, owner, rects, total,
    left: new Map(total), cleanData, layerImg, revealImg,
  };
}

function pointToSegDistSq(px: number, py: number, x0: number, y0: number, x1: number, y1: number): number {
  const vx = x1 - x0, vy = y1 - y0;
  const len2 = vx * vx + vy * vy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - x0) * vx + (py - y0) * vy) / len2)) : 0;
  const dx = px - (x0 + vx * t), dy = py - (y0 + vy * t);
  return dx * dx + dy * dy;
}

/**
 * 결함 id의 픽셀 알파를 내린다. seg가 있으면 그 띠(판 mm) 안만.
 *  - max: 알파를 이 값(0..1) 이하로
 *  - mul: 알파에 이 값을 곱함 (0이면 바로 떨어짐, 0.65면 한 번에 35%씩 옅어짐)
 * 돌려주는 값 = 이번에 완전히 떨어진(알파 0이 된) 픽셀 수.
 */
export function lowerDefect(
  L: DefectLayers,
  id: number,
  op: { max?: number; mul?: number },
  seg?: { x0: number; y0: number; x1: number; y1: number; r: number }
): number {
  const rect = L.rects.get(id);
  if (!rect) return 0;
  let [x0, y0, x1, y1] = rect;
  if (seg) {
    // 띠가 닿는 범위로 좁힌다
    const k = L.pxPerMm;
    x0 = Math.max(x0, Math.floor((Math.min(seg.x0, seg.x1) - seg.r) * k));
    x1 = Math.min(x1, Math.ceil((Math.max(seg.x0, seg.x1) + seg.r) * k));
    y0 = Math.max(y0, Math.floor((Math.min(seg.y0, seg.y1) - seg.r) * k));
    y1 = Math.min(y1, Math.ceil((Math.max(seg.y0, seg.y1) + seg.r) * k));
    if (x1 < x0 || y1 < y0) return 0;
  }
  const cap = op.max !== undefined ? Math.round(255 * Math.max(0, Math.min(1, op.max))) : 255;
  const mul = op.mul !== undefined ? Math.max(0, Math.min(1, op.mul)) : 1;
  const r2 = seg ? seg.r * seg.r : 0;
  const ld = L.layerImg.data, rd = L.revealImg.data;
  let gone = 0, changed = false, lost = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = y * L.w + x;
      if (L.owner[i] !== id) continue;
      const o = i * 4;
      const a0 = ld[o + 3];
      if (a0 === 0) continue;
      let a1 = Math.min(cap, a0 * mul);
      a1 = a1 < 8 ? 0 : Math.round(a1); // 거의 안 보이면 다 떨어진 것으로
      if (a1 >= a0) continue;
      if (seg) {
        const mx = (x + 0.5) / L.pxPerMm, my = (y + 0.5) / L.pxPerMm;
        if (pointToSegDistSq(mx, my, seg.x0, seg.y0, seg.x1, seg.y1) > r2) continue;
      }
      ld[o + 3] = a1;
      rd[o + 3] = 255 - a1;
      lost += (a0 - a1) / 255;
      if (a1 === 0) gone++;
      changed = true;
    }
  }
  if (changed) {
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    L.layer.getContext("2d")?.putImageData(L.layerImg, 0, 0, x0, y0, w, h);
    L.reveal.getContext("2d")?.putImageData(L.revealImg, 0, 0, x0, y0, w, h);
    if (lost) L.left.set(id, Math.max(0, (L.left.get(id) ?? 0) - lost));
  }
  return gone;
}

/** 결함 픽셀 중 아직 남은 비율 (픽셀이 하나도 없던 결함은 undefined) */
export function defectRemainingRatio(L: DefectLayers, id: number): number | undefined {
  const t = L.total.get(id);
  if (!t) return undefined;
  return (L.left.get(id) ?? 0) / t;
}

/** 결함 판정 상태(progress·removed)에 맞춰 레이어 알파를 맞춘다 (한꺼번에 '제거됨'이 되는 경우용) */
export function syncDefectLayers(
  L: DefectLayers,
  defects: Array<DefectLike & { progress: number; removed: boolean; partial?: boolean }>
): boolean {
  let any = false;
  for (const d of defects) {
    if (!L.rects.has(d.id)) continue;
    if (d.partial && !d.removed) continue; // 지나간 자리만 떨어지는 결함은 띠로만 지운다
    const alpha = d.removed ? 0 : 1 - d.progress;
    if (alpha >= 1) continue;
    lowerDefect(L, d.id, { max: alpha });
    any = true;
  }
  return any;
}
