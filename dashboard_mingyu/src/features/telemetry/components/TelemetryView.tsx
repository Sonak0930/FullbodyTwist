import { AlertTriangle } from "lucide-react";
import type { DataSourceMode } from "../../../types";
import type { TelemetryState } from "../types";
import { KpiCards } from "./KpiCards";
import { ProcessProgressChart } from "./ProcessProgressChart";
import { InspectionScoreChart } from "./InspectionScoreChart";
import { FlowProcessTable } from "./FlowProcessTable";
import { WorkLogTable } from "./WorkLogTable";
import "../telemetry.css";

interface TelemetryViewProps {
  dataSource: DataSourceMode;
  /** useTelemetry() 의 반환값 그대로 */
  telemetry: TelemetryState;
  /** LIVE 실패 시 "데모 모드 전환" 버튼 */
  onSwitchDemo: () => void;
}

/** 텔레메트리 탭 화면 전체. 배치만 하고 각 칸은 하위 컴포넌트가 그린다. */
export function TelemetryView({ dataSource, telemetry, onSwitchDemo }: TelemetryViewProps) {
  const { progress, results, error, refresh } = telemetry;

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

      <KpiCards progress={progress} results={results} />

      <div className="charts-grid">
        <ProcessProgressChart progress={progress} onRefresh={refresh} />
        <InspectionScoreChart inspections={results.inspections} />
      </div>

      <FlowProcessTable progress={progress} />

      <WorkLogTable logs={results.logs} rawProgress={progress.raw} rawResults={results.raw} />
    </div>
  );
}
