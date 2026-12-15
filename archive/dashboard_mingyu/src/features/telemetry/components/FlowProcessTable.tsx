import { PROCESS_SPECS } from "../../../api/mockData";
import type { ProgressData } from "../types";

interface FlowProcessTableProps {
  progress: ProgressData;
}

/** 흐름도 기준 공정 목록 (4대 공정 · 15단계). 공정 정의는 앱 공용 PROCESS_SPECS 를 읽기만 한다. */
export function FlowProcessTable({ progress }: FlowProcessTableProps) {
  return (
    <div className="panel log-panel">
      <div className="block-head">
        <h3>흐름도 기준 공정 목록 (4대 공정 · 15단계)</h3>
        <span className="kpi-sub">CAM-1~4 · INS-1~5 · T1~T8</span>
      </div>
      <div className="table-wrap flow-table-wrap">
        <table className="flow-table">
          <thead>
            <tr>
              <th>순서</th>
              <th>구분</th>
              <th>노드</th>
              <th>작업</th>
              <th>공구</th>
              <th>경로</th>
              <th>판정 기준</th>
              <th>검사 장비</th>
              <th>상태</th>
            </tr>
          </thead>
          <tbody>
            {PROCESS_SPECS.map((spec) => {
              const live = progress.processes.find((p) => p.no === spec.no);
              const pct = live?.progress ?? 0;
              const stText = live?.status ?? "대기";
              const stCls =
                pct >= 100
                  ? "lvl-info"
                  : pct > 0
                    ? "lvl-warning"
                    : "flow-status-wait";
              return (
                <tr key={spec.no}>
                  <td className="mono">{spec.no}</td>
                  <td>
                    <span className="phase-badge">{spec.phase}</span>
                  </td>
                  <td className="mono">
                    <strong>{spec.node}</strong>
                  </td>
                  <td>{spec.name}</td>
                  <td>{spec.tool}</td>
                  <td>{spec.path}</td>
                  <td>{spec.criteria}</td>
                  <td className="mono">{spec.inspector}</td>
                  <td>
                    <span className={`lvl-tag ${stCls}`}>
                      {stText} ({pct.toFixed(0)}%)
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
