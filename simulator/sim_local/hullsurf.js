/* hullsurf.js — 선체 블록 작업면 실사 렌더러 (three.js r128, 전역 THREE 필요)
 * 태블릿 작업 영역(300 x 200 mm)에 조명을 받는 PBR 강판을 깐다. 상태(슬래그·스패터·비드·녹·도장)는 색·높이·거칠기 캔버스 3장으로 구워서
 * 높이맵 → 노말맵을 만들고, 환경맵으로 금속 반사를 낸다.
 * 바탕 재질은 ambientCG CC0 (tex/pbr/hull_*.jpg, make_hull.py 로 생성). 선체 고유 층(숍 프라이머 색조, 용접 흄 얼룩, 열영향부 변색, 번스루)은 절차적.
 * 쓰는 법: HullSurf.ensure({ren, scBoard, scx, ztop, KV}) → HullSurf.ok 이면 HullSurf.paint(world, surf, api)
 *   api = { isWeld(st), weldDots(st, w) }   (index.html 의 함수를 그대로 넘김)
 * 좌표: 캔버스 = 작업 영역 (bx 0~300 → x, by 0~200 → y 아래로), K px/mm. index.html scnDraw 의 P() 와 같은 방향. */
(function () {
  if (typeof THREE === 'undefined') { window.HullSurf = null; return; }
  const K = 4, W = 300 * K, H = 200 * K, BASE = 'tex/pbr/', PI = Math.PI;
  const HS = { ok: false, loading: false, mesh: null, env: null, K, W, H };
  const mk = (w = W, h = H) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const load = n => new Promise(r => { const im = new Image(); im.onload = () => r(im); im.onerror = () => r(null); im.src = BASE + n; });
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  let T = null, BASEC = null;         // 타일 캔버스들, 바탕 캔버스 3장 (색·높이·거칠기/금속)
  let CV = null, TX = null, MAT = null;

  // ---- 타일 준비: 높이는 128 중심으로, 거칠기는 (0, 거칠기, 금속) 채널로 바꿔 둠 ----
  function tileFrom(img, fn) {
    const c = mk(img.width, img.height), x = c.getContext('2d'); x.drawImage(img, 0, 0);
    if (fn) { const d = x.getImageData(0, 0, c.width, c.height), p = d.data; for (let i = 0; i < p.length; i += 4) fn(p, i); x.putImageData(d, 0, 0); }
    return c;
  }
  function prep(imgs) {
    const meanOf = img => { const c = tileFrom(img), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i]; return s / (d.length / 4); };
    const heightTile = (img, amp, mid) => { const m = meanOf(img); return tileFrom(img, (p, i) => { const v = clamp(mid + (p[i] - m) * amp, 0, 255); p[i] = p[i + 1] = p[i + 2] = v; }); };
    const rmTile = (img, lo, hi, metal) => tileFrom(img, (p, i) => { const v = p[i] / 255; p[i] = 0; p[i + 1] = (lo + (hi - lo) * v) * 255; p[i + 2] = metal * 255; });
    return {
      steel: { c: imgs.steelC, h: heightTile(imgs.steelH, 0.55, 128), rm: rmTile(imgs.steelR, 0.55, 0.9, 0.35) },
      rust: { c: imgs.rustC, h: heightTile(imgs.rustH, 1.1, 150), rm: rmTile(imgs.rustR, 0.78, 1.0, 0.08) },
      flash: { c: tileFrom(imgs.flashC, (p, i) => { p[i] *= 0.78; p[i + 1] *= 0.52; p[i + 2] *= 0.34; }), h: heightTile(imgs.flashH, 0.7, 134), rm: rmTile(imgs.flashR, 0.65, 0.95, 0.18) },   // 옅은 녹 = 주황빛으로 물들임
    };
  }
  const pat = (x, tile, mmPerTile, ox = 0, oy = 0) => { const p = x.createPattern(tile, 'repeat'), s = mmPerTile * K / tile.width; p.setTransform(new DOMMatrix().translate(ox, oy).scale(s)); return p; };

  // ---- 큰 규모 얼룩(몰링): 작은 난수 캔버스를 부드럽게 키워서 곱하기 ----
  function mottle(seed, cells = 10) {
    let sd = seed; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
    const s = mk(cells, Math.round(cells * 2 / 3)), x = s.getContext('2d'), d = x.createImageData(s.width, s.height);
    for (let i = 0; i < d.data.length; i += 4) { const v = 175 + rnd() * 80; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; }
    x.putImageData(d, 0, 0); const o = mk(), ox = o.getContext('2d'); ox.imageSmoothingEnabled = true; ox.imageSmoothingQuality = 'high'; ox.drawImage(s, 0, 0, W, H); return o;
  }

  // ---- 바탕: 블라스트 강판 + 숍 프라이머 색조 ----
  function makeBase() {
    const c = mk(), h = mk(), r = mk(), xc = c.getContext('2d'), xh = h.getContext('2d'), xr = r.getContext('2d');
    xc.fillStyle = pat(xc, T.steel.c, 160); xc.fillRect(0, 0, W, H);
    xh.fillStyle = pat(xh, T.steel.h, 160); xh.fillRect(0, 0, W, H);
    xr.fillStyle = pat(xr, T.steel.rm, 160); xr.fillRect(0, 0, W, H);
    // 숍 프라이머(아연 실리케이트): 회색 + 약간 녹색기, 곱하기로 입힘
    xc.globalCompositeOperation = 'multiply'; xc.fillStyle = 'rgb(168,176,172)'; xc.fillRect(0, 0, W, H);
    xc.globalCompositeOperation = 'source-over'; xc.globalAlpha = 0.16; xc.fillStyle = '#8c968f'; xc.fillRect(0, 0, W, H); xc.globalAlpha = 1;
    xc.globalCompositeOperation = 'multiply'; xc.globalAlpha = 0.22; xc.drawImage(mottle(7), 0, 0); xc.globalAlpha = 1; xc.globalCompositeOperation = 'source-over';
    // 롤러·블라스트 자국 같은 아주 옅은 가로결
    xh.globalAlpha = 0.10; xh.globalCompositeOperation = 'overlay'; xh.drawImage(mottle(31, 18), 0, 0); xh.globalAlpha = 1; xh.globalCompositeOperation = 'source-over';
    return { c, h, r };
  }

  // ---- 환경맵: 어두운 공장 지붕 + 천장 조명 패널 (HDR 파일 없이 PMREM 으로) ----
  function makeEnv(ren) {
    const s = new THREE.Scene(), cols = [], g = new THREE.SphereGeometry(10, 32, 16), pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) { const t = (pos.getY(i) / 10 + 1) / 2, v = 0.05 + 0.55 * Math.pow(t, 1.4); cols.push(v * 0.95, v, v * 1.05); }
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    s.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
    const panel = (w, h, x, y, z, I, col) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(I), side: THREE.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m); };
    panel(5, 2.2, 3, 6.5, 2, 9, 0xfff4e0); panel(3, 2, -5, 5.5, -3, 6, 0xe8f0ff); panel(2, 4, 8, 2.5, -1, 3.5, 0xffffff);
    const pm = new THREE.PMREMGenerator(ren), rt = pm.fromScene(s, 0.03); pm.dispose(); return rt.texture;
  }

  HS.ensure = function (o) {
    if (HS.ok || HS.loading || HS.failed) return HS.ok;
    HS.loading = true; HS.onReady = HS.onReady || null;
    Promise.all(['steel', 'rust', 'flash'].flatMap(t => [load(`hull_${t}_color.jpg`), load(`hull_${t}_height.jpg`), load(`hull_${t}_rough.jpg`)])).then(a => {
      if (a.some(i => !i)) { HS.failed = true; HS.loading = false; return; }
      const [sC, sH, sR, rC, rH, rR, fC, fH, fR] = a;
      T = prep({ steelC: sC, steelH: sH, steelR: sR, rustC: rC, rustH: rH, rustR: rR, flashC: fC, flashH: fH, flashR: fR });
      BASEC = makeBase(); CV = { c: mk(), h: mk(), r: mk(), n: mk() };
      const tex = (c, srgb) => { const t = new THREE.CanvasTexture(c); t.anisotropy = 8; if (srgb) t.encoding = THREE.sRGBEncoding; return t; };
      TX = { c: tex(CV.c, true), r: tex(CV.r), n: tex(CV.n) };
      HS.ren = o.ren; HS.env = makeEnv(o.ren);
      MAT = new THREE.MeshStandardMaterial({ map: TX.c, roughnessMap: TX.r, metalnessMap: TX.r, normalMap: TX.n, normalScale: new THREE.Vector2(1.1, 1.1), roughness: 1, metalness: 1, envMap: HS.env, envMapIntensity: 0.85 });
      // SCN.ov 와 같은 방향(rotation.z = PI/2)으로 두고 작업 영역 중심으로 옮김
      const lx = ((150 + o.KV.ox) - o.KV.scrW / 2) / 1000, ly = -((100 + o.KV.oy) - o.KV.scrH / 2) / 1000;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.2), MAT); m.rotation.z = PI / 2; m.position.set(o.scx - ly, lx, o.ztop + 0.0002);
      m.receiveShadow = true; m.visible = false; o.scBoard.add(m); HS.mesh = m; HS.ok = true; HS.loading = false;
      if (HS.onReady) HS.onReady();
    });
    return false;
  };

  // ---- 그리기 도구 ----
  const rng = seed => { let sd = seed; return () => (sd = (sd * 16807) % 2147483647) / 2147483647; };
  function stamp(dst, tile, key, X0, Y0, w, h, mask, alpha, mmTile) {     // 타일을 마스크 모양으로 dst 에 찍기
    const t = mk(w, h), x = t.getContext('2d'); x.fillStyle = pat(x, tile, mmTile, -X0, -Y0); x.fillRect(0, 0, w, h);
    x.globalCompositeOperation = 'destination-in'; x.drawImage(mask, 0, 0);
    dst.save(); dst.globalAlpha = alpha; dst.drawImage(t, X0, Y0); dst.restore();
  }
  // 녹 마스크: 2옥타브 값 잡음을 키워 z-점수로 문턱을 잡음 → 덮인 비율 = amt, 가장자리는 울퉁불퉁하게 사라짐 (직사각형 경계 없음)
  function noiseMask(w, h, amt, rnd) {
    const oct = (cells, wt, acc) => { const cw = Math.max(2, Math.ceil(w / (cells * K)) + 2), ch = Math.max(2, Math.ceil(h / (cells * K)) + 2), s = mk(cw, ch), sx = s.getContext('2d'), d = sx.createImageData(cw, ch);
      for (let i = 0; i < d.data.length; i += 4) { d.data[i] = d.data[i + 1] = d.data[i + 2] = rnd() * 255; d.data[i + 3] = 255; } sx.putImageData(d, 0, 0);
      const u = mk(w, h), ux = u.getContext('2d'); ux.imageSmoothingEnabled = true; ux.imageSmoothingQuality = 'high'; ux.drawImage(s, 0, 0, w, h);
      const p = ux.getImageData(0, 0, w, h).data; for (let i = 0; i < acc.length; i++) acc[i] += p[i * 4] / 255 * wt; };
    const v = new Float32Array(w * h); oct(14, 0.55, v); oct(5, 0.3, v); oct(1.8, 0.15, v);
    let m = 0, s2 = 0; for (let i = 0; i < v.length; i++) m += v[i]; m /= v.length; for (let i = 0; i < v.length; i++) s2 += (v[i] - m) ** 2; const sd = Math.sqrt(s2 / v.length) || 1;
    const z0 = (0.5 - clamp(amt, 0.03, 0.97)) * 3.2, out = mk(w, h), ox = out.getContext('2d'), od = ox.createImageData(w, h), edge = 5 * K;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x, z = (v[i] - m) / sd - (1 - clamp(Math.min(x, y, w - 1 - x, h - 1 - y) / edge)) * 1.4 * (1 - 0.6 * amt);
      const t = clamp((z - (z0 - 0.3)) / 0.6), a = t * t * (3 - 2 * t); od.data[i * 4] = od.data[i * 4 + 1] = od.data[i * 4 + 2] = 255; od.data[i * 4 + 3] = a * 255; }
    ox.putImageData(od, 0, 0); return out;
  }
  function rustPatch(ctx, b, amt, rnd, kind) {          // kind 'rust' 심한 녹 / 'flash' 옅은 녹
    const X0 = Math.round(b[0] * K), Y0 = Math.round(b[1] * K), w = Math.max(8, Math.round((b[2] - b[0]) * K)), h = Math.max(8, Math.round((b[3] - b[1]) * K));
    const mask = noiseMask(w, h, amt, rnd), tile = T[kind];
    stamp(ctx.c, tile.c, 'c', X0, Y0, w, h, mask, clamp(0.45 + 0.55 * amt), kind === 'rust' ? 90 : 110);
    stamp(ctx.h, tile.h, 'h', X0, Y0, w, h, mask, 0.95, kind === 'rust' ? 90 : 110);
    stamp(ctx.r, tile.rm, 'r', X0, Y0, w, h, mask, 0.95, kind === 'rust' ? 90 : 110);
    // 녹물 줄무늬: 위에서 아래(+y)로 번짐
    const xs = ctx.c; xs.save(); xs.beginPath(); xs.rect(X0, Y0, w, h); xs.clip();
    for (let i = 0, ns = Math.round(3 + 10 * amt); i < ns; i++) { const sx = X0 + rnd() * w, sy = Y0 + rnd() * h * 0.6, len = (6 + rnd() * 26) * K, sw = (0.5 + rnd() * 1.6) * K;
      const g = xs.createLinearGradient(0, sy, 0, sy + len); g.addColorStop(0, `rgba(108,52,22,${(0.30 * amt + 0.1).toFixed(2)})`); g.addColorStop(1, 'rgba(108,52,22,0)'); xs.fillStyle = g; xs.fillRect(sx, sy, sw, len); }
    xs.restore();
  }
  function paintRegion(ctx, w, st, api) {
    const rnd = rng(131 * (+w.id || 1)), b = w.bbox_mm, X0 = b[0] * K, Y0 = b[1] * K, X1 = b[2] * K, Y1 = b[3] * K;
    if (!api.isWeld(st)) {                              // 예전 녹·도장 버전
      const rust = +st.rust || 0, coat = +st.coat || 0;
      if (rust > 0.1) { rustPatch(ctx, b, clamp(rust), rnd, rust > 0.55 ? 'rust' : 'flash'); }
      else if (coat > 0) { ctx.c.save(); ctx.c.globalAlpha = 0.9; ctx.c.fillStyle = 'rgb(46,98,150)'; ctx.c.fillRect(X0, Y0, X1 - X0, Y1 - Y0); ctx.c.restore();
        ctx.r.fillStyle = 'rgb(0,96,20)'; ctx.r.fillRect(X0, Y0, X1 - X0, Y1 - Y0); ctx.h.fillStyle = 'rgb(128,128,128)'; ctx.h.fillRect(X0, Y0, X1 - X0, Y1 - Y0); }
      return; }
    const kind = st.kind || w.kind;
    if (kind === 'slag') slag(ctx, X0, Y0, X1, Y1, clamp(+st.cover || 0), rnd);
    else if (kind === 'spatter') spatter(ctx, api.weldDots(st, w), rnd);
    else if (kind === 'bead' || kind === 'excess_weld') bead(ctx, X0, Y0, X1, Y1, Math.max(0, +st.height || 0), rnd);
  }
  function fume(ctx, X0, Y0, X1, Y1, rnd, amt) {        // 용접 흄: 용접선 주변 갈색 얼룩 (ABS Photograph 4-9)
    const cx = (X0 + X1) / 2, cy = (Y0 + Y1) / 2, rx = (X1 - X0) / 2 + 9 * K, ry = (Y1 - Y0) / 2 + 9 * K, x = ctx.c;
    x.save(); x.beginPath(); x.rect(cx - rx, cy - ry, rx * 2, ry * 2); x.clip(); x.filter = 'blur(6px)';
    for (let i = 0; i < 26; i++) { const px = cx + (rnd() - 0.5) * rx * 2, py = cy + (rnd() - 0.5) * ry * 2, r = (3 + rnd() * 7) * K;
      x.fillStyle = `rgba(${96 + rnd() * 30 | 0},${62 + rnd() * 20 | 0},${34 + rnd() * 14 | 0},${(0.06 + 0.12 * rnd()) * amt})`; x.beginPath(); x.arc(px, py, r, 0, 2 * PI); x.fill(); }
    x.restore();
  }
  function bead(ctx, X0, Y0, X1, Y1, hh, rnd) {
    const hz = X1 - X0 >= Y1 - Y0, L = hz ? X1 - X0 : Y1 - Y0, ws = hz ? Y1 - Y0 : X1 - X0, wd = ws * (0.55 + 0.25 * Math.min(1, hh / 2)), amp = 0.35 + 0.65 * Math.min(1, hh / 2 + 0.3);
    fume(ctx, X0, Y0, X1, Y1, rnd, 1);
    [['c', ctx.c], ['h', ctx.h], ['r', ctx.r]].forEach(([k, x]) => {
      x.save(); x.translate((X0 + X1) / 2, (Y0 + Y1) / 2); if (!hz) x.rotate(PI / 2);
      const hw = wd / 2, ht = hw * 1.9;                    // 열영향부 띠 = 비드보다 한 겹 넓게
      if (k === 'c') {
        let g = x.createLinearGradient(0, -ht, 0, ht); g.addColorStop(0, 'rgba(60,78,140,0)'); g.addColorStop(0.28, 'rgba(70,84,150,0.40)'); g.addColorStop(0.42, 'rgba(206,170,78,0.45)'); g.addColorStop(0.5, 'rgba(0,0,0,0)'); g.addColorStop(0.58, 'rgba(206,170,78,0.45)'); g.addColorStop(0.72, 'rgba(70,84,150,0.40)'); g.addColorStop(1, 'rgba(60,78,140,0)');
        x.fillStyle = g; x.fillRect(-L / 2, -ht, L, ht * 2);
        g = x.createLinearGradient(0, -hw, 0, hw); g.addColorStop(0, '#26282b'); g.addColorStop(0.5, '#5b5e62'); g.addColorStop(1, '#222427');
        x.fillStyle = g; x.beginPath(); x.roundRect(-L / 2, -hw, L, hw * 2, hw); x.fill();
        x.save(); x.clip(); x.lineCap = 'round'; const r2 = rng(Math.round(L * 7 + wd));       // 비드 물결: 어두운 골 + 밝은 마루
        for (let t = -L / 2 + hw * 0.4; t < L / 2 - hw * 0.4; t += hw * 0.62 * (0.85 + 0.3 * r2())) { x.strokeStyle = 'rgba(12,13,15,0.35)'; x.lineWidth = 0.5 * K; x.beginPath(); x.arc(t - hw * 0.5, 0, hw * 0.92, -PI / 2.5, PI / 2.5); x.stroke();
          x.strokeStyle = 'rgba(165,168,172,0.16)'; x.lineWidth = 0.4 * K; x.beginPath(); x.arc(t - hw * 0.5 + 0.55 * K, 0, hw * 0.92, -PI / 2.5, PI / 2.5); x.stroke(); }
        x.restore();
      } else if (k === 'h') {
        const g = x.createLinearGradient(0, -hw, 0, hw); g.addColorStop(0, 'rgb(128,128,128)'); g.addColorStop(0.5, `rgb(${128 + 120 * amp | 0},${128 + 120 * amp | 0},${128 + 120 * amp | 0})`); g.addColorStop(1, 'rgb(128,128,128)');
        x.fillStyle = g; x.beginPath(); x.roundRect(-L / 2, -hw, L, hw * 2, hw); x.fill();
        x.filter = `blur(${0.5 * K}px)`; x.lineCap = 'round';   // 물고기 비늘 같은 파형
        for (let t = -L / 2 + hw * 0.4; t < L / 2 - hw * 0.4; t += hw * 0.62 * (0.85 + 0.3 * rnd())) { x.strokeStyle = `rgba(255,255,255,${0.35 * amp})`; x.lineWidth = 0.55 * K; x.beginPath(); x.arc(t - hw * 0.5, 0, hw * 0.92, -PI / 2.5, PI / 2.5); x.stroke(); }
      } else { x.fillStyle = 'rgb(0,140,115)'; x.beginPath(); x.roundRect(-L / 2, -hw, L, hw * 2, hw); x.fill(); }
      x.restore(); });
  }
  function slag(ctx, X0, Y0, X1, Y1, cov, rnd) {
    const area = (X1 - X0) * (Y1 - Y0), n = Math.round(10 + 50 * cov);
    for (let i = 0; i < n; i++) {
      const cx = X0 + rnd() * (X1 - X0), cy = Y0 + rnd() * (Y1 - Y0), r = Math.sqrt(area * cov / n / PI) * (0.7 + 0.6 * rnd()), pts = [];
      for (let a = 0; a < 11; a++) { const t = a / 11 * 2 * PI, rr = r * (0.62 + 0.55 * rnd()); pts.push([cx + rr * Math.cos(t), cy + rr * Math.sin(t)]); }
      const path = x => { x.beginPath(); pts.forEach((p, k) => k ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1])); x.closePath(); };
      const cc = ctx.c; path(cc); const g = cc.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r * 1.1);
      const v = rnd();     // 한 덩이는 한 가지 명도 (채널마다 따로 뽑으면 색이 틀어짐)
      g.addColorStop(0, `rgb(${52 + v * 24 | 0},${48 + v * 21 | 0},${44 + v * 18 | 0})`); g.addColorStop(1, `rgb(${22 + v * 10 | 0},${20 + v * 9 | 0},${18 + v * 8 | 0})`);
      cc.fillStyle = g; cc.fill(); cc.strokeStyle = 'rgba(14,13,12,0.55)'; cc.lineWidth = 0.35 * K; cc.stroke();
      const hh = ctx.h; hh.save(); hh.filter = `blur(${1.1 * K}px)`; path(hh); const hv = 162 + rnd() * 36 | 0; hh.fillStyle = `rgb(${hv},${hv},${hv})`; hh.fill(); hh.restore();
      ctx.r.fillStyle = 'rgb(0,225,22)'; path(ctx.r); ctx.r.fill();
      for (let k = 0; k < 4; k++) { hh.fillStyle = `rgba(20,20,20,${0.25 + 0.3 * rnd()})`; hh.beginPath(); hh.arc(cx + (rnd() - 0.5) * r * 1.2, cy + (rnd() - 0.5) * r * 1.2, (0.15 + 0.35 * rnd()) * K, 0, 2 * PI); hh.fill(); }   // 기공
    }
  }
  function spatter(ctx, dots, rnd) {
    dots.forEach(([bx, by, fu]) => {
      const sx = bx * K, sy = by * K, r = (fu ? 1.15 : 0.85) * K * (0.8 + 0.5 * rnd());
      if (fu) { const g = ctx.c.createRadialGradient(sx, sy, r, sx, sy, r * 3.4); g.addColorStop(0, 'rgba(70,86,150,0.45)'); g.addColorStop(0.5, 'rgba(188,150,70,0.30)'); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.c.fillStyle = g; ctx.c.beginPath(); ctx.c.arc(sx, sy, r * 3.4, 0, 2 * PI); ctx.c.fill(); }   // 열 변색 테
      let g = ctx.c.createRadialGradient(sx - r * 0.38, sy - r * 0.38, r * 0.08, sx, sy, r); g.addColorStop(0, '#e9ecef'); g.addColorStop(0.45, '#8c949c'); g.addColorStop(1, '#2b2f33');
      ctx.c.fillStyle = g; ctx.c.beginPath(); ctx.c.arc(sx, sy, r, 0, 2 * PI); ctx.c.fill();
      g = ctx.h.createRadialGradient(sx, sy, 0, sx, sy, r); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.6, 'rgba(235,235,235,0.9)'); g.addColorStop(1, 'rgba(128,128,128,0)');
      ctx.h.fillStyle = g; ctx.h.beginPath(); ctx.h.arc(sx, sy, r, 0, 2 * PI); ctx.h.fill();
      ctx.r.fillStyle = 'rgb(0,70,235)'; ctx.r.beginPath(); ctx.r.arc(sx, sy, r * 0.85, 0, 2 * PI); ctx.r.fill();
    });
  }

  function heightToNormal(hc, nc, strength) {
    const x = hc.getContext('2d'), d = x.getImageData(0, 0, W, H).data, no = nc.getContext('2d'), out = no.createImageData(W, H), o = out.data;
    for (let y = 0; y < H; y++) { const y0 = Math.max(0, y - 1) * W, y1 = Math.min(H - 1, y + 1) * W, yy = y * W;
      for (let xx = 0; xx < W; xx++) { const x0 = Math.max(0, xx - 1), x1 = Math.min(W - 1, xx + 1);
        const dx = (d[(yy + x1) * 4] - d[(yy + x0) * 4]) * strength, dy = (d[(y1 + xx) * 4] - d[(y0 + xx) * 4]) * strength, l = 1 / Math.hypot(dx, dy, 1), i = (yy + xx) * 4;
        o[i] = (-dx * l * 0.5 + 0.5) * 255; o[i + 1] = (dy * l * 0.5 + 0.5) * 255; o[i + 2] = (l * 0.5 + 0.5) * 255; o[i + 3] = 255; } }
    no.putImageData(out, 0, 0);
  }

  HS.paint = function (world, surf, api) {
    if (!HS.ok) return false;
    const ctx = { c: CV.c.getContext('2d'), h: CV.h.getContext('2d'), r: CV.r.getContext('2d') };
    ctx.c.drawImage(BASEC.c, 0, 0); ctx.h.drawImage(BASEC.h, 0, 0); ctx.r.drawImage(BASEC.r, 0, 0);
    // 그리는 순서: 녹·도장 → 비드(+흄) → 슬래그 → 스패터 (위에 올라앉는 순서)
    const ord = w => { const st = (surf && surf[String(w.id)]) || w, k = api.isWeld(st) ? (st.kind || w.kind) : 'rust'; return { rust: 0, bead: 1, excess_weld: 1, slag: 2, spatter: 3 }[k] ?? 4; };
    world.slice().sort((a, b) => ord(a) - ord(b)).forEach(w => paintRegion(ctx, w, (surf && surf[String(w.id)]) || w, api));
    heightToNormal(CV.h, CV.n, 0.075);
    TX.c.needsUpdate = TX.r.needsUpdate = TX.n.needsUpdate = true; HS.mesh.visible = true; return true;
  };
  // 미리보기: 표면만 따로 렌더해 data URL 로 돌려줌 (검증·문서용). opt = { az, el: 조명 방위·고도(도), tilt: 카메라 기울기(도), zoom }
  HS.snapshot = function (w = 1200, h = 800, opt = {}) {
    if (!HS.ok) return null; const ren = HS.ren, sc = new THREE.Scene(), az = (opt.az ?? 35) * PI / 180, el = (opt.el ?? 28) * PI / 180, tilt = (opt.tilt ?? 38) * PI / 180, z = opt.zoom ?? 1;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.2), MAT); sc.add(m);
    sc.add(new THREE.HemisphereLight(0xffffff, 0x445566, opt.amb ?? 0.55));
    const L = new THREE.DirectionalLight(0xffffff, opt.sun ?? 1.1); L.position.set(Math.cos(az) * Math.cos(el), Math.sin(az) * Math.cos(el), Math.sin(el)).multiplyScalar(2); sc.add(L);
    const cam = new THREE.PerspectiveCamera(30, w / h, 0.01, 5), d = 0.62 / z;
    cam.up.set(0, 0, 1); cam.position.set(0, -Math.sin(tilt) * d, Math.cos(tilt) * d); cam.lookAt(opt.cx ?? 0, opt.cy ?? 0, 0);
    const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType }), prev = ren.getRenderTarget();
    ren.setRenderTarget(rt); ren.setClearColor(0x20252a, 1); ren.clear(); ren.render(sc, cam); ren.setRenderTarget(prev);
    const buf = new Uint8Array(w * h * 4); ren.readRenderTargetPixels(rt, 0, 0, w, h, buf); rt.dispose();
    const c = mk(w, h), x = c.getContext('2d'), id = x.createImageData(w, h), g = v => Math.round(255 * Math.pow(v / 255, 1 / 2.2));
    for (let y = 0; y < h; y++) for (let i = 0; i < w; i++) { const s = ((h - 1 - y) * w + i) * 4, t = (y * w + i) * 4; id.data[t] = g(buf[s]); id.data[t + 1] = g(buf[s + 1]); id.data[t + 2] = g(buf[s + 2]); id.data[t + 3] = 255; }
    x.putImageData(id, 0, 0); return c.toDataURL('image/png');
  };
  HS.hide = function () { if (HS.mesh) HS.mesh.visible = false; };
  HS.canvases = () => CV;
  window.HullSurf = HS;
})();
