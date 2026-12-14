/**
 * 실제 검사 장비 3D 모델 + 절차적 텍스처
 *
 * 치수는 제조사 데이터시트 값(mm)을 그대로 쓰고, 공개 치수를 찾지 못한 값은 [추정]으로 표시했다.
 * 상표 로고·워드마크는 그리지 않는다. 라벨에는 장비 번호(CAM-x, INS-x)만 쓴다.
 *
 *  CAM-1  Luxonis OAK-D Pro W (USB)      97 x 29.5 x 22.9 mm, 91 g                 [DS]
 *  CAM-4  Teledyne FLIR A50 95° 렌즈     107 x 67 x 57 mm, 519 g, FOV 95° x 74°    [DS]
 *  INS-1  Vaisala HMP110                 Ø12 x 71 mm, M12x1                         [DS]
 *  CAM-2  Basler ace 2 (a2A2600-64uc)    42.8 x 29 x 29 mm                          [DS]
 *         + CCS LDR2-42 링조명           OD42 / ID18 / H18 mm                       [DS]
 *         + C마운트 렌즈                 Ø30 x 35 mm                                [추정]
 *  CAM-3  Micro-Epsilon scanCONTROL 25x0 96 x 85 x 33 mm, 380 g                     [DS]
 *  INS-2  Elcometer 224 분리형 조도 프로브                                          [추정]
 *  INS-3  ISO 8502-3 테이프(25 mm) 롤러, 가압 39.2–49.0 N (Elcometer 145 기준)     [DS] 헤드 [추정]
 *  INS-4  Elcometer 135 Bresle 패치 52 x 52 mm, 1250 mm², 2.6 ml                   [DS] 부착기 [추정]
 *  INS-5  Elcometer 456 분리형 F 프로브                                            [추정]
 */
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

const PI = Math.PI;

export const REAL_DIMS = {
  oakD: { w: 97, h: 29.5, d: 22.9, baselineMm: 75, colorHfovDeg: 95, colorVfovDeg: 70 },
  flirA50: { l: 107, w: 67, h: 57, hfovDeg: 95, vfovDeg: 74 },
  hmp110: { dia: 12, len: 71 },
  basler: { l: 42.8, w: 29 },
  cmountLens: { dia: 30, len: 35 },
  ccsRing: { od: 42, id: 18, h: 18 },
  cam2WorkDist: 40,
  scanControl: { h: 96, w: 85, t: 33, standoff: 60 },
  el224Probe: { dia: 22, len: 70 },
  dustHead: { tapeW: 25, rollerDia: 20, reelDia: 40, len: 80 },
  bresle: { patch: 52, bodyW: 40, len: 70 },
  el456Probe: { dia: 16, sleeveDia: 20, len: 75 },
} as const;

/* =====================================================================
 * 1. 절차적 텍스처 (네트워크 없이 캔버스로 생성, 한 번 만들어 재사용)
 * ===================================================================== */

type Painter = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
const texCache = new Map<string, THREE.CanvasTexture>();

