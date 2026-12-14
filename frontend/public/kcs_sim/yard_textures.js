// 삼성중공업 거제조선소 야드·반목·크레인·도크 절차적 PBR 텍스처 뱅크 (색상 + 범프 + 거칠기)
import * as THREE from 'three';

function makeRng(seedInit) {
  let a = seedInit >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvasPair(w, h) {
  const cCol = document.createElement('canvas');
  cCol.width = w;
  cCol.height = h;
  const cBump = document.createElement('canvas');
  cBump.width = w;
  cBump.height = h;
  const ctxC = cCol.getContext('2d');
  const ctxB = cBump.getContext('2d');
  ctxB.fillStyle = '#808080';
  ctxB.fillRect(0, 0, w, h);
  return { cCol, cBump, ctxC, ctxB };
}

function toTex(canvas, { rx = 1, ry = 1, srgb = true, clamp = false, aniso = 4 } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  t.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

function speckleNoise(ctxC, ctxB, w, h, rng, count, colDark, colLight, alpha = 0.08) {
  for (let i = 0; i < count; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const r = 1 + rng() * 3.5;
    const bright = rng() > 0.5;
    ctxC.fillStyle = bright ? colLight : colDark;
    ctxC.globalAlpha = alpha * (0.4 + rng() * 0.6);
    ctxC.fillRect(x, y, r, r);
    ctxB.fillStyle = bright ? '#989898' : '#646464';
    ctxB.globalAlpha = alpha * 1.4;
    ctxB.fillRect(x, y, r, r);
  }
  ctxC.globalAlpha = 1;
  ctxB.globalAlpha = 1;
}

function buildDrydockFloor() {
  const W = 1024, H = 1024;
  const { cCol, cBump, ctxC, ctxB } = makeCanvasPair(W, H);
  const cRough = document.createElement('canvas');
  cRough.width = W;
  cRough.height = H;
  const ctxR = cRough.getContext('2d');
  const rng = makeRng(104729);

  ctxC.fillStyle = '#6f767e';
  ctxC.fillRect(0, 0, W, H);
  ctxR.fillStyle = '#e8e8e8';
  ctxR.fillRect(0, 0, W, H);

  // Subtle slab tint variations + wet puddle roughness modulation
  const cols = 4, rows = 4;
  const cw = W / cols, ch = H / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const shade = 104 + Math.floor((rng() - 0.5) * 14);
      ctxC.fillStyle = `rgb(${shade}, ${shade + 4}, ${shade + 9})`;
      ctxC.fillRect(c * cw + 2, r * ch + 2, cw - 4, ch - 4);
    }
  }

  // Damp drainage puddles & rust wash stains
  for (let i = 0; i < 16; i++) {
    const px = rng() * W, py = rng() * H;
    const rx = 45 + rng() * 95, ry = 22 + rng() * 50;
    const isRust = i % 3 === 0;
    const grad = ctxC.createRadialGradient(px, py, 6, px, py, rx);
    grad.addColorStop(0, isRust ? 'rgba(110, 62, 42, 0.24)' : 'rgba(42, 52, 62, 0.28)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctxC.fillStyle = grad;
    ctxC.beginPath();
    ctxC.ellipse(px, py, rx, ry, rng() * Math.PI, 0, Math.PI * 2);
    ctxC.fill();

    if (!isRust) {
      const rGrad = ctxR.createRadialGradient(px, py, 4, px, py, rx);
      rGrad.addColorStop(0, '#5e5e5e');
      rGrad.addColorStop(0.7, '#9e9e9e');
      rGrad.addColorStop(1, 'rgba(232,232,232,0)');
      ctxR.fillStyle = rGrad;
      ctxR.beginPath();
      ctxR.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
      ctxR.fill();
    }
  }

  // Concrete aggregate speckle & tire track bands
  speckleNoise(ctxC, ctxB, W, H, rng, 5500, '#495057', '#9aa2aa', 0.14);
  ctxC.fillStyle = 'rgba(38, 43, 48, 0.13)';
  for (const ty of [H * 0.28, H * 0.72]) {
    ctxC.fillRect(0, ty - 14, W, 28);
  }

  // 4x4 tarred expansion joints
  ctxC.strokeStyle = '#2d333a';
  ctxC.lineWidth = 4;
  ctxB.strokeStyle = '#2e2e2e';
  ctxB.lineWidth = 5;
  for (let i = 0; i <= cols; i++) {
    const x = i * cw;
    ctxC.beginPath(); ctxC.moveTo(x, 0); ctxC.lineTo(x, H); ctxC.stroke();
    ctxB.beginPath(); ctxB.moveTo(x, 0); ctxB.lineTo(x, H); ctxB.stroke();
  }
  for (let j = 0; j <= rows; j++) {
    const y = j * ch;
    ctxC.beginPath(); ctxC.moveTo(0, y); ctxC.lineTo(W, y); ctxC.stroke();
    ctxB.beginPath(); ctxB.moveTo(0, y); ctxB.lineTo(W, y); ctxB.stroke();
  }

  // Recessed iron drainage trench grates across center row
  for (let gx = 40; gx < W; gx += 128) {
    ctxC.fillStyle = '#31373e';
    ctxC.fillRect(gx, H * 0.5 - 12, 76, 24);
    ctxB.fillStyle = '#383838';
    ctxB.fillRect(gx, H * 0.5 - 12, 76, 24);
    ctxC.fillStyle = '#181b1f';
    ctxB.fillStyle = '#1a1a1a';
    for (let sx = gx + 5; sx < gx + 72; sx += 7) {
      ctxC.fillRect(sx, H * 0.5 - 9, 3, 18);
      ctxB.fillRect(sx, H * 0.5 - 9, 3, 18);
    }
  }

  return {
    map: toTex(cCol, { rx: 18, ry: 6 }),
    bumpMap: toTex(cBump, { rx: 18, ry: 6, srgb: false }),
    roughnessMap: toTex(cRough, { rx: 18, ry: 6, srgb: false }),
  };
}

function buildKeelConcrete() {
  const W = 512, H = 512;
  const { cCol, cBump, ctxC, ctxB } = makeCanvasPair(W, H);
  const rng = makeRng(22307);

  ctxC.fillStyle = '#9aa0a6';
  ctxC.fillRect(0, 0, W, H);
  speckleNoise(ctxC, ctxB, W, H, rng, 2800, '#6a7076', '#c2c8ce', 0.16);

  // Horizontal precast block-course bevel seams + rust drainage streaks
  for (const y of [0, H * 0.34, H * 0.68]) {
    ctxC.fillStyle = '#4e545a';
    ctxC.fillRect(0, y, W, 6);
    ctxB.fillStyle = '#343434';
    ctxB.fillRect(0, y, W, 7);
    ctxC.fillStyle = '#b4bac0';
    ctxC.fillRect(0, y + 6, W, 3);
  }
  for (let i = 0; i < 18; i++) {
    const sx = rng() * W;
    const sw = 3 + rng() * 9;
    const sh = 70 + rng() * 190;
    const g = ctxC.createLinearGradient(sx, 0, sx, sh);
    g.addColorStop(0, 'rgba(116, 62, 38, 0.34)');
    g.addColorStop(1, 'rgba(116, 62, 38, 0)');
    ctxC.fillStyle = g;
    ctxC.fillRect(sx, 0, sw, sh);
  }

  // Recessed lifting-hook pockets
  for (const [px, py] of [[112, 260], [400, 260]]) {
    ctxC.fillStyle = '#32373d';
    ctxC.fillRect(px - 26, py - 20, 52, 40);
    ctxB.fillStyle = '#262626';
    ctxB.fillRect(px - 26, py - 20, 52, 40);
    ctxC.strokeStyle = '#9ca3af';
    ctxC.lineWidth = 4;
    ctxC.beginPath();
    ctxC.arc(px, py + 4, 11, Math.PI, 0);
    ctxC.stroke();
  }

  // Stenciled industrial load rating markings
  ctxC.fillStyle = 'rgba(234, 179, 8, 0.85)';
  ctxC.fillRect(16, H * 0.34 + 18, 128, 8);
  ctxC.fillStyle = 'rgba(28, 34, 42, 0.78)';
  ctxC.font = 'bold 34px monospace';
  ctxC.fillText('250T K-BLK', 180, 125);
  ctxC.font = 'bold 26px monospace';
  ctxC.fillText('SHI-DRY3', 196, 446);

  return {
    map: toTex(cCol),
    bumpMap: toTex(cBump, { srgb: false }),
  };
}

function buildKeelTimber() {
  const W = 512, H = 512;
  const { cCol, cBump, ctxC, ctxB } = makeCanvasPair(W, H);
  const rng = makeRng(88211);

  // Top compressed softwood crush-cap + 3 oak cribbing courses
  const courses = [
    { y: 0, h: 112, base: [132, 97, 61] },
    { y: 118, h: 128, base: [110, 77, 46] },
    { y: 252, h: 128, base: [118, 84, 51] },
    { y: 386, h: 126, base: [104, 72, 42] },
  ];
  for (const c of courses) {
    ctxC.fillStyle = `rgb(${c.base[0]}, ${c.base[1]}, ${c.base[2]})`;
    ctxC.fillRect(0, c.y, W, c.h);
    // Authentic hardwood grain lines
    for (let g = 0; g < 65; g++) {
      const gy = c.y + rng() * c.h;
      const gh = 1 + rng() * 2.5;
      const dark = rng() > 0.35;
      ctxC.fillStyle = dark ? 'rgba(54, 34, 18, 0.28)' : 'rgba(168, 126, 82, 0.2)';
      ctxC.fillRect(0, gy, W, gh);
      ctxB.fillStyle = dark ? '#646464' : '#969696';
      ctxB.fillRect(0, gy, W, gh);
    }
    // End grain check cracks
    for (let k = 0; k < 4; k++) {
      const cy = c.y + 18 + rng() * (c.h - 36);
      const cx = rng() > 0.5 ? 0 : W - 90;
      ctxC.fillStyle = 'rgba(28, 18, 10, 0.55)';
      ctxC.fillRect(cx, cy, 90, 3);
      ctxB.fillStyle = '#383838';
      ctxB.fillRect(cx, cy, 90, 3);
    }
  }

  // Deep shadow gaps between timber courses
  for (const sy of [112, 246, 380]) {
    ctxC.fillStyle = '#25180d';
    ctxC.fillRect(0, sy, W, 6);
    ctxB.fillStyle = '#1e1e1e';
    ctxB.fillRect(0, sy, W, 7);
  }

  // Bolted steel corner clamping straps
  for (const sx of [22, W - 56]) {
    ctxC.fillStyle = '#343b43';
    ctxC.fillRect(sx, 118, 34, 390);
    ctxB.fillStyle = '#b4b4b4';
    ctxB.fillRect(sx, 118, 34, 390);
    ctxC.fillStyle = '#7b848e';
    for (let by = 148; by < 500; by += 68) {
      ctxC.beginPath(); ctxC.arc(sx + 17, by, 5.5, 0, Math.PI * 2); ctxC.fill();
      ctxB.fillStyle = '#dcdcdc';
      ctxB.beginPath(); ctxB.arc(sx + 17, by, 5.5, 0, Math.PI * 2); ctxB.fill();
    }
  }

  return {
    map: toTex(cCol),
    bumpMap: toTex(cBump, { srgb: false }),
  };
}

function buildDockWall() {
  const W = 512, H = 512;
  const { cCol, cBump, ctxC, ctxB } = makeCanvasPair(W, H);
  const rng = makeRng(44921);

  ctxC.fillStyle = '#8b9197';
  ctxC.fillRect(0, 0, W, H);
  speckleNoise(ctxC, ctxB, W, H, rng, 3200, '#5d636a', '#adb4bb', 0.14);

  // Vertical concrete formwork seams & tie holes
  const step = 64;
  for (let x = 0; x <= W; x += step) {
    ctxC.fillStyle = 'rgba(42, 48, 54, 0.45)';
    ctxC.fillRect(x, 0, 2.5, H);
    ctxB.fillStyle = '#404040';
    ctxB.fillRect(x, 0, 3, H);
    for (let y = 48; y < H; y += 96) {
      ctxC.fillStyle = '#3a4047';
      ctxC.beginPath(); ctxC.arc(x + step / 2, y, 4, 0, Math.PI * 2); ctxC.fill();
      ctxB.fillStyle = '#303030';
      ctxB.beginPath(); ctxB.arc(x + step / 2, y, 4, 0, Math.PI * 2); ctxB.fill();
    }
  }

  // Rust seepage streaks from upper coping
  for (let i = 0; i < 22; i++) {
    const x = rng() * W;
    const h = 80 + rng() * 260;
    const g = ctxC.createLinearGradient(x, 0, x, h);
    g.addColorStop(0, 'rgba(110, 58, 34, 0.35)');
    g.addColorStop(1, 'rgba(110, 58, 34, 0)');
    ctxC.fillStyle = g;
    ctxC.fillRect(x, 0, 4 + rng() * 10, h);
  }

  // Dark damp marine algae / tide waterline across lower 35%
  const tide = ctxC.createLinearGradient(0, H * 0.58, 0, H);
  tide.addColorStop(0, 'rgba(40, 54, 48, 0)');
  tide.addColorStop(0.35, 'rgba(42, 58, 49, 0.52)');
  tide.addColorStop(1, 'rgba(28, 38, 34, 0.78)');
  ctxC.fillStyle = tide;
  ctxC.fillRect(0, H * 0.58, W, H * 0.42);

  return {
    map: toTex(cCol, { rx: 14, ry: 1 }),
    bumpMap: toTex(cBump, { rx: 14, ry: 1, srgb: false }),
  };
}

function buildYardApron() {
  const W = 512, H = 512;
  const { cCol, cBump, ctxC, ctxB } = makeCanvasPair(W, H);
  const rng = makeRng(71233);

  ctxC.fillStyle = '#8b9198';
  ctxC.fillRect(0, 0, W, H);
  speckleNoise(ctxC, ctxB, W, H, rng, 3400, '#626970', '#adb4bc', 0.14);

  ctxC.strokeStyle = '#585f68';
  ctxC.lineWidth = 3;
  ctxB.strokeStyle = '#3c3c3c';
  ctxB.lineWidth = 3;
  for (let i = 1; i < 4; i++) {
    const p = (i * W) / 4;
    ctxC.beginPath(); ctxC.moveTo(p, 0); ctxC.lineTo(p, H); ctxC.stroke();
    ctxC.beginPath(); ctxC.moveTo(0, p); ctxC.lineTo(W, p); ctxC.stroke();
    ctxB.beginPath(); ctxB.moveTo(p, 0); ctxB.lineTo(p, H); ctxB.stroke();
    ctxB.beginPath(); ctxB.moveTo(0, p); ctxB.lineTo(W, p); ctxB.stroke();
  }

  // Staging bay safety stripe
  ctxC.fillStyle = 'rgba(234, 179, 8, 0.55)';
  ctxC.fillRect(0, H - 22, W, 6);
  ctxC.fillStyle = 'rgba(241, 245, 249, 0.42)';
  for (let x = 20; x < W; x += 64) ctxC.fillRect(x, 22, 34, 5);

  return {
    map: toTex(cCol, { rx: 14, ry: 6 }),
    bumpMap: toTex(cBump, { rx: 14, ry: 6, srgb: false }),
  };
}

function buildCaissonGate() {
  const W = 512, H = 512;
  const { cCol, cBump, ctxC, ctxB } = makeCanvasPair(W, H);
  const rng = makeRng(39117);

  ctxC.fillStyle = '#2b4059';
  ctxC.fillRect(0, 0, W, H);

  // Heavy vertical box-rib stiffeners
  for (let x = 0; x < W; x += 64) {
    ctxC.fillStyle = '#223348';
    ctxC.fillRect(x, 0, 12, H);
    ctxC.fillStyle = '#38516e';
    ctxC.fillRect(x + 12, 0, 4, H);
    ctxB.fillStyle = '#b4b4b4';
    ctxB.fillRect(x, 0, 12, H);
  }
  // Horizontal weld seams + rust weathering
  for (let y = 64; y < H; y += 96) {
    ctxC.fillStyle = 'rgba(130, 65, 38, 0.42)';
    ctxC.fillRect(0, y, W, 5);
    ctxB.fillStyle = '#686868';
    ctxB.fillRect(0, y, W, 4);
  }
  speckleNoise(ctxC, ctxB, W, H, rng, 1800, '#182433', '#526880', 0.12);

  // Waterline grime & draft marks
  const tide = ctxC.createLinearGradient(0, H * 0.6, 0, H);
  tide.addColorStop(0, 'rgba(18, 28, 24, 0)');
  tide.addColorStop(1, 'rgba(20, 32, 26, 0.72)');
  ctxC.fillStyle = tide;
  ctxC.fillRect(0, H * 0.6, W, H * 0.4);

  ctxC.fillStyle = '#e2e8f0';
  ctxC.font = 'bold 26px monospace';
  ctxC.fillText('10M', 28, 110);
  ctxC.fillText('8M', 28, 230);
  ctxC.fillText('6M', 28, 350);

  return {
    map: toTex(cCol, { rx: 6, ry: 1 }),
    bumpMap: toTex(cBump, { rx: 6, ry: 1, srgb: false }),
  };
}

function buildOrangeSteel(rx = 2, ry = 8) {
  const W = 512, H = 512;
  const { cCol, cBump, ctxC, ctxB } = makeCanvasPair(W, H);
  const rng = makeRng(61409);

  // Authentic SHI Geoje Safety Vermilion-Orange crane finish
  ctxC.fillStyle = '#e65616';
  ctxC.fillRect(0, 0, W, H);

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 4; c++) {
      const pw = W / 4, ph = H / 8;
      const d = Math.floor((rng() - 0.5) * 14);
      ctxC.fillStyle = `rgb(${230 + d}, ${86 + Math.floor(d * 0.6)}, ${22 + Math.floor(d * 0.3)})`;
      ctxC.fillRect(c * pw + 1, r * ph + 1, pw - 2, ph - 2);
      ctxC.strokeStyle = 'rgba(145, 42, 8, 0.55)';
      ctxC.lineWidth = 2;
      ctxC.strokeRect(c * pw, r * ph, pw, ph);
      ctxB.strokeStyle = '#606060';
      ctxB.lineWidth = 2;
      ctxB.strokeRect(c * pw, r * ph, pw, ph);
    }
  }
  speckleNoise(ctxC, ctxB, W, H, rng, 1600, '#b53b09', '#f97316', 0.08);

  return {
    map: toTex(cCol, { rx, ry }),
    bumpMap: toTex(cBump, { rx, ry, srgb: false }),
  };
}

