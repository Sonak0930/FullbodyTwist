/**
 * 흐름도에서 고른 단계 하나의 오른쪽 패널 ("지금 칸 · 연마재 및 분진 제거").
 *  - 회차별 막대 한 줄씩 (결함 단계 = 처음 결함 중 없앤 비율 · 합격선 90%, 그 밖 = 회차 진행률)
 *  - 통과하지 못한 이유 (FailureEvidence, 최근 회차 먼저)
 *  - 관리자 인계 (요청 / 수동 처리 / 재개)
 *  - 다음 순서 (남은 단계 · 예상 시각 · 끝나는 시각)
 * Escape 키는 묶지 않는다 (앱 비상 정지 키).
 */
import { useMemo, useState } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, Hand, Play, CheckCircle2, X } from "lucide-react";
import { HANDOFF_RULE, managerNeed, type AttemptRec, type CellAttemptData, type StageRec } from "../cellAttemptTypes";
import { FailureEvidence } from "./FailureEvidence";
import "../stageNowPanel.css";

export interface StageNowPanelProps {
  cellId: string;
  data: CellAttemptData;
  stage: StageRec;
  demo: boolean;
  onClose: () => void;
  onHandoff: (note: string) => void;
  onManualDone: () => void;
  onResume: () => void;
}

/** 합격선: 처음 결함의 90% 이상 제거 (= 남은 비율 ≤ 10%) */
const PASS_REMOVAL = 90;

/** 단계별 보통 걸리는 시간 (분). cellAttempts.ts DEMO 기준 시간과 맞춤 */
const TYP_MIN: Record<string, number> = {
  B1_slag: 6, B2_spatter: 4, B3_bead: 5, B4_edge: 4, B5_primer_rust: 5,
  BE_blast_env: 1, B6_blast: 14, Q1_blast_check: 3,
  C1_dust: 6, C2_oil_salt: 5,
  D0_paint_env: 1, D1_coat: 22,
  E1_surface: 3, E2_dft: 4, E3_defect: 3, E4_judge: 4,
};
/** 결함이 있을 때만 하는 단계 (없으면 건너뜀) */
const OPTIONAL = new Set(["B1_slag", "B2_spatter", "B3_bead", "B4_edge", "B5_primer_rust"]);
/** 검사 한 번 (분) */
const INSPECT_MIN = 3;

