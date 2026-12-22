/**
 * 관제·로그 위쪽 전체 크기 3D 선체: 작업 칸 상태를 색으로 칠한다.
 * - 선체 모양: 작업 위치 카드 F안(HoloShipMap)과 같은 칸 격자(kcs_tiles.json) + KCS GLB 상부 와이어.
 * - 칸 색 규칙은 ../hullCellStatus.ts 한곳에 있다 (파랑 끝남 · 노랑 여러 번 · 빨강 문제 · 작업 중은 슬라이드).
 * - 작업 중 칸: 파랑이 왼쪽→오른쪽으로 칠해졌다가 지워지기를 되풀이하고, 그 칸 위에 반투명 % 를 띄운다.
 * - 좌클릭 끌기 = 카메라 이동(pan), 휠 = 확대·축소. 회전은 없다 (OrbitControls, 회전 끔).
 * - 백엔드 기록이 없으면 예시 진행을 보여 주고 "예시 데이터" 표시를 띄운다.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Crosshair, Maximize2, Minimize2, X } from "lucide-react";
import { loadHullGlb, loadTiles, type TileRec } from "../../vessel/ui/HoloShipMap";
import { isBackendDemo, type BackendClient, type BProgress, type BProgressRun } from "../api/backendClient";
import { CELL_STYLE, cellsFromRuns, useDemoHullCells, type CellInfo, type CellState, progressRunsCache } from "../hullCellStatus";
import { cellHasHandoff, useHandoffVersion } from "../cellAttempts";
import { CellDetailView } from "./CellDetailView";
import { HullProgressBar } from "./HullProgressBar";
import "../hullStatus3D.css";

interface Props {
  /** LIVE 일 때 백엔드. 없으면(데모 모드) 예시 진행만 */
  client?: BackendClient | null;
  /** 지금 작업 (LIVE /status) */
  current?: { cellId: string | null; result: string | null; pct: number | null; task?: string | null; remain?: string | null } | null;
  /** 있으면 칸 더블클릭 때 안에서 공정 화면을 열지 않고 이걸 부른다 (관제·로그 틀에서 흐름도 페이지로) */
  onOpenCell?: (cellId: string) => void;
  /** 진행 막대 아래에 붙일 내용 (시간·칸 수 등) */
  footer?: ReactNode;
  /** true: 작업 중 칸 정면 미리보기를 마우스 없이도 늘 띄운다 */
  pinPreview?: boolean;
  /** true 면 "작업 칸 정면" 미리보기(돋보기)를 아예 안 띄운다 */
  noPreview?: boolean;
}

/** 칸 면을 선체 바깥으로 살짝 띄우는 거리 (m) */
const LIFT = 0.06;
const SWEEP_SEC = 1.8;

const ACTIVE_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
// 0 → 1 로 칠하고(앞머리는 밝게), 잠깐 머문 뒤 흐려지며 지워지고, 다시 칠한다
const ACTIVE_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uColor;
  varying vec2 vUv;
  void main() {
    float p = fract(uTime / ${SWEEP_SEC.toFixed(2)}) * 1.35;
    float head = min(p, 1.0);
    float fade = p > 1.1 ? 1.0 - (p - 1.1) / 0.25 : 1.0;
    float x = vUv.x;
    float filled = step(x, head);
    float g = head > 0.0 ? clamp(x / head, 0.0, 1.0) : 0.0;
    float edge = smoothstep(head - 0.12, head, x) * filled;
    vec3 col = mix(uColor * 0.55, uColor, g);
    col = mix(col, vec3(0.85, 0.95, 1.0), edge * 0.7);
    float a = filled * (0.35 + 0.6 * g) * fade;
    float base = 0.14;
    gl_FragColor = vec4(mix(uColor * 0.5, col, filled), max(a, base));
  }
