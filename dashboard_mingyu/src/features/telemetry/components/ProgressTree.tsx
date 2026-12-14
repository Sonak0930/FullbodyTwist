import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, GitBranch, RefreshCw } from "lucide-react";
import type { DataSourceMode } from "../../../types";
import { MAX_ATTEMPTS, stageLabel } from "../stages";
import { CUT, buildDays, hhmm, pct } from "../api/progressTree";
import { demoTreeRaw } from "../api/progressTreeDemo";

// 진행률 트리 칸: 날짜(작업 수·완료·통과·통과율) → 작업 → 단계 → 시도 → 관리자 확인. 줄을 눌러 한 단계씩 펼친다.

interface ProgressTreeProps {
  dataSource: DataSourceMode;
  progressRaw: unknown;
  resultsRaw: unknown;
  reviewsRaw: unknown;
  onRefresh: () => void;
}

export function ProgressTree({ dataSource, progressRaw, resultsRaw, reviewsRaw, onRefresh }: ProgressTreeProps) {
  const [date, setDate] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const live = dataSource === "fastapi";

  const days = useMemo(() => {
    if (!live) { const d = demoTreeRaw(); return buildDays(d.runs, d.items, d.reviews); }
    return buildDays(progressRaw, resultsRaw, reviewsRaw);
  }, [live, progressRaw, resultsRaw, reviewsRaw]);

  const day = days.find((d) => d.date === date) || days[0];
  const toggle = (k: string) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  const isOpen = (k: string) => Boolean(open[k]);

  return (
    <div className="panel ptree">
      <div className="block-head">
        <h3>
          <GitBranch size={16} /> 작업 진행률 (날짜 → 작업 → 단계 → 시도)
        </h3>
        <div className="toolbar-group">
          {days.length > 0 && (
            <select value={day?.date ?? ""} onChange={(e) => setDate(e.target.value)}>
              {days.map((d) => (
                <option key={d.date} value={d.date}>{d.date} · 작업 {d.runs.length}</option>
              ))}
            </select>
          )}
          <button type="button" className="btn btn-xs btn-ghost" onClick={onRefresh}>
            <RefreshCw size={12} /> 새로고침
          </button>
        </div>
      </div>

      {!day ? (
        <p className="text-muted ptree-empty">아직 작업 기록이 없어요.</p>
      ) : (
        <>
          <div className="ptree-sum">
            <div><span>작업 수</span><strong>{day.runs.length}</strong></div>
            <div><span>완료</span><strong>{day.finished}</strong></div>
            <div><span>통과</span><strong>{day.passed}</strong></div>
            <div><span>통과율</span><strong>{day.finished ? `${Math.round((day.passed / day.finished) * 100)}%` : "-"}</strong><em>끝난 작업 중 통과</em></div>
          </div>
          <p className="ptree-hint">줄을 누르면 아래 단계가 펼쳐져요. 시도는 남은 비율이 기준(pass_percentage, 기본 10%) 이하이거나 남은 개수가 0이면 합격이에요.</p>

          <ul className="ptree-list">
            {day.runs.map((run) => {
              const rk = `r${run.runId}`;
              const frac = run.stagesTotal ? Math.min(100, (run.stagesPassed / run.stagesTotal) * 100) : 0;
              const badge = run.result === "통과" ? "ok" : run.result === "중단" || run.result === CUT ? "bad" : "wait";
              return (
                <li key={rk}>
                  <button type="button" className="ptree-row lv1" onClick={() => toggle(rk)}>
                    {isOpen(rk) ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    <span className="ptree-name"><strong>작업 {run.runId}</strong> · {run.cellId} · {hhmm(run.startedAt)}</span>
                    <span className={`ptree-badge ${badge}`}>{run.result}</span>
                    <span className="ptree-meta">합격 {run.stagesPassed}/{run.stagesTotal} · 재작업 {run.rework}회</span>
                    <span className="ptree-bar"><i style={{ width: `${frac}%` }} className={badge} /></span>
                  </button>
                  {isOpen(rk) && (
                    <ul>
                      {run.stages.length === 0 && <li className="ptree-none">아직 단계 기록이 없어요.</li>}
                      {run.stages.map((st) => {
                        const sk = `${rk}-${st.stage}`;
                        const last = st.attempts[st.attempts.length - 1];
                        const sBadge = st.attempts.length === 0 ? "wait" : st.passed ? "ok" : "bad";
                        return (
                          <li key={sk}>
                            <button type="button" className="ptree-row lv2" onClick={() => toggle(sk)}>
                              {isOpen(sk) ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                              <span className="ptree-name"><span className="mono">{st.stage}</span> · {stageLabel(st.stage)}</span>
                              <span className={`ptree-badge ${sBadge}`}>{st.attempts.length === 0 ? (st.state || "대기") : st.passed ? "합격" : "불합격"}</span>
                              <span className="ptree-meta">
                                시도 {st.attempts.length}/{MAX_ATTEMPTS}
                                {last ? ` · 남은 비율 ${pct(last.leftPct)} / 기준 ≤ ${pct(last.passPct)}` : ""}
                                {st.reviews.length ? " · 관리자 확인" : ""}
                              </span>
                            </button>
                            {isOpen(sk) && (
                              <ul>
                                {st.attempts.map((a) => (
                                  <li key={`${sk}-a${a.attempt}-${a.t}`} className="ptree-row lv3">
                                    <span className="ptree-name">{a.attempt}회차 · {hhmm(a.t)}</span>
                                    <span className={`ptree-badge ${a.passed ? "ok" : "bad"}`}>{a.passed ? "합격" : "불합격"}</span>
                                    <span className="ptree-meta">
                                      결함 {a.found ?? "-"} → 남음 {a.left ?? "-"} · 남은 비율 {pct(a.leftPct)} / 기준 ≤ {pct(a.passPct)}
                                    </span>
                                    <span className="ptree-bar thin">
                                      <i style={{ width: `${Math.min(100, a.leftPct ?? 0)}%` }} className={a.passed ? "ok" : "bad"} />
                                      <b style={{ left: `${Math.min(100, a.passPct)}%` }} title={`기준 ≤ ${a.passPct}%`} />
                                    </span>
                                  </li>
                                ))}
                                {st.reviews.map((v) => (
                                  <li key={`${sk}-v${v.id}`} className="ptree-row lv3 review">
                                    <span className="ptree-name">관리자 확인 · {v.attempt}회차 뒤</span>
                                    <span className={`ptree-badge ${v.answer ? (v.answer === "accept" ? "ok" : v.answer === "abort" ? "bad" : "wait") : "wait"}`}>
                                      {v.answer === "retry" ? "재작업" : v.answer === "accept" ? "통과" : v.answer === "abort" ? "종료" : "답 대기"}
                                    </span>
                                    <span className="ptree-meta">{v.reason}{v.answeredBy ? ` · ${v.answeredBy}` : ""}</span>
                                  </li>
                                ))}
                                {st.attempts.length === 0 && st.reviews.length === 0 && <li className="ptree-none">아직 검사 기록이 없어요.</li>}
                              </ul>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
