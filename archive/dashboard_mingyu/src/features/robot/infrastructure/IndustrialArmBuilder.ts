/**
 * SO-101 팔을 산업용 탁상 로봇 외관으로 감싼다 (출력물 + 서보 노출형 → 무광 건메탈 측판 + 블랙 내부 빔 + 각형 베이스).
 * 관절 위치·축·가동 범위(URDF)는 그대로 두고, 각 링크 좌표계 안에 껍데기만 새로 만든다.
 * 링크 좌표계는 so101_new_calib.urdf 기준: 각 관절 축 = 그 링크의 로컬 z.
 * kcs_sim robot.js는 같은 코드를 esbuild로 묶은 public/kcs_sim/robot/industrial_arm.js를 쓴다.
 */
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

export interface IndustrialArmLinks {
  base: THREE.Object3D;
  shoulder: THREE.Object3D;
  upper_arm: THREE.Object3D;
  lower_arm: THREE.Object3D;
  wrist: THREE.Object3D;
}

export interface IndustrialArmMaterials {
  shell: THREE.MeshStandardMaterial;
  plate: THREE.MeshStandardMaterial;
  core: THREE.MeshStandardMaterial;
  cap: THREE.MeshStandardMaterial;
  bolt: THREE.MeshStandardMaterial;
  base: THREE.MeshStandardMaterial;
  vent: THREE.MeshStandardMaterial;
  led: THREE.MeshStandardMaterial;
}

export function createIndustrialArmMaterials(): IndustrialArmMaterials {
  const M = (color: number, roughness: number, metalness: number, extra: THREE.MeshStandardMaterialParameters = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
  return {
    shell: M(0x55595e, 0.42, 0.55), // 무광 건메탈 (아노다이징 알루미늄 커버)
    plate: M(0x4b4f54, 0.36, 0.62), // 측판: 셸보다 살짝 짙고 반사가 있음
    core: M(0x1b1d20, 0.55, 0.3), // 블랙 내부 빔·창
    cap: M(0x2a2d31, 0.4, 0.5), // 관절 캡
    bolt: M(0xa7adb3, 0.28, 0.9), // 스테인리스 볼트
    base: M(0x3a3d41, 0.5, 0.45), // 베이스 받침
    vent: M(0x121315, 0.7, 0.2), // 방열 핀
    led: M(0x0f172a, 0.3, 0, { emissive: 0x38bdf8, emissiveIntensity: 1.4 }),
  };
}

const PI = Math.PI;
type V2 = [number, number];

function shadowed<T extends THREE.Object3D>(o: T): T {
  o.traverse((c) => {
    if ((c as THREE.Mesh).isMesh) {
      c.castShadow = true;
      c.receiveShadow = true;
    }
  });
  return o;
}

function rbox(w: number, h: number, d: number, r: number, mat: THREE.Material): THREE.Mesh {
  const rr = Math.min(r, w / 2 - 1e-5, h / 2 - 1e-5, d / 2 - 1e-5);
  return new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, rr), mat);
}

/** 축이 z인 원통 */
function zcyl(r: number, h: number, mat: THREE.Material, seg = 40, r2 = r): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r2, r, h, seg), mat);
  m.rotation.x = PI / 2;
  return m;
}

/** 두 원(중심·반지름이 다름)을 감싸는 판 윤곽: 테이퍼진 스타디움 */
function taperedStadium(a: V2, ra: number, b: V2, rb: number): THREE.Shape {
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

/** xy 평면의 판 (z0 ~ z0+t), 모서리 살짝 굴림 */
function plate(shape: THREE.Shape, z0: number, t: number, mat: THREE.Material): THREE.Mesh {
  const bev = Math.min(0.0007, t * 0.2);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: t - 2 * bev,
    bevelEnabled: true,
    bevelThickness: bev,
    bevelSize: bev,
    bevelSegments: 2,
    curveSegments: 40,
  });
  g.translate(0, 0, z0 + bev);
  return new THREE.Mesh(g, mat);
}

