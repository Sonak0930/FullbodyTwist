/**
 * 세 방식이 똑같은 입력에서 시작하도록, 판 사진 + 라벨에서 한 번만 뽑는다.
 * 결함 픽셀은 본 앱의 buildDefectLayers(지금 방식)로 떼어 내므로 보이는 모습이 같다.
 */
import { buildDefectLayers, type DefectLayers } from "../surface/domain/DefectLayer";
import { CONTAM_TYPES, H, NT, PX_PER_MM, TI, W, hash01, type ContamType } from "./catalog";

export interface PlateDefect {
  id: number;
  cls: string;
  boxMm: [number, number, number, number];
  cleanColor: [number, number, number];
  requiredTool: string;
}

export interface PlateSource {
  tileId: string;
  photo: Uint8ClampedArray; // 원래 사진 RGBA
  defects: PlateDefect[];
  /** 지금 방식 레이어 (현재 방식 엔진이 그대로 씀, A/B는 여기서 값만 복사) */
  current: DefectLayers;
  /** 결함을 걷어 낸 판 RGBA */
  clean: Uint8ClampedArray;
  /** 결함 사진 색 RGB + A = 그 색이 어느 종류 것인지 (255 = 없음) */
  photoCol: Uint8ClampedArray;
  /** 종류별 처음 양 (0..255) */
  amounts: Uint8Array[];
  /** 종류별 128×128 RGBA 무늬 (사진 결함이 아닌 자리에 그 종류가 생길 때 씀) */
  tiles: Uint8ClampedArray[];
}

export const TILE = 128;

async function loadImage(url: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}

function ringClean(px: Uint8ClampedArray, box: [number, number, number, number]): [number, number, number] {
  const k = PX_PER_MM;
  const x0 = Math.floor((box[0] - 4) * k), x1 = Math.ceil((box[2] + 4) * k);
  const y0 = Math.floor((box[1] - 4) * k), y1 = Math.ceil((box[3] + 4) * k);
  const ix0 = Math.floor((box[0] - 1) * k), ix1 = Math.ceil((box[2] + 1) * k);
  const iy0 = Math.floor((box[1] - 1) * k), iy1 = Math.ceil((box[3] + 1) * k);
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y += 2)
    for (let x = Math.max(0, x0); x <= Math.min(W - 1, x1); x += 2) {
      if (x >= ix0 && x <= ix1 && y >= iy0 && y <= iy1) continue;
      const o = (y * W + x) * 4;
      rs.push(px[o]); gs.push(px[o + 1]); bs.push(px[o + 2]);
    }
  const med = (a: number[]) => (a.length ? a.sort((p, q) => p - q)[a.length >> 1] : 128);
  return [med(rs), med(gs), med(bs)];
}

/** 부드러운 값 잡음 (0..1) */
export function valueNoise(x: number, y: number, cell: number): number {
  const gx = x / cell, gy = y / cell;
  const ix = Math.floor(gx), iy = Math.floor(gy);
  const fx = gx - ix, fy = gy - iy;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash01(ix, iy), b = hash01(ix + 1, iy), c = hash01(ix, iy + 1), d = hash01(ix + 1, iy + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function proceduralTile(kind: "dust" | "salt"): Uint8ClampedArray {
  const t = new Uint8ClampedArray(TILE * TILE * 4);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const o = (y * TILE + x) * 4;
      // 이음매 없이 반복되도록 잡음 격자를 타일 크기로 감싼다
      const n = (valueNoise(x, y, 16) * 0.5 + valueNoise(x, y, 4) * 0.3 + hash01(x, y) * 0.2);
      if (kind === "dust") {
        // 연마 분진: 회갈색 고운 가루 + 가끔 밝은 쇳가루
        const grit = hash01(x * 7 + 3, y * 11 + 5) > 0.93 ? 40 : 0;
        // 연마 분진은 산화철이 섞여 판보다 어두운 회갈색
        t[o] = 92 + n * 46 + grit;
        t[o + 1] = 84 + n * 40 + grit;
        t[o + 2] = 74 + n * 32 + grit;
      } else {
        // 염분 결정: 흰 반점 + 옅은 막
        const crystal = hash01(x * 5 + 1, y * 13 + 7) > 0.8 ? 35 : 0;
        t[o] = 205 + n * 30 + crystal;
        t[o + 1] = 210 + n * 30 + crystal;
        t[o + 2] = 212 + n * 28 + crystal;
      }
      t[o + 3] = 255;
    }
  return t;
}

/** 사진에서 그 종류 결함 상자 중 가장 큰 것을 잘라 타일로 (사진 질감 그대로) */
function photoTile(px: Uint8ClampedArray, defects: PlateDefect[], cls: string): Uint8ClampedArray {
  const t = new Uint8ClampedArray(TILE * TILE * 4);
  let best: PlateDefect | null = null, area = 0;
  for (const d of defects) {
    if (d.cls !== cls) continue;
    const a = (d.boxMm[2] - d.boxMm[0]) * (d.boxMm[3] - d.boxMm[1]);
    if (a > area) { area = a; best = d; }
  }
  const box = best?.boxMm ?? [0, 0, 10, 10];
  const bx0 = box[0] * PX_PER_MM, by0 = box[1] * PX_PER_MM;
  const bw = Math.max(4, (box[2] - box[0]) * PX_PER_MM), bh = Math.max(4, (box[3] - box[1]) * PX_PER_MM);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      // 거울 반복으로 이음매 없이
      const mx = (x / TILE) * 2, my = (y / TILE) * 2;
      const u = mx <= 1 ? mx : 2 - mx, v = my <= 1 ? my : 2 - my;
      const sx = Math.min(W - 1, Math.floor(bx0 + u * (bw - 1)));
      const sy = Math.min(H - 1, Math.floor(by0 + v * (bh - 1)));
      const so = (sy * W + sx) * 4, o = (y * TILE + x) * 4;
      t[o] = px[so]; t[o + 1] = px[so + 1]; t[o + 2] = px[so + 2]; t[o + 3] = 255;
    }
  return t;
}

