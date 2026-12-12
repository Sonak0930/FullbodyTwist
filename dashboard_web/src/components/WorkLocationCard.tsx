import { useEffect, useMemo, useState } from "react";
import { STATION_PROCESSES, nextWorkCells, stationOf } from "../lib/workPath";

/**
 * 현재 선박 작업 위치 카드 (UI/UX 검수, 2026-12-12).
 * 예전 3D 홀로 와이어프레임(HoloShipMap.tsx)이 작고 겹쳐서 안 읽힌다는 의견으로 2D로 다시 그렸다.
 *  1) 한 줄 요약: 현측 · 블록 · 칸 (글자 크게)
 *  2) 전개도 띠: 한쪽 현측 전체 칸. 지금 블록은 청록 테두리, 지금 칸은 주황
 *  3) 레일 정지 구역(스테이션) 확대 격자: 지금 칸 주황, 다음 칸은 번호가 칸 안에 (겹치지 않음), 끝난 칸 회색
 *  4) 다음 칸 목록
 * 칸 데이터는 VESSEL LOCATOR와 같은 kcs_tiles.json, 다음 경로는 lib/workPath.ts 의 nextWorkCells.
 * 좌현은 밖에서 보면 선수가 왼쪽, 우현은 선수가 오른쪽 (LOCATOR 화면과 같은 방향).
 */
interface TileRec {
  id: string;
  side: "P" | "S";
  row: number;
  col: number;
  block?: string;
  reach?: string;
}

let tilesCache: Promise<TileRec[]> | null = null;
function loadTiles(): Promise<TileRec[]> {
  if (!tilesCache) {
    tilesCache = fetch("/kcs_sim/kcs_tiles.json")
      .then((r) => (r.ok ? r.json() : []))
      .then((all: TileRec[]) => all.map(({ id, side, row, col, block, reach }) => ({ id, side, row, col, block, reach })))
      .catch(() => []);
  }
  return tilesCache;
}

const NEXT_N = 5;
const shortId = (id: string) => id.replace(/^[PS]-/, "");

