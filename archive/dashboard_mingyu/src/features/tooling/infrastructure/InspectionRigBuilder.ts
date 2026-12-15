import * as THREE from "three";
import type { RevolverLiveState, RevolverSlotId } from "../../robot/domain/types";
import { REVOLVER_SLOTS } from "../domain/toolCatalog";
import { MOUNT_FOOT_GAP, MOUNT_PLATE_T } from "../../robot/infrastructure/MountFixtureBuilder";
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
  rbox,

} from "./RealDeviceModels";

const PI = Math.PI;

/** 리볼버만 SO-101 셀에 맞춰 축소 (대형 팔 헤드에서는 1.0 = 실제 크기) */
export const REVOLVER_SCALE = 0.5;
const HUB_R_MM = 26;

export interface OverheadSensorHandles {
  group: THREE.Group;
  cam1FovMat: THREE.LineBasicMaterial;
  cam4FovMat: THREE.LineBasicMaterial;
  ins1LedMat: THREE.MeshBasicMaterial;
  textures: THREE.Texture[];
}

export interface MultiInspectorHandles {
  /** 손목에 다는 빈 그릇: 지금 쓰는 장비 하나만 여기에 들어온다 */
  group: THREE.Group;
  drum: THREE.Group;
  /** 장비별 개별 공구 (플랜지 포함). 안 쓰는 것은 각자 수납 칸에 있다 */
  instruments: Record<RevolverSlotId, THREE.Group>;
  /** 장비를 바꿔 끼우는 중 (장면이 설정) */
  switching: boolean;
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

/* =========================================================================
 * 상부 고정 센서 (원거리, 실제 치수 1:1)
 *   CAM-1 OAK-D Pro W(화면 가운데 위) + CAM-4 FLIR A50(그 뒤, 살짝 기울임): 둘 다 화면의 작업영역(작업판)을 본다
 *   INS-1 Vaisala HMP110: 프레임 오른쪽
 * ========================================================================= */
export function buildOverheadSensorGantry(scx: number, bodyH: number, workW: number, workH: number): OverheadSensorHandles {
  const group = new THREE.Group();
  const textures: THREE.Texture[] = [];
  const M = makeDeviceMaterials();
  const mm = (v: number) => v / 1000;

  const camZ = bodyH + 0.335;

  // (지지대는 그리지 않는다: 문형 프레임·가로바·브래킷 판 없이 센서 본체만 제 위치에 띄운다)
  const under = camZ - 0.004;

  // 두 카메라가 비추는 곳: 태블릿 전체가 아니라 화면에 표시된 작업영역 (300 × 200 mm 작업판, 가운데 = (scx, 0))
  const scrHalfX = workH / 2000, scrHalfY = workW / 2000;
  const plateTop = bodyH + 0.004; // 작업판은 화면 위로 4 mm 올라와 있다
  const screenFov = (apex: THREE.Vector3, inset: number, planeZ: number, color: number, opacity: number) => {
    const hx = scrHalfX - inset, hy = scrHalfY - inset;
    const c = [
      new THREE.Vector3(scx - hx, -hy, planeZ),
      new THREE.Vector3(scx - hx, hy, planeZ),
      new THREE.Vector3(scx + hx, hy, planeZ),
      new THREE.Vector3(scx + hx, -hy, planeZ),
    ];
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < 4; i++) pts.push(apex, c[i], c[i], c[(i + 1) % 4]);
    const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
    return { lines: new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), mat), mat };
  };

  // CAM-1 OAK-D Pro W: 화면 한가운데 위, 앞면이 똑바로 아래
  const oak = buildOakDProW(mm, M);
  const lensZ = under - mm(REAL_DIMS.oakD.d); // 두 카메라의 렌즈면 높이
  oak.position.set(scx, 0, under - mm(REAL_DIMS.oakD.d) / 2);
  group.add(oak);
  const fov1 = screenFov(new THREE.Vector3(scx, 0, lensZ), 0, plateTop + 0.0004, 0x38bdf8, 0.22);
  group.add(fov1.lines);

  // CAM-4 FLIR A50: OAK-D 바로 뒤(화면 세로 방향, 로봇 반대쪽)에 세로로 나란히.
  // 렌즈가 화면 가운데를 보도록 살짝 기울인다 (렌즈면 높이는 OAK-D와 같음)
  const flir = buildFlirA50(mm, M);
  const cam4X = scx + 0.075;
  const flirTilt = Math.atan2(cam4X - scx, lensZ - plateTop);
  const lensToCenter = mm(REAL_DIMS.flirA50.l) / 2 + mm(4);
  flir.rotation.y = flirTilt;
  flir.position.set(cam4X + Math.sin(flirTilt) * lensToCenter, 0, lensZ + Math.cos(flirTilt) * lensToCenter);
  group.add(flir);
  const fov4 = screenFov(new THREE.Vector3(cam4X, 0, lensZ), 0.003, plateTop + 0.0008, 0xf59e0b, 0.16);
  group.add(fov4.lines);

  // INS-1 HMP110 (M12 브래킷)
  const hmp = buildHmp110(mm, M);
  // 온습도 센서는 공중에 매달지 않고 로봇팔 받침 옆에 세워 둔다 (감지 끝이 위, 커넥터가 아래)
  // 자리: 초록 받침판 바로 옆 책상 위 (판 가장자리 y = 95 mm에서 20 mm 바깥). 책상면은 판 윗면보다 아래(deskZ)
  const deskZ = -(MOUNT_PLATE_T + MOUNT_FOOT_GAP);
  const hmpX = -0.02, hmpY = 0.115, standH = 0.005;
  const hmpBaseZ = deskZ + standH + 0.016; // 커넥터(약 14 mm)가 받침 위에 서도록
  hmp.rotation.x = PI;
  hmp.position.set(hmpX, hmpY, hmpBaseZ);
  const hmpStand = cylZ(0.011, 0.013, deskZ, deskZ + standH, M.anodBlack, 24); // 책상면 위 0 ~ 5 mm
  hmpStand.position.x = hmpX;
  hmpStand.position.y = hmpY;
  group.add(hmp, hmpStand);
  const ins1LedMat = new THREE.MeshBasicMaterial({ color: 0x10b981 });
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.0016, 10, 10), ins1LedMat);
  led.position.set(hmpX + 0.014, hmpY, deskZ + standH + 0.001);
  group.add(led);

  const b1 = makeSensorBadgeSprite("CAM-1", "#38bdf8", "#bae6fd", textures);
  b1.position.set(scx - 0.035, 0, camZ + 0.03);
  const b4 = makeSensorBadgeSprite("CAM-4", "#f59e0b", "#fde68a", textures);
  b4.position.set(cam4X + 0.05, 0, lensZ + mm(REAL_DIMS.flirA50.l) + 0.03);
  const bi = makeSensorBadgeSprite("INS-1", "#10b981", "#a7f3d0", textures);
  bi.position.set(hmpX, hmpY, hmpBaseZ + mm(REAL_DIMS.hmp110.len) + 0.03);
  group.add(b1, b4, bi);

  return { group, cam1FovMat: fov1.mat, cam4FovMat: fov4.mat, ins1LedMat, textures };
}

