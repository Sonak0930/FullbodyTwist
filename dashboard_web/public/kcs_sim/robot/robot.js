// 외판 작업 로봇 (레일 대차 + 격자 마스트 + 5단 망원 붐 + 2축 헤드 + SO-101×10 팔). KCS 뷰어(index.html)의 window.KCS 위에서 돈다.
// 치수 근거: DIN 536 A120 레일, 타워크레인 하부(6×6 m)·마스트(2.4×2.4×3 m 보강, 설계 근거 7절 해석), 웜 선회 구동, SO-101 URDF·STL. 붐·승강 대차·브래킷은 추정.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
const K = window.KCS; if (!K) throw new Error('KCS viewer not found');
const $ = id => document.getElementById(id), PI = Math.PI, V3 = THREE.Vector3, D = 180 / PI;
const LIFT = K.LIFT, RAIL = 24, GAUGE = 6, RAILTOP = 0.25 + 0.105, MAST0 = 1.75, SECT = 3.0, NSEC = 10, MASTW = 2.4, MASTOFF = -(MASTW - 1.6) / 2;   // 2.4 m 보강 마스트: 선체 쪽 면(z 0.7)은 그대로 두고 뒤·옆으로만 키움 → 붐·헤드 기구학 불변
const BOOM = { root: 0.9, len: 4.4, min: 5.5, max: 20 }, HEAD_DROP = 0.75, YAWLIM = 75, PZ = 1.6, LUFF = 10;   // PZ: luffing pin on the trolley front flange
const MASTTOP = MAST0 + SECT * NSEC, AXMIN = MAST0 + 2.55, AXMAX = MASTTOP - 1.2;
/** 팔 배율: 5배면 태블릿 1장 = 칸의 사분면 1개(1.49×1.05 m). 10이면 예전(태블릿 = 칸 전체)으로 롤백 */
const ARM5 = false;   // 작업 중: 사분면 헤드 이동·카메라 붐 끝 고정 검증 전까지 끔
const ARMK = ARM5 ? 5 : 10, ARM_B = [0, -0.9, 0.9], TAB_X = 0.2588, TAB_Z = -0.0208, CAMD = 3.6, CAMD_GLB = 2.2;   // 헤드 카메라는 칸에서 3.6 m (EXECUTION CELL 카메라 리그 0.38 m ×10과 맞춤): 팔이 공구 교체·검사기 호버로 들려도 닿지 않게
const root = new THREE.Group(); K.scene.add(root);
// ---------- UI (inserted after the camera section) ----------
const sec = document.createElement('section');
sec.innerHTML = `<h2>작업 로봇 (레일 + 마스트 + 붐 + SO-101 10배 팔)</h2>
<div id="rb-state" class="note">칸을 클릭하면 로봇이 그 칸으로 가서 카메라 위치를 잡아요.</div>
<div class="row"><button class="btn" id="rb-work">칸 안 작업 재생</button><button class="btn" id="rb-view">로봇 가까이</button><button class="btn" id="rb-head">헤드 가까이</button></div>
<div class="row"><label class="ck"><input type="checkbox" id="rb-fast" checked>10배 빠르게</label><label class="ck"><input type="checkbox" id="rb-cov">로봇이 닿는 칸 색칠</label></div>
<table class="rbt" id="rb-axes"><thead><tr><th>축</th><th class="n">지금</th><th class="n">범위</th></tr></thead><tbody></tbody></table>
<p class="note">1~5축은 SO-101에 없는 위치 맞춤 축이라 시뮬레이터에서만 움직여요. 6~10축은 SO-101 관절 각도를 그대로 받아요(실물은 태블릿 화면을 다음 칸으로 바꾸는 것으로 대신).</p>
<div id="rb-cover" class="note"></div>
<div class="leg" id="rb-leg" hidden><span><i style="background:#3fb37f"></i>로봇</span><span><i style="background:#e0883a"></i>사람 작업 구역</span><span><i style="background:#6c757d"></i>선저(범위 밖)</span></div>
<details style="margin-top:8px"><summary>부품과 치수 근거</summary><table class="rbt"><tbody>
<tr><td>주행 레일</td><td>DIN 536 A120 (높이 105, 발 220, 머리 120 mm), 궤간 6 m, 선체 중심선에서 24 m <span class="tag pub">공개</span> <a href="https://rails.arcelormittal.com/wp-content/uploads/2023/10/ArcelorMittal-CRANE-Rails-EN.pdf">ArcelorMittal</a></td></tr>
<tr><td>주행 대차</td><td>타워크레인 레일 하부처럼 모서리 6 × 6 m 십자 프레임, 바퀴 블록 4조, 밸러스트, 케이블 릴 <span class="tag pub">공개</span> <a href="https://www.WOLFFKRAN.com/resources/ecics_110.pdf">WOLFFKRAN</a></td></tr>
<tr><td>마스트</td><td>2.4 × 2.4 m 보강 격자, 3.0 m × 10마디, 주재 CHS 168.3×12.5 <span class="tag est">해석</span> (1.6 m안은 바람 20 m/s에서 헤드 ±19 mm → 2.4 m ±7.8 mm) · 참고 <span class="tag pub">공개</span> <a href="https://ruikai-machine.en.made-in-china.com/product/mJLrNdIPJDpV/China-L46A1-Tower-Crane-Mast-Section.html">L44A1 마스트</a></td></tr>
<tr><td>승강 대차</td><td>마스트를 감싸는 프레임, 랙·피니언 구동, 뒤쪽 균형추 <span class="tag est">추정</span></td></tr>
<tr><td>망원 붐</td><td>5단 상자형, 레일 중심에서 5.5~20 m <span class="tag est">추정</span> (참고: <a href="https://www.aerialtitans.com/cdn/shop/files/2025_JLG_660SJ.pdf">JLG 660SJ</a> 수평 17.4 m)</td></tr>
<tr><td>헤드</td><td>웜 선회 구동 2개(좌우·위아래) <span class="tag pub">공개</span> <a href="https://www.Liebherr.com/shared/media/components/documents/grosswaelzlager/worm-slewing-drive-units/short-description-worm-slewing-drive-units.pdf">Liebherr 레이스웨이 223~725 mm</a></td></tr>
<tr><td>작업 팔</td><td>SO-101 실제 CAD(URDF·STL)를 10배, 도달 약 3.15 m <span class="tag pub">공개</span></td></tr>
<tr><td>공구</td><td>자리만 표시, 무게·크기는 사양으로 정의 <span class="tag est">범위 밖</span></td></tr>
</tbody></table><p class="note">구조 계산(처짐, 바람, 전도)은 하지 않았어요.</p></details>`;
const st = document.createElement('style');
st.textContent = '.rbt{width:100%;border-collapse:collapse;font-size:13px;margin-top:8px}.rbt td,.rbt th{padding:3px 4px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}.rbt th{color:var(--mut);font-weight:400}.rbt td.n,.rbt th.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}#rb-state{padding:8px 10px;border:1px solid var(--line);border-radius:8px}#rb-state.ok{border-color:#2f8a5f}#rb-state.bad{border-color:#c4502a}.btn:disabled{opacity:.45;cursor:default}details summary{cursor:pointer;font-size:14px;min-height:32px}';
document.head.append(st);
const anchor = $('info'); anchor.after(sec);
// ---------- materials + helpers ----------
const M = (c, r = .55, m = .25, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m, ...o });
const mat = { white: M(0xe9ecef, .42, .1), dark: M(0x2c3137, .5, .35), acc: M(0xf28c18, .45, .1), steel: M(0xa9b0b7, .3, .85), rub: M(0x151719, .85, 0),
  glass: M(0x0b1626, .1, .9), led: M(0xf5f7fa, .3, 0, { emissive: 0xdfe8ff, emissiveIntensity: .7 }), rail: M(0x6d7277, .35, .85), conc: M(0x9a9c98, .95, 0),
  armP: M(0xe9ecef, .42, .1), armS: M(0x2c3137, .5, .35), tool: M(0x2c3137, .45, .5) };
