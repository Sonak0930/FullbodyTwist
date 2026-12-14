import { AlertTriangle, RadioTower } from "lucide-react";
import type { DataSourceMode } from "../../../types";
import type { TelemetryState } from "../types";
import { KpiCards } from "./KpiCards";
import { ProgressTree } from "./ProgressTree";
import { FlowProcessTable } from "./FlowProcessTable";
import { WorkLogTable } from "./WorkLogTable";
import { HistoryControl, LiveControl } from "./ControlRoom";
import { FlowChartPanel } from "./FlowChartPanel";
import "../telemetry.css";

interface TelemetryViewProps {
  dataSource: DataSourceMode;
  /** useTelemetry() 의 반환값 그대로 */
  telemetry: TelemetryState;
  /** LIVE 실패 시 "데모 모드 전환" 버튼 */
  onSwitchDemo: () => void;
  /** 우리 백엔드 주소. LIVE 일 때 관제 칸(현재 작업·흐름도·환경 달력·모터 추종 …)이 직접 조회한다 */
  fastapiUrl?: string;
}

/** 텔레메트리 탭 화면 전체. 배치만 하고 각 칸은 하위 컴포넌트가 그린다. */
export function TelemetryView({ dataSource, telemetry, onSwitchDemo, fastapiUrl }: TelemetryViewProps) {
  const { progress, results, reviewsRaw, error, refresh } = telemetry;
  const isLive = dataSource === "fastapi" && Boolean(fastapiUrl);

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

      {isLive ? (
        <>
          <LiveControl baseUrl={fastapiUrl!} />
          <FlowChartPanel baseUrl={fastapiUrl!} />
        </>
      ) : (
        <div className="panel cr-demo-note">
          <span>
            <RadioTower size={14} /> 관제 칸(현재 작업 · 확인 필요 · 작업 흐름도 · 환경 달력 · 검사 결과 · 모터 추종 · 사진)은
            LIVE 모드에서 FastAPI 백엔드 기록으로 보여요.
          </span>
        </div>
      )}

      <ProgressTree
        dataSource={dataSource}
        progressRaw={progress.raw}
        resultsRaw={results.raw}
        reviewsRaw={reviewsRaw}
        onRefresh={refresh}
      />

      {isLive && <HistoryControl baseUrl={fastapiUrl!} />}

      <FlowProcessTable progress={progress} />

      <WorkLogTable logs={results.logs} rawProgress={progress.raw} rawResults={results.raw} />
    </div>
  );
}
