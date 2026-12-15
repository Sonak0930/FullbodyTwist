import * as THREE from "three";

/**
 * 메시 단위 겹침 검사 (OBB 분리축 검사).
 * 각 메시의 지오메트리 경계 상자를 월드 좌표로 옮긴 OBB로 본다.
 * 원통도 상자로 보므로 실제보다 조금 크게 잡힌다 (보수적: 겹침을 놓치지 않는 쪽).
 */
export interface Obb {
  c: THREE.Vector3;
  u: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  e: [number, number, number];
  name: string;
}

const tmpBox = new THREE.Box3();

export function meshObbs(root: THREE.Object3D, tag = "", shrinkMm = 0): Obb[] {
  const out: Obb[] = [];
  root.updateWorldMatrix(true, true);
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.visible || !m.geometry) return;
    // 반투명 시야 표시·레이저 면·스프라이트는 실물이 아니므로 제외
    const mat = m.material as THREE.Material;
    if (mat && (mat as THREE.MeshBasicMaterial).transparent && (mat as THREE.MeshBasicMaterial).opacity < 0.6) return;
    if (!isVisibleChain(m)) return;
    m.geometry.computeBoundingBox();
    tmpBox.copy(m.geometry.boundingBox!);
    const ctr = tmpBox.getCenter(new THREE.Vector3());
    const half = tmpBox.getSize(new THREE.Vector3()).multiplyScalar(0.5);
    const mw = m.matrixWorld;
    const c = ctr.clone().applyMatrix4(mw);
    const ax = new THREE.Vector3().setFromMatrixColumn(mw, 0);
    const ay = new THREE.Vector3().setFromMatrixColumn(mw, 1);
    const az = new THREE.Vector3().setFromMatrixColumn(mw, 2);
    const sx = ax.length(), sy = ay.length(), sz = az.length();
    const s = shrinkMm / 1000;
    out.push({
      c,
      u: [ax.normalize(), ay.normalize(), az.normalize()],
      e: [Math.max(0, half.x * sx - s), Math.max(0, half.y * sy - s), Math.max(0, half.z * sz - s)],
      name: `${tag}${m.name || m.parent?.name || m.geometry.type}`,
    });
  });
  return out;
}

function isVisibleChain(o: THREE.Object3D): boolean {
  let p: THREE.Object3D | null = o;
  while (p) {
    if (!p.visible) return false;
    p = p.parent;
  }
  return true;
}

const axesTmp: THREE.Vector3[] = [];
export function obbOverlap(a: Obb, b: Obb): boolean {
  const d = new THREE.Vector3().subVectors(b.c, a.c);
  axesTmp.length = 0;
  for (const v of a.u) axesTmp.push(v);
  for (const v of b.u) axesTmp.push(v);
  for (const p of a.u) for (const q of b.u) {
    const cr = new THREE.Vector3().crossVectors(p, q);
    if (cr.lengthSq() > 1e-10) axesTmp.push(cr.normalize());
  }
  for (const L of axesTmp) {
    const ra = a.e[0] * Math.abs(a.u[0].dot(L)) + a.e[1] * Math.abs(a.u[1].dot(L)) + a.e[2] * Math.abs(a.u[2].dot(L));
    const rb = b.e[0] * Math.abs(b.u[0].dot(L)) + b.e[1] * Math.abs(b.u[1].dot(L)) + b.e[2] * Math.abs(b.u[2].dot(L));
    if (Math.abs(d.dot(L)) > ra + rb) return false;
  }
  return true;
}

export function findOverlaps(a: Obb[], b: Obb[], max = 50): Array<[string, string]> {
  const hits: Array<[string, string]> = [];
  for (const x of a) for (const y of b) {
    if (obbOverlap(x, y)) {
      hits.push([x.name, y.name]);
      if (hits.length >= max) return hits;
    }
  }
  return hits;
}
