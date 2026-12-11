import * as THREE from "three";

/**
 * 실제 제작한 고정 장치 (bessa/output/fusion_geometry.json, final_fabrication 기준)
 *  · 5 mm 아크릴 주판 (Kison KL-600 레이저 가공 외곽선 그대로)
 *  · SO-101 받침이 앉는 낮은 포켓 링 (5T, 안쪽은 SO-101 받침 외곽)
 *  · 태블릿 VESA 75 × 75 체결 (M4 × 12 + 평와셔, 주판 아래에서 조임)
 *  · 뒤 L-클립 2개 (Y = 46), 앞 경사 바이스 2개 (Y = 102), M3 체결
 *  · 24각 널링 높이조절 발 6개 (OD 24, 높이 8.5) + 고무 오링, 바닥에서 주판 아래면까지 13.5 mm (조절 범위 11.5–16)
 * 좌표: 장치 도면은 X = 좌우, Y = 로봇 → 태블릿 방향(mm). 태블릿 앞 가장자리 Y = 130.
 * 클립·바이스 외형 치수는 STL 출력 배치에서 잰 것이 아니라 [추정]이다.
 */
const MAIN_OUTER: Array<[number, number]> = [[-95.0,12.0],[-94.9,10.1],[-94.4,8.3],[-93.7,6.6],[-92.7,4.9],[-91.5,3.5],[-90.1,2.3],[-88.4,1.3],[-86.7,0.6],[-84.9,0.1],[-83.0,-0.0],[83.0,-0.0],[84.9,0.1],[86.7,0.6],[88.4,1.3],[90.1,2.3],[91.5,3.5],[92.7,4.9],[93.7,6.6],[94.4,8.3],[94.9,10.1],[95.0,12.0],[95.0,118.8],[95.0,120.0],[95.2,121.1],[95.4,122.3],[95.7,123.4],[96.1,124.5],[96.6,125.6],[97.2,126.6],[97.9,127.6],[98.6,128.5],[99.4,129.4],[145.6,175.6],[146.4,176.5],[147.1,177.4],[147.8,178.4],[148.4,179.4],[148.9,180.5],[149.3,181.6],[149.6,182.7],[149.8,183.9],[150.0,185.0],[150.0,186.2],[150.0,348.0],[149.9,349.9],[149.4,351.7],[148.7,353.4],[147.7,355.1],[146.5,356.5],[145.1,357.7],[143.4,358.7],[141.7,359.4],[139.9,359.9],[138.0,360.0],[-138.0,360.0],[-139.9,359.9],[-141.7,359.4],[-143.4,358.7],[-145.1,357.7],[-146.5,356.5],[-147.7,355.1],[-148.7,353.4],[-149.4,351.7],[-149.9,349.9],[-150.0,348.0],[-150.0,186.2],[-150.0,185.0],[-149.8,183.9],[-149.6,182.7],[-149.3,181.6],[-148.9,180.5],[-148.4,179.4],[-147.8,178.4],[-147.1,177.4],[-146.4,176.5],[-145.6,175.6],[-99.4,129.4],[-98.6,128.5],[-97.9,127.6],[-97.2,126.6],[-96.6,125.6],[-96.1,124.5],[-95.7,123.4],[-95.4,122.3],[-95.2,121.1],[-95.0,120.0],[-95.0,118.8]];
const POCKET_OUTER: Array<[number, number]> = [[70.0,8.0],[71.6,8.1],[73.1,8.5],[74.5,9.1],[75.9,9.9],[77.1,10.9],[78.1,12.1],[78.9,13.5],[79.5,14.9],[79.9,16.4],[80.0,18.0],[80.0,110.0],[79.9,111.6],[79.5,113.1],[78.9,114.5],[78.1,115.9],[77.1,117.1],[75.9,118.1],[74.5,118.9],[73.1,119.5],[71.6,119.9],[70.0,120.0],[-70.0,120.0],[-71.6,119.9],[-73.1,119.5],[-74.5,118.9],[-75.9,118.1],[-77.1,117.1],[-78.1,115.9],[-78.9,114.5],[-79.5,113.1],[-79.9,111.6],[-80.0,110.0],[-80.0,18.0],[-79.9,16.4],[-79.5,14.9],[-78.9,13.5],[-78.1,12.1],[-77.1,10.9],[-75.9,9.9],[-74.5,9.1],[-73.1,8.5],[-71.6,8.1],[-70.0,8.0]];
const POCKET_INNER: Array<[number, number]> = [[-12.0,19.6],[40.8,19.6],[41.6,19.7],[42.3,20.0],[42.9,20.5],[43.3,21.2],[43.5,21.7],[43.7,22.5],[43.7,35.3],[43.8,36.0],[55.7,56.8],[55.9,57.8],[55.8,66.3],[55.5,67.2],[33.1,106.0],[32.7,106.5],[32.0,107.1],[31.3,107.3],[30.6,107.4],[24.9,107.4],[24.3,107.3],[23.6,107.1],[22.9,106.5],[22.4,106.0],[10.3,84.8],[10.1,83.9],[10.1,64.0],[10.0,63.5],[9.8,62.9],[9.5,62.5],[8.8,62.0],[8.8,56.1],[13.3,50.4],[13.6,49.7],[13.8,48.9],[13.8,48.2],[13.7,47.4],[13.4,46.7],[13.0,46.1],[12.5,45.6],[11.8,45.2],[10.9,44.9],[-10.9,44.9],[-11.8,45.2],[-12.5,45.6],[-13.0,46.1],[-13.4,46.7],[-13.7,47.4],[-13.8,48.2],[-13.8,48.9],[-13.6,49.7],[-13.3,50.4],[-8.8,56.1],[-8.8,62.0],[-9.4,62.4],[-9.7,62.8],[-9.9,63.1],[-10.0,63.5],[-10.1,64.0],[-10.1,84.3],[-10.5,85.3],[-22.4,106.0],[-22.8,106.5],[-23.2,106.8],[-23.6,107.1],[-24.3,107.3],[-24.9,107.4],[-30.6,107.4],[-31.3,107.3],[-31.9,107.1],[-32.5,106.7],[-32.9,106.3],[-55.5,67.2],[-55.8,66.3],[-55.9,65.8],[-55.9,57.8],[-55.7,56.8],[-43.8,36.0],[-43.7,35.3],[-43.7,22.5],[-43.5,21.7],[-43.2,20.9],[-42.9,20.5],[-42.0,19.9],[-41.5,19.7],[-40.8,19.6]];