function buildSamsungOrangeSign() {
  const W = 1024, H = 128;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#e65616';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(145, 42, 8, 0.45)';
  ctx.lineWidth = 2;
  for (let x = 64; x < W; x += 64) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
  }
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 84px "Arial Black", "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('S A M S U N G', W / 2, H / 2 + 4);
  return {
    map: toTex(cv, { clamp: true, aniso: 8 }),
  };
}

function buildHazardStripe(rx = 4, ry = 1) {
  const W = 256, H = 256;
  const { cCol, cBump, ctxC, ctxB } = makeCanvasPair(W, H);
  const rng = makeRng(9012);

  ctxC.fillStyle = '#eab308';
  ctxC.fillRect(0, 0, W, H);
  ctxC.fillStyle = '#1b1f24';
  for (let i = -H; i < W + H; i += 64) {
    ctxC.beginPath();
    ctxC.moveTo(i, 0);
    ctxC.lineTo(i + 32, 0);
    ctxC.lineTo(i - H + 32, H);
    ctxC.lineTo(i - H, H);
    ctxC.closePath();
    ctxC.fill();
  }
  speckleNoise(ctxC, ctxB, W, H, rng, 900, '#111418', '#fde047', 0.10);

  return {
    map: toTex(cCol, { rx, ry }),
    bumpMap: toTex(cBump, { rx, ry, srgb: false }),
  };
}

