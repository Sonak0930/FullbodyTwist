/* toolfx.js — 도구별 접촉 효과 (three.js r128, 전역 THREE). 3D 장면의 작업면 위에서 팔 끝 도구가 닿을 때 입자·빛을 낸다.
 *   disc_grinder : 불꽃(가속·중력·바닥 튕김·밝은 줄무늬) + 연삭 가루 + 불꽃 빛(점광원, 깜빡임)
 *   needle_scaler: 칩(녹·슬래그 부스러기, 어두움) + 먼지 퍼프, 바늘이 두들기는 진동
 *   scraper      : 말려 올라가는 부스러기 + 옅은 먼지
 * 쓰는 법: ToolFX.init(parent) 1회 → 매 프레임 ToolFX.update(dt, { tool, touching, p: Vector3(루트 좌표), n: 작업면 법선, v: 이동 속도 벡터(m/s) })
 * 좌표는 index.html 의 root(URDF Z-up) 기준, 단위 m. 입자는 모두 하나의 Points 에 모아 그린다 (한 번의 draw call). */
(function () {
  if (typeof THREE === 'undefined') { window.ToolFX = null; return; }
  const V3 = THREE.Vector3, MAX = 4000;
  const FX = { ok: false };
  let pts, geo, pos, col, siz, alp, life, vel, kind, age, ttl, n0 = 0, light, sparkT = 0, acc = {}, hz = 0;
  const rnd = (a, b) => a + Math.random() * (b - a);

  function sprite() {                                  // 부드러운 원형 점 텍스처
    const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,0.7)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  }
  FX.init = function (parent) {
    if (FX.ok) return;
    geo = new THREE.BufferGeometry(); pos = new Float32Array(MAX * 3); col = new Float32Array(MAX * 3); siz = new Float32Array(MAX); alp = new Float32Array(MAX);
    vel = new Float32Array(MAX * 3); kind = new Uint8Array(MAX); age = new Float32Array(MAX); ttl = new Float32Array(MAX).fill(0); life = new Float32Array(MAX);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.setAttribute('size', new THREE.BufferAttribute(siz, 1)); geo.setAttribute('alpha', new THREE.BufferAttribute(alp, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: sprite() }, scale: { value: 600 } }, transparent: true, depthWrite: false, blending: THREE.NormalBlending, vertexColors: true,
      vertexShader: 'attribute float size; attribute float alpha; varying vec3 vC; varying float vA; uniform float scale; void main(){ vC = color; vA = alpha; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = size * scale / -mv.z; gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'uniform sampler2D map; varying vec3 vC; varying float vA; void main(){ vec4 t = texture2D(map, gl_PointCoord); if (t.a * vA < 0.01) discard; gl_FragColor = vec4(vC, t.a * vA); }',
    });
    pts = new THREE.Points(geo, mat); pts.frustumCulled = false; pts.renderOrder = 30; parent.add(pts);
    // 가산 합성 층: 불꽃은 밝게 번져야 해서 별도 Points 로 (같은 버퍼를 쓰되 kind 로 색만 구분하면 합성이 안 되므로 빛 번짐은 점광원으로 대신)
    light = new THREE.PointLight(0xffa24a, 0, 0.18, 2); parent.add(light);
    FX.ok = true; FX.pts = pts; FX.light = light;
  };

  function spawn(k, p, v, c, s, t) {                   // k: 0 불꽃, 1 연삭 가루/먼지, 2 칩, 3 부스러기
    for (let tries = 0; tries < 6; tries++) { const i = n0; n0 = (n0 + 1) % MAX; if (ttl[i] > 0 && tries < 5) continue;
      pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z; vel[i * 3] = v.x; vel[i * 3 + 1] = v.y; vel[i * 3 + 2] = v.z;
      col[i * 3] = c[0]; col[i * 3 + 1] = c[1]; col[i * 3 + 2] = c[2]; siz[i] = s; kind[i] = k; age[i] = 0; ttl[i] = t; life[i] = t; return; }
  }
  const tmp = new V3(), tmp2 = new V3(), tdir = new V3(), tb = new V3(), tn = new V3();
  function basis(n, t1, t2) { t1.set(1, 0, 0); if (Math.abs(n.x) > 0.9) t1.set(0, 1, 0); t1.cross(n).normalize(); t2.copy(n).cross(t1).normalize(); }

  // 불꽃: 연삭 디스크 접선 방향으로 빠르게 튀고, 중력으로 휘며, 바닥에 닿으면 한두 번 튕긴 뒤 식는다 (노랑 → 주황 → 어두운 적색)
  function emitSparks(p, n, v, dt, rate) {
    dt = Math.max(dt, 1e-4);
    const t1 = tmp, t2 = tmp2; basis(n, t1, t2);
    for (acc.s = (acc.s || 0) + rate * dt; acc.s >= 1; acc.s--) {
      // 부채꼴: 이동 방향(없으면 임의)을 중심으로 ±65°, 면에 거의 붙어 날아가고 위로는 조금만
      const vm = Math.hypot(v.x, v.y, v.z), a0 = vm > 0.003 ? Math.atan2(v.dot(t2), v.dot(t1)) : rnd(0, 6.283), a = a0 + rnd(-1.15, 1.15), sp = rnd(0.5, 1.5), up = rnd(0.04, 0.32);
      tdir.copy(t1).multiplyScalar(Math.cos(a) * sp).addScaledVector(t2, Math.sin(a) * sp).addScaledVector(n, up);                    // 이동 방향으로 약간 끌려감
      spawn(0, p, tdir, [1, rnd(0.78, 0.95), rnd(0.35, 0.6)], rnd(0.0025, 0.0045), rnd(0.25, 0.7));
    }
    for (acc.d = (acc.d || 0) + rate * 0.12 * dt; acc.d >= 1; acc.d--) {   // 연삭 가루: 천천히 떠오르는 회색 먼지
      tdir.set(rnd(-0.05, 0.05), rnd(-0.05, 0.05), rnd(-0.05, 0.05)).addScaledVector(n, rnd(0.03, 0.12));
      const g = rnd(0.4, 0.55); spawn(1, p, tdir, [g, g * 0.97, g * 0.93], rnd(0.003, 0.007), rnd(0.5, 1.1));
    }
  }
  function emitChips(p, n, v, dt, rate) {
    const t1 = tmp, t2 = tmp2; basis(n, t1, t2);
    for (acc.c = (acc.c || 0) + rate * dt; acc.c >= 1; acc.c--) {      // 칩: 어두운 녹·슬래그 부스러기, 짧게 튀고 떨어짐
      const a = rnd(0, 6.283), sp = rnd(0.15, 0.6); tdir.copy(t1).multiplyScalar(Math.cos(a) * sp).addScaledVector(t2, Math.sin(a) * sp).addScaledVector(n, rnd(0.1, 0.5));
      const g = rnd(0.12, 0.34); spawn(2, p, tdir, Math.random() < 0.4 ? [0.45 + g * 0.3, 0.22, 0.1] : [g, g * 0.95, g * 0.9], rnd(0.0025, 0.0055), rnd(0.4, 1.0));
    }
    for (acc.d = (acc.d || 0) + rate * 0.22 * dt; acc.d >= 1; acc.d--) {    // 먼지 퍼프
      tdir.set(rnd(-0.04, 0.04), rnd(-0.04, 0.04), rnd(-0.04, 0.04)).addScaledVector(n, rnd(0.02, 0.1));
      const g = rnd(0.42, 0.56); spawn(1, p, tdir, [g * 1.05, g * 0.92, g * 0.8], rnd(0.004, 0.009), rnd(0.7, 1.4));
    }
  }
  function emitShavings(p, n, v, dt, rate) {
    for (acc.h = (acc.h || 0) + rate * dt; acc.h >= 1; acc.h--) {      // 스크레이퍼: 이동 방향 앞쪽으로 말려 올라가는 얇은 부스러기
      tdir.copy(v).multiplyScalar(0.6).addScaledVector(n, rnd(0.12, 0.35)); tdir.x += rnd(-0.03, 0.03); tdir.y += rnd(-0.03, 0.03);
      const g = rnd(0.55, 0.8); spawn(3, p, tdir, [g, g * 0.97, g * 0.9], rnd(0.0028, 0.0055), rnd(0.6, 1.3));
    }
    for (acc.d = (acc.d || 0) + rate * 0.15 * dt; acc.d >= 1; acc.d--) { tdir.set(0, 0, 0).addScaledVector(n, rnd(0.02, 0.07)); const g = rnd(0.55, 0.7); spawn(1, p, tdir, [g, g, g * 0.95], rnd(0.003, 0.007), rnd(0.6, 1.1)); }
  }

  FX.fr = 0;
  FX.update = function (dt, s) {
    FX.fr++;
    if (!FX.ok) return; dt = Math.min(dt, 0.05); if (s && s.scale) pts.material.uniforms.scale.value = s.scale;
    const sp = s && s.touching && s.tool && s.p && s.n ? Math.hypot(s.v ? s.v.x : 0, s.v ? s.v.y : 0, s.v ? s.v.z : 0) : 0;
    if (s && s.p && s.n) { PP.copy(s.p); PN.copy(s.n); FX.has = true; }
    if (s && s.touching && s.tool) {
      const v = s.v || tb.set(0, 0, 0), speed = clamp01(sp / 0.04);       // 0.04 m/s 이상이면 최대 비율
      if (s.tool === 'disc_grinder' || s.tool === 'grinder') emitSparks(s.p, s.n, v, dt, 90 + 520 * speed);
      else if (s.tool === 'needle_scaler') emitChips(s.p, s.n, v, dt, 110 + 220 * speed);
      else if (s.tool === 'scraper') emitShavings(s.p, s.n, v, dt, 50 + 150 * speed);
      hz += dt;
    }
    // 불꽃 빛: 연삭 중에만, 불규칙하게 깜빡임. 작업면 위 1.5 cm 에 놓아 강판이 주황빛을 받음
    const grind = s && s.touching && (s.tool === 'disc_grinder' || s.tool === 'grinder');
    if (grind) { sparkT += dt * 38; const f = 0.55 + 0.45 * Math.sin(sparkT) * Math.sin(sparkT * 2.3 + 1.1) + (Math.random() - 0.5) * 0.35; light.intensity = Math.max(0, 1.4 * f); light.position.copy(s.p).addScaledVector(s.n, 0.015); }
    else light.intensity *= Math.max(0, 1 - dt * 14);
    // 입자 적분
    const G = 9.8, N = MAX; let any = false;
    for (let i = 0; i < N; i++) {
      if (ttl[i] <= 0) { siz[i] = 0; continue; }
      any = true; age[i] += dt; ttl[i] -= dt; const k = kind[i], r = age[i] / life[i], b = i * 3;
      if (k === 0) { vel[b + 2] -= G * 0.55 * dt; }                       // 불꽃은 가볍게 떨어짐 (Z-up)
      else if (k === 1) { vel[b] *= 1 - dt * 1.2; vel[b + 1] *= 1 - dt * 1.2; vel[b + 2] = vel[b + 2] * (1 - dt * 2.2) + 0.004 * dt; }   // 먼지는 공기 저항 + 부력
      else { vel[b + 2] -= G * 0.8 * dt; vel[b] *= 1 - dt * 0.6; vel[b + 1] *= 1 - dt * 0.6; }
      pos[b] += vel[b] * dt; pos[b + 1] += vel[b + 1] * dt; pos[b + 2] += vel[b + 2] * dt;
      if ((k === 0 || k === 2 || k === 3) && FX.has) { const dd = (pos[b] - PP.x) * PN.x + (pos[b + 1] - PP.y) * PN.y + (pos[b + 2] - PP.z) * PN.z, vn = vel[b] * PN.x + vel[b + 1] * PN.y + vel[b + 2] * PN.z;
        if (dd < 0 && vn < 0) { const e = k === 0 ? 0.38 : 0.15; vel[b] -= (1 + e) * vn * PN.x; vel[b + 1] -= (1 + e) * vn * PN.y; vel[b + 2] -= (1 + e) * vn * PN.z; pos[b] -= dd * PN.x; pos[b + 1] -= dd * PN.y; pos[b + 2] -= dd * PN.z; vel[b] *= 0.8; vel[b + 1] *= 0.8; vel[b + 2] *= 0.8; } }
      if (k === 0 && (i & 1) === (FX.fr & 1) && age[i] < 0.45) spawn(4, tmp.set(pos[b] - vel[b] * 0.012, pos[b + 1] - vel[b + 1] * 0.012, pos[b + 2] - vel[b + 2] * 0.012), tmp2.set(0, 0, 0), [1, Math.max(0.2, 0.85 - 0.8 * r), 0.15], 0.0022, 0.11);   // 불꽃 꼬리 = 줄무늬 느낌
      if (k === 0) {                                                       // 노랑 → 주황 → 짙은 적갈색, 크기 감소
        col[b] = 1; col[b + 1] = Math.max(0.12, 0.92 - 0.8 * r); col[b + 2] = Math.max(0.03, 0.5 - 0.5 * r * 1.6); }
      else if (k === 1) { siz[i] = siz[i] * (1 + dt * 0.5); }
      alp[i] = k === 4 ? 0.9 * (1 - r) : k === 1 ? 0.2 * (1 - r) * Math.min(1, age[i] * 8) : k === 0 ? (r > 0.7 ? 1 - (r - 0.7) / 0.3 : 1) : 1 - r * r;
      if (ttl[i] <= 0) { siz[i] = 0; alp[i] = 0; }
    }
    if (any || FX.dirty) { geo.attributes.position.needsUpdate = true; geo.attributes.color.needsUpdate = true; geo.attributes.size.needsUpdate = true; geo.attributes.alpha.needsUpdate = true; FX.dirty = any; }
  };
  const PP = new V3(), PN = new V3(0, 0, 1);
  const clamp01 = v => Math.min(1, Math.max(0, v));
  FX.clear = function () { if (!FX.ok) return; ttl.fill(0); siz.fill(0); light.intensity = 0; geo.attributes.size.needsUpdate = true; geo.attributes.alpha.needsUpdate = true; };
  window.ToolFX = FX;
})();
