import * as THREE from "three";

/**
 * T7 압력식 스트라이프 롤러 (붓 → 롤러 교체).
 *
 * 조선소 스트라이프 코트에 쓰는 압력 공급식 미니 롤러를 본떴다: 위쪽 공급 몸체(STL)는 그대로 두고,
 * 붓털·붓 페룰 대신 분배 블록 + 양쪽 지지 요크 + 속이 빈 공급 축 + 미니 롤러 커버를 단다.
 * 도료는 몸체 호스 → 분배 블록 → 중공 축 → 커버 코어의 구멍으로 나와 커버 안쪽부터 적신다.
 *
 * 치수(모델 mm, 이 툴 모델은 다른 공구와 같은 축척): 커버 폭 35 mm(실물 약 100 mm 미니 롤러에 맞춘 판 자국 폭은
 * toolCatalog의 TOOL_CONTACT_R_PLATE_MM), 커버 지름 20 mm, 축 높이 z = -95 mm → 커버 바닥 = TCP z = -105 mm.
 * 축은 붓 폭 방향과 같은 X축이라, 진행 방향 정렬(broadside yaw) 코드가 그대로 롤러를 굴리는 방향으로 맞춘다.
 *
 * 부품끼리는 맞닿기만 하고 서로 파고들지 않는다 (커버 끝 ±17.5, 끝캡 ±17.5–18.3, 요크 안쪽 면 ±19.8, 구리 압착 링 ±19.6).
 */

const MM = 0.001;
export const ROLLER_AXLE_Z = -0.095;
export const ROLLER_RADIUS = 0.010;
const COVER_HALF = 0.0175;
const CAP_T = 0.0008;
const YOKE_IN = 0.0198; // 페룰 아래 구리 압착 링(|x| ≤ 19.6 mm)과 안 겹치게
const YOKE_T = 0.003;
const BLOCK_BOTTOM = -0.067;

export interface RollerToolHandles {
  /** 축(X) 둘레로 굴러가는 부분: 커버 + 끝캡 */
  spinner: THREE.Group;
  coverMat: THREE.MeshStandardMaterial;
  meshes: THREE.Mesh[];
}

function napTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 64;
  const g = c.getContext("2d")!;
  g.fillStyle = "#eef2f6";
  g.fillRect(0, 0, c.width, c.height);
  let seed = 7;
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // 짧은 털(nap) 뭉침: 흰 도료를 머금은 털이 둘레 방향으로 눕는다
  for (let i = 0; i < 2600; i++) {
    const x = r() * c.width;
    const y = r() * c.height;
    const t = r();
    g.fillStyle = t > 0.6 ? "rgba(255,255,255,0.7)" : t > 0.25 ? "rgba(206,214,224,0.55)" : "rgba(170,182,196,0.45)";
    g.fillRect(x, y, 1 + r() * 1.5, 2 + r() * 3);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 원통을 X축 방향으로 눕힌 지오메트리 */
function cylX(r: number, len: number, seg = 32, open = false): THREE.CylinderGeometry {
  const geo = new THREE.CylinderGeometry(r, r, len, seg, 1, open);
  geo.rotateZ(Math.PI / 2);
  return geo;
}

export function buildStripeRoller(
  grp: THREE.Group,
  mats: { steel: THREE.Material; alu: THREE.Material; dark: THREE.Material; rubber: THREE.Material },
  clip: THREE.Plane
): RollerToolHandles {
  const meshes: THREE.Mesh[] = [];
  const add = (parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, name: string, pos: [number, number, number]) => {
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.position.set(...pos);
    m.castShadow = true;
    parent.add(m);
    meshes.push(m);
    return m;
  };

  // 요크: 분배 블록(기존 페룰 자리, z -67~-47) 아래 가로대 양 끝에서 축까지 내려온다
  const yokeTop = BLOCK_BOTTOM;
  const yokeBot = ROLLER_AXLE_Z - 0.0045;
  const yokeH = yokeTop - yokeBot;
  for (const sx of [-1, 1]) {
    add(grp, new THREE.BoxGeometry(YOKE_T, 0.009, yokeH), mats.steel, "roller_yoke", [sx * (YOKE_IN + YOKE_T / 2), 0, yokeBot + yokeH / 2]);
    // 축 보스 (요크 바깥쪽 너트)
    add(grp, cylX(0.0032, 0.002, 6), mats.alu, "roller_axle_nut", [sx * (YOKE_IN + YOKE_T + 0.001), 0, ROLLER_AXLE_Z]);
  }
  // 중공 공급 축 (요크 사이, 커버 코어 안)
  add(grp, cylX(0.0022, YOKE_IN * 2, 16), mats.alu, "roller_feed_axle", [0, 0, ROLLER_AXLE_Z]);
  // 분배 블록 아래 공급 브리지 (블록 바닥 → 요크 사이 가로대, 커버 위와 떨어짐)
  const bridgeTop = BLOCK_BOTTOM;
  const bridgeBot = ROLLER_AXLE_Z + ROLLER_RADIUS + 0.004;
  add(grp, new THREE.BoxGeometry(YOKE_IN * 2, 0.006, bridgeTop - bridgeBot), mats.dark, "roller_bridge", [0, 0, (bridgeTop + bridgeBot) / 2]);

  // 굴러가는 부분
  const spinner = new THREE.Group();
  spinner.name = "roller_spinner";
  spinner.position.set(0, 0, ROLLER_AXLE_Z);
  grp.add(spinner);

  const nap = napTexture();
  nap.repeat.set(1, 1);
  const coverMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: nap,
    roughness: 0.92,
    metalness: 0,
    bumpMap: nap,
    bumpScale: 0.6,
  });
  add(spinner, cylX(ROLLER_RADIUS, COVER_HALF * 2, 40), coverMat, "roller_cover", [0, 0, 0]);
  for (const sx of [-1, 1]) {
    // 코어 끝캡 (커버보다 약간 작은 플라스틱 원판)
    add(spinner, cylX(ROLLER_RADIUS * 0.72, CAP_T, 28), mats.rubber, "roller_endcap", [sx * (COVER_HALF + CAP_T / 2), 0, 0]);
  }

  for (const m of meshes) {
    const mat = m.material as THREE.Material;
    if (mat === coverMat) mat.clippingPlanes = [clip];
  }
  return { spinner, coverMat, meshes };
}

/** 커버가 바닥을 굴러간 거리만큼 축 둘레로 돌린다. vLocalY: 공구 좌표 Y 방향 속도(m/s) */
export function rollRoller(h: RollerToolHandles, vLocalY: number, dt: number, touching: boolean): void {
  if (!touching) return;
  // 바닥 접점이 미끄러지지 않으려면 ω = -v / r (X축 기준, +Y로 갈 때 바닥 점은 -Y로)
  h.spinner.rotation.x -= (vLocalY * dt) / ROLLER_RADIUS;
}

export const ROLLER_MM = MM;