export function WorkLocationCard({ tileId }: { tileId: string }) {
  const [tiles, setTiles] = useState<TileRec[]>([]);
  useEffect(() => {
    let alive = true;
    void loadTiles().then((t) => alive && setTiles(t));
    return () => {
      alive = false;
    };
  }, []);

  const cur = useMemo(() => tiles.find((t) => t.id === tileId), [tiles, tileId]);
  const side = cur?.side ?? (tileId.startsWith("S") ? "S" : "P");
  const sideTiles = useMemo(() => tiles.filter((t) => t.side === side), [tiles, side]);
  const next = useMemo(() => (cur ? nextWorkCells(tiles, cur.id, NEXT_N) : []), [tiles, cur]);
  const nextIdx = useMemo(() => new Map(next.map((t, i) => [t.id, i + 1])), [next]);

  if (!sideTiles.length) {
    return <div className="wl-card wl-loading">작업 위치 불러오는 중…</div>;
  }

  const maxCol = Math.max(...sideTiles.map((t) => t.col));
  const maxRow = Math.max(...sideTiles.map((t) => t.row));
  // 좌현: 선수(큰 col)가 왼쪽
  const flip = side === "P";
  const cx = (col: number) => (flip ? maxCol - col : col);

  // ── 2) 전개도 띠 ──
  const SW = 280;
  const SH = 48;
  const cw = SW / (maxCol + 1);
  const ch = SH / (maxRow + 1);

  // ── 3) 레일 정지 스테이션 확대 격자 (lib/workPath.ts stationOf: 4열 ≈ 12 m, 선저 제외) ──
  const st = stationOf(tiles, cur);
  const stCells = st?.cells ?? [];
  const doneIdx = new Set(st && st.pos > 0 ? st.cells.slice(0, st.pos).map((t) => t.id) : []);
  const sc0 = stCells.length ? Math.min(...stCells.map((t) => cx(t.col))) : 0;
  const sc1 = stCells.length ? Math.max(...stCells.map((t) => cx(t.col))) : 0;
  const sr0 = stCells.length ? Math.min(...stCells.map((t) => t.row)) : 0;
  const sr1 = stCells.length ? Math.max(...stCells.map((t) => t.row)) : 0;
  const ZCW = 28;
  const ZCH = 17;
  const ZW = (sc1 - sc0 + 1) * ZCW;
  const ZH = (sr1 - sr0 + 1) * ZCH;
  const stFrom = st ? (flip ? st.colTo : st.colFrom) : 0;
  const stTo = st ? (flip ? st.colFrom : st.colTo) : 0;

  return (
    <div className="wl-card">
      <div className="wl-title">
        <span className="wl-side">{side === "S" ? "우현" : "좌현"}</span>
        <span className="wl-sep">·</span>
        <span>블록 {cur?.block ?? "—"}</span>
        <span className="wl-sep">·</span>
        <strong className="wl-cur">칸 {shortId(tileId)}</strong>
      </div>

      <div className="wl-strip-wrap">
        <div className="wl-ends">
          <span>{flip ? "◀ 선수" : "선미"}</span>
          <span>{flip ? "선미" : "선수 ▶"}</span>
        </div>
        <svg viewBox={`0 0 ${SW} ${SH}`} className="wl-strip" aria-label="현측 전개도에서 현재 위치">
          {sideTiles.map((t) => (
            <rect
              key={t.id}
              x={cx(t.col) * cw}
              y={t.row * ch}
              width={cw - 0.4}
              height={ch - 0.4}
              className={t.reach === "bottom" ? "wl-s-bottom" : "wl-s-cell"}
            />
          ))}
          {stCells.length > 0 && (
            <rect
              x={sc0 * cw - 1}
              y={sr0 * ch - 1}
              width={(sc1 - sc0 + 1) * cw + 2}
              height={(sr1 - sr0 + 1) * ch + 2}
              className="wl-s-block"
            />
          )}
          {cur && <rect x={cx(cur.col) * cw - 1.5} y={cur.row * ch - 1.5} width={cw + 3} height={ch + 3} className="wl-s-cur" />}
        </svg>
      </div>

      <div className="wl-body">
        {stCells.length > 0 && (
          <svg viewBox={`0 0 ${ZW} ${ZH}`} width={ZW} height={ZH} className="wl-zoom" aria-label="현재 레일 정지 구역 칸">
            {stCells.map((t) => {
              const x = (cx(t.col) - sc0) * ZCW;
              const y = (t.row - sr0) * ZCH;
              const isCur = t.id === tileId;
              const n = nextIdx.get(t.id);
              return (
                <g key={t.id}>
                  <rect
                    x={x + 1}
                    y={y + 1}
                    width={ZCW - 2}
                    height={ZCH - 2}
                    rx={2}
                    className={isCur ? "wl-z-cur" : n ? "wl-z-next" : doneIdx.has(t.id) ? "wl-z-done" : "wl-z-cell"}
                  />
                  {n && (
                    <text x={x + ZCW / 2} y={y + ZCH / 2 + 4} textAnchor="middle" className="wl-z-num">
                      {n}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        )}
        <div className="wl-info">
          {st ? (
            <>
              <div className="wl-kv">
                <span>레일 정지</span>
                <strong>
                  S{st.index + 1}
                  <small> / {st.count}</small>
                </strong>
              </div>
              <div className="wl-kv">
                <span>구역 칸</span>
                <strong>
                  {st.pos + 1}
                  <small> / {st.cells.length}</small>
                </strong>
              </div>
              <div className="wl-dim">
                열 c{stFrom}–c{stTo} · 약 12 m
              </div>
            </>
          ) : (
            <div className="wl-dim">레일 정지 구역 밖</div>
          )}
          <div className="wl-legend">
            <span><i className="lg-cur" />지금</span>
            <span><i className="lg-next" />다음</span>
            <span><i className="lg-done" />끝남</span>
          </div>
        </div>
      </div>

      <div className="wl-next">
        <span className="wl-next-k">다음</span>
        {next.length ? (
          next.map((t, i) => (
            <span key={t.id} className="wl-next-c">
              <b>{i + 1}</b>
              {shortId(t.id)}
            </span>
          ))
        ) : (
          <span className="wl-dim">구역 끝 · 처음 칸에서 다음 공정</span>
        )}
      </div>
      <div className="wl-procs" title="레일 정지 구역 안 공정 순서 (국부 보수는 결함 칸만)">
        {STATION_PROCESSES.map((p, i) => (
          <span key={p.name}>
            {i > 0 && <i>→</i>}
            {p.name}
          </span>
        ))}
      </div>
    </div>
  );
}
