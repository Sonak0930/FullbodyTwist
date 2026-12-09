// render.js — three.js MeshStandardMaterial 평면 1장. dirty 사각형만 GPU에 올림(copyTextureToTexture).
(function () {
  const S = window.Surf, W = S.W, H = S.H;
  const R = { cam: { x: S.WMM / 2, y: S.HMM / 2, z: 3 }, split: 0, uploadMs: 0 };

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
    const geo = new THREE.PlaneGeometry(S.WMM, S.HMM);
    const mat = (c, n, r, clip) => new THREE.MeshStandardMaterial({ map: c, normalMap: n, roughnessMap: r, metalnessMap: r, roughness: 1, metalness: 1, envMapIntensity: 1.0, clippingPlanes: clip ? [clip] : [] });
    R.tex = { c: dt(S.cbuf, THREE.sRGBEncoding), n: dt(S.nbuf), r: dt(S.rbuf) };
    R.clipAfter = new THREE.Plane(new THREE.Vector3(1, 0, 0), 0);
    R.after = new THREE.Mesh(geo, mat(R.tex.c, R.tex.n, R.tex.r, R.clipAfter)); R.after.position.set(S.WMM / 2, S.HMM / 2, 0);
    scene.add(R.after);
    const snap = S.snapshot();
    R.snap = { c: dt(snap.c, THREE.sRGBEncoding), n: dt(snap.n), r: dt(snap.r) };
    R.clipBefore = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
    R.before = new THREE.Mesh(geo, mat(R.snap.c, R.snap.n, R.snap.r, R.clipBefore)); R.before.position.set(S.WMM / 2, S.HMM / 2, -0.01);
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
    cam.left = c.x - hw; cam.right = c.x + hw; cam.top = c.y + hh; cam.bottom = c.y - hh; cam.updateProjectionMatrix();
  };
  R.fit = function () { R.cam.z = Math.min(R.vw / S.WMM, R.vh / S.HMM) * 0.95; R.cam.x = S.WMM / 2; R.cam.y = S.HMM / 2; R.apply(); };
  // 화면(px) ↔ mm
  R.toMM = (sx, sy) => ({ x: R.cam.x + (sx - R.vw / 2) / R.cam.z, y: R.cam.y - (sy - R.vh / 2) / R.cam.z });
  R.toScreen = (x, y) => ({ x: R.vw / 2 + (x - R.cam.x) * R.cam.z, y: R.vh / 2 - (y - R.cam.y) * R.cam.z });

  function sub(buf, r) {
    const w = r.x1 - r.x0, h = r.y1 - r.y0, out = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) out.set(buf.subarray(((r.y0 + y) * W + r.x0) * 4, ((r.y0 + y) * W + r.x1) * 4), y * w * 4);
    return out;
  }
  R.upload = function (r) {
    if (!r) return; const t0 = performance.now();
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
  R.reuploadAll = function () { R.tex.c.needsUpdate = R.tex.n.needsUpdate = R.tex.r.needsUpdate = true; };
  R.render = function () { R.ren.render(R.scene, R.camera); };
  window.Render = R;
})();
