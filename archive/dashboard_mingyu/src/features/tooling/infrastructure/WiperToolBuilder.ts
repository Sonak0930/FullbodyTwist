import * as THREE from "three";
import { cylZ, makeDeviceMaterials, rbox } from "./RealDeviceModels";
import type { WiperState } from "../domain/wiperState";

/**
 * 롤식 용제 와이핑 엔드 이펙터 (국부 탈지).
 * 구조 참고: US 6292976 B1 (로봇 끝의 둥근 팁을 펠트 리본이 감아 돌고, 팁 직전에 세정액을 적시며,
 * 구동부가 리본을 당겨 팁에는 늘 새 펠트가 닿는다. 몸통은 스프링으로 눌려 힘이 일정하다).
 * 특허는 공급 롤이 로봇 밖에 있지만, 여기서는 공구 교환식이라 공급·회수 롤을 몸통 양옆에 붙였다.
 *
 *   좌표: 원점 = ATC 결합면, 공구는 -Z로 뻗는다. 닦는 방향 = 공구 +X (새 천 롤이 앞, 쓴 천 롤이 뒤).
 *
 *        [결합 플랜지]
 *     쓴 천 롤 ─┐  몸통  ┌─ 새 천 롤        용제 통(뒤, +Y)
 *              └→ 스프링 ←┘
 *                 끝 패드 (둥근 팁, 리본이 감아 돈다)
 */
export interface WiperToolHandles {
  group: THREE.Group;
  tcpZmm: number;
  textures: THREE.Texture[];
  /** 천·용제 상태를 모델에 반영 (롤 굵기·회전, 용제 높이, 패드 눌림) */
  update(st: WiperState, pressed: boolean): void;
}

const PI = Math.PI;

/** Y축 방향 원기둥 (롤·팁) */
function cylY(r: number, len: number, mat: THREE.Material, seg = 32): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg), mat);
  m.castShadow = true;
  return m;
}

