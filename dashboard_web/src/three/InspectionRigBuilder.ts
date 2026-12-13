import * as THREE from "three";
import type { RevolverLiveState, RevolverSlotId } from "../types";
import { REVOLVER_SLOTS } from "./toolCatalog";
import {
  REAL_DIMS,
  buildBresleApplicator,
  buildCam2,
  buildDftProbe,
  buildDustTapeHead,
  buildFlirA50,
  buildHmp110,
  buildOakDProW,
  buildRoughnessProbe,
  buildScanControl,
  cylZ,
  makeDeviceMaterials,
  profile20,
  rbox,
  tubeZ,
} from "./RealDeviceModels";

const PI = Math.PI;

/** 리볼버만 SO-101 셀에 맞춰 축소 (대형 팔 헤드에서는 1.0 = 실제 크기) */
export const REVOLVER_SCALE = 0.5;
/** 회전축 기울기: 작업 칸 하나만 정확히 아래를 보고, 나머지는 옆으로 비켜 선다 */
const REVOLVER_TILT = PI / 4;
const HUB_R_MM = 26;

export interface OverheadSensorHandles {
  group: THREE.Group;
  cam1FovMat: THREE.LineBasicMaterial;
  cam4FovMat: THREE.LineBasicMaterial;
  ins1LedMat: THREE.MeshBasicMaterial;
  textures: THREE.Texture[];
}

export interface MultiInspectorHandles {
  group: THREE.Group;
  drum: THREE.Group;
  activeIdx: number;
  targetIdx: number;
  ringSectorMats: THREE.MeshStandardMaterial[];
  laserFanMesh: THREE.Mesh;
  laserFanMat: THREE.MeshBasicMaterial;
  statusLedMat: THREE.MeshBasicMaterial;
  sleeves: Partial<Record<RevolverSlotId, THREE.Object3D>>;
  textures: THREE.Texture[];
  /** 툴 원점 기준 작업점 깊이(mm, 음수). 모든 칸이 같은 작업점을 쓴다 */
  tcpZmm: number;
  live: RevolverLiveState;
}

function makeSensorBadgeSprite(
  text: string,
  borderHex: string,
  textHex: string,
  textures: THREE.Texture[]
): THREE.Sprite {
  const cv = document.createElement("canvas");
  cv.width = 144;
  cv.height = 40;
  const ctx = cv.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "rgba(8, 12, 20, 0.90)";
    ctx.strokeStyle = borderHex;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(3, 3, cv.width - 6, cv.height - 6, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = textHex;
    ctx.font = "bold 20px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, cv.width / 2, cv.height / 2 + 1);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  textures.push(tex);

  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.044, 0.0125, 1);
  return sprite;
}

function frustumLines(apex: THREE.Vector3, hfovDeg: number, vfovDeg: number, planeZ: number, color: number, opacity: number) {
  const dz = apex.z - planeZ;
  const hx = Math.tan((hfovDeg * PI) / 360) * dz;
  const hy = Math.tan((vfovDeg * PI) / 360) * dz;
  const c = [
    new THREE.Vector3(apex.x - hy, apex.y - hx, planeZ),
    new THREE.Vector3(apex.x - hy, apex.y + hx, planeZ),
    new THREE.Vector3(apex.x + hy, apex.y + hx, planeZ),
    new THREE.Vector3(apex.x + hy, apex.y - hx, planeZ),
  ];
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < 4; i++) pts.push(apex, c[i], c[i], c[(i + 1) % 4]);
  const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
  return { lines: new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), mat), mat };
}

/* =========================================================================
 * 상부 고정 센서 (원거리, 실제 치수 1:1)
 *   CAM-1 OAK-D Pro W + CAM-4 FLIR A50: 한 브래킷에 나란히, 같은 칸을 동시에 본다
 *   INS-1 Vaisala HMP110: 프레임 오른쪽
 * ========================================================================= */