/* =========================================================================
 * 검사기 리볼버 검사 헤드 (현미경 대물렌즈 회전판 방식, 6칸)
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
  // 어댑터 윗면(-HUB_R_MM*0.55)이 플랜지 목 아래(-26 mm)에 닿는 높이
  const hubZ = -0.026 + mm(HUB_R_MM * 0.55);
  const tcpZmm = hubZ * 1000 - R * REVOLVER_SCALE;

  // 장비마다 따로 쓰는 공구: ATC 플랜지 + 목 + 곧은 어댑터 + 장비 하나 (아래를 봄).
  // 어댑터 길이를 장비마다 달리해 작업점(TCP)이 모두 같은 깊이에 오게 한다.
  const statusLedMat = new THREE.MeshBasicMaterial({ color: 0x10b981 });
  const tierMat = new THREE.MeshStandardMaterial({ color: 0x06b6d4, roughness: 0.35, metalness: 0.4 });
  const makeFlange = (): THREE.Group => {
    const g = new THREE.Group();
    g.add(cylZ(0.0185, 0.0185, -0.010, 0, M.alu, 48));
    const oring = new THREE.Mesh(new THREE.TorusGeometry(0.0172, 0.0012, 10, 48), M.rubber);
    oring.position.z = 0.0002;
    g.add(oring);
    const tier = new THREE.Mesh(new THREE.TorusGeometry(0.0186, 0.0016, 10, 48), tierMat);
    tier.position.z = -0.0085;
    g.add(tier);
    for (let i = 0; i < 3; i++) {
      const a = (i * 2 * PI) / 3;
      const pin = cylZ(0.0012, 0.0012, 0, 0.0018, M.brass, 12);
      pin.position.set(Math.cos(a) * 0.0118, Math.sin(a) * 0.0118, 0);
      g.add(pin);
    }
    g.add(cylZ(0.0165, 0.0145, -0.026, -0.010, M.anodBlack, 40));
    const status = new THREE.Mesh(new THREE.TorusGeometry(0.0157, 0.0011, 8, 40), statusLedMat);
    status.position.z = -0.018;
    g.add(status);
    return g;
  };
  const drum = new THREE.Group(); // (예전 회전 드럼 자리. 지금은 비어 있음)
  const instruments = {} as Record<RevolverSlotId, THREE.Group>;

  let ringSectorMats: THREE.MeshStandardMaterial[] = [];
  const sleeves: Partial<Record<RevolverSlotId, THREE.Object3D>> = {};
  let laserFanMesh: THREE.Mesh = new THREE.Mesh();
  let laserFanMat = new THREE.MeshBasicMaterial();

  for (const slot of REVOLVER_SLOTS) {
    const inst = makeFlange();
    instruments[slot.id] = inst;
    const tilt = new THREE.Group(); // 장비 좌표계 (아래 = -Z). 작업점이 tcpZ에 오도록 내린다
    tilt.position.z = hubZ;
    inst.add(tilt);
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
    instruments,
    switching: false,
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

/** 매 프레임 갱신 (조명·레이저·눌림 표시와 실시간 상태) */
export function updateRevolver(h: MultiInspectorHandles, dt: number, now: number, active: boolean, touching: boolean): void {
  // 장비는 따로따로라 돌리지 않는다. 바꿔 끼우는 동안(switching)을 예전 '회전 중'처럼 다룬다
  const rotating = h.switching;
  if (rotating) {
    h.live.lastSwitchSec += dt;
  } else if (h.live.lastSwitchSec > 0) {
    h.live.totalSwitchSec += h.live.lastSwitchSec;
    h.live.lastSwitchSec = 0;
  }
  h.live.activeSlot = REVOLVER_SLOTS[h.activeIdx].id;
  h.live.rotating = rotating;
  h.live.angleDeg = 0;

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