function rand(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function canvasTex(key: string, size: number, paint: Painter, srgb = true, repeat: [number, number] = [1, 1]): THREE.CanvasTexture {
  const hit = texCache.get(key);
  if (hit) return hit;
  const cv = document.createElement("canvas");
  cv.width = size;
  cv.height = size;
  const ctx = cv.getContext("2d")!;
  paint(ctx, size, size);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = 4;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  texCache.set(key, t);
  return t;
}

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

/** 헤어라인 가공(브러시드) 금속 */
function brushedPaint(base: number, seed: number): Painter {
  return (ctx, w, h) => {
    ctx.fillStyle = hex(base);
    ctx.fillRect(0, 0, w, h);
    const r = rand(seed);
    for (let i = 0; i < 900; i++) {
      const y = r() * h;
      const a = 0.012 + r() * 0.035;
      ctx.strokeStyle = r() > 0.5 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`;
      ctx.lineWidth = 0.5 + r() * 1.2;
      ctx.beginPath();
      const x0 = r() * w * 0.3;
      ctx.moveTo(x0, y);
      ctx.lineTo(x0 + w * (0.5 + r() * 0.8), y + (r() - 0.5) * 1.5);
      ctx.stroke();
    }
  };
}

/** 미세 입자(아노다이징·분체도장·수지) */
function grainPaint(base: number, seed: number, amp: number, dots = 9000): Painter {
  return (ctx, w, h) => {
    ctx.fillStyle = hex(base);
    ctx.fillRect(0, 0, w, h);
    const r = rand(seed);
    for (let i = 0; i < dots; i++) {
      const v = r() > 0.5 ? 255 : 0;
      ctx.fillStyle = `rgba(${v},${v},${v},${r() * amp})`;
      const s = 0.6 + r() * 1.6;
      ctx.fillRect(r() * w, r() * h, s, s);
    }
  };
}

/** 널링(손잡이 마름모 무늬) 범프 */
const knurlPaint: Painter = (ctx, w, h) => {
  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "#202020";
  ctx.lineWidth = 3;
  const step = 16;
  for (let i = -h; i < w + h; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + h, h);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(i + h, 0);
    ctx.lineTo(i, h);
    ctx.stroke();
  }
};

/** 렌즈 포커스·조리개 링 (세로 홈 + 흰 눈금) */
const lensRingPaint: Painter = (ctx, w, h) => {
  ctx.fillStyle = "#141414";
  ctx.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 6) {
    ctx.fillStyle = x % 12 === 0 ? "#2a2a2a" : "#0b0b0b";
    ctx.fillRect(x, h * 0.35, 3, h * 0.65);
  }
  ctx.fillStyle = "#e5e7eb";
  for (let i = 0; i < 8; i++) ctx.fillRect(i * (w / 8) + 4, h * 0.08, 2, h * 0.18);
  ctx.font = `${Math.floor(h * 0.16)}px monospace`;
  ["1.4", "2", "2.8", "4", "5.6", "8", "11", "16"].forEach((t, i) => ctx.fillText(t, i * (w / 8) + 8, h * 0.24));
};

/** 게르마늄 렌즈 (보라-녹색 AR 코팅 반사) */
const germaniumPaint: Painter = (ctx, w, h) => {
  const g = ctx.createRadialGradient(w * 0.42, h * 0.38, 4, w / 2, h / 2, w / 2);
  g.addColorStop(0, "#5b4a6b");
  g.addColorStop(0.35, "#2c3b3a");
  g.addColorStop(0.7, "#231b2b");
  g.addColorStop(1, "#0d0b10");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
};

/** 광학 유리 (청보라 AR 코팅) */
const arGlassPaint: Painter = (ctx, w, h) => {
  const g = ctx.createRadialGradient(w * 0.35, h * 0.32, 2, w / 2, h / 2, w / 2);
  g.addColorStop(0, "#6d7bd8");
  g.addColorStop(0.3, "#1d2a6b");
  g.addColorStop(0.75, "#090d1f");
  g.addColorStop(1, "#020308");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
};

/** 소결 필터 (다공성 회백색) */
const sinterPaint = grainPaint(0xc9ccd1, 11, 0.45, 20000);

/** 종이 테이프 */
const tapePaint: Painter = (ctx, w, h) => {
  grainPaint(0xefe6c8, 7, 0.12, 6000)(ctx, w, h);
  ctx.strokeStyle = "rgba(120,100,60,0.18)";
  for (let y = 0; y < h; y += 5) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
};

/** 알루미늄 프로파일 T슬롯 범프 */
const tslotPaint: Painter = (ctx, w, h) => {
  ctx.fillStyle = "#9a9a9a";
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#1a1a1a";
  ctx.fillRect(0, h * 0.4, w, h * 0.2);
  ctx.fillStyle = "#555";
  ctx.fillRect(0, h * 0.37, w, h * 0.03);
  ctx.fillRect(0, h * 0.6, w, h * 0.03);
};

/** 냉각 핀 범프 (세로 줄) */
const finPaint: Painter = (ctx, w, h) => {
  ctx.fillStyle = "#777";
  ctx.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 32) {
    ctx.fillStyle = "#e0e0e0";
    ctx.fillRect(x, 0, 14, h);
    ctx.fillStyle = "#202020";
    ctx.fillRect(x + 14, 0, 18, h);
  }
};

/** 장비 번호 라벨 스티커 (상표 없음) */
function labelTex(text: string, sub: string, accent: string): THREE.CanvasTexture {
  return canvasTex(
    `label:${text}:${sub}`,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = "#f4f4f2";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = accent;
      ctx.fillRect(0, 0, w, h * 0.22);
      ctx.fillStyle = "#111";
      ctx.font = `bold ${Math.floor(h * 0.24)}px monospace`;
      ctx.fillText(text, w * 0.06, h * 0.55);
      ctx.font = `${Math.floor(h * 0.12)}px monospace`;
      ctx.fillText(sub, w * 0.06, h * 0.78);
      ctx.fillStyle = "#111";
      for (let i = 0; i < 26; i++) ctx.fillRect(w * 0.06 + i * 8, h * 0.86, (i * 7) % 3 === 0 ? 4 : 2, h * 0.1);
    },
    true
  );
}

/* =====================================================================
 * 2. 재질
 * ===================================================================== */

interface MatOpts {
  roughness?: number;
  metalness?: number;
  bump?: THREE.Texture;
  bumpScale?: number;
  repeat?: [number, number];
  emissive?: number;
  emissiveIntensity?: number;
  transparent?: boolean;
  opacity?: number;
  side?: THREE.Side;
}

function texMat(map: THREE.Texture | null, o: MatOpts = {}, color = 0xffffff): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    color,
    map: map ?? undefined,
    roughness: o.roughness ?? 0.5,
    metalness: o.metalness ?? 0.2,
    bumpMap: o.bump ?? null,
    bumpScale: o.bumpScale ?? 0.002,
    emissive: o.emissive ?? 0x000000,
    emissiveIntensity: o.emissiveIntensity ?? 1,
    transparent: o.transparent ?? false,
    opacity: o.opacity ?? 1,
    side: o.side ?? THREE.FrontSide,
  });
  return m;
}

/** 장면에서 공유하는 재질 묶음 (텍스처는 캐시돼 한 번만 생성) */
export function makeDeviceMaterials() {
  const T = {
    brushedAlu: canvasTex("brushedAlu", 512, brushedPaint(0xb8bec6, 3)),
    brushedSteel: canvasTex("brushedSteel", 512, brushedPaint(0xd6dade, 5)),
    anodBlack: canvasTex("anodBlack", 256, grainPaint(0x1b1d21, 1, 0.07)),
    anodGrey: canvasTex("anodGrey", 256, grainPaint(0x4b5058, 2, 0.08)),
    powderGrey: canvasTex("powderGrey", 256, grainPaint(0x6e737b, 4, 0.1)),
    powderWhite: canvasTex("powderWhite", 256, grainPaint(0xe6e7e9, 6, 0.08)),
    polyBlack: canvasTex("polyBlack", 256, grainPaint(0x111214, 8, 0.1)),
    polyRed: canvasTex("polyRed", 256, grainPaint(0xa61b1b, 9, 0.09)),
    rubber: canvasTex("rubber", 256, grainPaint(0x0c0c0d, 10, 0.16, 14000)),
    knurl: canvasTex("knurl", 128, knurlPaint, false, [6, 2]),
    lensRing: canvasTex("lensRing", 512, lensRingPaint),
    germanium: canvasTex("germanium", 256, germaniumPaint),
    arGlass: canvasTex("arGlass", 256, arGlassPaint),
    sinter: canvasTex("sinter", 256, sinterPaint),
    tape: canvasTex("tape", 256, tapePaint),
    tslot: canvasTex("tslot", 64, tslotPaint, false, [1, 30]),
    fins: canvasTex("fins", 256, finPaint, false, [3, 1]),
  };
  return {
    T,
    alu: texMat(T.brushedAlu, { roughness: 0.32, metalness: 0.9, bump: T.brushedAlu, bumpScale: 0.0006 }),
    steel: texMat(T.brushedSteel, { roughness: 0.2, metalness: 0.95, bump: T.brushedSteel, bumpScale: 0.0004 }),
    anodBlack: texMat(T.anodBlack, { roughness: 0.48, metalness: 0.55 }),
    anodGrey: texMat(T.anodGrey, { roughness: 0.42, metalness: 0.6 }),
    powderGrey: texMat(T.powderGrey, { roughness: 0.62, metalness: 0.25 }),
    powderWhite: texMat(T.powderWhite, { roughness: 0.6, metalness: 0.1 }),
    polyBlack: texMat(T.polyBlack, { roughness: 0.7, metalness: 0.05 }),
    polyRed: texMat(T.polyRed, { roughness: 0.55, metalness: 0.05 }),
    rubber: texMat(T.rubber, { roughness: 0.92, metalness: 0.0 }),
    knurlBlack: texMat(T.polyBlack, { roughness: 0.6, metalness: 0.3, bump: T.knurl, bumpScale: 0.004 }),
    lensRing: texMat(T.lensRing, { roughness: 0.55, metalness: 0.3 }),
    germanium: texMat(T.germanium, { roughness: 0.06, metalness: 0.95 }),
    arGlass: texMat(T.arGlass, { roughness: 0.04, metalness: 0.9 }),
    sinter: texMat(T.sinter, { roughness: 0.95, metalness: 0.1, bump: T.sinter, bumpScale: 0.003 }),
    tape: texMat(T.tape, { roughness: 0.85, metalness: 0.0 }),
    tslot: texMat(T.brushedAlu, { roughness: 0.35, metalness: 0.85, bump: T.tslot, bumpScale: 0.004 }),
    finGrey: texMat(T.powderGrey, { roughness: 0.55, metalness: 0.4, bump: T.fins, bumpScale: 0.006 }),
    carbide: texMat(T.anodGrey, { roughness: 0.25, metalness: 0.9 }),
    clearPoly: new THREE.MeshPhysicalMaterial({ color: 0xdbeafe, roughness: 0.1, metalness: 0, transmission: 0.6, transparent: true, opacity: 0.55, thickness: 0.002 }),
    diffuser: texMat(null, { roughness: 0.35, metalness: 0.0, emissive: 0xffffff, emissiveIntensity: 0.12 }, 0xf1f5f9),
    brass: texMat(T.brushedSteel, { roughness: 0.3, metalness: 0.95 }, 0xd4a64a),
  };
}
export type DeviceMats = ReturnType<typeof makeDeviceMaterials>;

/* =====================================================================
 * 3. 형상 도우미 (단위: 장면 m, 길이 축 = Z, 장비 앞면 = -Z)
 * ===================================================================== */

export function cylZ(r0: number, r1: number, z0: number, z1: number, mat: THREE.Material, seg = 32, open = false): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, Math.abs(z1 - z0), seg, 1, open), mat);
  m.rotation.x = PI / 2;
  m.position.z = (z0 + z1) / 2;
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** 관(튜브): 내외경이 있는 원통 (링조명, 베어링 캡 등) */
export function tubeZ(ro: number, ri: number, z0: number, z1: number, mat: THREE.Material, seg = 40): THREE.Mesh {
  const pts = [
    new THREE.Vector2(ri, z0),
    new THREE.Vector2(ro, z0),
    new THREE.Vector2(ro, z1),
    new THREE.Vector2(ri, z1),
    new THREE.Vector2(ri, z0),
  ];
  const m = new THREE.Mesh(new THREE.LatheGeometry(pts, seg), mat);
  m.rotation.x = PI / 2; // 래이스 축 Y → Z
  m.castShadow = true;
  return m;
}

export function rbox(w: number, h: number, d: number, r: number, mat: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2, h / 2, d / 2) * 0.999), mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function hexNut(across: number, thick: number, z: number, mat: THREE.Material): THREE.Mesh {
  const m = cylZ(across / Math.sqrt(3), across / Math.sqrt(3), z - thick / 2, z + thick / 2, mat, 6);
  return m;
}

/** 원형 커넥터 (M8/M12) */
function connector(dia: number, len: number, mat: DeviceMats): THREE.Group {
  const g = new THREE.Group();
  g.add(cylZ(dia / 2, dia / 2, 0, len * 0.45, mat.steel, 20));
  g.add(cylZ(dia * 0.6, dia * 0.6, len * 0.45, len, mat.knurlBlack, 20));
  return g;
}

function labelPlate(w: number, h: number, text: string, sub: string, accent: string): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), texMat(labelTex(text, sub, accent), { roughness: 0.5, metalness: 0 }));
  return m;
}

/* =====================================================================
 * 4. 장비 모델
 * ===================================================================== */

/** CAM-1 OAK-D Pro W. 앞면(-Z)에 스테레오 렌즈 2개(기선 75 mm), 가운데 컬러, IR 프로젝터·LED */
export function buildOakDProW(mm: (v: number) => number, M: DeviceMats): THREE.Group {
  const { w, h, d, baselineMm } = REAL_DIMS.oakD;
  const g = new THREE.Group();
  const body = rbox(mm(h), mm(w), mm(d), mm(3), M.anodBlack);
  g.add(body);
  // 뒤쪽 방열 홈
  for (let i = 0; i < 9; i++) {
    const groove = new THREE.Mesh(new THREE.BoxGeometry(mm(h) * 0.7, mm(1.2), mm(0.6)), M.polyBlack);
    groove.position.set(0, mm(-36 + i * 9), mm(d) / 2 + mm(0.1));
    g.add(groove);
  }
  // 앞면 강화유리
  const glass = rbox(mm(h - 2), mm(w - 3), mm(0.8), mm(1.5), texMat(null, { roughness: 0.05, metalness: 0.6 }, 0x050608));
  glass.position.z = -mm(d) / 2 - mm(0.2);
  g.add(glass);
  const lens = (y: number, rOuter: number, rGlass: number) => {
    const ring = tubeZ(mm(rOuter), mm(rGlass), -mm(d) / 2 - mm(0.9), -mm(d) / 2 - mm(0.5), M.steel, 28);
    ring.position.y = y;
    const gl = cylZ(mm(rGlass), mm(rGlass), -mm(d) / 2 - mm(0.8), -mm(d) / 2 - mm(0.5), M.arGlass, 28);
    gl.position.y = y;
    g.add(ring, gl);
  };
  lens(-mm(baselineMm / 2), 4.3, 3.0);
  lens(mm(baselineMm / 2), 4.3, 3.0);
  lens(0, 5.0, 3.6);
  // IR 도트 프로젝터, IR LED (붉은 필터)
  const irMat = texMat(null, { roughness: 0.15, metalness: 0.4 }, 0x3b0b0b);
  for (const y of [-14, 14]) {
    const ir = cylZ(mm(2.2), mm(2.2), -mm(d) / 2 - mm(0.8), -mm(d) / 2 - mm(0.5), irMat, 16);
    ir.position.y = mm(y);
    g.add(ir);
  }
  // USB-C 포트(옆면), 1/4" 삼각대 나사(윗면)
  const usb = rbox(mm(3.2), mm(1.6), mm(9), mm(0.8), M.steel);
  usb.position.set(0, mm(w) / 2 + mm(0.4), 0);
  usb.rotation.x = PI / 2;
  g.add(usb);
  const tripod = cylZ(mm(3.2), mm(3.2), mm(d) / 2, mm(d) / 2 + mm(0.4), M.steel, 16);
  tripod.rotation.set(0, PI / 2, 0);
  tripod.position.set(mm(h) / 2 + mm(0.2), 0, 0);
  g.add(tripod);
  return g;
}

/** CAM-4 FLIR A50: 회색 본체, 앞 검은 베젤 + 게르마늄 렌즈, 뒤 M12 커넥터 2개 + RJ45, 바닥 냉각판 */
export function buildFlirA50(mm: (v: number) => number, M: DeviceMats): THREE.Group {
  const { l, w, h } = REAL_DIMS.flirA50;
  const g = new THREE.Group(); // 렌즈 방향 -Z, 길이 l이 Z축
  const body = rbox(mm(h), mm(w), mm(l - 16), mm(5), M.powderGrey);
  body.position.z = mm(8);
  g.add(body);
  // 옆면 방열 핀
  for (const sx of [-1, 1]) {
    const fin = rbox(mm(2.2), mm(w - 14), mm(54), mm(0.8), M.finGrey);
    fin.position.set(sx * (mm(h) / 2 + mm(0.8)), 0, mm(14));
    g.add(fin);
  }
  // 앞 베젤(검정) + 렌즈 경통 + 게르마늄
  const bez = rbox(mm(h), mm(w), mm(16), mm(5), M.anodBlack);
  bez.position.z = -mm(l) / 2 + mm(8);
  g.add(bez);
  g.add(tubeZ(mm(17), mm(12.5), -mm(l) / 2 - mm(6), -mm(l) / 2, M.knurlBlack, 40));
  g.add(cylZ(mm(12.5), mm(12.5), -mm(l) / 2 - mm(4.5), -mm(l) / 2 - mm(3.5), M.germanium, 40));
  // 시각 카메라(옵션) 작은 창
  const vis = cylZ(mm(3), mm(3), -mm(l) / 2 - mm(0.6), -mm(l) / 2 + mm(0.2), M.arGlass, 20);
  vis.position.set(mm(-18), mm(20), 0);
  g.add(vis);
  // 뒤판 커넥터
  for (const [y, dia] of [[-16, 12], [4, 12]] as const) {
    const c = connector(mm(dia), mm(12), M);
    c.position.set(0, mm(y), mm(l) / 2);
    g.add(c);
  }
  const rj = rbox(mm(10), mm(14), mm(6), mm(1), M.polyBlack);
  rj.position.set(0, mm(22), mm(l) / 2 + mm(2));
  g.add(rj);
  // 바닥(장착면) 냉각판
  const plate = rbox(mm(3), mm(w + 4), mm(l - 30), mm(1), M.anodGrey);
  plate.position.set(mm(h) / 2 + mm(1.5), 0, mm(10));
  g.add(plate);
  const lab = labelPlate(mm(40), mm(16), "CAM-4", "LWIR 95x74", "#f59e0b");
  lab.position.set(-mm(h) / 2 - mm(0.2), 0, mm(12));
  lab.rotation.y = -PI / 2;
  g.add(lab);
  return g;
}

/** INS-1 Vaisala HMP110: 스테인리스 Ø12x71, 끝에 소결 필터, 위 M8 커넥터, M12 너트 2개 */
export function buildHmp110(mm: (v: number) => number, M: DeviceMats): THREE.Group {
  const { dia, len } = REAL_DIMS.hmp110;
  const g = new THREE.Group(); // 감지 끝 -Z
  g.add(cylZ(mm(dia / 2), mm(dia / 2), -mm(len) + mm(16), 0, M.steel, 28));
  g.add(cylZ(mm(dia / 2), mm(dia / 2), -mm(len), -mm(len) + mm(16), M.sinter, 28));
  g.add(cylZ(mm(dia / 2) * 0.9, mm(dia / 2) * 0.9, -mm(len) - mm(0.5), -mm(len), M.sinter, 28));
  g.add(hexNut(mm(17), mm(5), -mm(14), M.steel));
  g.add(hexNut(mm(17), mm(5), -mm(4), M.steel));
  const c = connector(mm(8), mm(14), M);
  g.add(c);
  return g;
}

/** CAM-2: Basler ace 2 본체 + C마운트 렌즈 + CCS LDR2-42 링조명. 앞(-Z) 끝이 링조명 발광면 */
export function buildCam2(mm: (v: number) => number, M: DeviceMats): { group: THREE.Group; sectorMats: THREE.MeshStandardMaterial[]; length: number } {
  const { l, w } = REAL_DIMS.basler;
  const L = REAL_DIMS.cmountLens;
  const Rg = REAL_DIMS.ccsRing;
  const g = new THREE.Group();
  // z=0 링조명 앞면, +Z 쪽으로 렌즈 → 본체
  const ringZ1 = Rg.h;
  const lensZ1 = ringZ1 + L.len - 6; // 렌즈 앞부분이 링 안쪽으로 6 mm 들어감 [추정]
  const bodyZ1 = lensZ1 + l;
  // 링조명
  g.add(tubeZ(mm(Rg.od / 2), mm(Rg.id / 2), 0, mm(Rg.h), M.anodBlack, 48));
  const sectorColors = [0xf8fafc, 0xfbbf24, 0xa855f7, 0x7dd3fc];
  const sectorMats: THREE.MeshStandardMaterial[] = [];
  for (let k = 0; k < 4; k++) {
    const sm = texMat(null, { roughness: 0.3, metalness: 0, emissive: sectorColors[k], emissiveIntensity: 0.08, side: THREE.DoubleSide }, 0xe2e8f0);
    sectorMats.push(sm);
    const seg = new THREE.Mesh(new THREE.RingGeometry(mm(Rg.id / 2 + 1.5), mm(Rg.od / 2 - 2.5), 16, 1, (k * PI) / 2 + 0.04, PI / 2 - 0.08), sm);
    seg.position.z = -mm(0.15);
    seg.rotation.x = PI; // 발광면이 -Z를 보게
    g.add(seg);
  }
  const cable = cylZ(mm(2.2), mm(2.2), mm(4), mm(30), M.rubber, 12);
  cable.rotation.set(0, PI / 2, 0);
  cable.position.set(mm(Rg.od / 2 + 12), 0, mm(9));
  g.add(cable);
  // C마운트 렌즈: 앞 경통 + 조리개·포커스 링 + 마운트
  const lz0 = ringZ1 - 6;
  g.add(cylZ(mm(L.dia / 2 - 3), mm(L.dia / 2 - 3), mm(lz0), mm(lz0 + 6), M.anodBlack, 32));
  g.add(cylZ(mm(7), mm(7), mm(lz0) - mm(0.4), mm(lz0), M.arGlass, 32));
  g.add(cylZ(mm(L.dia / 2), mm(L.dia / 2), mm(lz0 + 6), mm(lz0 + 17), M.lensRing, 48));
  g.add(cylZ(mm(L.dia / 2 - 1), mm(L.dia / 2 - 1), mm(lz0 + 17), mm(lz0 + 28), M.knurlBlack, 48));
  g.add(cylZ(mm(13), mm(13), mm(lz0 + 28), mm(lensZ1), M.steel, 32));
  // 카메라 본체 29x29x42.8
  const body = rbox(mm(w), mm(w), mm(l - 3), mm(1.6), M.anodGrey);
  body.position.z = mm(lensZ1 + (l - 3) / 2);
  g.add(body);
  const front = rbox(mm(w + 0.6), mm(w + 0.6), mm(3), mm(1), M.alu);
  front.position.z = mm(lensZ1 + 1.5);
  g.add(front);
  for (const [dx, dy] of [[-10, -10], [10, -10], [-10, 10], [10, 10]]) {
    const screw = cylZ(mm(1.1), mm(1.1), mm(lensZ1) - mm(0.3), mm(lensZ1), M.steel, 10);
    screw.position.set(mm(dx), mm(dy), 0);
    g.add(screw);
  }
  // 뒤판: USB3 Micro-B(나사 고정) + I/O 커넥터 + 상태 LED
  const usb = rbox(mm(12), mm(5), mm(3), mm(0.8), M.steel);
  usb.position.set(0, mm(-5), mm(bodyZ1 + 1));
  const io = connector(mm(8), mm(10), M);
  io.position.set(0, mm(7), mm(bodyZ1));
  const led = new THREE.Mesh(new THREE.SphereGeometry(mm(1), 8, 8), new THREE.MeshBasicMaterial({ color: 0x22c55e }));
  led.position.set(mm(9), mm(-9), mm(bodyZ1) + mm(0.3));
  g.add(usb, io, led);
  const lab = labelPlate(mm(26), mm(12), "CAM-2", "RGB 5MP", "#a855f7");
  lab.position.set(mm(w / 2) + mm(0.1), 0, mm(lensZ1 + l / 2));
  lab.rotation.y = PI / 2;
  g.add(lab);
  return { group: g, sectorMats, length: bodyZ1 + 10 };
}

/** CAM-3 scanCONTROL 25x0: 하우징 96(높이, 빔 방향) x 85 x 33. 아래(-Z)에 레이저 창, 비스듬한 수광 창 */
export function buildScanControl(mm: (v: number) => number, M: DeviceMats): { group: THREE.Group; laserExitX: number; length: number } {
  const { h, w, t } = REAL_DIMS.scanControl;
  const g = new THREE.Group(); // z=0 하우징 아랫면, +Z로 96 mm
  const body = rbox(mm(w), mm(t), mm(h), mm(3), M.anodBlack);
  body.position.z = mm(h / 2);
  g.add(body);
  // 옆판(회색) 2장
  for (const sy of [-1, 1]) {
    const side = rbox(mm(w - 6), mm(1.2), mm(h - 10), mm(0.5), M.anodGrey);
    side.position.set(0, sy * (mm(t) / 2 + mm(0.4)), mm(h / 2));
    g.add(side);
  }
  // 아랫면: 레이저 출사 창(한쪽 끝), 수광 창은 반대쪽 경사면
  const laserX = -w / 2 + 14;
  const laserWin = rbox(mm(8), mm(14), mm(1), mm(0.5), texMat(null, { roughness: 0.05, metalness: 0.3 }, 0x7f1d1d));
  laserWin.position.set(mm(laserX), 0, -mm(0.3));
  g.add(laserWin);
  const camBlock = rbox(mm(30), mm(t - 2), mm(18), mm(2), M.anodBlack);
  camBlock.position.set(mm(w / 2 - 18), 0, mm(6));
  camBlock.rotation.y = -0.35;
  g.add(camBlock);
  const camWin = rbox(mm(20), mm(18), mm(0.8), mm(1), M.arGlass);
  camWin.position.set(mm(w / 2 - 20), 0, -mm(1.2));
  camWin.rotation.y = -0.35;
  g.add(camWin);
  // 윗면 커넥터 2개 + 장착 구멍
  for (const x of [-18, 18]) {
    const c = connector(mm(12), mm(14), M);
    c.position.set(mm(x), 0, mm(h));
    g.add(c);
  }
  for (const x of [-30, 30]) {
    const hole = cylZ(mm(2.6), mm(2.6), mm(h / 2) - mm(0.2), mm(h / 2) + mm(0.2), M.polyBlack, 12);
    hole.rotation.set(PI / 2, 0, 0);
    hole.position.set(mm(x), mm(t / 2) + mm(1), mm(h / 2));
    g.add(hole);
  }
  const lab = labelPlate(mm(36), mm(16), "CAM-3", "LASER 2D/3D", "#ef4444");
  lab.position.set(0, -mm(t / 2) - mm(1.1), mm(h * 0.62));
  lab.rotation.x = PI / 2;
  g.add(lab);
  return { group: g, laserExitX: mm(laserX), length: h };
}

/** 접촉 프로브 공통 (INS-2, INS-5): 몸체 + 널링 손잡이 + 케이블 + 끝 슬리브(눌리면 들어감) */
function probeBody(
  mm: (v: number) => number,
  M: DeviceMats,
  dia: number,
  len: number,
  accent: THREE.Material
): { group: THREE.Group; sleeve: THREE.Group } {
  const g = new THREE.Group(); // z=0 접촉점, +Z로 len
  const sleeve = new THREE.Group();
  g.add(sleeve);
  g.add(cylZ(mm(dia / 2), mm(dia / 2), mm(16), mm(len - 14), M.polyBlack, 32));
  g.add(cylZ(mm(dia / 2 + 0.6), mm(dia / 2 + 0.6), mm(26), mm(46), M.knurlBlack, 32));
  g.add(cylZ(mm(dia / 2 + 0.7), mm(dia / 2 + 0.7), mm(len - 18), mm(len - 14), accent, 32));
  g.add(cylZ(mm(dia / 2 - 2), mm(4), mm(len - 14), mm(len), M.rubber, 24)); // 케이블 부츠
  return { group: g, sleeve };
}

/** INS-2 Elcometer 224 분리형 조도 프로브 [추정]: 평평한 받침 링 안의 텅스텐카바이드 침 */
export function buildRoughnessProbe(mm: (v: number) => number, M: DeviceMats) {
  const { dia, len } = REAL_DIMS.el224Probe;
  const p = probeBody(mm, M, dia, len, M.polyRed);
  p.sleeve.add(tubeZ(mm(dia / 2 + 1.5), mm(4), 0, mm(4), M.steel, 40)); // 평판 받침 링
  p.sleeve.add(cylZ(mm(dia / 2), mm(dia / 2), mm(4), mm(16), M.steel, 32));
  p.sleeve.add(cylZ(mm(0.25), mm(1.6), -mm(0.6), mm(5), M.carbide, 16)); // 침
  return p;
}

/** INS-5 Elcometer 456 분리형 F 프로브 [추정]: V홈 슬리브 + 접촉점 */
export function buildDftProbe(mm: (v: number) => number, M: DeviceMats) {
  const { dia, sleeveDia, len } = REAL_DIMS.el456Probe;
  const p = probeBody(mm, M, dia, len, M.polyRed);
  p.sleeve.add(cylZ(mm(sleeveDia / 2 - 3), mm(sleeveDia / 2), mm(1), mm(16), M.steel, 32));
  // V홈 (곡면 측정용) 2개 표시
  for (const sx of [-1, 1]) {
    const v = new THREE.Mesh(new THREE.BoxGeometry(mm(1.2), mm(sleeveDia + 1), mm(2)), M.polyBlack);
    v.position.set(sx * mm(3), 0, mm(1.5));
    v.rotation.y = sx * 0.6;
    p.sleeve.add(v);
  }
  p.sleeve.add(cylZ(mm(1.6), mm(1.6), -mm(0.3), mm(1.5), texMat(null, { roughness: 0.15, metalness: 0.2 }, 0x9f1239), 16)); // 루비 접촉구
  return p;
}

/** INS-3 분진 테이프 롤러 헤드 [추정]: 테이프 폭 25 mm, 고무 롤러, 압축 스프링, 테이프 릴 */
export function buildDustTapeHead(mm: (v: number) => number, M: DeviceMats) {
  const { tapeW, rollerDia, reelDia, len } = REAL_DIMS.dustHead;
  const g = new THREE.Group();
  const sleeve = new THREE.Group();
  g.add(sleeve);
  const housing = rbox(mm(30), mm(tapeW + 12), mm(len - 34), mm(3), M.alu);
  housing.position.z = mm(34 + (len - 34) / 2);
  g.add(housing);
  // 스프링 (나선)
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 120; i++) {
    const a = (i / 120) * PI * 2 * 6;
    pts.push(new THREE.Vector3(Math.cos(a) * mm(6), Math.sin(a) * mm(6), mm(20 + (i / 120) * 14)));
  }
  const spring = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 240, mm(0.7), 6), M.steel);
  g.add(spring);
  // 포크 + 롤러 (롤러 축 = Y, 테이프 폭 방향)
  for (const sy of [-1, 1]) {
    const fork = rbox(mm(8), mm(3), mm(26), mm(1), M.alu);
    fork.position.set(0, sy * mm(tapeW / 2 + 5), mm(rollerDia / 2 + 10));
    sleeve.add(fork);
  }
  const roller = new THREE.Mesh(new THREE.CylinderGeometry(mm(rollerDia / 2), mm(rollerDia / 2), mm(tapeW + 4), 36), M.rubber);
  roller.position.z = mm(rollerDia / 2);
  sleeve.add(roller);
  const tapeOnRoller = new THREE.Mesh(
    new THREE.CylinderGeometry(mm(rollerDia / 2 + 0.25), mm(rollerDia / 2 + 0.25), mm(tapeW), 36, 1, true, PI * 0.9, PI * 1.2),
    M.tape
  );
  tapeOnRoller.position.z = mm(rollerDia / 2);
  sleeve.add(tapeOnRoller);
  // 테이프 릴
  const reel = new THREE.Mesh(new THREE.CylinderGeometry(mm(reelDia / 2), mm(reelDia / 2), mm(tapeW), 40), M.tape);
  reel.position.set(mm(26), 0, mm(len - 20));
  const core = new THREE.Mesh(new THREE.CylinderGeometry(mm(9), mm(9), mm(tapeW + 2), 24), M.polyRed);
  core.position.copy(reel.position);
  g.add(reel, core);
  return { group: g, sleeve };
}

/** INS-4 Bresle 패치 부착기 [추정]: 흰 몸체, 52x52 패치(검은 폼 테두리 + 투명 필름 + 시험 칸), 시린지 펌프 */
export function buildBresleApplicator(mm: (v: number) => number, M: DeviceMats) {
  const { patch, bodyW, len } = REAL_DIMS.bresle;
  const g = new THREE.Group();
  const sleeve = new THREE.Group();
  g.add(sleeve);
  const body = rbox(mm(bodyW), mm(bodyW), mm(len - 12), mm(4), M.powderWhite);
  body.position.z = mm(12 + (len - 12) / 2);
  g.add(body);
  const pad = rbox(mm(patch), mm(patch), mm(5), mm(2), M.rubber);
  pad.position.z = mm(7);
  sleeve.add(pad);
  // 패치: 폼 테두리(검정) + 가운데 투명 필름 시험 칸 Ø40 (1250 mm²)
  const foam = new THREE.Mesh(new THREE.BoxGeometry(mm(patch), mm(patch), mm(2)), M.polyBlack);
  foam.position.z = mm(2.5);
  sleeve.add(foam);
  const cell = cylZ(mm(20), mm(20), mm(0.2), mm(1.6), M.clearPoly, 40);
  sleeve.add(cell);
  // 시린지 펌프 (투명 통 + 피스톤)
  const barrel = cylZ(mm(6), mm(6), mm(20), mm(66), M.clearPoly, 24);
  barrel.position.x = mm(bodyW / 2 + 8);
  const plunger = cylZ(mm(4.5), mm(4.5), mm(30), mm(72), M.polyBlack, 20);
  plunger.position.x = mm(bodyW / 2 + 8);
  const needle = cylZ(mm(0.5), mm(0.5), mm(6), mm(20), M.steel, 8);
  needle.position.x = mm(bodyW / 2 + 8);
  needle.rotation.y = 0.5;
  g.add(barrel, plunger, needle);
  const lab = labelPlate(mm(30), mm(14), "INS-4", "BRESLE 1250", "#22d3ee");
  lab.position.set(0, -mm(bodyW / 2) - mm(0.2), mm(len - 20));
  lab.rotation.x = PI / 2;
  g.add(lab);
  return { group: g, sleeve };
}

/** 알루미늄 프로파일 (20x20 T슬롯) */
export function profile20(lenM: number, axis: "x" | "y" | "z", M: DeviceMats): THREE.Mesh {
  const s = 0.02;
  const geo = axis === "x" ? new THREE.BoxGeometry(lenM, s, s) : axis === "y" ? new THREE.BoxGeometry(s, lenM, s) : new THREE.BoxGeometry(s, s, lenM);
  const m = new THREE.Mesh(geo, M.tslot);
  m.castShadow = true;
  return m;
}
