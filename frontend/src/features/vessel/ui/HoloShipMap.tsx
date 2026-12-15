import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { QUADRANT_META, hullQuadrant, type WorkQuadrant } from "../../../shared/infrastructure/tabletSync";
import { nextWorkCells, nextWorkUnits } from "../domain/workPath";

/**
 * 작업 위치 카드 (frontend 기준으로 다시 만듦, 2026-12-14).
 * - 선체 선: VESSEL LOCATOR와 같은 작업 칸 데이터(public/kcs_sim/kcs_tiles.json)의 칸 모서리.
 * - 시점 고정: 작업 칸이 있는 현측을 3/4 위에서 (배 길이 약 1/3이 카드 폭).
 * - 지금 칸(P/S-cXX-rYY)은 주황 + 같은 열·줄 십자 띠 + 블록 태그, 작업 현측 외판 면은 옅게 칠한다.
 * - 칸 안 구역(tl/tr/bl/br = 좌상·우상·좌하·우하)은 오른쪽 위 2×2 표시로 보여 준다 (작업 단위 이름 P-U050-07 = 현 c25-r03 좌하, workCellId).
 * - 다음 칸: VESSEL LOCATOR ▶ 버튼과 같은 순서(rendered_tiles/manifest.json 의 orderedReachable)로 3칸.
 * 롤백: bessa\_backup_mingyu_workloc_flow_20261214\HoloShipMap.tsx
 */
export interface TileRec {
  id: string;
  side: "P" | "S";
  row: number;
  col: number;
  corners: [number, number, number][];
  block?: string;
  z?: number;
  reach?: string;
  x?: [number, number];
  girth?: [number, number];
}

let tilesCache: Promise<TileRec[]> | null = null;
export function loadTiles(): Promise<TileRec[]> {
  if (!tilesCache) {
    tilesCache = fetch("/kcs_sim/kcs_tiles.json")
      .then((r) => (r.ok ? r.json() : []))
      .then((all: TileRec[]) => all.map(({ id, side, row, col, corners, block, z, x, girth, reach }) => ({ id, side, row, col, corners, block, z, x, girth, reach })))
      .catch(() => []);
  }
  return tilesCache;
}

let orderCache: Promise<string[]> | null = null;
function loadOrder(): Promise<string[]> {
  if (!orderCache) {
    orderCache = fetch("/assets/rendered_tiles/manifest.json")
      .then((r) => (r.ok ? r.json() : null))
      .then((m: { orderedReachable?: string[] } | null) => m?.orderedReachable ?? [])
      .catch(() => []);
  }
  return orderCache;
}

/** 3D 관제(kcs_sim)와 같은 실제 KCS 선형 GLB (base64 텍스트). F안에서만 쓴다 */
let glbCache: Promise<THREE.Group | null> | null = null;
export function loadHullGlb(): Promise<THREE.Group | null> {
  if (!glbCache) {
    glbCache = fetch("/kcs_sim/kcs_hull_glb.txt")
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((t) => {
        const b = atob(t.trim());
        const u = new Uint8Array(b.length);
        for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
        return new GLTFLoader().parseAsync(u.buffer, "");
      })
      .then((gl) => gl.scene as THREE.Group)
      .catch(() => null);
  }
  return glbCache;
}

const NEXT_N = 3;
const CYAN = 0x22d3ee;
const ORANGE = 0xff8a1f;
/** [반폭 m, x, y, z 비율, 바라보는 점 x, y, z] — 작업 현측 3/4 시점 */
const HOLO_CAM = [22, -0.35, 0.38, 0.9, 0, -1, 0];

const short = (id: string) => id.replace(/^[PS]-/, "");

/** 작업 위치 카드 디자인안: a 플랫 카드 · b HUD (지도 꽉 채움, 글은 지도 위) · c 정보 우선 (숫자 줄 + 경로 단계) */
export type LocCardVariant = "a" | "b" | "c" | "d" | "e" | "f";
/** F: 작업 칸 둘레 확대 시점 [반폭 m, x, y, z 비율] — 3D 관제처럼 현측 밖 조금 아래 도크 쪽에서 */
const NEAR_CAM = [17, -0.18, 0.12, 0.95];