export function buildOverheadSensorGantry(scx: number, bodyH: number, _workW: number, _workH: number): OverheadSensorHandles {
  const group = new THREE.Group();
  const textures: THREE.Texture[] = [];
  const M = makeDeviceMaterials();
  const mm = (v: number) => v / 1000;

  const camZ = bodyH + 0.38; // 팔꿈치가 먼 모서리(300,200)로 뻗을 때 FLIR 렌즈와 닿지 않게 45 mm 올림
  const halfSpan = 0.258;
  const colH = camZ - bodyH;

  // 20x20 알루미늄 프로파일 문형 프레임 + 바닥 브래킷
  for (const sy of [-1, 1]) {
    const col = profile20(colH, "z", M);
    col.position.set(scx, sy * halfSpan, bodyH + colH / 2);
    const foot = rbox(0.044, 0.03, 0.005, 0.0015, M.anodBlack);
    foot.position.set(scx, sy * halfSpan, bodyH + 0.0025);
    const corner = rbox(0.02, 0.006, 0.02, 0.001, M.anodBlack);
    corner.position.set(scx, sy * (halfSpan - 0.013), camZ - 0.01);
    group.add(col, foot, corner);
  }
  const bar = profile20(halfSpan * 2 + 0.02, "y", M);
  bar.position.set(scx, 0, camZ + 0.01);
  group.add(bar);

  // 공용 센서 브래킷 판 (가로바 아래)
  const plateY0 = -0.075;
  const plateY1 = 0.11;
  const plate = rbox(0.072, plateY1 - plateY0, 0.004, 0.002, M.alu);
  plate.position.set(scx, (plateY0 + plateY1) / 2, camZ - 0.002);
  group.add(plate);
  const under = camZ - 0.004;

  // CAM-1 OAK-D Pro W (앞면이 아래)
  const oak = buildOakDProW(mm, M);
  const cam1Y = -0.022;
  oak.position.set(scx, cam1Y, under - mm(REAL_DIMS.oakD.d) / 2);
  group.add(oak);
  const fov1 = frustumLines(
    new THREE.Vector3(scx, cam1Y, under - mm(REAL_DIMS.oakD.d)),
    REAL_DIMS.oakD.colorHfovDeg,
    REAL_DIMS.oakD.colorVfovDeg,
    bodyH + 0.0004,
    0x38bdf8,
    0.22
  );
  group.add(fov1.lines);

  // CAM-4 FLIR A50 (길이 107 mm를 세로로, 렌즈가 아래)
  const flir = buildFlirA50(mm, M);
  const cam4Y = 0.064;
  flir.position.set(scx, cam4Y, under - mm(REAL_DIMS.flirA50.l) / 2 - mm(6));
  group.add(flir);
  const fov4 = frustumLines(
    new THREE.Vector3(scx, cam4Y, under - mm(REAL_DIMS.flirA50.l) - mm(10)),
    REAL_DIMS.flirA50.hfovDeg,
    REAL_DIMS.flirA50.vfovDeg,
    bodyH + 0.0008,
    0xf59e0b,
    0.16
  );
  group.add(fov4.lines);

  // INS-1 HMP110 (M12 브래킷)
  const hmp = buildHmp110(mm, M);
  hmp.position.set(scx, 0.17, under - mm(2));
  const hmpBracket = rbox(0.03, 0.02, 0.003, 0.001, M.anodBlack);
  hmpBracket.position.set(scx, 0.17, under - 0.008);
  group.add(hmp, hmpBracket);
  const ins1LedMat = new THREE.MeshBasicMaterial({ color: 0x10b981 });
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.0016, 10, 10), ins1LedMat);
  led.position.set(scx + 0.012, 0.17, under - 0.008);
  group.add(led);

  const b1 = makeSensorBadgeSprite("CAM-1", "#38bdf8", "#bae6fd", textures);
  b1.position.set(scx - 0.035, cam1Y, camZ + 0.03);
  const b4 = makeSensorBadgeSprite("CAM-4", "#f59e0b", "#fde68a", textures);
  b4.position.set(scx - 0.035, cam4Y, camZ + 0.03);
  const bi = makeSensorBadgeSprite("INS-1", "#10b981", "#a7f3d0", textures);
  bi.position.set(scx - 0.03, 0.17, camZ + 0.03);
  group.add(b1, b4, bi);

  return { group, cam1FovMat: fov1.mat, cam4FovMat: fov4.mat, ins1LedMat, textures };
}

