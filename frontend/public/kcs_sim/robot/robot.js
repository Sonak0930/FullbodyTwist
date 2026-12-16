// 외판 작업 로봇 (레일 대차 + 격자 마스트 + 5단 망원 붐 + 2축 헤드 + SO-101×10 팔). KCS 뷰어(index.html)의 window.KCS 위에서 돈다.
// 치수 근거: DIN 536 A120 레일, 타워크레인 하부(6×6 m)·마스트(2.4×2.4×3 m 보강, 설계 근거 7절 해석), 웜 선회 구동, SO-101 URDF·STL. 붐·승강 대차·브래킷은 추정.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { buildIndustrialArm } from './industrial_arm.js';
const ARM_SKIN = 'so101';   // 'industrial'이면 건메탈 산업용 껍데기 (IndustrialArmBuilder)
const K = window.KCS; if (!K) throw new Error('KCS viewer not found');
const $ = id => document.getElementById(id), PI = Math.PI, V3 = THREE.Vector3, D = 180 / PI;
const LIFT = K.LIFT, RAIL = 24, GAUGE = 6, RAILTOP = 0.25 + 0.105, MAST0 = 1.75, SECT = 3.0, NSEC = 10, MASTW = 2.4, MASTOFF = -(MASTW - 1.6) / 2;   // 2.4 m 보강 마스트: 선체 쪽 면(z 0.7)은 그대로 두고 뒤·옆으로만 키움 → 붐·헤드 기구학 불변
const LIFT_DRIVE = true;   // 랙앤피니언 승강 초안
const BOOM = { root: 0.9, len: 4.4, min: 5.5, max: 20 }, HEAD_DROP = 0.75, YAWLIM = 75, PZ = 1.6, LUFF = 10;   // PZ: luffing pin on the trolley front flange
const MASTTOP = MAST0 + SECT * NSEC, AXMIN = MAST0 + 2.55, AXMAX = MASTTOP - 1.2;
/** 팔 배율: 5배면 태블릿 1장 = 칸의 사분면 1개(1.49×1.05 m). 10이면 예전(태블릿 = 칸 전체)으로 롤백 */
const ARM5 = false;   // (경로 계획 스레드에서 ARMK를 5로 고정함) 작업 중: 사분면 헤드 이동·카메라 붐 끝 고정 검증 전까지 끔
const ARMK = 5, ARM_B = [0, -0.9, 0.9], TAB_X = 0.2588, TAB_Z = -0.0208, CAMD = 3.6, CAMD_GLB = 2.2;   // 헤드 카메라는 칸에서 3.6 m (EXECUTION CELL 카메라 리그 0.38 m ×10과 맞춤): 팔이 공구 교체·검사기 호버로 들려도 닿지 않게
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
/** 기중기 외관 (민규 2026-12-15): 흰 도장은 그대로, 형태만 탁상 산업용 팔 레퍼런스처럼 (볼트 관절 캡·측판·블랙 인셋 창·방열 핀, 주황 포인트 → 흑연).
 *  'white' = 지금 안, 'gunmetal' = 건메탈 셸 안(색까지 바꿈), 'classic' = 예전 흰 도장 + 주황 포인트, 디테일 없음 */
const CRANE_SKIN = 'white';
if (CRANE_SKIN === 'gunmetal') {
  const re = (m, c, r, mt) => { m.color.setHex(c); m.roughness = r; m.metalness = mt };
  re(mat.white, 0x6c7177, .38, .55);   // 셸·커버: 아노다이징 건메탈
  re(mat.dark, 0x1c1e21, .5, .35);    // 프레임·모서리: 블랙
  re(mat.acc, 0x9aa0a6, .3, .85);     // 포인트(주황) → 스테인리스
} else if (CRANE_SKIN === 'white') {
  mat.white.roughness = .34; mat.white.metalness = .12;   // 반무광 도장
  mat.acc.color.setHex(0x2a2d31); mat.acc.roughness = .4; mat.acc.metalness = .5;   // 주황 띠 → 흑연 (레퍼런스처럼 흰 셸 + 짙은 이음부 두 톤)
}
const SAFETY_YEL = CRANE_SKIN === 'classic' ? 0xf2c418 : 0xc9a227;   // 안전 표시는 남기되 채도를 낮춤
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
  const pl = new THREE.Group(); pl.name = 'PROC_ARM_PLATE'; pl.position.set(...ARM_B); headPitch.add(pl);
  RB(0.46, 1.0, 0.42, 0.12, mat.white, pl, 0, 0.55, -0.12);
  tube(new V3(0, -0.25, -0.25), camLocal.clone().add(new V3(0, 0.25, 0)), 0.09, mat.white, headPitch);
  const ch = new THREE.Group(); ch.name = 'PROC_CAM_POD'; ch.position.copy(camLocal); headPitch.add(ch);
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
  for (const nd of nodes) { const h = host[nd.name]; if (!h) continue; nd.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; if (MM[o.material.name]) o.material = MM[o.material.name] } }); h.add(nd); n++; if (nd.name === 'BASE') widenMast(nd); if (nd.name === 'TROLLEY') { widenTrolley(nd); if (LIFT_DRIVE) nd.visible = false } if (nd.name === 'HEAD_CAM') {   // Blender 포드는 팔 10배 기준 자리 → 지금 camLocal(브래킷 마운트 판 앞)로 중심을 옮겨 붙임 (예전엔 z만 옮겨서 팔 5배에서 1.3 m 아래 공중에 떠 있었음)
      { h.updateMatrixWorld(true); const inv = h.matrixWorld.clone().invert(), bb = new THREE.Box3(); nd.traverse(o => { if (o.isMesh) { o.geometry.computeBoundingBox(); bb.union(o.geometry.boundingBox.clone().applyMatrix4(inv.clone().multiply(o.matrixWorld))) } }); nd.position.add(camLocal.clone().sub(bb.getCenter(new V3()))) } nd.traverse(o => o.layers.set(1)); K.cam.layers.enable(1) }
    if (nd.name === 'HEAD_ROLL') {   // Blender 모델의 가는 L자 카메라 막대·옛 받침(헤드 하우징 뒤쪽)은 접어서 숨김 → 카메라는 아래 상자형 브래킷이 받침
      editVerts(nd, v => { if (v.z > -0.42) return false; v.set(0, 0, -0.3); return true });
      editVerts(nd, v => { if (v.z < 0.88) return false; v.set(0, -0.5, 0.7); return true }) } }   // 팔 뒤 큰 검정 장착판(0.95×1.2 m, 팔 10배 시절 크기, z 0.9–0.96)은 접어서 없앰 → 팔 받침은 흰 브래킷 끝에 바로 붙음 (민규 요청)   // pod on layer 1: drawn by the main view only, not by the head-camera inset
  if (n >= 11) { PROC.forEach(o => o.visible = false); headPitch.children.forEach(c => { if (c.name.startsWith('PROC_')) c.visible = false }) } K.req() } catch (e) { console.warn('robot.glb', e) } })();   // PROC_*: 예전 대체용 포드·판(그룹이라 PROC에 안 잡힘)이 GLB와 겹쳐 떠 있던 것 숨김
