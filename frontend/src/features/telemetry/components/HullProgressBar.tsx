/**
 * 선체 전체 진행 막대: 선체 겉면 전체 칸(kcs_tiles.json, 양현) 중 작업한 칸 비율 하나만 (색 구분 없음).
 * 작업한 칸 = 끝남·여러 번·문제·작업 중 모두. 머리줄 오른쪽에 부모가 넣는 것(작업 중 배지·범례)을 붙인다.
 * 위치는 부모가 정한다 (루트 className "hpb").
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { loadTiles } from "../../vessel/ui/HoloShipMap";
import { hullRatios, type CellInfo } from "../hullCellStatus";
import "../hullProgressBar.css";

const fmtPct = (v: number) => (v > 0 && v < 0.1 ? "<0.1" : v.toFixed(1));

export function HullProgressBar({ cells, children, footer }: { cells: Map<string, CellInfo>; children?: ReactNode; footer?: ReactNode }) {
  const [tileTotal, setTileTotal] = useState(0);
  useEffect(() => {
    let alive = true;
    loadTiles()
      .then((t) => {
        if (alive) setTileTotal(t.length);
      })
      .catch(() => {
        if (alive) setTileTotal(0);
      });
    return () => {
      alive = false;
    };
  }, []);

  const r = useMemo(() => hullRatios(cells, tileTotal > 0 ? tileTotal : cells.size), [cells, tileTotal]);

  return (
    <div className="hpb" role="group" aria-label="선체 전체 진행">
      <div className="hpb-head">
        <span className="hpb-title">선체 전체 진행</span>
        <span className="hpb-count">
          {r.touched.toLocaleString()} / {r.total.toLocaleString()}칸 (<b>{fmtPct(r.touchedPct)}%</b>)
        </span>
        {children && <span className="hpb-extra">{children}</span>}
      </div>
      <div
        className="hpb-bar"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(r.touchedPct * 10) / 10}
        aria-valuetext={`작업한 칸 ${r.touched}/${r.total} (${fmtPct(r.touchedPct)}%)`}
        title={`작업한 칸 ${r.touched}/${r.total} · ${fmtPct(r.touchedPct)}%`}
      >
        <i className={`hpb-seg hpb-one${r.touched > 0 ? " on" : ""}`} style={{ flexBasis: `${r.touchedPct}%` }} />
        <i className="hpb-seg hpb-rest" />
      </div>
      {footer && <div className="hpb-foot">{footer}</div>}
    </div>
  );
}