const mesh = (g, m, p) => { const o = new THREE.Mesh(g, m); o.castShadow = true; o.receiveShadow = true; if (p) p.add(o); return o };
const box = (w, h, d, m, p, x = 0, y = 0, z = 0) => { const o = mesh(new THREE.BoxGeometry(w, h, d), m, p); o.position.set(x, y, z); return o };
const cyl = (r, h, m, p, x = 0, y = 0, z = 0, ax = 'y', seg = 24) => { const g = new THREE.CylinderGeometry(r, r, h, seg); if (ax === 'x') g.rotateZ(PI / 2); if (ax === 'z') g.rotateX(PI / 2); const o = mesh(g, m, p); o.position.set(x, y, z); return o };
function tube(a, b, r, m, p) { const d = new V3().subVectors(b, a), L = d.length(); const o = cyl(r, L, m, p, 0, 0, 0, 'y', 10); o.position.copy(a).addScaledVector(d, .5); o.quaternion.setFromUnitVectors(new V3(0, 1, 0), d.normalize()); return o }
function inst(g, m, list, p) { const im = new THREE.InstancedMesh(g, m, list.length); const o = new THREE.Object3D(); list.forEach((t, i) => { o.position.set(t[0], t[1], t[2]); o.rotation.set(t[3] || 0, t[4] || 0, t[5] || 0); o.updateMatrix(); im.setMatrixAt(i, o.matrix) }); im.castShadow = true; im.receiveShadow = true; p.add(im); return im }
// ---------- rails (A120) into the viewer's dock group ----------
{ const s = new THREE.Shape(), P = [[-110, 0], [110, 0], [110, 14], [36, 24], [36, 62], [60, 70], [60, 101], [56, 105], [-56, 105], [-60, 101], [-60, 70], [-36, 62], [-36, 24], [-110, 14]];
  s.moveTo(P[0][0] / 1000, P[0][1] / 1000); P.slice(1).forEach(q => s.lineTo(q[0] / 1000, q[1] / 1000));
  const rg = new THREE.ExtrudeGeometry(s, { depth: 250, bevelEnabled: false }); rg.translate(0, 0, -125); rg.rotateY(PI / 2);
  const clips = [], foot = [];
  for (const sg of [-1, 1]) for (const dz of [-GAUGE / 2, GAUGE / 2]) { const z = sg * RAIL + dz;
    const r = mesh(rg, mat.rail, K.dock); r.position.set(0, 0.25, z); foot.push([0, 0.125, z]);
    for (let x = -124; x <= 124; x += 0.75) { clips.push([x, 0.275, z - 0.15]); clips.push([x, 0.275, z + 0.15]) }
    for (const ex of [-125.5, 125.5]) box(0.6, 0.7, 0.6, mat.dark, K.dock, ex, 0.6, z) }
  inst(new THREE.BoxGeometry(250, 0.25, 0.8), mat.conc, foot, K.dock); inst(new THREE.BoxGeometry(0.16, 0.05, 0.09), mat.dark, clips, K.dock) }
// ---------- robot: one machine, one finish (white painted covers, graphite joints, one orange accent) ----------
const robot = new THREE.Group(); root.add(robot);   // local +z = toward ship, origin = rail centre line on the floor
const RB = (w, h, d, r, m, p, x = 0, y = 0, z = 0) => { const o = mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3, d / 2 - 1e-3)), m, p); o.position.set(x, y, z); return o };
function lathe(pts, m, p, seg = 48) { return mesh(new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg), m, p) }
// base unit: one chassis over four enclosed wheel trucks, control cabinet and cable drum built in
{ const c = GAUGE / 2, yb = RAILTOP;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const g = new THREE.Group(); g.position.set(sx * (c + 0.2), yb, sz * c); robot.add(g);
    RB(1.9, 0.78, 0.62, 0.12, mat.dark, g, 0, 0.42, 0);
    for (const wx of [-0.62, 0.62]) cyl(0.24, 0.5, mat.rub, g, wx, 0.2, 0, 'z', 32);
    RB(0.22, 0.34, 0.5, 0.05, mat.rub, g, sx * 1.02, 0.36, 0) }
  RB(7.4, 0.95, 6.9, 0.22, mat.white, robot, 0, yb + 1.25, 0);
  RB(7.46, 0.16, 6.96, 0.06, mat.dark, robot, 0, yb + 0.8, 0);
  RB(3.0, 0.35, 3.0, 0.12, mat.white, robot, 0, yb + 1.85, 0);
  RB(3.04, 0.06, 3.04, 0.02, mat.acc, robot, 0, yb + 1.72, 0);
  RB(2.6, 1.7, 1.1, 0.14, mat.white, robot, 1.6, yb + 2.55, -2.9);
  const vents = []; for (let i = 0; i < 9; i++) vents.push([1.6, yb + 2.0 + i * 0.12, -3.46]); inst(new THREE.BoxGeometry(2.0, 0.035, 0.02), mat.dark, vents, robot);
  
  const drum = new THREE.Group(); drum.position.set(-2.2, yb + 2.35, -2.75); robot.add(drum);
  cyl(0.95, 0.9, mat.dark, drum, 0, 0, 0, 'x', 48); cyl(0.97, 0.06, mat.acc, drum, 0.47, 0, 0, 'x', 48); cyl(0.97, 0.06, mat.white, drum, -0.47, 0, 0, 'x', 48) }
// mast: closed column built from 3 m modules, linear guides + rack on the ship face, cable duct on the back
{ const s = new THREE.Shape(), a = MASTW / 2 - 0.1, r = 0.18, mz = MASTOFF; s.moveTo(-a + r, -a); s.lineTo(a - r, -a); s.quadraticCurveTo(a, -a, a, -a + r); s.lineTo(a, a - r); s.quadraticCurveTo(a, a, a - r, a); s.lineTo(-a + r, a); s.quadraticCurveTo(-a, a, -a, a - r); s.lineTo(-a, -a + r); s.quadraticCurveTo(-a, -a, -a + r, -a);
  const H = MASTTOP - MAST0, g = new THREE.ExtrudeGeometry(s, { depth: H, bevelEnabled: false, curveSegments: 6 }); g.rotateX(-PI / 2);
  const m = mesh(g, mat.white, robot); m.position.set(0, yb2(), mz);
  const seams = []; for (let i = 1; i < NSEC; i++) seams.push([0, MAST0 + i * SECT, mz]); inst(new THREE.BoxGeometry(2 * a + 0.04, 0.05, 2 * a + 0.04), mat.dark, seams, robot);
  for (const x of [-0.42, 0.42]) RB(0.09, H, 0.1, 0.02, mat.steel, robot, x, MAST0 + H / 2, mz + a + 0.05);
  RB(0.12, H, 0.07, 0.01, mat.dark, robot, 0, MAST0 + H / 2, mz + a + 0.035);
  for (const x of [-a + 0.02, a - 0.02]) for (const z of [mz - a + 0.02, mz + a - 0.02]) RB(0.16, H, 0.16, 0.05, mat.white, robot, x, MAST0 + H / 2, z);   // 주재(코너) 덮개 강조
  RB(0.36, H, 0.22, 0.05, mat.dark, robot, 0, MAST0 + H / 2, mz - a - 0.1);
  RB(MASTW, 0.35, MASTW, 0.12, mat.dark, robot, 0, MASTTOP + 0.15, mz);
  mesh(new THREE.SphereGeometry(0.09, 16, 12), new THREE.MeshStandardMaterial({ color: 0xff3b2f, emissive: 0xff2010, emissiveIntensity: .8 }), robot).position.set(0, MASTTOP + 0.4, mz) }
function yb2() { return MAST0 }
// lift carriage: one housing around the mast, counterweight in the same shell, boom root flange
const trolley = new THREE.Group(); robot.add(trolley);
{ const tw = 2.2 + (MASTW - 1.6), td = 2.4 + (MASTW - 1.6), tz = 1.35 - td / 2;
  RB(tw, 2.6, td, 0.22, mat.white, trolley, 0, -0.55, tz);
  RB(tw + 0.04, 0.12, td + 0.04, 0.05, mat.acc, trolley, 0, -1.55, tz);
  RB(tw - 0.5, 1.9, 1.3, 0.2, mat.dark, trolley, 0, -0.75, tz - td / 2 - 0.6);
  RB(1.25, 1.35, 0.35, 0.1, mat.dark, trolley, 0, 0, 1.38) }