// work arm = SO-101 (so101_new_calib.urdf) × ARMK(5): 300×200 mm 태블릿 경로가 작업 단위 1.5×1.0 m를 덮음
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
// 작업 단위(칸의 1/4 구역) 앞에 서기: 칸 도달 표의 붐 기울기·헤드 방향은 그대로, 헤드 위치만 단위 중심으로 옮겨 레일·붐 높이·붐 길이를 다시 구한다
let UNIT_UV = null;   // [u0, v0, u1, v1] 또는 null(칸 중심)
function solveU(t, b) {
  const s = solve(t); if (!s.ok || !b || !K.evalTilePoint) return s;
  const r = REACH[t.id], vv = r[3] ? s.v.clone().negate() : s.v;
  const p = K.evalTilePoint(t, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2, 0), c = new V3(p[0], p[1] + LIFT, p[2]);
  const G = c.clone().addScaledVector(vv, TAB_X * ARMK + 0.9).addScaledVector(s.n, -TAB_Z * ARMK + 0.9);
  const lz = s.sg > 0 ? RAIL - G.z : G.z + RAIL, tipY = G.y + HEAD_DROP;
  const Lm = (lz - PZ) / Math.cos(s.beta), L = Lm + PZ, ax = tipY - Math.sin(s.beta) * Lm;
  const why = [];
  if (L < BOOM.min - 1e-3 || L > BOOM.max + 1e-3) why.push('붐 길이 범위 밖');
  if (ax < AXMIN - 1e-3 || ax > AXMAX + 1e-3) why.push('붐 높이 범위 밖');
  return { ...s, c, x: G.x, ax, L, ok: !why.length, why } }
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
  cur = solveU(t, UNIT_UV || [0, 0, 1, 1]); stopWork(); const s = $('rb-state');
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

