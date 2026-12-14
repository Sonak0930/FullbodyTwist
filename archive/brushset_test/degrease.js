// degrease.js — 유분 탈지 도구: 검사 3종(UV·물 분무·흰천) + 처리 2종(용제 헝겊·청수 노즐).
// 제거 속도는 임시값. 헝겊 크기는 임의값. 헝겊 오염 포화·용제 증발 잔류는 다루지 않음.
(function () {
  const S = window.Surf, PX = S.PXMM, W = S.W, H = S.H;

  // 진행 방향(ang) 기준 타원 영역. hu = 진행 방향 반길이, hv = 직각 방향 반길이 (mm). 가장자리로 갈수록 약해짐
  function ellipse(cx, cy, ang, hu, hv, fn) {
    const c = Math.cos(ang), s = Math.sin(ang), ex = Math.abs(c) * hu + Math.abs(s) * hv, ey = Math.abs(s) * hu + Math.abs(c) * hv;
    const x0 = Math.max(0, ((cx - ex) * PX) | 0), x1 = Math.min(W - 1, Math.ceil((cx + ex) * PX));
    const y0 = Math.max(0, ((cy - ey) * PX) | 0), y1 = Math.min(H - 1, Math.ceil((cy + ey) * PX));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const dx = (x + 0.5) / PX - cx, dy = (y + 0.5) / PX - cy;
      const q = Math.hypot((dx * c + dy * s) / hu, (-dx * s + dy * c) / hv);
      if (q < 1) fn(y * W + x, Math.min(1, (1 - q) * 3));
    }
    S.markDirty(x0, y0, x1 + 1, y1 + 1);
  }

  // 청수 노즐: 거리는 NYSDOT 573-3.02.A(15~30 cm), 분사각은 PCA P22 5.2.5.1(15~40°) 범위 안의 값. 둘 다 선박 전용 기준은 아님.
  const NOZZLE = { dist_mm: 300, angle_deg: 25, band_mm: 10 };   // band_mm(분사 띠 두께)는 임시
  NOZZLE.width_mm = Math.round(2 * NOZZLE.dist_mm * Math.tan(NOZZLE.angle_deg * Math.PI / 360));

  const work = {
    wet_rag(i, a) {                                            // 용제가 기름을 녹임 → 녹은 오염은 젖은 막에 남음
      const o = S.Oil[i], to = Math.min(o, a * 4);
      S.Oil[i] = o - to; S.Dis[i] = Math.min(1, S.Dis[i] + to);
    },
    nozzle(i, a) {                                             // 녹은 오염은 잘 씻기고, 녹이지 않은 기름은 느리게 씻김
      S.Dis[i] = Math.max(0, S.Dis[i] - a * 8);
      S.Oil[i] = Math.max(0, S.Oil[i] - a * 0.6);
    },
  };

  const make = (id, name, u, v, label, desc, shapeLabel) => ({
    id, name, degrease: true, desc, phys: { label },
    shape() { return { kind: 'ellipse', u, v, label: shapeLabel }; },
    apply(dt, p) {
      const f = work[id]; if (!f) return;
      ellipse(p.x, p.y, p.ang || 0, u / 2, v / 2, (i, w) => f(i, w * dt * p.pressure));
      if (id === 'nozzle') for (let k = -2; k <= 2; k++) Tools.fx('mist', p.x - Math.sin(p.ang || 0) * k * v / 5, p.y + Math.cos(p.ang || 0) * k * v / 5, 3, p.ang || 0);
    },
  });

  Tools.list.push(
    make('uv', 'UV 램프', 44, 44, 'UV 램프(365 nm) — 검사', '주변을 어둡게 하면 유분이 형광을 냅니다. 처리 전 탐지와 처리 후 확인에 씁니다. 형광을 내지 않는 기름도 있습니다.'),
    make('water', '물 분무', 40, 40, '물 분무 — 검사', '깨끗한 면은 물이 고르게 퍼지고, 유분이 있으면 물방울로 맺힙니다.'),
    make('white', '흰천 시험', 14, 14, '흰천 시험 — 검사', '눌러 닦은 흰 천에 오염이 묻어 나오는지 봅니다.'),
    make('wet_rag', '용제 헝겊', 50, 50, '용제 헝겊 — 탈지', '유분을 녹입니다. 녹은 오염은 청수 노즐로 씻어 냅니다.'),
    make('nozzle', '청수 노즐', NOZZLE.band_mm, NOZZLE.width_mm, '청수 노즐(부채꼴) — 헹굼', `거리 ${NOZZLE.dist_mm / 10} cm · 분사각 ${NOZZLE.angle_deg}° → 폭 ${NOZZLE.width_mm} mm. 녹은 오염을 씻어 냅니다. 분사 띠 두께는 임시값.`, `분사 폭 ${NOZZLE.width_mm} mm`),
  );

  // ---------- UV 램프: 주변을 어둡게 하고, 그 자리의 실제 표면(색·유분)을 다시 조명해 그림 ----------
  // UV 참고: 광유는 365 nm 에서 주로 푸른 계열로 형광(자료에 따라 녹색). 색·밝기 값은 눈으로 맞춘 임시값.
  const BN = 260, beam = document.createElement('canvas'), glow = document.createElement('canvas');
  beam.width = beam.height = glow.width = glow.height = BN;
  const bg = beam.getContext('2d'), gg = glow.getContext('2d'), bimg = bg.createImageData(BN, BN), gimg = gg.createImageData(BN, BN);

  function drawBeam(g, mm, sx, sy, zoom) {
    const R = 55, d = bimg.data, e = gimg.data;
    for (let j = 0; j < BN; j++) for (let k = 0; k < BN; k++) {
      const dx = ((k + 0.5) / BN * 2 - 1) * R, dy = (1 - (j + 0.5) / BN * 2) * R, o4 = (j * BN + k) * 4;
      const q = Math.hypot(dx, dy) / R;
      const X = mm.x + dx, Y = mm.y + dy, x = (X * PX) | 0, y = (Y * PX) | 0;
      if (q >= 1 || x < 3 || y < 3 || x >= W - 3 || y >= H - 3) { d[o4 + 3] = e[o4 + 3] = 0; continue; }
      const i = y * W + x, c = i * 4, oil = S.Oil[i], ds = S.Dis[i];
      const edge = Math.min(1, (1 - q) * 4);
      const I = 0.72 * Math.exp(-Math.pow(q * 1.35, 4)) + 0.28 * Math.exp(-q * q * 9);       // 넓은 빔 + 가운데 핫스팟
      const lum = (S.cbuf[c] * 0.3 + S.cbuf[c + 1] * 0.5 + S.cbuf[c + 2] * 0.2) / 255;
      let er = 0, eg = 0, eb = 0;
      if (oil + ds > 0.02) {
        const mott = 0.55 + 0.9 * S.fbm(X / 2.3, Y / 1.7, 301);                               // 유막 두께 얼룩
        const o = Math.min(1, Math.pow(oil, 0.8) * 1.25 * mott), s = Math.min(1, ds * 1.4 * mott);
        er = 105 * o + 45 * s; eg = 175 * o + 105 * s; eb = 255 * o + 175 * s;                 // 유막 청백색
      }
      d[o4] = 3 + I * (lum * 62 + er); d[o4 + 1] = I * (lum * 24 + eg); d[o4 + 2] = 10 + I * (lum * 135 + eb);
      e[o4] = er * I; e[o4 + 1] = eg * I; e[o4 + 2] = eb * I; e[o4 + 3] = 255;
      d[o4 + 3] = 255 * edge;
    }
    g.save();
    g.fillStyle = 'rgba(4,0,14,0.84)'; g.fillRect(-1e5, -1e5, 2e5, 2e5);
    bg.putImageData(bimg, 0, 0); const r = R * zoom; g.drawImage(beam, sx - r, sy - r, r * 2, r * 2);
    gg.putImageData(gimg, 0, 0); g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.55; g.filter = `blur(${Math.max(3, 2.2 * zoom)}px)`;   // 형광 번짐
    g.drawImage(glow, sx - r, sy - r, r * 2, r * 2);
    g.restore();
  }

  // ---------- 물 분무 · 흰천의 화면 효과 (오버레이 캔버스) ----------
  const LN = 120, lens = document.createElement('canvas'); lens.width = lens.height = LN;
  const lg = lens.getContext('2d'), img = lg.createImageData(LN, LN), RAD = { water: 20, white: 7 };
  Tools.drawLens = function (g, id, mm, sx, sy, zoom) {
    if (id === 'uv') { drawBeam(g, mm, sx, sy, zoom); return; }
    const R = RAD[id]; if (!R) return;
    const d = img.data; let dirtSum = 0, n = 0;
    for (let j = 0; j < LN; j++) for (let k = 0; k < LN; k++) {
      const dx = ((k + 0.5) / LN * 2 - 1) * R, dy = (1 - (j + 0.5) / LN * 2) * R, q = Math.hypot(dx, dy) / R, o4 = (j * LN + k) * 4;
      if (q >= 1) { d[o4 + 3] = 0; continue; }
      const x = ((mm.x + dx) * PX) | 0, y = ((mm.y + dy) * PX) | 0, inside = x >= 0 && y >= 0 && x < W && y < H, i = y * W + x;
      const oil = inside ? S.Oil[i] : 0, ds = inside ? S.Dis[i] : 0, dirt = Math.min(1, oil + ds);
      dirtSum += dirt; n++;
      let c = [0, 0, 0], a = 0;
      if (id === 'water') {
        c = [120, 190, 240]; a = 0.18;
        if (dirt > 0.08) { const bead = S.vnoise((mm.x + dx) * 0.7, (mm.y + dy) * 0.7, 9); if (bead > 0.66) { c = [225, 245, 255]; a = 0.85; } else a = 0.04; }
      }
      d[o4] = c[0]; d[o4 + 1] = c[1]; d[o4 + 2] = c[2]; d[o4 + 3] = a * 255 * Math.min(1, (1 - q) * 6);
    }
    const r = R * zoom;
    if (id === 'white') {
      const t = Math.min(1, n ? dirtSum / n * 1.5 : 0);
      g.fillStyle = `rgb(${245 - 150 * t},${243 - 175 * t},${236 - 195 * t})`; g.fillRect(sx - r, sy - r, r * 2, r * 2);
      g.fillStyle = '#fff'; g.font = '12px sans-serif'; g.fillText(t > 0.03 ? '오염 묻어남' : '깨끗함', sx - r, sy + r + 14);
      return;
    }
    lg.putImageData(img, 0, 0); g.drawImage(lens, sx - r, sy - r, r * 2, r * 2);
  };
})();