// telescopic boom: five rounded sections, graphite collars, cable carrier on top of the base section
const bsec = [], boomPiv = new THREE.Group(); robot.add(boomPiv);   // boom luffing about the trolley pin (local z = PZ)
{ const dims = [[0.82, 1.0], [0.72, 0.88], [0.62, 0.76], [0.52, 0.64], [0.42, 0.52]];
  dims.forEach(([w, h], i) => { const s = new THREE.Shape(), r = Math.min(w, h) * 0.22, x = w / 2, y = h / 2;
    s.moveTo(-x + r, -y); s.lineTo(x - r, -y); s.quadraticCurveTo(x, -y, x, -y + r); s.lineTo(x, y - r); s.quadraticCurveTo(x, y, x - r, y); s.lineTo(-x + r, y); s.quadraticCurveTo(-x, y, -x, y - r); s.lineTo(-x, -y + r); s.quadraticCurveTo(-x, -y, -x + r, -y);
    const grp = new THREE.Group(); boomPiv.add(grp); mesh(new THREE.ExtrudeGeometry(s, { depth: BOOM.len, bevelEnabled: false, curveSegments: 6 }), mat.white, grp);
    if (i < 4) RB(w + 0.06, h + 0.06, 0.22, Math.min(w, h) * 0.24, mat.dark, grp, 0, 0, BOOM.len - 0.11);
    bsec.push(grp) });
  RB(0.5, 0.12, BOOM.len - 0.5, 0.04, mat.dark, bsec[0], 0, 0.56, BOOM.len / 2);
  const tip = new THREE.Group(); tip.position.z = BOOM.len; bsec[4].add(tip);
  RB(0.56, 0.66, 0.5, 0.14, mat.dark, tip, 0, -0.05, 0.12) }
const cable = mesh(new THREE.BufferGeometry(), mat.dark, boomPiv);
function setCable() { const a = new V3(0, 0.62, BOOM.root - PZ + BOOM.len - 0.3), b = new V3(0, 0.3, P.L - PZ + 0.1), m = a.clone().lerp(b, .5); m.y += 0.25;
  cable.geometry.dispose(); cable.geometry = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(a, m, b), 24, 0.06, 8) }
// head: one housing for the yaw and pitch drives, a cast-look arm to the mounting plate, camera pod on a strut
const headYaw = new THREE.Group(), headPitch = new THREE.Group(); root.add(headYaw); headYaw.add(headPitch); const headRoll = new THREE.Group(); headPitch.add(headRoll);   // roll about the tile normal (0° / 180°)
const camLocal = new V3(0, -0.9 - TAB_X * ARMK, 0.9 - TAB_Z * ARMK - CAMD);
{ const y = lathe([[0, HEAD_DROP - 0.2], [0.3, HEAD_DROP - 0.2], [0.36, HEAD_DROP - 0.26], [0.36, 0.42], [0.32, 0.36], [0, 0.36]], mat.dark, headYaw);
  RB(0.8, 0.05, 0.74, 0.02, mat.acc, headYaw, 0, 0.37, 0);
  RB(0.78, 0.62, 0.72, 0.16, mat.white, headYaw, 0, 0.05, 0);
  for (const sx of [-1, 1]) { const o = lathe([[0, 0], [0.3, 0], [0.33, 0.03], [0.33, 0.16], [0.28, 0.2], [0, 0.2]], mat.dark, headPitch); o.rotation.z = -sx * PI / 2; o.position.x = sx * 0.39 }
  RB(0.42, 0.42, 1.15, 0.12, mat.white, headPitch, 0, 0, 0.45);
  const pl = new THREE.Group(); pl.position.set(...ARM_B); headPitch.add(pl);
  RB(0.46, 1.0, 0.42, 0.12, mat.white, pl, 0, 0.55, -0.12);
  RB(1.0, 1.25, 0.1, 0.05, mat.dark, pl, 0, 0.2, 0.05);
  tube(new V3(0, -0.25, -0.25), camLocal.clone().add(new V3(0, 0.25, 0)), 0.09, mat.white, headPitch);
  const ch = new THREE.Group(); ch.position.copy(camLocal); headPitch.add(ch);
  RB(1.3, 0.26, 0.3, 0.1, mat.dark, ch); cyl(0.1, 0.02, mat.acc, ch, 0, 0, 0.155, 'z', 32);
  for (const x of [0, -0.2, 0.2]) cyl(x ? 0.035 : 0.05, 0.03, mat.glass, ch, x, 0, 0.165, 'z');
  for (const sx of [-1, 1]) RB(0.34, 0.08, 0.02, 0.01, mat.led, ch, sx * 0.45, 0, 0.155);
  ch.traverse(o => o.layers.set(1)); K.cam.layers.enable(1) }   // fallback pod also kept out of the head-camera inset
// 4-Camera Non-Contact Array (CAM-1..4) + Environmental Probe (INS-1) slung beneath the HEAD_CAM pod (always active, layer 1)
{
  const sensorSuite = new THREE.Group();
  sensorSuite.position.copy(camLocal).add(new V3(0, -0.26, 0.04));
  headRoll.add(sensorSuite);
  RB(1.75, 0.14, 0.24, 0.04, mat.dark, sensorSuite, 0, 0.04, -0.02);
  // CAM-1 wide stereo RGB-D (center)
  for (const x of [-0.14, 0, 0.14]) cyl(x ? 0.032 : 0.044, 0.04, mat.glass, sensorSuite, x, 0, 0.12, 'z', 20);
  // CAM-2 close-up RGB + 4-mode illumination ring (-X)
  cyl(0.055, 0.16, mat.steel, sensorSuite, -0.44, 0, 0.06, 'z', 20);
  const c2Ring = mesh(
    new THREE.TorusGeometry(0.055, 0.012, 10, 24),
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, emissive: 0xa855f7, emissiveIntensity: 0.9, roughness: 0.2 }),
    sensorSuite
  );
  c2Ring.position.set(-0.44, 0, 0.145);
  // CAM-3 3D laser line profiler (-2X)
  RB(0.24, 0.12, 0.2, 0.03, mat.dark, sensorSuite, -0.78, 0, 0.06);
  cyl(0.025, 0.03, new THREE.MeshBasicMaterial({ color: 0xef4444 }), sensorSuite, -0.83, 0, 0.165, 'z', 14);
  cyl(0.03, 0.03, mat.glass, sensorSuite, -0.73, 0, 0.165, 'z', 14);
  // CAM-4 LWIR thermal camera (+X)
  RB(0.18, 0.16, 0.22, 0.03, mat.dark, sensorSuite, 0.44, 0, 0.06);
  cyl(0.055, 0.05, new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.28, metalness: 0.85 }), sensorSuite, 0.44, 0, 0.175, 'z', 20);
  cyl(0.038, 0.055, mat.glass, sensorSuite, 0.44, 0, 0.18, 'z', 18);
  // INS-1 louvered temp/humidity environmental shield (+2X)
  for (let i = 0; i < 4; i++) cyl(0.065, 0.018, mat.white, sensorSuite, 0.78, -0.05 + i * 0.035, 0.02, 'y', 20);
  sensorSuite.traverse(o => o.layers.set(1));
  K.cam.layers.enable(1);
}
// 2.4 m 보강 마스트 (설계 근거 7절): Blender 모델은 1.6 m 마스트라 불러온 뒤 정점을 늘림. 선체 쪽 면(z 0.8)은 고정하고 옆·뒤로만 키워 붐·헤드 기구학은 그대로
function editVerts(nd, fn) { nd.traverse(o => { if (!o.isMesh) return; const a = o.geometry.attributes.position, v = new V3();
  for (let i = 0; i < a.count; i++) { v.fromBufferAttribute(a, i); if (fn(v)) a.setXYZ(i, v.x, v.y, v.z) } a.needsUpdate = true; o.geometry.computeVertexNormals(); o.geometry.computeBoundingBox(); o.geometry.computeBoundingSphere() }) }
function widenMast(nd) { const s = MASTW / 1.6, F = 0.8; if (s === 1) return;
  editVerts(nd, v => { if (v.y < 1.6 || Math.abs(v.x) > 1.0 || v.z < -1.1 || v.z > 1.0) return false; v.x *= s; v.z = (v.z - F) * s + F; return true }) }
function widenTrolley(nd) { const d = MASTW - 1.6, kx = (2.4 + d) / 2.4; if (!d) return;
  editVerts(nd, v => { v.x *= kx; if (v.z < -0.6) v.z -= d; return true }) }
