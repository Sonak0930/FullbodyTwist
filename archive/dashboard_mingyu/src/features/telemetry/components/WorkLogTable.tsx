import { useState } from "react";
import type { LogEntry } from "../types";

interface WorkLogTableProps {
  logs: LogEntry[];
  /** 디버깅용 원시 JSON (GET /progress, GET /results) */
  rawProgress: unknown;
  rawResults: unknown;
}

/** 시간순 작업 로그 (레벨 필터 · 검색) + 원시 API JSON 토글 */
export function WorkLogTable({ logs, rawProgress, rawResults }: WorkLogTableProps) {
  const [levelFilter, setLevelFilter] = useState("ALL");
  const [search, setSearch] = useState("");
  const [showRaw, setShowRaw] = useState(false);

  const filteredLogs = logs.filter((row) => {
    if (levelFilter !== "ALL" && row.level !== levelFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        row.message.toLowerCase().includes(q) ||
        row.process.toLowerCase().includes(q) ||
        row.fsm_state.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="panel log-panel">
      <div className="block-head">
        <h3>시간순 작업 로그</h3>
        <div className="toolbar-group">
          <select value={levelFilter} onChange={(e) => setLevelFilter(e.target.value)}>
            <option value="ALL">전체 레벨</option>
            <option value="INFO">INFO</option>
            <option value="WARNING">WARNING</option>
            <option value="ERROR">ERROR</option>
          </select>
          <input
            type="text"
            placeholder="공정·FSM·메시지 검색..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>시각</th>
              <th>레벨</th>
              <th>공정</th>
              <th>FSM</th>
              <th>메시지</th>
            </tr>
          </thead>
          <tbody>
            {filteredLogs.map((row, idx) => (
              <tr key={`${row.timestamp}-${idx}`}>
                <td className="mono">{row.timestamp}</td>
                <td>
                  <span className={`lvl-tag lvl-${row.level.toLowerCase()}`}>{row.level}</span>
                </td>
                <td>{row.process}</td>
                <td className="mono">{row.fsm_state}</td>
                <td>{row.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="raw-toggle">
        <button type="button" className="btn btn-xs btn-ghost" onClick={() => setShowRaw((s) => !s)}>
          {showRaw ? "원시 API JSON 숨기기" : "원시 API JSON 확인 (FastAPI 연동 디버깅)"}
        </button>
        {showRaw && (
          <div className="raw-grid">
            <pre>{JSON.stringify(rawProgress, null, 2)}</pre>
            <pre>{JSON.stringify(rawResults, null, 2)}</pre>
          </div>
        )}
      </div>
    </div>
  );
}
