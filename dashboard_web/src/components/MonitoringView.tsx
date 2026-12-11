import { useState } from "react";
import { Activity, CheckCircle2, AlertTriangle, RefreshCw } from "lucide-react";
import { PROCESS_SPECS } from "../api/mockData";
import type { DataSourceMode, ProgressData, ResultsData } from "../types";

interface MonitoringViewProps {
  dataSource: DataSourceMode;
  progress: ProgressData | null;
  results: ResultsData | null;
  error: string;
  onRefresh: () => void;
  onSwitchDemo: () => void;
}

export function MonitoringView({
  dataSource,
  progress,
  results,
  error,
  onRefresh,
  onSwitchDemo,
}: MonitoringViewProps) {
  const [levelFilter, setLevelFilter] = useState("ALL");
  const [search, setSearch] = useState("");
  const [showRaw, setShowRaw] = useState(false);

  if (!progress || !results) {
    return (
      <div className="panel empty-state">
        <AlertTriangle size={28} className="text-warn" />
        <p>{error || "FastAPI 서버에서 관제 데이터를 불러오는 중입니다."}</p>
        {dataSource === "fastapi" && (
          <button type="button" className="btn btn-primary" onClick={onSwitchDemo}>
            데모 모드로 전환해 미리보기
          </button>
        )}
      </div>
    );
  }

  const inspections = results.inspections;
  const passCount = inspections.filter((i) => i.passed).length;
  const passRate = inspections.length ? ((passCount / inspections.length) * 100).toFixed(1) : "0.0";
  const reworkTotal = inspections.reduce((sum, i) => sum + i.rework_count, 0);

  const filteredLogs = results.logs.filter((row) => {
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
    <div className="monitoring-stack">
      {error && (
        <div className="alert-banner">
          <span>{error}</span>
          <button type="button" className="btn btn-xs btn-ghost" onClick={onSwitchDemo}>
            데모 모드 전환
          </button>
        </div>
      )}

      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">전체 공정 진행률</span>
          <strong className="kpi-value">{progress.overall_progress.toFixed(1)}%</strong>
          <span className="kpi-sub">흐름도 기준 4대 공정 · 15개 노드 (B1~E4·E5)</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">현재 활성 공정</span>
          <strong className="kpi-value kpi-sm">{progress.current_step}</strong>
          <span className="kpi-sub">FSM: {progress.fsm_state}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">품질 검사 합격률</span>
          <strong className="kpi-value text-ok">{passRate}%</strong>
          <span className="kpi-sub">
            {passCount} / {inspections.length}건 기준 통과
          </span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">재작업 누적</span>
          <strong className="kpi-value text-warn">{reworkTotal}건</strong>
          <span className="kpi-sub">자동 재검사 분기 이력</span>
        </div>
      </div>

      <div className="charts-grid">
        <div className="panel chart-card">
          <div className="block-head">
            <h3>
              <Activity size={16} /> 공정별 진행률 (B1~E4·E5 · 15단계)
            </h3>
            <button type="button" className="btn btn-xs btn-ghost" onClick={onRefresh}>
              <RefreshCw size={12} /> 새로고침
            </button>
          </div>
          <div className="bar-list">
            {progress.processes.map((p) => {
              const color = p.progress >= 100 ? "#10b981" : p.progress > 0 ? "#38bdf8" : "#475569";
              return (
                <div key={p.no} className="bar-row">
                  <div className="bar-meta">
                    <span>
                      {p.no}. {p.name}
                    </span>
                    <span className="bar-val">{p.progress.toFixed(0)}%</span>
                  </div>
                  <div className="bar-track">
                    <div
                      className="bar-fill"
                      style={{ width: `${Math.min(100, p.progress)}%`, backgroundColor: color }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="panel chart-card">
          <div className="block-head">
            <h3>
              <CheckCircle2 size={16} /> 품질 검사 점수 vs 완료 기준 (%)
            </h3>
          </div>
          <div className="inspection-list">
            {inspections.map((item) => (
              <div key={item.no} className="insp-row">
                <div className="bar-meta">
                  <span>
                    {item.no}. {item.process}
                  </span>
                  <span>
                    <strong className={item.passed ? "text-ok" : "text-danger"}>
                      {item.score.toFixed(1)}%
                    </strong>{" "}
                    <span className="text-muted">/ 기준 {item.threshold}%</span>
                  </span>
                </div>
                <div className="bar-track bar-track-rel">
                  <div
                    className="bar-fill"
                    style={{
                      width: `${Math.min(100, item.score)}%`,
                      backgroundColor: item.passed ? "#10b981" : "#ef4444",
                    }}
                  />
                  <div
                    className="threshold-tick"
                    style={{ left: `${Math.min(100, item.threshold)}%` }}
                    title={`완료 기준 ${item.threshold}%`}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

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
              <pre>{JSON.stringify(progress.raw, null, 2)}</pre>
              <pre>{JSON.stringify(results.raw, null, 2)}</pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
