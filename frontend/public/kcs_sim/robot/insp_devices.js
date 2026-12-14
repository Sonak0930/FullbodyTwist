// 자동 생성: dashboard_mingyu src (InspectionRigBuilder·RealDeviceModels·WiperToolBuilder·RollerToolBuilder·toolCatalog)를 esbuild로 묶음. 직접 고치지 말 것
// dashboard_mingyu/src/features/tooling/infrastructure/InspectionRigBuilder.ts
import * as THREE3 from "three";

// dashboard_mingyu/src/features/tooling/domain/toolCatalog.ts
var REVOLVER_SLOTS = [
  {
    id: "CAM-2",
    slotIndex: 0,
    angleDeg: 0,
    name_ko: "\uADFC\uC811 RGB + 4\uBAA8\uB4DC \uC870\uBA85 \uB9C1",
    contact: false,
    standoffMm: 22,
    pushStrokeMm: 0,
    tcpOffsetMm: [13.5, 0, -96],
    switchCostSec: 1.2,
    decisionHint: "\uD45C\uBA74\xB7\uC720\uBD84(UV)\xB7\uB204\uB77D \uADFC\uC811 \uC815\uBC00 \uC7AC\uD310\uC815 \u2192 CAM-2 \uD68C\uC804",
    colorHex: "#a855f7"
  },
  {
    id: "CAM-3",
    slotIndex: 1,
    angleDeg: 60,
    name_ko: "\uB808\uC774\uC800 \uB77C\uC778 3D \uD504\uB85C\uD30C\uC77C\uB7EC",
    contact: false,
    standoffMm: 25,
    pushStrokeMm: 0,
    tcpOffsetMm: [13.5, 0, -98],
    switchCostSec: 1.2,
    decisionHint: "\uB367\uC0B4 \uB192\uC774\xB7\uBAA8\uC11C\uB9AC \uBC18\uACBD(R\u22652mm) \uC560\uB9E4 \u2192 CAM-3 \uB808\uC774\uC800 \uC804\uD658",
    colorHex: "#f87171"
  },
  {
    id: "INS-2",
    slotIndex: 2,
    angleDeg: 120,
    name_ko: "\uC870\uB3C4 \uAC8C\uC774\uC9C0 (\uCE68\uD615)",
    contact: true,
    standoffMm: 0,
    pushStrokeMm: 12,
    tcpOffsetMm: [13.5, 0, -108],
    switchCostSec: 1.2,
    decisionHint: "\uBE14\uB77C\uC2A4\uD305 \uD6C4 \uC870\uB3C4(30\u201375 \u03BCm) \uACC4\uCE21 \u2192 INS-2 \uCE68\uD615 \uBC00\uC5B4\uB0B4\uAE30",
    colorHex: "#e2e8f0"
  },
  {
    id: "INS-3",
    slotIndex: 3,
    angleDeg: 180,
    name_ko: "\uBD84\uC9C4 \uD14C\uC774\uD504 \uC720\uB2DB",
    contact: true,
    standoffMm: 0,
    pushStrokeMm: 12,
    tcpOffsetMm: [13.5, 0, -108],
    switchCostSec: 1.2,
    decisionHint: "\uCCAD\uC18C \uD6C4 \uBD84\uC9C4 \uB4F1\uAE09(\u22641) \uCC44\uCDE8 \u2192 INS-3 \uD14C\uC774\uD504 \uC555\uCC29 \uC804\uD658",
    colorHex: "#fef08a"
  },
  {
    id: "INS-4",
    slotIndex: 4,
    angleDeg: -120,
    name_ko: "\uC5FC\uBD84 \uCE21\uC815 \uC140 (Bresle)",
    contact: true,
    standoffMm: 0,
    pushStrokeMm: 12,
    tcpOffsetMm: [13.5, 0, -108],
    switchCostSec: 1.2,
    decisionHint: "\uAC00\uC6A9\uC131 \uC5FC\uBD84(NaCl \u2264 50 mg/m\xB2) \uCE21\uC815 \u2192 INS-4 Bresle \uBC00\uCC29",
    colorHex: "#22d3ee"
  },
  {
    id: "INS-5",
    slotIndex: 5,
    angleDeg: -60,
    name_ko: "\uB3C4\uB9C9 \uB450\uAED8 \uAC8C\uC774\uC9C0 (DFT)",
    contact: true,
    standoffMm: 0,
    pushStrokeMm: 12,
    tcpOffsetMm: [13.5, 0, -108],
    switchCostSec: 1.2,
    decisionHint: "90/10 \uADDC\uCE59 \xB7 NDFT 320 \u03BCm \uACA9\uC790 \uCE21\uC815 \u2192 INS-5 \uD504\uB85C\uBE0C \uC778\uCD9C",
    colorHex: "#f87171"
  }
];
var PI = Math.PI;
var TOOL_RACK_SLOTS = [
  { slotNo: 1, toolId: "09_solvent_wiper", key: "solvent_wiper", bxMm: 320, byMm: 19, range: [302, 2, 338, 36], dockYaw: 0 },
  { slotNo: 2, toolId: "01_needle_scaler", key: "needle_scaler", bxMm: 360, byMm: 19, range: [342, 2, 378, 36], dockYaw: PI },
  { slotNo: 3, toolId: "02_disc_grinder", key: "scraper", bxMm: 320, byMm: 57, range: [302, 40, 338, 74], dockYaw: PI },
  { slotNo: 4, toolId: "03_power_wire_brush", key: "disc_grinder", bxMm: 360, byMm: 57, range: [342, 40, 378, 74], dockYaw: -PI / 2 },
  { slotNo: 5, toolId: "04_blasting_nozzle", key: "tool4", bxMm: 320, byMm: 95, range: [302, 78, 338, 112], dockYaw: -PI / 2 },
  { slotNo: 6, toolId: "05_vacuum_air_nozzle", key: "tool5", bxMm: 360, byMm: 95, range: [342, 78, 378, 112], dockYaw: -PI / 2 },
  { slotNo: 7, toolId: "06_pressure_fed_stripe_brush", key: "tool6", bxMm: 320, byMm: 133, range: [302, 116, 338, 150], dockYaw: PI / 2 },
  { slotNo: 8, toolId: "07_airless_spray_gun", key: "tool7", bxMm: 360, byMm: 133, range: [342, 116, 378, 150], dockYaw: 0 },
  { slotNo: 8, toolId: "08_multi_inspector", key: "multi_inspector", bxMm: 360, byMm: 133, range: [342, 116, 378, 150], dockYaw: 0 }
];
var PAD_LABELS = {
  "09_solvent_wiper": "DEGREASE",
  "01_needle_scaler": "NEEDLE",
  "02_disc_grinder": "GRINDER",
  "03_power_wire_brush": "WIRE BRUSH",
  "04_blasting_nozzle": "BLAST",
  "05_vacuum_air_nozzle": "VACUUM",
  "06_pressure_fed_stripe_brush": "ROLLER",
  "07_airless_spray_gun": "SPRAY",
  "CAM-2": "RGB CAM",
  "CAM-3": "LASER 3D",
  "INS-2": "ROUGHNESS",
  "INS-3": "DUST",
  "INS-4": "SALT",
  "INS-5": "DFT",
  pen_v41: "STYLUS"
};
var INSP_SHORT_NAMES = {
  "CAM-2": "\uADFC\uC811 \uCE74\uBA54\uB77C",
  "CAM-3": "3D \uB808\uC774\uC800",
  "INS-2": "\uC870\uB3C4",
  "INS-3": "\uBD84\uC9C4",
  "INS-4": "\uC5FC\uBD84",
  "INS-5": "\uB3C4\uB9C9 \uB450\uAED8"
};