K.robotDbg = { robot, trolley, boomPiv, bsec, headYaw, headPitch, headRoll };
K.robot = {
  setUnit: (uv, quiet) => { const k = JSON.stringify(uv || null); if (k === JSON.stringify(UNIT_UV)) return; UNIT_UV = uv || null; if (quiet) return; const t = K.selected?.(); if (t) onSelect(t) },   // quiet: 곧 칸 선택이 따라올 때(클릭) 이전 칸으로 한 번 더 움직이지 않게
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

// ---------- 승강 구동 초안: 랙앤피니언 (건설용 호이스트 방식). false면 기존 GLB 대차로 롤백 ----------
// 마스트 뒷면 두 줄 랙 + 랙마다 구동 유닛 2개(모터·감속기·브레이크) + 세이프티 기어 1개, 마스트 네 모서리를 무는 상·하 가이드 롤러, 뒤쪽 가운데 트레일링 케이블과 케이블 가이드, 바닥 완충기
const liftSpin = [];   // [메시, 회전비]: 대차 높이(m)에 비례해 회전 (피니언 = 높이/반지름, 모터는 보이게 3배로 표시. 실제 감속비는 수십 배)
const LD = { mzF: 0.82, mzB: -1.62, mx: 1.22, rackX: 0.62, yBot: -1.98, yTop: 1.12 };
const liftGrp = new THREE.Group(); liftGrp.visible = LIFT_DRIVE; trolley.add(liftGrp);
const mastLift = new THREE.Group(); mastLift.visible = LIFT_DRIVE; robot.add(mastLift);
{ const yel = M(SAFETY_YEL, .5, .1), H = MASTTOP - MAST0, { mzF, mzB, mx, rackX, yBot, yTop } = LD;
  // 랙 (마스트에 고정): 바 + 이 (피치 50 mm 근사)
  for (const sx of [-1, 1]) { const x = sx * rackX;
    box(0.1, H, 0.06, mat.steel, mastLift, x, MAST0 + H / 2, mzB - 0.03);
    const t = []; for (let y = MAST0 + 0.03; y < MASTTOP; y += 0.05) t.push([x, y, mzB - 0.075]);
    inst(new THREE.BoxGeometry(0.1, 0.022, 0.03), mat.steel, t, mastLift) }
  // 상·하 리밋 캠(노랑·검정)과 바닥 스프링 완충기
  for (const y of [AXMIN + yBot - 0.35, AXMAX + yTop + 0.15]) { box(0.06, 0.5, 0.12, yel, mastLift, mx + 0.03, y, -0.2); box(0.065, 0.1, 0.125, mat.dark, mastLift, mx + 0.03, y, -0.2) }
  for (const sx of [-1, 1]) for (const z of [mzF + 0.15, mzB - 0.25]) { const yb = 2.38; cyl(0.11, 0.18, mat.dark, mastLift, sx * 1.1, yb + 0.09, z, 'y', 20);
    for (let i = 0; i < 6; i++) { const r = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.018, 6, 16), yel); r.rotation.x = PI / 2; r.position.set(sx * 1.1, yb + 0.22 + i * 0.07, z); mastLift.add(r) } }
  // 케이블 가이드 (6 m 간격, 마스트 뒷면 가운데 덕트에서 뻗은 C자 팔) + 바닥 케이블 바스켓
  const cz = mzB - 0.48;
  for (let y = MAST0 + 4.5; y < MASTTOP - 1; y += 6) { box(0.08, 0.08, 0.5, mat.dark, mastLift, 0, y, mzB - 0.25);
    const r = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.022, 6, 18, PI * 1.6), yel); r.rotation.set(PI / 2, 0, PI * 0.7); r.position.set(0, y, cz); mastLift.add(r) }
  const bk = lathe([[0, 0], [0.42, 0], [0.42, 0.8], [0.39, 0.8], [0.39, 0.04], [0, 0.04]], mat.dark, mastLift, 32); bk.position.set(-0.5, 2.38, cz);   // 바스켓: 실외기(제어 캐비닛 x 0.3~2.9)와 케이블 드럼(x -1.75 바깥) 사이
  // 트레일링 케이블: 바스켓에서 대차 아래까지, 대차 높이에 따라 길이가 변함
  const cab = cyl(0.03, 1, mat.rub, mastLift, 0, 0, cz, 'y', 10);
  cab.onBeforeRender = () => { liftSpin.forEach(([o, k]) => o.rotation.x = trolley.position.y * k); const y0 = 3.1, y1 = trolley.position.y + yBot + 0.05; cab.scale.y = Math.max(0.01, y1 - y0); cab.position.y = (y0 + y1) / 2 };
  const loop = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.03, 8, 20, PI), mat.rub); loop.position.set(-0.25, 3.1, cz); mastLift.add(loop);   // 케이블이 위로 휘어 바스켓 안으로 떨어짐
  cab.frustumCulled = false;
  // ---- 대차 (trolley 기준, y = 붐 높이) ----
  const fz0 = mzF + 0.2, bz0 = mzB - 0.33, sxo = mx + 0.22, W = 0.2;
  // 외형: 닫힌 흰 셸(옆·앞) + 위 흑연 캡(제어함 내장) + 아래 흑연 스커트·주황 밴드·LED 띠, 뒷면은 연한 유리 커버로 구동부가 보임
  const glass = new THREE.MeshStandardMaterial({ color: 0x1d2a36, roughness: 0.08, metalness: 0.3, transparent: true, opacity: 0.3, depthWrite: false });
  const led = new THREE.MeshStandardMaterial({ color: 0x9ff3ff, emissive: 0x38d6ff, emissiveIntensity: 1.2 });
  const H2 = yTop - yBot, yc = (yTop + yBot) / 2, zF = fz0 + 0.2, zB = bz0 - 0.5, D = zF - zB, zc = (zF + zB) / 2, xo = sxo + W;   // xo 1.64: 공구 거치대(1.66) 바로 안쪽
  // 케이블 가이드 팔(마스트 뒤 가운데, z -1.6~-2.25)이 지나가도록 캡·스커트 뒤쪽 가운데에 슬롯
  const zs = mzB + 0.05, slotted = (h, ex, r, m, y) => { const w = xo + ex - 0.25;
    for (const sx of [-1, 1]) RB(w, h, D + 2 * ex, r, m, liftGrp, sx * (0.25 + w / 2), y, zc);
    RB(0.54, h - 0.012, zF + ex - zs - 0.006, r, m, liftGrp, 0, y, (zF + ex + zs) / 2 - 0.003) };   // 가운데 조각은 옆 조각과 면이 겹치지 않게 살짝 작게
  for (const sx of [-1, 1]) {
    RB(0.154, H2 - 0.512, D - 0.012, 0.07, mat.white, liftGrp, sx * (xo - 0.083), yc + 0.02, zc);   // 옆 셸: 앞 셸·뒤 기둥과 같은 면을 겹치지 않게 6 mm 안으로 (깜빡임 방지)
    box(0.02, 0.05, D - 0.3, mat.dark, liftGrp, sx * (xo + 0.001), yc + 0.55, zc);   // 패널 홈
    box(0.02, H2 - 0.9, 0.04, mat.dark, liftGrp, sx * (xo + 0.001), yc + 0.02, zc + 0.35);
    box(0.02, 0.05, D - 0.3, mat.dark, liftGrp, sx * (xo + 0.001), yc - 0.6, zc);
    RB(0.05, 0.42, 0.22, 0.02, mat.dark, liftGrp, sx * (xo + 0.01), yc + 0.15, zc - 0.55);   // 점검구 손잡이 자리
    // 뒤 모서리 기둥: 셸과 유리 커버를 잇는 흑연 프레임
    RB(0.22, H2 - 0.5, 0.22, 0.06, mat.dark, liftGrp, sx * (xo - 0.11), yc + 0.02, zB + 0.11) }
  RB(2 * xo, H2 - 0.5, 0.22, 0.08, mat.white, liftGrp, 0, yc + 0.02, zF - 0.11);   // 앞 셸 (붐 지지판)
  slotted(0.34, 0.04, 0.12, mat.dark, yTop - 0.06);   // 위 캡 (제어함 내장)
  for (const sx of [-1, 1]) RB(xo - 0.5, 0.16, D - 0.4, 0.06, mat.dark, liftGrp, sx * (0.25 + (xo - 0.25) / 2), yTop + 0.18, zc - 0.1);
  box(0.5, 0.04, 0.02, led, liftGrp, 0, yTop - 0.06, zB - 0.051);   // 뒷면 상태 LED
  slotted(0.3, 0.04, 0.1, mat.dark, yBot + 0.13);   // 아래 스커트 (롤러·세이프티 기어 덮개)
  slotted(0.07, 0.05, 0.03, mat.acc, yBot + 0.31);   // 주황 밴드
  for (const sx of [-1, 1]) box(0.02, 0.035, D - 0.2, led, liftGrp, sx * (xo + 0.05), yBot + 0.2, zc);   // 옆 LED 띠
  for (const sx of [-1, 1]) RB(xo - 0.5, H2 - 0.55, 0.04, 0.02, glass, liftGrp, sx * (0.25 + (xo - 0.25) / 2 - 0.12), yc + 0.02, zB + 0.02);   // 뒷면 유리 커버 (가운데 케이블 슬롯)
  RB(1.25, 1.35, 0.35, 0.1, mat.dark, liftGrp, 0, 0, 1.38);   // 붐 루트 플랜지 (러핑 핀 PZ)
  if (CRANE_SKIN === 'classic') for (const sx of [-1, 1]) RB(0.14, 0.7, 0.55, 0.04, mat.white, liftGrp, sx * 0.55, -0.1, 1.5);   // 나머지 안은 아래 측판(레퍼런스 디테일)
  // 뒷면 구동부 장착판 (가운데는 케이블 가이드가 지나가는 슬롯)
  for (const sx of [-1, 1]) box(sxo - 0.25, yTop - yBot - 0.6, 0.05, mat.dark, liftGrp, sx * (0.25 + (sxo - 0.25) / 2), (yTop + yBot) / 2, bz0);
  // 구동 유닛: 피니언(랙 물림) + 직교 감속기 + 모터(바깥쪽) + 브레이크(주황)
  const pz = mzB - 0.075 - 0.1;
  for (const sx of [-1, 1]) { const x = sx * rackX;
    for (const y of [yTop - 0.75, yTop - 1.75]) {
      const pin = new THREE.Group(); pin.position.set(x, y, pz); liftGrp.add(pin); liftSpin.push([pin, -1 / 0.1]);   // 피니언: 랙 위를 굴러감
      cyl(0.1, 0.1, mat.steel, pin, 0, 0, 0, 'x', 20); for (let k = 0; k < 12; k++) { const t = box(0.1, 0.035, 0.03, mat.steel, pin); const a = k * PI / 6; t.position.set(0, Math.sin(a) * 0.105, Math.cos(a) * 0.105); t.rotation.x = -a }
      RB(0.36, 0.46, 0.34, 0.05, mat.dark, liftGrp, x, y, bz0 - 0.2);
      const mot = new THREE.Group(); mot.position.set(x + sx * 0.43, y, bz0 - 0.22); liftGrp.add(mot); liftSpin.push([mot, 3 / 0.1]);   // 모터 + 브레이크 + 냉각핀이 함께 회전
      cyl(0.15, 0.5, mat.white, mot, 0, 0, 0, 'x', 24); cyl(0.17, 0.12, mat.acc, mot, sx * 0.31, 0, 0, 'x', 24);
      for (let k = 0; k < 8; k++) { const f = box(0.42, 0.012, 0.03, mat.dark, mot); const a = k * PI / 4; f.position.set(0, Math.sin(a) * 0.155, Math.cos(a) * 0.155); f.rotation.x = -a }
      for (let k = 0; k < 3; k++) { const sp = box(0.02, 0.3, 0.05, mat.dark, mot, sx * 0.375); sp.rotation.x = k * PI / 3 } }
    // 세이프티 기어 (원심 조속 피니언, 과속 시 잠금)
    { const g = new THREE.Group(); g.position.set(x, yBot + 0.55, pz); liftGrp.add(g); liftSpin.push([g, -1 / 0.1]); cyl(0.1, 0.1, mat.steel, g, 0, 0, 0, 'x', 20); for (let k = 0; k < 12; k++) { const t = box(0.1, 0.035, 0.03, mat.steel, g); const a = k * PI / 6; t.position.set(0, Math.sin(a) * 0.105, Math.cos(a) * 0.105); t.rotation.x = -a } }
    RB(0.34, 0.4, 0.3, 0.04, yel, liftGrp, x, yBot + 0.55, bz0 - 0.18);
    cyl(0.13, 0.14, mat.dark, liftGrp, x + sx * 0.25, yBot + 0.55, bz0 - 0.18, 'x', 20) }
  // 가이드 롤러: 상·하 레벨 × 마스트 4모서리 × (옆면 1 + 앞·뒷면 1)
  for (const y of [yBot + 0.15, yTop - 0.15]) for (const sx of [-1, 1]) for (const [z, f] of [[mzF - 0.22, 1], [mzB + 0.22, -1]]) {
    cyl(0.09, 0.12, mat.rub, liftGrp, sx * (mx + 0.09), y, z, 'z', 20); box(0.12, 0.14, 0.14, mat.dark, liftGrp, sx * (mx + 0.2), y, z);
    cyl(0.09, 0.12, mat.rub, liftGrp, sx * (mx - 0.22), y, f > 0 ? mzF + 0.09 : mzB - 0.09, 'x', 20) }
  // 제어함 + 리밋 스위치 (오른쪽 기둥)
   box(0.12, 0.12, 0.12, yel, liftGrp, sxo - 0.1, yBot - 0.06, -0.2) }