function buildShedWall() {
  const W = 512, H = 512;
  const { cCol, cBump, ctxC, ctxB } = makeCanvasPair(W, H);

  ctxC.fillStyle = '#d3dbe3';
  ctxC.fillRect(0, 0, W, H);

  // Fine vertical corrugated sheet metal ribs
  for (let x = 0; x < W; x += 8) {
    ctxC.fillStyle = 'rgba(255,255,255,0.22)';
    ctxC.fillRect(x, 0, 3, H);
    ctxC.fillStyle = 'rgba(72, 84, 98, 0.20)';
    ctxC.fillRect(x + 4, 0, 4, H);
    ctxB.fillStyle = '#9a9a9a';
    ctxB.fillRect(x, 0, 4, H);
    ctxB.fillStyle = '#666666';
    ctxB.fillRect(x + 4, 0, 4, H);
  }

  // SHI Blue top corporate fascia band
  ctxC.fillStyle = '#0e4da4';
  ctxC.fillRect(0, 0, W, 62);
  ctxC.fillStyle = '#e2e8f0';
  ctxC.fillRect(0, 62, W, 6);

  // Dark glazed upper clerestory window ribbon
  ctxC.fillStyle = '#172230';
  ctxC.fillRect(0, 118, W, 56);
  ctxC.fillStyle = '#334862';
  for (let x = 0; x < W; x += 32) ctxC.fillRect(x, 118, 3, 56);

  // Hangar doors & lower concrete plinth
  ctxC.fillStyle = '#525d68';
  ctxC.fillRect(0, H - 38, W, 38);
  for (const dx of [64, 296]) {
    ctxC.fillStyle = '#2d3744';
    ctxC.fillRect(dx, 260, 124, 214);
    ctxC.strokeStyle = '#64748b';
    ctxC.lineWidth = 3;
    ctxC.strokeRect(dx, 260, 124, 214);
    for (let ry = 280; ry < 470; ry += 18) {
      ctxC.fillStyle = '#1f2731';
      ctxC.fillRect(dx + 4, ry, 116, 4);
    }
  }

  return {
    map: toTex(cCol, { rx: 4, ry: 1 }),
    bumpMap: toTex(cBump, { rx: 4, ry: 1, srgb: false }),
  };
}