// Blender model (robot/robot.glb, build.py): one node per moving part, each in its own pivot frame. Procedural meshes above stay as fallback.
const PROC = []; [robot, trolley, ...bsec, headYaw, headPitch].forEach(g => g.children.forEach(o => { if (o.isMesh && o !== cable) PROC.push(o) }));
(async () => { try {
  const gl = await new GLTFLoader().parseAsync(await (async () => { const b = atob((await (await fetch('robot/robot_glb.txt')).text()).trim()), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u.buffer })(), '');
  const MM = { graphite: mat.dark, accent_orange: mat.acc, rubber: mat.rub, paint_white: mat.white, steel: mat.steel, glass: mat.glass, led: mat.led };
  const host = { BASE: robot, TROLLEY: trolley, HEAD_YAW: headYaw, HEAD_PITCH: headPitch, HEAD_ROLL: headRoll, HEAD_CAM: headRoll }; bsec.forEach((g, i) => host['BOOM' + i] = g);
  const nodes = gl.scene.children.slice(); let n = 0;
  for (const nd of nodes) { const h = host[nd.name]; if (!h) continue; nd.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; if (MM[o.material.name]) o.material = MM[o.material.name] } }); h.add(nd); n++; if (nd.name === 'BASE') widenMast(nd); if (nd.name === 'TROLLEY') widenTrolley(nd); if (nd.name === 'HEAD_CAM') { nd.position.z -= CAMD - CAMD_GLB; nd.traverse(o => o.layers.set(1)); K.cam.layers.enable(1) }
    if (nd.name === 'HEAD_ROLL') {   // Blender 모델의 가는 L자 카메라 막대·옛 받침(헤드 하우징 뒤쪽)은 접어서 숨김 → 카메라는 아래 상자형 브래킷이 받침
      editVerts(nd, v => { if (v.z > -0.42) return false; v.set(0, 0, -0.3); return true }) } }   // pod on layer 1: drawn by the main view only, not by the head-camera inset
  if (n >= 11) PROC.forEach(o => o.visible = false); K.req() } catch (e) { console.warn('robot.glb', e) } })();
// work arm = SO-101 (so101_new_calib.urdf) × 10
const J = [[[0.0388353, 0, 0.0624], [PI, 0, -PI], -1.91986, 1.91986], [[-0.0303992, -0.0182778, -0.0542], [-1.5708, -1.5708, 0], -1.74533, 1.74533],
  [[-0.11257, -0.028, 0], [0, 0, 1.5708], -1.69, 1.69], [[-0.1349, 0.0052, 0], [0, 0, -1.5708], -1.65806, 1.65806], [[0, -0.0611, 0.0181], [1.5708, 0.0486795, PI], -2.74385, 2.84121]];
const JN = ['어깨 회전', '어깨 들기', '팔꿈치', '손목 굽힘', '손목 회전'], HOMEQ = [0, -1.7, 1.6, 0.9, 0];
const armRoot = new THREE.Group(); armRoot.position.set(...ARM_B); armRoot.scale.setScalar(ARMK);
armRoot.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new V3(0, -1, 0), new V3(-1, 0, 0), new V3(0, 0, -1))); headRoll.add(armRoot);
// head camera anchor for the viewer's inset: pod centre (2.2 m off the tile along its normal), looks along local +z (toward the hull), up = local +y; rolls with the head
// 카메라 브래킷: 헤드 몸체(롤 하우징)에서 내려온 상자형 지지대에 카메라를 단단히 고정 (가는 막대 대신). 카메라 뒤쪽(선체 반대편)이라 팔 작업 공간과 겹치지 않음, 헤드 카메라 화면에는 안 그림(layer 1)
const camBracket = new THREE.Group(); headRoll.add(camBracket);
{ const zb = camLocal.z - 0.42, yTop = -0.05, yBot = camLocal.y + 0.05;
  RB(0.32, 0.32, -zb + 0.1, 0.06, mat.white, camBracket, 0, yTop, zb / 2 - 0.05);                        // 헤드 하우징에서 뒤로 나온 수평 보
  RB(0.3, yTop - yBot + 0.3, 0.3, 0.06, mat.white, camBracket, 0, (yTop + yBot) / 2, zb);              // 수직 보
  RB(0.36, 0.06, 0.36, 0.02, mat.acc, camBracket, 0, yTop - 0.19, zb);
  { const a = new V3(0, yTop - 0.15, zb * 0.45), b = new V3(0, yTop - 1.4, zb + 0.15), d = b.clone().sub(a), L = d.length();
    const br = RB(0.16, L, 0.16, 0.04, mat.white, camBracket); br.position.copy(a).lerp(b, 0.5); br.quaternion.setFromUnitVectors(new V3(0, 1, 0), d.normalize()) }   // 사선 보강재
  RB(0.5, 0.42, 0.26, 0.06, mat.dark, camBracket, 0, camLocal.y, zb + 0.13);                           // 카메라 마운트 플레이트
  camBracket.traverse(o => o.layers.set(1)) }
const camAnchor = new THREE.Object3D(); camAnchor.position.copy(camLocal); headRoll.add(camAnchor); K.headCam = camAnchor;
const link = { base: new THREE.Group() }, rot = []; armRoot.add(link.base);
{ let p = link.base; J.forEach(([xyz, rpy]) => { const f = new THREE.Group(); f.position.set(...xyz); f.rotation.set(rpy[0], rpy[1], rpy[2], 'ZYX'); p.add(f); const r = new THREE.Group(); f.add(r); rot.push(r); p = r }) }
Object.assign(link, { shoulder: rot[0], upper_arm: rot[1], lower_arm: rot[2], wrist: rot[3], gripper: rot[4] });
const VIS = [['base', 'base_motor_holder_so101_v1', [-0.00636, -0.0001, -0.0024], [1.5708, 0, 1.5708]], ['base', 'base_so101_v2', [-0.00636, 0, -0.0024], [1.5708, 0, 1.5708]],
  ['base', 'sts3215_03a_v1', [0.02634, 0, 0.0437], [0, 0, 0]], ['base', 'waveshare_mounting_plate_so101_v2', [-0.03098, -0.0002, 0.0474], [1.5708, 0, 1.5708]],
  ['shoulder', 'sts3215_03a_v1', [-0.0304, 0.00042, -0.0417], [1.5708, 1.5708, 0]], ['shoulder', 'motor_holder_so101_base_v1', [-0.0676, -0.00018, 0.01585], [1.5708, -1.5708, 0]],
  ['shoulder', 'rotation_pitch_so101_v1', [0.0122, 0.00002, 0.0464], [-1.5708, 0, 0]], ['upper_arm', 'sts3215_03a_v1', [-0.11257, -0.0155, 0.0187], [-PI, 0, -1.5708]],
  ['upper_arm', 'upper_arm_so101_v1', [-0.06509, 0.012, 0.0182], [PI, 0, 0]], ['lower_arm', 'under_arm_so101_v1', [-0.06485, -0.032, 0.0182], [PI, 0, 0]],
  ['lower_arm', 'motor_holder_so101_wrist_v1', [-0.06485, -0.032, 0.018], [-PI, 0, 0]], ['lower_arm', 'sts3215_03a_v1', [-0.1224, 0.0052, 0.0187], [-PI, 0, -PI]],
  ['wrist', 'sts3215_03a_no_horn_v1', [0, -0.0424, 0.0306], [1.5708, 1.5708, 0]], ['wrist', 'wrist_roll_pitch_so101_v2', [0, -0.028, 0.0181], [-1.5708, -1.5708, 0]],
  ['gripper', 'sts3215_03a_v1', [0.0077, 0.0001, -0.0234], [-1.5708, 0, 0]]];