// ---------- 레퍼런스(탁상 산업용 팔) 형태 디테일: 흰 셸은 그대로, 볼트 관절 캡·측판·블랙 인셋·방열 핀 ----------
// 면 겹침(z-파이팅) 규칙: 새 부품은 붙는 면에서 최소 6 mm 띄우거나 확실히 파고들게, 같은 평면을 공유하지 않는다
if (CRANE_SKIN !== 'classic') {
  const capRing = M(0x23262a, .38, .55), boltM = M(0xb9bec4, .28, .9);
  // 축이 +x인 볼트 관절 캡 (r: 캡 반지름). 원점 = 붙는 면, +x = 바깥
  const jointCapX = (p, r, x, y, z, sx) => { const g = new THREE.Group(); g.position.set(x, y, z); g.scale.x = sx; p.add(g);
    const h = r * 0.16; cyl(r, h, capRing, g, h / 2 + 0.006, 0, 0, 'x', 48);   // 6 mm 띄움
    cyl(r * 0.82, 0.01, mat.white, g, h + 0.006 + 0.003, 0, 0, 'x', 48);   // 흰 덮개 원판: 캡 윗면 속 2 mm ~ 위 8 mm (면 공유 없음)
    cyl(r * 0.2, h * 0.9, boltM, g, h + 0.01 + h * 0.45, 0, 0, 'x', 6);   // 가운데 육각 볼트
    const bolts = []; for (let i = 0; i < 8; i++) { const a = (i + 0.5) / 8 * 2 * PI; bolts.push([h + 0.02, Math.cos(a) * r * 0.66, Math.sin(a) * r * 0.66, 0, 0, PI / 2]) }
    inst(new THREE.CylinderGeometry(r * 0.055, r * 0.055, 0.022, 6), boltM, bolts, g); return g };
  // 1) 헤드 피치 구동 원판 바깥면 (GLB HEAD_PITCH_1: x ±0.60, 반지름 0.32)
  for (const sx of [-1, 1]) jointCapX(headPitch, 0.27, sx * 0.60, 0, 0, sx);
  // 2) 헤드 선회 하우징 뒤(-z)면: 블랙 인셋 + 방열 핀 모터 팩 (하우징 GLB HEAD_YAW_3: x ±0.41, y -0.29~0.37, z ±0.38)
  { const zf = -0.38;
    RB(0.5, 0.42, 0.06, 0.03, mat.dark, headYaw, 0, 0.04, zf - 0.02);   // 인셋 받침: 하우징 속으로 2 cm 파고듦
    RB(0.44, 0.36, 0.14, 0.05, mat.white, headYaw, 0, 0.04, zf - 0.1);   // 모터 커버
    const fins = []; for (let i = 0; i < 7; i++) fins.push([-0.18 + i * 0.06, 0.04, zf - 0.185]);
    inst(new THREE.BoxGeometry(0.022, 0.3, 0.05), mat.dark, fins, headYaw);   // 핀: 커버 뒷면(zf-0.17)에 1.5 cm 걸침
    RB(0.36, 0.02, 0.02, 0.008, mat.led, headYaw, 0, -0.125, zf - 0.175) }   // 상태 LED 띠: 커버 뒷면에 5 mm 박힘, 핀 아래
  // 3) 붐 러핑 핀 측판: 루트 플랜지(흑연, x ±0.625) 바깥에 테이퍼 측판 + 핀 위 볼트 캡 (레퍼런스 팔 링크 측판)
  { const piv = [PZ, 0], low = [1.24, -0.62], ra = 0.34, rb = 0.4;
    const d = Math.hypot(low[0] - piv[0], low[1] - piv[1]), th = Math.atan2(low[1] - piv[1], low[0] - piv[0]), ph = Math.acos((ra - rb) / d);
    const sh = new THREE.Shape(), P = (c, r, a) => [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)];
    sh.moveTo(...P(piv, ra, th + ph)); sh.lineTo(...P(low, rb, th + ph)); sh.absarc(low[0], low[1], rb, th + ph, th - ph, true);
    sh.lineTo(...P(piv, ra, th - ph)); sh.absarc(piv[0], piv[1], ra, th - ph, th + ph - 2 * PI, true);
    const T = 0.07, X0 = 0.615, pg = new THREE.ExtrudeGeometry(sh, { depth: T - 0.02, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 2, curveSegments: 40 });
    pg.rotateY(-PI / 2);   // shape (z, y) → 판 두께 = x
    for (const sx of [-1, 1]) { const m = mesh(pg, mat.white, liftGrp); m.position.x = sx > 0 ? X0 + T - 0.01 : -X0 - 0.01; jointCapX(liftGrp, 0.25, sx * (X0 + T), 0, PZ, sx) } }
  // 4) 주행 대차 윗면 네 모서리 볼트 캡 (레퍼런스 베이스의 모서리 볼트). 윗면 y = RAILTOP + 1.725
  { const yTopB = RAILTOP + 1.725; for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const g = new THREE.Group(); g.position.set(sx * 3.25, yTopB, sz * 2.95); g.rotation.z = PI / 2; robot.add(g); jointCapX(g, 0.2, 0, 0, 0, 1) } }
}
// 태블릿과 맞춘 공구: T1 롤식 용제 와이퍼 (WiperToolBuilder 축약 이식), T7 스트라이프 롤러 (RollerToolBuilder 축약 이식). 단위 m, 원점 = ATC 결합면, 공구는 -z
function addUnifiedTools() {
  const alu = M(0xc9ced6, .3, .85), aBlk = M(0x1d2024, .45, .6), aGry = M(0x5d646c, .45, .6), pBlk = M(0x15171a, .7, 0), stl = M(0xb5bcc4, .3, .9), rub = M(0x151719, .85, 0),
    clr = M(0xdfe8f0, .1, 0, { transparent: true, opacity: .45 }), feltN = M(0xf1ede2, .95, 0), feltU = M(0x6b5a45, .95, 0), solv = M(0x7dd3fc, .15, 0, { transparent: true, opacity: .7 });
  const cz = (r0, r1, z0, z1, m, p, seg = 32) => { const o = mesh(new THREE.CylinderGeometry(r1, r0, Math.abs(z1 - z0), seg), m, p); o.rotation.x = PI / 2; o.position.z = (z0 + z1) / 2; return o };
  const cy = (r, l, m, p, x, y, z, seg = 28) => { const o = mesh(new THREE.CylinderGeometry(r, r, l, seg), m, p); o.position.set(x, y, z); return o };
  const rb = (w, h, d, r, m, p, x, y, z) => { const o = mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2, h / 2, d / 2) * .999), m, p); o.position.set(x, y, z); return o };
  if (!toolGroups['09_solvent_wiper']) { const g = new THREE.Group(), RW = 0.018, TR = 0.007, TZ = -0.097, RX = 0.019, RZ = -0.046;
    cz(0.0185, 0.0185, -0.010, 0, alu, g, 48); cz(0.0165, 0.0145, -0.024, -0.010, aBlk, g, 40);
    rb(0.016, 0.022, 0.044, 0.002, aGry, g, 0, 0, -0.046); rb(0.014, 0.012, 0.02, 0.002, pBlk, g, -RX, -0.017, RZ);
    for (const [x, m, r] of [[RX, feltN, 0.012], [-RX, feltU, 0.008]]) { cy(0.0045, RW + 0.004, stl, g, x, 0, RZ, 20); cy(r, RW, m, g, x, 0, RZ, 36); for (const s of [-1, 1]) cy(0.015, 0.0012, clr, g, x, s * (RW / 2 + 0.0012), RZ, 32) }
    cz(0.004, 0.004, -0.088, -0.066, stl, g, 16); for (let i = 0; i < 5; i++) { const c = mesh(new THREE.TorusGeometry(0.0062, 0.0008, 8, 24), stl, g); c.position.z = -0.07 - i * 0.0036 }
    rb(0.016, RW + 0.004, 0.008, 0.002, aBlk, g, 0, 0, -0.089); cy(TR + 0.0012, RW, feltN, g, 0, 0, TZ, 28);
    const sp = (m, x0, z0, x1, z1) => { const o = mesh(new THREE.BoxGeometry(Math.hypot(x1 - x0, z1 - z0), RW, 0.001), m, g); o.position.set((x0 + x1) / 2, 0, (z0 + z1) / 2); o.rotation.y = -Math.atan2(z1 - z0, x1 - x0) };
    sp(feltN, RX + 0.008, RZ - 0.008, TR + 0.001, TZ); sp(feltU, -(TR + 0.001), TZ, -(RX + 0.006), RZ - 0.006);
    const tk = cz(0.0075, 0.0075, -0.062, -0.03, clr, g, 24); tk.position.y = 0.0195; const lv = cz(0.0066, 0.0066, -0.0615, -0.042, solv, g, 24); lv.position.y = 0.0195; const cp = cz(0.008, 0.008, -0.03, -0.027, pBlk, g, 24); cp.position.y = 0.0195;
    toolF.add(g); g.visible = false; toolGroups['09_solvent_wiper'] = g; toolTcp['09_solvent_wiper'] = [0, 0, -105.2] }
  const rg = toolGroups['06_pressure_fed_stripe_brush']; if (rg && !rg.userData.roller) { rg.userData.roller = true; const AZ = -0.095, R = 0.010, CH = 0.0175, YI = 0.0198, YT = 0.003, BB = -0.067, yb = AZ - 0.0045;
    const cx = (r, l, m, x, z, seg = 32) => { const o = mesh(new THREE.CylinderGeometry(r, r, l, seg), m, rg); o.rotation.z = PI / 2; o.position.set(x, 0, z); return o };
    for (const s of [-1, 1]) { const y = mesh(new THREE.BoxGeometry(YT, 0.009, BB - yb), stl, rg); y.position.set(s * (YI + YT / 2), 0, (BB + yb) / 2); cx(0.0032, 0.002, alu, s * (YI + YT + 0.001), AZ, 6) }
    cx(0.0022, YI * 2, alu, 0, AZ, 16); const br = mesh(new THREE.BoxGeometry(YI * 2, 0.006, BB - (AZ + R + 0.004)), pBlk, rg); br.position.set(0, 0, (BB + AZ + R + 0.004) / 2);
    cx(R, CH * 2, M(0xeef2f6, .92, 0), 0, AZ, 40); for (const s of [-1, 1]) cx(R * 0.72, 0.0008, rub, s * (CH + 0.0004), AZ, 28) } }