function buildShedRoof() {
  const W = 512, H = 512;
  const { cCol, cBump, ctxC, ctxB } = makeCanvasPair(W, H);

  ctxC.fillStyle = '#29578c';
  ctxC.fillRect(0, 0, W, H);
  for (let x = 0; x < W; x += 12) {
    ctxC.fillStyle = 'rgba(255,255,255,0.12)';
    ctxC.fillRect(x, 0, 4, H);
    ctxC.fillStyle = 'rgba(10, 22, 42, 0.25)';
    ctxC.fillRect(x + 6, 0, 5, H);
    ctxB.fillStyle = '#a0a0a0';
    ctxB.fillRect(x, 0, 5, H);
    ctxB.fillStyle = '#606060';
    ctxB.fillRect(x + 5, 0, 7, H);
  }
  // Translucent FRP skylight strips
  ctxC.fillStyle = 'rgba(216, 232, 245, 0.42)';
  ctxC.fillRect(96, 120, 64, H - 240);
  ctxC.fillRect(340, 120, 64, H - 240);

  return {
    map: toTex(cCol, { rx: 6, ry: 3 }),
    bumpMap: toTex(cBump, { rx: 6, ry: 3, srgb: false }),
  };
}

function buildHullBlock(baseHex, rustMode) {
  const W = 512, H = 512;
  const { cCol, cBump, ctxC, ctxB } = makeCanvasPair(W, H);
  const rng = makeRng(rustMode ? 5511 : 6611);

  ctxC.fillStyle = baseHex;
  ctxC.fillRect(0, 0, W, H);

  // Welded steel plate panel grid & internal rib shadows
  for (let y = 0; y < H; y += 64) {
    ctxC.fillStyle = 'rgba(18, 22, 28, 0.28)';
    ctxC.fillRect(0, y, W, 3);
    ctxB.fillStyle = '#9a9a9a';
    ctxB.fillRect(0, y, W, 3);
  }
  for (let x = 0; x < W; x += 128) {
    ctxC.fillStyle = 'rgba(18, 22, 28, 0.25)';
    ctxC.fillRect(x, 0, 3, H);
    ctxB.fillStyle = '#9a9a9a';
    ctxB.fillRect(x, 0, 3, H);
  }
  speckleNoise(ctxC, ctxB, W, H, rng, 1800, '#42261d', '#9ba3ab', 0.10);

  ctxC.fillStyle = 'rgba(241, 245, 249, 0.72)';
  ctxC.font = 'bold 34px monospace';
  ctxC.fillText(rustMode ? 'BLK-204' : 'BLK-S12', 42, 114);

  return {
    map: toTex(cCol),
    bumpMap: toTex(cBump, { srgb: false }),
  };
}

