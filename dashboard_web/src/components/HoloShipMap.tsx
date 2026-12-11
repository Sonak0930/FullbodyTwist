import { useEffect, useRef } from "react";
import * as THREE from "three";

/**
 * 현재 선박 작업 위치를 글 대신 홀로그램 느낌의 3D 선체 와이어프레임으로 보여준다.
 * 선체 선은 VESSEL LOCATOR와 같은 작업 칸 데이터(kcs_tiles.json)의 칸 모서리로 그린다.
 * 지금 작업 칸은 밝게 깜빡이고, 위로 표시 기둥이 선다.
 */
interface TileRec {
  id: string;
  side: "P" | "S";
  row: number;
  col: number;
  corners: [number, number, number][];
}

let tilesCache: Promise<TileRec[]> | null = null;
function loadTiles(): Promise<TileRec[]> {
  if (!tilesCache) {
    tilesCache = fetch("/kcs_sim/kcs_tiles.json")
      .then((r) => (r.ok ? r.json() : []))
      .then((all: TileRec[]) => all.map(({ id, side, row, col, corners }) => ({ id, side, row, col, corners })))
      .catch(() => []);
  }
  return tilesCache;
}

const CYAN = 0x22d3ee;

export function HoloShipMap({ tileId, label }: { tileId: string; label?: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const tileRef = useRef(tileId);
  const setActiveRef = useRef<((id: string) => void) | null>(null);

  useEffect(() => {
    tileRef.current = tileId;
    setActiveRef.current?.(tileId);
  }, [tileId]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setClearColor(0x000000, 0);
    host.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(30, 2, 1, 2000);
    const ship = new THREE.Group();
    scene.add(ship);

    const lineMat = new THREE.LineBasicMaterial({ color: CYAN, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false });
    const edgeMat = new THREE.LineBasicMaterial({ color: CYAN, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
    const fillMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    const beaconMat = new THREE.LineBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.9 });
    const deckMat = new THREE.LineBasicMaterial({ color: CYAN, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false });
    const disposables: Array<{ dispose(): void }> = [lineMat, edgeMat, fillMat, beaconMat, deckMat];

    const active = new THREE.Mesh(new THREE.BufferGeometry(), fillMat);
    const beacon = new THREE.Line(new THREE.BufferGeometry(), beaconMat);
    const ring = new THREE.Mesh(new THREE.RingGeometry(5, 6.5, 40), fillMat);
    const glowMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending });
    const glow = new THREE.Mesh(new THREE.SphereGeometry(4.5, 20, 14), glowMat);
    disposables.push(glowMat, glow.geometry);
    ship.add(active, beacon, ring, glow);
    disposables.push(ring.geometry);

    let tiles: TileRec[] = [];
    const byId = new Map<string, TileRec>();

    const setActive = (id: string) => {
      const t = byId.get(id);
      if (!t) { active.visible = beacon.visible = ring.visible = glow.visible = false; return; }
      const c = t.corners;
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute([...c[0], ...c[1], ...c[2], ...c[0], ...c[2], ...c[3]], 3));
      active.geometry.dispose();
      active.geometry = g;
      const cx = (c[0][0] + c[2][0]) / 2, cy = (c[0][1] + c[2][1]) / 2, cz = (c[0][2] + c[2][2]) / 2;
      const top = 34;
      beacon.geometry.dispose();
      beacon.geometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(cx, cy, cz), new THREE.Vector3(cx, top, cz)]);
      ring.position.set(cx, top, cz);
      ring.rotation.x = -Math.PI / 2;
      glow.position.set(cx, cy, cz);
      active.visible = beacon.visible = ring.visible = glow.visible = true;
    };
    setActiveRef.current = setActive;

    loadTiles().then((all) => {
      if (disposed || !all.length) return;
      tiles = all;
      for (const t of tiles) byId.set(t.id, t);
      // 칸 격자 (옅게)
      const grid: number[] = [];
      for (const t of tiles) {
        const c = t.corners;
        for (let k = 0; k < 4; k++) grid.push(...c[k], ...c[(k + 1) % 4]);
      }
      const gGeo = new THREE.BufferGeometry();
      gGeo.setAttribute("position", new THREE.Float32BufferAttribute(grid, 3));
      ship.add(new THREE.LineSegments(gGeo, lineMat));
      disposables.push(gGeo);
      // 현측 맨 윗줄(갑판 가장자리)과 맨 아랫줄(용골 쪽)은 진하게
      const maxRow: Record<string, number> = {};
      for (const t of tiles) maxRow[t.side] = Math.max(maxRow[t.side] ?? 0, t.row);
      const edge: number[] = [];
      const deckP: THREE.Vector3[] = [], deckS: THREE.Vector3[] = [];
      for (const t of tiles) {
        const c = t.corners;
        if (t.row === 0) {
          edge.push(...c[0], ...c[1]);
          (t.side === "P" ? deckP : deckS).push(new THREE.Vector3(...c[0]), new THREE.Vector3(...c[1]));
        }
        if (t.row === maxRow[t.side]) edge.push(...c[2], ...c[3]);
      }
      const eGeo = new THREE.BufferGeometry();
      eGeo.setAttribute("position", new THREE.Float32BufferAttribute(edge, 3));
      ship.add(new THREE.LineSegments(eGeo, edgeMat));
      disposables.push(eGeo);
      // 갑판 가로 보 (좌우 현측 갑판선을 길이 방향 10 m마다 잇기)
      const deck: number[] = [];
      const near = (arr: THREE.Vector3[], x: number) => arr.reduce((b, p) => (Math.abs(p.x - x) < Math.abs(b.x - x) ? p : b), arr[0]);
      if (deckP.length && deckS.length) {
        for (let x = -115; x <= 118; x += 10) {
          const a = near(deckP, x), b = near(deckS, x);
          deck.push(a.x, a.y, a.z, b.x, b.y, b.z);
        }
      }
      const dGeo = new THREE.BufferGeometry();
      dGeo.setAttribute("position", new THREE.Float32BufferAttribute(deck, 3));
      ship.add(new THREE.LineSegments(dGeo, deckMat));
      disposables.push(dGeo);
      // 선미 거주구 (KCS 컨테이너선의 선미 상부구조 위치를 단순 상자로)
      const house = new THREE.EdgesGeometry(new THREE.BoxGeometry(14, 16, 26));
      const houseL = new THREE.LineSegments(house, edgeMat);
      houseL.position.set(-98, 23.5 + 8, 0);
      ship.add(houseL);
      disposables.push(house);
      // 갑판 위 컨테이너 줄 (옅게)
      const box = new THREE.EdgesGeometry(new THREE.BoxGeometry(12.2, 7.8, 26));
      disposables.push(box);
      for (let x = -78; x <= 95; x += 13.5) {
        const b = new THREE.LineSegments(box, deckMat);
        b.position.set(x, 23.5 + 3.9, 0);
        ship.add(b);
      }
      setActive(tileRef.current);
    });

    const size = () => {
      const w = host.clientWidth || 260, h = host.clientHeight || 150;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(size);
    ro.observe(host);
    size();

    let raf = 0;
    const t0 = performance.now();
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const t = (performance.now() - t0) / 1000;
      // 천천히 돌되, 작업 칸이 있는 현측이 주로 보이게 앞뒤로 흔든다
      const cur = byId.get(tileRef.current);
      const sideSign = cur?.side === "S" ? 1 : -1;
      const yaw = sideSign * 0.55 + Math.sin(t * 0.25) * 0.6;
      const r = 345;
      camera.position.set(r * Math.sin(yaw) * 0.6, 115, r * Math.cos(yaw) * sideSign);
      camera.lookAt(0, 6, 0);
      const pulse = 0.55 + 0.45 * Math.sin(t * 4);
      fillMat.opacity = 0.35 + 0.55 * pulse;
      ring.scale.setScalar(1 + 0.35 * (1 - pulse));
      glow.scale.setScalar(0.7 + 0.6 * pulse);
      glowMat.opacity = 0.18 + 0.3 * pulse;
      renderer.render(scene, camera);
    };
    loop();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      setActiveRef.current = null;
      active.geometry.dispose();
      beacon.geometry.dispose();
      for (const d of disposables) d.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === host) host.removeChild(renderer.domElement);
    };
  }, []);

  return (
    <div className="holo-ship">
      <div ref={hostRef} className="holo-ship-canvas" />
      <div className="holo-ship-scan" aria-hidden />
      {label && <span className="holo-ship-label">{label}</span>}
    </div>
  );
}
