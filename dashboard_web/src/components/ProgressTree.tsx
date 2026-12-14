import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, GitBranch, RefreshCw } from "lucide-react";
import { MAX_ATTEMPTS, compareStage, stageLabel } from "../config/stages";
import type { DataSourceMode } from "../types";

// 진행률 트리: 날짜 → 작업(run, 격자 칸) → 단계(stage) → 시도(attempt) → 관리자 확인(review)
// LIVE: GET /progress(runs) · GET /results(검사 기록) · GET /reviews?status=all 을 묶는다.
// DEMO: 같은 모양의 가짜 데이터를 만든다.

type Rec = Record<string, unknown>;

interface AttemptNode {
  attempt: number;
  t: string;
  found: number | null;
  left: number | null;
  leftPct: number | null;
  passPct: number | null;
  passed: boolean;
}
interface ReviewNode {
  id: number;
  attempt: number;
  reason: string;
  status: string;
  answer: string;
  answeredBy: string;
}
interface StageNode {
  stage: string;
  state: string;
  attempts: AttemptNode[];
  reviews: ReviewNode[];
  passed: boolean;
}
interface RunNode {
  runId: number;
  cellId: string;
  startedAt: string;
  endedAt: string;
  result: string;
  stagesTotal: number;
  stagesPassed: number;
  rework: number;
  stages: StageNode[];
}
interface DayNode {
  date: string;
  runs: RunNode[];
  finished: number;
  passed: number;
}

const CUT = "기록 끊김";
const num = (v: unknown): number | null => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const str = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
const list = (raw: unknown, ...keys: string[]): Rec[] => {
  if (Array.isArray(raw)) return raw as Rec[];
  if (raw && typeof raw === "object") for (const k of keys) { const v = (raw as Rec)[k]; if (Array.isArray(v)) return v as Rec[]; }
  return [];
};
const hhmm = (t: string) => (t.length >= 16 ? t.slice(11, 16) : t);
const pct = (v: number | null) => (v === null ? "-" : `${Math.round(v * 10) / 10}%`);

function buildDays(runsRaw: unknown, inspRaw: unknown, reviewsRaw: unknown): DayNode[] {
  const runs = list(runsRaw, "runs");
  const insps = list(inspRaw, "items", "inspections", "results");
  const reviews = list(reviewsRaw, "items", "reviews");

  const byRun = new Map<number, Rec[]>();
  insps.forEach((i) => { const id = num(i.run_id); if (id !== null) byRun.set(id, [...(byRun.get(id) || []), i]); });
  const revByRun = new Map<number, Rec[]>();
  reviews.forEach((r) => { const id = num(r.run_id); if (id !== null) revByRun.set(id, [...(revByRun.get(id) || []), r]); });

  const days = new Map<string, DayNode>();
  runs.forEach((r) => {
    const runId = num(r.run_id) ?? 0;
    const startedAt = str(r.started_at);
    const date = startedAt.slice(0, 10) || "날짜 없음";
    const stageRows = list(r.stages);
    const runInsp = byRun.get(runId) || [];
    const runRev = revByRun.get(runId) || [];
    const ids = new Set<string>([...stageRows.map((s) => str(s.stage)), ...runInsp.map((i) => str(i.stage)), ...runRev.map((v) => str(v.stage))].filter(Boolean));
    const stages: StageNode[] = [...ids].sort(compareStage).map((stage) => {
      const attempts = runInsp
        .filter((i) => str(i.stage) === stage)
        .map((i) => ({
          attempt: num(i.attempt) ?? 0, t: str(i.t), found: num(i.found_count), left: num(i.left_count),
          leftPct: num(i.left_pct), passPct: num(i.pass_pct), passed: Boolean(num(i.passed)),
        }))
        .sort((a, b) => a.attempt - b.attempt || a.t.localeCompare(b.t));
      const revs = runRev
        .filter((v) => str(v.stage) === stage)
        .map((v) => ({ id: num(v.review_id) ?? 0, attempt: num(v.attempt) ?? 0, reason: str(v.reason), status: str(v.status), answer: str(v.answer), answeredBy: str(v.answered_by) }));
      const row = stageRows.find((s) => str(s.stage) === stage);
      const last = attempts[attempts.length - 1];
      return { stage, state: str(row?.state), attempts, reviews: revs, passed: Boolean(last?.passed) };
    });
    const node: RunNode = {
      runId, cellId: str(r.cell_id), startedAt, endedAt: str(r.ended_at), result: str(r.result) || (r.ended_at ? "끝남" : "진행중"),
      stagesTotal: num(r.stages_total) ?? stages.length, stagesPassed: num(r.stages_passed) ?? stages.filter((s) => s.passed).length,
      rework: num(r.rework_count) ?? 0, stages,
    };
    const d = days.get(date) || { date, runs: [], finished: 0, passed: 0 };
    d.runs.push(node);
    if (node.endedAt && node.result !== CUT) { d.finished += 1; if (node.result === "통과") d.passed += 1; }
    days.set(date, d);
  });
  days.forEach((d) => d.runs.sort((a, b) => a.startedAt.localeCompare(b.startedAt)));
  return [...days.values()].sort((a, b) => b.date.localeCompare(a.date));
}