// ------------------------------------------------------------ 시각
const toMin = (hm?: string): number | undefined => {
  if (!hm) return undefined;
  const m = /^(\d{1,2}):(\d{2})/.exec(hm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : undefined;
};
const fmt = (min: number) => {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};
const nowMin = () => {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
};

// ------------------------------------------------------------ 회차 줄 계산
type RowTone = "fail" | "run" | "pass" | "wait";
interface Row {
  a: AttemptRec;
  tone: RowTone;
  /** 막대 길이 0~100 */
  bar: number;
  /** 합격선 위치 (없으면 안 그림) */
  tick?: number;
  main: string;
  sub?: string;
  right?: string;
}

const toneOf = (a: AttemptRec): RowTone =>
  a.result === "불합격" ? "fail" : a.result === "진행중" ? "run" : a.result === "통과" ? "pass" : "wait";

function defectRows(st: StageRec): Row[] {
  // 처음 결함 수: 어느 회차든 found 가 있으면 그것
  const found0 = st.attempts.map((a) => a.checks.left?.found).find((f): f is number => typeof f === "number");
  let prevLeft = found0;
  let prevRemoved = 0;
  return st.attempts.map((a) => {
    const tone = toneOf(a);
    const c = a.checks.left;
    const found = c?.found ?? found0;
    const before = prevLeft;
    let removed: number | undefined;
    let left: number | undefined;
    let estimated = false;
    if (c && c.mark !== "none" && typeof c.left === "number" && found) {
      left = c.left;
      removed = Math.round(((found - c.left) / found) * 100);
    } else if (found === 0) {
      removed = 100;
      left = 0;
    } else if (tone === "run") {
      // 작업 중: 이번 회차 진행률로 지금까지 없앤 비율을 어림한다
      removed = Math.min(99, Math.round(prevRemoved + (100 - prevRemoved) * (a.pct / 100)));
      if (found) left = Math.max(0, Math.round(found * (1 - removed / 100)));
      estimated = true;
    } else if (tone === "pass") {
      removed = 100;
    }
    const d = removed !== undefined ? Math.max(0, PASS_REMOVAL - removed) : undefined;
    let main: string;
    if (found === 0) main = "대상 없음 · 작업 생략";
    else if (tone === "fail") {
      // 결함 제거율은 넘었는데 다른 항목(예: 고착 녹) 때문에 불합격이면 그 항목을 적는다
      const other = st.items.find((it) => it.key !== "left" && a.checks[it.key]?.mark === "fail");
      main =
        d !== undefined && d <= 0 && other
          ? `${removed}% 제거 · ${other.label} 미달 (${a.checks[other.key]?.value ?? "-"})`
          : `${removed ?? "?"}% 제거 · 합격선 ${PASS_REMOVAL}%에 ${d ?? "?"}%p 모자람`;
    }
    else if (tone === "run")
      main = removed === undefined ? `작업 중 · ${a.pct}% 진행` : d && d > 0 ? `작업 중 · 합격선까지 ${d}%p` : `작업 중 · 합격선 넘음 (${removed}%)`;
    else if (tone === "pass") main = `합격 (${removed ?? 100}% 제거)`;
    else main = "대기";
    const right =
      found === 0
        ? "결함 0개"
        : before !== undefined && left !== undefined
          ? `결함 ${before}→${estimated ? "약 " : ""}${left}개`
          : found !== undefined
            ? `결함 ${found}개`
            : undefined;
    if (left !== undefined) prevLeft = left;
    if (removed !== undefined && !estimated) prevRemoved = removed;
    return { a, tone, bar: removed ?? (tone === "run" ? a.pct : 0), tick: PASS_REMOVAL, main, right };
  });
}

function measureRows(st: StageRec): Row[] {
  return st.attempts.map((a) => {
    const tone = toneOf(a);
    const fail = st.items.find((it) => a.checks[it.key]?.mark === "fail");
    const any = fail ?? st.items.find((it) => a.checks[it.key]?.value);
    const summary = any ? `${any.label} ${a.checks[any.key]?.value ?? "-"} / 기준 ${any.threshold}` : undefined;
    const main =
      tone === "fail" ? "불합격" : tone === "run" ? `작업 중 · ${a.pct}% 진행` : tone === "pass" ? "합격" : "대기";
    const nFail = st.items.filter((it) => a.checks[it.key]?.mark === "fail").length;
    return {
      a,
      tone,
      bar: tone === "wait" ? 0 : a.pct,
      main,
      sub: summary,
      right: tone === "fail" && nFail ? `${nFail}개 항목 미달` : tone === "pass" ? `${st.items.length}개 항목 통과` : undefined,
    };
  });
}

// ------------------------------------------------------------ 상태 칩
function chipOf(st: StageRec): { cls: string; text: string } {
  if (st.handoff?.status === "requested") return { cls: "amber", text: "관리자 인계됨" };
  switch (st.state) {
    case "active": return { cls: "run", text: "진행 중" };
    case "done": return { cls: "pass", text: "완료" };
    case "repeat": return { cls: "repeat", text: "여러 번 작업 후 완료" };
    case "problem": return { cls: "fail", text: "불합격" };
    default: return { cls: "wait", text: "대기" };
  }
}

// ------------------------------------------------------------ 다음 순서
interface TLItem { key: string; t: number; label: string; min: number; current?: boolean; optional?: boolean; done?: boolean }

function buildTimeline(data: CellAttemptData, st: StageRec): { items: TLItem[]; end: number; blocked: boolean } | null {
  const idx = data.stages.findIndex((s) => s.stage === st.stage);
  const rest = data.stages.slice(idx + 1).filter((s) => s.state === "pending" || s.state === "active");
  const isActive = st.state === "active";
  if (!isActive && !rest.length) return null;
  const blocked = st.state === "problem" || st.handoff?.status === "requested";

  const items: TLItem[] = [];
  const last = st.attempts[st.attempts.length - 1];
  let t: number;
  if (isActive && last) {
    // 지금 회차 작업 끝 = 시작 + 보통 시간 (재작업은 60%)
    const s0 = toMin(last.start) ?? nowMin();
    const typ = (TYP_MIN[st.stage] ?? 4) * (last.attempt > 1 ? 0.6 : 1);
    t = Math.max(s0 + typ, s0 + typ * (last.pct / 100) + 1);
    items.push({ key: "insp", t, label: `${st.name} ${last.attempt > 1 ? "재검사" : "검사"}`, min: INSPECT_MIN, current: true });
    t += INSPECT_MIN;
  } else {
    t = toMin(last?.end) ?? toMin(last?.start) ?? nowMin();
  }

  for (const s of rest) {
    const typ = TYP_MIN[s.stage] ?? 4;
    if (s.state === "active") {
      const run = s.attempts[s.attempts.length - 1];
      const s0 = toMin(run?.start) ?? t;
      items.push({ key: s.stage, t: s0, label: s.name, min: typ, current: !isActive });
      t = Math.max(t, s0 + typ);
      continue;
    }
    if (s.stage === "C2_oil_salt") {
      // 판단 먼저, 오염이 있을 때만 제거
      items.push({ key: s.stage + ":j", t, label: "유분·염분 오염 판단", min: 2 });
      t += 2;
      items.push({ key: s.stage + ":w", t, label: "표면 오염물 제거", min: typ, optional: true });
      t += typ;
      continue;
    }
    const opt = OPTIONAL.has(s.stage);
    items.push({ key: s.stage, t, label: s.name, min: typ, optional: opt });
    t += typ;
  }
  items.push({ key: "end", t, label: "작업 완료", min: 0, done: true });
  return { items, end: t, blocked };
}

// ------------------------------------------------------------ 회차 안 판단 기록 (steps)
const STEP_HELP: Record<string, string> = {
  칸확인: "칸 확인", 검출: "결함 검출", 작업판단: "작업 판단", 환경검사: "환경 검사", 작업: "작업", 검사: "검사", 관리자확인: "관리자 확인", 종료: "종료",
};
function StepTree({ a, open, onToggle }: { a: AttemptRec; open: boolean; onToggle: (o: boolean) => void }) {
  const n = a.steps.length;
  return (
    <div className={`snp-tree ${open ? "open" : ""}`}>
      <button type="button" className="snp-tree-h" aria-expanded={open} onClick={() => onToggle(!open)}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        판단 기록 {n}단계
      </button>
      {open && (
        <ol className="snp-steps">
          {n === 0 && <li className="snp-step none">아직 기록이 없어요</li>}
          {a.steps.map((x, i) => (
            <li key={i} className={`snp-step ${x.decision === "아니오" ? "no" : ""}`}>
              <span className="snp-step-n">{STEP_HELP[x.node] ?? x.node}</span>
              {x.decision && <em className={x.decision === "예" ? "yes" : "no"}>{x.decision}</em>}
              <span className="snp-step-r">{x.reason ?? ""}</span>
              <span className="snp-time">{x.t}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

// ------------------------------------------------------------ 화면
export function StageNowPanel(props: StageNowPanelProps): JSX.Element {
  const { cellId, data, stage: st, demo, onClose, onHandoff, onManualDone, onResume } = props;
  const isDefect = st.items.some((it) => it.key === "left");
  const rows = useMemo(() => (isDefect ? defectRows(st) : measureRows(st)), [st, isDefect]);
  const chip = chipOf(st);
  const last = st.attempts[st.attempts.length - 1];
  const toolAt = [...st.attempts].reverse().find((a) => a.tool || a.path) ?? last;
  const tl = useMemo(() => buildTimeline(data, st), [data, st]);
  const failed = useMemo(() => st.attempts.filter((a) => a.result === "불합격").reverse(), [st]);
  const showWhy = failed.length > 0;
  const need = managerNeed(st);

  const [openFail, setOpenFail] = useState<Record<number, boolean>>({});
  const isOpen = (n: number, i: number) => openFail[n] ?? i === 0;
  const [openTree, setOpenTree] = useState<Record<number, boolean>>({});
  const isTreeOpen = (n: number, isLast: boolean) => openTree[n] ?? isLast;
  const [confirm, setConfirm] = useState(false);
  const defaultNote = `${cellId} · ${st.name}: ${need.reason ?? "반복 불합격"}. 로봇 재작업 중지, 수동 작업 요청.`;
  const [note, setNote] = useState(defaultNote);

  const title = st.state === "active" ? `지금 칸 · ${st.name}` : st.name;

  return (
    <aside className="snp" aria-label={`${st.name} 단계 상세`}>
      <header className="snp-head">
        <div className="snp-title">
          <small>
            {cellId} · {st.group}
            {demo && <span className="snp-demo">DEMO</span>}
          </small>
          <h3>{title}</h3>
        </div>
        <span className={`snp-chip ${chip.cls}`}>{chip.text}</span>
        <button type="button" className="snp-x" onClick={onClose} aria-label="닫기" title="닫기">
          <X size={16} />
        </button>
      </header>

      {toolAt && (toolAt.tool || toolAt.path) && (
        <p className="snp-tool">
          {toolAt.tool && <>도구: <b>{toolAt.tool.replace(/ → /g, " · ")}</b></>}
          {toolAt.tool && toolAt.path && " · "}
          {toolAt.path && <>경로: <b>{toolAt.path}</b></>}
        </p>
      )}

      {/* ---------------- 관리자 인계 */}
      {st.handoff?.status === "requested" ? (
        <section className="snp-banner amber" role="status">
          <div className="snp-banner-h">
            <Hand size={15} /> 관리자 인계됨 · 수동 작업 대기 <span className="snp-at">{st.handoff.at}</span>
          </div>
          {st.handoff.note && <p className="snp-note">{st.handoff.note}</p>}
          <div className="snp-actions">
            <button type="button" className="snp-btn primary" onClick={onManualDone}>
              <CheckCircle2 size={14} /> 수동 작업 완료 처리
            </button>
            <button type="button" className="snp-btn" onClick={onResume}>
              <Play size={14} /> 재작업 재개
            </button>
          </div>
        </section>
      ) : st.handoff?.status === "manual_done" ? (
        <p className="snp-small ok">관리자가 손으로 처리 끝 ({st.handoff.at}){st.handoff.note ? ` · ${st.handoff.note}` : ""}</p>
      ) : st.handoff?.status === "resumed" ? (
        <p className="snp-small">관리자 확인 뒤 로봇 재작업 재개 ({st.handoff.at}){st.handoff.note ? ` · ${st.handoff.note}` : ""}</p>
      ) : need.need ? (
        <section className="snp-banner red" role="alert">
          <div className="snp-banner-h">
            <AlertTriangle size={15} /> 관리자 확인 필요: {need.reason}
          </div>
          {!confirm ? (
            <button type="button" className="snp-btn danger" onClick={() => { setNote(defaultNote); setConfirm(true); }}>
              <Hand size={14} /> 관리자에게 수동 작업 넘기기
            </button>
          ) : (
            <div className="snp-confirm" role="dialog" aria-label="관리자 인계 확인">
              <label htmlFor="snp-note">관리자에게 남길 말</label>
              <textarea id="snp-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
              <div className="snp-actions">
                <button
                  type="button"
                  className="snp-btn danger"
                  onClick={() => { onHandoff(note.trim() || defaultNote); setConfirm(false); }}
                >
                  넘기기
                </button>
                <button type="button" className="snp-btn" onClick={() => setConfirm(false)}>취소</button>
              </div>
            </div>
          )}
        </section>
      ) : null}
      {(need.need || st.handoff) && (
        <p className="snp-rule">
          인계 규칙: 같은 항목 {HANDOFF_RULE.consecutiveFails}회 연속 불합격 또는 통과 없이 {HANDOFF_RULE.maxAttempts}회차 이상
        </p>
      )}

      {/* ---------------- 회차 막대 */}
      <section className="snp-sec">
        <p className="snp-explain">
          {isDefect ? (
            <>막대 = 처음 결함 중 지금까지 없앤 비율 · <i className="snp-tick-key" /> 합격선 {PASS_REMOVAL}%</>
          ) : (
            <>막대 = 이번 회차 작업 진행률 · 합격 = 모든 점검 항목 기준 충족</>
          )}
        </p>
        {rows.length === 0 ? (
          <p className="snp-empty">아직 시작하지 않은 단계예요.</p>
        ) : (
          <ul className="snp-rows">
            {rows.map((r) => (
              <li key={r.a.attempt} className={`snp-row ${r.tone}`}>
                <div className="snp-row-top">
                  <span className="snp-att">{r.a.attempt}회차</span>
                  <span className="snp-main">{r.main}</span>
                  {r.right && <span className="snp-right">{r.right}</span>}
                </div>
                <div className="snp-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(r.bar)}>
                  <span className="snp-fill" style={{ width: `${Math.max(0, Math.min(100, r.bar))}%` }} />
                  {r.tick !== undefined && <span className="snp-tick" style={{ left: `${r.tick}%` }} />}
                </div>
                <div className="snp-row-meta">
                  {r.sub && <span className="snp-sub">{r.sub}</span>}
                  <span className="snp-time">
                    {r.a.start}
                    {r.a.end ? `–${r.a.end}` : " – 진행 중"}
                  </span>
                </div>
                <StepTree a={r.a} open={isTreeOpen(r.a.attempt, r.a.attempt === st.attempts[st.attempts.length - 1].attempt)} onToggle={(o) => setOpenTree((m) => ({ ...m, [r.a.attempt]: o }))} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ---------------- 통과하지 못한 이유 */}
      {showWhy && (
        <section className="snp-sec">
          <h4>통과하지 못한 이유</h4>
          {failed.map((a, i) => {
            const open = isOpen(a.attempt, i);
            return (
              <div key={a.attempt} className={`snp-why ${open ? "open" : ""}`}>
                <button
                  type="button"
                  className="snp-why-h"
                  aria-expanded={open}
                  onClick={() => setOpenFail((o) => ({ ...o, [a.attempt]: !open }))}
                >
                  {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  {a.attempt}회차 불합격
                  <span className="snp-time">{a.start}{a.end ? `–${a.end}` : ""}</span>
                </button>
                {open && (
                  <div className="snp-why-b">
                    <FailureEvidence cellId={cellId} stage={st} attempt={a} demo={demo} />
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}

      {/* ---------------- 다음 (한 줄) */}
      {tl && (
        <p className="snp-next">
          {tl.blocked ? "관리자 처리 뒤 이어서 진행" : <>예상 종료 <b>{fmt(tl.end)}</b> · 남은 단계 {tl.items.filter((x) => !x.done).length}개</>}
        </p>
      )}
    </aside>
  );
}

export default StageNowPanel;
