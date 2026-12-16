// 탐지 결과 → 작업 대상 결함 (수퍼바이저 nodes/detection/node.py 에 해당): 판 라벨을 공구·신뢰도·바탕색이 붙은 ActiveDefect 로.
import type { RectMm, RawTileDefect, ActiveDefect } from "./types";
import { mapDefectToTool } from "./decision";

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