function buildSeaTexture() {
  const W = 512, H = 512;
  const { cCol, cBump, ctxC, ctxB } = makeCanvasPair(W, H);
  const imgC = ctxC.createImageData(W, H);
  const imgB = ctxB.createImageData(W, H);

  for (let y = 0; y < H; y++) {
    const v = (y / H) * Math.PI * 2;
    for (let x = 0; x < W; x++) {
      const u = (x / W) * Math.PI * 2;
      // Seamless multi-frequency periodic waves
      const h1 = Math.sin(u * 4 + v * 2) * 0.45 + Math.cos(u * 7 - v * 5) * 0.3;
      const h2 = Math.sin(u * 13 + v * 11) * 0.16 + Math.cos(u * 19 - v * 17) * 0.09;
      const w = 0.5 + 0.5 * (h1 + h2);
      const off = (y * W + x) * 4;
      imgC.data[off] = Math.round(36 + w * 22);
      imgC.data[off + 1] = Math.round(70 + w * 28);
      imgC.data[off + 2] = Math.round(98 + w * 32);
      imgC.data[off + 3] = 255;

      const bVal = Math.round(64 + w * 128);
      imgB.data[off] = bVal;
      imgB.data[off + 1] = bVal;
      imgB.data[off + 2] = bVal;
      imgB.data[off + 3] = 255;
    }
  }
  ctxC.putImageData(imgC, 0, 0);
  ctxB.putImageData(imgB, 0, 0);

  return {
    map: toTex(cCol, { rx: 24, ry: 24 }),
    bumpMap: toTex(cBump, { rx: 24, ry: 24, srgb: false }),
  };
}

