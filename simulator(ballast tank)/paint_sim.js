'use strict';
// ═════════════════════════ 도장 커버리지 검증 시뮬레이터 (1~2단계) ═════════════════════════
// index.html 의 메인 스크립트 뒤에 로드된다. 메인 스크립트의 최상위 바인딩(scene, structure, robot, solveArm, stepJobs ...)을 그대로 쓴다.
//  1단계: 펜 도장 — 펜 끝에서 레이캐스트 → 표면 UV 마스크(캔버스) + 표면 샘플링 점(면적 가중)에 기록. 실패 주입(줄 건너뛰기/구간 누락/드리프트).
//  2단계: 같은 카메라 시점의 전/후 사진 + 플랫 컬러 렌더 정답 마스크 쌍을 서버(serve_paint.py)로 저장.
window.PaintSim = (() => {
const X0 = 5.02, X1 = 9.98;                         // 도장 영역: 가운데 칸(웹 프레임 사이)
const PPM = 200;                                     // UV 마스크 해상도 (px / m)
const CFG = {
  r: 0.06,            // 펜 발자국 반지름 [m]  (나중에 거리·각도의 함수로 바꿀 수 있게 footprintRadius() 로 분리)
  pitch: 0.11,        // 줄 간격 [m]
  speed: 0.30,        // 펜 이동 속도 [m/s]
  tol: 0.012,         // 펜 끝–표면 허용 거리 [m]
  sample: 0.05,       // 샘플링 점 간격 [m]
  inject: { skipLine: 0, dropSeg: 0, dropLen: 0.15, drift: 0 },   // 확률, 확률, 길이[m], σ[m/칸]
  seed: 1,
  cond: 'contrast',   // 'contrast' 적갈색 위 밝은 회색 / 'same' 같은 색
  perturb: { pos: 0, rotDeg: 0 },                    // 4단계용: 후 사진 카메라 자세 교란 (σ [m], σ [deg])
};
const footprintRadius = (/* dist, tilt */) => CFG.r;  // 접촉식 펜: 거리·각도와 무관 (스프레이로 바꿀 때 여기만 수정)

const SURFS = {
  floor: { ko: '바닥',  n: V3(0, 1, 0),  v0: -HW,     v1: HW,     at: (u, v) => V3(u, 0, v) },
  shell: { ko: '외판',  n: V3(0, 0, 1),  v0: 0,       v1: TANK.H, at: (u, v) => V3(u, v, -HW) },
  inner: { ko: '내판',  n: V3(0, 0, -1), v0: 0,       v1: TANK.H, at: (u, v) => V3(u, v, HW) },
};
const KEYS = Object.keys(SURFS);
const hint = new THREE.Color();

// ───────── 마스크 캔버스, 샘플링 점, 오버레이(칠한 곳을 보이는 면) ─────────
for (const [k, S] of Object.entries(SURFS)) {
  S.key = k; S.W = Math.round((X1 - X0) * PPM); S.H = Math.round((S.v1 - S.v0) * PPM);
  S.canvas = document.createElement('canvas'); S.canvas.width = S.W; S.canvas.height = S.H;
  S.g = S.canvas.getContext('2d', { willReadFrequently: true });
  S.tex = new THREE.CanvasTexture(S.canvas); S.dirty = false; S.last = null;
  const pos = [], uv = [], nor = [];
  for (const [u, v] of [[X0, S.v0], [X1, S.v0], [X1, S.v1], [X0, S.v1]]) {
    const p = S.at(u, v).addScaledVector(S.n, 0.004); pos.push(p.x, p.y, p.z); nor.push(S.n.x, S.n.y, S.n.z);
    uv.push((u - X0) / (X1 - X0), 1 - (v - S.v0) / (S.v1 - S.v0));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex([0, 1, 2, 0, 2, 3]);
  S.geo = g;
  S.mats = {};   // 조건별 도료 재질
  for (const c of ['contrast', 'same']) S.mats[c] = new THREE.MeshStandardMaterial({ alphaMap: S.tex, transparent: true, opacity: 0.93, roughness: 0.6, metalness: 0.1,
    depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
  S.mats.contrast.color.set(0xc9ccd0);
  S.mats.same.color.copy(plateMat.color).multiply(new THREE.Color(167 / 255, 171 / 255, 172 / 255));
  S.mesh = new THREE.Mesh(g, S.mats.contrast); S.mesh.renderOrder = 3; S.mesh.userData.surf = k; scene.add(S.mesh);
  S.clear = () => { S.g.fillStyle = '#000'; S.g.fillRect(0, 0, S.W, S.H); S.tex.needsUpdate = true; S.last = null; };
  S.clear();
}
function buildSamples() {
  for (const S of Object.values(SURFS)) {
    S.nu = Math.max(1, Math.round((X1 - X0) / CFG.sample)); S.nv = Math.max(1, Math.round((S.v1 - S.v0) / CFG.sample));
    S.du = (X1 - X0) / S.nu; S.dv = (S.v1 - S.v0) / S.nv; S.area = S.du * S.dv;
    S.hit = new Uint8Array(S.nu * S.nv);       // 점마다 대표 면적 = du·dv, 칠함 여부
  }
}
buildSamples();

// ───────── 조건: 기존 재질 색을 적갈색으로 기울이거나(대비 있음) 그대로 둔다(대비 없음) ─────────
const baseMats = [plateMat, memberMat, floorMat, webMat, ...stripMats];
const BASE = new Map(baseMats.map(m => [m, m.color.clone()]));
const TINT = new THREE.Color(1.0, 0.42, 0.30);
function applyCond(c) {
  CFG.cond = c;
  for (const m of baseMats) { m.color.copy(BASE.get(m)); if (c === 'contrast') m.color.multiply(TINT); }
  for (const S of Object.values(SURFS)) S.mesh.material = S.mats[c];
}

// ───────── 기록: 펜 끝 레이캐스트 → UV 마스크 + 샘플링 점 ─────────
const pr = new THREE.Raycaster(), _t = new THREE.Vector3(), _a = new THREE.Vector3(), _n = new THREE.Vector3();
const stat = { steps: 0, down: 0, stamped: 0, downTime: 0 };
function classify(p, n) {
  if (n.y > 0.9 && Math.abs(p.y) < 0.006) return ['floor', p.x, p.z];
  if (n.z > 0.9 && Math.abs(p.z + HW) < 0.006) return ['shell', p.x, p.y];
  if (n.z < -0.9 && Math.abs(p.z - HW) < 0.006) return ['inner', p.x, p.y];
  return null;
}
function markSamples(S, u0, v0, u1, v1, r) {
  const ia = Math.max(0, Math.floor((Math.min(u0, u1) - r - X0) / S.du)), ib = Math.min(S.nu - 1, Math.floor((Math.max(u0, u1) + r - X0) / S.du));
  const ja = Math.max(0, Math.floor((Math.min(v0, v1) - r - S.v0) / S.dv)), jb = Math.min(S.nv - 1, Math.floor((Math.max(v0, v1) + r - S.v0) / S.dv));
  const dx = u1 - u0, dy = v1 - v0, L2 = dx * dx + dy * dy;
  for (let j = ja; j <= jb; j++) for (let i = ia; i <= ib; i++) {
    const cu = X0 + (i + 0.5) * S.du, cv = S.v0 + (j + 0.5) * S.dv;
    const t = L2 > 1e-12 ? Math.max(0, Math.min(1, ((cu - u0) * dx + (cv - v0) * dy) / L2)) : 0;
    if (Math.hypot(cu - u0 - t * dx, cv - v0 - t * dy) <= r) S.hit[j * S.nu + i] = 1;
  }
}
function stamp(k, u, v) {
  const S = SURFS[k], r = footprintRadius(), L = S.last && S.last.k === k ? S.last : null;
  const px = (u - X0) * PPM, py = (v - S.v0) * PPM, g = S.g;
  g.fillStyle = g.strokeStyle = '#fff'; g.lineWidth = 2 * r * PPM; g.lineCap = 'round';
  if (L && Math.hypot(u - L.u, v - L.v) < 0.2) { g.beginPath(); g.moveTo((L.u - X0) * PPM, (L.v - S.v0) * PPM); g.lineTo(px, py); g.stroke(); markSamples(S, L.u, L.v, u, v, r); }
  else { g.beginPath(); g.arc(px, py, r * PPM, 0, Math.PI * 2); g.fill(); markSamples(S, u, v, u, v, r); }
  S.last = { k, u, v }; S.dirty = true; stat.stamped++;
}
function penStep(down) {
  const axis = _a.set(1, 0, 0).transformDirection(wrist.matrixWorld), tp = tip.getWorldPosition(_t);
  stat.steps++;
  let hitInfo = null;
  if (down) {
    stat.down++;
    pr.set(tp.clone().addScaledVector(axis, -0.03), axis); pr.far = 0.03 + CFG.tol;
    const h = pr.intersectObjects(structure, false)[0];
    if (h) { _n.copy(h.face.normal).transformDirection(h.object.matrixWorld); hitInfo = classify(h.point, _n); }
  }
  if (hitInfo) { const [k, u, v] = hitInfo; if (u >= X0 - 0.2 && u <= X1 + 0.2) stamp(k, u, v); }
  else for (const S of Object.values(SURFS)) S.last = null;
}

// ───────── 펜 모양 ─────────
const pen = part(new THREE.CylinderGeometry(0.007, 0.0035, 0.12, 10), new THREE.MeshStandardMaterial({ color: 0x2a6bff, roughness: 0.4 }), wrist, ARM.TOOL - 0.06, 0, 0);
pen.rotation.z = Math.PI / 2; pen.visible = false;

// ───────── 도장 경로 계획: 칸(cell) 단위 지그재그 + 실패 주입 ─────────
let rngS = 1;
const rng = () => { rngS |= 0; rngS = rngS + 0x6D2B79F5 | 0; let t = Math.imul(rngS ^ rngS >>> 15, 1 | rngS); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const gauss = () => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
const NU = 10, GAPS = [0, 0.7, 1.6, 2.5, 3.4, 4.3, 5.0];
function cellList() {   // 표면별 칸: body(u,v) = 로봇 몸통 위치, box = 칠할 구간
  const out = { floor: [], shell: [], inner: [] }, du = (X1 - X0) / NU;
  const bodyU = cu => THREE.MathUtils.clamp(cu - 0.10, X0 + 0.40, X1 - 0.40);
  for (let r = 0; r < 5; r++) for (let c0 = 0; c0 < NU; c0++) {
    const c = r % 2 ? NU - 1 - c0 : c0, cu = X0 + (c + 0.5) * du, v0 = -HW + r * 0.6, v1 = v0 + 0.6;
    out.floor.push({ surf: 'floor', u: bodyU(cu), v: THREE.MathUtils.clamp((v0 + v1) / 2, -0.95, 0.95), box: [X0 + c * du, X0 + (c + 1) * du, v0, v1] });
  }
  for (const k of ['shell', 'inner']) for (let g = 0; g < 6; g++) for (let c0 = 0; c0 < NU; c0++) {
    const c = g % 2 ? NU - 1 - c0 : c0, cu = X0 + (c + 0.5) * du;
    out[k].push({ surf: k, u: bodyU(cu), v: GAP_V[g], box: [X0 + c * du, X0 + (c + 1) * du, GAPS[g], GAPS[g + 1]] });
  }
  return out;
}
let drift = { u: 0, v: 0 };
function cellSegs(cell) {   // 펜 이동 구간: {a, b, down, len}
  const S = SURFS[cell.surf], [u0, u1, v0, v1] = cell.box, inj = CFG.inject, segs = [];
  drift.u = 0.9 * drift.u + gauss() * inj.drift; drift.v = 0.9 * drift.v + gauss() * inj.drift;
  const nl = Math.max(1, Math.ceil((v1 - v0) / CFG.pitch)), P = (u, v, h) => S.at(u + drift.u, v + drift.v).addScaledVector(S.n, h);
  const H0 = 0.0015, HU = 0.045;
  let fwd = true;
  for (let k = 0; k < nl; k++, fwd = !fwd) {
    if (rng() < inj.skipLine) continue;                                   // 줄 건너뛰기
    const v = v0 + (k + 0.5) * (v1 - v0) / nl, a = fwd ? u0 : u1, b = fwd ? u1 : u0;
    segs.push({ a: P(a, v, HU), b: P(a, v, H0), down: false });          // 접근 (펜 올린 채 내려옴)
    let cuts = [[0, 1]];
    if (rng() < inj.dropSeg) { const L = Math.abs(b - a), w = Math.min(0.9, inj.dropLen / L), s0 = rng() * (1 - w); cuts = [[0, s0], [s0 + w, 1]]; }   // 구간 누락
    for (const [s0, s1] of cuts) segs.push({ a: P(a + (b - a) * s0, v, H0), b: P(a + (b - a) * s1, v, H0), down: true });
    segs.push({ a: P(b, v, H0), b: P(b, v, HU), down: false });
  }
  const out = []; let prev = null;
  for (const s of segs) { if (prev && prev.distanceTo(s.a) > 1e-6) out.push({ a: prev, b: s.a, down: false }); out.push(s); prev = s.b; }
  for (const s of out) s.len = s.a.distanceTo(s.b);
  return out.filter(s => s.len > 1e-6);
}
function buildPaintTour() {
  rngS = CFG.seed; drift = { u: 0, v: 0 };
  const cells = cellList(), jobs = []; let cur = { surf: st.surf, u: st.u, v: st.v };
  const go = (u, v) => { jobs.push({ type: 'walk', u, v, aim: null }); cur.u = u; cur.v = v; };
  const toFloor = () => { if (cur.surf !== 'floor') { const v = cur.surf === 'shell' ? -0.75 : 0.75; jobs.push({ type: 'transit', surf: 'floor', u: cur.u, v, aim: null }); cur = { surf: 'floor', u: cur.u, v }; } };
  toFloor();
  if (cur.u < FRAMES[0]) { go(FRAMES[0] - 0.9, 0); go(FRAMES[0] + 0.9, 0); }
  if (cur.u > FRAMES[1]) { go(FRAMES[1] + 0.9, 0); go(FRAMES[1] - 0.9, 0); }
  for (const k of KEYS) {
    drift = { u: 0, v: 0 };
    const list = cells[k];
    if (k !== 'floor') { toFloor(); go(list[0].u, k === 'shell' ? -0.75 : 0.75); jobs.push({ type: 'transit', surf: k, u: list[0].u, v: 1.15, aim: null }); cur = { surf: k, u: list[0].u, v: 1.15 }; }
    for (const c of list) {
      const segs = cellSegs(c);
      go(c.u, c.v);
      if (segs.length) jobs.push({ type: 'paint', surf: k, n: SURFS[k].n, aim: SURFS[k].at((c.box[0] + c.box[1]) / 2, (c.box[2] + c.box[3]) / 2), segs, cell: c });
    }
  }
  toFloor(); go(FRAMES[0] + 0.9, 0); go(FRAMES[0] - 0.9, 0); go(1.4, 0);
  return jobs;
}

// ───────── 작업(paint job) 실행: stepJobs 에서 호출. 큰 dt 는 0.04 s 로 쪼개 레이캐스트가 건너뛰지 않게 한다 ─────────
function stepJob(dt) {
  const j = job;
  if (j.i === undefined) { j.i = 0; j.s = 0; j.target = j.segs[0].a.clone(); }
  let rem = dt;
  while (rem > 1e-9 && j.i < j.segs.length) {
    const h = Math.min(rem, 0.04); rem -= h;
    let d = h * (j.segs[j.i].down ? CFG.speed : CFG.speed * 2.5);
    while (d > 1e-9 && j.i < j.segs.length) {
      const sg = j.segs[j.i], left = sg.len - j.s;
      if (d >= left) { d -= left; j.i++; j.s = 0; } else { j.s += d; d = 0; }
    }
    const sg = j.segs[Math.min(j.i, j.segs.length - 1)], t = j.i < j.segs.length ? j.s / sg.len : 1;
    j.target = sg.a.clone().lerp(sg.b, t); j.contact = sg.down && j.i < j.segs.length;
    const w = solveArm(j.target, j.n);
    arm.yaw = w.yaw; arm.a1 = w.a1; arm.e = w.e; arm.w = w.w; applyArm(); robot.updateMatrixWorld(true);
    penStep(j.contact); if (j.contact) stat.downTime += h;
  }
  statusEl.textContent = `도장 · ${SURFS[j.surf].ko} · 칸 ${Math.min(j.i, j.segs.length)}/${j.segs.length}`;
  if (j.i >= j.segs.length) { for (const S of Object.values(SURFS)) S.last = null; job = null; }
}

// ───────── 순회 시작 / 빠른 순회 / 초기화 ─────────
function reset() { for (const S of Object.values(SURFS)) { S.clear(); S.hit.fill(0); } Object.assign(stat, { steps: 0, down: 0, stamped: 0, downTime: 0 }); }
function start() {
  setMode('manual'); if (st.mode === 'free') attachNearest();
  applyCond(CFG.cond); queue = buildPaintTour(); job = null; mode = 'auto'; btnAuto.textContent = '자동 순회 정지'; statusEl.textContent = '도장 순회 시작';
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
let running = false;
async function fastRun(dt = 0.2) {   // 렌더 없이 (메인 루프는 계속 돌지만 배속 없이) 시뮬레이션을 앞당겨 돌린다
  if (running) return; running = true; reset(); start(); const saveSpeed = speedMul; speedMul = 0.0001;
  let n = 0; const t0 = performance.now();
  while (mode === 'auto') {
    stepJobs(dt);
    const p = bodyPose(); robot.position.copy(p.pos); robot.quaternion.copy(p.q); robot.updateMatrixWorld(true);
    if (++n % 250 === 0) { await sleep(0); }
    if (n > 400000) { setMode('manual', '중단(과다 스텝)'); break; }
  }
  speedMul = saveSpeed; running = false; flush();
  return { steps: n, sec: (performance.now() - t0) / 1000, ...report() };
}
function flush() { for (const S of Object.values(SURFS)) if (S.dirty) { S.tex.needsUpdate = true; S.dirty = false; } }

// ───────── 보고: 샘플링 점 기반 커버리지 % + UV 마스크 기반 % ─────────
function report() {
  const out = { surf: {}, total: 0 }; let area = 0, painted = 0;
  for (const [k, S] of Object.entries(SURFS)) {
    let c = 0; for (let i = 0; i < S.hit.length; i++) c += S.hit[i];
    const A = S.hit.length * S.area, P = c * S.area;
    const d = S.g.getImageData(0, 0, S.W, S.H).data; let w = 0; for (let i = 1; i < d.length; i += 4) if (d[i] > 127) w++;
    out.surf[k] = { area: +A.toFixed(3), samplePct: +(100 * P / A).toFixed(2), maskPct: +(100 * w / (S.W * S.H)).toFixed(2) };
    area += A; painted += P;
  }
  out.total = +(100 * painted / area).toFixed(2); return out;
}

// ───────── 2단계: 전/후 사진 + 플랫 컬러 정답 마스크 ─────────
const IMW_ = 640, IMH_ = 360;
let photoR = null, gtR = null;
function renderers() {
  if (photoR) return;
  photoR = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); photoR.setSize(IMW_, IMH_, false);
  photoR.shadowMap.enabled = true; photoR.shadowMap.type = THREE.PCFSoftShadowMap; photoR.outputEncoding = THREE.sRGBEncoding;
  gtR = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true }); gtR.setSize(IMW_, IMH_, false); gtR.setClearColor(0x808080, 1);
}
const gtGray = new THREE.ShaderMaterial({ vertexShader: 'void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'void main(){gl_FragColor=vec4(vec3(128./255.),1.);}' });
for (const S of Object.values(SURFS)) S.gtMat = new THREE.ShaderMaterial({ uniforms: { m: { value: S.tex } },
  vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: 'uniform sampler2D m;varying vec2 vUv;void main(){gl_FragColor=vec4(vec3(step(.5,texture2D(m,vUv).g)),1.);}',
  polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6, side: THREE.DoubleSide });
const dataCam = new THREE.PerspectiveCamera(72, IMW_ / IMH_, 0.03, 30);
function camAt(surf, u, v) {   // 로봇을 (surf,u,v)에 붙여 1인칭 카메라(fpCam)의 월드 자세를 얻는다
  const p = attachedPose(surf, u, v); robot.position.copy(p.pos); robot.quaternion.copy(p.q);
  camPan.rotation.y = 0; camTilt.rotation.z = -Math.PI / 2; robot.updateMatrixWorld(true);
  fpCam.updateMatrixWorld(true); const pos = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  fpCam.matrixWorld.decompose(pos, q, s); return { pos, q };
}
function setCam(pose, perturb) {
  dataCam.position.copy(pose.pos); dataCam.quaternion.copy(pose.q);
  if (perturb && (CFG.perturb.pos > 0 || CFG.perturb.rotDeg > 0)) {
    dataCam.position.add(V3(gauss(), gauss(), gauss()).multiplyScalar(CFG.perturb.pos));
    const ax = V3(gauss(), gauss(), gauss()).normalize();
    dataCam.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(ax, rad(gauss() * CFG.perturb.rotDeg)));
  }
  dataCam.fov = 72; dataCam.aspect = IMW_ / IMH_; dataCam.updateProjectionMatrix(); dataCam.updateMatrixWorld(true);
}
const hiddenSet = () => [robot, ...legs.map(l => l.pad), ...scene.children.filter(o => o.isPoints)];
function renderPhoto(withPaint) {
  const hid = hiddenSet(), vis = hid.map(o => o.visible); hid.forEach(o => o.visible = false);
  const sv = Object.values(SURFS).map(S => S.mesh.visible); Object.values(SURFS).forEach(S => S.mesh.visible = withPaint);
  photoR.render(scene, dataCam);
  hid.forEach((o, i) => o.visible = vis[i]); Object.values(SURFS).forEach((S, i) => S.mesh.visible = sv[i]);
}
function renderMask() {
  const mats = [], hidden = hiddenSet(), bg = scene.background, fog = scene.fog;
  scene.traverse(o => { if (o.isInstancedMesh) hidden.push(o); });
  const vis = hidden.map(o => o.visible), sv = Object.values(SURFS).map(S => S.mesh.visible); Object.values(SURFS).forEach(S => S.mesh.visible = true);
  scene.traverse(o => { if (o.isMesh && !o.isInstancedMesh && !o.userData.surf) { mats.push([o, o.material]); o.material = gtGray; } else if (o.userData.surf) { mats.push([o, o.material]); o.material = SURFS[o.userData.surf].gtMat; } });
  hidden.forEach(o => o.visible = false); scene.background = null; scene.fog = null;
  gtR.render(scene, dataCam);
  for (const [o, m] of mats) o.material = m; hidden.forEach((o, i) => o.visible = vis[i]); Object.values(SURFS).forEach((S, i) => S.mesh.visible = sv[i]); scene.background = bg; scene.fog = fog;
}
const blob = (cv, type, q) => new Promise(r => cv.toBlob(r, type, q));
async function save(path, data) {
  const r = await fetch('/save?path=' + encodeURIComponent(path), { method: 'POST', body: data });
  if (!r.ok) throw new Error('save failed: ' + path + ' ' + r.status);
}
const SPLIT = { floor_A: 'train', shell_B: 'train', inner_A: 'train', inner_B: 'val', floor_B: 'test', shell_A: 'test' };   // 구역 단위 분할
function pickViews(n) {   // 칸 위치에 무작위 흔들림을 준 카메라 정거장 (구역 경계 ±0.8 m 는 누수 방지로 제외)
  rngS = CFG.seed * 7919 + 13;
  const cells = cellList(), all = KEYS.flatMap(k => cells[k]), views = [];
  while (views.length < n) {
    const c = all[Math.floor(rng() * all.length)];
    const u = c.u + (rng() - 0.5) * 0.3, v = c.v + (c.surf === 'floor' ? (rng() - 0.5) * 0.3 : (rng() - 0.5) * 0.2);
    const look = u + 0.28; if (look < X0 + 0.3 || look > X1 - 0.3 || Math.abs(look - 7.5) < 0.8) continue;
    const zone = c.surf + '_' + (look < 7.5 ? 'A' : 'B');
    views.push({ surf: c.surf, u, v, zone, split: SPLIT[zone] });
  }
  return views;
}
// 한 번의 도장 결과(현재 마스크)로 두 조건 × n 시점의 전/후/정답 3종을 저장한다
async function generate(n = 300, conds = ['contrast', 'same'], tag = 'paint_dataset', onProgress) {
  renderers(); flush(); const views = pickViews(n), rep = report(), saveCond = CFG.cond, meta = {};
  for (const S of Object.values(SURFS)) await save(`${tag}/uv_masks/${S.key}.png`, await blob(S.canvas, 'image/png'));
  for (const cond of conds) {
    applyCond(cond); rngS = CFG.seed * 104729; meta[cond] = [];
    for (let i = 0; i < views.length; i++) {
      const vw = views[i], id = String(i).padStart(4, '0'), pose = camAt(vw.surf, vw.u, vw.v);
      setCam(pose, false); const camB = { pos: dataCam.position.toArray(), quat: dataCam.quaternion.toArray() }; renderPhoto(false);
      await save(`${tag}/${cond}/${id}_before.jpg`, await blob(photoR.domElement, 'image/jpeg', 0.95));
      setCam(pose, true); const camA = { pos: dataCam.position.toArray(), quat: dataCam.quaternion.toArray() }; renderPhoto(true);
      await save(`${tag}/${cond}/${id}_after.jpg`, await blob(photoR.domElement, 'image/jpeg', 0.95));
      renderMask(); await save(`${tag}/${cond}/${id}_mask.png`, await blob(gtR.domElement, 'image/png'));
      meta[cond].push({ id, surf: vw.surf, zone: vw.zone, split: vw.split, body: [vw.u, vw.v], camBefore: camB, camAfter: camA, fov: 72, size: [IMW_, IMH_], cond });
      if (i % 10 === 0) { if (onProgress) onProgress(cond, i, views.length); await sleep(0); }
    }
  }
  applyCond(saveCond);
  const info = { cfg: JSON.parse(JSON.stringify(CFG)), coverage: rep, classes: { white: 'painted', black: 'unpainted', gray: 'ignore (not a target plate: other structure/outside region)' }, views: meta };
  await save(`${tag}/meta.json`, new Blob([JSON.stringify(info)], { type: 'application/json' }));
  return { saved: views.length * conds.length * 3, coverage: rep };
}

// ───────── UI ─────────
function ui() {
  const fs = document.createElement('fieldset'); fs.innerHTML = `<legend>도장 커버리지 검증 (1~2단계)</legend>
  <div class="sliders" style="grid-template-columns:repeat(3,minmax(170px,1fr))" id="psIn"></div>
  <div class="btns" style="margin-top:6px">
    <button class="primary" id="psStart">도장 순회 시작</button><button id="psFast">빠른 순회 (렌더 생략)</button><button id="psReset">도장 초기화</button>
    <label class="note"><input type="checkbox" id="psShow" checked> 칠한 곳 표시</label>
    <button id="psGen">데이터 생성 (서버 필요)</button><span class="note" id="psMsg"></span></div>
  <div class="note" id="psRep" style="margin-top:4px"></div>
  <div class="btns" style="margin-top:4px" id="psMasks"></div>`;
  document.getElementById('panel').append(fs);
  const inputs = [
    ['펜 반지름 cm', 'r', 1, 15, 0.5, 100], ['줄 간격 cm', 'pitch', 3, 25, 0.5, 100], ['샘플 간격 cm', 'sample', 2, 20, 1, 100],
    ['줄 건너뛰기 %', 'inject.skipLine', 0, 50, 1, 100], ['구간 누락 %', 'inject.dropSeg', 0, 100, 1, 100], ['드리프트 σ cm/칸', 'inject.drift', 0, 5, 0.1, 100],
    ['카메라 교란 pos mm', 'perturb.pos', 0, 50, 1, 1000], ['카메라 교란 rot °', 'perturb.rotDeg', 0, 5, 0.1, 1], ['시드', 'seed', 1, 999, 1, 1], ['데이터 장수/조건', 'N', 20, 600, 10, 1],
  ];
  const box = document.getElementById('psIn'); const opt = { N: 300 };
  const get = (p) => p.split('.').reduce((o, k) => o[k], CFG), setv = (p, v) => { const a = p.split('.'), l = a.pop(); a.reduce((o, k) => o[k], CFG)[l] = v; };
  for (const [lab, key, mn, mx, stp, sc] of inputs) {
    const d = document.createElement('div'); d.className = 'sl'; d.style.gridTemplateColumns = '110px 1fr 46px';
    const cur = key === 'N' ? opt.N : get(key) * sc;
    d.innerHTML = `<label>${lab}</label><input type="range" min="${mn}" max="${mx}" step="${stp}" value="${cur}"><output>${cur}</output>`;
    const inp = d.querySelector('input'), out = d.querySelector('output');
    inp.oninput = () => { out.textContent = inp.value; if (key === 'N') opt.N = +inp.value; else { setv(key, +inp.value / sc); if (key === 'sample') buildSamples(); } };
    box.append(d);
  }
  const sel = document.createElement('div'); sel.className = 'sl'; sel.style.gridTemplateColumns = '110px 1fr';
  sel.innerHTML = `<label>도료 조건</label><select id="psCond"><option value="contrast">대비 있음 (적갈색→밝은 회색)</option><option value="same">대비 없음 (같은 색)</option></select>`;
  box.append(sel); document.getElementById('psCond').onchange = e => applyCond(e.target.value);
  for (const S of Object.values(SURFS)) { const c = document.createElement('canvas'); c.width = 330; c.height = Math.round(330 * S.H / S.W); c.title = S.ko; c.style.cssText = 'border:1px solid #36435a;background:#000'; S.view = c; document.getElementById('psMasks').append(c); }
  document.getElementById('psStart').onclick = () => { if (mode === 'auto') setMode('manual', '정지'); else { reset(); start(); } };
  document.getElementById('psFast').onclick = async () => { const r = await fastRun(); document.getElementById('psMsg').textContent = `빠른 순회 완료 ${r.sec.toFixed(1)} s`; };
  document.getElementById('psReset').onclick = reset;
  document.getElementById('psShow').onchange = e => { for (const S of Object.values(SURFS)) S.mesh.userData.hide = !e.target.checked; };
  document.getElementById('psGen').onclick = async () => {
    const msg = document.getElementById('psMsg');
    try { const r = await generate(opt.N, ['contrast', 'same'], 'paint_dataset', (c, i, n) => msg.textContent = `${c} ${i}/${n}`); msg.textContent = `저장 ${r.saved}개`; } catch (e) { msg.textContent = '실패: ' + e.message; }
  };
  setInterval(() => {
    flush();
    for (const S of Object.values(SURFS)) { S.mesh.visible = !S.mesh.userData.hide; const g = S.view.getContext('2d'); g.drawImage(S.canvas, 0, 0, S.view.width, S.view.height); }
    const r = report(), s = r.surf;
    document.getElementById('psRep').textContent = `커버리지(샘플 점 면적합) ${r.total}%  ·  바닥 ${s.floor.samplePct}% / 외판 ${s.shell.samplePct}% / 내판 ${s.inner.samplePct}%  (UV 마스크: ${s.floor.maskPct} / ${s.shell.maskPct} / ${s.inner.maskPct}%)  ·  펜 내림 ${stat.downTime.toFixed(0)} s`;
  }, 1000);
}
ui(); for (const S of Object.values(SURFS)) S.mesh.material = S.mats[CFG.cond];   // 바탕 색 조정은 첫 도장/데이터 생성 때 적용
return { CFG, SURFS, stat, start, fastRun, reset, report, generate, stepJob, applyCond, pen, penVisible: () => pen, buildSamples, buildPaintTour, flush, frame() { flush(); } };
})();