// DEMO: LIVE 와 같은 모양의 runs / items / reviews
function demoRaw() {
  const stages = ["1_slag", "2_spatter", "3_bead", "5_primer_rust", "6_blast"];
  const runs: Rec[] = [], items: Rec[] = [], reviews: Rec[] = [];
  const day = (d: number) => `2026-12-${String(d).padStart(2, "0")}`;
  let id = 60;
  [12, 13].forEach((d, di) => {
    for (let k = 0; k < (di ? 3 : 5); k++) {
      id += 1;
      const start = `${day(d)}T00:${String(10 + k * 7).padStart(2, "0")}:00`;
      const cut = d === 12 && k === 3;
      const live = d === 13 && k === 2;
      const use = stages.slice(0, 3 + ((id + k) % 3));
      let passedStages = 0, rework = 0;
      use.forEach((st, si) => {
        if (live && si > 1) return;
        const tries = cut && si === 1 ? MAX_ATTEMPTS : 1 + ((id + si) % 3);
        let left = 10 + ((id * 7 + si * 3) % 20);
        const found = left;
        for (let a = 1; a <= tries; a++) {
          const stuck = cut && si === 1;            // 중단된 작업: 끝까지 기준을 못 넘긴 단계
          left = stuck ? Math.max(Math.ceil(found * 0.2), Math.round(left * 0.8)) : a === tries ? Math.floor(found * 0.06) : Math.max(1, Math.round(left * 0.5));
          const lp = Math.round((left / found) * 1000) / 10;
          items.push({ run_id: id, stage: st, attempt: a, t: `${start.slice(0, 14)}${String(10 + si * 9 + a * 2).padStart(2, "0")}:00`, found_count: found, left_count: left, left_pct: lp, pass_pct: 10, passed: lp <= 10 ? 1 : 0 });
        }
        rework += tries - 1;
        if (!(cut && si === 1)) passedStages += 1;
        if (cut && si === 1) reviews.push({ review_id: id, run_id: id, stage: st, attempt: MAX_ATTEMPTS, reason: `${MAX_ATTEMPTS}회 넘게 불합격`, status: "done", answer: "abort", answered_by: "관리자" });
      });
      runs.push({
        run_id: id, cell_id: `S-c${40 + (k % 2)}-r0${3 + (k >> 1)}`, started_at: start,
        ended_at: live ? null : `${start.slice(0, 14)}59:00`, result: live ? "진행중" : cut ? "중단" : "통과",
        stages_total: use.length, stages_passed: passedStages, rework_count: rework, stages: use.map((s) => ({ stage: s })),
      });
    }
  });
  return { runs: { runs }, items: { items }, reviews: { items: reviews } };
}

interface ProgressTreeProps {
  dataSource: DataSourceMode;
  fastapiUrl: string;
  progressRaw: unknown;
  resultsRaw: unknown;
  onRefresh: () => void;
}

export function ProgressTree({ dataSource, fastapiUrl, progressRaw, resultsRaw, onRefresh }: ProgressTreeProps) {
  const [reviewsRaw, setReviewsRaw] = useState<unknown>(null);
  const [date, setDate] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const live = dataSource === "fastapi";

  useEffect(() => {
    if (!live) return;
    let stop = false;
    const base = (fastapiUrl || "/api").trim().replace(/\/+$/, "");
    fetch(`${base}/reviews?status=all`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (!stop) setReviewsRaw(j); })
      .catch(() => {});
    return () => { stop = true; };
  }, [live, fastapiUrl, progressRaw]);

  const days = useMemo(() => {
    if (!live) { const d = demoRaw(); return buildDays(d.runs, d.items, d.reviews); }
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
          <p className="ptree-hint">줄을 누르면 아래 단계가 펼쳐져요. 시도는 남은 비율이 기준(pass_pct) 이하이거나 남은 개수가 0이면 합격이에요.</p>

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
                                      {a.passPct !== null && <b style={{ left: `${Math.min(100, a.passPct)}%` }} title={`기준 ${a.passPct}%`} />}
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