function buildMountainTexture() {
  const W = 1024, H = 256;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  const rng = makeRng(31337);

  // Geoje coastal forested ridges fading to atmospheric coastal horizon haze
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0.0, '#2c4838');
  grad.addColorStop(0.45, '#3b584b');
  grad.addColorStop(0.85, '#627e96');
  grad.addColorStop(1.0, '#8ba3b8');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  for (let i = 0; i < 2400; i++) {
    const x = rng() * W;
    const y = rng() * H * 0.78;
    const r = 2 + rng() * 6;
    ctx.fillStyle = rng() > 0.5 ? 'rgba(26, 48, 34, 0.28)' : 'rgba(92, 124, 102, 0.18)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  return {
    map: toTex(cv, { rx: 3, ry: 1 }),
  };
}

function makeNeutralNormalCanvas() {
  const cv = document.createElement('canvas');
  cv.width = 4;
  cv.height = 4;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#8080ff';
  ctx.fillRect(0, 0, 4, 4);
  return cv;
}

function makeNeutralRoughCanvas(val = 210) {
  const cv = document.createElement('canvas');
  cv.width = 4;
  cv.height = 4;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = `rgb(${val},${val},${val})`;
  ctx.fillRect(0, 0, 4, 4);
  return cv;
}

function derivePbrCanvases(
  src,
  size,
  { strength = 2.4, invertRough = false, roughMin = 0.45, roughMax = 0.94, computeRough = true } = {}
) {
  const cSrc = document.createElement('canvas');
  cSrc.width = size;
  cSrc.height = size;
  const ctxS = cSrc.getContext('2d');
  ctxS.drawImage(src, 0, 0, size, size);
  const srcData = ctxS.getImageData(0, 0, size, size).data;

  const lum = new Float32Array(size * size);
  for (let i = 0; i < lum.length; i++) {
    const o = i * 4;
    lum[i] = (0.299 * srcData[o] + 0.587 * srcData[o + 1] + 0.114 * srcData[o + 2]) / 255;
  }

  const cNorm = document.createElement('canvas');
  cNorm.width = size;
  cNorm.height = size;
  const ctxN = cNorm.getContext('2d');
  const normImg = ctxN.createImageData(size, size);

  let cRough = null;
  let roughImg = null;
  let ctxR = null;
  if (computeRough) {
    cRough = document.createElement('canvas');
    cRough.width = size;
    cRough.height = size;
    ctxR = cRough.getContext('2d');
    roughImg = ctxR.createImageData(size, size);
  }

  const at = (x, y) => lum[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = at(x - 1, y - 1);
      const t = at(x, y - 1);
      const tr = at(x + 1, y - 1);
      const l = at(x - 1, y);
      const r = at(x + 1, y);
      const bl = at(x - 1, y + 1);
      const b = at(x, y + 1);
      const br = at(x + 1, y + 1);

      const gx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const gy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const len = Math.hypot(-gx, -gy, 1.0) || 1;
      const nx = -gx / len;
      const ny = -gy / len;
      const nz = 1.0 / len;

      const idx = (y * size + x) * 4;
      normImg.data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      normImg.data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normImg.data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normImg.data[idx + 3] = 255;

      if (roughImg) {
        const lVal = lum[y * size + x];
        const rf = roughMin + (roughMax - roughMin) * (invertRough ? 1 - lVal : lVal);
        const rv = Math.max(0, Math.min(255, Math.round(rf * 255)));
        roughImg.data[idx] = rv;
        roughImg.data[idx + 1] = rv;
        roughImg.data[idx + 2] = rv;
        roughImg.data[idx + 3] = 255;
      }
    }
  }
  ctxN.putImageData(normImg, 0, 0);
  if (ctxR && roughImg) ctxR.putImageData(roughImg, 0, 0);
  return { cNorm, cRough };
}

function enhanceSlotWithPbr(slot, cHeightSrc, opts = {}) {
  const size = opts.size ?? 256;
  const { cNorm, cRough } = derivePbrCanvases(cHeightSrc, size, {
    strength: opts.strength ?? 2.2,
    invertRough: opts.invertRough ?? false,
    roughMin: opts.roughMin ?? 0.5,
    roughMax: opts.roughMax ?? 0.94,
    computeRough: opts.computeRough ?? true,
  });
  slot.normalMap = toTex(cNorm, { rx: opts.rx ?? 1, ry: opts.ry ?? 1, srgb: false, clamp: opts.clamp ?? false });
  if (cRough && !slot.roughnessMap) {
    slot.roughnessMap = toTex(cRough, { rx: opts.rx ?? 1, ry: opts.ry ?? 1, srgb: false, clamp: opts.clamp ?? false });
  }
  return slot;
}