`;

// 네온 칸: 가운데는 옅고 가장자리로 갈수록 밝게 (형광 튜브 느낌), 밑의 선체 격자가 비친다
const NEON_VERT = /* glsl */ `
  attribute vec3 color;
  varying vec3 vColor;
  varying vec2 vUv;
  void main() {
    vColor = color;
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const NEON_FRAG = /* glsl */ `
  varying vec3 vColor;
  varying vec2 vUv;
  void main() {
    vec2 d = min(vUv, 1.0 - vUv);
    float e = 1.0 - clamp(min(d.x, d.y) * 5.0, 0.0, 1.0);
    float glow = pow(e, 2.2);
    vec3 col = mix(vColor * 0.85, min(vColor * 1.6 + 0.15, vec3(1.0)), glow);
    gl_FragColor = vec4(col, 0.42 + 0.45 * glow);
  }
`;

/** 처음·현 보기 카메라가 바라보는 높이 (배 전체 0~43.6 m 가운데 22보다 조금 아래: 선체를 화면 가운데 쪽에, 작을수록 배가 화면 위로) */
const SHIP_MID_Y = 17;

/** 칸 위 % 판 (캔버스 글자) 이 보이기 시작/다 보이는 카메라 거리 (m) */
const PCT_FAR = 70;
const PCT_NEAR = 32;
/** 구석 미리보기 크기 (px) */
const PV_W = 300;
const PV_H = 190;

export function HullStatus3D({ client, current, onOpenCell, footer, pinPreview = false, noPreview = false }: Props) {
  // 선박 화면으로 돌아왔을 때 /progress 응답을 기다리지 않고 마지막 기록으로 바로 칠한다
  const [runs, setRuns] = useState<BProgressRun[] | null>(() => (client ? progressRunsCache.runs : null));
  useEffect(() => {
    if (!client) {
      setRuns(null);
      return;
    }
    let alive = true;
    const pull = () =>
      client
        .get<BProgress>("/progress")
        .then((p) => {
          progressRunsCache.runs = p.runs;
          if (alive) setRuns(p.runs);
        })
        .catch(() => alive && setRuns((r) => r ?? []));
    void pull();
    const id = window.setInterval(pull, isBackendDemo() ? 2000 : 4000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [client]);

  const liveCells = useMemo(() => cellsFromRuns(runs ?? [], current ?? null), [runs, current]);
  // 예시 진행은 백엔드가 없을 때만. LIVE 는 실제 DB, DEMO 는 시연 DB 를 그대로 그린다 (기록이 없으면 빈 배)
  const demo = !client;
  const demoCells = useDemoHullCells(demo);
  const cells = demo ? demoCells : liveCells;

  const wrapRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const cellsRef = useRef(cells);
  const applyRef = useRef<((m: Map<string, CellInfo>) => void) | null>(null);
  const focusRef = useRef<((side?: "P" | "S", instant?: boolean) => boolean) | null>(null);
  const [full, setFull] = useState(false);
  /** 누른 칸 (빈 곳을 누르면 닫힘) */
  const [sel, setSel] = useState<{ id: string; block?: string } | null>(null);
  const selectRef = useRef<((id: string | null) => void) | null>(null);
  /** '작업 중' 범례에 마우스를 올리면 구석 미리보기 */
  const [preview, setPreview] = useState(false);
  const [pvIdx, setPvIdx] = useState(0);
  const previewRef = useRef<{ on: boolean; id: string | null }>({ on: false, id: null });
  const leaderRef = useRef<SVGLineElement>(null);
  const pvBoxRef = useRef<HTMLDivElement>(null);
  const leaderDotRef = useRef<SVGCircleElement>(null);
  const closeTimer = useRef<number | null>(null);
  /** 칸 더블클릭 → 칸 공정 화면 (앱 열리듯). x·y = 열리기 시작하는 화면 위치 */
  const [app, setApp] = useState<{ id: string; block?: string; x: number; y: number } | null>(null);
  const [appClosing, setAppClosing] = useState(false);
  const pausedRef = useRef(false);
  // 작업 중 칸 % 판에 같이 쓸 남은 시간 (예: "약 7분 남음")
  const remainRef = useRef<string | null>(current?.remain ?? null);
  remainRef.current = current?.remain ?? null;
  const onOpenCellRef = useRef(onOpenCell);
  onOpenCellRef.current = onOpenCell;
  const openAppRef = useRef<(a: { id: string; block?: string; x: number; y: number }) => void>(() => undefined);
  openAppRef.current = (a) => {
    setAppClosing(false);
    setApp(a);
  };
  const closeApp = () => {
    if (!app || appClosing) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    setAppClosing(true);
    pausedRef.current = false; // 닫히는 동안 선체가 다시 그려지게
    window.setTimeout(() => {
      setApp(null);
      setAppClosing(false);
    }, reduce ? 0 : 340);
  };
  // 공정 화면이 다 덮고 있으면 선체 3D 는 그리지 않는다 (열리는 애니메이션이 끝난 뒤)
  useEffect(() => {
    if (!app || appClosing) {
      pausedRef.current = false;
      return;
    }
    const id = window.setTimeout(() => (pausedRef.current = true), 420);
    return () => window.clearTimeout(id);
  }, [app, appClosing]);

  // 관리자 인계된 칸은 선체에서 주황 테두리로 표시 (인계 상태가 바뀌면 다시 칠한다)
  const handoffVer = useHandoffVersion();
  useEffect(() => {
    cellsRef.current = cells;
    applyRef.current?.(cells);
  }, [cells, handoffVer]);

  // 처음 켤 때(작업 중 칸이 생기면 한 번) 그 칸으로 가까이 다가가 시작한다
  const autoFocused = useRef(false);
  useEffect(() => {
    if (autoFocused.current || ![...cells.values()].some((v) => v.state === "active")) return;
    autoFocused.current = true;
    // 선체 칸 그림을 읽는 대로 바로 그 칸 앞에 카메라를 둔다 (날아가는 효과 없이)
    let tries = 0;
    const id = window.setInterval(() => {
      if (focusRef.current?.(undefined, true) || ++tries > 100) window.clearInterval(id);
    }, 50);
  }, [cells]);

  useEffect(() => {
    const onFs = () => setFull(document.fullscreenElement === wrapRef.current);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setClearColor(0x000000, 0);
    host.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 2, 0.5, 3000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enableRotate = false;
    controls.screenSpacePanning = true;
    controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
    // 줌 범위: 기본 전체 보기 거리 240 기준 최대 20배 확대(12, 작업 칸 가까이 보기 크기) ~ 1.5배 축소(360)
    controls.minDistance = 12;
    controls.maxDistance = 360;
    controls.zoomSpeed = 1.5; // 휠 한 칸 약 7.5%
    controls.target.set(0, SHIP_MID_Y, 0);
    camera.position.set(0, SHIP_MID_Y, -230);
    let lockY: number | null = null; // 손으로 끌 때 고정할 높이 (화면이 시점을 옮길 때는 풀림)
    controls.addEventListener("start", () => { if (!fly) lockY = controls.target.y; });

    const disposables: Array<{ dispose(): void }> = [];
    const wireMat = new THREE.LineBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
    const plateMat = new THREE.LineBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false });
    const occMat = new THREE.MeshBasicMaterial({ color: 0x0b1626, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    const fillMat = new THREE.ShaderMaterial({ vertexShader: NEON_VERT, fragmentShader: NEON_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const edgeGlowMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
    const frustumMat = new THREE.LineDashedMaterial({ color: 0x7dd3fc, dashSize: 0.6, gapSize: 0.4, transparent: true, opacity: 0.9, depthTest: false });
    const activeMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(CELL_STYLE.active.color) } },
      vertexShader: ACTIVE_VERT,
      fragmentShader: ACTIVE_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const outlineMat = new THREE.LineBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.9, depthTest: false });
    const selMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 1, depthTest: false });
    const selFillMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false, depthTest: false });
    disposables.push(wireMat, plateMat, occMat, fillMat, edgeGlowMat, frustumMat, activeMat, outlineMat, selMat, selFillMat);

    const fill = new THREE.Mesh(new THREE.BufferGeometry(), fillMat);
    const active = new THREE.Mesh(new THREE.BufferGeometry(), activeMat);
    const outline = new THREE.LineSegments(new THREE.BufferGeometry(), outlineMat);
    const selLine = new THREE.LineSegments(new THREE.BufferGeometry(), selMat);
    const selFill = new THREE.Mesh(new THREE.BufferGeometry(), selFillMat);
    const edgeGlow = new THREE.LineSegments(new THREE.BufferGeometry(), edgeGlowMat);
    const frustum = new THREE.LineSegments(new THREE.BufferGeometry(), frustumMat);
    frustum.visible = false;
    edgeGlow.renderOrder = 5;
    frustum.renderOrder = 10;
    fill.renderOrder = 5;
    active.renderOrder = 6;
    outline.renderOrder = 7;
    selFill.renderOrder = 8;
    selLine.renderOrder = 9;
    scene.add(fill, edgeGlow, active, outline, selFill, selLine, frustum);
    const pvCam = new THREE.PerspectiveCamera(30, PV_W / PV_H, 0.2, 400);

    // 상부 구조물 (3D 관제와 같은 GLB, 와이어로)
    loadHullGlb().then((g) => {
      if (disposed || !g) return;
      const hull = g.clone(true);
      hull.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        if (m.name.includes("_CTR_") || m.name.startsWith("SHELL")) {
          m.visible = false;
          return;
        }
        const eg = new THREE.EdgesGeometry(m.geometry, 20);
        m.add(new THREE.LineSegments(eg, wireMat));
        m.material = occMat;
        disposables.push(eg);
      });
      scene.add(hull);
    });

    let byId = new Map<string, TileRec>();
    let tileList: TileRec[] = [];
    let hullMesh: THREE.Mesh | null = null;
    let hullBox: THREE.Box3 | null = null;
    const normalOf = (t: TileRec) => {
      const c = t.corners.map((p) => new THREE.Vector3(...p));
      const n = new THREE.Vector3().subVectors(c[1], c[0]).cross(new THREE.Vector3().subVectors(c[3], c[0])).normalize();
      // 바깥쪽 = 선체 가운데 축(높이 12 m, 폭 0)에서 멀어지는 쪽
      const mid = c[0].clone().add(c[2]).multiplyScalar(0.5);
      if (n.dot(new THREE.Vector3(0, mid.y - 12, mid.z)) < 0) n.negate();
      return n;
    };
    const lifted = (t: TileRec) => {
      const n = normalOf(t).multiplyScalar(LIFT);
      return t.corners.map(([x, y, z]) => [x + n.x, y + n.y, z + n.z] as [number, number, number]);
    };
    const centerOf = (t: TileRec) => {
      const c = lifted(t);
      return new THREE.Vector3((c[0][0] + c[2][0]) / 2, (c[0][1] + c[2][1]) / 2, (c[0][2] + c[2][2]) / 2);
    };

    // 작업 중 칸 위에 눕힌 % 판 (칸 면과 같은 방향, 반투명, 멀면 사라짐)
    type Decal = { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; tex: THREE.CanvasTexture; cv: HTMLCanvasElement; text: string; p: THREE.Vector3; t: TileRec };
    const decals = new Map<string, Decal>();
    const drawDecal = (d: Decal, pct: number | undefined, id: string) => {
      const remain = remainRef.current ?? "";
      const text = `${pct != null ? Math.round(pct) : "–"}%|${remain}`;
      if (text === d.text) return;
      d.text = text;
      const g = d.cv.getContext("2d")!;
      g.clearRect(0, 0, d.cv.width, d.cv.height);
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.shadowColor = "rgba(250,204,21,0.9)";
      g.shadowBlur = 18;
      g.fillStyle = "rgba(240,249,255,0.95)";
      g.font = "700 120px system-ui, sans-serif";
      g.fillText(`${pct != null ? Math.round(pct) : "–"}%`, d.cv.width / 2, d.cv.height * 0.36);
      g.shadowBlur = 6;
      g.font = "600 40px system-ui, sans-serif";
      g.fillStyle = "rgba(186,230,253,0.92)";
      g.fillText(remain || id, d.cv.width / 2, d.cv.height * 0.66);
      // 진행 막대
      const bw = d.cv.width * 0.6, bh = 14, bx = (d.cv.width - bw) / 2, by = d.cv.height * 0.8;
      g.shadowBlur = 0;
      g.fillStyle = "rgba(15,23,42,0.75)";
      g.fillRect(bx, by, bw, bh);
      g.fillStyle = "rgba(250,204,21,0.95)";
      g.fillRect(bx, by, bw * Math.max(0, Math.min(1, (pct ?? 0) / 100)), bh);
      d.tex.needsUpdate = true;
    };
    const quadUv = (t: TileRec, c: [number, number, number][]) => {
      // 화면에서 왼쪽→오른쪽: 바깥에서 볼 때 우현은 x 가 커지는 쪽, 좌현은 x 가 작아지는 쪽이 오른쪽
      const u = [0, 1, 2, 3].map((k) => (t.side === "S" ? c[k][0] : -c[k][0]));
      const lo = Math.min(...u), hi = Math.max(...u);
      return u.map((v, k) => [hi > lo ? (v - lo) / (hi - lo) : 0, k < 2 ? 1 : 0]);
    };

    const apply = (cellMap: Map<string, CellInfo>) => {
      if (!byId.size) return;
      const pos: number[] = [], col: number[] = [], uvs: number[] = [], edge: number[] = [], ecol: number[] = [];
      const aPos: number[] = [], aUv: number[] = [], oPos: number[] = [];
      const color = new THREE.Color();
      const actives: { t: TileRec; info: CellInfo }[] = [];
      for (const [id, info] of cellMap) {
        const t = byId.get(id);
        if (!t) continue;
        const c = lifted(t);
        if (info.state === "active") {
          actives.push({ t, info });
          const uv = quadUv(t, c);
          for (const k of [0, 1, 2, 0, 2, 3]) {
            aPos.push(...c[k]);
            aUv.push(uv[k][0], uv[k][1]);
          }
          for (const [a, b] of [[0, 1], [1, 2], [2, 3], [3, 0]]) oPos.push(...c[a], ...c[b]);
          continue;
        }
        color.set(CELL_STYLE[info.state as Exclude<CellState, "active">].color);
        const uv = [[0, 0], [1, 0], [1, 1], [0, 1]];
        for (const k of [0, 1, 2, 0, 2, 3]) {
          pos.push(...c[k]);
          col.push(color.r, color.g, color.b);
          uvs.push(uv[k][0], uv[k][1]);
        }
        // 네온 테두리: 칸보다 살짝 안쪽 (옆 칸 테두리와 겹쳐 하얗게 뜨지 않게). 관리자 인계 칸은 주황 테두리
        const m = c.reduce((a, p) => [a[0] + p[0] / 4, a[1] + p[1] / 4, a[2] + p[2] / 4], [0, 0, 0]);
        const ins = c.map((p) => p.map((v, j) => m[j] + (v - m[j]) * 0.9));
        const ec = cellHasHandoff(id) ? new THREE.Color("#f59e0b") : color;
        for (const [a, b] of [[0, 1], [1, 2], [2, 3], [3, 0]]) {
          edge.push(...ins[a], ...ins[b]);
          ecol.push(ec.r, ec.g, ec.b, ec.r, ec.g, ec.b);
        }
        if (cellHasHandoff(id)) {
          // 안쪽에 한 겹 더 (눈에 띄게)
          const ins2 = c.map((p) => p.map((v, j) => m[j] + (v - m[j]) * 0.75));
          for (const [a, b] of [[0, 1], [1, 2], [2, 3], [3, 0]]) {
            edge.push(...ins2[a], ...ins2[b]);
            ecol.push(ec.r, ec.g, ec.b, ec.r, ec.g, ec.b);
          }
        }
      }
      const fg = new THREE.BufferGeometry();
      fg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      fg.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      fg.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
      fill.geometry.dispose();
      fill.geometry = fg;
      const eg = new THREE.BufferGeometry();
      eg.setAttribute("position", new THREE.Float32BufferAttribute(edge, 3));
      eg.setAttribute("color", new THREE.Float32BufferAttribute(ecol, 3));
      edgeGlow.geometry.dispose();
      edgeGlow.geometry = eg;
      const ag = new THREE.BufferGeometry();
      ag.setAttribute("position", new THREE.Float32BufferAttribute(aPos, 3));
      ag.setAttribute("uv", new THREE.Float32BufferAttribute(aUv, 2));
      active.geometry.dispose();
      active.geometry = ag;
      const og = new THREE.BufferGeometry();
      og.setAttribute("position", new THREE.Float32BufferAttribute(oPos, 3));
      outline.geometry.dispose();
      outline.geometry = og;

      // % 판: 작업 중 칸마다 하나. 없어진 칸의 판은 치운다
      const keep = new Set(actives.map((a) => a.t.id));
      for (const [id, d] of decals) {
        if (keep.has(id)) continue;
        scene.remove(d.mesh);
        d.mesh.geometry.dispose();
        d.mat.dispose();
        d.tex.dispose();
        decals.delete(id);
      }
      for (const { t, info } of actives) {
        let d = decals.get(t.id);
        if (!d) {
          const cv = document.createElement("canvas");
          cv.width = 512;
          cv.height = 360;
          const tex = new THREE.CanvasTexture(cv);
          tex.anisotropy = 4;
          const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
          // 칸 면에서 조금 더 띄운 같은 모양 판 (UV 는 슬라이드와 같은 방향이라 글자가 똑바로 읽힌다)
          const n = normalOf(t).multiplyScalar(0.04);
          const c = lifted(t).map(([x, y, z]) => [x + n.x, y + n.y, z + n.z] as [number, number, number]);
          const uv = quadUv(t, c);
          const p: number[] = [], u: number[] = [];
          for (const k of [0, 1, 2, 0, 2, 3]) {
            p.push(...c[k]);
            u.push(uv[k][0], uv[k][1]);
          }
          const g = new THREE.BufferGeometry();
          g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
          g.setAttribute("uv", new THREE.Float32BufferAttribute(u, 2));
          const mesh = new THREE.Mesh(g, mat);
          mesh.renderOrder = 8;
          scene.add(mesh);
          d = { mesh, mat, tex, cv, text: "", p: centerOf(t), t };
          decals.set(t.id, d);
        }
        drawDecal(d, info.pct, t.id);
      }
    };
    applyRef.current = apply;

    // 카메라: 한 현 전체 3/4 시점, 또는 작업 중 칸 가까이
    let fly: { from: THREE.Vector3; to: THREE.Vector3; tFrom: THREE.Vector3; tTo: THREE.Vector3; t0: number } | null = null;
    const flyTo = (pos: THREE.Vector3, target: THREE.Vector3) => {
      lockY = null;
      fly ={ from: camera.position.clone(), to: pos, tFrom: controls.target.clone(), tTo: target, t0: performance.now() };
    };
    const focus = (side?: "P" | "S", instant = false) => {
      const act = [...cellsRef.current].find(([, v]) => v.state === "active");
      const t = act ? byId.get(act[0]) : undefined;
      if (!side && t) {
        const c = centerOf(t);
        const s = t.side === "S" ? 1 : -1;
        // 작업 칸 정면 가까이 (재홍 요청 크기: 칸 4개쯤이 화면 가운데 크게)
        // 첫 크기 고정 (재홍 2026-12-15 스샷 기준: 넓은 화면에서 칸 4개가 가로의 약 15%).
        // 화면 비율이 달라도 가로 대비 같은 크기로 보이게 거리를 맞춘다
        const k = THREE.MathUtils.clamp(2.2 / (camera.aspect || 2.2), 12 / 14, 2.5);
        const pos = new THREE.Vector3(c.x, c.y, c.z + s * 14 * k);
        if (instant) {
          fly = null;
          lockY = null;
          camera.position.copy(pos);
          controls.target.copy(c);
          controls.update();
        } else flyTo(pos, c);
        return true;
      }
      if (instant) return false; // 칸 그림이 아직 없음 → 다음에 다시
      const sd = side ?? t?.side ?? "P";
      const s = sd === "S" ? 1 : -1;
      flyTo(new THREE.Vector3(0, SHIP_MID_Y, s * 240), new THREE.Vector3(0, SHIP_MID_Y, 0));
      return true;
    };
    focusRef.current = focus;

    // 칸 고르기: 흰 테두리 + 옅은 흰 면
    const select = (id: string | null) => {
      const t = id ? byId.get(id) : undefined;
      const lp: number[] = [], fp: number[] = [];
      if (t) {
        const c = lifted(t).map(([x, y, z]) => {
          const n = normalOf(t).multiplyScalar(0.05);
          return [x + n.x, y + n.y, z + n.z];
        });
        for (const [a, b] of [[0, 1], [1, 2], [2, 3], [3, 0]]) lp.push(...c[a], ...c[b]);
        for (const k of [0, 1, 2, 0, 2, 3]) fp.push(...c[k]);
      }
      const lg = new THREE.BufferGeometry();
      lg.setAttribute("position", new THREE.Float32BufferAttribute(lp, 3));
      selLine.geometry.dispose();
      selLine.geometry = lg;
      const fg = new THREE.BufferGeometry();
      fg.setAttribute("position", new THREE.Float32BufferAttribute(fp, 3));
      selFill.geometry.dispose();
      selFill.geometry = fg;
      setSel(t ? { id: t.id, block: t.block } : null);
    };
    selectRef.current = select;

    // 누르기 (끌어서 돌린 건 무시): 선체 면에 광선을 쏴서 맞은 삼각형 → 칸
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let down: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => {
      down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
    };
    const onUp = (e: PointerEvent) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
      down = null;
      if (!hullMesh) return;
      const r = renderer.domElement.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const hit = ray.intersectObject(hullMesh, false)[0];
      const t = hit?.faceIndex != null ? tileList[Math.floor(hit.faceIndex / 2)] : undefined;
      // 관제·로그 틀: 한 번 클릭으로 그 칸 공정 화면을 연다
      if (t && onOpenCellRef.current) {
        onOpenCellRef.current(t.id);
        return;
      }
      select(t ? t.id : null);
    };
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointerup", onUp);
    // 더블클릭: 그 칸의 공정 화면을 연다
    const onDbl = (e: MouseEvent) => {
      if (!hullMesh) return;
      const r = renderer.domElement.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const hit = ray.intersectObject(hullMesh, false)[0];
      const t = hit?.faceIndex != null ? tileList[Math.floor(hit.faceIndex / 2)] : undefined;
      if (t) {
        select(null); // 첫 클릭으로 뜬 칸 정보 창은 닫는다
        if (onOpenCellRef.current) onOpenCellRef.current(t.id);
        else openAppRef.current({ id: t.id, block: t.block, x: e.clientX - r.left, y: e.clientY - r.top });
      }
    };
    renderer.domElement.addEventListener("dblclick", onDbl);

    loadTiles().then((all) => {
      if (disposed || !all.length) return;
      byId = new Map(all.map((t) => [t.id, t]));
      tileList = all;
      // 선체 면(어둡게, 뒤쪽 선 가림) + 칸 격자 선
      const pos: number[] = [], seg: number[] = [];
      for (const t of all) {
        const c = t.corners;
        pos.push(...c[0], ...c[1], ...c[2], ...c[0], ...c[2], ...c[3]);
        seg.push(...c[0], ...c[1], ...c[0], ...c[3]);
      }
      const sg = new THREE.BufferGeometry();
      sg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      const lg = new THREE.BufferGeometry();
      lg.setAttribute("position", new THREE.Float32BufferAttribute(seg, 3));
      hullMesh = new THREE.Mesh(sg, occMat);
      sg.computeBoundingBox();
      hullBox = sg.boundingBox!.clone();
      scene.add(hullMesh, new THREE.LineSegments(lg, plateMat));
      disposables.push(sg, lg);
      apply(cellsRef.current);
      // 처음 시점: 작업 중 칸이 있는 현 전체
      const act = [...cellsRef.current].find(([, v]) => v.state === "active");
      const sd = (act && byId.get(act[0])?.side) || "P";
      lockY = null;
      camera.position.set(0, SHIP_MID_Y, (sd === "S" ? 1 : -1) * 240);
      controls.target.set(0, SHIP_MID_Y, 0);
    });

    const size = () => {
      const w = host.clientWidth || 800, h = host.clientHeight || 500;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      // 확대 중심을 캔버스 가운데가 아니라 제목 아래 ~ 아래 카드 위 빈 곳의 가운데로
      const top0 = host.getBoundingClientRect().top;
      const headB = host.parentElement?.querySelector(".hs3-head")?.getBoundingClientRect().bottom;
      const cardT = host.parentElement?.querySelector(".hpb")?.getBoundingClientRect().top;
      const freeMid = ((headB ? headB - top0 : 0) + (cardT ? cardT - top0 : h)) / 2;
      camera.setViewOffset(w, h, 0, h / 2 - freeMid, w, h);
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(size);
    ro.observe(host);
    size();

    const v = new THREE.Vector3();
    let raf = 0;
    const t0 = performance.now();
    const loop = () => {
      raf = requestAnimationFrame(loop);
      if (pausedRef.current) return;
      const now = performance.now();
      activeMat.uniforms.uTime.value = (now - t0) / 1000;
      outlineMat.opacity = 0.55 + 0.4 * (0.5 + 0.5 * Math.sin((now - t0) / 260));
      if (fly) {
        const k = Math.min(1, (now - fly.t0) / 700);
        const e = k * k * (3 - 2 * k);
        camera.position.lerpVectors(fly.from, fly.to, e);
        controls.target.lerpVectors(fly.tFrom, fly.tTo, e);
        if (k >= 1) fly = null;
      }
      controls.update();
      // 손으로 끌기는 좌우만: 끌기 시작한 높이에 고정 (카메라도 같이 내려서 시점 유지)
      if (lockY !== null && !fly) {
        const dy = lockY - controls.target.y;
        controls.target.y += dy;
        camera.position.y += dy;
      }
      // 이동 범위: 선체 상자 밖으로 못 나가게 (카메라도 같이 밀어서 시점 유지)
      if (hullBox) {
        const t = controls.target;
        const dx = THREE.MathUtils.clamp(t.x, hullBox.min.x, hullBox.max.x) - t.x;
        const dy = THREE.MathUtils.clamp(t.y, hullBox.min.y, hullBox.max.y) - t.y;
        const dz = THREE.MathUtils.clamp(t.z, hullBox.min.z, hullBox.max.z) - t.z;
        if (dx || dy || dz) {
          t.add(v.set(dx, dy, dz));
          camera.position.add(v);
        }
      }
      // % 판: 멀면 0, 가까워지면 서서히 보이게
      for (const d of decals.values()) {
        const dist = camera.position.distanceTo(d.p);
        const k = THREE.MathUtils.clamp((PCT_FAR - dist) / (PCT_FAR - PCT_NEAR), 0, 1);
        d.mat.opacity = 0.72 * k * k * (3 - 2 * k);
        d.mesh.visible = d.mat.opacity > 0.01;
      }
      // 미리보기 카메라: 작업 칸 면을 정면으로 (면 법선 방향 바깥에서)
      const pv = previewRef.current;
      const pd = pv.on && pv.id ? decals.get(pv.id) : undefined;
      if (pd) {
        const n = normalOf(pd.t);
        const c = pd.t.corners;
        const up = new THREE.Vector3(...c[0]).sub(new THREE.Vector3(...c[3])).normalize();
        pvCam.position.copy(pd.p).addScaledVector(n, 9);
        pvCam.up.copy(up);
        pvCam.lookAt(pd.p);
        // 메인 화면의 카메라 → 칸 네 모서리 (유니티 카메라 절두체처럼)
        const fp: number[] = [];
        for (const q of lifted(pd.t)) fp.push(pvCam.position.x, pvCam.position.y, pvCam.position.z, ...q);
        const fgm = new THREE.BufferGeometry();
        fgm.setAttribute("position", new THREE.Float32BufferAttribute(fp, 3));
        frustum.geometry.dispose();
        frustum.geometry = fgm;
        frustum.computeLineDistances();
        frustum.visible = true;
      } else frustum.visible = false;

      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, host.clientWidth, host.clientHeight);
      renderer.render(scene, camera);

      const w = host.clientWidth, h = host.clientHeight;
      const line = leaderRef.current, dot = leaderDotRef.current;
      if (pd) {
        // 연결선: 메인 화면의 작업 칸 → 구석 미리보기 창. 창은 칸 반대쪽 구석에 둬서 칸을 가리지 않게
        v.copy(pd.p).project(camera);
        const sx = ((v.x + 1) / 2) * w, sy = ((1 - v.y) / 2) * h;
        const onLeft = sx > w / 2;
        const vx = onLeft ? 14 : w - PV_W - 14;
        if (pvBoxRef.current) pvBoxRef.current.style.left = `${vx}px`;
        const rx = onLeft ? vx + PV_W : vx, ry = h - PV_H - 52;
        if (line && dot) {
          line.setAttribute("x1", sx.toFixed(1));
          line.setAttribute("y1", sy.toFixed(1));
          line.setAttribute("x2", String(rx));
          line.setAttribute("y2", String(ry));
          dot.setAttribute("cx", sx.toFixed(1));
          dot.setAttribute("cy", sy.toFixed(1));
          line.style.display = dot.style.display = v.z > 1 ? "none" : "";
        }
        // 구석 미리보기: 같은 renderer 로 오른쪽 아래 사각형에만 그린다 (마우스 올린 동안만)
        const vy = 52; // 아래에서 (범례 위)
        pvCam.aspect = PV_W / PV_H;
        pvCam.updateProjectionMatrix();
        const saved = pd.mat.opacity, savedVis = pd.mesh.visible, savedF = frustum.visible;
        pd.mat.opacity = 0.85;
        pd.mesh.visible = true;
        frustum.visible = false;
        renderer.setScissorTest(true);
        renderer.setViewport(vx, vy, PV_W, PV_H);
        renderer.setScissor(vx, vy, PV_W, PV_H);
        renderer.setClearColor(0x050b16, 1);
        renderer.render(scene, pvCam);
        renderer.setClearColor(0x000000, 0);
        renderer.setScissorTest(false);
        pd.mat.opacity = saved;
        pd.mesh.visible = savedVis;
        frustum.visible = savedF;
      } else if (line && dot) {
        line.style.display = dot.style.display = "none";
      }
    };
    loop();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointerup", onUp);
      renderer.domElement.removeEventListener("dblclick", onDbl);
      applyRef.current = null;
      selectRef.current = null;
      focusRef.current = null;
      for (const m of [fill, edgeGlow, frustum, active, outline, selLine, selFill]) m.geometry.dispose();
      for (const d of decals.values()) {
        d.mesh.geometry.dispose();
        d.mat.dispose();
        d.tex.dispose();
      }
      for (const d of disposables) d.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === host) host.removeChild(renderer.domElement);
    };
  }, []);

  const counts = useMemo(() => {
    const c: Record<CellState, number> = { done: 0, repeat: 0, problem: 0, active: 0 };
    for (const v of cells.values()) c[v.state]++;
    return c;
  }, [cells]);

  // 미리보기 대상: 작업 중 칸들 (여러 개면 탭으로 고름)
  const activeIds = useMemo(() => [...cells].filter(([, v]) => v.state === "active").map(([k]) => k), [cells]);
  const pvId = activeIds.length ? activeIds[pvIdx % activeIds.length] : null;
  useEffect(() => {
    previewRef.current = { on: preview, id: pvId };
  }, [preview, pvId]);
  const openPreview = () => {
    if (noPreview) return;
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    closeTimer.current = null;
    setPreview(true);
  };
  // 범례 → 미리보기 창으로 마우스를 옮기는 사이 닫히지 않게 잠깐 기다린다
  const closePreview = () => {
    if (pinPreview) return; // 늘 띄우는 설정이면 닫지 않는다
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setPreview(false), 220);
  };
  const pvInfo = pvId ? cells.get(pvId) : undefined;
  const hasActive = [...cells.values()].some((v) => v.state === "active");
  useEffect(() => {
    if (pinPreview) setPreview(hasActive);
  }, [pinPreview, hasActive]);

  const toggleFull = () => {
    const el = wrapRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.();
  };

  return (
    <div ref={wrapRef} className={`panel hs3 ${full ? "hs3-full" : ""} ${app && !appClosing ? "hs3-app-open" : ""}`}>
      <div className="hs3-scene">
      <div ref={hostRef} className="hs3-canvas" />
      <svg className="hs3-leader" aria-hidden="true">
        <line ref={leaderRef} style={{ display: "none" }} />
        <circle ref={leaderDotRef} r={4} style={{ display: "none" }} />
      </svg>
      {preview && pvId && (
        <div ref={pvBoxRef} className="hs3-pv" style={{ width: PV_W, height: PV_H }} onMouseEnter={openPreview} onMouseLeave={closePreview}>
          <div className="hs3-pv-head">
            <span>
              작업 칸 정면 · <b>{pvId}</b>
            </span>
            <span>
              {pvInfo?.pct != null ? `${Math.round(pvInfo.pct)}%` : ""}
              {pvInfo?.task ? ` · ${pvInfo.task}` : ""}
            </span>
          </div>
          {activeIds.length > 1 && (
            <div className="hs3-pv-tabs">
              {activeIds.map((id, i) => (
                <button key={id} type="button" className={id === pvId ? "on" : ""} onClick={() => setPvIdx(i)}>
                  {id}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="hs3-head">
        <h3>선체 작업 진행 (3D)</h3>
        {demo && <span className="hs3-demo" title="백엔드에 연결하지 않아 예시 진행을 보여 줍니다">예시 데이터</span>}
        {!demo && isBackendDemo() && <span className="hs3-demo" title="DEMO 모드: 백엔드의 시연 DB 기록을 보여 줍니다">시연 데이터</span>}
      </div>
      <div className="hs3-tools">
        <button type="button" className="btn btn-xs btn-ghost" onClick={() => focusRef.current?.("P")} title="좌현 전체 보기">좌현 P</button>
        <button type="button" className="btn btn-xs btn-ghost" onClick={() => focusRef.current?.("S")} title="우현 전체 보기">우현 S</button>
        <button type="button" className="btn btn-xs btn-ghost" onClick={() => focusRef.current?.()} title="작업 중 칸으로 가까이">
          <Crosshair size={13} /> 작업 칸
        </button>
        <button type="button" className="btn btn-xs btn-ghost" onClick={toggleFull} title={full ? "전체 화면 끝내기" : "전체 화면"}>
          {full ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
        </button>
      </div>
      {/* 배 아래 가운데 한 곳: 전체 진행 막대 + 작업 중 배지(마우스 → 미리보기) + 색 뜻(범례)은 마우스 올릴 때만 */}
      {footer ? (
        // 관제 화면(재홍): 부모가 만든 요약판(전체 진행·작업 시간·남은 시간)을 그대로 띄운다. 범례·작업 중 배지는 뺌
        <div className="hpb hs3-sum">{footer}</div>
      ) : (
      <HullProgressBar cells={cells} footer={footer}>
        <span
          className={`hs3-chip-active ${preview ? "on" : ""}`}
          onMouseEnter={openPreview}
          onMouseLeave={closePreview}
          title="마우스를 올리면 작업 중 칸을 정면에서 본 미리보기"
        >
          <i className="hs3-sw-active" />
          작업 중 <b>{counts.active}</b>
        </span>
        <span className="hs3-key" tabIndex={0} aria-label="색 범례">
          범례 ⓘ
          <span className="hs3-key-pop" role="tooltip">
            {/* 색은 완료 vs 미완료 두 가지 (여러 번 했어도 통과면 완료) */}
            <span>
              <i className="hs3-sw-neon" style={{ ["--c" as string]: CELL_STYLE.done.color }} />
              {CELL_STYLE.done.label} <b>{counts.done + counts.repeat + counts.problem}</b>
            </span>

            <span>
              <i className="hs3-sw-active" />
              작업 중 (파랑이 왼쪽→오른쪽으로 칠해짐) <b>{counts.active}</b>
            </span>
          </span>
        </span>
      </HullProgressBar>
      )}
      {sel && <CellDetail id={sel.id} block={sel.block} info={cells.get(sel.id)} demo={demo} onClose={() => selectRef.current?.(null)} />}
      <div className="hs3-help">{onOpenCell ? "클릭 = 그 칸 공정 화면" : "클릭 = 칸 정보 · 더블클릭 = 공정 화면"} · 끌기 = 좌우 이동 · 휠 = 확대/축소 · "작업 칸" = 처음 크기로</div>
      </div>
      {app && (
        <>
          {/* 아래로 밀려난 선체 띠: 누르면 돌아간다 */}
          <button type="button" className="hs3-back-strip" onClick={closeApp}>
            선체 3D · 눌러서 돌아가기
          </button>
          <div className="hs3-app" style={{ transformOrigin: `${app.x}px ${app.y}px` }}>
            <CellDetailView
              cellId={app.id}
              block={app.block}
              info={cells.get(app.id)}
              demo={demo}
              client={client}
              runs={runs ?? []}
              closing={appClosing}
              onClose={closeApp}
            />
          </div>
        </>
      )}
    </div>
  );
}

/** 누른 칸 상세: 진행 중 작업 · 진행률 · 실패 횟수 · 작업 횟수 · 마지막 실패 이유 */
function CellDetail({ id, block, info, demo, onClose }: { id: string; block?: string; info?: CellInfo; demo: boolean; onClose: () => void }) {
  const st = info ? CELL_STYLE[info.state] : null;
  const pct = info?.state === "active" ? info.pct : info && info.state !== "problem" ? 100 : info?.pct;
  return (
    <div className="hs3-detail" role="dialog" aria-label={`칸 ${id} 상세`}>
      <div className="hs3-detail-head">
        <div>
          <strong>{id}</strong>
          {block && <span>블록 {block}</span>}
        </div>
        <button type="button" className="btn btn-xs btn-ghost" onClick={onClose} aria-label="닫기">
          <X size={14} />
        </button>
      </div>
      {!info ? (
        <p className="hs3-detail-empty">아직 작업 기록이 없는 칸이에요.</p>
      ) : (
        <>
          <span className={`hs3-chip hs3-chip-${info.state}`} style={{ borderColor: st!.color, color: st!.color }}>
            {st!.label}
            {info.result && info.result !== st!.label ? ` · ${info.result}` : ""}
          </span>
          <dl>
            <div>
              <dt>{info.state === "active" ? "진행 중 작업" : "마지막 작업"}</dt>
              <dd>{info.task ?? "-"}</dd>
            </div>
            <div>
              <dt>진행률</dt>
              <dd>
                {pct != null ? `${Math.round(pct)}%` : "-"}
                {pct != null && (
                  <span className="hs3-bar">
                    <i style={{ width: `${Math.max(0, Math.min(100, pct))}%`, background: st!.color }} />
                  </span>
                )}
              </dd>
            </div>
            <div>
              <dt>실패 횟수</dt>
              <dd className={(info.fails ?? 0) > 0 ? "bad" : ""}>{info.fails != null ? `${info.fails}회` : "-"}</dd>
            </div>
            <div>
              <dt>작업 횟수</dt>
              <dd>
                {info.runs}회{info.passes != null ? ` (통과 ${info.passes})` : ""}
                {info.rework ? ` · 재작업 ${info.rework}` : ""}
              </dd>
            </div>
            {info.lastFail && (
              <div>
                <dt>마지막 실패</dt>
                <dd className="bad">{info.lastFail}</dd>
              </div>
            )}
            {info.runId != null && (
              <div>
                <dt>작업 번호</dt>
                <dd>{info.runId}</dd>
              </div>
            )}
          </dl>
        </>
      )}
      {demo && <p className="hs3-detail-note">예시 데이터</p>}
    </div>
  );
}
