// render.js — 높이장을 1 mm 격자 메시로 올린 three.js MeshStandardMaterial 작업면. dirty 사각형만 GPU에 올림(copyTextureToTexture).
// 미세 요철(1 mm 이하)의 음영은 노말맵이, 입체 형상은 꼭짓점 높이가 담당한다.
(function () {
  const S = window.Surf, W = S.W, H = S.H;
  // cam: x,y = 화면 중앙이 보는 작업면 위치(mm), z = 확대(px/mm), tilt = 수직에서 기울인 각, rot = 판 회전각 (rad)
  const R = { cam: { x: S.WMM / 2, y: S.HMM / 2, z: 3, tilt: 40 * Math.PI / 180, rot: 0 }, split: 0, uploadMs: 0, exag: 1 };
  const NX = S.WMM, NY = S.HMM, PX = S.PXMM;      // 메시 분할 수 (1 mm 간격)

  // (x,y) mm 지점의 표면 높이(mm). 메시 꼭짓점 간격에 맞춰 주변 1 mm 를 평균
  function surfaceZ(x, y) {
    const cx = Math.round(x * PX), cy = Math.round(y * PX), h = PX >> 1; let sum = 0, n = 0;
    for (let v = Math.max(0, cy - h); v < Math.min(H, cy + h); v += 2) for (let u = Math.max(0, cx - h); u < Math.min(W, cx + h); u += 2) { const i = v * W + u; sum += S.Hb[i] + S.F[i]; n++; }
    return n ? sum / n : 0;
  }
  // 꼭짓점 높이 갱신. r 은 격자(px) 사각형
  function shapeMesh(geo, r) {
    const p = geo.attributes.position;
    const i0 = Math.max(0, Math.floor(r.x0 / PX) - 1), i1 = Math.min(NX, Math.ceil(r.x1 / PX) + 1);
    const j0 = Math.max(0, Math.floor(r.y0 / PX) - 1), j1 = Math.min(NY, Math.ceil(r.y1 / PX) + 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) p.setZ((NY - j) * (NX + 1) + i, surfaceZ(i, j));
    p.needsUpdate = true;
  }

  function makeEnv(ren) {          // 어두운 작업장 + 천장 조명 3개 (HDR 파일 없이)
    const c = document.createElement('canvas'); c.width = 1024; c.height = 512; const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 0, 512); gr.addColorStop(0, '#6d7480'); gr.addColorStop(0.5, '#2c2f35'); gr.addColorStop(1, '#17181b');
    g.fillStyle = gr; g.fillRect(0, 0, 1024, 512);
    g.fillStyle = '#ffffff'; for (const [x, w] of [[170, 150], [470, 190], [790, 140]]) { g.globalAlpha = 0.95; g.fillRect(x, 60, w, 34); }
    g.globalAlpha = 1;
    const tex = new THREE.CanvasTexture(c); tex.mapping = THREE.EquirectangularReflectionMapping; tex.encoding = THREE.sRGBEncoding;
    const pm = new THREE.PMREMGenerator(ren); const env = pm.fromEquirectangular(tex).texture; pm.dispose(); tex.dispose(); return env;
  }
  const dt = (buf, enc) => { const t = new THREE.DataTexture(buf, W, H, THREE.RGBAFormat, THREE.UnsignedByteType); t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.flipY = false; if (enc) t.encoding = enc; t.needsUpdate = true; return t; };

  R.init = function (container) {
    const ren = R.ren = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    ren.setPixelRatio(Math.min(2, devicePixelRatio)); ren.outputEncoding = THREE.sRGBEncoding; ren.localClippingEnabled = true;
    container.appendChild(ren.domElement);
    const scene = R.scene = new THREE.Scene(); scene.background = new THREE.Color(0x1b1c1f);
    scene.environment = makeEnv(ren);
    const cam = R.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 2000); cam.position.set(0, 0, 600);
    R.sun = new THREE.DirectionalLight(0xffffff, 2.0); scene.add(R.sun, R.sun.target);
    scene.add(new THREE.AmbientLight(0xffffff, 0.25));
    R.setLight(35, 28);
    const geo = R.geo = new THREE.PlaneGeometry(S.WMM, S.HMM, NX, NY);
    shapeMesh(geo, { x0: 0, y0: 0, x1: W, y1: H });
    const geoBefore = geo.clone();                       // 비교용 "작업 전" 형상
    const mat = (c, n, r, clip) => new THREE.MeshStandardMaterial({ map: c, normalMap: n, roughnessMap: r, metalnessMap: r, roughness: 1, metalness: 1, envMapIntensity: 1.0, clippingPlanes: clip ? [clip] : [] });
    R.tex = { c: dt(S.cbuf, THREE.sRGBEncoding), n: dt(S.nbuf), r: dt(S.rbuf) };
    R.clipAfter = new THREE.Plane(new THREE.Vector3(1, 0, 0), 0);
    R.after = new THREE.Mesh(geo, mat(R.tex.c, R.tex.n, R.tex.r, R.clipAfter)); R.after.position.set(S.WMM / 2, S.HMM / 2, 0);
    scene.add(R.after);
    const snap = S.snapshot();
    R.snap = { c: dt(snap.c, THREE.sRGBEncoding), n: dt(snap.n), r: dt(snap.r) };
    R.clipBefore = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
    R.before = new THREE.Mesh(geoBefore, mat(R.snap.c, R.snap.n, R.snap.r, R.clipBefore)); R.before.position.set(S.WMM / 2, S.HMM / 2, -0.01);
    scene.add(R.before);
    R.setSplit(0);
  };
  R.setLight = function (azDeg, elDeg) {
    const az = azDeg * Math.PI / 180, el = elDeg * Math.PI / 180, d = 400;
    R.sun.position.set(S.WMM / 2 + Math.cos(az) * Math.cos(el) * d, S.HMM / 2 + Math.sin(az) * Math.cos(el) * d, Math.sin(el) * d);
    R.sun.target.position.set(S.WMM / 2, S.HMM / 2, 0);
  };
  R.setSplit = function (f) {   // f 0..1: 왼쪽 f 구간은 "작업 전" 스냅샷
    R.split = f; const x = f * S.WMM;
    R.clipAfter.constant = -x; R.clipBefore.constant = x;
  };
  R.resize = function (w, h) {
    R.vw = w; R.vh = h; R.ren.setSize(w, h); R.apply();
  };
  R.apply = function () {
    const c = R.cam, cam = R.camera, hw = R.vw / 2 / c.z, hh = R.vh / 2 / c.z;
    cam.left = -hw; cam.right = hw; cam.top = hh; cam.bottom = -hh;
    cam.rotation.set(c.tilt, 0, c.rot, 'ZXY');
    cam.position.set(0, 0, 600).applyEuler(cam.rotation).add(new THREE.Vector3(c.x, c.y, 0));
    cam.updateProjectionMatrix(); cam.updateMatrixWorld();
  };
  R.fit = function () { R.cam.z = Math.min(R.vw / S.WMM, R.vh / (S.HMM * Math.cos(R.cam.tilt))) * 0.95; R.cam.x = S.WMM / 2; R.cam.y = S.HMM / 2; R.cam.rot = 0; R.apply(); };
  R.setExaggeration = function (k) { R.exag = k; R.after.scale.z = R.before.scale.z = k; };
  // 높이 h(mm)인 수평면 위의 점 ↔ 화면(px). 직교 투영이라 닫힌 식으로 계산
  R.planeToScreen = function (x, y, h = 0) {
    const c = R.cam, cr = Math.cos(c.rot), sr = Math.sin(c.rot), dx = x - c.x, dy = y - c.y;
    const u = dx * cr + dy * sr, v = (-dx * sr + dy * cr) * Math.cos(c.tilt) + h * Math.sin(c.tilt);
    return { x: R.vw / 2 + u * c.z, y: R.vh / 2 - v * c.z };
  };
  function screenToPlane(sx, sy, h) {
    const c = R.cam, cr = Math.cos(c.rot), sr = Math.sin(c.rot);
    const u = (sx - R.vw / 2) / c.z, v = ((R.vh / 2 - sy) / c.z - h * Math.sin(c.tilt)) / Math.cos(c.tilt);
    return { x: c.x + u * cr - v * sr, y: c.y + u * sr + v * cr };
  }
  const heightAt = (x, y) => (x < 0 || y < 0 || x > S.WMM || y > S.HMM) ? 0 : surfaceZ(x, y) * R.exag;
  // 화면 점이 실제로 닿는 표면 위치: 시선을 따라 높이를 몇 번 보정해 수렴시킨다
  R.toMM = function (sx, sy) {
    let h = 0, p = screenToPlane(sx, sy, 0);
    for (let k = 0; k < 6; k++) { h += (heightAt(p.x, p.y) - h) * 0.6; p = screenToPlane(sx, sy, h); }
    return p;
  };
  R.toScreen = (x, y) => R.planeToScreen(x, y, heightAt(x, y));

  function sub(buf, r) {
    const w = r.x1 - r.x0, h = r.y1 - r.y0, out = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) out.set(buf.subarray(((r.y0 + y) * W + r.x0) * 4, ((r.y0 + y) * W + r.x1) * 4), y * w * 4);
    return out;
  }
  R.upload = function (r) {
    if (!r) return; const t0 = performance.now();
    shapeMesh(R.geo, r);
    const w = r.x1 - r.x0, h = r.y1 - r.y0;
    if (w * h > W * H * 0.4) { R.tex.c.needsUpdate = R.tex.n.needsUpdate = R.tex.r.needsUpdate = true; }
    else {
      const pos = new THREE.Vector2(r.x0, r.y0);
      for (const [k, buf, enc] of [['c', S.cbuf, THREE.sRGBEncoding], ['n', S.nbuf], ['r', S.rbuf]]) {
        const t = new THREE.DataTexture(sub(buf, r), w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
        t.generateMipmaps = false; t.flipY = false; t.minFilter = t.magFilter = THREE.LinearFilter; if (enc) t.encoding = enc;
        R.ren.copyTextureToTexture(pos, t, R.tex[k]); t.dispose();
      }
    }
    R.uploadMs = performance.now() - t0;
  };
  // 리셋: 전체 재업로드 + 비교용 스냅샷 갱신
  R.reuploadAll = function () { shapeMesh(R.geo, { x0: 0, y0: 0, x1: W, y1: H }); R.tex.c.needsUpdate = R.tex.n.needsUpdate = R.tex.r.needsUpdate = true; };
  R.render = function () { R.ren.render(R.scene, R.camera); };
  window.Render = R;
})();