// dashboard_mingyu/src/features/robot/infrastructure/MountFixtureBuilder.ts
import * as THREE from "three";

// dashboard_mingyu/src/features/tooling/infrastructure/RealDeviceModels.ts
import * as THREE2 from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
var PI2 = Math.PI;
var REAL_DIMS = {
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
  el456Probe: { dia: 16, sleeveDia: 20, len: 75 }
};
var texCache = /* @__PURE__ */ new Map();
function rand(seed) {
  let s = seed >>> 0;
  return () => {
    s = s * 1664525 + 1013904223 >>> 0;
    return s / 4294967296;
  };
}
function canvasTex(key, size, paint, srgb = true, repeat = [1, 1]) {
  const hit = texCache.get(key);
  if (hit) return hit;
  const cv = document.createElement("canvas");
  cv.width = size;
  cv.height = size;
  const ctx = cv.getContext("2d");
  paint(ctx, size, size);
  const t = new THREE2.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE2.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = 4;
  if (srgb) t.colorSpace = THREE2.SRGBColorSpace;
  texCache.set(key, t);
  return t;
}
var hex = (c) => `#${c.toString(16).padStart(6, "0")}`;
function brushedPaint(base, seed) {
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
function grainPaint(base, seed, amp, dots = 9e3) {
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
var knurlPaint = (ctx, w, h) => {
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
var lensRingPaint = (ctx, w, h) => {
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
var germaniumPaint = (ctx, w, h) => {
  const g = ctx.createRadialGradient(w * 0.42, h * 0.38, 4, w / 2, h / 2, w / 2);
  g.addColorStop(0, "#5b4a6b");
  g.addColorStop(0.35, "#2c3b3a");
  g.addColorStop(0.7, "#231b2b");
  g.addColorStop(1, "#0d0b10");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
};
var arGlassPaint = (ctx, w, h) => {
  const g = ctx.createRadialGradient(w * 0.35, h * 0.32, 2, w / 2, h / 2, w / 2);
  g.addColorStop(0, "#6d7bd8");
  g.addColorStop(0.3, "#1d2a6b");
  g.addColorStop(0.75, "#090d1f");
  g.addColorStop(1, "#020308");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
};
var sinterPaint = grainPaint(13225169, 11, 0.45, 2e4);
var tapePaint = (ctx, w, h) => {
  grainPaint(15722184, 7, 0.12, 6e3)(ctx, w, h);
  ctx.strokeStyle = "rgba(120,100,60,0.18)";
  for (let y = 0; y < h; y += 5) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
};
var tslotPaint = (ctx, w, h) => {
  ctx.fillStyle = "#9a9a9a";
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#1a1a1a";
  ctx.fillRect(0, h * 0.4, w, h * 0.2);
  ctx.fillStyle = "#555";
  ctx.fillRect(0, h * 0.37, w, h * 0.03);
  ctx.fillRect(0, h * 0.6, w, h * 0.03);
};
var finPaint = (ctx, w, h) => {
  ctx.fillStyle = "#777";
  ctx.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 32) {
    ctx.fillStyle = "#e0e0e0";
    ctx.fillRect(x, 0, 14, h);
    ctx.fillStyle = "#202020";
    ctx.fillRect(x + 14, 0, 18, h);
  }
};
function labelTex(text, sub, accent) {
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
      for (let i = 0; i < 26; i++) ctx.fillRect(w * 0.06 + i * 8, h * 0.86, i * 7 % 3 === 0 ? 4 : 2, h * 0.1);
    },
    true
  );
}
function texMat(map, o = {}, color = 16777215) {
  const m = new THREE2.MeshStandardMaterial({
    color,
    map: map ?? void 0,
    roughness: o.roughness ?? 0.5,
    metalness: o.metalness ?? 0.2,
    bumpMap: o.bump ?? null,
    bumpScale: o.bumpScale ?? 2e-3,
    emissive: o.emissive ?? 0,
    emissiveIntensity: o.emissiveIntensity ?? 1,
    transparent: o.transparent ?? false,
    opacity: o.opacity ?? 1,
    side: o.side ?? THREE2.FrontSide
  });
  return m;
}
function makeDeviceMaterials() {
  const T = {
    brushedAlu: canvasTex("brushedAlu", 512, brushedPaint(12107462, 3)),
    brushedSteel: canvasTex("brushedSteel", 512, brushedPaint(14080734, 5)),
    anodBlack: canvasTex("anodBlack", 256, grainPaint(1776929, 1, 0.07)),
    anodGrey: canvasTex("anodGrey", 256, grainPaint(4935768, 2, 0.08)),
    powderGrey: canvasTex("powderGrey", 256, grainPaint(7238523, 4, 0.1)),
    powderWhite: canvasTex("powderWhite", 256, grainPaint(15132649, 6, 0.08)),
    polyBlack: canvasTex("polyBlack", 256, grainPaint(1118740, 8, 0.1)),
    polyRed: canvasTex("polyRed", 256, grainPaint(10885915, 9, 0.09)),
    rubber: canvasTex("rubber", 256, grainPaint(789517, 10, 0.16, 14e3)),
    knurl: canvasTex("knurl", 128, knurlPaint, false, [6, 2]),
    lensRing: canvasTex("lensRing", 512, lensRingPaint),
    germanium: canvasTex("germanium", 256, germaniumPaint),
    arGlass: canvasTex("arGlass", 256, arGlassPaint),
    sinter: canvasTex("sinter", 256, sinterPaint),
    tape: canvasTex("tape", 256, tapePaint),
    tslot: canvasTex("tslot", 64, tslotPaint, false, [1, 30]),
    fins: canvasTex("fins", 256, finPaint, false, [3, 1])
  };
  return {
    T,
    alu: texMat(T.brushedAlu, { roughness: 0.32, metalness: 0.9, bump: T.brushedAlu, bumpScale: 6e-4 }),
    steel: texMat(T.brushedSteel, { roughness: 0.2, metalness: 0.95, bump: T.brushedSteel, bumpScale: 4e-4 }),
    anodBlack: texMat(T.anodBlack, { roughness: 0.48, metalness: 0.55 }),
    anodGrey: texMat(T.anodGrey, { roughness: 0.42, metalness: 0.6 }),
    powderGrey: texMat(T.powderGrey, { roughness: 0.62, metalness: 0.25 }),
    powderWhite: texMat(T.powderWhite, { roughness: 0.6, metalness: 0.1 }),
    polyBlack: texMat(T.polyBlack, { roughness: 0.7, metalness: 0.05 }),
    polyRed: texMat(T.polyRed, { roughness: 0.55, metalness: 0.05 }),
    rubber: texMat(T.rubber, { roughness: 0.92, metalness: 0 }),
    knurlBlack: texMat(T.polyBlack, { roughness: 0.6, metalness: 0.3, bump: T.knurl, bumpScale: 4e-3 }),
    lensRing: texMat(T.lensRing, { roughness: 0.55, metalness: 0.3 }),
    germanium: texMat(T.germanium, { roughness: 0.06, metalness: 0.95 }),
    arGlass: texMat(T.arGlass, { roughness: 0.04, metalness: 0.9 }),
    sinter: texMat(T.sinter, { roughness: 0.95, metalness: 0.1, bump: T.sinter, bumpScale: 3e-3 }),
    tape: texMat(T.tape, { roughness: 0.85, metalness: 0 }),
    tslot: texMat(T.brushedAlu, { roughness: 0.35, metalness: 0.85, bump: T.tslot, bumpScale: 4e-3 }),
    finGrey: texMat(T.powderGrey, { roughness: 0.55, metalness: 0.4, bump: T.fins, bumpScale: 6e-3 }),
    carbide: texMat(T.anodGrey, { roughness: 0.25, metalness: 0.9 }),
    clearPoly: new THREE2.MeshPhysicalMaterial({ color: 14412542, roughness: 0.1, metalness: 0, transmission: 0.6, transparent: true, opacity: 0.55, thickness: 2e-3 }),
    diffuser: texMat(null, { roughness: 0.35, metalness: 0, emissive: 16777215, emissiveIntensity: 0.12 }, 15857145),
    brass: texMat(T.brushedSteel, { roughness: 0.3, metalness: 0.95 }, 13936202)
  };
}
function cylZ(r0, r1, z0, z1, mat, seg = 32, open = false) {
  const m = new THREE2.Mesh(new THREE2.CylinderGeometry(r1, r0, Math.abs(z1 - z0), seg, 1, open), mat);
  m.rotation.x = PI2 / 2;
  m.position.z = (z0 + z1) / 2;
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}
function tubeZ(ro, ri, z0, z1, mat, seg = 40) {
  const pts = [
    new THREE2.Vector2(ri, z0),
    new THREE2.Vector2(ro, z0),
    new THREE2.Vector2(ro, z1),
    new THREE2.Vector2(ri, z1),
    new THREE2.Vector2(ri, z0)
  ];
  const m = new THREE2.Mesh(new THREE2.LatheGeometry(pts, seg), mat);
  m.rotation.x = PI2 / 2;
  m.castShadow = true;
  return m;
}
function rbox(w, h, d, r, mat) {
  const m = new THREE2.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2, h / 2, d / 2) * 0.999), mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}
