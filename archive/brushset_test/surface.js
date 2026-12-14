// surface.js — 높이장 + 재질 레이어 상태, 새 PBR 작업면 생성, dirty-rect 재계산(색/노말/거칠기·금속/AO)
// 모든 길이는 mm. 격자 해상도 PXMM 하나로 전체가 결정됨. gy는 위쪽이 +(three.js UV와 동일).
(function () {
  const PXMM = 6, WMM = 300, HMM = 200;           // 보이는 작업면 300×200 mm @ 6 px/mm
  const W = WMM * PXMM, H = HMM * PXMM, N = W * H;
  const TEX = 'tex/';
  const STEEL_MM = 160, RUST_MM = 120;             // 타일 1장이 덮는 실제 길이 (hullsurf.js 와 동일 160 mm)

  function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function hash2(x, y, seed) { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1274126177); h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; }
  function vnoise(x, y, seed) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = hash2(xi, yi, seed), b = hash2(xi + 1, yi, seed), c = hash2(xi, yi + 1, seed), d = hash2(xi + 1, yi + 1, seed);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  const fbm = (x, y, s) => vnoise(x, y, s) * 0.55 + vnoise(x * 2.1, y * 2.1, s + 7) * 0.28 + vnoise(x * 4.3, y * 4.3, s + 13) * 0.17;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const mix = (a, b, t) => a + (b - a) * t;

  function loadTile(name) {
    return new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => {
        try {
          const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
          const g = c.getContext('2d'); g.drawImage(im, 0, 0);
          res({ w: c.width, h: c.height, d: g.getImageData(0, 0, c.width, c.height).data });
        } catch (e) { rej(e); }   // file:// 로 열면 canvas 보안 오류 → 로딩 문구에 표시
      };
      im.onerror = () => rej(new Error('texture load failed: ' + name));
      im.src = TEX + name;
    });
  }

  const S = {
    PXMM, WMM, HMM, W, H, N, ready: false,
    Hb: new Float32Array(N),    // 기저 미세 기복 (mm): 강판 질감, 연삭 긁힘, 블라스트 피트
    F: new Float32Array(N),     // 제거 가능한 돌출 높이 (mm): 스패터·슬래그·비드·녹 두께
    Sc: new Float32Array(N),    // 오염물(스패터/슬래그/비드) 색 피복 0..1
    Kind: new Uint8Array(N),    // 1 스패터 2 슬래그 3 비드
    Rt: new Float32Array(N),    // 녹 0..1
    Pol: new Float32Array(N),   // 연마도 0..1 (거칠기↓)
    Ht: new Float32Array(N),    // 열변색 0..1
    Bl: new Float32Array(N),    // 블라스트 백색화 0..1 (Sa 2.5 시각)
    Pt: new Float32Array(N),    // 도막(회색 숍프라이머) 잔존 0..1
    Oil: new Float32Array(N),    // 얇은 유막
    Dis: new Float32Array(N),    // 용제에 녹아 젖은 막에 남은 오염
    cbuf: new Uint8Array(N * 4), nbuf: new Uint8Array(N * 4), rbuf: new Uint8Array(N * 4),
    dirty: null, init: null, y0: 100,
  };
  // 유분: ABS 2017 사진 3(숍프라이머 위의 둥근 어두운 점 여러 개)의 모양을 눈으로 보고 재현. 개수·크기·위치는 임시값.
  const OIL = { clusters: 7, perCluster: [6, 14], spread_mm: 13, singles: 25, r_mm: [1, 7.5] };
  let TS, TR;   // steel/rust 타일 { color, height, rough }
  // 비드 형상은 실측 스캔(bead_data.js). 나머지 결함 치수는 어떤 문서에도 일반 값이 없어 임시값(참조 사진 육안 비교).
  const BS = window.BEAD_SCAN;
  const beadUm = new Uint16Array(Uint8Array.from(atob(BS.b64), c => c.charCodeAt(0)).buffer);
  S.DIM = { known: false, bead_h_mm: BS.peak_mm, bead_hw_mm: BS.hw_mm, spat_r_mm: [0.12, 0.9], spat_aspect: 0.4, spat_n: 900, slag_h_mm: [0.15, 0.4],
    note: '비드 높이·폭은 BAM WID615 L6 용접 후 스캔 실측. 스패터 알갱이 크기, 슬래그 두께는 문서 근거 없음 — 임시(사진 육안 비교)' };
  const WIDEN = BS.hw_mm - 2.2;      // 녹·슬래그·스패터 배치 규칙은 반폭 2.2 mm 기준이라, 늘어난 폭만큼 바깥으로 민다
  // 비드 높이(mm): t = 이음선 방향 위치, sd = 중심선에서의 부호 거리. 측정 구간보다 길면 거울 반복.
  function beadAt(t, sd) {
    const { nx, ny, pxmm, hw_mm } = BS, period = 2 * (nx - 1);
    let u = Math.abs(t * pxmm) % period; if (u > nx - 1) u = period - u;
    const v = clamp((sd + hw_mm) * pxmm, 0, ny - 1);
    const u0 = Math.min(nx - 2, u | 0), v0 = Math.min(ny - 2, v | 0), fu = u - u0, fv = v - v0, k = u0 * ny + v0;
    return mix(mix(beadUm[k], beadUm[k + 1], fv), mix(beadUm[k + ny], beadUm[k + ny + 1], fv), fu) / 1000;
  }

  S.markDirty = function (x0, y0, x1, y1) {
    x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0)); x1 = Math.min(W, Math.ceil(x1)); y1 = Math.min(H, Math.ceil(y1));
    if (x1 <= x0 || y1 <= y0) return;
    const d = S.dirty;
    if (!d) S.dirty = { x0, y0, x1, y1 };
    else { d.x0 = Math.min(d.x0, x0); d.y0 = Math.min(d.y0, y0); d.x1 = Math.max(d.x1, x1); d.y1 = Math.max(d.y1, y1); }
  };

  // ---------- 영역 재계산: 색 / 노말 / 거칠기·금속 / AO ----------
  const KC = [null, [78, 82, 92], [98, 82, 68], [132, 126, 116], [188, 188, 182]];   // 4 = 백색 녹(아연/강재 부식 분말)
  const PAINT = [138, 140, 136];    // 회색 숍프라이머 (ABS 2017 사진 3의 색을 눈으로 맞춤). KC: 스패터(청회색) 슬래그(갈회색) 비드(은회색)
  function refresh(x0, y0, x1, y1) {
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(W, x1); y1 = Math.min(H, y1);
    const { Hb, F, Sc, Kind, Rt, Pol, Ht, Bl, Pt, cbuf, nbuf, rbuf } = S;
    const sc = PXMM / 2;
    const sw = TS.color.w, sh = TS.color.h, rw = TR.color.w, rh = TR.color.h;
    const kx = sw / (STEEL_MM * PXMM), kr = rw / (RUST_MM * PXMM);
    const ao3 = 3;
    for (let y = y0; y < y1; y++) {
      const ym = y > 0 ? y - 1 : y, yp = y < H - 1 ? y + 1 : y, ya = y >= ao3 ? y - ao3 : 0, yb = y < H - ao3 ? y + ao3 : H - 1;
      const sy = ((y * kx) | 0) % sh, ry = (((y + 311) * kr) | 0) % rh;
      for (let x = x0; x < x1; x++) {
        const i = y * W + x, T = Hb[i] + F[i];
        const xm = x > 0 ? x - 1 : x, xp = x < W - 1 ? x + 1 : x, xa = x >= ao3 ? x - ao3 : 0, xb = x < W - ao3 ? x + ao3 : W - 1;
        // 노말 (mm 기준 실제 기울기)
        const dx = (Hb[y * W + xp] + F[y * W + xp] - Hb[y * W + xm] - F[y * W + xm]) * sc;
        const dy = (Hb[yp * W + x] + F[yp * W + x] - Hb[ym * W + x] - F[ym * W + x]) * sc;
        const il = 1 / Math.sqrt(dx * dx + dy * dy + 1), j = i * 4;
        nbuf[j] = (-dx * il * 0.5 + 0.5) * 255; nbuf[j + 1] = (-dy * il * 0.5 + 0.5) * 255; nbuf[j + 2] = (il * 0.5 + 0.5) * 255; nbuf[j + 3] = 255;
        // AO: 주변 평균보다 낮을수록 어둡게 (광원 불필요)
        const avg = (Hb[y * W + xa] + F[y * W + xa] + Hb[y * W + xb] + F[y * W + xb] + Hb[ya * W + x] + F[ya * W + x] + Hb[yb * W + x] + F[yb * W + x]) * 0.25;
        const ao = clamp(1 - 0.9 * Math.max(0, avg - T), 0.4, 1);
        // 기본 강판
        const si = ((((x * kx) | 0) % sw) + sy * sw) * 4;
        let r = TS.color.d[si], g = TS.color.d[si + 1], b = TS.color.d[si + 2];
        let rough = TS.rough.d[si] / 255 * 0.8 + 0.1, metal = 0.9;
        const pk = Pt[i];
        if (pk > 0.01) {
          const l = 0.88 + TS.color.d[si] / 255 * 0.26, t = Math.min(1, pk);
          r = mix(r, PAINT[0] * l, t); g = mix(g, PAINT[1] * l, t); b = mix(b, PAINT[2] * l, t);
          rough = mix(rough, 0.58, t); metal = mix(metal, 0.03, t);
        }
        const rk = Rt[i];
        if (rk > 0.01) {
          const ri = ((((x * kr) | 0) % rw) + ry * rw) * 4;
          const t = Math.min(1, rk * 1.05);
          r = mix(r, TR.color.d[ri], t); g = mix(g, TR.color.d[ri + 1], t); b = mix(b, TR.color.d[ri + 2], t);
          rough = mix(rough, 0.93, t); metal = mix(metal, 0.08, t);
        }
        const k = Sc[i];
        if (k > 0.01) {
          const kd = Kind[i], c = KC[kd] || KC[1], lum = 0.75 + TS.color.d[si] / 255 * 0.5;
          r = mix(r, c[0] * lum, k); g = mix(g, c[1] * lum, k); b = mix(b, c[2] * lum, k);
          const kr_ = kd === 2 ? 0.9 : kd === 3 ? 0.72 : kd === 4 ? 0.95 : 0.68, km = kd === 2 || kd === 4 ? 0.15 : 0.55;
          rough = mix(rough, kr_, k); metal = mix(metal, km, k);
        }
        const bl = Bl[i];
        if (bl > 0.01) {
          const l = 0.78 + TS.color.d[si] / 255 * 0.45, t = Math.min(1, bl * 0.9);
          r = mix(r, 172 * l, t); g = mix(g, 172 * l, t); b = mix(b, 170 * l, t);
          rough = mix(rough, 0.8, t); metal = mix(metal, 0.65, t);
        }
        const h = Ht[i];
        if (h > 0.01) {
          const s = Math.min(1, h * 1.4) * 0.6 * (1 - Math.min(1, pk));
          const tr = h < 0.5 ? mix(1.0, 0.72, h * 2) : mix(0.72, 0.45, (h - 0.5) * 2), tg = h < 0.5 ? mix(0.86, 0.5, h * 2) : mix(0.5, 0.62, (h - 0.5) * 2), tb = h < 0.5 ? mix(0.5, 0.85, h * 2) : mix(0.85, 1.0, (h - 0.5) * 2);
          r *= mix(1, tr, s); g *= mix(1, tg, s); b *= mix(1, tb, s);
        }
        const p = Pol[i];
        if (p > 0.01) { const f = 1 + 0.16 * p; r *= f; g *= f; b *= f; rough = rough * (1 - 0.7 * p) + 0.12 * p; }
        const oil = S.Oil[i];
        // 유분 오염은 문서 사진을 팝업으로 띄우는 대신, 강판 위 컬러·거칠기·금속도 레이어로 직접 렌더링한다.
        if (oil > 0.01) {
          const film = clamp(oil * 0.9, 0, 0.78), pool = fbm(x / 14, y / 11, 251);
          const stain = [43 + pool * 15, 42 + pool * 13, 37 + pool * 11];
          r = mix(r, stain[0], film * 0.72); g = mix(g, stain[1], film * 0.72); b = mix(b, stain[2], film * 0.72);
          rough = mix(rough, 0.12 + pool * 0.06, film); metal = mix(metal, 0.42, film * 0.8);
        }
        const dis = S.Dis[i];
        if (dis > 0.01) {                     // 용제로 젖은 막: 어둡고 번들거림
          const t = Math.min(1, dis);
          r = mix(r, 60, t * 0.5); g = mix(g, 66, t * 0.5); b = mix(b, 62, t * 0.5);
          rough = mix(rough, 0.1, t);
        }
        cbuf[j] = Math.min(255, r * ao); cbuf[j + 1] = Math.min(255, g * ao); cbuf[j + 2] = Math.min(255, b * ao); cbuf[j + 3] = 255;
        rbuf[j] = 255; rbuf[j + 1] = clamp(rough, 0.05, 1) * 255; rbuf[j + 2] = clamp(metal, 0, 1) * 255; rbuf[j + 3] = 255;
      }
    }
  }

  // 변경된 영역(+노말/AO 이웃 여백 3 px)만 재계산하고 그 사각형을 돌려줌
  S.refreshDirty = function () {
    const d = S.dirty; if (!d) return null;
    S.dirty = null;
    const m = 4, r = { x0: Math.max(0, d.x0 - m), y0: Math.max(0, d.y0 - m), x1: Math.min(W, d.x1 + m), y1: Math.min(H, d.y1 + m) };
    refresh(r.x0, r.y0, r.x1, r.y1);
    return r;
  };

  // ---------- 새 PBR 작업면 생성: 숍프라이머가 칠해진 블록 면, 결함은 용접 이음부 주변에만 ----------
  // 참조: cutouts/weld_line, primer_and_rust, white_rust, slag, spatter 의 구성(이음부 T자, 도막 박리, 가장자리 녹, 백색 녹, 스패터 분포)을
  // 눈으로 보고 절차적으로 재현. 해당 이미지의 픽셀은 사용하지 않음(라이선스 미확인).
  const XV = 225;                                   // 수직 이음선 x (mm)
  const yc = x => 100 + 1.1 * Math.sin(x / 31) + 0.5 * Math.sin(x / 9 + 1);
  const xv = y => XV + 0.9 * Math.sin(y / 17);
  S.seamD = function (xm, ym) {                      // 가장 가까운 이음선까지 거리(mm)와 비드 중심선 부호 거리
    const yh = yc(xm), dh = Math.abs(ym - yh);
    let dv;
    if (ym <= yh) dv = Math.abs(xm - xv(ym)); else dv = Math.hypot(xm - xv(yh), ym - yh);
    return Math.min(dh, dv);
  };
  function generate(seed) {
    const rand = rng(seed);
    const { Hb, F, Sc, Kind, Rt, Pol, Ht, Bl, Pt, Oil } = S;
    Hb.fill(0); F.fill(0); Sc.fill(0); Kind.fill(0); Rt.fill(0); Pol.fill(0); Ht.fill(0); Bl.fill(0); Pt.fill(0); Oil.fill(0); S.Dis.fill(0);
    const sw = TS.height.w, sh = TS.height.h, kx = sw / (STEEL_MM * PXMM);
    const hw = 2.2;                                  // 배치 규칙의 기준 반폭 (mm). D < hw 이면 실측 비드 안쪽
    const D = new Float32Array(N);                   // 이음선까지 거리에서 WIDEN 을 뺀 값 (mm)
    for (let y = 0; y < H; y++) { const sy = ((y * kx) | 0) % sh; for (let x = 0; x < W; x++) {
      const i = y * W + x, xm = x / PXMM, ym = y / PXMM;
      D[i] = Math.max(0, S.seamD(xm, ym) - WIDEN);
      Hb[i] = (TS.height.d[((((x * kx) | 0) % sw) + sy * sw) * 4] / 255 - 0.5) * 0.1;
    } }
    // 도막: 이음부에서 멀수록 온전. 가장자리는 불규칙하게 타서 벗겨진 띠(노출 강재)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, xm = x / PXMM, ym = y / PXMM, d = D[i];
      const bare = 8.5 + 5 * (fbm(xm / 6, ym / 6, 41) - 0.5) * 2;
      let pt = clamp((d - bare) / 0.9, 0, 1);
      // 이음부 주변 15 mm 안쪽의 도막 열손상 점·박리
      if (pt > 0 && d < 30) { const n = fbm(xm / 2.2, ym / 2.2, 43), prob = Math.exp(-(d - bare) / 7) * 0.9; if (n > 0.78 - prob * 0.35 && prob > 0.1) pt *= clamp(1 - (n - (0.78 - prob * 0.35)) * 14, 0, 1); }
      Pt[i] = pt;
      // 도막 오렌지 필 + 롤러 줄무늬
      if (pt > 0) Hb[i] += pt * ((fbm(xm * 3.5, ym * 3.5, 51) - 0.5) * 0.05 + (fbm(xm / 50, ym * 0.6, 52) - 0.5) * 0.02);
    }
    // 열영향부 변색 (노출 강재 위)
    for (let i = 0; i < N; i++) { const d = D[i]; Ht[i] = 0.85 * Math.exp(-((d / 10) * (d / 10))) * (0.75 + 0.25 * fbm((i % W) / PXMM / 6, ((i / W) | 0) / PXMM / 6, 3)); }
    // 비드
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, d = D[i], xm = x / PXMM, ym = y / PXMM;
      if (d < hw) {
        const yh = yc(xm); let h = 0;
        if (Math.abs(ym - yh) < BS.hw_mm) h = beadAt(xm, ym - yh);
        if (ym <= yh && Math.abs(xm - xv(ym)) < BS.hw_mm) h = Math.max(h, beadAt(ym, xm - xv(ym)));
        F[i] = h; Sc[i] = 1; Kind[i] = 3; Pt[i] = 0;
      }
    }
    // 슬래그: 비드 가장자리 불규칙 껍질 / 백색 녹: 비드 양측 노출 띠
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, d = D[i], xm = x / PXMM, ym = y / PXMM;
      if (d > hw - 0.8 && d < hw + 3.6) {
        const n = fbm(xm / 3, ym / 3, 21), edge = clamp(1 - (d - hw) / 3.2, 0, 1);
        if (n * 0.6 + edge * 0.5 > 0.64) { const h = S.DIM.slag_h_mm[0] + (S.DIM.slag_h_mm[1] - S.DIM.slag_h_mm[0]) * fbm(xm * 1.5, ym * 1.5, 5) * 2; if (h > F[i]) { F[i] = h; Sc[i] = 1; Kind[i] = 2; } }
      }
      if (d > hw + 0.5 && d < 16 && Kind[i] === 0) {
        const n = fbm(xm / 4, ym / 4, 61), m = fbm(xm * 3, ym * 3, 62), pr = Math.exp(-(d - hw) / 6);
        if (n * pr > 0.34 && m > 0.56) { F[i] = 0.06 + 0.2 * m; Sc[i] = clamp((m - 0.45) * 5, 0, 1) * 0.95; Kind[i] = 4; Pt[i] *= 0.5; }
      }
    }
    // 녹: 노출 띠(비드 가장자리)에 진하게, 이음선에서 아래로 번진 녹물 줄무늬
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, d = D[i], xm = x / PXMM, ym = y / PXMM;
      if (Kind[i] === 3) continue;
      let m = 0;
      if (d < 12) { const n = fbm(xm / 2.5, ym / 2.5, 77); m = clamp(1 - (d - hw) / 6, 0, 1) * clamp((n - 0.3) * 2.2, 0, 1); }
      const bleed = fbm(xm * 1.8, ym / 22, 79) - 0.5;
      if (d < 26 && bleed > 0.08) m = Math.max(m, clamp((bleed - 0.08) * 6, 0, 0.6) * Math.exp(-d / 14));
      if (m > 0) { Rt[i] = Math.min(0.92, m); F[i] += m * (0.05 + 0.08 * fbm(xm * 2.2, ym * 2.2, 9)); }
    }
    // 긁힘: 이음부 주변 도막에 가는 선 (노출 강재가 보임)
    for (let n = 0; n < 16; n++) {
      const sx = rand() * WMM, sy = (rand() < 0.65 ? yc(sx) + (rand() - 0.5) * 70 : rand() * HMM), a = rand() * Math.PI, L = 8 + rand() * 24;
      for (let t = 0; t < L; t += 0.15) { const px = (sx + Math.cos(a) * t) * PXMM | 0, py = (sy + Math.sin(a) * t) * PXMM | 0; if (px < 0 || py < 0 || px >= W || py >= H) continue; const i = py * W + px; if (D[i] < 40 && Kind[i] === 0) { Pt[i] = 0; } }
    }
    // 스패터 구슬: 이음선 주위 정규분포 (반경 0.2~2.2 mm)
    const gauss = () => { let u = 0; while (!u) u = rand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand()); };
    for (let n = 0; n < S.DIM.spat_n; n++) {
      let cx, cy;
      const off = () => { const g = gauss() * 11; return g + Math.sign(g) * WIDEN; };
      if (rand() < 0.68) { cx = rand() * WMM; cy = yc(cx) + off(); } else { cy = rand() * 100; cx = xv(cy) + off(); }
      if (cx < 1 || cy < 1 || cx > WMM - 1 || cy > HMM - 1) continue;
      const r = Math.min(S.DIM.spat_r_mm[1], S.DIM.spat_r_mm[0] + (-Math.log(1 - rand() * 0.999)) * 0.13), px = cx * PXMM, py = cy * PXMM, R = Math.ceil(r * PXMM) + 1;
      for (let yy = Math.max(0, (py - R) | 0); yy < Math.min(H, py + R); yy++) for (let xx = Math.max(0, (px - R) | 0); xx < Math.min(W, px + R); xx++) {
        const dxm = (xx + 0.5 - px) / PXMM, dym = (yy + 0.5 - py) / PXMM, dd = dxm * dxm + dym * dym;
        if (dd >= r * r) continue;
        const dz = Math.sqrt(r * r - dd) * S.DIM.spat_aspect, i = yy * W + xx;
        if (dz > F[i] - 0.02 && Kind[i] !== 3) { F[i] = Math.max(F[i], dz); Sc[i] = 1; Kind[i] = 1; Pt[i] *= 0.35; }
      }
    }
    // 유분: 숍프라이머가 남아 있는 곳에만 둥근 얼룩을 흩뿌림 (몇 군데 모여 있고 나머지는 낱개)
    const orand = rng(seed + 1), spots = [];
    const ogauss = () => { let u = 0; while (!u) u = orand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * orand()); };
    const freePoint = () => { let x, y; do { x = 8 + orand() * (WMM - 16); y = 8 + orand() * (HMM - 16); } while (S.seamD(x, y) < 38); return [x, y]; };
    const addSpot = (x, y) => spots.push({ x, y, r: OIL.r_mm[0] + Math.pow(orand(), 2.2) * (OIL.r_mm[1] - OIL.r_mm[0]), oil: 0.6 + orand() * 0.35 });
    for (let c = 0; c < OIL.clusters; c++) {
      const [cx, cy] = freePoint(), n = OIL.perCluster[0] + Math.floor(orand() * (OIL.perCluster[1] - OIL.perCluster[0]));
      for (let k = 0; k < n; k++) addSpot(cx + ogauss() * OIL.spread_mm, cy + ogauss() * OIL.spread_mm * 0.7);
    }
    for (let k = 0; k < OIL.singles; k++) addSpot(...freePoint());
    spots.forEach((q, n) => {
      const R = q.r * 1.3;
      for (let y = Math.max(0, ((q.y - R) * PXMM) | 0); y < Math.min(H, (q.y + R) * PXMM); y++)
        for (let x = Math.max(0, ((q.x - R) * PXMM) | 0); x < Math.min(W, (q.x + R) * PXMM); x++) {
          const i = y * W + x; if (Pt[i] < 0.5) continue;
          const xm = x / PXMM, ym = y / PXMM, wobble = 1 + (fbm(xm / 2.5, ym / 2.5, 97 + n) - 0.5) * 0.35;
          const d = Math.hypot(xm - q.x, ym - q.y) / (q.r * wobble);
          const v = clamp((1.1 - d) * 4, 0, 1) * q.oil;
          if (v > Oil[i]) Oil[i] = v;
        }
    });
    S.init = { spV: 0, rust: 0, paint: 0, slagV: 0, oil: 0 };
    for (let i = 0; i < N; i++) { if (Kind[i] === 1) S.init.spV += F[i]; S.init.rust += Rt[i]; S.init.paint += Pt[i]; S.init.oil += Oil[i]; }
  }

  S.build = async function (seed = 20261209) {
    const [sc, sh, sr, rc, rh, rr] = await Promise.all(['hull_steel_color.jpg', 'hull_steel_height.jpg', 'hull_steel_rough.jpg', 'hull_rust_color.jpg', 'hull_rust_height.jpg', 'hull_rust_rough.jpg'].map(loadTile));
    TS = { color: sc, height: sh, rough: sr }; TR = { color: rc, height: rh, rough: rr };
    generate(seed);
    refresh(0, 0, W, H);
    S.ready = true;
  };

  S.reset = function () { generate(20261209); refresh(0, 0, W, H); S.dirty = null; };

  // ---------- 지표 ----------
  S.metrics = function () {
    const { F, Hb, Kind, Rt, Pt, Pol, Oil } = S;
    let spV = 0, rust = 0, paint = 0, pol = 0, oil = 0, n = 0, mean = 0, sq = 0;
    for (let i = 0; i < N; i++) { if (Kind[i] === 1) spV += F[i]; rust += Rt[i]; paint += Pt[i]; pol += Pol[i]; oil += Oil[i] + S.Dis[i]; }
    const near = i => { const d = S.seamD((i % W) / PXMM, ((i / W) | 0) / PXMM) - WIDEN; return d > 6 && d < 30; };
    for (let i = 0; i < N; i += 7) if (near(i)) { mean += F[i] + Hb[i]; n++; }
    mean /= n || 1;
    for (let i = 0; i < N; i += 7) if (near(i)) { const v = F[i] + Hb[i] - mean; sq += v * v; }
    return { spatter: S.init.spV ? spV / S.init.spV : 0, rust: S.init.rust ? rust / S.init.rust : 0, paint: S.init.paint ? paint / S.init.paint : 0, oil: S.init.oil ? oil / S.init.oil : 0, sq_um: Math.sqrt(sq / (n || 1)) * 1000, polish: pol / N };
  };

  // 초기 상태 복사본(전/후 비교용)
  S.snapshot = () => ({ c: new Uint8Array(S.cbuf), n: new Uint8Array(S.nbuf), r: new Uint8Array(S.rbuf) });
  S.rng = rng; S.hash2 = hash2; S.vnoise = vnoise; S.fbm = fbm;
  window.Surf = S;
})();
