import { Activity, RefreshCw } from "lucide-react";
import type { ProgressData } from "../types";

interface ProcessProgressChartProps {
  progress: ProgressData;
  onRefresh: () => void;
}

/** 공정별 진행률 막대 (B1~E4·E5 · 15단계) */
export function ProcessProgressChart({ progress, onRefresh }: ProcessProgressChartProps) {
  return (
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
  );
}
