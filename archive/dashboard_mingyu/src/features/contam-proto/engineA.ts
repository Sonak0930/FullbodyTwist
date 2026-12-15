/**
 * A안: 오염물 종류마다 회색조 양 지도 하나 (Uint8, 0..255). CPU에서 지우고, 바뀐 사각형만 다시 합성.
 * 표시 = 깨끗한 판 위에 종류별 색(사진 결함 자리는 사진 픽셀, 아니면 그 종류 타일)을 양만큼 차례로 덮음.
 */
import * as THREE from "three";
import { CONTAM_OPACITY, CONTAM_TYPES, H, NT, TI, W, hash01, type Seg, type ToolDef } from "./catalog";
import { boxPx, distToSegMm, MB, RGBA_BYTES, segBoundsPx, type ContamEngine, type MemReport } from "./engine";
import { TILE, type PlateSource } from "./source";

/** 거의 안 보이면 다 떨어진 것으로 (지금 방식 lowerDefect와 같은 기준) */
const GONE = 8;

export function createEngineA(src: PlateSource): ContamEngine {
  const amounts = src.amounts.map((a) => new Uint8Array(a));
  const clean = src.clean;
  const photo = src.photoCol;
  const tiles = src.tiles;
  const opacity = CONTAM_TYPES.map((t) => CONTAM_OPACITY[t]);
  // 화면용 합성 결과: 캔버스를 거치지 않고 바로 DataTexture로 올린다
  const comp = new Uint8Array(W * H * 4);
  const tex = new THREE.DataTexture(comp, W, H, THREE.RGBAFormat);
  tex.flipY = false;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  // 데이터 0행 = 사진 맨 위 → 판 사각형 위쪽이 0행이 되도록 v를 뒤집는다
  tex.repeat.set(1, -1);
  tex.offset.set(0, 1);
  const material = new THREE.MeshBasicMaterial({ map: tex });
  let dirty: [number, number, number, number] | null = [0, 0, W - 1, H - 1];

  function compositeRect(x0: number, y0: number, x1: number, y1: number) {
    for (let y = y0; y <= y1; y++) {
      const ty = (y % TILE) * TILE;
      for (let x = x0; x <= x1; x++) {
        const i = y * W + x, o = i * 4;
        let r = clean[o], g = clean[o + 1], b = clean[o + 2];
        const pt = photo[o + 3];
        for (let t = 0; t < NT; t++) {
          const a = amounts[t][i];
          if (a < GONE) continue;
          const k = (a / 255) * opacity[t];
          let cr: number, cg: number, cb: number;
          if (pt === t) {
            cr = photo[o]; cg = photo[o + 1]; cb = photo[o + 2];
          } else {
            const tl = tiles[t], to = (ty + (x % TILE)) * 4;
            cr = tl[to]; cg = tl[to + 1]; cb = tl[to + 2];
          }
          r += (cr - r) * k; g += (cg - g) * k; b += (cb - b) * k;
        }
        comp[o] = r; comp[o + 1] = g; comp[o + 2] = b; comp[o + 3] = 255;
      }
    }
  }

  function markDirty(x0: number, y0: number, x1: number, y1: number) {
    if (!dirty) dirty = [x0, y0, x1, y1];
    else dirty = [Math.min(dirty[0], x0), Math.min(dirty[1], y0), Math.max(dirty[2], x1), Math.max(dirty[3], y1)];
  }

  return {
    name: "A안 · 종류별 레이어",
    material,
    supports: new Set(CONTAM_TYPES),
    stroke(tool: ToolDef, seg: Seg) {
      const rates: Array<[number, number]> = [];
      for (const [t, rate] of Object.entries(tool.remove)) if (rate && rate > 0) rates.push([TI[t as keyof typeof TI], 1 - rate]);
      const spawn = tool.spawnDust;
      const reach = Math.max(rates.length ? tool.r : 0, spawn ? spawn.r : 0);
      if (!reach) return;
      const [x0, y0, x1, y1] = segBoundsPx(seg, reach);
      const dust = amounts[TI.dust];
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const d = distToSegMm(x, y, seg);
          const i = y * W + x;
          if (rates.length && d <= tool.r) {
            for (const [t, keep] of rates) {
              const a = amounts[t][i];
              if (!a) continue;
              const n = Math.round(a * keep);
              amounts[t][i] = n < GONE ? 0 : n;
            }
          }
          if (spawn && d <= spawn.r) {
            // 가운데 짙고 둘레로 옅게 + 알갱이
            const fall = 1 - d / spawn.r;
            const add = spawn.amount * fall * fall * (0.4 + hash01(x * 3 + (seg.x0 * 10) | 0, y * 5) * 1.2);
            dust[i] = Math.min(255, dust[i] + Math.round(add * 255));
          }
        }
      markDirty(x0, y0, x1, y1);
    },
    beforeRender() {
      if (!dirty) return;
      compositeRect(...dirty);
      tex.needsUpdate = true; // three는 DataTexture를 통째로 올린다 (부분 업로드는 다음 단계 최적화)
      dirty = null;
    },
    amountsIn(box) {
      const [x0, y0, x1, y1] = boxPx(box);
      const n = (x1 - x0 + 1) * (y1 - y0 + 1);
      return amounts.map((a) => {
        let s = 0;
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) s += a[y * W + x];
        return s / 255 / n;
      });
    },
    memory(): MemReport {
      const amt = NT * W * H;
      const fixed = 2 * RGBA_BYTES; // clean, 사진 색+종류
      const tileB = NT * TILE * TILE * 4;
      return {
        cpu: amt + fixed + RGBA_BYTES + tileB,
        gpu: RGBA_BYTES,
        detail: [
          `종류별 양 지도 ${NT}장 × 0.9 MB = ${(amt / MB).toFixed(1)} MB`,
          `깨끗한 판 + 사진 색 ${(fixed / MB).toFixed(1)} MB`,
          `합성 결과 ${(RGBA_BYTES / MB).toFixed(1)} MB`,
          `종류별 타일 ${(tileB / MB).toFixed(2)} MB`,
          `GPU 합성 텍스처 1장 ${(RGBA_BYTES / MB).toFixed(1)} MB`,
        ],
      };
    },
  };
}
