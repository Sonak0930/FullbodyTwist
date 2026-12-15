/**
 * 선체 미니맵: 작업 단위 칸(cell_id, 예 S-c40-r03)이 작업될 때마다 칠해지는 읽기 전용 그림 (글자 없이 색으로만).
 * - 칸 위치: public/kcs_sim/kcs_tiles.json 의 칸 모서리 (길이 방향 × 높이) 를 옆에서 본 모습으로 그린다. 이 파일은 읽기만 한다.
 * - 칸 색: 통과 = 초록, 지금 작업 중 = 강조색(하늘), 확인대기 = 노랑, 중단·기록 끊김 = 옅은 회색, 아직 = 어두운 회색.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { BackendClient, BProgress } from "../api/backendClient";

interface Tile {
  id: string;
  side: "P" | "S";
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

let tilesCache: Promise<Tile[]> | null = null;
function loadTiles(): Promise<Tile[]> {
  if (!tilesCache) {
    tilesCache = fetch("/kcs_sim/kcs_tiles.json")
      .then((r) => (r.ok ? r.json() : []))
      .then((all: { id: string; side: "P" | "S"; corners: number[][] }[]) =>
        all.map((t) => {
          const xs = t.corners.map((c) => c[0]);
          const zs = t.corners.map((c) => c[1]);
          return { id: t.id, side: t.side, x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
        })
      )
      .catch(() => []);
  }
  return tilesCache;
}

type Cls = "done" | "cur" | "review" | "stop";
const COLOR: Record<Cls, string> = { done: "#10b981", cur: "#38bdf8", review: "#f59e0b", stop: "#5d6c82" };
const BASE = "#1b2433";
const baseId = (id: string) => id.replace(/-(tl|tr|bl|br)$/, "");

function classOf(result: string): Cls {
  if (result === "통과") return "done";
  if (result === "확인대기") return "review";
  if (result === "진행중") return "cur";
  return "stop";
}

/** 칸 → 상태 (같은 칸을 여러 번 했으면 가장 나중 작업 기준). 2D 미니맵과 3D 배가 같이 쓴다 */
export function useHullStatus(client: BackendClient, currentCell: string | null, currentResult: string | null) {
  const [runs, setRuns] = useState<BProgress["runs"]>([]);
  useEffect(() => {
    let alive = true;
    const pull = () =>
      client
        .get<BProgress>("/progress")
        .then((p) => alive && setRuns(p.runs))
        .catch(() => undefined);
    void pull();
    const id = window.setInterval(pull, 6000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [client]);
  return useMemo(() => {
    const m = new Map<string, Cls>();
    [...runs].sort((a, b) => a.started_at.localeCompare(b.started_at)).forEach((r) => r.cell_id && m.set(baseId(r.cell_id), classOf(r.result)));
    if (currentCell) m.set(baseId(currentCell), currentResult === "확인대기" ? "review" : "cur");
    return m;
  }, [runs, currentCell, currentResult]);
}
export type HullCls = Cls;

export function HullMiniMap({ client, currentCell, currentResult }: { client: BackendClient; currentCell: string | null; currentResult: string | null }) {
  const [tiles, setTiles] = useState<Tile[]>([]);
  const [runs, setRuns] = useState<BProgress["runs"]>([]);
    const [side, setSide] = useState<"P" | "S">(currentCell?.startsWith("P") ? "P" : "S"); // 기본은 지금 작업 중인 현
  const [boxW, setBoxW] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let alive = true;
    void loadTiles().then((t) => alive && setTiles(t));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const pull = () =>
      client
        .get<BProgress>("/progress")
        .then((p) => alive && setRuns(p.runs))
        .catch(() => undefined);
    void pull();
    const id = window.setInterval(pull, 6000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [client]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBoxW(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 칸 → 상태 (같은 칸을 여러 번 했으면 가장 나중 작업 기준)
  const status = useMemo(() => {
    const m = new Map<string, Cls>();
    [...runs].sort((a, b) => a.started_at.localeCompare(b.started_at)).forEach((r) => r.cell_id && m.set(baseId(r.cell_id), classOf(r.result)));
    if (currentCell) m.set(baseId(currentCell), currentResult === "확인대기" ? "review" : "cur");
    return m;
  }, [runs, currentCell, currentResult]);

  // S·P 버튼으로 한 현씩 본다. 크기는 "얼마나 칠해졌나"만 보이면 되므로 작게
  const bounds = useMemo(() => {
    if (tiles.length === 0) return null;
    return {
      x0: Math.min(...tiles.map((t) => t.x0)),
      x1: Math.max(...tiles.map((t) => t.x1)),
      z0: Math.min(...tiles.map((t) => t.z0)),
      z1: Math.max(...tiles.map((t) => t.z1)),
    };
  }, [tiles]);
  const SIDE_H = bounds && boxW ? Math.max(50, Math.min(84, Math.round(((bounds.z1 - bounds.z0) / (bounds.x1 - bounds.x0)) * boxW * 3))) : 40;
  const H = SIDE_H;

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !bounds || !boxW) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = boxW * dpr;
    cv.height = H * dpr;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, boxW, H);
    const sx = (boxW - 4) / (bounds.x1 - bounds.x0);
    const sz = (SIDE_H - 2) / (bounds.z1 - bounds.z0);
    ([side] as const).forEach((sd) => {
      const oy = 0;
      const px = (x: number) => 2 + (x - bounds.x0) * sx;
      const py = (z: number) => oy + SIDE_H - 1 - (z - bounds.z0) * sz; // 위쪽이 높은 곳
      const rect = (t: Tile): [number, number, number, number] => [px(t.x0) + 0.3, py(t.z1) + 0.3, Math.max(1, (t.x1 - t.x0) * sx - 0.6), Math.max(1, (t.z1 - t.z0) * sz - 0.6)];
      const view = tiles.filter((t) => t.side === sd);
      ctx.fillStyle = BASE;
      view.forEach((t) => {
        if (!status.has(baseId(t.id))) ctx.fillRect(...rect(t));
      });
      const cur: [number, number, number, number][] = [];
      view.forEach((t) => {
        const cls = status.get(baseId(t.id));
        if (!cls) return;
        const r = rect(t);
        ctx.fillStyle = COLOR[cls];
        ctx.globalAlpha = cls === "stop" ? 0.55 : 0.9;
        ctx.fillRect(...r);
        ctx.globalAlpha = 1;
        if (cls === "cur" || cls === "review") cur.push(r);
      });
      // 지금 칸: 흰 테두리 (글로우 없이)
      ctx.strokeStyle = "#f1f5f9";
      ctx.lineWidth = 1.3;
      cur.forEach(([x, y, w, h]) => ctx.strokeRect(x - 1, y - 1, w + 2, h + 2));
    });
  }, [tiles, status, bounds, boxW, H, SIDE_H, side]);

  const sideTiles = tiles.filter((t) => t.side === side);
  const total = sideTiles.length;
  const painted = sideTiles.filter((t) => status.has(baseId(t.id))).length;
  const done = sideTiles.filter((t) => status.get(baseId(t.id)) === "done").length;

  return (
    <div className="panel ctl-hull">
      <div className="block-head">
        <h3>선체 작업 진행</h3>
        <div className="ctl-hull-right">
          <span className="kpi-sub">
            통과 {done}칸 · 작업된 칸 {painted}/{total}
          </span>
          <div className="seg-group">
            {(["S", "P"] as const).map((sd) => (
              <button key={sd} type="button" className={`seg-btn ${side === sd ? "active" : ""}`} onClick={() => setSide(sd)}>
                {sd}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div ref={wrapRef} className="ctl-hull-box">
        {tiles.length === 0 ? <p className="text-muted">선체 칸 정보를 불러오는 중…</p> : <canvas ref={canvasRef} style={{ width: "100%", height: H }} role="img" aria-label={`선체 ${side}현 작업 진행 지도`} />}
      </div>
      <div className="ctl-hull-legend">
        <span><i style={{ background: COLOR.cur }} /> 지금</span>
        <span><i style={{ background: COLOR.done }} /> 통과</span>
        <span><i style={{ background: COLOR.review }} /> 확인대기</span>
        <span><i style={{ background: COLOR.stop, opacity: 0.55 }} /> 중단·끊김</span>
        <span><i style={{ background: BASE }} /> 아직</span>
      </div>
    </div>
  );
}