function connector(dia, len, mat) {
  const g = new THREE2.Group();
  g.add(cylZ(dia / 2, dia / 2, 0, len * 0.45, mat.steel, 20));
  g.add(cylZ(dia * 0.6, dia * 0.6, len * 0.45, len, mat.knurlBlack, 20));
  return g;
}
function labelPlate(w, h, text, sub, accent) {
  const m = new THREE2.Mesh(new THREE2.PlaneGeometry(w, h), texMat(labelTex(text, sub, accent), { roughness: 0.5, metalness: 0 }));
  return m;
}
function buildCam2(mm, M) {
  const { l, w } = REAL_DIMS.basler;
  const L = REAL_DIMS.cmountLens;
  const Rg = REAL_DIMS.ccsRing;
  const g = new THREE2.Group();
  const ringZ1 = Rg.h;
  const lensZ1 = ringZ1 + L.len - 6;
  const bodyZ1 = lensZ1 + l;
  g.add(tubeZ(mm(Rg.od / 2), mm(Rg.id / 2), 0, mm(Rg.h), M.anodBlack, 48));
  const sectorColors = [16317180, 16498468, 11032055, 8246268];
  const sectorMats = [];
  for (let k = 0; k < 4; k++) {
    const sm = texMat(null, { roughness: 0.3, metalness: 0, emissive: sectorColors[k], emissiveIntensity: 0.08, side: THREE2.DoubleSide }, 14870768);
    sectorMats.push(sm);
    const seg = new THREE2.Mesh(new THREE2.RingGeometry(mm(Rg.id / 2 + 1.5), mm(Rg.od / 2 - 2.5), 16, 1, k * PI2 / 2 + 0.04, PI2 / 2 - 0.08), sm);
    seg.position.z = -mm(0.15);
    seg.rotation.x = PI2;
    g.add(seg);
  }
  const cable = cylZ(mm(2.2), mm(2.2), mm(4), mm(30), M.rubber, 12);
  cable.rotation.set(0, PI2 / 2, 0);
  cable.position.set(mm(Rg.od / 2 + 12), 0, mm(9));
  g.add(cable);
  const lz0 = ringZ1 - 6;
  g.add(cylZ(mm(L.dia / 2 - 3), mm(L.dia / 2 - 3), mm(lz0), mm(lz0 + 6), M.anodBlack, 32));
  g.add(cylZ(mm(7), mm(7), mm(lz0) - mm(0.4), mm(lz0), M.arGlass, 32));
  g.add(cylZ(mm(L.dia / 2), mm(L.dia / 2), mm(lz0 + 6), mm(lz0 + 17), M.lensRing, 48));
  g.add(cylZ(mm(L.dia / 2 - 1), mm(L.dia / 2 - 1), mm(lz0 + 17), mm(lz0 + 28), M.knurlBlack, 48));
  g.add(cylZ(mm(13), mm(13), mm(lz0 + 28), mm(lensZ1), M.steel, 32));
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
  const usb = rbox(mm(12), mm(5), mm(3), mm(0.8), M.steel);
  usb.position.set(0, mm(-5), mm(bodyZ1 + 1));
  const io = connector(mm(8), mm(10), M);
  io.position.set(0, mm(7), mm(bodyZ1));
  const led = new THREE2.Mesh(new THREE2.SphereGeometry(mm(1), 8, 8), new THREE2.MeshBasicMaterial({ color: 2278750 }));
  led.position.set(mm(9), mm(-9), mm(bodyZ1) + mm(0.3));
  g.add(usb, io, led);
  const lab = labelPlate(mm(26), mm(12), "CAM-2", "RGB 5MP", "#a855f7");
  lab.position.set(mm(w / 2) + mm(0.1), 0, mm(lensZ1 + l / 2));
  lab.rotation.y = PI2 / 2;
  g.add(lab);
  return { group: g, sectorMats, length: bodyZ1 + 10 };
}
function buildScanControl(mm, M) {
  const { h, w, t } = REAL_DIMS.scanControl;
  const g = new THREE2.Group();
  const body = rbox(mm(w), mm(t), mm(h), mm(3), M.anodBlack);
  body.position.z = mm(h / 2);
  g.add(body);
  for (const sy of [-1, 1]) {
    const side = rbox(mm(w - 6), mm(1.2), mm(h - 10), mm(0.5), M.anodGrey);
    side.position.set(0, sy * (mm(t) / 2 + mm(0.4)), mm(h / 2));
    g.add(side);
  }
  const laserX = -w / 2 + 14;
  const laserWin = rbox(mm(8), mm(14), mm(1), mm(0.5), texMat(null, { roughness: 0.05, metalness: 0.3 }, 8330525));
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
  for (const x of [-18, 18]) {
    const c = connector(mm(12), mm(14), M);
    c.position.set(mm(x), 0, mm(h));
    g.add(c);
  }
  for (const x of [-30, 30]) {
    const hole = cylZ(mm(2.6), mm(2.6), mm(h / 2) - mm(0.2), mm(h / 2) + mm(0.2), M.polyBlack, 12);
    hole.rotation.set(PI2 / 2, 0, 0);
    hole.position.set(mm(x), mm(t / 2) + mm(1), mm(h / 2));
    g.add(hole);
  }
  const lab = labelPlate(mm(36), mm(16), "CAM-3", "LASER 2D/3D", "#ef4444");
  lab.position.set(0, -mm(t / 2) - mm(1.1), mm(h * 0.62));
  lab.rotation.x = PI2 / 2;
  g.add(lab);
  return { group: g, laserExitX: mm(laserX), length: h };
}
function probeBody(mm, M, dia, len, accent) {
  const g = new THREE2.Group();
  const sleeve = new THREE2.Group();
  g.add(sleeve);
  g.add(cylZ(mm(dia / 2), mm(dia / 2), mm(16), mm(len - 14), M.polyBlack, 32));
  g.add(cylZ(mm(dia / 2 + 0.6), mm(dia / 2 + 0.6), mm(26), mm(46), M.knurlBlack, 32));
  g.add(cylZ(mm(dia / 2 + 0.7), mm(dia / 2 + 0.7), mm(len - 18), mm(len - 14), accent, 32));
  g.add(cylZ(mm(dia / 2 - 2), mm(4), mm(len - 14), mm(len), M.rubber, 24));
  return { group: g, sleeve };
}
function buildRoughnessProbe(mm, M) {
  const { dia, len } = REAL_DIMS.el224Probe;
  const p = probeBody(mm, M, dia, len, M.polyRed);
  p.sleeve.add(tubeZ(mm(dia / 2 + 1.5), mm(4), 0, mm(4), M.steel, 40));
  p.sleeve.add(cylZ(mm(dia / 2), mm(dia / 2), mm(4), mm(16), M.steel, 32));
  p.sleeve.add(cylZ(mm(0.25), mm(1.6), -mm(0.6), mm(5), M.carbide, 16));
  return p;
}
function buildDftProbe(mm, M) {
  const { dia, sleeveDia, len } = REAL_DIMS.el456Probe;
  const p = probeBody(mm, M, dia, len, M.polyRed);
  p.sleeve.add(cylZ(mm(sleeveDia / 2 - 3), mm(sleeveDia / 2), mm(1), mm(16), M.steel, 32));
  for (const sx of [-1, 1]) {
    const v = new THREE2.Mesh(new THREE2.BoxGeometry(mm(1.2), mm(sleeveDia + 1), mm(2)), M.polyBlack);
    v.position.set(sx * mm(3), 0, mm(1.5));
    v.rotation.y = sx * 0.6;
    p.sleeve.add(v);
  }
  p.sleeve.add(cylZ(mm(1.6), mm(1.6), -mm(0.3), mm(1.5), texMat(null, { roughness: 0.15, metalness: 0.2 }, 10424889), 16));
  return p;
}
function buildDustTapeHead(mm, M) {
  const { tapeW, rollerDia, reelDia, len } = REAL_DIMS.dustHead;
  const g = new THREE2.Group();
  const sleeve = new THREE2.Group();
  g.add(sleeve);
  const housing = rbox(mm(30), mm(tapeW + 12), mm(len - 34), mm(3), M.alu);
  housing.position.z = mm(34 + (len - 34) / 2);
  g.add(housing);
  const pts = [];
  for (let i = 0; i <= 120; i++) {
    const a = i / 120 * PI2 * 2 * 6;
    pts.push(new THREE2.Vector3(Math.cos(a) * mm(6), Math.sin(a) * mm(6), mm(20 + i / 120 * 14)));
  }
  const spring = new THREE2.Mesh(new THREE2.TubeGeometry(new THREE2.CatmullRomCurve3(pts), 240, mm(0.7), 6), M.steel);
  g.add(spring);
  for (const sy of [-1, 1]) {
    const fork = rbox(mm(8), mm(3), mm(26), mm(1), M.alu);
    fork.position.set(0, sy * mm(tapeW / 2 + 5), mm(rollerDia / 2 + 10));
    sleeve.add(fork);
  }
  const roller = new THREE2.Mesh(new THREE2.CylinderGeometry(mm(rollerDia / 2), mm(rollerDia / 2), mm(tapeW + 4), 36), M.rubber);
  roller.position.z = mm(rollerDia / 2);
  sleeve.add(roller);
  const tapeOnRoller = new THREE2.Mesh(
    new THREE2.CylinderGeometry(mm(rollerDia / 2 + 0.25), mm(rollerDia / 2 + 0.25), mm(tapeW), 36, 1, true, PI2 * 0.9, PI2 * 1.2),
    M.tape
  );
  tapeOnRoller.position.z = mm(rollerDia / 2);
  sleeve.add(tapeOnRoller);
  const reel = new THREE2.Mesh(new THREE2.CylinderGeometry(mm(reelDia / 2), mm(reelDia / 2), mm(tapeW), 40), M.tape);
  reel.position.set(mm(26), 0, mm(len - 20));
  const core = new THREE2.Mesh(new THREE2.CylinderGeometry(mm(9), mm(9), mm(tapeW + 2), 24), M.polyRed);
  core.position.copy(reel.position);
  g.add(reel, core);
  return { group: g, sleeve };
}
function buildBresleApplicator(mm, M) {
  const { patch, bodyW, len } = REAL_DIMS.bresle;
  const g = new THREE2.Group();
  const sleeve = new THREE2.Group();
  g.add(sleeve);
  const body = rbox(mm(bodyW), mm(bodyW), mm(len - 12), mm(4), M.powderWhite);
  body.position.z = mm(12 + (len - 12) / 2);
  g.add(body);
  const pad = rbox(mm(patch), mm(patch), mm(5), mm(2), M.rubber);
  pad.position.z = mm(7);
  sleeve.add(pad);
  const foam = new THREE2.Mesh(new THREE2.BoxGeometry(mm(patch), mm(patch), mm(2)), M.polyBlack);
  foam.position.z = mm(2.5);
  sleeve.add(foam);
  const cell = cylZ(mm(20), mm(20), mm(0.2), mm(1.6), M.clearPoly, 40);
  sleeve.add(cell);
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
  lab.rotation.x = PI2 / 2;
  g.add(lab);
  return { group: g, sleeve };
}

