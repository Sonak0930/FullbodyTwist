import { CheckCircle2 } from "lucide-react";
import type { InspectionItem } from "../types";

interface InspectionScoreChartProps {
  inspections: InspectionItem[];
}

/** 품질 검사 점수 vs 완료 기준 (재검사 이력 포함) */
export function InspectionScoreChart({ inspections }: InspectionScoreChartProps) {
  return (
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
  );
}
