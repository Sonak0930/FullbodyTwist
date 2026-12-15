// 자동 생성: dashboard_mingyu/src/features/robot/infrastructure/IndustrialArmBuilder.ts를 esbuild로 묶음 (npx esbuild <그 파일> --bundle --format=esm --external:three). 직접 고치지 말 것
// src/features/robot/infrastructure/IndustrialArmBuilder.ts
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
function createIndustrialArmMaterials() {
  const M = (color, roughness, metalness, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
  return {
    shell: M(5593438, 0.42, 0.55),
    // 무광 건메탈 (아노다이징 알루미늄 커버)
    plate: M(4935508, 0.36, 0.62),
    // 측판: 셸보다 살짝 짙고 반사가 있음
    core: M(1776928, 0.55, 0.3),
    // 블랙 내부 빔·창
    cap: M(2764081, 0.4, 0.5),
    // 관절 캡
    bolt: M(10988979, 0.28, 0.9),
    // 스테인리스 볼트
    base: M(3816769, 0.5, 0.45),
    // 베이스 받침
    vent: M(1184533, 0.7, 0.2),
    // 방열 핀
    led: M(988970, 0.3, 0, { emissive: 3718648, emissiveIntensity: 1.4 })
  };
}
var PI = Math.PI;
function shadowed(o) {
  o.traverse((c) => {
    if (c.isMesh) {
      c.castShadow = true;
      c.receiveShadow = true;
    }
  });
  return o;
}
function rbox(w, h, d, r, mat) {
  const rr = Math.min(r, w / 2 - 1e-5, h / 2 - 1e-5, d / 2 - 1e-5);
  return new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, rr), mat);
}
function zcyl(r, h, mat, seg = 40, r2 = r) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r2, r, h, seg), mat);
  m.rotation.x = PI / 2;
  return m;
}
function taperedStadium(a, ra, b, rb) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const d = Math.hypot(dx, dy);
  const th = Math.atan2(dy, dx);
  const phi = Math.acos(THREE.MathUtils.clamp((ra - rb) / d, -1, 1));
  const s = new THREE.Shape();
  s.moveTo(a[0] + ra * Math.cos(th + phi), a[1] + ra * Math.sin(th + phi));
  s.lineTo(b[0] + rb * Math.cos(th + phi), b[1] + rb * Math.sin(th + phi));
  s.absarc(b[0], b[1], rb, th + phi, th - phi, true);
  s.lineTo(a[0] + ra * Math.cos(th - phi), a[1] + ra * Math.sin(th - phi));
  s.absarc(a[0], a[1], ra, th - phi, th + phi - 2 * PI, true);
  return s;
}
function plate(shape, z0, t, mat) {
  const bev = Math.min(7e-4, t * 0.2);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: t - 2 * bev,
    bevelEnabled: true,
    bevelThickness: bev,
    bevelSize: bev,
    bevelSegments: 2,
    curveSegments: 40
  });
  g.translate(0, 0, z0 + bev);
  return new THREE.Mesh(g, mat);
}
function jointCap(parent, mats, x, y, zFace, outward, r) {
  const h = r * 0.22;
  const cap = zcyl(r, h, mats.cap, 40);
  cap.position.set(x, y, zFace + outward * h / 2);
  parent.add(cap);
  const bolt = zcyl(r * 0.28, h * 0.9, mats.bolt, 6);
  bolt.position.set(x, y, zFace + outward * (h + h * 0.45));
  parent.add(bolt);
  const nb = 6;
  for (let i = 0; i < nb; i++) {
    const a = i / nb * 2 * PI + PI / nb;
    const s = zcyl(r * 0.075, h * 0.5, mats.bolt, 10);
    s.position.set(x + Math.cos(a) * r * 0.68, y + Math.sin(a) * r * 0.68, zFace + outward * (h + h * 0.25));
    parent.add(s);
  }
}
function armLink(parent, mats, a, b, zc, o) {
  const shape = taperedStadium(a, o.ra, b, o.rb);
  const g = new THREE.Group();
  g.add(plate(shape, zc + o.halfGap, o.t, mats.plate));
  g.add(plate(shape, zc - o.halfGap - o.t, o.t, mats.plate));
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const d = Math.hypot(dx, dy);
  const ux = dx / d;
  const uy = dy / d;
  const len = d - o.coreInsetA - o.coreInsetB;
  if (len > 4e-3) {
    const core = rbox(len, o.coreW, 2 * o.coreHalf, Math.min(3e-3, o.coreW * 0.2), mats.core);
    const mid = o.coreInsetA + len / 2;
    core.position.set(a[0] + ux * mid, a[1] + uy * mid, zc);
    core.rotation.z = Math.atan2(dy, dx);
    g.add(core);
  }
  for (const [p, r] of [[a, o.ra], [b, o.rb]]) {
    const boss = zcyl(r * 0.55, 2 * o.halfGap, mats.core, 32);
    boss.position.set(p[0], p[1], zc);
    g.add(boss);
  }
  jointCap(g, mats, a[0], a[1], zc + o.halfGap + o.t, 1, o.ra * 0.78);
  jointCap(g, mats, a[0], a[1], zc - o.halfGap - o.t, -1, o.ra * 0.78);
  jointCap(g, mats, b[0], b[1], zc + o.halfGap + o.t, 1, o.rb * 0.78);
  jointCap(g, mats, b[0], b[1], zc - o.halfGap - o.t, -1, o.rb * 0.78);
  parent.add(g);
}
function fins(parent, mat, n, pitch, fw, fh, fd) {
  const g = new THREE.Group();
  for (let i = 0; i < n; i++) {
    const f = new THREE.Mesh(new THREE.BoxGeometry(fw, fh, fd), mat);
    f.position.x = (i - (n - 1) / 2) * pitch;
    g.add(f);
  }
  parent.add(g);
  return g;
}
function buildIndustrialArm(links, mats = createIndustrialArmMaterials()) {
  const groups = [];
  const mk = (parent) => {
    const g = new THREE.Group();
    g.name = "industrial_arm_shell";
    parent.add(g);
    groups.push(g);
    return g;
  };
  {
    const g = mk(links.base);
    const cx = 0.0388;
    const ped = rbox(0.084, 0.092, 0.024, 6e-3, mats.base);
    ped.position.set(cx - 4e-3, 0, 0.012);
    g.add(ped);
    const lip = rbox(0.078, 0.086, 4e-3, 2e-3, mats.core);
    lip.position.set(cx - 4e-3, 0, 0.0255);
    g.add(lip);
    const drum = zcyl(0.031, 0.034, mats.shell, 56, 0.029);
    drum.position.set(cx, 0, 0.0265 + 0.017);
    g.add(drum);
    const ring = zcyl(0.0325, 35e-4, mats.core, 56);
    ring.position.set(cx, 0, 0.0285);
    g.add(ring);
    const top = zcyl(0.0305, 2e-3, mats.cap, 56);
    top.position.set(cx, 0, 0.0612);
    g.add(top);
    for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const b = zcyl(32e-4, 16e-4, mats.bolt, 6);
      b.position.set(cx - 4e-3 + sx * 0.034, sy * 0.038, 0.0248);
      g.add(b);
    }
    const led = zcyl(28e-4, 12e-4, mats.led, 20);
    led.position.set(cx - 4e-3 - 0.034, 0, 0.0253);
    g.add(led);
  }
  {
    const g = mk(links.shoulder);
    const ax = -0.0304;
    const az = -0.0542;
    const body = rbox(0.06, 0.042, 0.062, 8e-3, mats.shell);
    body.position.set(-0.024, 0, -0.033);
    g.add(body);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.042, 48), mats.shell);
    cap.position.set(ax, 0, az);
    g.add(cap);
    const win = rbox(4e-3, 0.03, 0.034, 15e-4, mats.core);
    win.position.set(65e-4, 0, -0.03);
    g.add(win);
    const pack = rbox(0.022, 0.05, 0.05, 4e-3, mats.shell);
    pack.position.set(-0.062, 0, -0.034);
    g.add(pack);
    const fg = fins(g, mats.vent, 7, 55e-4, 22e-4, 0.04, 55e-4);
    fg.rotation.y = PI / 2;
    fg.position.set(-0.0745, 0, -0.034);
    const packFace = rbox(2e-3, 0.044, 0.044, 1e-3, mats.core);
    packFace.position.set(-0.0728, 0, -0.034);
    g.add(packFace);
    const neck = zcyl(0.029, 6e-3, mats.core, 48);
    neck.position.set(0, 0, -3e-3);
    g.add(neck);
  }
  armLink(mk(links.upper_arm), mats, [0, 0], [-0.11257, -0.028], 0.0182, {
    ra: 0.024,
    rb: 0.019,
    halfGap: 0.0225,
    t: 45e-4,
    coreHalf: 0.0175,
    coreW: 0.026,
    coreInsetA: 0.03,
    coreInsetB: 0.03
  });
  armLink(mk(links.lower_arm), mats, [0, 0], [-0.1349, 52e-4], 0.018, {
    ra: 0.0175,
    rb: 0.0145,
    halfGap: 0.0165,
    t: 38e-4,
    coreHalf: 0.0125,
    coreW: 0.02,
    coreInsetA: 0.022,
    coreInsetB: 0.02
  });
  {
    const g = mk(links.wrist);
    const zc = 0.0181;
    const hub = zcyl(0.0135, 0.031, mats.shell, 40);
    hub.position.set(0, 0, zc);
    g.add(hub);
    const body = rbox(0.03, 0.05, 0.031, 6e-3, mats.shell);
    body.position.set(0, -0.027, zc);
    g.add(body);
    const band = rbox(0.031, 8e-3, 0.032, 2e-3, mats.core);
    band.position.set(0, -0.036, zc);
    g.add(band);
    const fl = new THREE.Mesh(new THREE.CylinderGeometry(0.0145, 0.0155, 6e-3, 48), mats.cap);
    fl.position.set(0, -0.0548, zc);
    g.add(fl);
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * 2 * PI;
      const b = new THREE.Mesh(new THREE.CylinderGeometry(11e-4, 11e-4, 16e-4, 8), mats.bolt);
      b.position.set(Math.cos(a) * 0.0105, -0.0582, zc + Math.sin(a) * 0.0105);
      g.add(b);
    }
  }
  for (const g of groups) shadowed(g);
  return groups;
}
export {
  buildIndustrialArm,
  createIndustrialArmMaterials
};