/** 관절 캡: 판 바깥 면에 붙는 원판 + 가운데 육각 볼트 + 볼트 원 */
function jointCap(
  parent: THREE.Object3D,
  mats: IndustrialArmMaterials,
  x: number,
  y: number,
  zFace: number,
  outward: 1 | -1,
  r: number
): void {
  const h = r * 0.22;
  const cap = zcyl(r, h, mats.cap, 40);
  cap.position.set(x, y, zFace + (outward * h) / 2);
  parent.add(cap);
  const bolt = zcyl(r * 0.28, h * 0.9, mats.bolt, 6);
  bolt.position.set(x, y, zFace + outward * (h + h * 0.45));
  parent.add(bolt);
  const nb = 6;
  for (let i = 0; i < nb; i++) {
    const a = (i / nb) * 2 * PI + PI / nb;
    const s = zcyl(r * 0.075, h * 0.5, mats.bolt, 10);
    s.position.set(x + Math.cos(a) * r * 0.68, y + Math.sin(a) * r * 0.68, zFace + outward * (h + h * 0.25));
    parent.add(s);
  }
}

/** 두 관절을 잇는 팔: 바깥 측판 2장 + 그 사이 블랙 박스 빔 + 양 끝 관절 캡 */
function armLink(
  parent: THREE.Object3D,
  mats: IndustrialArmMaterials,
  a: V2,
  b: V2,
  zc: number,
  o: { ra: number; rb: number; halfGap: number; t: number; coreHalf: number; coreW: number; coreInsetA: number; coreInsetB: number }
): void {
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
  if (len > 0.004) {
    const core = rbox(len, o.coreW, 2 * o.coreHalf, Math.min(0.003, o.coreW * 0.2), mats.core);
    const mid = o.coreInsetA + len / 2;
    core.position.set(a[0] + ux * mid, a[1] + uy * mid, zc);
    core.rotation.z = Math.atan2(dy, dx);
    g.add(core);
  }
  // 판을 관절에서 받쳐 주는 축 보스 (판 사이)
  for (const [p, r] of [[a, o.ra], [b, o.rb]] as Array<[V2, number]>) {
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

/** 방열 핀 묶음: 상자면 위에 얇은 판을 나란히 */
function fins(parent: THREE.Object3D, mat: THREE.Material, n: number, pitch: number, fw: number, fh: number, fd: number): THREE.Group {
  const g = new THREE.Group();
  for (let i = 0; i < n; i++) {
    const f = new THREE.Mesh(new THREE.BoxGeometry(fw, fh, fd), mat);
    f.position.x = (i - (n - 1) / 2) * pitch;
    g.add(f);
  }
  parent.add(g);
  return g;
}

/**
 * 링크 그룹마다 껍데기를 단다. 돌려준 그룹들을 지우면 원래대로.
 * 치수(m)는 SO-101 실제 크기 기준 (전체 도달 약 0.32 m).
 */
export function buildIndustrialArm(links: IndustrialArmLinks, mats: IndustrialArmMaterials = createIndustrialArmMaterials()): THREE.Group[] {
  const groups: THREE.Group[] = [];
  const mk = (parent: THREE.Object3D) => {
    const g = new THREE.Group();
    g.name = "industrial_arm_shell";
    parent.add(g);
    groups.push(g);
    return g;
  };

  // ── 베이스 (z 위, 회전축 x=0.0388) ─────────────────────────
  {
    const g = mk(links.base);
    const cx = 0.0388;
    const ped = rbox(0.084, 0.092, 0.024, 0.006, mats.base);
    ped.position.set(cx - 0.004, 0, 0.012);
    g.add(ped);
    const lip = rbox(0.078, 0.086, 0.004, 0.002, mats.core);
    lip.position.set(cx - 0.004, 0, 0.0255);
    g.add(lip);
    const drum = zcyl(0.031, 0.034, mats.shell, 56, 0.029);
    drum.position.set(cx, 0, 0.0265 + 0.017);
    g.add(drum);
    const ring = zcyl(0.0325, 0.0035, mats.core, 56);
    ring.position.set(cx, 0, 0.0285);
    g.add(ring);
    const top = zcyl(0.0305, 0.002, mats.cap, 56);
    top.position.set(cx, 0, 0.0612);
    g.add(top);
    // 모서리 고정 볼트 4개 + 상태 LED
    for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as V2[]) {
      const b = zcyl(0.0032, 0.0016, mats.bolt, 6);
      b.position.set(cx - 0.004 + sx * 0.034, sy * 0.038, 0.0248);
      g.add(b);
    }
    const led = zcyl(0.0028, 0.0012, mats.led, 20);
    led.position.set(cx - 0.004 - 0.034, 0.0, 0.0253);
    g.add(led);
  }

  // ── 어깨 터렛 (로컬 z = 아래, 들기축은 (−0.0304, ·, −0.0542)에서 y 방향) ─────
  {
    const g = mk(links.shoulder);
    const ax = -0.0304;
    const az = -0.0542;
    // 몸통: 들기축 둘레를 둥글게 감싼 직립 하우징
    const body = rbox(0.06, 0.042, 0.062, 0.008, mats.shell);
    body.position.set(-0.024, 0, -0.033);
    g.add(body);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.042, 48), mats.shell);
    cap.position.set(ax, 0, az);
    g.add(cap);
    // 앞·뒤 블랙 창 (레퍼런스의 어두운 인셋 패널)
    const win = rbox(0.004, 0.03, 0.034, 0.0015, mats.core);
    win.position.set(0.0065, 0, -0.03);
    g.add(win);
    // 뒤쪽 모터 팩 + 방열 핀
    const pack = rbox(0.022, 0.05, 0.05, 0.004, mats.shell);
    pack.position.set(-0.062, 0, -0.034);
    g.add(pack);
    const fg = fins(g, mats.vent, 7, 0.0055, 0.0022, 0.04, 0.0055);
    fg.rotation.y = PI / 2;
    fg.position.set(-0.0745, 0, -0.034);
    const packFace = rbox(0.002, 0.044, 0.044, 0.001, mats.core);
    packFace.position.set(-0.0728, 0, -0.034);
    g.add(packFace);
    // 터렛과 베이스 사이 회전 링
    const neck = zcyl(0.029, 0.006, mats.core, 48);
    neck.position.set(0, 0, -0.003);
    g.add(neck);
  }

  // ── 윗팔 (어깨 들기 축 = 로컬 z, 팔꿈치 (−0.11257, −0.028)) ─────
  armLink(mk(links.upper_arm), mats, [0, 0], [-0.11257, -0.028], 0.0182, {
    ra: 0.024,
    rb: 0.019,
    halfGap: 0.0225,
    t: 0.0045,
    coreHalf: 0.0175,
    coreW: 0.026,
    coreInsetA: 0.03,
    coreInsetB: 0.03,
  });

  // ── 아래팔 (팔꿈치 = 로컬 z, 손목 굽힘 (−0.1349, 0.0052)) — 윗팔 측판 안쪽으로 들어감 ─────
  armLink(mk(links.lower_arm), mats, [0, 0], [-0.1349, 0.0052], 0.018, {
    ra: 0.0175,
    rb: 0.0145,
    halfGap: 0.0165,
    t: 0.0038,
    coreHalf: 0.0125,
    coreW: 0.02,
    coreInsetA: 0.022,
    coreInsetB: 0.02,
  });

  // ── 손목 (굽힘축 = 로컬 z, 회전축은 (0, −0.0611, 0.0181)에서 y 방향) ─────
  {
    const g = mk(links.wrist);
    const zc = 0.0181;
    const hub = zcyl(0.0135, 0.031, mats.shell, 40);
    hub.position.set(0, 0, zc);
    g.add(hub);
    const body = rbox(0.03, 0.05, 0.031, 0.006, mats.shell);
    body.position.set(0, -0.027, zc);
    g.add(body);
    const band = rbox(0.031, 0.008, 0.032, 0.002, mats.core);
    band.position.set(0, -0.036, zc);
    g.add(band);
    // 회전축 플랜지 (축 = y)
    const fl = new THREE.Mesh(new THREE.CylinderGeometry(0.0145, 0.0155, 0.006, 48), mats.cap);
    fl.position.set(0, -0.0548, zc);
    g.add(fl);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * 2 * PI;
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.0011, 0.0011, 0.0016, 8), mats.bolt);
      b.position.set(Math.cos(a) * 0.0105, -0.0582, zc + Math.sin(a) * 0.0105);
      g.add(b);
    }
  }

  for (const g of groups) shadowed(g);
  return groups;
}