const VESA_HOLES: Array<[number, number]> = [[-37.5, 254.0], [37.5, 254.0], [-37.5, 329.0], [37.5, 329.0]];
const POCKET_M3: Array<[number, number]> = [[-68, 46], [68, 46], [-68, 102], [68, 102]];
const FEET: Array<[number, number]> = [[-74, 18], [74, 18], [-128, 195], [128, 195], [-128, 340], [128, 340]];
export const MOUNT_PLATE_T = 0.005;
export const MOUNT_FOOT_GAP = 0.0135; // 바닥 ~ 주판 아래면

function shapeOf(pts: Array<[number, number]>, map: (x: number, y: number) => [number, number]): THREE.Shape {
  const s = new THREE.Shape();
  pts.forEach(([x, y], i) => {
    const [u, v] = map(x, y);
    if (i === 0) s.moveTo(u, v);
    else s.lineTo(u, v);
  });
  s.closePath();
  return s;
}

/**
 * @param yNearTablet 시뮬레이터 루트 좌표에서 태블릿 앞 가장자리의 x (m)
 * 반환 그룹의 z = 0 이 주판 윗면(= 태블릿 바닥·로봇 받침 바닥)이다.
 */
export function buildMountFixture(xNearTablet: number): THREE.Group {
  const g = new THREE.Group();
  g.name = "acrylic_mount_fixture";
  // 도면(X, Y mm) → 루트(x 앞, y 좌우, m)
  const map = (X: number, Y: number): [number, number] => [xNearTablet + (Y - 130) / 1000, X / 1000];

  const acrylic = new THREE.MeshPhysicalMaterial({
    color: 0x34c27a,
    roughness: 0.12,
    metalness: 0.0,
    transmission: 0.55,
    thickness: 0.005,
    transparent: true,
    opacity: 0.78,
    clearcoat: 0.6,
  });
  const edge = new THREE.MeshStandardMaterial({ color: 0x1f8f55, roughness: 0.3 });
  const pla = new THREE.MeshStandardMaterial({ color: 0x2b2f36, roughness: 0.7, metalness: 0.0 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x0d0f12, roughness: 0.95 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xb8bec6, roughness: 0.3, metalness: 0.9 });

  // 주판 (윗면 z=0)
  const plateShape = shapeOf(MAIN_OUTER, map);
  for (const [X, Y] of [...VESA_HOLES, ...POCKET_M3]) {
    const [u, v] = map(X, Y);
    const h = new THREE.Path();
    h.absarc(u, v, (X === 37.5 || X === -37.5 ? 4.5 : 3.4) / 2000, 0, Math.PI * 2, true);
    plateShape.holes.push(h);
  }
  const plate = new THREE.Mesh(new THREE.ExtrudeGeometry(plateShape, { depth: MOUNT_PLATE_T, bevelEnabled: false, curveSegments: 12 }), acrylic);
  plate.position.z = -MOUNT_PLATE_T;
  plate.receiveShadow = true;
  plate.castShadow = true;
  g.add(plate);
  // 레이저 절단면 (가장자리가 짙게 보이는 아크릴 특성)
  const rim = new THREE.Mesh(new THREE.ExtrudeGeometry(plateShape, { depth: MOUNT_PLATE_T * 0.15, bevelEnabled: false }), edge);
  rim.position.z = -MOUNT_PLATE_T;
  g.add(rim);

  // 포켓 링 (주판 위 5T)
  const ring = shapeOf(POCKET_OUTER, map);
  const innerS = shapeOf(POCKET_INNER, map);
  ring.holes.push(new THREE.Path(innerS.getPoints()));
  const ringMesh = new THREE.Mesh(new THREE.ExtrudeGeometry(ring, { depth: 0.005, bevelEnabled: false }), acrylic);
  ringMesh.castShadow = true;
  g.add(ringMesh);

  // 클립·바이스 (PLA, M3 볼트) [추정 외형]
  for (const [X, Y] of POCKET_M3) {
    const [u, v] = map(X, Y);
    const back = Y < 70;
    const side = Math.sign(X);
    const grp = new THREE.Group();
    grp.position.set(u, v, 0);
    g.add(grp);
    if (back) {
      // L-클립: 바닥 다리 + 세운 벽(높이 15.5) + 받침 위를 누르는 혀
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.02, 0.005), pla);
      foot.position.set(0, 0, 0.0075);
      const wall = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.005, 0.0155), pla);
      wall.position.set(0, -side * 0.008, 0.01 + 0.00775);
      const lip = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.014, 0.004), pla);
      lip.position.set(0, -side * 0.013, 0.0235);
      grp.add(foot, wall, lip);
    } else {
      // 경사 바이스: 삼각 경사면 블록 + 바깥쪽 조임 볼트
      const tri = new THREE.Shape();
      tri.moveTo(-0.01, 0);
      tri.lineTo(0.01, 0);
      tri.lineTo(0.01, 0.0115);
      tri.lineTo(-0.004, 0.0115);
      tri.closePath();
      const block = new THREE.Mesh(new THREE.ExtrudeGeometry(tri, { depth: 0.018, bevelEnabled: false }), pla);
      block.rotation.set(Math.PI / 2, 0, side > 0 ? Math.PI / 2 : -Math.PI / 2);
      block.position.set(-0.009, 0, 0.005);
      grp.add(block);
      const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.0015, 0.0015, 0.016, 10), steel);
      bolt.rotation.z = Math.PI / 2;
      bolt.position.set(0, side * 0.012, 0.011);
      grp.add(bolt);
    }
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.0028, 0.0028, 0.003, 12), steel);
    head.rotation.x = Math.PI / 2;
    head.position.set(0, 0, back ? 0.0115 : 0.0175);
    grp.add(head);
    for (const m of grp.children) m.castShadow = true;
  }

  // VESA 볼트 머리 (주판 아래, M4 + 와셔)
  for (const [X, Y] of VESA_HOLES) {
    const [u, v] = map(X, Y);
    const w = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.0008, 16), steel);
    w.rotation.x = Math.PI / 2;
    w.position.set(u, v, -MOUNT_PLATE_T - 0.0004);
    const hd = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.0028, 6), steel);
    hd.rotation.x = Math.PI / 2;
    hd.position.set(u, v, -MOUNT_PLATE_T - 0.0022);
    g.add(w, hd);
  }

  // 높이조절 발 6개: M3 스터드 + 고정 너트 + 24각 널링 발 + 고무 오링
  const bottom = -MOUNT_PLATE_T - MOUNT_FOOT_GAP;
  for (const [X, Y] of FEET) {
    const [u, v] = map(X, Y);
    const stud = new THREE.Mesh(new THREE.CylinderGeometry(0.0015, 0.0015, MOUNT_FOOT_GAP, 10), steel);
    stud.rotation.x = Math.PI / 2;
    stud.position.set(u, v, -MOUNT_PLATE_T - MOUNT_FOOT_GAP / 2);
    const nut = new THREE.Mesh(new THREE.CylinderGeometry(0.0032, 0.0032, 0.0024, 6), steel);
    nut.rotation.x = Math.PI / 2;
    nut.position.set(u, v, -MOUNT_PLATE_T - 0.0012);
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.0085, 24), pla);
    foot.rotation.x = Math.PI / 2;
    foot.position.set(u, v, bottom + 0.0006 + 0.00425);
    const oring = new THREE.Mesh(new THREE.TorusGeometry(0.0084, 0.0012, 8, 24), rubber);
    oring.position.set(u, v, bottom + 0.0006);
    for (const m of [stud, nut, foot, oring]) {
      m.castShadow = true;
      g.add(m);
    }
  }
  return g;
}
