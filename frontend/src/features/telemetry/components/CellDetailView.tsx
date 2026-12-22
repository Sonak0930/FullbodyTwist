/**
 * 칸 더블클릭 → 앱 열리듯 열리는 "칸 작업" 화면 (머메이드 흐름도 기반, 2026-12-15 사용자 결정).
 *  - 가운데: 이 칸의 보호도장 작업 흐름도 (CellFlowView). 노드 색 = 이 칸 단계 상태, 끌어서 위아래로 보고 휠로 확대
 *  - 노드를 누르면 오른쪽에 그 단계 카드 (StageNowPanel): 지금 어떻게 진행되는지 · 회차 막대 · 합격선 · 다음 순서,
 *    통과 못 한 단계는 "통과하지 못한 이유" + 전/후 사진에 표시 (FailureEvidence) + 관리자 인계
 *  - 닫기: ← 선체 버튼 · 아래 선체 띠 (Esc 는 비상정지 단축키라 쓰지 않는다)
 */
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Workflow } from "lucide-react";
import { isBackendDemo, type BackendClient, type BProgressRun } from "../api/backendClient";
import type { CellInfo } from "../hullCellStatus";
import type { CellAttemptData } from "../cellAttemptTypes";
import { applyHandoffs, demoCellAttempts, liveCellAttempts, requestHandoff, setHandoffStatus, useHandoffs } from "../cellAttempts";
import { demoScenarioClient, demoScenarioRuns, TICK_MS } from "../api/demoScenario";
import { CellFlowView } from "./CellFlowView";
import { StageCardList } from "./StageCardList";
import { StageNowPanel } from "./StageNowPanel";
import "../cellDetail.css";
import "../stageCardList.css";

export function CellDetailView({
  cellId,
  block,
  info,
  demo,
  client,
  runs,
  closing,
  onClose,
}: {
  cellId: string;
  block?: string;
  info?: CellInfo;
  demo: boolean;
  client?: BackendClient | null;
  runs: BProgressRun[];
  closing: boolean;
  onClose: () => void;
}) {
  // 데이터: DEMO 는 칸 상태로 만든 예시, LIVE 는 /results·/steps·/reviews (실패하면 예시로)
  const [live, setLive] = useState<CellAttemptData | null>(null);
  useEffect(() => {
    // DEMO: 시나리오 한 개를 재생한다 (LIVE 와 같은 경로, 2초마다 다시 그림). 다른 칸은 예시로 남는다
    if (demo) {
      let alive = true;
      const pull = () =>
        liveCellAttempts(demoScenarioClient, cellId, demoScenarioRuns())
          .then((d) => alive && setLive(d))
          .catch(() => alive && setLive(null));
      pull();
      const timer = window.setInterval(pull, TICK_MS);
      return () => {
        alive = false;
        window.clearInterval(timer);
      };
    }
    if (!client) {
      setLive(null);
      return;
    }
    let alive = true;
    const pull = async () => {
      // DEMO 는 재생이 흘러가므로 작업 목록까지 새로 받아 다시 그린다
      const list = isBackendDemo() ? (await client.get<{ runs: BProgressRun[] }>("/progress")).runs : runs;
      const d = await liveCellAttempts(client, cellId, list);
      if (alive) setLive(d);
    };
    const run = () => void pull().catch(() => alive && setLive(null));
    run();
    const timer = isBackendDemo() ? window.setInterval(run, TICK_MS) : 0;
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
    // runs 가 몇 초마다 새로 와도 칸이 같으면 다시 부르지 않는다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demo, client, cellId]);
  const base = useMemo(() => live ?? demoCellAttempts(cellId, info), [live, cellId, info]);
  const handoffs = useHandoffs(cellId);
  const data = useMemo(() => applyHandoffs(base, handoffs), [base, handoffs]);
  const usingDemo = demo || !live;

  // 처음 고를 단계: 진행 중 → 인계/불합격 → 마지막으로 한 단계
  const firstStage = useMemo(() => {
    const s = data.stages;
    return (
      s.find((x) => x.state === "active") ??
      s.find((x) => x.handoff?.status === "requested" || x.state === "problem") ??
      s.find((x) => x.state === "repeat") ??
      [...s].reverse().find((x) => x.attempts.length > 0)
    )?.stage ?? null;
  }, [data.stages]);
  // undefined = 아직 안 고름(처음 단계 자동), null = 사용자가 닫음
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const stageId = picked === undefined ? firstStage : picked;
  const stage = stageId ? data.stages.find((x) => x.stage === stageId) : undefined;

  const [view, setView] = useState<"cards" | "flow">("cards");
  const doneStages = data.stages.filter((s) => s.state === "done" || s.state === "repeat").length;

  return (
    <div className={`cpv cdv ${closing ? "cpv-closing" : ""}`} role="dialog" aria-label={`칸 ${cellId} 작업`}>
      <div className="cpv-head">
        <button type="button" className="btn btn-xs btn-ghost" onClick={onClose} title="선체로 돌아가기">
          <ArrowLeft size={14} /> 선체
        </button>
        <div className="cpv-title">
          <strong>선체 관제 / {cellId}</strong>
          {block && <span>블록 {block}</span>}
          <span>
            {doneStages}/{data.stages.length} 완료
          </span>
          {data.runId != null && <span>작업 {data.runId}</span>}
          {usingDemo && <span className="hs3-demo">예시 데이터</span>}
        </div>
        <span className="cdv-hint">{view === "cards" ? "카드를 누르면 오른쪽에 그 단계 회차 기록" : "노드를 누르면 오른쪽에 그 단계 · 끌기·휠 = 위아래로"}</span>
        <button type="button" className="btn btn-xs btn-ghost cdv-viewbtn" onClick={() => setView(view === "cards" ? "flow" : "cards")}>
          <Workflow size={14} /> {view === "cards" ? "전체 흐름" : "카드 보기"}
        </button>
      </div>
      <div className="cdv-body">
        <div className={`cdv-flow ${stage ? "with-panel" : ""}`}>
          {view === "cards" ? (
            <StageCardList data={data} selectedStage={stage?.stage ?? null} onPickStage={(s) => setPicked(s)} />
          ) : (
            <CellFlowView data={data} selectedStage={stage?.stage ?? null} onPickStage={(s) => setPicked(s)} />
          )}
        </div>
        {stage && (
          <StageNowPanel
            key={stage.stage}
            cellId={cellId}
            data={data}
            stage={stage}
            demo={usingDemo}
            onClose={() => setPicked(null)}
            onHandoff={(note) => requestHandoff(cellId, stage.stage, note)}
            onManualDone={() => setHandoffStatus(cellId, stage.stage, "manual_done")}
            onResume={() => setHandoffStatus(cellId, stage.stage, "resumed")}
          />
        )}
      </div>
    </div>
  );
}
