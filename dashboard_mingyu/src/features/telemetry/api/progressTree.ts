// 진행률 트리 데이터: 백엔드 응답을 날짜 → 작업(run, 격자 칸) → 단계 → 시도 → 관리자 확인 으로 묶는다.
//   GET /progress  → { runs: [{ run_id, cell_id, started_at, ended_at, result, stages_total, stages_passed, rework_count, stages: [{ stage, state, attempts }] }] }
//   GET /results   → { items: [{ run_id, stage, attempt, t, found_count, left_count, left_pct, pass_percentage, passed }] }
//   GET /reviews?status=all → { items: [{ review_id, run_id, stage, attempt, reason, status, answer, answered_by }] }
// 시도 합격 = 남은 비율(left_pct) ≤ pass_percentage(기본 10%) 또는 남은 결함 0 (판정은 슈퍼바이저·백엔드가 하고 여기선 passed 를 그대로 보여 줌)
import { DEFAULT_PASS_PERCENTAGE, compareStage } from "../stages";

export type Rec = Record<string, unknown>;

export interface AttemptNode {
  attempt: number;
  t: string;
  found: number | null;
  left: number | null;
  leftPct: number | null;
  passPct: number;
  passed: boolean;
}
export interface ReviewNode {
  id: number;
  attempt: number;
  reason: string;
  status: string;
  answer: string;
  answeredBy: string;
}
export interface StageNode {
  stage: string;
  state: string;
  attempts: AttemptNode[];
  reviews: ReviewNode[];
  passed: boolean;
}
export interface RunNode {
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
export interface DayNode {
  date: string;
  runs: RunNode[];
  finished: number;
  passed: number;
}

export const CUT = "기록 끊김";
const num = (v: unknown): number | null => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const str = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
const list = (raw: unknown, ...keys: string[]): Rec[] => {
  if (Array.isArray(raw)) return raw as Rec[];
  if (raw && typeof raw === "object") for (const k of keys) { const v = (raw as Rec)[k]; if (Array.isArray(v)) return v as Rec[]; }
  return [];
};
export const hhmm = (t: string) => (t.length >= 16 ? t.slice(11, 16) : t);
export const pct = (v: number | null) => (v === null ? "-" : `${Math.round(v * 10) / 10}%`);

export function buildDays(runsRaw: unknown, inspRaw: unknown, reviewsRaw: unknown): DayNode[] {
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
          leftPct: num(i.left_pct), passPct: num(i.pass_percentage) ?? num(i.pass_pct) ?? DEFAULT_PASS_PERCENTAGE, passed: Boolean(num(i.passed)),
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