// ---------- 대차 공구 매거진 (태블릿 시뮬레이터 공구 스탠드와 같은 칸 번호·순서·표시). false면 롤백 ----------
// 태블릿(So101Scene TOOL_RACK_SLOTS): 2열 × 4줄, T1 탈지 와이퍼 ~ T8 스프레이, 공구는 결합 플랜지가 위로 오게 칸에 꽂혀 서 있다.
// 칸마다 도킹 컵 + 고리(로봇이 물고 있는 칸은 주황) + 상태등(대기 초록 / 장착 중 어두움) + 이름표 "T번호 이름".
// 여기서는 대차 옆면(+x)에 볼트로 고정한 강판 매거진: 두꺼운 바닥판 + 둘레 벽(위 고무 범퍼) + 아래 삼각 리브 2장 + 사선 지지대.
const CARRIAGE_RACK = true;
const rackGrp = new THREE.Group(); rackGrp.visible = CARRIAGE_RACK; trolley.add(rackGrp);   // 승강 대차에 달려 붐 높이를 따라 오르내림
const rackCopies = {}, rackEmpty = {}, rackCollar = {}, rackLed = {};
const RACK_ORDER = ['09_solvent_wiper', '01_needle_scaler', '02_disc_grinder', '03_power_wire_brush', '04_blasting_nozzle', '05_vacuum_air_nozzle', '06_pressure_fed_stripe_brush', '07_airless_spray_gun'];
const RACK_NAME = { '09_solvent_wiper': '탈지 와이퍼', '01_needle_scaler': '니들', '02_disc_grinder': '그라인더', '03_power_wire_brush': '와이어붓', '04_blasting_nozzle': '블라스트', '05_vacuum_air_nozzle': '진공·에어', '06_pressure_fed_stripe_brush': '스트라이프 롤러', '07_airless_spray_gun': '스프레이', '08_multi_inspector': '만능검사' };
const RACK_DECK = -1.45, RACK_SIDE = 1.26 + (MASTW - 1.6) / 2 + 0.06, RACK_ZC = -0.6;   // 바닥판 윗면(대차 기준), 매거진 안쪽 면 x, 칸 묶음 가운데 z
function padLabel(top, name, size) { const cv = document.createElement('canvas'); cv.width = cv.height = 256; const c = cv.getContext('2d');
  c.fillStyle = '#10161d'; c.fillRect(0, 0, 256, 256); c.strokeStyle = '#4b5563'; c.lineWidth = 6; c.strokeRect(3, 3, 250, 250);
  c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#f59e0b'; c.font = 'bold 86px sans-serif'; c.fillText(top, 128, 92);
  c.fillStyle = '#e2e8f0'; let s = 52; do { c.font = `bold ${s}px sans-serif`; s -= 2 } while (c.measureText(name).width > 220 && s > 18); c.fillText(name, 128, 182);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: t })); m.rotation.x = -PI / 2; return m }