/* =========================================================================
 * #8 리볼버 검사 헤드 (현미경 대물렌즈 회전판 방식, 6칸)
 *   축을 45° 기울여 작업 칸 하나만 -Z를 보고 나머지는 옆으로 비킨다.
 *   모든 칸의 작업점(접촉점·카메라 초점)이 허브에서 같은 거리 R에 있어 TCP가 변하지 않는다.
 *   칸 배치·색은 toolCatalog의 REVOLVER_SLOTS를 따른다.
 * ========================================================================= */
export function buildMultiInspectorTool(): MultiInspectorHandles {
  const group = new THREE.Group();
  const textures: THREE.Texture[] = [];
  const M = makeDeviceMaterials();
  const S = REVOLVER_SCALE / 1000;
  const mm = (v: number) => v * S;
  const D = REAL_DIMS;

  // 칸별 작업점까지의 길이 (mm, 실제)
  const reach: Record<RevolverSlotId, number> = {
    "CAM-2": D.cam2WorkDist + 18 + 29 + D.basler.l + 10,
    "CAM-3": D.scanControl.standoff + D.scanControl.h + 14,
    "INS-2": D.el224Probe.len,
    "INS-3": D.dustHead.len,
    "INS-4": D.bresle.len,
    "INS-5": D.el456Probe.len,
  };
  const R = Math.max(...Object.values(reach)) + HUB_R_MM + 4;
  const hubZ = -0.048;
  const tcpZmm = hubZ * 1000 - R * REVOLVER_SCALE;

  // ---- ATC 툴 체인저 플랜지 (기존 규격 크기 유지) ----
  group.add(cylZ(0.0185, 0.0185, -0.010, 0, M.alu, 48));
  const oring = new THREE.Mesh(new THREE.TorusGeometry(0.0172, 0.0012, 10, 48), M.rubber);
  oring.position.z = 0.0002;
  group.add(oring);
  const tier = new THREE.Mesh(new THREE.TorusGeometry(0.0186, 0.0016, 10, 48), new THREE.MeshStandardMaterial({ color: 0x06b6d4, roughness: 0.35, metalness: 0.4 }));
  tier.position.z = -0.0085;
  group.add(tier);
  for (let i = 0; i < 3; i++) {
    const a = (i * 2 * PI) / 3;
    const pin = cylZ(0.0012, 0.0012, 0, 0.0018, M.brass, 12);
    pin.position.set(Math.cos(a) * 0.0118, Math.sin(a) * 0.0118, 0);
    group.add(pin);
  }
  group.add(cylZ(0.0165, 0.0145, -0.026, -0.010, M.anodBlack, 40));
  const statusLedMat = new THREE.MeshBasicMaterial({ color: 0x10b981 });
  const status = new THREE.Mesh(new THREE.TorusGeometry(0.0157, 0.0011, 8, 40), statusLedMat);
  status.position.z = -0.018;
  group.add(status);

  // ---- 목 → 기울어진 축 하우징 연결 브래킷 ----
  const link = rbox(0.014, 0.024, Math.abs(hubZ) - 0.022, 0.003, M.anodBlack);
  link.position.set(0, 0, (hubZ - 0.026) / 2 + 0.003);
  group.add(link);

  // ---- 기울어진 회전축 ----
  const pivot = new THREE.Group();
  pivot.position.set(0, 0, hubZ);
  pivot.rotation.y = REVOLVER_TILT;
  group.add(pivot);
  // 고정 베어링 하우징 + 인덱싱 모터(방열 핀) + 위치 센서
  pivot.add(tubeZ(mm(HUB_R_MM * 1.18), mm(10), mm(9), mm(28), M.anodBlack, 48));
  pivot.add(cylZ(mm(HUB_R_MM * 1.18), mm(HUB_R_MM * 1.18), mm(27.5), mm(28.5), M.alu, 48));
  const motor = new THREE.Group();
  motor.position.set(-mm(16), 0, 0);
  motor.add(cylZ(mm(12), mm(12), mm(28), mm(64), M.anodGrey, 32));
  for (let k = 0; k < 6; k++) motor.add(cylZ(mm(13.2), mm(13.2), mm(34 + k * 5), mm(35.5 + k * 5), M.anodBlack, 32));
  motor.add(cylZ(mm(6), mm(6), mm(64), mm(72), M.rubber, 16));
  pivot.add(motor);
  const enc = rbox(mm(10), mm(14), mm(10), mm(1.5), M.polyBlack);
  enc.position.set(mm(HUB_R_MM * 0.9), 0, mm(20));
  pivot.add(enc);

  // ---- 회전 드럼 (가공 알루미늄 6각 허브) ----
  const drum = new THREE.Group();
  pivot.add(drum);
  drum.add(cylZ(mm(HUB_R_MM), mm(HUB_R_MM), -mm(8), mm(9), M.alu, 6));
  drum.add(cylZ(mm(9), mm(9), -mm(10), -mm(8), M.steel, 24)); // 센터 볼트
  const mark = rbox(mm(3), mm(3), mm(17), mm(0.5), new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.4 }));
  mark.position.set(mm(HUB_R_MM), 0, 0);
  drum.add(mark);

  let ringSectorMats: THREE.MeshStandardMaterial[] = [];
  const sleeves: Partial<Record<RevolverSlotId, THREE.Object3D>> = {};
  let laserFanMesh: THREE.Mesh = new THREE.Mesh();
  let laserFanMat = new THREE.MeshBasicMaterial();

  for (const slot of REVOLVER_SLOTS) {
    const yaw = new THREE.Group();
    yaw.rotation.z = (slot.angleDeg * PI) / 180;
    const tilt = new THREE.Group();
    tilt.rotation.y = -REVOLVER_TILT;
    yaw.add(tilt);
    drum.add(yaw);
    // tilt 좌표계: -Z = 칸 방향, 작업점 z = -R(mm), Y = 둘레 방향(장비의 얇은 쪽)
    const tip = -R;
    const root = tip + reach[slot.id];

    // 허브 소켓 + 연장 어댑터 + 고정 칼라 (도브테일 클램프 [추정])
    const socket = cylZ(mm(9), mm(9), mm(root), -mm(HUB_R_MM * 0.55), M.alu, 28);
    socket.name = "hubjoint";
    tilt.add(socket);
    tilt.add(cylZ(mm(12.5), mm(12.5), mm(root), mm(root + 7), M.anodBlack, 28));
    const clamp = rbox(mm(6), mm(4), mm(7), mm(1), M.steel);
    clamp.position.set(mm(12.5), 0, mm(root + 3.5));
    tilt.add(clamp);

    const mount = new THREE.Group(); // 장비 원점 = 작업점, 장비 앞이 -Z
    mount.position.z = mm(tip);
    tilt.add(mount);

    if (slot.id === "CAM-2") {
      const c = buildCam2(mm, M);
      c.group.position.z = mm(D.cam2WorkDist);
      mount.add(c.group);
      ringSectorMats = c.sectorMats;
    } else if (slot.id === "CAM-3") {
      const c = buildScanControl(mm, M);
      c.group.position.set(mm(14), 0, mm(D.scanControl.standoff));
      mount.add(c.group);
      laserFanMat = new THREE.MeshBasicMaterial({ color: 0xff2b2b, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false });
      const ex = c.laserExitX + mm(14);
      const half = mm(13); // 작업점에서 측정 폭 절반 [추정]
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([ex, 0, mm(D.scanControl.standoff), 0, -half, 0, 0, half, 0]), 3));
      laserFanMesh = new THREE.Mesh(geo, laserFanMat);
      laserFanMesh.visible = false;
      const line = new THREE.Mesh(new THREE.BoxGeometry(mm(0.6), half * 2, mm(0.2)), new THREE.MeshBasicMaterial({ color: 0xff3b3b }));
      laserFanMesh.add(line);
      mount.add(laserFanMesh);
    } else if (slot.id === "INS-2") {
      const p = buildRoughnessProbe(mm, M);
      mount.add(p.group);
      sleeves["INS-2"] = p.sleeve;
    } else if (slot.id === "INS-3") {
      const p = buildDustTapeHead(mm, M);
      mount.add(p.group);
      sleeves["INS-3"] = p.sleeve;
    } else if (slot.id === "INS-4") {
      const p = buildBresleApplicator(mm, M);
      mount.add(p.group);
      sleeves["INS-4"] = p.sleeve;
    } else if (slot.id === "INS-5") {
      const p = buildDftProbe(mm, M);
      mount.add(p.group);
      sleeves["INS-5"] = p.sleeve;
    }

    const badge = makeSensorBadgeSprite(slot.id, slot.colorHex, "#e2e8f0", textures);
    badge.scale.multiplyScalar(0.62);
    badge.position.set(-mm(20), 0, mm(root + 4));
    tilt.add(badge);
  }

  const first = REVOLVER_SLOTS[0];
  return {
    group,
    drum,
    activeIdx: 0,
    targetIdx: 0,
    ringSectorMats,
    laserFanMesh,
    laserFanMat,
    statusLedMat,
    sleeves,
    textures,
    tcpZmm,
    live: {
      activeSlot: first.id,
      targetSlot: first.id,
      angleDeg: 0,
      rotating: false,
      pushStrokeMm: 0,
      lastSwitchSec: 0,
      totalSwitchSec: 0,
      tcpOffsetMm: [0, 0, tcpZmm],
      decisionReason: first.decisionHint,
    },
  };
}