// dashboard_mingyu/src/features/tooling/infrastructure/InspectionRigBuilder.ts
var PI3 = Math.PI;
var REVOLVER_SCALE = 0.5;
var HUB_R_MM = 26;
function makeSensorBadgeSprite(text, borderHex, textHex, textures) {
  const cv = document.createElement("canvas");
  cv.width = 144;
  cv.height = 40;
  const ctx = cv.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "rgba(8, 12, 20, 0.90)";
    ctx.strokeStyle = borderHex;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(3, 3, cv.width - 6, cv.height - 6, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = textHex;
    ctx.font = "bold 20px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, cv.width / 2, cv.height / 2 + 1);
  }
  const tex = new THREE3.CanvasTexture(cv);
  tex.colorSpace = THREE3.SRGBColorSpace;
  tex.needsUpdate = true;
  textures.push(tex);
  const mat = new THREE3.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  const sprite = new THREE3.Sprite(mat);
  sprite.scale.set(0.044, 0.0125, 1);
  return sprite;
}
function buildMultiInspectorTool() {
  const group = new THREE3.Group();
  const textures = [];
  const M = makeDeviceMaterials();
  const S = REVOLVER_SCALE / 1e3;
  const mm = (v) => v * S;
  const D = REAL_DIMS;
  const reach = {
    "CAM-2": D.cam2WorkDist + 18 + 29 + D.basler.l + 10,
    "CAM-3": D.scanControl.standoff + D.scanControl.h + 14,
    "INS-2": D.el224Probe.len,
    "INS-3": D.dustHead.len,
    "INS-4": D.bresle.len,
    "INS-5": D.el456Probe.len
  };
  const R = Math.max(...Object.values(reach)) + HUB_R_MM + 4;
  const hubZ = -0.026 + mm(HUB_R_MM * 0.55);
  const tcpZmm = hubZ * 1e3 - R * REVOLVER_SCALE;
  const statusLedMat = new THREE3.MeshBasicMaterial({ color: 1096065 });
  const tierMat = new THREE3.MeshStandardMaterial({ color: 440020, roughness: 0.35, metalness: 0.4 });
  const makeFlange = () => {
    const g = new THREE3.Group();
    g.add(cylZ(0.0185, 0.0185, -0.01, 0, M.alu, 48));
    const oring = new THREE3.Mesh(new THREE3.TorusGeometry(0.0172, 12e-4, 10, 48), M.rubber);
    oring.position.z = 2e-4;
    g.add(oring);
    const tier = new THREE3.Mesh(new THREE3.TorusGeometry(0.0186, 16e-4, 10, 48), tierMat);
    tier.position.z = -85e-4;
    g.add(tier);
    for (let i = 0; i < 3; i++) {
      const a = i * 2 * PI3 / 3;
      const pin = cylZ(12e-4, 12e-4, 0, 18e-4, M.brass, 12);
      pin.position.set(Math.cos(a) * 0.0118, Math.sin(a) * 0.0118, 0);
      g.add(pin);
    }
    g.add(cylZ(0.0165, 0.0145, -0.026, -0.01, M.anodBlack, 40));
    const status = new THREE3.Mesh(new THREE3.TorusGeometry(0.0157, 11e-4, 8, 40), statusLedMat);
    status.position.z = -0.018;
    g.add(status);
    return g;
  };
  const drum = new THREE3.Group();
  const instruments = {};
  let ringSectorMats = [];
  const sleeves = {};
  let laserFanMesh = new THREE3.Mesh();
  let laserFanMat = new THREE3.MeshBasicMaterial();
  for (const slot of REVOLVER_SLOTS) {
    const inst = makeFlange();
    instruments[slot.id] = inst;
    const tilt = new THREE3.Group();
    tilt.position.z = hubZ;
    inst.add(tilt);
    const tip = -R;
    const root = tip + reach[slot.id];
    const socket = cylZ(mm(9), mm(9), mm(root), -mm(HUB_R_MM * 0.55), M.alu, 28);
    socket.name = "hubjoint";
    tilt.add(socket);
    tilt.add(cylZ(mm(12.5), mm(12.5), mm(root), mm(root + 7), M.anodBlack, 28));
    const clamp = rbox(mm(6), mm(4), mm(7), mm(1), M.steel);
    clamp.position.set(mm(12.5), 0, mm(root + 3.5));
    tilt.add(clamp);
    const mount = new THREE3.Group();
    mount.position.z = mm(tip);
    tilt.add(mount);
    if (slot.id === "CAM-2") {
      const c = buildCam2(mm, M);
      c.group.position.z = mm(D.cam2WorkDist);
      mount.add(c.group);
      ringSectorMats = c.sectorMats;
    } else if (slot.id === "CAM-3") {
      const c = buildScanControl(mm, M);
      c.group.position.set(mm(14), 0, mm(D.scanControl.standoff));
      mount.add(c.group);
      laserFanMat = new THREE3.MeshBasicMaterial({ color: 16722731, transparent: true, opacity: 0.35, side: THREE3.DoubleSide, depthWrite: false });
      const ex = c.laserExitX + mm(14);
      const half = mm(13);
      const geo = new THREE3.BufferGeometry();
      geo.setAttribute("position", new THREE3.BufferAttribute(new Float32Array([ex, 0, mm(D.scanControl.standoff), 0, -half, 0, 0, half, 0]), 3));
      laserFanMesh = new THREE3.Mesh(geo, laserFanMat);
      laserFanMesh.visible = false;
      const line = new THREE3.Mesh(new THREE3.BoxGeometry(mm(0.6), half * 2, mm(0.2)), new THREE3.MeshBasicMaterial({ color: 16726843 }));
      laserFanMesh.add(line);
      mount.add(laserFanMesh);
    } else if (slot.id === "INS-2") {
      const p = buildRoughnessProbe(mm, M);
      mount.add(p.group);
      sleeves["INS-2"] = p.sleeve;
    } else if (slot.id === "INS-3") {
      const p = buildDustTapeHead(mm, M);
      mount.add(p.group);
      sleeves["INS-3"] = p.sleeve;
    } else if (slot.id === "INS-4") {
      const p = buildBresleApplicator(mm, M);
      mount.add(p.group);
      sleeves["INS-4"] = p.sleeve;
    } else if (slot.id === "INS-5") {
      const p = buildDftProbe(mm, M);
      mount.add(p.group);
      sleeves["INS-5"] = p.sleeve;
    }
    const badge = makeSensorBadgeSprite(slot.id, slot.colorHex, "#e2e8f0", textures);
    badge.scale.multiplyScalar(0.62);
    badge.position.set(-mm(20), 0, mm(root + 4));
    tilt.add(badge);
  }
  const first = REVOLVER_SLOTS[0];
  return {
    group,
    drum,
    instruments,
    switching: false,
    activeIdx: 0,
    targetIdx: 0,
    ringSectorMats,
    laserFanMesh,
    laserFanMat,
    statusLedMat,
    sleeves,
    textures,
    tcpZmm,
    live: {
      activeSlot: first.id,
      targetSlot: first.id,
      angleDeg: 0,
      rotating: false,
      pushStrokeMm: 0,
      lastSwitchSec: 0,
      totalSwitchSec: 0,
      tcpOffsetMm: [0, 0, tcpZmm],
      decisionReason: first.decisionHint
    }
  };
}