function toolCopy(id, srcIn) { const src = srcIn || toolGroups[id]; if (!src) return null; const V = new V3();
  const g = new THREE.Group(), inner = new THREE.Group(); g.add(inner); const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  src.updateMatrixWorld(true); const inv = new THREE.Matrix4().copy(src.matrixWorld).invert();
  src.traverse(o => { if (!o.isMesh || !o.visible) return; const rel = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
    const m = new THREE.Mesh(o.geometry, o.material); m.matrixAutoUpdate = false; m.matrix.copy(rel); m.castShadow = true; inner.add(m);
    const pa = o.geometry.attributes.position; for (let i = 0; i < pa.count; i += 2) { V.fromBufferAttribute(pa, i).applyMatrix4(rel); const a = [V.x, V.y, V.z]; for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], a[k]); mx[k] = Math.max(mx[k], a[k]) } } });
  inner.position.set(-(mn[0] + mx[0]) / 2, -(mn[1] + mx[1]) / 2, -mn[2]);   // 공구 끝(TCP 쪽)을 원점에
  g.scale.setScalar(ARMK); g.rotation.x = -PI / 2;   // 공구 축(-z)을 아래로: 플랜지가 위, 끝이 칸 바닥
  return { g, dia: Math.max(mx[0] - mn[0], mx[1] - mn[1]) * ARMK, len: (mx[2] - mn[2]) * ARMK } }
