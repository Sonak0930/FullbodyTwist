import { useEffect, useMemo, useState } from "react";
import type { WorkQuadrant } from "../../../shared/infrastructure/tabletSync";

/**
 * 작업 위치 미니 카드 2차 안 (글자 최소 · 작은 칸 안에서 배 전체 중 지금 위치가 한눈에).
 *  d 측면 실루엣: 작업 현측을 밖에서 본 배 옆모습(칸 데이터로 그림) 위에 지금 칸 + 십자선
 *  e 평면도 + 높이: 위에서 본 배 윤곽에 현측·길이 위치, 오른쪽 막대에 높이
 * 칸 데이터: public/kcs_sim/kcs_tiles.json (VESSEL LOCATOR와 같음)
 */
interface T { id: string; side: "P" | "S"; row: number; col: number; x: [number, number]; z: number; c: [number, number, number]; girth: [number, number] }

let cache: Promise<T[]> | null = null;
const load = () =>
  (cache ??= fetch("/kcs_sim/kcs_tiles.json")
    .then((r) => (r.ok ? r.json() : []))
    .then((a: T[]) => a.map(({ id, side, row, col, x, z, c, girth }) => ({ id, side, row, col, x, z, c, girth })))
    .catch(() => []));

const X0 = -8, X1 = 240, ZMAX = 24;
const QUADS: WorkQuadrant[] = ["q1", "q2", "q3", "q4"];

function Quad({ q }: { q: WorkQuadrant }) {
  return (
    <span className="lm-quad">
      {QUADS.map((k) => <i key={k} className={q === "full" || q === k ? "on" : ""} />)}
    </span>
  );
}

export function LocMini({ tileId, quadrant, cellLabel, variant }: { tileId: string; quadrant: WorkQuadrant; cellLabel: string; variant: "d" | "e" }) {
  const [tiles, setTiles] = useState<T[]>([]);
  useEffect(() => { load().then(setTiles); }, []);
  const cur = useMemo(() => tiles.find((t) => t.id === tileId), [tiles, tileId]);
  const side = cur?.side ?? "P";
  // 좌현은 밖에서 보면 선수가 왼쪽 → x를 뒤집는다
  const VX = 3; // 높이 과장 배율
  const dH = ZMAX * VX + 4;
  const fx = (x: number) => (side === "P" ? X1 - x : x - X0);
  const fy = (z: number) => dH - 2 - z * VX;
  const hull = useHull(tiles, side, fx, fy, VX);
  const eH = 44;
  const deck = useMemo(() => {
    const pts = (s: "P" | "S") =>
      tiles.filter((t) => t.side === s && t.row === 0).sort((a, b) => a.c[0] - b.c[0]).map((t) => [t.c[0] + 121, t.c[2]] as const);
    const p = pts("P"), st = pts("S").reverse();
    if (!p.length) return "";
    return "M" + [...p, ...st].map(([x, z]) => `${x.toFixed(1)},${(eH / 2 + z).toFixed(1)}`).join(" L") + " Z";
  }, [tiles]);
  const edgeZ = useMemo(() => {
    if (!cur) return 0;
    const e = tiles.find((t) => t.side === cur.side && t.col === cur.col && t.row === 0);
    return e ? e.c[2] : cur.side === "P" ? -16 : 16;
  }, [tiles, cur]);

  if (variant === "d") {
    const W = X1 - X0, H = dH;
    const cx = cur ? fx((cur.x[0] + cur.x[1]) / 2) : 0, cy = cur ? fy(cur.z) : 0;
    return (
      <div className="lm lm-d">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" className="lm-svg">
          <path d={hull} className="lm-hull" />
          {cur && (
            <g>
              <line x1={cx} y1={0} x2={cx} y2={H} className="lm-cross" />
              <line x1={0} y1={cy} x2={W} y2={cy} className="lm-cross" />
              <circle cx={cx} cy={cy} r={9} className="lm-pulse" />
              <rect x={cx - 3} y={cy - 3} width={6} height={6} rx={1} className="lm-dot" />
            </g>
          )}
        </svg>
        <span className="lm-id">{cellLabel}</span>
        <span className="lm-side">{side}</span>
        <span className="lm-bow" style={side === "P" ? { left: 6 } : { right: 6 }}>{side === "P" ? "◀" : "▶"}</span>
        <Quad q={quadrant} />
      </div>
    );
  }

  // e: 평면도 + 높이 막대
  const W = X1 - X0, H = eH;
  const px = cur ? cur.c[0] + 121 : 0, pz = H / 2 + edgeZ;
  const zr = cur ? Math.min(1, cur.z / ZMAX) : 0;
  return (
    <div className="lm lm-e">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" className="lm-svg">
        <path d={deck} className="lm-hull" />
        <line x1={4} y1={H / 2} x2={W - 6} y2={H / 2} className="lm-keel" />
        {cur && (
          <g>
            <line x1={px} y1={0} x2={px} y2={H} className="lm-cross" />
            <circle cx={px} cy={pz} r={8} className="lm-pulse" />
            <circle cx={px} cy={pz} r={3.4} className="lm-dot" />
          </g>
        )}
      </svg>
      <div className="lm-gauge" title={cur ? `높이 ${cur.z.toFixed(1)} m` : undefined}>
        <i style={{ bottom: `${zr * 100}%` }} />
      </div>
      <span className="lm-id">{cellLabel}</span>
      <span className="lm-bow" style={{ right: 26 }}>▶</span>
      <Quad q={quadrant} />
    </div>
  );
}

/** 현측 칸들의 (x, z) 범위로 옆모습 윤곽을 만든다: 길이 방향 칸 열마다 가장 높은 점·가장 낮은 점 */
function useHull(tiles: T[], side: "P" | "S", fx: (x: number) => number, fy: (z: number) => number, _vx: number) {
  return useMemo(() => {
    const cols = new Map<number, { x0: number; x1: number; top: number; bot: number }>();
    for (const t of tiles) {
      if (t.side !== side) continue;
      const k = t.col;
      const e = cols.get(k) ?? { x0: t.x[0], x1: t.x[1], top: -1, bot: 99 };
      e.x0 = Math.min(e.x0, t.x[0]); e.x1 = Math.max(e.x1, t.x[1]);
      e.top = Math.max(e.top, t.z + 1); e.bot = Math.min(e.bot, t.z - 1);
      cols.set(k, e);
    }
    const arr = [...cols.entries()].sort((a, b) => a[0] - b[0]).map(([, e]) => e);
    if (!arr.length) return "";
    const top = arr.map((e) => `${fx((e.x0 + e.x1) / 2).toFixed(1)},${fy(e.top).toFixed(1)}`);
    const bot = arr.reverse().map((e) => `${fx((e.x0 + e.x1) / 2).toFixed(1)},${fy(Math.max(0, e.bot)).toFixed(1)}`);
    return `M${top.join(" L")} L${bot.join(" L")} Z`;
  }, [tiles, side]); // eslint-disable-line react-hooks/exhaustive-deps
}