export async function loadPlateSource(tileId: string): Promise<PlateSource> {
  const side = tileId[0];
  const img = await loadImage(`/assets/rendered_tiles/${side}/${tileId}_tab.jpg`);
  const meta = await (await fetch(`/assets/rendered_tiles/${side}/${tileId}_labels.json`)).json();
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const ctx = cv.getContext("2d")!;
  ctx.drawImage(img, 0, 0, W, H);
  const photo = ctx.getImageData(0, 0, W, H).data;

  const tw = meta.tile_mm?.[0] || 2970, th = meta.tile_mm?.[1] || 2100;
  const defects: PlateDefect[] = [];
  for (const l of meta.labels ?? []) {
    const b = l.box_mm;
    if (!b || b.length < 4) continue;
    const boxMm: [number, number, number, number] = [b[0] * 300 / tw, b[1] * 200 / th, b[2] * 300 / tw, b[3] * 200 / th];
    defects.push({
      id: defects.length,
      cls: String(l.cls),
      boxMm,
      cleanColor: ringClean(photo, boxMm),
      requiredTool: l.cls === "no_work" ? "mask" : "x",
    });
  }

  const base = { width: W, height: H, data: photo, steelRgb: [140, 140, 140] as [number, number, number] };
  const current = buildDefectLayers(base, defects, PX_PER_MM);

  const clsOf = new Map(defects.map((d) => [d.id, d.cls]));
  const photoCol = new Uint8ClampedArray(W * H * 4);
  const amounts = Array.from({ length: NT }, () => new Uint8Array(W * H));
  const ld = current.layerImg.data;
  for (let i = 0; i < W * H; i++) {
    const o = i * 4;
    photoCol[o] = ld[o]; photoCol[o + 1] = ld[o + 1]; photoCol[o + 2] = ld[o + 2]; photoCol[o + 3] = 255;
    const id = current.owner[i];
    if (id < 0) continue;
    const t = TI[clsOf.get(id) as ContamType];
    if (t === undefined) continue;
    amounts[t][i] = ld[o + 3];
    photoCol[o + 3] = t;
  }

  // 염분: 사진 라벨에는 없으니, 판 아래쪽에 바닷물이 말라붙은 얼룩을 깐다 (다른 결함과 겹쳐도 됨)
  const salt = amounts[TI.salt];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const ymm = y / PX_PER_MM;
      if (ymm < 120) continue;
      const fall = Math.min(1, (ymm - 120) / 30);
      // 말라붙은 물자국: 큰 얼룩 + 가는 결 (얇은 막이라 최대 70 %)
      const n = valueNoise(x, y, 140) * 0.55 + valueNoise(x + 37, y + 11, 47) * 0.3 + valueNoise(x + 5, y + 71, 13) * 0.15;
      const a = Math.min(0.7, Math.max(0, (n - 0.56) * 2.6)) * fall;
      salt[y * W + x] = Math.min(255, Math.round(a * 255));
    }

  const tiles = CONTAM_TYPES.map((t) =>
    t === "dust" ? proceduralTile("dust") : t === "salt" ? proceduralTile("salt") : photoTile(photo, defects, t)
  );

  return { tileId, photo, defects, current, clean: current.cleanData, photoCol, amounts, tiles };
}