const toolF = new THREE.Group(); toolF.position.set(0, 0, -0.046); toolF.rotation.x = -PI / 4; link.gripper.add(toolF);
// Machined wrist-to-ATC adapter bridging wrist servo horn to ATC coupler top center (identical to So101Scene.ts)
const atcWristAdapter = new THREE.Group();
{ const hornDisc = new THREE.Mesh(
    new THREE.CylinderGeometry(0.013, 0.013, 0.006, 24),
    new THREE.MeshStandardMaterial({ color: 0x343d48, roughness: 0.42, metalness: 0.58 })
  );
  hornDisc.rotation.x = PI / 2;
  hornDisc.position.set(0, 0, -0.003);
  hornDisc.castShadow = true;
  const ptA = new V3(0, 0, -0.004), ptB = new V3(0, 0.0106, -0.0354), dir = ptB.clone().sub(ptA);
  const strut = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0105, 0.0125, dir.length(), 20),
    new THREE.MeshStandardMaterial({ color: 0x9aa6b2, roughness: 0.36, metalness: 0.72 })
  );
  strut.position.copy(ptA).addScaledVector(dir, 0.5);
  strut.quaternion.setFromUnitVectors(new V3(0, 1, 0), dir.normalize());
  strut.castShadow = true;
  atcWristAdapter.add(hornDisc, strut);
  link.gripper.add(atcWristAdapter);
}
const penFallbackGrp = new THREE.Group(); toolF.add(penFallbackGrp);
box(0.05, 0.03, 0.006, mat.tool, penFallbackGrp, 0.015, 0, 0.02); cyl(0.009, 0.05, mat.tool, penFallbackGrp, 0.037, 0, -0.005, 'z'); cyl(0.013, 0.006, mat.acc, penFallbackGrp, 0.037, 0, -0.04, 'z');
const atcMountGrp = new THREE.Group(); atcMountGrp.visible = false; toolF.add(atcMountGrp);
const tipObj = new THREE.Object3D(); tipObj.position.set(0.037, 0, -0.0445); toolF.add(tipObj);
// ---------- positioner inverse: tile → axis values ----------
// reach table (robot/reach.json): made offline by reach_check.py against the real KCS hull surface: head, camera frame, arm (all 102 path poses),
// boom and the retract → park → travel → extend motion are all kept clear of the hull; a tile is "robot" only if one pose passes.
let REACH = null;
const WHY = { bottom: '선저 평판: 용골 받침 높이 1.6 m라 카메라 거리 2.2 m를 잡을 수 없음', yaw: `칸이 배 길이 방향을 봐서 헤드 좌우 ±${YAWLIM}°를 넘음`,
  head: '곡면이 심해 헤드·팔 받침이 선체에 닿음', arm: '작업 팔이 선체 곡면에 닿음', len: `붐 길이 범위(${BOOM.min}~${BOOM.max} m) 밖`, ax: '붐 높이 범위 밖',
  boom: '붐이 선체를 지나감', transit: '이동 중 자세가 선체에 닿음' };
const QUV = { q1: [0, 0, .5, .5], q2: [.5, 0, 1, .5], q3: [0, .5, .5, 1], q4: [.5, .5, 1, 1] };
let curQuad = 'q1';
/** 사분면 중심 (월드). 칸 곡면 위의 점 */
function quadCenter(t, q) {
  const b = QUV[q];
  if (!ARM5 || !b || !K.evalTilePoint) return new V3(t.c[0], t.c[1] + LIFT, t.c[2]);
  const p = K.evalTilePoint(t, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2, 0);
  return new V3(p[0], p[1] + LIFT, p[2]) }
/** 칸(도달 표의 붐 기울기·헤드 방향)을 그대로 쓰고, 헤드 위치만 사분면 중심에 맞춰 붐 높이·길이를 다시 구한다 */
function solveQ(t, q) {
  const s = solve(t); if (!s.ok) return s;
  const r = REACH[t.id], flip = r[3], vv = flip ? s.v.clone().negate() : s.v;
  const c = quadCenter(t, q);
  const G = c.clone().addScaledVector(vv, TAB_X * ARMK + 0.9).addScaledVector(s.n, -TAB_Z * ARMK + 0.9);
  const lz = s.sg > 0 ? RAIL - G.z : G.z + RAIL, tipY = G.y + HEAD_DROP;
  const Lm = (lz - PZ) / Math.cos(s.beta), L = Lm + PZ, ax = tipY - Math.sin(s.beta) * Lm;
  const why = [];
  if (L < BOOM.min - 1e-3 || L > BOOM.max + 1e-3) why.push(WHY.len);
  if (ax < AXMIN - 1e-3 || ax > AXMAX + 1e-3) why.push(WHY.ax);
  return { ...s, c, x: G.x, ax, L, ok: !why.length, why, quad: q } }
function solve(t) {
  const sg = t.side === 'S' ? 1 : -1, c = new V3(t.c[0], t.c[1] + LIFT, t.c[2]), n = new V3(...t.n).normalize(), f = n.clone().negate();
  const psi = Math.atan2(f.x, f.z), al = -Math.asin(THREE.MathUtils.clamp(f.y, -1, 1));
  const v = new V3(Math.sin(al) * Math.sin(psi), Math.cos(al), Math.sin(al) * Math.cos(psi));
  const r = REACH ? REACH[t.id] : 'load', ok = Array.isArray(r);
  if (!ok) return { sg, c, n, v, ok: false, why: [r === 'load' ? '도달 표를 불러오는 중' : (WHY[r] || r)] };
  const [beta, ax, L, flip] = r, vv = flip ? v.clone().negate() : v;
  const G = c.clone().addScaledVector(vv, TAB_X * ARMK + 0.9).addScaledVector(n, -TAB_Z * ARMK + 0.9);
  return { sg, c, n, v, x: G.x, ax, L, beta: beta / D, psi, al, roll: flip ? PI : 0, ok: true, why: [] } }
// ---------- pose ----------
const P = { sg: 1, x: 0, ax: 12, L: 8, beta: 0, psi: PI, al: 0, roll: 0, q: HOMEQ.slice() };
const boomDir = () => new V3(0, Math.sin(P.beta), Math.cos(P.beta));
function apply() {
  robot.position.set(P.x, 0, P.sg * RAIL); robot.rotation.y = P.sg > 0 ? PI : 0; trolley.position.y = P.ax;
  boomPiv.position.set(0, P.ax, PZ); boomPiv.rotation.x = -P.beta;
  const e = Math.max(0, P.L - BOOM.min); bsec.forEach((g, i) => g.position.set(0, 0, BOOM.root - PZ + e * i / 4 + i * 0.02));
  setCable();
  robot.updateMatrixWorld(); const tip = new V3(0, P.ax, PZ).addScaledVector(boomDir(), P.L - PZ);
  headYaw.position.copy(robot.localToWorld(tip.add(new V3(0, -HEAD_DROP, 0)))); headYaw.rotation.y = P.psi; headPitch.rotation.x = P.al; headRoll.rotation.z = P.roll;
  P.q.forEach((q, i) => rot[i].rotation.z = q); showAx(); K.req() }
const AX = [['1. 레일 대차', 'm', () => P.x, '±125 m'], ['2. 붐 높이', 'm', () => P.ax, `${AXMIN.toFixed(1)}~${AXMAX.toFixed(1)} m`], ['3. 망원 붐', 'm', () => P.L, `${BOOM.min}~${BOOM.max} m`],
  ['4. 헤드 좌우', '°', () => { const y = P.psi - (P.sg > 0 ? PI : 0); return Math.atan2(Math.sin(y), Math.cos(y)) * D }, `±${YAWLIM}°`], ['5. 헤드 위아래', '°', () => -P.al * D, '−85~+60°'], ['6. 붐 기울기', '°', () => P.beta * D, `±${LUFF}°`], ['7. 헤드 돌림', '°', () => P.roll * D, '0 / 180°'],
  ...JN.map((nm, i) => [`${8 + i}. ${nm}`, '°', () => P.q[i] * D, `${(J[i][2] * D).toFixed(0)}~${(J[i][3] * D).toFixed(0)}°`])];