/** 칸 선택 (판단 근거 문장은 REVOLVER_SLOTS의 decisionHint) */
export function selectRevolverSlot(h: MultiInspectorHandles, id: RevolverSlotId, reason?: string): void {
  const idx = REVOLVER_SLOTS.findIndex((s) => s.id === id);
  if (idx < 0 || idx === h.targetIdx) return;
  h.targetIdx = idx;
  h.live.targetSlot = id;
  h.live.decisionReason = reason ?? REVOLVER_SLOTS[idx].decisionHint;
}

/**
 * 매 프레임 갱신. 드럼은 ±180° 안에서 가까운 쪽으로만 돈다(케이블 되감기).
 * 한 칸(60°) 전환 시간은 REVOLVER_SLOTS[].switchCostSec 를 따른다.
 */
export function updateRevolver(h: MultiInspectorHandles, dt: number, now: number, active: boolean, touching: boolean): void {
  const slot = REVOLVER_SLOTS[h.targetIdx];
  let target = -(slot.angleDeg * PI) / 180;
  target = Math.atan2(Math.sin(target), Math.cos(target));
  const cur = h.drum.rotation.z;
  const speed = PI / 3 / Math.max(0.2, slot.switchCostSec); // rad/s
  const diff = target - cur;
  h.drum.rotation.z = cur + Math.sign(diff) * Math.min(Math.abs(diff), speed * dt);
  const rotating = Math.abs(target - h.drum.rotation.z) > 0.005;
  if (rotating) {
    h.live.lastSwitchSec += dt;
  } else if (h.activeIdx !== h.targetIdx) {
    h.live.totalSwitchSec += h.live.lastSwitchSec;
    h.activeIdx = h.targetIdx;
    h.live.activeSlot = REVOLVER_SLOTS[h.activeIdx].id;
    h.live.lastSwitchSec = 0;
  }
  h.live.rotating = rotating;
  h.live.angleDeg = (-h.drum.rotation.z * 180) / PI;

  const st = REVOLVER_SLOTS[h.activeIdx];
  h.statusLedMat.color.setHex(!active ? 0x10b981 : rotating ? 0xf59e0b : touching ? 0x22d3ee : 0x38bdf8);

  const mode = Math.floor(now / 900) % 4;
  h.ringSectorMats.forEach((m, k) => {
    m.emissiveIntensity = active && !rotating && st.id === "CAM-2" ? (k === mode ? 2.2 : 0.1) : 0.08;
  });
  h.laserFanMesh.visible = active && !rotating && st.id === "CAM-3";
  if (h.laserFanMesh.visible) h.laserFanMat.opacity = 0.28 + 0.1 * Math.sin(now * 0.02);

  let push = 0;
  for (const [id, sl] of Object.entries(h.sleeves)) {
    const pressed = active && touching && !rotating && id === st.id;
    const strokeMm = pressed ? Math.min(st.pushStrokeMm, 4) : 0; // 슬리브 눌림 (장면에선 최대 4 mm)
    const targetZ = strokeMm * REVOLVER_SCALE * 0.001;
    if (sl) {
      sl.position.z += (targetZ - sl.position.z) * Math.min(1, dt * 12);
      if (id === st.id) push = sl.position.z / (REVOLVER_SCALE * 0.001);
    }
  }
  h.live.pushStrokeMm = push;
  h.live.tcpOffsetMm = [0, 0, h.tcpZmm];
}
