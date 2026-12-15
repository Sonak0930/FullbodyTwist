/**
 * 지금 방식 그대로 (비교 기준): clean + 결함 레이어(알파 = 남은 양) + owner 맵(픽셀당 결함 하나)
 * + 분진은 따로 그리는 2D 캔버스 (본 앱 fullDustCanvas와 같은 역할, 판정에는 안 들어감).
 * 제거는 본 앱의 lowerDefect를 그대로 부른다.
 */
import * as THREE from "three";
import { lowerDefect } from "../surface/domain/DefectLayer";
import { CONTAM_TYPES, H, NT, PX_PER_MM, TI, W, type ContamType, type Seg, type ToolDef } from "./catalog";
import { boxPx, MB, RGBA_BYTES, type ContamEngine, type MemReport } from "./engine";
import type { PlateSource } from "./source";
import { TILE } from "./source";

export function createCurrentEngine(src: PlateSource): ContamEngine {
  const L = src.current;
  const display = document.createElement("canvas");
  display.width = W; display.height = H;
  const dctx = display.getContext("2d")!;
  const dust = document.createElement("canvas");
  dust.width = W; dust.height = H;
  const dustCtx = dust.getContext("2d", { willReadFrequently: false })!;
  // 분진 무늬 (A/B와 같은 타일)
  const tileCv = document.createElement("canvas");
  tileCv.width = TILE; tileCv.height = TILE;
  tileCv.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(src.tiles[TI.dust]), TILE, TILE), 0, 0);
  const dustPattern = dustCtx.createPattern(tileCv, "repeat")!;

  const tex = new THREE.CanvasTexture(display);
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshBasicMaterial({ map: tex });
  let dirty = true;

  const clsOf = new Map(src.defects.map((d) => [d.id, d.cls]));

  function composite() {
    dctx.drawImage(L.clean, 0, 0);
    dctx.drawImage(L.layer, 0, 0);
    dctx.drawImage(dust, 0, 0);
  }

  return {
    name: "현재 방식",
    material,
    supports: new Set(["excess_weld", "lug_mark", "slag", "spatter", "marking", "white_rust", "oil", "dust(그림만)"]),
    stroke(tool: ToolDef, seg: Seg) {
      // 1) 결함 레이어: 띠가 닿는 결함마다 lowerDefect (DefectPipeline.eraseDefectsAlongStroke와 같은 호출)
      for (const d of src.defects) {
        const rate = tool.remove[d.cls as ContamType] ?? 0;
        if (rate <= 0) continue;
        const b = d.boxMm;
        if (Math.max(seg.x0, seg.x1) + tool.r < b[0] || Math.min(seg.x0, seg.x1) - tool.r > b[2]) continue;
        if (Math.max(seg.y0, seg.y1) + tool.r < b[1] || Math.min(seg.y0, seg.y1) - tool.r > b[3]) continue;
        if (lowerDefect(L, d.id, { mul: 1 - rate }, { ...seg, r: tool.r }) >= 0) dirty = true;
      }
      // 2) 분진 캔버스: 그라인더·블라스트는 둘레에 뿌리고, 진공·세척은 지운다
      const k = PX_PER_MM;
      if (tool.spawnDust) {
        const { r, amount } = tool.spawnDust;
        const cx = ((seg.x0 + seg.x1) / 2) * k, cy = ((seg.y0 + seg.y1) / 2) * k;
        dustCtx.save();
        dustCtx.fillStyle = dustPattern;
        // 가운데가 짙고 둘레로 옅어지게 원 세 겹
        for (const f of [1, 0.66, 0.33]) {
          dustCtx.globalAlpha = Math.min(1, amount * 0.9);
          dustCtx.beginPath();
          dustCtx.arc(cx, cy, r * k * f, 0, Math.PI * 2);
          dustCtx.fill();
        }
        dustCtx.restore();
        dirty = true;
      }
      const dustRate = tool.remove.dust ?? 0;
      if (dustRate > 0) {
        dustCtx.save();
        dustCtx.globalCompositeOperation = "destination-out";
        dustCtx.globalAlpha = dustRate;
        dustCtx.lineCap = "round";
        dustCtx.lineWidth = tool.r * 2 * k;
        dustCtx.beginPath();
        dustCtx.moveTo(seg.x0 * k, seg.y0 * k);
        dustCtx.lineTo(seg.x1 * k, seg.y1 * k);
        dustCtx.stroke();
        dustCtx.restore();
        dirty = true;
      }
    },
    beforeRender() {
      if (!dirty) return;
      composite();
      tex.needsUpdate = true;
      dirty = false;
    },
    amountsIn(box) {
      const [x0, y0, x1, y1] = boxPx(box);
      const sums = new Array(NT).fill(0);
      const n = (x1 - x0 + 1) * (y1 - y0 + 1);
      const ld = L.layerImg.data;
      const dd = dustCtx.getImageData(x0, y0, x1 - x0 + 1, y1 - y0 + 1).data;
      let j = 0;
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++, j++) {
          const i = y * W + x;
          const id = L.owner[i];
          if (id >= 0) {
            const t = TI[clsOf.get(id) as ContamType];
            if (t !== undefined) sums[t] += ld[i * 4 + 3] / 255;
          }
          sums[TI.dust] += dd[j * 4 + 3] / 255;
        }
      return sums.map((s) => s / n);
    },
    memory(): MemReport {
      // 캔버스 5장(clean, layer, reveal, dust, 화면) + ImageData 3장(cleanData, layerImg, revealImg) + owner(Int32)
      const canv = 5 * RGBA_BYTES;
      const img = 3 * RGBA_BYTES;
      const owner = W * H * 4;
      return {
        cpu: canv + img + owner,
        gpu: RGBA_BYTES,
        detail: [
          `2D 캔버스 5장 ${(canv / MB).toFixed(1)} MB`,
          `ImageData 3장 ${(img / MB).toFixed(1)} MB`,
          `owner Int32 ${(owner / MB).toFixed(1)} MB`,
          `GPU 합성 텍스처 1장 ${(RGBA_BYTES / MB).toFixed(1)} MB`,
        ],
      };
    },
  };
}

export { CONTAM_TYPES };