$('rb-axes').tBodies[0].innerHTML = AX.map((a, i) => `<tr><td>${a[0]}</td><td class="n" id="rb-ax${i}"></td><td class="n">${a[3]}</td></tr>`).join('');
function showAx() { AX.forEach((a, i) => { $('rb-ax' + i).textContent = a[2]().toFixed(a[1] === 'm' ? 2 : 1) + (a[1] === 'm' ? ' m' : '°') }) }
// ---------- coverage overlay ----------
let cls = [], covMesh = null;
const COL = { ok: [0.25, 0.70, 0.50], no: [0.88, 0.53, 0.23], bot: [0.42, 0.46, 0.49] };
function buildCoverage(tiles) {
  const cnt = { ok: 0, no: 0, bot: 0 }; cls = tiles.map(t => { const k = t.reach === 'bottom' ? 'bot' : solve(t).ok ? 'ok' : 'no'; cnt[k]++; return k });
  const pos = [], col = []; tiles.forEach((t, i) => { const n = t.n, k = t.corners.map(p => [p[0] + n[0] * 0.08, p[1] + LIFT + n[1] * 0.08, p[2] + n[2] * 0.08]);
    for (const j of [0, 1, 2, 0, 2, 3]) pos.push(...k[j]); for (let j = 0; j < 6; j++) col.push(...COL[cls[i]]) });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  covMesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: .5, side: THREE.DoubleSide, depthWrite: false })); covMesh.visible = false; covMesh.raycast = () => {}; root.add(covMesh);
  const side = cnt.ok + cnt.no; $('rb-cover').innerHTML = `선저를 뺀 ${side.toLocaleString()}칸 중 <b>${cnt.ok.toLocaleString()}칸(${(cnt.ok / side * 100).toFixed(0)}%)</b>에 로봇이 닿아요. 사람 작업 구역 ${cnt.no}칸, 선저 ${cnt.bot}칸 (실제 선체 면과 충돌 검사: 헤드·카메라·팔·붐과 칸 사이 이동 경로까지. 붐 20 m, 붐 기울기 ±${LUFF}°, 헤드 돌림 0/180°).` }
$('rb-cov').onchange = e => { if (covMesh) covMesh.visible = e.target.checked; $('rb-leg').hidden = !e.target.checked; K.req() };
// ---------- selection hook + motion ----------
const SPD = { x: 0.42, ax: 0.5, L: 0.3, ang: 10 / D };   // m/s, rad/s (estimates)
let cur = null, anim = null, work = null, path = null, trail = null, trailPts = [], estopped = false;
const KEYS = ['x', 'ax', 'L', 'beta', 'psi', 'al', 'roll'];
function legT(a, b) { return Math.max(Math.abs(b.x - a.x) / SPD.x, Math.abs(b.ax - a.ax) / SPD.ax, Math.abs(b.L - a.L) / SPD.L,
  Math.abs(b.beta - a.beta) / SPD.ang, Math.abs(b.psi - a.psi) / SPD.ang, Math.abs(b.al - a.al) / SPD.ang, Math.abs(b.roll - a.roll) / SPD.ang, 0.3) }
function onSelect(t) {
  cur = solve(t); stopWork(); const s = $('rb-state');
  if (estopped) { $('rb-work').disabled = true; s.className = 'bad'; s.innerHTML = '<b>비상정지 (E-STOP)</b> · 모든 축 구동 차단됨'; return }
  if (!cur.ok) { s.className = 'bad'; s.innerHTML = '<b>사람 작업 구역</b> · ' + cur.why.join(', '); $('rb-work').disabled = true; return }
  $('rb-work').disabled = false;
  const tgt = { x: cur.x, ax: cur.ax, L: cur.L, beta: cur.beta, psi: cur.psi, al: cur.al, roll: cur.roll };
  if (P.sg !== cur.sg || !P.ready) { Object.assign(P, tgt, { sg: cur.sg, q: HOMEQ.slice(), ready: true }); anim = null; apply(); arrive(0); return }
  // never swing toward the hull: pull the head straight back first, square it to the hull, travel, aim, then push in (each leg checked offline)
  const fr = {}; KEYS.forEach(k => fr[k] = P[k]); let d = tgt.psi - fr.psi; d = Math.atan2(Math.sin(d), Math.cos(d)); tgt.psi = fr.psi + d;
  const park = Math.atan2(0, -cur.sg); let p0 = fr.psi + Math.atan2(Math.sin(park - fr.psi), Math.cos(park - fr.psi));
  const k1 = { ...fr, L: BOOM.min }, k2 = { ...k1, psi: p0, al: 0 }, k3 = { ...k2, x: tgt.x, ax: tgt.ax, beta: tgt.beta, roll: tgt.roll },
    k4 = { ...k3, psi: tgt.psi, al: tgt.al }, k5 = { ...k4, L: tgt.L };
  const legs = [[fr, k1], [k1, k2], [k2, k3], [k3, k4], [k4, k5]].map(([a, b]) => ({ a, b, T: legT(a, b) }));
  P.q = HOMEQ.slice(); const T = legs.reduce((u, l) => u + l.T, 0);
  anim = { legs, i: 0, t: 0, T }; s.className = ''; s.innerHTML = `이동 중… 붐 당기기 → 헤드 정렬 → 이동 → 붐 밀기 (추정 ${T.toFixed(0)}초)` }
function arrive(T) { const s = $('rb-state'); s.className = 'ok'; s.innerHTML = `<b>로봇 작업 가능</b> · 이동 ${T.toFixed(0)}초(추정 속도) · 위 카메라 화면이 헤드 카메라(칸 법선 ${CAMD} m)예요` }
function stopWork() { work = null; if (trail) { root.remove(trail); trail.geometry.dispose(); trail = null } trailPts = []; $('rb-work').classList.remove('on') }
$('rb-work').onclick = () => { if (estopped || !path || !cur?.ok || anim) return; if (work) { stopWork(); P.q = HOMEQ.slice(); apply(); return } stopWork(); work = { t: 0 }; $('rb-work').classList.add('on') };
function stepWork(dt) { const k = $('rb-fast').checked ? 10 : 1; work.t += dt * k * 1.2; const N = path.length, f = Math.min(work.t, N - 1), i = Math.floor(f), u = f - i;
  const a = path[i], b = path[Math.min(i + 1, N - 1)]; P.q = a.slice(0, 5).map((q, j) => q + (b[j] - q) * u); apply();
  if (a[5] && b[5]) { root.updateMatrixWorld(); trailPts.push(tipObj.getWorldPosition(new V3()).addScaledVector(cur.n, 0.05));
    if (trail) { root.remove(trail); trail.geometry.dispose() } trail = new THREE.Line(new THREE.BufferGeometry().setFromPoints(trailPts), new THREE.LineBasicMaterial({ color: 0x7cf0ff })); root.add(trail) }
  if (work.t >= N - 1) { work = null; $('rb-work').classList.remove('on'); $('rb-state').innerHTML = '<b>칸 안 작업 끝</b> · SO-101 관절 각도를 그대로 재생 (지그재그 6줄, 공구 자국 = 하늘색)' } }
let last = performance.now();
function loop(now) { requestAnimationFrame(loop); const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (anim) { const k = $('rb-fast').checked ? 10 : 1; anim.t += dt * k; let l = anim.legs[anim.i];
    while (l && anim.t >= l.T) { anim.t -= l.T; anim.i++; l = anim.legs[anim.i] }
    if (!l) { const last = anim.legs[anim.legs.length - 1].b; KEYS.forEach(q => P[q] = last[q]); apply(); const T = anim.T; anim = null; arrive(T) }
    else { const u = anim.t / l.T, s = u * u * (3 - 2 * u); KEYS.forEach(q => P[q] = l.a[q] + (l.b[q] - l.a[q]) * s); apply() } }
  if (work) stepWork(dt) }
requestAnimationFrame(loop);
function look(pos, tg) { K.cam.position.copy(pos); K.ctl.target.copy(tg); K.ctl.update(); K.req() }
$('rb-view').onclick = () => { const s = P.sg, o = robot.position; look(new V3(o.x - 38, 26, o.z + s * 30), new V3(o.x, P.ax * 0.6, o.z - s * 8)) };
$('rb-head').onclick = () => { const g = headYaw.position, s = P.sg; look(new V3(g.x - 9, g.y + 4, g.z + s * 7), g.clone().add(new V3(0, -2, -s * 1.5))) };
$('c-dock').addEventListener('change', e => { root.visible = e.target.checked; K.req() });
// ---------- load arm meshes + path, then hook into the viewer ----------
const b64 = (s, T) => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return new T(u.buffer) };
function toGeo(d) { const p = b64(d.pos, Uint16Array), f = new Float32Array(p.length); for (let i = 0; i < p.length; i++) { const a = i % 3; f[i] = d.lo[a] + p[i] / 65535 * d.sc[a] }
  let g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(f, 3)); g.setIndex(new THREE.BufferAttribute(b64(d.idx, d.i32 ? Uint32Array : Uint16Array), 1)); g = g.toNonIndexed(); g.computeVertexNormals(); return g }
