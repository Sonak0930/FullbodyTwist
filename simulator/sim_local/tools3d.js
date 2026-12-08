/* tools3d.js — G1 유분 탈지 도구 3D 모델 렌더러 (three.js r128 필요, 없으면 window.Tools3D=null)
 * PBR 금속(tex/pbr/blade_*, disc_*)과 천 직조 텍스처를 입힌 실제 3D 모델을 한 번 렌더해 스프라이트(canvas)로 만든다.
 * 규칙: 작업 접촉점 = 원점, 도구는 -x 방향으로 뻗고 끝(날/솔/헝겊)이 +x. 단위 mm. 'top'=거의 수직 시점(커서), 'icon'=비스듬한 시점(버튼).
 * Tools3D.ready (Promise) → Tools3D.sprites[key] = { top, icon, mpp(px→mm), W, H } */
(function () {
  if (typeof THREE === 'undefined') { window.Tools3D = null; return; }
  const W = 384, H = 288, EXT = { scraper: 108, wet_rag: 50, dry_rag: 50, brush: 62, grinder: 108, uv: 88, rake: 88, water: 88, white: 40 },
    CEN = { scraper: -62, wet_rag: -16, dry_rag: -16, brush: -38, grinder: -42, uv: -6, rake: -6, water: -10, white: -12 };   // 카메라 중심 x (mm)
  const TL = new THREE.TextureLoader(), BASE = 'tex/pbr/';
  const ld = (n, srgb) => new Promise(res => TL.load(BASE + n, t => { t.wrapS = t.wrapT = THREE.RepeatWrapping; if (srgb) t.encoding = THREE.sRGBEncoding; res(t); }, undefined, () => res(null)));
  function weave(dark) {   // 천 직조 텍스처 (canvas)
    const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d'); x.fillStyle = dark ? '#cfc6b0' : '#f4f2ec'; x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 256; i += 4) { x.fillStyle = `rgba(90,80,60,${0.10 + 0.08 * ((i / 4) % 2)})`; x.fillRect(i, 0, 2, 256); x.fillStyle = `rgba(90,80,60,${0.08 + 0.08 * ((i / 4 + 1) % 2)})`; x.fillRect(0, i, 256, 2); }
    for (let i = 0; i < 2200; i++) { x.fillStyle = `rgba(${Math.random() < 0.5 ? '255,255,255' : '80,70,50'},${Math.random() * 0.12})`; x.fillRect(Math.random() * 256, Math.random() * 256, 1 + Math.random() * 3, 1); }
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.encoding = THREE.sRGBEncoding; return t; }
  function build(key, M) {
    const g = new THREE.Group(), add = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; g.add(m); return m; };
    const cylX = (r0, r1, len, mat, x, y = 0, z = 0, seg = 28) => { const m = add(new THREE.CylinderGeometry(r1, r0, len, seg), mat, x, y, z); m.rotation.z = Math.PI / 2; return m; };   // 축 = x (r1 쪽이 +x)
    const std = (o) => { if (typeof o.color === 'number') o.color = new THREE.Color(o.color).convertSRGBToLinear(); return new THREE.MeshStandardMaterial(o); };
    if (key === 'scraper') {                                   // 헤라: 스테인리스 날 + 파란 손잡이
      const bl = M.blade; g.rotation.z = 0.16;
      add(new THREE.BoxGeometry(50, 1.4, 38), bl, -25, 0, 0);
      add(new THREE.BoxGeometry(6, 0.5, 38), std({ color: 0xe8edf2, metalness: 1, roughness: 0.18 }), -1.5, -0.45, 0);        // 연마한 날끝 경사
      add(new THREE.BoxGeometry(24, 1.4, 20), bl, -62, 0, 0); add(new THREE.BoxGeometry(8, 1.4, 38), bl, -50, 0, 0);
      cylX(7.5, 9, 78, std({ color: 0x1f6fb5, roughness: 0.42 }), -113, 4);
      for (let i = 0; i < 5; i++) { const r = new THREE.Mesh(new THREE.TorusGeometry(9.2, 0.7, 8, 28), std({ color: 0x15507f, roughness: 0.5 })); r.rotation.y = Math.PI / 2; r.position.set(-85 - i * 14, 4, 0); r.castShadow = true; g.add(r); }
    } else if (key === 'wet_rag' || key === 'dry_rag') {       // 접힌 천 + 장갑 낀 손가락
      const wet = key === 'wet_rag', cl = wet ? M.weaveD : M.weave;
      for (let k = 0; k < 3; k++) { const pg = new THREE.PlaneGeometry(44 - k * 3, 44 - k * 3, 36, 36), p = pg.attributes.position;
        for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i); p.setZ(i, Math.sin(x * 0.45 + k) * 0.9 + Math.cos(y * 0.38 + k * 2) * 0.8 + Math.sin((x + y) * 0.2) * 1.2 + (Math.abs(x) > 18 || Math.abs(y) > 18 ? -1.2 : 0)); }
        pg.computeVertexNormals(); const m = add(pg, std({ map: cl, bumpMap: cl, bumpScale: 1.4, color: wet ? 0xb9a98a : 0xffffff, roughness: wet ? 0.28 : 0.92, metalness: 0 }), 0, k * 1.6, 0); m.rotation.x = -Math.PI / 2; m.rotation.z = k * 0.12; }
      if (wet) add(new THREE.CircleGeometry(15, 24), new THREE.MeshBasicMaterial({ color: 0x9fc9ee, transparent: true, opacity: 0.22 }), 3, 5.2, 2).rotation.x = -Math.PI / 2;
      const fc = std({ color: 0x2c7be0, roughness: 0.4 });                                    // 니트릴 장갑 손가락
      cylX(5.2, 5.6, 56, fc, -30, 11, 0, 20).rotation.z = Math.PI / 2 - 0.5; add(new THREE.SphereGeometry(5.6, 20, 16), fc, 1, 6.4, 0);
    } else if (key === 'brush') {                              // 붓: 나무 손잡이 + 금속 페룰 + 털
      cylX(4.5, 6, 70, std({ color: 0x8a5a2b, roughness: 0.6 }), -72, 3); cylX(7, 7, 22, M.blade, -24, 3);
      const bm = std({ color: 0xd9b57a, roughness: 0.9 }); for (let i = 0; i < 90; i++) { const a = Math.random() * 6.28, r = Math.random() * 6.5, L = 22 + Math.random() * 5; const m = add(new THREE.CylinderGeometry(0.4, 0.28, L, 5), bm, -14 + L / 2, 3 + Math.cos(a) * r * 0.6, Math.sin(a) * r * 1.5); m.rotation.z = Math.PI / 2; }
      add(new THREE.BoxGeometry(2, 1.5, 17), std({ color: 0xc89a55, roughness: 0.9 }), 14, 0.3, 0);
    } else if (key === 'grinder') {                            // 앵글 그라인더 + 플랩 디스크
      const orange = std({ color: 0xe8590c, roughness: 0.5, metalness: 0.1 }), dk = std({ color: 0x2b2f36, roughness: 0.6, metalness: 0.4 });
      cylX(19, 22, 96, orange, -70, 34, 0, 32); cylX(21, 19, 28, dk, -128, 34, 0, 32); add(new THREE.BoxGeometry(34, 28, 40), dk, -14, 25, 0);
      const side = std({ color: 0x20242a, roughness: 0.8 }); const sh = add(new THREE.CylinderGeometry(5, 5, 70, 14), side, -30, 38, 38); sh.rotation.x = Math.PI / 2 - 0.4;
      const dm = M.disc ? std({ map: M.disc, color: 0xc7ccd2, metalness: 0.9, roughness: 0.3 }) : std({ color: 0x9aa0a6, metalness: 1, roughness: 0.3 });
      add(new THREE.CylinderGeometry(52, 52, 1.6, 48), dm, 0, 4.2, 0);
      for (let i = 0; i < 36; i++) { const a = i / 36 * Math.PI * 2, f = add(new THREE.BoxGeometry(18, 0.7, 7), std({ color: i % 2 ? 0xb9bec4 : 0xa5abb2, metalness: 0.9, roughness: 0.42 }), Math.cos(a) * 43, 2.4, Math.sin(a) * 43); f.rotation.y = -a; f.rotation.z = 0.12; }
      add(new THREE.CylinderGeometry(9, 9, 3.2, 20), std({ color: 0x777b82, metalness: 1, roughness: 0.25 }), 0, 6, 0);
      const gd = add(new THREE.CylinderGeometry(58, 58, 8, 40, 1, true, Math.PI * 0.55, Math.PI * 1.1), dk, 0, 9, 0); gd.material.side = THREE.DoubleSide;
    } else if (key === 'uv' || key === 'rake') {               // 손전등형 UV / 사선 조명
      const uv = key === 'uv', col = uv ? 0x8b3dff : 0xffd24a, body = std({ color: uv ? 0x2a2438 : 0x3d3a30, roughness: 0.4, metalness: 0.6 });
      g.rotation.z = 0.22; cylX(10, 10, 80, body, -52, 18, 0, 28); cylX(13, 14, 22, std({ color: 0x15171c, roughness: 0.3, metalness: 0.8 }), -4, 18, 0, 28);
      for (let i = 0; i < 6; i++) cylX(10.4, 10.4, 2, std({ color: 0x15171c, roughness: 0.9 }), -78 + i * 6, 18, 0, 24);
      add(new THREE.CircleGeometry(12, 28), new THREE.MeshBasicMaterial({ color: col }), 8, 18, 0).rotation.y = Math.PI / 2;
      const cone = new THREE.Mesh(new THREE.ConeGeometry(34, 62, 28, 1, true), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide }));   // 가산 합성은 투명 캔버스에서 흰색으로 떠서 일반 합성으로
      cone.rotation.z = -Math.PI / 2 - 0.34; cone.position.set(36, 10, 0); g.add(cone);
    } else if (key === 'water') {                              // 분무기
      const pl = std({ color: 0x4aa8e8, transparent: true, opacity: 0.55, roughness: 0.15, metalness: 0 }), wh = std({ color: 0xf1f5f9, roughness: 0.4 });
      cylX(17, 17, 62, pl, -62, 17, 0, 32); cylX(16, 16, 36, std({ color: 0x8fd0ff, transparent: true, opacity: 0.7, roughness: 0.1 }), -74, 15, 0, 28);
      cylX(8, 6, 26, wh, -20, 28, 0, 20); add(new THREE.BoxGeometry(34, 14, 18), wh, -4, 34, 0); cylX(2.2, 1.6, 22, wh, 20, 36, 0, 12);
      const tg = add(new THREE.BoxGeometry(5, 22, 7), wh, -10, 18, 0); tg.rotation.z = -0.35;
      for (let i = 0; i < 70; i++) { const d = new THREE.Mesh(new THREE.SphereGeometry(0.5 + Math.random() * 0.9, 6, 5), new THREE.MeshBasicMaterial({ color: 0xcfe8ff, transparent: true, opacity: 0.55 })); const t = Math.random(); d.position.set(32 + t * 40, 36 - t * 30 + (Math.random() - 0.5) * 6, (Math.random() - 0.5) * (6 + t * 30)); g.add(d); }
    } else if (key === 'white') {                              // 흰 천 시험지 + 손가락
      const pg = new THREE.PlaneGeometry(26, 26, 20, 20), p = pg.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getX(i) * 0.5) * 0.4 + Math.cos(p.getY(i) * 0.6) * 0.3); pg.computeVertexNormals();
      const m = add(pg, std({ map: M.weave, bumpMap: M.weave, bumpScale: 0.8, roughness: 0.95 }), 0, 0, 0); m.rotation.x = -Math.PI / 2;
      const fc = std({ color: 0x2c7be0, roughness: 0.4 }); cylX(6, 6.4, 50, fc, -26, 8, 0, 18).rotation.z = Math.PI / 2 - 0.5; add(new THREE.SphereGeometry(6.4, 18, 14), fc, 1, 4.6, 0);
    }
    return g;
  }
  function render(ren, key, view, M) {
    const sc = new THREE.Scene(), E = EXT[key], hh = E * 0.75, cam = new THREE.OrthographicCamera(-E, E, hh, -hh, 1, 900);
    if (view === 'top') { cam.position.set(CEN[key], 330, 62); cam.up.set(0, 0, -1); cam.lookAt(CEN[key], 0, 0); } else { cam.position.set(CEN[key] - 70, 250, 175); cam.up.set(0, 1, 0); cam.lookAt(CEN[key], 0, 0); }
    sc.add(new THREE.HemisphereLight(0xffffff, 0x5c6570, 0.85));
    const key1 = new THREE.DirectionalLight(0xffffff, 1.15); key1.position.set(-90, 260, 120); key1.castShadow = true; key1.shadow.mapSize.set(1024, 1024);
    Object.assign(key1.shadow.camera, { left: -150, right: 150, top: 150, bottom: -150, near: 10, far: 700 }); key1.shadow.bias = -0.002; sc.add(key1);
    const fill = new THREE.DirectionalLight(0xbfd4ff, 0.45); fill.position.set(140, 120, -60); sc.add(fill);
    const gr = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.ShadowMaterial({ opacity: 0.34 })); gr.rotation.x = -Math.PI / 2; gr.position.y = -2.2; gr.receiveShadow = true; sc.add(gr);
    sc.add(build(key, M)); ren.setClearColor(0x000000, 0); ren.render(sc, cam);
    const c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d').drawImage(ren.domElement, 0, 0, W, H); return c;
  }
  const ready = (async () => {
    const [bc, br, bn, bm, dc] = await Promise.all([ld('blade_color.jpg', true), ld('blade_rough.jpg'), ld('blade_normal.jpg'), ld('blade_metal.jpg'), ld('disc_color.jpg', true)]);
    const blade = new THREE.MeshStandardMaterial({ map: bc, roughnessMap: br, normalMap: bn, metalnessMap: bm, metalness: 0.62, roughness: 0.8, color: 0xffffff });
    const M = { blade, disc: dc, weave: weave(false), weaveD: weave(true) };
    const ren = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true }); ren.setSize(W, H); ren.setPixelRatio(1);
    ren.shadowMap.enabled = true; ren.shadowMap.type = THREE.PCFSoftShadowMap; ren.outputEncoding = THREE.sRGBEncoding; ren.toneMapping = THREE.ACESFilmicToneMapping; ren.toneMappingExposure = 1.05;
    const sprites = {}; for (const k of Object.keys(EXT)) { try { const mpp = 2 * EXT[k] / W; sprites[k] = { top: render(ren, k, 'top', M), icon: render(ren, k, 'icon', M), mpp, W, H, ox: W / 2 - CEN[k] / mpp, oy: H / 2 + 4 / mpp }; } catch (e) { console.warn('tools3d', k, e); } }
    ren.dispose(); window.Tools3D.sprites = sprites; window.Tools3D.M = M; return sprites;
  })();
  window.Tools3D = { ready, sprites: {}, EXT, M: null, mesh: key => window.Tools3D.M ? build(key, window.Tools3D.M) : null };   // mesh: 같은 모델을 3D 장면에 직접 넣을 때 (단위 mm · 접촉점 원점 · 끝이 +x)
})();