export function HoloShipMap({
  tileId,
  quadrant = "full",
  variant = "a",
  cellLabel,
  rotatable = false,
  paint,
  cellText,
  onActiveClick,
}: {
  tileId: string;
  quadrant?: WorkQuadrant;
  variant?: LocCardVariant;
  cellLabel?: string;
  /** true: 마우스로 끌어 배를 돌려 볼 수 있다 (더블클릭하면 처음 시점). 3D 관제 쪽은 기본값(false)이라 그대로 */
  rotatable?: boolean;
  /** 칸 id(예 S-c41-r03) → 작업 상태. 있으면 그 칸을 색으로 칠한다: done 초록 · review 노랑 · stop 회색 (지금 칸은 주황 그대로) */
  paint?: ReadonlyMap<string, "done" | "cur" | "review" | "stop">;
  /** 있으면 지금 칸(주황) 면 위에 이 글(진행률·남은 시간)을 붙인다. 배를 돌리면 같이 돌아간다. 안 주면 아무 일 없음 */
  cellText?: { pct: string; remain: string; ratio?: number | null } | null;
  /** 있으면 지금 칸(주황)을 눌렀을 때 불린다. 끌어서 돌리는 동작과는 구분한다 (5px 안쪽으로만 움직인 클릭) */
  onActiveClick?: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const tileRef = useRef(tileId);
  const setActiveRef = useRef<((id: string) => void) | null>(null);
  const paintRef = useRef(paint);
  const cellTextRef = useRef(cellText);
  const onActiveClickRef = useRef(onActiveClick);
  onActiveClickRef.current = onActiveClick;
  const redrawCardRef = useRef<(() => void) | null>(null);
  const repaintRef = useRef<(() => void) | null>(null);
  const labelRef = useRef<HTMLDivElement>(null);
  const bowRef = useRef<HTMLDivElement>(null);
  const sternRef = useRef<HTMLDivElement>(null);
  const pinsRef = useRef<HTMLDivElement>(null);
  const [info, setInfo] = useState<{ side: "P" | "S"; block?: string; z?: number; x?: [number, number] } | null>(null);
  const [nextIds, setNextIds] = useState<string[]>([]);

  useEffect(() => {
    tileRef.current = tileId;
    setActiveRef.current?.(tileId);
  }, [tileId]);
  useEffect(() => {
    paintRef.current = paint;
    repaintRef.current?.();
  }, [paint]);
  useEffect(() => {
    cellTextRef.current = cellText;
    redrawCardRef.current?.();
  }, [cellText]);
  // 작업 단위(칸의 1/4)가 바뀌면 다음 단위 경로를 다시 그린다
  const quadRef = useRef<string>(quadrant);
  useEffect(() => {
    quadRef.current = quadrant;
    setActiveRef.current?.(tileRef.current);
  }, [quadrant]);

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

    const add = { blending: THREE.AdditiveBlending, depthWrite: false, transparent: true } as const;
    const lineMat = new THREE.LineBasicMaterial({ color: CYAN, opacity: 0.2, ...add });
    const edgeMat = new THREE.LineBasicMaterial({ color: CYAN, opacity: 0.6, ...add });
    const deckMat = new THREE.LineBasicMaterial({ color: CYAN, opacity: 0.28, ...add });
    const faceMat = new THREE.MeshBasicMaterial({ color: CYAN, opacity: 0.16, side: THREE.DoubleSide, ...add });
    const fillMat = new THREE.MeshBasicMaterial({ color: ORANGE, transparent: true, opacity: 1, side: THREE.DoubleSide, depthTest: false, depthWrite: false });
    const bandMat = new THREE.MeshBasicMaterial({ color: ORANGE, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthTest: false, depthWrite: false });
    const beaconMat = new THREE.LineBasicMaterial({ color: ORANGE, transparent: true, opacity: 0.95, depthTest: false });
    const pathMat = new THREE.LineDashedMaterial({ color: 0x7cf7ff, dashSize: 1.6, gapSize: 1.0, transparent: true, opacity: 0.95, depthTest: false });
    const nextMat = new THREE.MeshBasicMaterial({ color: 0x7cf7ff, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthTest: false, depthWrite: false });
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
    const disposables: Array<{ dispose(): void }> = [lineMat, edgeMat, deckMat, faceMat, fillMat, bandMat, beaconMat, pathMat, nextMat, glowTex, glowMat];

    const face = new THREE.Mesh(new THREE.BufferGeometry(), faceMat);
    const active = new THREE.Mesh(new THREE.BufferGeometry(), fillMat);
    const band = new THREE.Mesh(new THREE.BufferGeometry(), bandMat);
    const beacon = new THREE.Line(new THREE.BufferGeometry(), beaconMat);
    const ring = new THREE.Mesh(new THREE.RingGeometry(2.4, 3.2, 48), fillMat);
    const glow = new THREE.Sprite(glowMat);
    const path = new THREE.Line(new THREE.BufferGeometry(), pathMat);
    const nextFill = new THREE.Mesh(new THREE.BufferGeometry(), nextMat);
    nextFill.renderOrder = 9; path.renderOrder = 9;
    active.renderOrder = 10; ring.renderOrder = 10; beacon.renderOrder = 9; glow.renderOrder = 8; band.renderOrder = 7;
    ship.add(face, band, glow, nextFill, path, active, beacon, ring);
    // 작업 진행 색칠: 통과 = 초록, 확인대기 = 노랑, 중단·끊김 = 회색 (칸 4각형을 선체 위에 얹는다)
    const paintDefs = [
      ["done", 0x10b981, 0.8],
      ["review", 0xef4444, 0.85],
      ["stop", 0x5d6c82, 0.7],
    ] as const;
    const paintMeshes = paintDefs.map(([key, color, op]) => {
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: op, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
      mesh.renderOrder = 6;
      ship.add(mesh);
      disposables.push(mat);
      return { key, mesh };
    });
    const wireMat = new THREE.LineBasicMaterial({ color: CYAN, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false });
    const occMat = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    const plateMat = new THREE.LineBasicMaterial({ color: CYAN, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false });
    disposables.push(wireMat, occMat, plateMat);
    if (variant === "f") {
      // 3D 관제와 같은 선체·상부 구조물·도장 색(정점 색)과 비슷한 조명
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      scene.add(new THREE.HemisphereLight(0xcfe0f2, 0x6b6358, 1.0));
      const sun = new THREE.DirectionalLight(0xffffff, 2.4);
      sun.position.set(60, 140, -160);
      const fill = new THREE.DirectionalLight(0xe0ecff, 0.85);
      fill.position.set(-40, 120, 240);
      scene.add(sun, fill);
      loadHullGlb().then((g) => {
        if (disposed || !g) return;
        const hull = g.clone(true);
        hull.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          const N = m.name;
          // 3D 관제 기본값: LNG 상부 구조물 보이고 컨테이너 안 보임
          // 외판은 아래 칸 면(최종 렌더 텍스처)으로 덮으므로 GLB 외판은 숨긴다
          if (N.includes("_CTR_") || N.startsWith("SHELL")) { m.visible = false; return; }
          // 와이어프레임: 모서리 선만(면 사이 각 20° 이상), 면은 깊이만 써서 뒤쪽 선을 가린다
          const eg = new THREE.EdgesGeometry(m.geometry, 20);
          const el = new THREE.LineSegments(eg, wireMat);
          m.add(el);
          m.material = occMat;
          disposables.push(eg);
        });
        ship.add(hull);
      });
    }
    // 지금 칸 면에 붙는 진행률 "화면" (글자를 그린 캔버스 판)
    const cardCv = document.createElement("canvas");
    cardCv.width = 512; cardCv.height = 512;
    const cardTex = new THREE.CanvasTexture(cardCv);
    cardTex.colorSpace = THREE.SRGBColorSpace;
    const cardMat = new THREE.MeshBasicMaterial({ map: cardTex, transparent: true, side: THREE.DoubleSide, depthWrite: false, depthTest: false, toneMapped: false });
    const cardMesh = new THREE.Mesh(new THREE.BufferGeometry(), cardMat);
    cardMesh.renderOrder = 12;
    cardMesh.visible = false;
    ship.add(cardMesh);
    disposables.push(cardMat, cardTex, cardMesh.geometry);
    const redrawCard = () => {
      const txt = cellTextRef.current;
      const g = cardCv.getContext("2d");
      if (!g) return;
      g.clearRect(0, 0, 512, 512);
      cardMesh.visible = !!txt;
      if (!txt) { cardTex.needsUpdate = true; return; }
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillStyle = "#1a0d00";
      g.font = "800 170px sans-serif";
      const pw = g.measureText(txt.pct).width;
      g.font = "800 76px sans-serif";
      const sw = g.measureText("%").width;
      const x0 = 256 - (pw + sw + 6) / 2;
      g.textAlign = "left";
      g.font = "800 170px sans-serif";
      g.fillText(txt.pct, x0, 180);
      g.font = "800 76px sans-serif";
      g.fillText("%", x0 + pw + 6, 205);
      g.textAlign = "center";
      g.font = "800 58px sans-serif";
      g.fillText(txt.remain, 256, 300);
      if (txt.ratio != null) {
        // 작업률 바
        const bx = 56, bw = 400, by = 350, bh = 40, r = Math.max(0, Math.min(1, txt.ratio));
        g.fillStyle = "rgba(26, 13, 0, 0.28)";
        g.fillRect(bx, by, bw, bh);
        g.fillStyle = "#1a0d00";
        g.fillRect(bx, by, bw * r, bh);
      }
      cardTex.needsUpdate = true;
    };
    redrawCardRef.current = redrawCard;
    disposables.push(ring.geometry);
    const topPos = new THREE.Vector3();
    const focus = new THREE.Vector3(2, 11, 0);
    const bowPos = new THREE.Vector3(118, 21, 0), sternPos = new THREE.Vector3(-121, 21, 0);
    const nextPos: THREE.Vector3[] = [];

    let tiles: TileRec[] = [];
    let order: string[] = [];
    const byId = new Map<string, TileRec>();

    const quad = (c: [number, number, number][], k: number, cx: number, cy: number, cz: number) => {
      const p = c.map(([x, y, z]) => [cx + (x - cx) * k, cy + (y - cy) * k, cz + (z - cz) * k]);
      return [...p[0], ...p[1], ...p[2], ...p[0], ...p[2], ...p[3]];
    };
    const center = (t: TileRec, out = 0) => {
      const c = t.corners;
      return new THREE.Vector3((c[0][0] + c[2][0]) / 2, (c[0][1] + c[2][1]) / 2, (c[0][2] + c[2][2]) / 2 + out);
    };
    const geo = (arr: number[]) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(arr, 3));
      return g;
    };
    const swap = (m: THREE.Mesh | THREE.Line, g: THREE.BufferGeometry) => {
      m.geometry.dispose();
      m.geometry = g;
    };

    const baseOf = (id: string) => id.replace(/-(tl|tr|bl|br)$/, "");
    const repaint = () => {
      const st = paintRef.current;
      for (const { key, mesh } of paintMeshes) {
        const arr: number[] = [];
        if (st) for (const t of tiles) if (st.get(baseOf(t.id)) === key) arr.push(...quad(t.corners, 1, 0, 0, 0));
        swap(mesh, geo(arr));
      }
    };
    repaintRef.current = repaint;

    const setActive = (id: string) => {
      const t = byId.get(id);
      const all = [face, active, band, beacon, ring, glow, path, nextFill, cardMesh];
      if (!t) {
        all.forEach((o) => (o.visible = false));
        if (labelRef.current) labelRef.current.style.display = "none";
        setInfo(null);
        setNextIds([]);
        return;
      }
      // 작업 단위 = 칸의 ¼ 구역. 주황 칸·십자 띠·링은 칸 전체가 아니라 지금 ¼ 구역 기준 (2026-12-15)
      const UQ: Record<string, number[]> = { q1: [0, 0, 0.5, 0.5], q2: [0.5, 0, 1, 0.5], q3: [0, 0.5, 0.5, 1], q4: [0.5, 0.5, 1, 1] };
      const bilC = (c: [number, number, number][], u: number, v: number): [number, number, number] =>
        [0, 1, 2].map((j) => (c[0][j] * (1 - u) + c[1][j] * u) * (1 - v) + (c[3][j] * (1 - u) + c[2][j] * u) * v) as [number, number, number];
      const sub = (c: [number, number, number][], u0: number, v0: number, u1: number, v1: number): [number, number, number][] =>
        [bilC(c, u0, v0), bilC(c, u1, v0), bilC(c, u1, v1), bilC(c, u0, v1)];
      const hq0 = hullQuadrant(t.id, quadRef.current as WorkQuadrant);
      const ub = UQ[hq0] ?? [0, 0, 1, 1];
      const uc = sub(t.corners, ub[0], ub[1], ub[2], ub[3]);
      const cc = new THREE.Vector3((uc[0][0] + uc[2][0]) / 2, (uc[0][1] + uc[2][1]) / 2, (uc[0][2] + uc[2][2]) / 2);
      const { x: cx, y: cy, z: cz } = cc;
      swap(active, geo(quad(t.corners, 1.15, cx, cy, cz)));
      {
        // 진행률 판: 칸 면(선체 곡면) 위에 칸 방향 그대로 얹는다. 가로 = 칸의 배 길이 방향, 세로 = 위 방향, 글자는 바깥에서 보아 바로 읽히게
        const cs = t.corners.map((q) => new THREE.Vector3(q[0], q[1], q[2]));
        const e1 = cs[1].clone().sub(cs[0]), e2 = cs[3].clone().sub(cs[0]);
        let U = Math.abs(e1.x) >= Math.abs(e2.x) ? e1 : e2;
        let V = U === e1 ? e2 : e1;
        if (V.y < 0) V = V.clone().negate();
        const out = new THREE.Vector3(0, 0, t.side === "S" ? 1 : -1);
        const nrm = new THREE.Vector3().crossVectors(U, V).normalize();
        if (nrm.dot(out) < 0) U = U.clone().negate();
        const nrm2 = new THREE.Vector3().crossVectors(U, V).normalize();
        const half = Math.min(U.length(), V.length()) * 0.46;
        const uu = U.clone().normalize().multiplyScalar(half), vv = V.clone().normalize().multiplyScalar(half);
        const off = nrm2.multiplyScalar(0.12);
        const P = (a: number, b: number) => cc.clone().addScaledVector(uu, a).addScaledVector(vv, b).add(off);
        const pts = [P(-1, -1), P(1, -1), P(1, 1), P(-1, -1), P(1, 1), P(-1, 1)];
        const cg = new THREE.BufferGeometry();
        cg.setAttribute("position", new THREE.Float32BufferAttribute(pts.flatMap((v) => [v.x, v.y, v.z]), 3));
        cg.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], 2));
        swap(cardMesh, cg);
        redrawCard();
      }
      // 같은 늑골 열(용골~갑판)과 같은 높이 줄을 옅게 칠해 십자로 위치를 잡는다
      const bp: number[] = [];
      const fp: number[] = [];
      for (const o of tiles) {
        if (o.side !== t.side) continue;
        fp.push(...quad(o.corners, 1, 0, 0, 0));
        if (o.col === t.col) bp.push(...quad(sub(o.corners, ub[0], 0, ub[2], 1), 1, 0, 0, 0));
        if (o.row === t.row) bp.push(...quad(sub(o.corners, 0, ub[1], 1, ub[3]), 1, 0, 0, 0));
      }
      swap(band, geo(bp));
      swap(face, geo(fp));
      const top = cy + 7;
      swap(beacon, new THREE.BufferGeometry().setFromPoints([cc, new THREE.Vector3(cx, top, cz)]));
      const out = t.side === "S" ? 0.4 : -0.4;
      ring.position.set(cx, cy, cz + out);
      glow.position.copy(cc);
      glow.scale.setScalar(10);
      topPos.set(cx, top, cz);
      focus.copy(cc);
      if (labelRef.current) {
        labelRef.current.textContent = t.block ? `${t.block} · ${short(t.id)}` : t.id;
        labelRef.current.style.display = variant === "f" ? "none" : "";
      }
      // 다음 칸: VESSEL LOCATOR ▶ 순서
      // 스테이션 경로(칸 4열, 열마다 세로 지그재그)를 먼저 쓰고, 스테이션 끝이면 예전 렌더 순서로 채운다
      const i0 = order.indexOf(t.id);
      // 작업 단위 기준 (칸의 1/4): 같은 스테이션 안 다음 단위들
      // 구역은 판 그림 기준 → 선체 곡면 기준(좌현은 좌우 반대)으로 바꿔서 경로·강조에 쓴다
      const hq = hullQuadrant(t.id, quadRef.current as WorkQuadrant);
      const units = nextWorkUnits(tiles, t.id, hq, NEXT_N);
      const UV: Record<string, number[]> = { q1: [0, 0, 0.5, 0.5], q2: [0.5, 0, 1, 0.5], q3: [0, 0.5, 0.5, 1], q4: [0.5, 0.5, 1, 1] };
      const bil = (c: [number, number, number][], u: number, v: number): [number, number, number] =>
        [0, 1, 2].map((j) => (c[0][j] * (1 - u) + c[1][j] * u) * (1 - v) + (c[3][j] * (1 - u) + c[2][j] * u) * v) as [number, number, number];
      const unitRecs: TileRec[] = units.map((un) => {
        const b = UV[un.q], c = un.tile.corners;
        return { ...un.tile, id: un.id, corners: [bil(c, b[0], b[1]), bil(c, b[2], b[1]), bil(c, b[2], b[3]), bil(c, b[0], b[3])] };
      });
      const nx: TileRec[] = unitRecs.length ? unitRecs : nextWorkCells(tiles, t.id, NEXT_N);
      if (!nx.length && order.length) {
        for (let k = 1; nx.length < NEXT_N && k < order.length; k++) {
          const o = byId.get(order[((i0 < 0 ? -1 : i0) + k) % order.length]);
          if (o && o.id !== t.id) nx.push(o);
        }
      }
      nextPos.length = 0;
      const np: number[] = [];
      const qb = UV[hq], cu = qb ? bil(t.corners, (qb[0] + qb[2]) / 2, (qb[1] + qb[3]) / 2) : null;
      const pts = [cu ? new THREE.Vector3(cu[0], cu[1], cu[2] + out) : new THREE.Vector3(cx, cy, cz + out)];
      for (const o of nx) {
        const oc = center(o);
        np.push(...quad(o.corners, 1.15, oc.x, oc.y, oc.z));
        const p = center(o, o.side === "S" ? 0.4 : -0.4);
        pts.push(p);
        nextPos.push(p);
      }
      swap(nextFill, geo(np));
      swap(path, new THREE.BufferGeometry().setFromPoints(pts));
      path.computeLineDistances();
      all.forEach((o) => (o.visible = true));
      path.visible = nextFill.visible = nx.length > 0 && !cellTextRef.current; // 진행률 글자를 붙일 때는 다음 칸 경로(점선·옅은 하늘색 칸)를 숨긴다
      // F: 깜빡이는 링·빛 없이 칸만 주황으로 고정 표시 (사용자 요청)
      if (variant === "f") { beacon.visible = false; face.visible = false; ring.visible = false; glow.visible = false; fillMat.opacity = 0.9; bandMat.opacity = 0.22; }
      setInfo({ side: t.side, block: t.block, z: t.z, x: t.x });
      setNextIds(nx.map((o) => o.id));
    };
    setActiveRef.current = setActive;

    Promise.all([loadTiles(), loadOrder()]).then(([all, ord]) => {
      if (disposed || !all.length) return;
      tiles = all;
      order = ord;
      for (const t of tiles) byId.set(t.id, t);
      repaint();
      // 늑골선 (칸 열 4개마다) · 가로선 (3줄마다)
      const grid: number[] = [];
      for (const t of tiles) {
        const c = t.corners;
        if (t.col % 4 === 0) grid.push(...c[0], ...c[3]);
        if (t.row % 3 === 0) grid.push(...c[0], ...c[1]);
      }
      const gGeo = geo(grid);
      if (variant !== "f") ship.add(new THREE.LineSegments(gGeo, lineMat));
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
      const eGeo = geo(edge);
      if (variant !== "f") ship.add(new THREE.LineSegments(eGeo, edgeMat));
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
      const dGeo = geo(deck);
      if (variant !== "f") ship.add(new THREE.LineSegments(dGeo, deckMat));
      disposables.push(dGeo);
      // 선미 거주구 (KCS 컨테이너선 선미 상부구조를 단순 상자로)
      const house = new THREE.EdgesGeometry(new THREE.BoxGeometry(14, 16, 26));
      const houseL = new THREE.LineSegments(house, edgeMat);
      houseL.position.set(-98, 23.5 + 8, 0);
      if (variant !== "f") ship.add(houseL);
      if (variant === "f") {
        // 외판: 칸(판) 격자를 와이어로, 칸 면은 깊이만 써서 반대 현측 선을 가린다
        const pos: number[] = [], seg: number[] = [];
        for (const t of tiles) {
          const c = t.corners;
          pos.push(...c[0], ...c[1], ...c[2], ...c[0], ...c[2], ...c[3]);
          seg.push(...c[0], ...c[1], ...c[0], ...c[3]);
          // 작업 단위(¼ 구역) 경계: 칸 가운데 가로·세로선
          const m = (a: number[], b: number[]) => [0, 1, 2].map((j) => (a[j] + b[j]) / 2);
          seg.push(...m(c[0], c[1]), ...m(c[3], c[2]), ...m(c[0], c[3]), ...m(c[1], c[2]));
        }
        const sg = geo(pos);
        const occ = new THREE.Mesh(sg, occMat);
        const lg = geo(seg);
        ship.add(occ, new THREE.LineSegments(lg, plateMat));
        disposables.push(sg, lg);
      }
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

    const project = (el: HTMLElement, p: THREE.Vector3, clamp = false) => {
      const v = p.clone().project(camera);
      let x = ((v.x + 1) / 2) * 100, y = ((1 - v.y) / 2) * 100;
      if (clamp) { x = Math.min(91, Math.max(9, x)); y = Math.min(62, Math.max(variant === "b" ? 34 : 14, y)); }
      el.style.left = `${x}%`;
      el.style.top = `${y}%`;
      return v;
    };

    const orbit = { yaw: 0, pitch: 0, zoom: 1 };
    let drag: { x: number; y: number } | null = null;
    const cv = renderer.domElement;
    const ray = new THREE.Raycaster();
    const hitActive = (e: PointerEvent) => {
      if (!active.visible) return false;
      const r = cv.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
      return ray.intersectObject(active, false).length > 0;
    };
    let down: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => { drag = { x: e.clientX, y: e.clientY }; down = { x: e.clientX, y: e.clientY }; cv.setPointerCapture(e.pointerId); };
    const onMove = (e: PointerEvent) => {
      if (!drag) {
        if (onActiveClickRef.current) cv.style.cursor = hitActive(e) ? "pointer" : "grab";
        return;
      }
      orbit.yaw -= (e.clientX - drag.x) * 0.01;
      orbit.pitch += (e.clientY - drag.y) * 0.01;
      drag = { x: e.clientX, y: e.clientY };
    };
    const onUp = (e: PointerEvent) => {
      drag = null;
      const d = down;
      down = null;
      if (d && e.type === "pointerup" && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5 && onActiveClickRef.current && hitActive(e)) onActiveClickRef.current();
    };
    const onWheel = (e: WheelEvent) => { e.preventDefault(); orbit.zoom = Math.max(0.5, Math.min(2.5, orbit.zoom * (e.deltaY > 0 ? 1.1 : 0.9))); };
    const onReset = () => { orbit.yaw = 0; orbit.pitch = 0; orbit.zoom = 1; };
    if (rotatable) {
      cv.style.pointerEvents = "auto";
      cv.style.cursor = "grab";
      cv.style.touchAction = "none";
      cv.addEventListener("pointerdown", onDown);
      cv.addEventListener("pointermove", onMove);
      cv.addEventListener("pointerup", onUp);
      cv.addEventListener("pointercancel", onUp);
      cv.addEventListener("wheel", onWheel, { passive: false });
      cv.addEventListener("dblclick", onReset);
    }

    let raf = 0;
    const t0 = performance.now();
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const t = (performance.now() - t0) / 1000;
      const cur = byId.get(tileRef.current);
      const sideSign = cur?.side === "S" ? 1 : -1;
      const hf = 2 * Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect);
      const k = HOLO_CAM;
      if (variant === "f") {
        const d = NEAR_CAM[0] / Math.tan(hf / 2);
        const ox = NEAR_CAM[1] * d, oy = NEAR_CAM[2] * d, oz = sideSign * NEAR_CAM[3] * d;
        if (rotatable) {
          // 끌어서 돌린 각도만큼 지금 칸을 중심으로 카메라를 돌린다 (좌우 = 배 둘레, 상하 = 위·아래)
          const r = Math.hypot(ox, oy, oz) * orbit.zoom;
          const yaw0 = Math.atan2(ox, oz), pit0 = Math.asin(oy / Math.hypot(ox, oy, oz));
          const yaw = yaw0 + orbit.yaw, pit = Math.max(-1.2, Math.min(1.2, pit0 + orbit.pitch));
          camera.position.set(focus.x + r * Math.cos(pit) * Math.sin(yaw), focus.y + r * Math.sin(pit), focus.z + r * Math.cos(pit) * Math.cos(yaw));
        } else {
          camera.position.set(focus.x + ox, focus.y + oy, focus.z + oz);
        }
        camera.lookAt(focus.x, focus.y, focus.z);
      } else {
        const d = k[0] / Math.tan(hf / 2);
        const fy = Math.max(focus.y, 6);
        camera.position.set(focus.x + k[1] * d, fy + k[2] * d, focus.z + sideSign * k[3] * d);
        camera.lookAt(focus.x + k[4], fy + k[5], focus.z * 0.4 + sideSign * k[6]);
      }
      const pulse = 0.5 + 0.5 * Math.sin(t * 3);
      ring.lookAt(camera.position);
      ring.scale.setScalar((variant === "f" ? 0.55 : 0.8) * (1 + 1.0 * (1 - pulse)));
      glowMat.opacity = 0.55 + 0.45 * pulse;
      pathMat.opacity = 0.6 + 0.35 * pulse;
      renderer.render(scene, camera);
      if (labelRef.current && beacon.visible) project(labelRef.current, topPos);
      if (bowRef.current && sternRef.current) {
        const bx = project(bowRef.current, bowPos, true).x;
        const sx = project(sternRef.current, sternPos, true).x;
        bowRef.current.textContent = variant === "f" ? "" : bx < sx ? "◀ 선수" : "선수 ▶";
        sternRef.current.textContent = variant === "f" ? "" : bx < sx ? "선미 ▶" : "◀ 선미";
      }
      const pins = pinsRef.current?.children;
      if (pins) for (let i = 0; i < pins.length; i++) {
        const el = pins[i] as HTMLElement, p = nextPos[i];
        if (!p) { el.style.display = "none"; continue; }
        el.style.display = "";
        project(el, p);
      }
    };
    loop();

    return () => {
      disposed = true;
      redrawCardRef.current = null;
      cancelAnimationFrame(raf);
      if (rotatable) {
        cv.removeEventListener("pointerdown", onDown);
        cv.removeEventListener("pointermove", onMove);
        cv.removeEventListener("pointerup", onUp);
        cv.removeEventListener("pointercancel", onUp);
        cv.removeEventListener("wheel", onWheel);
        cv.removeEventListener("dblclick", onReset);
      }
      ro.disconnect();
      setActiveRef.current = null;
      repaintRef.current = null;
      paintMeshes.forEach((m) => m.mesh.geometry.dispose());
      for (const m of [face, active, band, beacon, path, nextFill]) m.geometry.dispose();
      for (const d of disposables) d.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === host) host.removeChild(renderer.domElement);
    };
  }, []);

  const qm = QUADRANT_META[quadrant];
  const sideTxt = info ? (info.side === "S" ? "우현 STBD" : "좌현 PORT") : "";
  const quadBox = (
    <div className="holo-quad" title={`칸 안 구역: ${qm.label}`}>
      {(["q1", "q2", "q3", "q4"] as const).map((q) => (
        <span key={q} className={quadrant === "full" || quadrant === q ? "on" : ""} />
      ))}
      <em>{qm.suffix || "전체"}</em>
    </div>
  );
  const nextChips = nextIds.length > 0 && (
    <div className="holo-next">
      <span className="holo-next-k">다음 칸</span>
      {nextIds.map((id, i) => (
        <span key={id} className="holo-next-c" title={id}>
          <b>{i + 1}</b>{id}
        </span>
      ))}
    </div>
  );
  return (
    <div className={`holo-wrap holo-v-${variant}`}>
      {variant === "c" && (
        <div className="locc-head">
          <div className="locc-id">
            <span>작업 위치</span>
            <strong>{cellLabel ?? tileId}</strong>
          </div>
          <div className="locc-stats">
            <div><em>현측</em><b>{sideTxt.split(" ")[0] || "—"}</b></div>
            <div><em>블록</em><b>{info?.block ?? "—"}</b></div>
            <div><em>높이</em><b>{info?.z != null ? `${info.z.toFixed(1)} m` : "—"}</b></div>
            <div><em>구역</em>{quadBox}</div>
          </div>
        </div>
      )}
      <div className="holo-ship">
        <div ref={hostRef} className="holo-ship-canvas" />
        <div className="holo-ship-scan" />
        <div ref={labelRef} className="holo-ship-tag" />
        <div ref={bowRef} className="holo-ship-end">{variant === "f" ? "" : "선수"}</div>
        <div ref={sternRef} className="holo-ship-end">{variant === "f" ? "" : "선미"}</div>
        {variant === "f" && <span className="lm-id">{cellLabel ?? tileId}</span>}
        {/* 배 길이 막대(f-pos)는 아래 칸 고르기 줄의 배 옆모습 아이콘(ShipSideIcon)으로 옮겼다 (2026-12-15) */}
        <div ref={pinsRef} className="holo-next-pins" style={variant === "f" ? { display: "none" } : undefined}>
          {Array.from({ length: NEXT_N }, (_, i) => (
            <span key={i} className="holo-next-pin" style={{ display: "none" }}>{i + 1}</span>
          ))}
        </div>
        {variant === "b" && (
          <>
            <i className="hud-corner tl" /><i className="hud-corner tr" /><i className="hud-corner bl" /><i className="hud-corner br" />
            <div className="hud-head">
              <span>작업 위치 · {sideTxt} 외판</span>
              <strong>{cellLabel ?? tileId}</strong>
            </div>
          </>
        )}
        {variant === "a" && info && <div className="holo-ship-side">{sideTxt} 외판</div>}
        {/* F안: ¼ 구역은 아래 상하좌우 화살표로 옮기므로 오른쪽 위 4칸 표시는 뺐다 (2026-12-15) */}
        {variant !== "c" && variant !== "f" && quadBox}
        {variant === "b" && nextChips}
      </div>
      {variant === "a" && nextChips}
      {variant === "c" && nextIds.length > 0 && (
        <div className="locc-path">
          <span className="now">현재</span>
          {nextIds.map((id, i) => (
            <span key={id} className="step"><i>›</i><b>{i + 1}</b>{short(id)}</span>
          ))}
        </div>
      )}
    </div>
  );
}
