/**
 * 단계별 진행률 + 시간순 작업 로그를 하나로 합친 패널.
 * 위에서 아래로 시간 순서: 이미 끝난 단계(최근 3개만 강조, 나머지는 접음) → 지금 작업(진행 바) → 다음 작업 → 남은 작업.
 * 끝난 단계 줄에는 그 단계의 마지막 검사 결과와 끝난 시각이 붙는다. 전체 로그는 맨 아래에서 펼쳐 본다.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { fmtNum, stageName, type BackendClient, type BInspection, type BStage, type BStep } from "../api/backendClient";
import type { PickedNode } from "./LiveFlowPanel";
import { RunTimeline } from "./RunTimeline";

interface Props {
  client: BackendClient;
  runId: number | null;
  stages: BStage[];
  steps: BStep[];
  insp: BInspection[];
  curStage: string | null;
  curAttempt: number | null;
  curTool: string | null;
  curReason: string | null;
  pickedStage: string | null;
  picked: PickedNode | null;
  onClear: () => void;
}

export function StageLogPanel({ client, runId, stages, steps, insp, curStage, curAttempt, curTool, curReason, pickedStage, picked, onClear }: Props) {
  const [showOld, setShowOld] = useState(false);
  const rowRef = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    rowRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [pickedStage]);

  const rows = useMemo(() => {
    // 단계마다 마지막 기록 시각 + 마지막 검사
    const lastT = new Map<string, string>();
    steps.forEach((s) => s.stage && (lastT.get(s.stage) ?? "") < s.t && lastT.set(s.stage, s.t));
    const lastInsp = new Map<string, BInspection>();
    insp.forEach((i) => {
      if ((lastT.get(i.stage) ?? "") < i.t) lastT.set(i.stage, i.t);
      const p = lastInsp.get(i.stage);
      if (!p || p.attempt < i.attempt || (p.attempt === i.attempt && p.t < i.t)) lastInsp.set(i.stage, i);
    });
    const curIdx = stages.findIndex((x) => x.stage === curStage && x.state !== "끝남");
    const idx = curIdx >= 0 ? curIdx : stages.findIndex((x) => x.state === "진행중");
    const firstTodo = stages.findIndex((x) => x.state !== "끝남");
    const nowIdx = idx >= 0 ? idx : -1;
    const nextIdx = nowIdx >= 0 ? stages.findIndex((x, i) => i > nowIdx && x.state !== "끝남") : firstTodo;
    const list = stages.map((st, i) => {
      const kind: "done" | "now" | "next" | "todo" = st.state === "끝남" ? "done" : i === nowIdx ? "now" : i === nextIdx ? "next" : "todo";
      return { st, kind, t: lastT.get(st.stage) ?? "", insp: lastInsp.get(st.stage) };
    });
    const recent = new Set(
      list
        .filter((r) => r.kind === "done")
        .sort((a, b) => b.t.localeCompare(a.t))
        .slice(0, 3)
        .map((r) => r.st.stage)
    );
    return { list, recent };
  }, [stages, steps, insp, curStage]);

  const old = rows.list.filter((r) => r.kind === "done" && !rows.recent.has(r.st.stage));
  const shown = rows.list.filter((r) => !(r.kind === "done" && !rows.recent.has(r.st.stage) && !showOld));
  const todoN = rows.list.filter((r) => r.kind === "todo").length;
  const next = rows.list.find((r) => r.kind === "next");

  return (
    <div className="panel ctl-slp">
      <div className="block-head">
        <h3>단계별 진행 · 작업 로그</h3>
        {picked && (
          <button type="button" className="btn btn-xs btn-ghost" onClick={onClear} title="선택한 칸 해제">
            누른 칸 · {picked.title} ✕
          </button>
        )}
      </div>

      {stages.length === 0 ? (
        <p className="text-muted">진행 중인 작업이 없어요.</p>
      ) : (
        <>
          <div className="ctl-slp-sum">
            <span>다음 작업 <b>{next ? stageName(next.st.stage) : "없음"}</b></span>
            <span>남은 작업 <b>{todoN + (next ? 1 : 0)}개</b></span>
          </div>
          {curReason && <p className="ctl-slp-reason">판단 이유: {curReason}</p>}
          {old.length > 0 && (
            <button type="button" className="ctl-slp-old" onClick={() => setShowOld((v) => !v)}>
              {showOld ? "지난 단계 접기 ▴" : `지난 단계 ${old.length}개 보기 ▾`}
            </button>
          )}
          <ol className="ctl-slp-list">
            {shown.map(({ st, kind, t, insp: li }) => {
              const ratio = st.state === "끝남" ? 1 : st.total_sec ? Math.min(1, st.done_sec / st.total_sec) : 0;
              const on = st.stage === pickedStage;
              const hot = kind === "now" || (kind === "done" && rows.recent.has(st.stage));
              return (
                <li key={st.stage} ref={on ? rowRef : undefined} className={`${kind} ${hot ? "hot" : ""} ${on ? "on" : ""}`}>
                  <span className="ctl-slp-time mono">{t ? t.slice(11, 16) : ""}</span>
                  <span className="ctl-slp-dot" />
                  <div className="ctl-slp-body">
                    <div className="ctl-slp-head">
                      <strong>{stageName(st.stage)}</strong>
                      {kind === "now" && <span className="ctl-slp-tag now">지금{curAttempt ? ` · ${curAttempt}회차` : ""}</span>}
                      {kind === "next" && <span className="ctl-slp-tag next">다음</span>}
                      {kind === "done" && rows.recent.has(st.stage) && <span className="ctl-slp-tag rec">최근</span>}
                      {kind === "todo" && <span className="ctl-slp-state">대기</span>}
                      {kind === "done" && <span className="ctl-slp-state ok">끝남</span>}
                    </div>
                    {kind === "now" && (
                      <>
                        <div className="ctl-slp-bar">
                          <i style={{ width: `${ratio * 100}%` }} />
                          <b>{st.total_sec ? `${Math.round(ratio * 100)}%` : "-"}</b>
                        </div>
                        {curTool && <div className="ctl-slp-text">도구: {curTool}</div>}
                      </>
                    )}
                    {kind === "done" && li && (
                      <div className="ctl-slp-text">
                        검사 {li.attempt}회차 · 처음 {li.found_count ?? "-"} → 남음 {li.left_count ?? "-"} ({fmtNum(li.left_pct)}%) · {li.passed ? "합격" : "불합격"}
                        {st.attempts > 1 ? ` · 재작업 ${st.attempts - 1}회` : ""}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </>
      )}

      <details className="ctl-slp-all">
        <summary>전체 시간순 로그 보기</summary>
        <RunTimeline client={client} runId={runId} />
      </details>
    </div>
  );
}