function bindPhotoPbr(slot, url, onReady, opts = {}) {
  const rx = opts.rx ?? 1;
  const ry = opts.ry ?? 1;
  const clamp = opts.clamp ?? false;
  if (!slot.normalMap) {
    slot.normalMap = toTex(makeNeutralNormalCanvas(), { rx, ry, srgb: false, clamp });
  }
  if (opts.computeRough !== false && !slot.roughnessMap) {
    slot.roughnessMap = toTex(makeNeutralRoughCanvas(opts.defaultRoughByte ?? 210), {
      rx,
      ry,
      srgb: false,
      clamp,
    });
  }
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    slot.map.image = img;
    slot.map.repeat.set(rx, ry);
    slot.map.anisotropy = 8;
    slot.map.needsUpdate = true;

    if (opts.generateMaps !== false) {
      const { cNorm, cRough } = derivePbrCanvases(img, opts.pbrSize ?? 512, {
        strength: opts.strength ?? 2.4,
        invertRough: opts.invertRough ?? false,
        roughMin: opts.roughMin ?? 0.42,
        roughMax: opts.roughMax ?? 0.94,
        computeRough: opts.computeRough !== false,
      });
      slot.normalMap.image = cNorm;
      slot.normalMap.anisotropy = 8;
      slot.normalMap.needsUpdate = true;
      if (cRough && slot.roughnessMap) {
        slot.roughnessMap.image = cRough;
        slot.roughnessMap.anisotropy = 8;
        slot.roughnessMap.needsUpdate = true;
      }
    }
    opts.onImgLoaded?.(img);
    onReady?.();
  };
  img.src = url;
  return slot;
}

