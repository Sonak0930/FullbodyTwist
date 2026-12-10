// g1.js — G1 유분·그리스 탈지 도구: 검사 4종(사선 조명·UV·물 분무·흰천) + 처리 2종(용제 헝겊·마른 헝겊).
// 도구 구성과 접촉 반지름은 simulator/sim_local/tablet.html 의 G1 단계를 따름. 제거 속도는 임시값.
// 스크레이퍼는 tools.js 의 것을 그대로 씀. tablet.html 의 헝겊 오염 포화·용제 증발 잔류는 여기서 다루지 않음.
(function () {
  const S = window.Surf, PX = S.PXMM, W = S.W, H = S.H;

  function disc(cx, cy, R, fn) {
    const x0 = Math.max(0, ((cx - R) * PX) | 0), x1 = Math.min(W - 1, Math.ceil((cx + R) * PX));
    const y0 = Math.max(0, ((cy - R) * PX) | 0), y1 = Math.min(H - 1, Math.ceil((cy + R) * PX));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const q = Math.hypot((x + 0.5) / PX - cx, (y + 0.5) / PX - cy) / R;
      if (q < 1) fn(y * W + x, Math.min(1, (1 - q) * 3));
    }
    S.markDirty(x0, y0, x1 + 1, y1 + 1);
  }

  const wipe = {
    wet_rag(i, a) {
      const g = S.Grease[i], o = S.Oil[i];
      if (g > 0.35) { S.Oil[i] = Math.min(1, o + a * 0.5); S.Grease[i] = g - a * 0.1; return; }   // 두꺼운 그리스는 번지기만 함 → 스크레이퍼 먼저
      const tg = Math.min(g, a * 4), to = Math.min(o, a * 4);
      S.Grease[i] = g - tg; S.Oil[i] = o - to; S.Dis[i] = Math.min(1, S.Dis[i] + tg + to);        // 녹은 오염은 젖은 막에 남음
    },
    dry_rag(i, a) { S.Dis[i] = Math.max(0, S.Dis[i] - a * 6); },                                   // 용제에 녹은 것만 닦여 나감
  };

  const make = (id, name, R, label, desc) => ({
    id, name, g1: true, desc, phys: { label },
    shape() { return { kind: 'ellipse', u: R * 2, v: R * 2 }; },
    apply(dt, p) { const f = wipe[id]; if (f) disc(p.x, p.y, R, (i, w) => f(i, w * dt * p.pressure)); },
  });

  Tools.list.push(
    make('rake', 'G1 사선 조명', 25, '사선(레이킹) 조명 — 검사', '왼쪽에서 8°로 낮게 비춰, 요철의 긴 그림자와 유막의 번들거림을 봅니다. 표면을 바꾸지 않습니다.'),
    make('uv', 'G1 UV 램프', 22, 'UV 램프(365 nm) — 검사', '주변을 어둡게 하면 유분이 형광을 냅니다: 유막은 청백색, 두꺼운 그리스는 어두운 녹황색. 처리 전 탐지와 처리 후 검증에 씁니다.'),
    make('water', 'G1 물 분무', 20, '물 분무 — 검사', '깨끗한 면은 물이 고르게 퍼지고, 유분이 있으면 물방울로 맺힙니다.'),
    make('white', 'G1 흰천 시험', 7, '흰천 시험 — 검사', '눌러 닦은 흰 천에 오염이 묻어 나오는지 봅니다.'),
    make('wet_rag', 'G1 용제 헝겊', 25, '용제 헝겊 — 탈지', '유막과 얇은 그리스를 녹입니다. 바로 마른 헝겊으로 닦아야 합니다. 두꺼운 그리스는 번지므로 스크레이퍼를 먼저 쓰세요.'),
    make('dry_rag', 'G1 마른 헝겊', 25, '마른 헝겊 — 탈지', '용제에 녹은 오염을 닦아 냅니다. 용제 없이는 유분이 지워지지 않습니다.'),
  );

  // ---------- UV 램프 · 사선 조명: 주변을 어둡게 하고, 그 자리의 실제 표면(색·높이·유분)을 다시 조명해 그림 ----------
  // UV 참고: 광유는 365 nm 에서 주로 푸른 계열로 형광(자료에 따라 녹색), 그리스는 약하게 빛남. 색·밝기 값은 눈으로 맞춘 임시값.
  const BN = 260, beam = document.createElement('canvas'), glow = document.createElement('canvas');
  beam.width = beam.height = glow.width = glow.height = BN;
  const bg = beam.getContext('2d'), gg = glow.getContext('2d'), bimg = bg.createImageData(BN, BN), gimg = gg.createImageData(BN, BN);
  const height = (x, y) => { const i = y * W + x; return S.Hb[i] + S.F[i]; };
  const EL = 8 * Math.PI / 180, SE = Math.sin(EL), CE = Math.cos(EL), TE = Math.tan(EL);   // 사선 조명: 왼쪽에서 8°

  function drawBeam(g, uv, mm, sx, sy, zoom) {
    const R = uv ? 55 : 70, d = bimg.data, e = gimg.data;
    for (let j = 0; j < BN; j++) for (let k = 0; k < BN; k++) {
      const dx = ((k + 0.5) / BN * 2 - 1) * R, dy = (1 - (j + 0.5) / BN * 2) * R, o4 = (j * BN + k) * 4;
      const q = uv ? Math.hypot(dx, dy) / R : Math.hypot(dx / R, dy / (R * 0.62));
      const X = mm.x + dx, Y = mm.y + dy, x = (X * PX) | 0, y = (Y * PX) | 0;
      if (q >= 1 || x < 3 || y < 3 || x >= W - 3 || y >= H - 3) { d[o4 + 3] = e[o4 + 3] = 0; continue; }
      const i = y * W + x, c = i * 4, gr = S.Grease[i], oil = S.Oil[i], ds = S.Dis[i];
      const edge = Math.min(1, (1 - q) * 4);
      if (uv) {
        const I = 0.72 * Math.exp(-Math.pow(q * 1.35, 4)) + 0.28 * Math.exp(-q * q * 9);       // 넓은 빔 + 가운데 핫스팟
        const lum = (S.cbuf[c] * 0.3 + S.cbuf[c + 1] * 0.5 + S.cbuf[c + 2] * 0.2) / 255;
        let er = 0, eg = 0, eb = 0;
        if (oil + gr + ds > 0.02) {
          const mott = 0.55 + 0.9 * S.fbm(X / 2.3, Y / 1.7, 301);                               // 유막 두께 얼룩
          const o = Math.min(1, Math.pow(oil, 0.8) * 1.25 * mott), s = Math.min(1, ds * 1.4 * mott), t = Math.min(1, gr * 1.1);
          er = (105 * o + 45 * s) * (1 - t) + 92 * t * mott;                                     // 유막 청백색, 그리스는 어둡고 탁한 녹황색
          eg = (175 * o + 105 * s) * (1 - t) + 128 * t * mott;
          eb = (255 * o + 175 * s) * (1 - t) + 78 * t * mott;
        }
        d[o4] = 3 + I * (lum * 62 + er); d[o4 + 1] = I * (lum * 24 + eg); d[o4 + 2] = 10 + I * (lum * 135 + eb);
        e[o4] = er * I; e[o4 + 1] = eg * I; e[o4 + 2] = eb * I; e[o4 + 3] = 255;
      } else {
        const I = Math.exp(-Math.pow(q * 1.25, 4)) * (1.05 - 0.35 * (dx / R));                  // 광원(왼쪽)에서 멀수록 약함
        const sX = (height(x + 2, y) - height(x - 2, y)) * PX / 4, sY = (height(x, y + 2) - height(x, y - 2)) * PX / 4;
        let shade = Math.max(0, (sX * CE + SE) / Math.sqrt(sX * sX + sY * sY + 1)) / SE;
        const h0 = height(x, y);
        for (let t = 0.5; t < 24; t *= 1.35) {                                                   // 광원 쪽에 더 높은 곳이 있으면 그림자
          const xs = x - ((t * PX) | 0); if (xs < 0) break;
          if (height(xs, y) > h0 + t * TE + 0.02) { shade *= 0.15; break; }
        }
        const lit = I * (0.16 + 0.74 * Math.min(2.6, shade));
        const film = Math.min(1, (oil + gr + ds) * 1.4);                                        // 유막은 매끈해서 길게 번들거림
        const gl = film > 0.05 ? film * I * 190 * Math.exp(-Math.pow((dx - 8 + 9 * (S.fbm(X / 6, Y / 3, 311) - 0.5)) / 11, 2)) : 0;
        d[o4] = S.cbuf[c] * lit * 1.12 + gl; d[o4 + 1] = S.cbuf[c + 1] * lit * 1.05 + gl * 0.96; d[o4 + 2] = S.cbuf[c + 2] * lit * 0.92 + gl * 0.86;
        e[o4 + 3] = 0;
      }
      d[o4 + 3] = 255 * edge;
    }
    g.save();
    g.fillStyle = uv ? 'rgba(4,0,14,0.84)' : 'rgba(0,0,0,0.62)'; g.fillRect(-1e5, -1e5, 2e5, 2e5);
    bg.putImageData(bimg, 0, 0); const r = R * zoom; g.drawImage(beam, sx - r, sy - r, r * 2, r * 2);
    if (uv) {                                                                                   // 형광 번짐
      gg.putImageData(gimg, 0, 0); g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.55; g.filter = `blur(${Math.max(3, 2.2 * zoom)}px)`;
      g.drawImage(glow, sx - r, sy - r, r * 2, r * 2);
    }
    g.restore();
  }

  // ---------- 물 분무 · 흰천의 화면 효과 (오버레이 캔버스) ----------
  const LN = 120, lens = document.createElement('canvas'); lens.width = lens.height = LN;
  const lg = lens.getContext('2d'), img = lg.createImageData(LN, LN), RAD = { water: 20, white: 7 };
  Tools.drawLens = function (g, id, mm, sx, sy, zoom) {
    if (id === 'uv' || id === 'rake') { drawBeam(g, id === 'uv', mm, sx, sy, zoom); return; }
    const R = RAD[id]; if (!R) return;
    const d = img.data; let dirtSum = 0, n = 0;
    for (let j = 0; j < LN; j++) for (let k = 0; k < LN; k++) {
      const dx = ((k + 0.5) / LN * 2 - 1) * R, dy = (1 - (j + 0.5) / LN * 2) * R, q = Math.hypot(dx, dy) / R, o4 = (j * LN + k) * 4;
      if (q >= 1) { d[o4 + 3] = 0; continue; }
      const x = ((mm.x + dx) * PX) | 0, y = ((mm.y + dy) * PX) | 0, inside = x >= 0 && y >= 0 && x < W && y < H, i = y * W + x;
      const gr = inside ? S.Grease[i] : 0, oil = inside ? S.Oil[i] : 0, ds = inside ? S.Dis[i] : 0, dirt = Math.min(1, gr + oil + ds);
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