const INSP_ORDER = ['CAM-2', 'CAM-3', 'INS-2', 'INS-3', 'INS-4', 'INS-5'];   // 태블릿 REVOLVER_SLOTS 순서
const INSP_NAME = { 'CAM-2': '근접 카메라', 'CAM-3': '3D 레이저', 'INS-2': '조도', 'INS-3': '분진', 'INS-4': '염분', 'INS-5': '도막 두께' };
// 매거진 하나: sx = 대차 옆(+1 공구 / -1 검사), entries = [{id, top, name, c}], 2열 × n줄. 아래 컵 + 위 고리(공구 머리 결합부를 잡음) 2단 고정
function buildMagazine(sx, entries, cupRMax) {
  const steel = M(0x2f3640, .55, .55), deckM = M(0x3a424c, .7, .4), anod = () => M(0x26303d, .48, .62), padM = M(0x111827, .88, .05), bump = M(0x141619, .9, 0), yel = M(SAFETY_YEL, .5, .1);
  const rows = Math.ceil(entries.length / 2), have = entries.filter(t => t.c), dMax = Math.max(...have.map(t => t.c.dia));
  const cupR = Math.min(cupRMax, dMax / 2 + 0.03), px = 2 * cupR + 0.25, pz = 2 * cupR + 0.24, T = 0.16, wallH = Math.min(0.32, 0.04 * ARMK + 0.08), RR = 0.0185 * ARMK + 0.03;   // RR: 위 고리 반지름 = ATC 결합부(Ø37 mm × 팔 배율) + 틈
  const W = 2 * px, Lz = rows * pz, xin = RACK_SIDE + 0.16, X = v => sx * v;   // v = 대차 옆면에서 바깥쪽 거리
  const xc = xin + W / 2, zc = RACK_ZC, xout = xin + W + 0.03;
  RB(W + 0.12, T, Lz + 0.12, 0.03, steel, rackGrp, X(xc), RACK_DECK - T / 2, zc);
  box(W, 0.012, Lz, deckM, rackGrp, X(xc), RACK_DECK + 0.006, zc);
  for (const sz of [-1, 1]) { box(W + 0.12, wallH, 0.06, steel, rackGrp, X(xc), RACK_DECK + wallH / 2, zc + sz * (Lz / 2 + 0.03)); cyl(0.045, W + 0.12, bump, rackGrp, X(xc), RACK_DECK + wallH + 0.02, zc + sz * (Lz / 2 + 0.03), 'x', 14) }
  box(0.056, wallH - 0.006, Lz + 0.108, steel, rackGrp, X(xout - 0.002), RACK_DECK + (wallH - 0.006) / 2, zc);   // 옆벽과 모서리 면이 겹치지 않게 살짝 작게 (깜빡임 방지) cyl(0.045, Lz + 0.12, bump, rackGrp, X(xout), RACK_DECK + wallH + 0.02, zc, 'z', 14);
  box(0.012, 0.035, Lz * 0.96, yel, rackGrp, X(xout + 0.032), RACK_DECK - 0.1, zc);   // 바깥 벽 노란 경고 띠
  RB(0.08, 1.1, Lz + 0.12, 0.02, steel, rackGrp, X(RACK_SIDE + 0.06), RACK_DECK - 0.4, zc);   // 대차 장착판 + 볼트
  const bolts = []; for (let i = 0; i < 2 * rows + 1; i++) for (const y of [-0.15, -0.75]) bolts.push([X(RACK_SIDE + 0.105), RACK_DECK + y, zc - Lz / 2 + 0.1 + i * (Lz - 0.2) / (2 * rows), 0, 0, PI / 2]);
  inst(new THREE.CylinderGeometry(0.03, 0.03, 0.025, 6), mat.steel, bolts, rackGrp);
  for (const dz of [-Lz / 2 + 0.25, Lz / 2 - 0.25]) { const s = new THREE.Shape(); s.moveTo(0, 0); s.lineTo(W - 0.1, 0); s.lineTo(0, -0.95); s.closePath();   // 삼각 리브
    const rib = mesh(new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: false }), steel, rackGrp); rib.scale.x = sx; rib.position.set(X(RACK_SIDE + 0.1), RACK_DECK - T, zc + dz - 0.025) }
  tube(new V3(X(RACK_SIDE + 0.1), RACK_DECK - 0.95, zc), new V3(X(xin + W - 0.1), RACK_DECK - T, zc), 0.04, steel, rackGrp);
  // 칸 (홀수 번째 = 안쪽 열, 짝수 번째 = 바깥 열, 첫 줄이 선체 쪽 +z)
  const slot = i => ({ x: xin + px * ((i % 2) + 0.5), z: zc + Lz / 2 - pz * ((i >> 1) + 0.5) });
  const ringY = t => RACK_DECK + 0.03 + (t.c ? t.c.len : 0.06 * ARMK) - 0.016 * ARMK;   // 위 고리: 공구 머리(ATC 결합부, 모든 공구 공통 지름) 바로 아래
  const yF = Math.max(...entries.map(ringY)) + 0.04;   // 위 틀 높이
  entries.forEach((t, i) => { const { x, z } = slot(i);
    const cup = lathe([[cupR - 0.03, 0], [cupR, 0], [cupR, 0.14], [cupR - 0.03, 0.14]], steel, rackGrp, 40); cup.position.set(X(x), RACK_DECK, z);
    cyl(cupR - 0.035, 0.02, padM, rackGrp, X(x), RACK_DECK + 0.02, z, 'y', 32);
    const cm = anod(); const ring = new THREE.Mesh(new THREE.TorusGeometry(cupR + 0.005, 0.022, 10, 40), cm); ring.rotation.x = PI / 2; ring.position.set(X(x), RACK_DECK + 0.15, z); ring.castShadow = true; rackGrp.add(ring); rackCollar[t.id] = cm;
    const lm = new THREE.MeshBasicMaterial({ color: 0x10b981 }); const led = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 10), lm); led.position.set(X(x + cupR * 0.85), RACK_DECK + 0.04, z + cupR * 0.85); rackGrp.add(led); rackLed[t.id] = lm;
    const lab = padLabel(t.top, t.name, Math.min(0.3, pz - 2 * cupR + 0.05)); lab.position.set(X(x - cupR * 0.55), RACK_DECK + 0.014, z - cupR - (pz - 2 * cupR) / 2 + 0.01); rackGrp.add(lab);
    // 위 고리 (고무 라이너, 사용 중이면 같은 주황 띠) + 위 틀 가로보에서 내려온 걸이
    const ry = ringY(t), rr = Math.min(cupR - 0.02, RR);
    const ru = new THREE.Mesh(new THREE.TorusGeometry(rr, 0.022, 10, 40), steel); ru.rotation.x = PI / 2; ru.position.set(X(x), ry, z); ru.castShadow = true; rackGrp.add(ru);
    const ln = new THREE.Mesh(new THREE.TorusGeometry(rr - 0.024, 0.008, 8, 40), bump); ln.rotation.x = PI / 2; ln.position.set(X(x), ry, z); rackGrp.add(ln);
    const ur = new THREE.Mesh(new THREE.TorusGeometry(rr, 0.012, 8, 40), cm); ur.rotation.x = PI / 2; ur.position.set(X(x), ry + 0.024, z); rackGrp.add(ur);
    box(0.06, yF - ry, 0.06, steel, rackGrp, X(x), (yF + ry) / 2, z + rr + 0.04); box(0.066, 0.06, 0.08, steel, rackGrp, X(x), ry, z + rr + 0.01);
    if (t.c) { t.c.g.position.set(X(x), RACK_DECK + 0.03, z); rackGrp.add(t.c.g); rackCopies[t.id] = t.c.g }
    const er = new THREE.Mesh(new THREE.TorusGeometry(cupR - 0.06, 0.014, 8, 28), new THREE.MeshBasicMaterial({ color: 0xf59e0b })); er.rotation.x = PI / 2; er.position.set(X(x), RACK_DECK + 0.035, z); er.visible = false; rackGrp.add(er); rackEmpty[t.id] = er;
    if (i % 2 === 0) { const n2 = entries[i + 1], cv = document.createElement('canvas'); cv.width = 512; cv.height = 200; const c = cv.getContext('2d');   // 바깥 벽 이름판 (위 = 안쪽 열, 아래 = 바깥 열)
      c.fillStyle = '#10161d'; c.fillRect(0, 0, 512, 200); c.textBaseline = 'middle'; c.textAlign = 'left';
      [[t, 52], [n2, 148]].forEach(([q, y]) => { if (!q) return; c.fillStyle = '#f59e0b'; c.font = 'bold 60px sans-serif'; c.fillText(q.top, 18, y); const w0 = c.measureText(q.top).width + 36;
        c.fillStyle = '#e2e8f0'; let fs = 54; do { c.font = `bold ${fs}px sans-serif`; fs -= 2 } while (c.measureText(q.name).width > 500 - w0 && fs > 22); c.fillText(q.name, w0, y) });
      const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 4;
      const pl = new THREE.Mesh(new THREE.PlaneGeometry(pz - 0.1, (pz - 0.1) * 200 / 512), new THREE.MeshBasicMaterial({ map: tx })); pl.rotation.y = sx * PI / 2; pl.position.set(X(xout + 0.032), RACK_DECK + wallH / 2 + 0.02, z); rackGrp.add(pl) } });
  // 위 틀: 모서리 기둥 연장 + 둘레 각관 + 줄마다 가로보 (걸이가 매달림)
  for (const sxx of [0, 1]) for (const sz of [-1, 1]) { const x = sxx ? xout : xin - 0.03, z = zc + sz * (Lz / 2 + 0.03); RB(0.08, yF - RACK_DECK - wallH, 0.08, 0.015, steel, rackGrp, X(x), (yF + RACK_DECK + wallH) / 2, z) }
  for (const sz of [-1, 1]) RB(W + 0.12, 0.08, 0.08, 0.02, steel, rackGrp, X(xc), yF, zc + sz * (Lz / 2 + 0.03));
  for (const xx of [xin - 0.03, xout]) RB(0.08, 0.08, Lz + 0.14, 0.02, steel, rackGrp, X(xx), yF, zc);
  for (let r = 0; r < rows; r++) { const z = zc + Lz / 2 - pz * (r + 0.5); RB(W + 0.06, 0.07, 0.07, 0.015, steel, rackGrp, X(xc), yF, z + Math.min(cupR - 0.02, RR) + 0.04) } }