apply();
K.onSelect = t => onSelect(t);
const liveDotMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.92 });
const liveDot = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 12), liveDotMat);
liveDot.visible = false;
root.add(liveDot);
const toolGroups = {}, toolTcp = {}, spinMeshes = {};
let toolsPackLoaded = false, desiredToolId = '06_pressure_fed_stripe_brush', lastSpinMs = performance.now();

function parseBinarySTL(buf) {
  const dv = new DataView(buf), triCount = dv.getUint32(80, true), pos = new Float32Array(triCount * 9);
  for (let i = 0; i < triCount; i++) {
    const baseOff = 84 + i * 50 + 12;
    for (let v = 0; v < 3; v++) {
      for (let j = 0; j < 3; j++) pos[(i * 3 + v) * 3 + j] = dv.getFloat32(baseOff + v * 12 + j * 4, true) / 1000;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

function applyToolSelection(toolId) {
  desiredToolId = toolId;
  const isPen = toolId === 'pen_v41';
  if (!toolsPackLoaded && !toolGroups[toolId]) {
    penFallbackGrp.visible = isPen || !atcMountGrp.children.length;
    atcMountGrp.visible = !isPen && atcMountGrp.children.length > 0;
    atcWristAdapter.visible = true;
    return;
  }
  penFallbackGrp.visible = isPen;
  atcMountGrp.visible = !isPen;
  atcWristAdapter.visible = !isPen;
  for (const [id, grp] of Object.entries(toolGroups)) {
    grp.visible = id === toolId;
    if (id !== toolId) grp.rotation.z = 0;
  }
  const tcp = isPen ? [37, 0, -44.5] : (toolTcp[toolId] || [0, 0, -105]);
  tipObj.position.set(tcp[0] / 1000, tcp[1] / 1000, tcp[2] / 1000);
  if (typeof syncRack === 'function' && Object.keys(rackCopies).length) syncRack();
  K.req();
}

K.robot = {
  _dbg: { get rackGrp() { return rackGrp }, get rackCopies() { return rackCopies }, P, apply, get armRoot() { return armRoot }, robot, headYaw, link, toolF, toolGroups, solve, solveQ, get REACH() { return REACH } },
  getPose: () => ({ sg: P.sg, x: P.x, ax: P.ax, L: P.L, ok: !!cur?.ok, anim: !!anim, work: !!work }),
  focusRobot: () => $('rb-view')?.click(),
  focusHead: () => $('rb-head')?.click(),
  setEstop: (on) => {
    estopped = Boolean(on);
    if (estopped) {
      anim = null;
      stopWork();
      liveDot.visible = false;
      $('rb-work').disabled = true;
      $('rb-state').className = 'bad';
      $('rb-state').innerHTML = '<b>비상정지 (E-STOP)</b> · 모든 축 구동 차단됨';
      K.req();
    } else {
      const selTile = K.selected?.();
      if (selTile) onSelect(selTile);
    }
  },
  setActiveTool: (toolId) => applyToolSelection(toolId),
  setLiveArm: (joints5, contact, colorHex, toolYaw) => {
    if (estopped || anim || work || !cur?.ok || !Array.isArray(joints5) || joints5.length < 5) return;
    const nowMs = performance.now(), dt = Math.min(0.05, Math.max(0.001, (nowMs - lastSpinMs) / 1000));
    lastSpinMs = nowMs;
    const spins = spinMeshes[desiredToolId];
    if (spins) {
      const rate = contact ? 28.0 : 6.0;
      for (const m of spins) m.rotation.z += dt * rate;
    }
    if (typeof toolYaw === 'number' && toolGroups[desiredToolId]) {
      toolGroups[desiredToolId].rotation.z = toolYaw;
    }
    P.q = joints5.slice(0, 5);
    apply();
    if (contact && cur?.n) {
      root.updateMatrixWorld();
      liveDot.position.copy(tipObj.getWorldPosition(new V3()).addScaledVector(cur.n, 0.08));
      if (typeof colorHex === 'number') liveDotMat.color.setHex(colorHex);
      liveDot.visible = true;
    } else {
      liveDot.visible = false;
    }
    K.req();
  },
};
// Build #8 Multi-Purpose Inspector (08_multi_inspector) in KCS SO-101 toolF with matching ATC docking collar
{
  const inspGrp = new THREE.Group();
  inspGrp.visible = false;
  const atcSteelMat = M(0xc2ccd6, 0.24, 0.88);
  const inspTierMat = M(0x06b6d4, 0.34, 0.45);
  const goldPinMat = M(0xfbbf24, 0.24, 0.9);
  const atcSpool = lathe(
    [
      [0, -0.010],
      [0.0152, -0.010],
      [0.0160, -0.0093],
      [0.0160, -0.0072],
      [0.0143, -0.0064],
      [0.0143, -0.0036],
      [0.0160, -0.0028],
      [0.0160, -0.0006],
      [0.0153, 0],
      [0, 0],
    ],
    atcSteelMat,
    inspGrp,
    40
  );
  atcSpool.rotation.x = PI / 2;
  cyl(0.0062, 0.0020, atcSteelMat, inspGrp, 0, 0, 0.0009, 'z', 24);
  const oRing = mesh(new THREE.TorusGeometry(0.0082, 0.00065, 10, 24), mat.rub, inspGrp);
  oRing.position.z = -0.0001;
  cyl(0.0165, 0.0022, inspTierMat, inspGrp, 0, 0, -0.0086, 'z', 32);
  for (let i = 0; i < 3; i++) {
    const a = (i * 2 * PI) / 3;
    cyl(0.0010, 0.0016, goldPinMat, inspGrp, Math.cos(a) * 0.0118, Math.sin(a) * 0.0118, 0.0007, 'z', 10);
  }
  const neck = mesh(new THREE.CylinderGeometry(0.0152, 0.0172, 0.014, 24), mat.steel, inspGrp);
  neck.rotation.x = PI / 2;
  neck.position.z = -0.017;
  cyl(0.0175, 0.042, mat.dark, inspGrp, 0, 0, -0.045, 'z', 24);
  const ringLed = mesh(
    new THREE.TorusGeometry(0.0155, 0.0022, 8, 24),
    new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xa855f7, emissiveIntensity: 0.9, roughness: 0.2 }),
    inspGrp
  );
  ringLed.position.z = -0.065;
  box(0.009, 0.015, 0.022, mat.steel, inspGrp, 0.019, 0, -0.052);
  const inspTurret = new THREE.Group();
  inspTurret.position.z = -0.066;
  cyl(0.015, 0.008, mat.steel, inspTurret, 0, 0, -0.004, 'z', 20);
  cyl(0.0032, 0.032, mat.steel, inspTurret, 0.0085, 0, -0.024, 'z', 12);
  cyl(0.0045, 0.010, mat.white, inspTurret, -0.0085, 0, -0.032, 'y', 14);
  cyl(0.0048, 0.026, new THREE.MeshStandardMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.72 }), inspTurret, 0, 0.0085, -0.024, 'z', 14);
  cyl(0.0038, 0.026, new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.4 }), inspTurret, 0, -0.0085, -0.024, 'z', 14);
  inspGrp.add(inspTurret);
  toolF.add(inspGrp);
  toolGroups['08_multi_inspector'] = inspGrp;
  toolTcp['08_multi_inspector'] = [0, 0, -106];
  spinMeshes['08_multi_inspector'] = [inspTurret];
}