export function buildSolventWiperTool(): WiperToolHandles {
  const M = makeDeviceMaterials();
  const group = new THREE.Group();
  group.name = "solvent_wiper";

  const feltNew = new THREE.MeshStandardMaterial({ color: 0xf1ede2, roughness: 0.95 });
  const feltUsed = new THREE.MeshStandardMaterial({ color: 0x6b5a45, roughness: 0.95 });
  const solventMat = new THREE.MeshPhysicalMaterial({ color: 0x7dd3fc, roughness: 0.15, transmission: 0.5, transparent: true, opacity: 0.7 });
  const springMat = new THREE.MeshStandardMaterial({ color: 0xc9ced6, roughness: 0.3, metalness: 0.9 });

  const RIB_W = 0.018; // 리본 폭 18 mm (특허의 3/4 in ≈ 19 mm)
  const TIP_R = 0.007;
  const TIP_Z = -0.097; // 팁 중심
  const TCP_Z = TIP_Z - TIP_R - 0.0012; // 리본 두께 포함
  const REEL_X = 0.019, REEL_Z = -0.046;
  const CORE_R = 0.0045, REEL_MAX_R = 0.0135;

  // 결합 플랜지 (다른 공구와 같은 규격)
  group.add(cylZ(0.0185, 0.0185, -0.010, 0, M.alu, 48));
  group.add(cylZ(0.0165, 0.0145, -0.024, -0.010, M.anodBlack, 40));

  // 몸통 (가운데 긴 부재) + 리본 구동부
  const body = rbox(0.016, 0.022, 0.044, 0.002, M.anodGrey);
  body.position.set(0, 0, -0.046);
  group.add(body);
  const motor = rbox(0.014, 0.012, 0.02, 0.002, M.polyBlack);
  motor.position.set(-REEL_X, -0.017, REEL_Z);
  group.add(motor);

  // 롤 두 개: 축은 몸통 옆판에서 나온다
  const mkReel = (x: number, mat: THREE.Material) => {
    const reel = new THREE.Group();
    reel.position.set(x, 0, REEL_Z);
    const core = cylY(CORE_R, RIB_W + 0.004, M.steel, 20);
    const flangeA = cylY(REEL_MAX_R + 0.0015, 0.0012, M.clearPoly, 32);
    flangeA.position.y = RIB_W / 2 + 0.0012;
    const flangeB = flangeA.clone();
    flangeB.position.y = -(RIB_W / 2 + 0.0012);
    const wound = cylY(1, RIB_W, mat, 36); // 반지름은 scale로
    const mark = rbox(0.0012, 0.0006, REEL_MAX_R * 1.6, 0.0002, M.anodBlack); // 회전이 보이게 옆판에 표시선
    mark.position.y = RIB_W / 2 + 0.002;
    reel.add(core, flangeA, flangeB, wound, mark);
    group.add(reel);
    return { reel, wound };
  };
  const supply = mkReel(REEL_X, feltNew);
  const takeup = mkReel(-REEL_X, feltUsed);

  // 스프링으로 눌리는 끝 패드 뭉치 (눌리면 위로 들어간다)
  const head = new THREE.Group();
  group.add(head);
  const stem = cylZ(0.004, 0.004, -0.088, -0.066, M.steel, 16);
  head.add(stem);
  for (let i = 0; i < 5; i++) {
    const coil = new THREE.Mesh(new THREE.TorusGeometry(0.0062, 0.0008, 8, 24), springMat);
    coil.position.z = -0.07 - i * 0.0036;
    head.add(coil);
  }
  const shoe = rbox(0.016, RIB_W + 0.004, 0.008, 0.002, M.anodBlack);
  shoe.position.z = -0.089;
  head.add(shoe);
  const tip = cylY(TIP_R, RIB_W, M.rubber, 28);
  tip.position.z = TIP_Z;
  head.add(tip);
  // 팁을 감아 도는 리본 (앞 절반은 새 천, 뒤 절반은 쓴 천)
  const wrapGeo = (from: number, to: number) => new THREE.CylinderGeometry(TIP_R + 0.0012, TIP_R + 0.0012, RIB_W, 20, 1, true, from, to - from);
  const wrapNew = new THREE.Mesh(wrapGeo(PI / 2, PI), feltNew);
  const wrapUsed = new THREE.Mesh(wrapGeo(PI, PI * 1.5), feltUsed);
  for (const w of [wrapNew, wrapUsed]) {
    (w.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
    w.position.z = TIP_Z;
    head.add(w);
  }

  // 롤 → 팁, 팁 → 롤로 가는 리본 직선 구간 (롤 굵기에 따라 매번 다시 맞춘다)
  const mkSpan = (mat: THREE.Material) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(1, RIB_W, 0.001), mat);
    group.add(m);
    return m;
  };
  const spanNew = mkSpan(feltNew);
  const spanUsed = mkSpan(feltUsed);
  const placeSpan = (m: THREE.Mesh, x0: number, z0: number, x1: number, z1: number) => {
    const dx = x1 - x0, dz = z1 - z0;
    m.scale.x = Math.hypot(dx, dz);
    m.position.set((x0 + x1) / 2, 0, (z0 + z1) / 2);
    m.rotation.y = -Math.atan2(dz, dx);
  };

  // 용제 통 (뒤쪽) + 팁 직전으로 가는 공급관
  const tank = cylZ(0.0075, 0.0075, -0.062, -0.03, M.clearPoly, 24);
  tank.position.y = 0.0195;
  const level = cylZ(0.0066, 0.0066, 0, 1, solventMat, 24); // 길이 1 m짜리를 scale.y로 줄여 쓴다 (cylZ는 길이 축이 로컬 Y)
  level.castShadow = false;
  const cap = cylZ(0.008, 0.008, -0.03, -0.027, M.polyBlack, 24);
  cap.position.y = 0.0195;
  const tube = cylZ(0.0012, 0.0012, -0.088, -0.062, M.polyBlack, 8);
  tube.position.set(0.006, 0.014, 0);
  group.add(tank, level, cap, tube);

  const update = (st: WiperState, pressed: boolean) => {
    const left = st.clothTotalMm > 0 ? st.clothMm / st.clothTotalMm : 0;
    // 감긴 굵기: 단면적이 남은 길이에 비례
    const rOf = (frac: number) => Math.sqrt(CORE_R * CORE_R + (REEL_MAX_R * REEL_MAX_R - CORE_R * CORE_R) * Math.max(0, Math.min(1, frac)));
    const rs = rOf(left), rt = rOf(1 - left);
    supply.wound.scale.set(rs, 1, rs);
    takeup.wound.scale.set(rt, 1, rt);
    // 풀린 길이만큼 회전 (보이는 속도가 되도록 평균 반지름 기준)
    supply.reel.rotation.y = st.fedMm / 1000 / 0.009;
    takeup.reel.rotation.y = st.fedMm / 1000 / 0.009;
    const dz = pressed ? 0.003 : 0; // 스프링 눌림 3 mm
    head.position.z = dz;
    placeSpan(spanNew, REEL_X + rs * 0.7, REEL_Z - rs * 0.7, TIP_R + 0.001, TIP_Z + dz);
    placeSpan(spanUsed, -(TIP_R + 0.001), TIP_Z + dz, -(REEL_X + rt * 0.7), REEL_Z - rt * 0.7);
    const lv = Math.max(0.0005, 0.03 * (st.solventTotalMl > 0 ? st.solventMl / st.solventTotalMl : 0));
    level.scale.y = lv;
    level.position.set(0, 0.0195, -0.0615 + lv / 2);
  };

  return { group, tcpZmm: TCP_Z * 1000, textures: Object.values(M.T), update };
}
