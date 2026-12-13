import { useEffect, useRef } from "react";
import * as THREE from "three";

/**
 * 현재 선박 작업 위치를 글 대신 홀로그램 느낌의 3D 선체 와이어프레임으로 보여준다.
 * 선체 선은 VESSEL LOCATOR와 같은 작업 칸 데이터(kcs_tiles.json)의 칸 모서리로 그린다.
 * 지금 작업 칸은 주황으로 크게 칠하고, 같은 열·줄을 옅게 십자로 깔고, 위로 블록 이름 표시를 세운다.
 */
interface TileRec {
  id: string;
  side: "P" | "S";
  row: number;
  col: number;
  corners: [number, number, number][];
  block?: string;
}

let tilesCache: Promise<TileRec[]> | null = null;
function loadTiles(): Promise<TileRec[]> {
  if (!tilesCache) {
    tilesCache = fetch("/kcs_sim/kcs_tiles.json")
      .then((r) => (r.ok ? r.json() : []))
      .then((all: TileRec[]) => all.map(({ id, side, row, col, corners, block }) => ({ id, side, row, col, corners, block })))
      .catch(() => []);
  }
  return tilesCache;
}

const CYAN = 0x22d3ee;
const ORANGE = 0xff8a1f;

export function HoloShipMap({ tileId }: { tileId: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const tileRef = useRef(tileId);
  const setActiveRef = useRef<((id: string) => void) | null>(null);
  const labelRef = useRef<HTMLDivElement>(null);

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
    const camera = new THREE.PerspectiveCamera(26, 2, 1, 2000);
    const ship = new THREE.Group();
    scene.add(ship);

    // 선체 선은 한 단계 어둡게 두고, 작업 위치만 진한 주황으로 띄운다
    const lineMat = new THREE.LineBasicMaterial({ color: CYAN, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false });
    const edgeMat = new THREE.LineBasicMaterial({ color: CYAN, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false });
    const deckMat = new THREE.LineBasicMaterial({ color: CYAN, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false });
    const fillMat = new THREE.MeshBasicMaterial({ color: ORANGE, transparent: true, opacity: 1, side: THREE.DoubleSide, depthTest: false, depthWrite: false });
    const bandMat = new THREE.MeshBasicMaterial({ color: ORANGE, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthTest: false, depthWrite: false });
    const beaconMat = new THREE.LineBasicMaterial({ color: ORANGE, transparent: true, opacity: 0.95, depthTest: false });
    const glowCv = document.createElement("canvas");
    glowCv.width = glowCv.height = 64;
    const gc = glowCv.getContext("2d")!;
    const grd = gc.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, "rgba(255,170,60,1)");
    grd.addColorStop(0.35, "rgba(255,120,20,0.55)");
    grd.addColorStop(1, "rgba(255,100,0,0)");
    gc.fillStyle = grd;
    gc.fillRect(0, 0, 64, 64);
    const glowTex = new THREE.CanvasTexture(glowCv);
    const glowMat = new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending });
    const disposables: Array<{ dispose(): void }> = [lineMat, edgeMat, fillMat, bandMat, beaconMat, deckMat, glowTex, glowMat];

    const active = new THREE.Mesh(new THREE.BufferGeometry(), fillMat);
    const band = new THREE.Mesh(new THREE.BufferGeometry(), bandMat);
    const beacon = new THREE.Line(new THREE.BufferGeometry(), beaconMat);
    const ring = new THREE.Mesh(new THREE.RingGeometry(2.4, 3.2, 48), fillMat);
    const glow = new THREE.Sprite(glowMat);
    active.renderOrder = 10; ring.renderOrder = 10; beacon.renderOrder = 9; glow.renderOrder = 8; band.renderOrder = 7;
    ship.add(band, glow, active, beacon, ring);
    disposables.push(ring.geometry);
    const topPos = new THREE.Vector3();
    const focus = new THREE.Vector3(2, 11, 0);

    let tiles: TileRec[] = [];
    const byId = new Map<string, TileRec>();

    const quad = (c: [number, number, number][], k: number, cx: number, cy: number, cz: number) => {
      const p = c.map(([x, y, z]) => [cx + (x - cx) * k, cy + (y - cy) * k, cz + (z - cz) * k]);
      return [...p[0], ...p[1], ...p[2], ...p[0], ...p[2], ...p[3]];
    };
    const setActive = (id: string) => {
      const t = byId.get(id);
      if (!t) { active.visible = band.visible = beacon.visible = ring.visible = glow.visible = false; if (labelRef.current) labelRef.current.style.display = "none"; return; }
      const c = t.corners;
      const cx = (c[0][0] + c[2][0]) / 2, cy = (c[0][1] + c[2][1]) / 2, cz = (c[0][2] + c[2][2]) / 2;
      // 한 칸(3×2 m)은 카드에서 점 하나라 3배로 키워 표시
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(quad(c, 1.6, cx, cy, cz), 3));
      active.geometry.dispose();
      active.geometry = g;
      // 같은 늑골 열(용골~갑판)과 같은 높이 줄을 옅게 칠해 십자로 위치를 잡는다
      const bp: number[] = [];
      for (const o of tiles) if (o.side === t.side && (o.col === t.col || o.row === t.row)) bp.push(...quad(o.corners, 1, 0, 0, 0));
      const bg = new THREE.BufferGeometry();
      bg.setAttribute("position", new THREE.Float32BufferAttribute(bp, 3));
      band.geometry.dispose();
      band.geometry = bg;
      const top = cy + 12;
      beacon.geometry.dispose();
      beacon.geometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(cx, cy, cz), new THREE.Vector3(cx, top, cz)]);
      ring.position.set(cx, cy, cz + (t.side === "S" ? 0.4 : -0.4));
      glow.position.set(cx, cy, cz);
      glow.scale.setScalar(16);
      topPos.set(cx, top, cz);
      focus.set(cx, cy, cz);
      if (labelRef.current) {
        labelRef.current.textContent = t.block ?? t.id;
        labelRef.current.style.display = "";
      }
      active.visible = band.visible = beacon.visible = ring.visible = glow.visible = true;
    };
    setActiveRef.current = setActive;

    loadTiles().then((all) => {
      if (disposed || !all.length) return;
      tiles = all;
      for (const t of tiles) byId.set(t.id, t);
      // 늑골선만 (칸 열 4개마다 세로선 하나) — 칸 격자 전체는 너무 촘촘해 지글거린다
      const grid: number[] = [];
      for (const t of tiles) {
        const c = t.corners;
        if (t.col % 4 === 0) grid.push(...c[0], ...c[3]);      // 세로: 늑골선
        if (t.row % 3 === 0) grid.push(...c[0], ...c[1]);      // 가로: 3칸마다 (너무 촘촘하지 않게)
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
      // 고정 시점: 작업 칸이 있는 현측을 비스듬히 위에서
      const cur = byId.get(tileRef.current);
      const sideSign = cur?.side === "S" ? 1 : -1;
      // 작업 칸 둘레 약 90 m(블록 3~4개)가 카드 폭에 차도록 확대
      const hf = 2 * Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect);
      const d = 45 / Math.tan(hf / 2);
      camera.position.set(focus.x - 0.08 * d, Math.max(focus.y, 8) + 0.26 * d, focus.z + d * sideSign);
      camera.lookAt(focus.x, Math.max(focus.y, 8) + 2, focus.z * 0.6);
      const pulse = 0.5 + 0.5 * Math.sin(t * 3);
      ring.rotation.set(0, 0, 0);
      ring.lookAt(camera.position);
      ring.scale.setScalar(1 + 1.6 * (1 - pulse));
      glowMat.opacity = 0.55 + 0.45 * pulse;
      renderer.render(scene, camera);
      const lab = labelRef.current;
      if (lab && beacon.visible) {
        const v = topPos.clone().project(camera);
        lab.style.left = `${((v.x + 1) / 2) * 100}%`;
        lab.style.top = `${((1 - v.y) / 2) * 100}%`;
      }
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
      <div ref={labelRef} className="holo-ship-tag" />
    </div>
  );
}