// dashboard_mingyu/src/features/tooling/infrastructure/WiperToolBuilder.ts
import * as THREE4 from "three";
var PI4 = Math.PI;
function cylY(r, len, mat, seg = 32) {
  const m = new THREE4.Mesh(new THREE4.CylinderGeometry(r, r, len, seg), mat);
  m.castShadow = true;
  return m;
}
function buildSolventWiperTool() {
  const M = makeDeviceMaterials();
  const group = new THREE4.Group();
  group.name = "solvent_wiper";
  const feltNew = new THREE4.MeshStandardMaterial({ color: 15855074, roughness: 0.95 });
  const feltUsed = new THREE4.MeshStandardMaterial({ color: 7035461, roughness: 0.95 });
  const solventMat = new THREE4.MeshPhysicalMaterial({ color: 8246268, roughness: 0.15, transmission: 0.5, transparent: true, opacity: 0.7 });
  const springMat = new THREE4.MeshStandardMaterial({ color: 13225686, roughness: 0.3, metalness: 0.9 });
  const RIB_W = 0.018;
  const TIP_R = 7e-3;
  const TIP_Z = -0.097;
  const TCP_Z = TIP_Z - TIP_R - 12e-4;
  const REEL_X = 0.019, REEL_Z = -0.046;
  const CORE_R = 45e-4, REEL_MAX_R = 0.0135;
  group.add(cylZ(0.0185, 0.0185, -0.01, 0, M.alu, 48));
  group.add(cylZ(0.0165, 0.0145, -0.024, -0.01, M.anodBlack, 40));
  const body = rbox(0.016, 0.022, 0.044, 2e-3, M.anodGrey);
  body.position.set(0, 0, -0.046);
  group.add(body);
  const motor = rbox(0.014, 0.012, 0.02, 2e-3, M.polyBlack);
  motor.position.set(-REEL_X, -0.017, REEL_Z);
  group.add(motor);
  const mkReel = (x, mat) => {
    const reel = new THREE4.Group();
    reel.position.set(x, 0, REEL_Z);
    const core = cylY(CORE_R, RIB_W + 4e-3, M.steel, 20);
    const flangeA = cylY(REEL_MAX_R + 15e-4, 12e-4, M.clearPoly, 32);
    flangeA.position.y = RIB_W / 2 + 12e-4;
    const flangeB = flangeA.clone();
    flangeB.position.y = -(RIB_W / 2 + 12e-4);
    const wound = cylY(1, RIB_W, mat, 36);
    const mark = rbox(12e-4, 6e-4, REEL_MAX_R * 1.6, 2e-4, M.anodBlack);
    mark.position.y = RIB_W / 2 + 2e-3;
    reel.add(core, flangeA, flangeB, wound, mark);
    group.add(reel);
    return { reel, wound };
  };
  const supply = mkReel(REEL_X, feltNew);
  const takeup = mkReel(-REEL_X, feltUsed);
  const head = new THREE4.Group();
  group.add(head);
  const stem = cylZ(4e-3, 4e-3, -0.088, -0.066, M.steel, 16);
  head.add(stem);
  for (let i = 0; i < 5; i++) {
    const coil = new THREE4.Mesh(new THREE4.TorusGeometry(62e-4, 8e-4, 8, 24), springMat);
    coil.position.z = -0.07 - i * 36e-4;
    head.add(coil);
  }
  const shoe = rbox(0.016, RIB_W + 4e-3, 8e-3, 2e-3, M.anodBlack);
  shoe.position.z = -0.089;
  head.add(shoe);
  const tip = cylY(TIP_R, RIB_W, M.rubber, 28);
  tip.position.z = TIP_Z;
  head.add(tip);
  const wrapGeo = (from, to) => new THREE4.CylinderGeometry(TIP_R + 12e-4, TIP_R + 12e-4, RIB_W, 20, 1, true, from, to - from);
  const wrapNew = new THREE4.Mesh(wrapGeo(PI4 / 2, PI4), feltNew);
  const wrapUsed = new THREE4.Mesh(wrapGeo(PI4, PI4 * 1.5), feltUsed);
  for (const w of [wrapNew, wrapUsed]) {
    w.material.side = THREE4.DoubleSide;
    w.position.z = TIP_Z;
    head.add(w);
  }
  const mkSpan = (mat) => {
    const m = new THREE4.Mesh(new THREE4.BoxGeometry(1, RIB_W, 1e-3), mat);
    group.add(m);
    return m;
  };
  const spanNew = mkSpan(feltNew);
  const spanUsed = mkSpan(feltUsed);
  const placeSpan = (m, x0, z0, x1, z1) => {
    const dx = x1 - x0, dz = z1 - z0;
    m.scale.x = Math.hypot(dx, dz);
    m.position.set((x0 + x1) / 2, 0, (z0 + z1) / 2);
    m.rotation.y = -Math.atan2(dz, dx);
  };
  const tank = cylZ(75e-4, 75e-4, -0.062, -0.03, M.clearPoly, 24);
  tank.position.y = 0.0195;
  const level = cylZ(66e-4, 66e-4, 0, 1, solventMat, 24);
  level.castShadow = false;
  const cap = cylZ(8e-3, 8e-3, -0.03, -0.027, M.polyBlack, 24);
  cap.position.y = 0.0195;
  const tube = cylZ(12e-4, 12e-4, -0.088, -0.062, M.polyBlack, 8);
  tube.position.set(6e-3, 0.014, 0);
  group.add(tank, level, cap, tube);
  const update = (st, pressed) => {
    const left = st.clothTotalMm > 0 ? st.clothMm / st.clothTotalMm : 0;
    const rOf = (frac) => Math.sqrt(CORE_R * CORE_R + (REEL_MAX_R * REEL_MAX_R - CORE_R * CORE_R) * Math.max(0, Math.min(1, frac)));
    const rs = rOf(left), rt = rOf(1 - left);
    supply.wound.scale.set(rs, 1, rs);
    takeup.wound.scale.set(rt, 1, rt);
    supply.reel.rotation.y = st.fedMm / 1e3 / 9e-3;
    takeup.reel.rotation.y = st.fedMm / 1e3 / 9e-3;
    const dz = pressed ? 3e-3 : 0;
    head.position.z = dz;
    placeSpan(spanNew, REEL_X + rs * 0.7, REEL_Z - rs * 0.7, TIP_R + 1e-3, TIP_Z + dz);
    placeSpan(spanUsed, -(TIP_R + 1e-3), TIP_Z + dz, -(REEL_X + rt * 0.7), REEL_Z - rt * 0.7);
    const lv = Math.max(5e-4, 0.03 * (st.solventTotalMl > 0 ? st.solventMl / st.solventTotalMl : 0));
    level.scale.y = lv;
    level.position.set(0, 0.0195, -0.0615 + lv / 2);
  };
  return { group, tcpZmm: TCP_Z * 1e3, textures: Object.values(M.T), update };
}