function buildRackCopies() {
  if (Object.keys(rackCopies).length) return;
  buildMagazine(1, RACK_ORDER.map((id, i) => ({ id, top: 'T' + (i + 1), name: RACK_NAME[id] || id, c: toolCopy(id) })), 0.26);
  // 반대쪽(-x): 실제 검사 장비 6종 (태블릿 왼쪽 검사 칸과 같은 장비·순서). 모델은 frontend의 RealDeviceModels를 그대로 묶어 씀
  import('./insp_devices.js').then(D => { const multi = D.buildMultiInspectorTool();
    buildMagazine(-1, INSP_ORDER.map(id => ({ id, top: id, name: INSP_NAME[id], c: multi.instruments[id] ? toolCopy(id, multi.instruments[id]) : null })), 0.2); syncRack() })
    .catch(e => console.warn('insp_devices', e));
  syncRack() }
function syncRack() { for (const id of Object.keys(rackCollar)) { const on = id === desiredToolId;
    if (rackCopies[id]) rackCopies[id].visible = !on; if (rackEmpty[id]) rackEmpty[id].visible = on;
    rackCollar[id].color.setHex(on ? 0xf59e0b : 0x26303d); rackCollar[id].emissive.setHex(on ? 0x7a4a05 : 0x000000);
    if (rackLed[id]) rackLed[id].color.setHex(on ? 0x334155 : 0x10b981) } K.req() }
(async () => {
  try { if (ARM_SKIN === 'industrial') buildIndustrialArm(link);   // 건메탈 측판·각형 베이스 산업용 외관 (관절·치수는 SO-101 그대로)
    else { const parts = await (await fetch('robot/so101_parts.json')).json(), geos = {};
    for (const [l, k, xyz, rpy] of VIS) { geos[k] ??= toGeo(parts[k]); const m = mesh(geos[k], k.startsWith('sts') ? mat.armS : mat.armP, link[l]); m.position.set(...xyz); m.rotation.set(rpy[0], rpy[1], rpy[2], 'ZYX') } }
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
          if (tid === '06_pressure_fed_stripe_brush' && mk === 'bristle_tan') continue;   // T7은 붓털 대신 롤러 (태블릿 RollerToolBuilder와 같음)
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
      addUnifiedTools();
      toolsPackLoaded = true;
      applyToolSelection(desiredToolId);
      buildRackCopies();
    }
  } catch (e) { console.warn('end_effectors.json', e) }
  try { REACH = await (await fetch('robot/reach.json')).json() } catch (e) { $('rb-state').textContent = '도달 표를 불러오지 못했어요: ' + e.message }
  const wait = () => { const ts = K.tiles(); if (!ts.length) return setTimeout(wait, 300); buildCoverage(ts); const t = K.selected(); if (t) onSelect(t) }; wait() })();
