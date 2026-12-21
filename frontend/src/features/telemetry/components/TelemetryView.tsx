import { useState } from "react";
import { AlertTriangle, LayoutDashboard, RadioTower } from "lucide-react";
import type { DataSourceMode } from "../../../types";
import type { TelemetryState } from "../types";
import { KpiCards } from "./KpiCards";
import { ProgressTree } from "./ProgressTree";
import { WorkLogTable } from "./WorkLogTable";
import { HistoryControl, LiveControl } from "./ControlRoom";
import { FlowChartPanel } from "./FlowChartPanel";
import { FlowControlPreview } from "./FlowControlPreview";
import { ControlShell } from "./ControlShell";
import { ControlShellJaemin } from "./ControlShellJaemin";

/** 비교용: 주소 끝에 ?view=jaemin 을 붙이면 재민 관제(main + 디자인 1차)를 띄운다. 평소엔 내 관제 */
const SHOW_JAEMIN = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("view") === "jaemin";
import { HullStatus3D } from "./HullStatus3D";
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

/** true 면 새 관제·로그 화면([운영 | 진단]). 예전 화면으로 되돌리려면 false */
const USE_CONTROL_SHELL = true;

/** 텔레메트리 탭 화면 전체. 배치만 하고 각 칸은 하위 컴포넌트가 그린다. */
export function TelemetryView({ dataSource, telemetry, onSwitchDemo, fastapiUrl }: TelemetryViewProps) {
  const { progress, results, reviewsRaw, error, refresh } = telemetry;
  const isLive = dataSource === "fastapi" && Boolean(fastapiUrl);
  const [preview, setPreview] = useState(false); // 새 관제 화면 미리보기 (예시 데이터). 지우려면 이 줄과 아래 preview 관련 줄 삭제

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

  // 내 관제는 DEMO 여도 띄운다 (백엔드 주소 기본값 /api 로 붙음). 재민 관제는 ?view=jaemin 일 때만
  if (USE_CONTROL_SHELL && !SHOW_JAEMIN) {
    return <ControlShell key={dataSource} baseUrl={fastapiUrl || "/api"} dataSource={dataSource} telemetry={telemetry} />;
  }

  if (USE_CONTROL_SHELL && isLive) {
    return SHOW_JAEMIN ? (
      <ControlShellJaemin baseUrl={fastapiUrl!} dataSource={dataSource} telemetry={telemetry} />
    ) : (
      <ControlShell baseUrl={fastapiUrl!} dataSource={dataSource} telemetry={telemetry} />
    );
  }

  if (preview) return <FlowControlPreview onClose={() => setPreview(false)} />;

  return (
    <div className="monitoring-stack">
      {/* 데모 모드: 3D 선체 칸 상태 (예시 진행) */}
      <HullStatus3D />
      <div className="panel" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.6rem" }}>
        <span className="text-muted">새 관제 화면 디자인을 미리 볼 수 있어요. 예시 데이터라 아무것도 바뀌지 않아요.</span>
        <button type="button" className="btn btn-xs btn-primary" onClick={() => setPreview(true)}>
          <LayoutDashboard size={13} /> 새 관제 화면 미리보기
        </button>
      </div>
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
            <RadioTower size={14} /> 관제 칸(현재 작업 · 확인 필요 · 작업 흐름도 · 환경 달력 · 검사 결과)은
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

      <WorkLogTable logs={results.logs} rawProgress={progress.raw} rawResults={results.raw} />
    </div>
  );
}