export function createYardTextures(onReady) {
  const drydockFloor = buildDrydockFloor();
  const keelConcrete = buildKeelConcrete();
  const keelTimber = buildKeelTimber();
  const dockWall = buildDockWall();
  const yardApron = buildYardApron();
  const caissonGate = buildCaissonGate();
  const orangeSteel = buildOrangeSteel(2, 8);
  const orangeLeg = buildOrangeSteel(1, 5);
  const samsungSign = buildSamsungOrangeSign();
  const hazardStripe = buildHazardStripe(4, 1);
  const shedWall = buildShedWall();
  const shedRoof = buildShedRoof();
  const hullBlockRed = buildHullBlock('#8c3b2f', true);
  const hullBlockGrey = buildHullBlock('#6d7782', false);
  const sea = buildSeaTexture();
  const mountain = buildMountainTexture();

  // Derive fallback normal maps synchronously from each procedural bump/color canvas
  enhanceSlotWithPbr(drydockFloor, drydockFloor.bumpMap.image, { rx: 18, ry: 6, strength: 2.0, computeRough: false });
  enhanceSlotWithPbr(keelConcrete, keelConcrete.bumpMap.image, { strength: 2.2, roughMin: 0.72, roughMax: 0.96 });
  enhanceSlotWithPbr(keelTimber, keelTimber.bumpMap.image, { strength: 2.6, roughMin: 0.68, roughMax: 0.95 });
  enhanceSlotWithPbr(dockWall, dockWall.bumpMap.image, { rx: 14, ry: 1, strength: 2.3, roughMin: 0.45, roughMax: 0.94 });
  enhanceSlotWithPbr(yardApron, yardApron.bumpMap.image, { rx: 14, ry: 6, strength: 2.0, roughMin: 0.76, roughMax: 0.96 });
  enhanceSlotWithPbr(caissonGate, caissonGate.bumpMap.image, { rx: 6, ry: 1, strength: 2.5, roughMin: 0.42, roughMax: 0.88 });
  enhanceSlotWithPbr(orangeSteel, orangeSteel.bumpMap.image, { rx: 2, ry: 8, strength: 2.0, roughMin: 0.34, roughMax: 0.65 });
  enhanceSlotWithPbr(orangeLeg, orangeLeg.bumpMap.image, { rx: 1, ry: 5, strength: 2.0, roughMin: 0.36, roughMax: 0.68 });
  enhanceSlotWithPbr(hazardStripe, hazardStripe.bumpMap.image, { rx: 4, ry: 1, strength: 1.5, roughMin: 0.48, roughMax: 0.76 });
  enhanceSlotWithPbr(shedWall, shedWall.bumpMap.image, { rx: 4, ry: 1, strength: 2.4, roughMin: 0.44, roughMax: 0.85 });
  enhanceSlotWithPbr(shedRoof, shedRoof.bumpMap.image, { rx: 6, ry: 3, strength: 2.4, roughMin: 0.38, roughMax: 0.75 });
  enhanceSlotWithPbr(hullBlockRed, hullBlockRed.bumpMap.image, { strength: 2.2, roughMin: 0.55, roughMax: 0.86 });
  enhanceSlotWithPbr(hullBlockGrey, hullBlockGrey.bumpMap.image, { strength: 2.2, roughMin: 0.52, roughMax: 0.84 });
  enhanceSlotWithPbr(sea, sea.bumpMap.image, { rx: 24, ry: 24, strength: 2.8, roughMin: 0.14, roughMax: 0.46 });

  // Asynchronously upgrade every key surface to photorealistic imagery + derived Sobel normal/roughness
  bindPhotoPbr(drydockFloor, 'tex/yard_drydock_floor.jpg', onReady, {
    rx: 18,
    ry: 6,
    pbrSize: 512,
    strength: 2.8,
    roughMin: 0.35,
    roughMax: 0.95,
  });
  bindPhotoPbr(dockWall, 'tex/yard_dock_wall.jpg', onReady, {
    rx: 14,
    ry: 1,
    pbrSize: 512,
    strength: 2.9,
    roughMin: 0.32,
    roughMax: 0.94,
  });
  bindPhotoPbr(yardApron, 'tex/yard_apron.jpg', onReady, {
    rx: 14,
    ry: 6,
    pbrSize: 512,
    strength: 2.4,
    roughMin: 0.72,
    roughMax: 0.96,
  });
  bindPhotoPbr(keelConcrete, 'tex/yard_keel_concrete.jpg', onReady, {
    rx: 1,
    ry: 1,
    pbrSize: 512,
    strength: 2.7,
    roughMin: 0.68,
    roughMax: 0.96,
  });
  bindPhotoPbr(keelTimber, 'tex/yard_keel_timber.jpg', onReady, {
    rx: 1,
    ry: 1,
    pbrSize: 512,
    strength: 3.0,
    roughMin: 0.62,
    roughMax: 0.94,
  });
  bindPhotoPbr(shedWall, 'tex/yard_shed_wall.jpg', onReady, {
    rx: 4,
    ry: 1,
    pbrSize: 512,
    strength: 2.6,
    roughMin: 0.35,
    roughMax: 0.88,
  });
  bindPhotoPbr(sea, 'tex/yard_sea_water.jpg', onReady, {
    rx: 26,
    ry: 26,
    pbrSize: 512,
    strength: 3.1,
    invertRough: true,
    roughMin: 0.14,
    roughMax: 0.44,
  });

  // Crane orange: load photo steel plates for girders + legs AND re-composite SAMSUNG girder sign
  const refreshSamsungSign = (orangeImg) => {
    const cv = document.createElement('canvas');
    cv.width = 1024;
    cv.height = 128;
    const ctx = cv.getContext('2d');
    for (let x = 0; x < 1024; x += 256) {
      ctx.drawImage(orangeImg, 0, 0, orangeImg.width, orangeImg.height * 0.5, x, 0, 256, 128);
    }
    ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 2;
    ctx.font = '900 84px "Arial Black", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('S A M S U N G', 512, 68);
    samsungSign.map.image = cv;
    samsungSign.map.needsUpdate = true;
    const { cNorm } = derivePbrCanvases(cv, 256, { strength: 1.8, computeRough: false });
    if (!samsungSign.normalMap) {
      samsungSign.normalMap = toTex(cNorm, { clamp: true });
    } else {
      samsungSign.normalMap.image = cNorm;
      samsungSign.normalMap.needsUpdate = true;
    }
  };

  bindPhotoPbr(orangeSteel, 'tex/yard_crane_orange.jpg', onReady, {
    rx: 3,
    ry: 1,
    pbrSize: 512,
    strength: 2.3,
    roughMin: 0.34,
    roughMax: 0.64,
    onImgLoaded: (img) => {
      orangeLeg.map.image = img;
      orangeLeg.map.anisotropy = 8;
      orangeLeg.map.needsUpdate = true;
      orangeLeg.normalMap.image = orangeSteel.normalMap.image;
      orangeLeg.normalMap.needsUpdate = true;
      orangeLeg.roughnessMap.image = orangeSteel.roughnessMap.image;
      orangeLeg.roughnessMap.needsUpdate = true;
      refreshSamsungSign(img);
    },
  });

  // Mountains transparent cutout panorama
  bindPhotoPbr(mountain, 'tex/yard_geoje_mountains.png', onReady, {
    rx: 1,
    ry: 1,
    generateMaps: false,
    computeRough: false,
  });

  // Infuse real photographed steel grain (tex/steel.jpg) into caisson gate & hull blocks
  const steelImg = new Image();
  steelImg.onload = () => {
    const tintSteel = (slot, hexColor, rx, ry, alpha = 0.55) => {
      const cv = document.createElement('canvas');
      cv.width = 512;
      cv.height = 512;
      const ctx = cv.getContext('2d');
      ctx.drawImage(slot.map.image, 0, 0, 512, 512);
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = alpha;
      ctx.drawImage(steelImg, 0, 0, 512, 512);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 0.16;
      ctx.fillStyle = hexColor;
      ctx.fillRect(0, 0, 512, 512);
      ctx.globalAlpha = 1;
      slot.map.image = cv;
      slot.map.needsUpdate = true;
      const { cNorm, cRough } = derivePbrCanvases(cv, 512, { strength: 2.5, roughMin: 0.42, roughMax: 0.88 });
      slot.normalMap.image = cNorm;
      slot.normalMap.needsUpdate = true;
      if (slot.roughnessMap) {
        slot.roughnessMap.image = cRough;
        slot.roughnessMap.needsUpdate = true;
      }
      void rx;
      void ry;
    };
    tintSteel(caissonGate, '#2b4059', 6, 1, 0.48);
    tintSteel(hullBlockRed, '#8c3b2f', 1, 1, 0.58);
    tintSteel(hullBlockGrey, '#6d7782', 1, 1, 0.58);
    onReady?.();
  };
  steelImg.src = 'tex/steel.jpg';

  return {
    drydockFloor,
    keelConcrete,
    keelTimber,
    dockWall,
    yardApron,
    caissonGate,
    orangeSteel,
    orangeLeg,
    samsungSign,
    hazardStripe,
    shedWall,
    shedRoof,
    hullBlockRed,
    hullBlockGrey,
    sea,
    mountain,
  };
}