// dashboard_mingyu/src/features/tooling/infrastructure/RollerToolBuilder.ts
import * as THREE5 from "three";
var ROLLER_AXLE_Z = -0.095;
var ROLLER_RADIUS = 0.01;
var COVER_HALF = 0.0175;
var CAP_T = 8e-4;
var YOKE_IN = 0.0198;
var YOKE_T = 3e-3;
var BLOCK_BOTTOM = -0.067;
function napTexture() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 64;
  const g = c.getContext("2d");
  g.fillStyle = "#eef2f6";
  g.fillRect(0, 0, c.width, c.height);
  let seed = 7;
  const r = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let i = 0; i < 2600; i++) {
    const x = r() * c.width;
    const y = r() * c.height;
    const t = r();
    g.fillStyle = t > 0.6 ? "rgba(255,255,255,0.7)" : t > 0.25 ? "rgba(206,214,224,0.55)" : "rgba(170,182,196,0.45)";
    g.fillRect(x, y, 1 + r() * 1.5, 2 + r() * 3);
  }
  const tex = new THREE5.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE5.RepeatWrapping;
  tex.colorSpace = THREE5.SRGBColorSpace;
  return tex;
}
function cylX(r, len, seg = 32, open = false) {
  const geo = new THREE5.CylinderGeometry(r, r, len, seg, 1, open);
  geo.rotateZ(Math.PI / 2);
  return geo;
}
function buildStripeRoller(grp, mats, clip) {
  const meshes = [];
  const add = (parent, geo, mat, name, pos) => {
    const m = new THREE5.Mesh(geo, mat);
    m.name = name;
    m.position.set(...pos);
    m.castShadow = true;
    parent.add(m);
    meshes.push(m);
    return m;
  };
  const yokeTop = BLOCK_BOTTOM;
  const yokeBot = ROLLER_AXLE_Z - 45e-4;
  const yokeH = yokeTop - yokeBot;
  for (const sx of [-1, 1]) {
    add(grp, new THREE5.BoxGeometry(YOKE_T, 9e-3, yokeH), mats.steel, "roller_yoke", [sx * (YOKE_IN + YOKE_T / 2), 0, yokeBot + yokeH / 2]);
    add(grp, cylX(32e-4, 2e-3, 6), mats.alu, "roller_axle_nut", [sx * (YOKE_IN + YOKE_T + 1e-3), 0, ROLLER_AXLE_Z]);
  }
  add(grp, cylX(22e-4, YOKE_IN * 2, 16), mats.alu, "roller_feed_axle", [0, 0, ROLLER_AXLE_Z]);
  const bridgeTop = BLOCK_BOTTOM;
  const bridgeBot = ROLLER_AXLE_Z + ROLLER_RADIUS + 4e-3;
  add(grp, new THREE5.BoxGeometry(YOKE_IN * 2, 6e-3, bridgeTop - bridgeBot), mats.dark, "roller_bridge", [0, 0, (bridgeTop + bridgeBot) / 2]);
  const spinner = new THREE5.Group();
  spinner.name = "roller_spinner";
  spinner.position.set(0, 0, ROLLER_AXLE_Z);
  grp.add(spinner);
  const nap = napTexture();
  nap.repeat.set(1, 1);
  const coverMat = new THREE5.MeshStandardMaterial({
    color: 16777215,
    map: nap,
    roughness: 0.92,
    metalness: 0,
    bumpMap: nap,
    bumpScale: 0.6
  });
  add(spinner, cylX(ROLLER_RADIUS, COVER_HALF * 2, 40), coverMat, "roller_cover", [0, 0, 0]);
  for (const sx of [-1, 1]) {
    add(spinner, cylX(ROLLER_RADIUS * 0.72, CAP_T, 28), mats.rubber, "roller_endcap", [sx * (COVER_HALF + CAP_T / 2), 0, 0]);
  }
  for (const m of meshes) {
    const mat = m.material;
    if (mat === coverMat) mat.clippingPlanes = [clip];
  }
  return { spinner, coverMat, meshes };
}
export {
  INSP_SHORT_NAMES,
  PAD_LABELS,
  REVOLVER_SLOTS,
  buildMultiInspectorTool,
  buildSolventWiperTool,
  buildStripeRoller
};