// ---------- 대차 공구 거치대 (노란 ㄷ자 딥바 + 검은 그립, 공구가 그립에 바로 걸림). false면 롤백 ----------
// 승강 대차 좌우에 받침 선반을 달고 한 줄씩(선체 방향 z로 나란히), 바는 x 방향. 공구 크기(팔 배율)에 맞춰 바 길이·간격을 정하고 서로 닿지 않게 띄운다.
const CARRIAGE_RACK = true;
const rackGrp = new THREE.Group(); rackGrp.visible = CARRIAGE_RACK; trolley.add(rackGrp);   // 승강 대차에 달려 붐 높이를 따라 오르내림
const rackCopies = {}, rackEmpty = {};
const RACK_ORDER = ['01_needle_scaler', '02_disc_grinder', '03_power_wire_brush', '04_blasting_nozzle', '05_vacuum_air_nozzle', '06_pressure_fed_stripe_brush', '07_airless_spray_gun', '08_multi_inspector'];
const RACK_DECK = -1.45, RACK_SIDE = 1.26 + (MASTW - 1.6) / 2, RACK_ZC = 0.1, RACK_GAP = 0.16;   // 선반 윗면(대차 기준), 대차 몸체 옆면 x, 줄 가운데 z
function buildRackCopies() {
  if (Object.keys(rackCopies).length) return;
  const yel = M(0xf2c318, .38, .25), blk = M(0x141619, .85, 0), r = 0.028, R = 0.09, V = new V3();
  const items = RACK_ORDER.map(id => { const src = toolGroups[id]; if (!src) return null;
    const g = new THREE.Group(), inner = new THREE.Group(); g.add(inner);
    const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
    src.traverse(o => { if (!o.isMesh) return; const rel = new THREE.Matrix4(), chain = []; let q = o; while (q && q !== src) { chain.unshift(q); q = q.parent }
      chain.forEach(c => { c.updateMatrix(); rel.multiply(c.matrix) });
      const m = new THREE.Mesh(o.geometry, o.material); m.matrixAutoUpdate = false; m.matrix.copy(rel); m.castShadow = true; inner.add(m);
      const pa = o.geometry.attributes.position; for (let i = 0; i < pa.count; i += 2) { V.fromBufferAttribute(pa, i).applyMatrix4(rel); const a = [V.x, V.y, V.z]; for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], a[k]); mx[k] = Math.max(mx[k], a[k]) } } });
    // 공구 축(-z)을 아래로, 긴 가로 치수를 바(x) 방향으로
    const ex = (mx[0] - mn[0]) * ARMK, ey = (mx[1] - mn[1]) * ARMK, swap = ey > ex;
    inner.position.set(-(mn[0] + mx[0]) / 2, -(mn[1] + mx[1]) / 2, -mx[2]);
    g.scale.setScalar(ARMK); g.rotation.set(-PI / 2, 0, 0); if (swap) g.rotation.set(-PI / 2, 0, PI / 2, 'YXZ');
    return { id, g, along: Math.max(ex, ey), across: Math.min(ex, ey), len: (mx[2] - mn[2]) * ARMK } });
  const maxLen = Math.max(...items.filter(Boolean).map(t => t.len)), grip = RACK_DECK + 0.22 + maxLen + r + 0.01;
  const half = Math.max(...items.filter(Boolean).map(t => t.along)) / 2 + 0.12;
  const rows = [items.slice(0, 4), items.slice(4)].map(r => r.filter(Boolean));
  rows.forEach((row, sideI) => { const sx = sideI ? 1 : -1, x = sx * (RACK_SIDE + 0.1 + half), span = row.reduce((a, t) => a + t.across, 0) + RACK_GAP * (row.length - 1);
    let zc = RACK_ZC - span / 2;
    row.forEach(t => { const z = zc + t.across / 2; zc += t.across + RACK_GAP;
      const x0 = x - half, x1 = x + half;
      for (const lx of [x0, x1]) { cyl(r, grip - R - RACK_DECK, yel, rackGrp, lx, (RACK_DECK + grip - R) / 2, z); cyl(0.07, 0.02, yel, rackGrp, lx, RACK_DECK + 0.01, z) }
      for (const [cx, sgn] of [[x0 + R, -1], [x1 - R, 1]]) { const c = new THREE.Mesh(new THREE.TorusGeometry(R, r, 10, 16, PI / 2), yel); c.castShadow = true; rackGrp.add(c);
        c.position.set(cx, grip - R, z); c.rotation.z = sgn > 0 ? 0 : PI / 2 }
      cyl(r, x1 - x0 - 2 * R, yel, rackGrp, x, grip, z, 'x', 14);
      cyl(r + 0.012, Math.min(0.34, x1 - x0 - 2 * R - 0.1), blk, rackGrp, x, grip, z, 'x', 14);   // 검은 그립 슬리브
      t.g.position.set(x, grip - r - 0.016, z); rackGrp.add(t.g); rackCopies[t.id] = t.g;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(Math.min(0.12, t.across / 2), 0.014, 8, 28), new THREE.MeshBasicMaterial({ color: 0xf28c18 }));
      ring.rotation.x = PI / 2; ring.position.set(x, RACK_DECK + 0.03, z); ring.visible = false; rackGrp.add(ring); rackEmpty[t.id] = ring });
    // 받침 선반 + 대차 몸체에 붙는 브래킷 2개 (선반 아래 삼각 리브)
    const w = 2 * half + 0.16, cxs = sx * (RACK_SIDE + w / 2), L = span + 0.24;
    box(w, 0.06, L, mat.dark, rackGrp, cxs, RACK_DECK - 0.03, RACK_ZC);
    box(0.06, 0.3, L, mat.dark, rackGrp, sx * (RACK_SIDE + 0.03), RACK_DECK - 0.2, RACK_ZC);
    for (const dz of [-L / 2 + 0.12, L / 2 - 0.12]) tube(new V3(sx * (RACK_SIDE + 0.03), RACK_DECK - 0.36, RACK_ZC + dz), new V3(sx * (RACK_SIDE + w - 0.1), RACK_DECK - 0.06, RACK_ZC + dz), 0.035, mat.dark, rackGrp);   // 경사 지지대
  });
  rackGrp.userData.grip = grip;
  syncRack() }
function syncRack() { for (const id of RACK_ORDER) { const on = id === desiredToolId; if (rackCopies[id]) rackCopies[id].visible = !on; if (rackEmpty[id]) rackEmpty[id].visible = on && !!rackCopies[id] } K.req() }
(async () => {
  try { const parts = await (await fetch('robot/so101_parts.json')).json(), geos = {};
    for (const [l, k, xyz, rpy] of VIS) { geos[k] ??= toGeo(parts[k]); const m = mesh(geos[k], k.startsWith('sts') ? mat.armS : mat.armP, link[l]); m.position.set(...xyz); m.rotation.set(rpy[0], rpy[1], rpy[2], 'ZYX') }
    path = (await (await fetch('robot/arm_path.json')).json()).q; K.req() } catch (e) { $('rb-state').textContent = '작업 팔 파일을 불러오지 못했어요: ' + e.message }
  try {
    const resp = await fetch('/assets/end_effectors.json');
    if (resp.ok) {
      const pack = await resp.json(), matMap = {};
      for (const [k, spec] of Object.entries(pack.materials || {})) {
        const opacity = spec.opacity ?? 1;
        matMap[k] = new THREE.MeshStandardMaterial({
          color: spec.hex, roughness: spec.roughness ?? 0.45, metalness: spec.metalness ?? 0.25,
          transparent: opacity < 1, opacity, side: opacity < 1 || k === 'abrasive_disc' ? THREE.DoubleSide : THREE.FrontSide
        });
      }
      for (const [tid, tdata] of Object.entries(pack.tools || {})) {
        const grp = new THREE.Group(), spins = [];
        for (const [mk, b64Str] of Object.entries(tdata.parts || {})) {
          const bin = atob(b64Str), bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          const m = new THREE.Mesh(parseBinarySTL(bytes.buffer), matMap[mk] || mat.tool);
          m.castShadow = m.receiveShadow = true;
          grp.add(m);
          if (tdata.spin_part && mk === tdata.spin_part) spins.push(m);
        }
        if (tid === '00_atc_coupler') {
          atcMountGrp.add(grp);
        } else {
          toolF.add(grp);
          toolGroups[tid] = grp;
          toolTcp[tid] = tdata.tcp_mm || [0, 0, -105];
          if (spins.length) spinMeshes[tid] = spins;
        }
      }
      toolsPackLoaded = true;
      applyToolSelection(desiredToolId);
      buildRackCopies();
    }
  } catch (e) { console.warn('end_effectors.json', e) }
  try { REACH = await (await fetch('robot/reach.json')).json() } catch (e) { $('rb-state').textContent = '도달 표를 불러오지 못했어요: ' + e.message }
  const wait = () => { const ts = K.tiles(); if (!ts.length) return setTimeout(wait, 300); buildCoverage(ts); const t = K.selected(); if (t) onSelect(t) }; wait() })();
