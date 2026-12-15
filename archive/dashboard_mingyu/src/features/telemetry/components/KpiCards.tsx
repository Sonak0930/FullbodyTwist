import type { ProgressData, ResultsData } from "../types";

interface KpiCardsProps {
  progress: ProgressData;
  results: ResultsData;
}

/** 상단 4칸: 전체 진행률 · 현재 공정 · 검사 합격률 · 재작업 누적 */
export function KpiCards({ progress, results }: KpiCardsProps) {
  const inspections = results.inspections;
  const passCount = inspections.filter((i) => i.passed).length;
  const passRate = inspections.length ? ((passCount / inspections.length) * 100).toFixed(1) : "0.0";
  const reworkTotal = inspections.reduce((sum, i) => sum + i.rework_count, 0);

  return (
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
  );
}
