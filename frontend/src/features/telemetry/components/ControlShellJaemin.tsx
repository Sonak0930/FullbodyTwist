/**
 * 관제·로그 (LIVE) 화면 전체. 한 페이지.
 *  - 위: 진행 바 · KPI · 선체 미니맵
 *  - 가운데: 작업 흐름도 + 현재 작업 · 단계별 진행률 · 방금 일
 *  - 아래: 모터 그래프 + 시간순 작업 로그 (검사 결과는 접어 둠)
 * 예전 화면으로 되돌리려면 TelemetryView 의 USE_CONTROL_SHELL 을 false 로.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CalendarDays, ClipboardCheck, OctagonAlert, RadioTower, X } from "lucide-react";
import {
  BackendClient,
  fmtNum,
  stageName,
  todayIso,
  type BInspection,
  type BProgress,
  type BReview,
  type BStage,
  type BStatus,
  type BStep,
} from "../api/backendClient";
import { STAGE_FLOW } from "../flow/coatingFlow";
import type { DataSourceMode } from "../../../types";
import type { TelemetryState } from "../types";
import { EnvCalendarPanel, InspectionPanel } from "./ControlRoom";
import { HullStatus3D } from "./HullStatus3D";
import { LiveFlowPanel, type PickedNode } from "./LiveFlowPanel";
import { MotorGraphPanel } from "./MotorGraphPanel";
import { RunTimeline } from "./RunTimeline";
import "../controlShell.css";

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// ---------------------------------------------------------------- 실시간 상태 (헤더와 운영이 같이 쓴다)
function useLive(client: BackendClient) {
  const [s, setS] = useState<BStatus | null>(null);
  const [reviews, setReviews] = useState<BReview[]>([]);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    try {
      const [st, rv] = await Promise.all([
        client.get<BStatus>("/status"),
        client.get<{ items: BReview[] }>("/reviews", { status: "waiting" }),
      ]);
      setS(st);
      setReviews(rv.items);
      setErr("");
    } catch (e) {
      setErr(errText(e));
    }
  }, [client]);
  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), 2000);
    return () => window.clearInterval(id);
  }, [load]);
  return { s, reviews, err, reload: load };
}

/** 지금 작업의 판단 기록(최근 일)과 검사 결과 */
function useRunExtras(client: BackendClient, runId: number | null) {
  const [steps, setSteps] = useState<BStep[]>([]);
  const [insp, setInsp] = useState<BInspection[]>([]);
  useEffect(() => {
    if (runId == null) {
      setSteps([]);
      setInsp([]);
      return;
    }
    let alive = true;
    const pull = () => {
      client
        .get<{ items: BStep[] }>("/steps", { run_id: runId })
        .then((r) => alive && setSteps(r.items))
        .catch(() => undefined);
      client
        .get<{ items: BInspection[] }>("/results", { run_id: runId })
        .then((r) => alive && setInsp(r.items))
        .catch(() => undefined);
    };
    pull();
    const id = window.setInterval(pull, 4000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [client, runId]);
  return { steps, insp };
}

// ---------------------------------------------------------------- 4대 공정 묶기
const GROUPS = ["표면처리", "청소", "도장", "검사·후속"];
function groupOf(stage: string | null | undefined): number {
  const c = (stage ?? "")[0];
  if (c === "C") return 1;
  if (c === "D") return 2;
  if (c === "E") return 3;
  return 0; // B, Q
}

function fmtMinutes(sec: number): string {
  const m = Math.max(1, Math.round(sec / 60));
  if (m < 60) return `약 ${m}분`;
  return `약 ${Math.floor(m / 60)}시간 ${m % 60}분`;
}

// ---------------------------------------------------------------- 메인
interface ControlShellProps {
  baseUrl: string;
  dataSource: DataSourceMode;
  telemetry: TelemetryState;
}

export function ControlShellJaemin({ baseUrl }: ControlShellProps) {
  const client = useMemo(() => new BackendClient(baseUrl), [baseUrl]);
  const live = useLive(client);

  /** 같은 페이지의 카드로 이동 (잠깐 강조) */
  const scrollTo = (id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    el.classList.remove("ctl-flash");
    void el.offsetWidth; // 애니메이션 다시 시작
    el.classList.add("ctl-flash");
  };

  const { s, reviews, err } = live;
  /** 알림함은 다른 화면(사이드바)에 있다. 그 버튼을 눌러 연다 */
  const openInbox = () => {
    const el = [...document.querySelectorAll<HTMLElement>("button, a, [role=button], [role=tab]")].find((e) => (e.textContent ?? "").includes("알림함"));
    el?.click();
  };
  const link = s
    ? ({ connected: ["연결", "ok"], offline: ["끊김", "bad"], no_data: ["데이터 없음", "idle"] } as Record<string, [string, string]>)[s.link_status] ?? [s.link_status, "idle"]
    : err
      ? ["서버 응답 없음", "bad"]
      : ["확인 중", "idle"];
  const waiting = s?.waiting_reviews ?? reviews.length;

  return (
    <div className="ctl-root">
      <div className="ctl-head">
        <h2 className="ctl-title">관제·로그</h2>
        <div className="ctl-head-right">
          <button
            type="button"
            className={`ctl-badge ${waiting > 0 ? "warn" : ""}`}
            onClick={openInbox}
            title="알림함으로 이동"
          >
            <ClipboardCheck size={14} /> 확인 요청 {waiting}건
          </button>
          <span className={`ctl-live ${link[1]}`} title={err ? `마지막 요청 실패: ${err}` : "2초마다 갱신"}>
            <RadioTower size={14} /> LIVE · {link[0]}
          </span>
          <button
            type="button"
            className="ctl-estop"
            title="모든 로봇 관절·펌프·툴 즉시 정지 (단축키: ESC)"
            onClick={() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))}
          >
            <OctagonAlert size={15} /> 비상정지
          </button>
        </div>
      </div>

      <OpsView client={client} live={live} scrollTo={scrollTo} />
    </div>
  );
}

// ================================================================ 운영
/** 흐름도 칸 → 백엔드 단계 */
function stageOfNode(id: string | null): string | null {
  if (!id) return null;
  for (const [stage, n] of Object.entries(STAGE_FLOW)) {
    if ([n.judge, n.work, n.env, n.wait, n.inspect].includes(id)) return stage;
  }
  return null;
}

function OpsView({
  client,
  live,
  scrollTo,
}: {
  client: BackendClient;
  live: ReturnType<typeof useLive>;
  scrollTo: (id: string) => void;
}) {
  const { s, err } = live;
  const runId = s?.run?.run_id ?? null;
  const { insp } = useRunExtras(client, runId);
  const [picked, setPicked] = useState<PickedNode | null>(null);
  const [calOpen, setCalOpen] = useState(false);
  // 지금 작업이 없을 때 모터 그래프·검사 결과가 볼 가장 최근 작업
  const [latest, setLatest] = useState<{ id: number; day: string } | null>(null);
  useEffect(() => {
    let alive = true;
    client
      .get<BProgress>("/progress")
      .then((p) => {
        const r = p.runs[p.runs.length - 1];
        if (alive && r) setLatest({ id: r.run_id, day: r.started_at.slice(0, 10) });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [client]);

  if (!s) {
    return (
      <div className="panel">
        <p className="text-muted">{err ? `백엔드 응답 없음: ${err}` : "불러오는 중…"}</p>
      </div>
    );
  }

  const { run, current_step: step, env, progress: prog } = s;
  const stages = prog?.stages ?? [];
  const curGroup = step?.stage ? groupOf(step.stage) : -1;
  const pickedStage = stageOfNode(picked?.id ?? null);

  // 4대 공정 막대: 길이 = 실제 걸리는 시간(지난 기록 기준), 채움 = 지금까지 한 시간
  const knownTot = stages.filter((st) => st.total_sec != null && st.total_sec > 0);
  const avgSec = knownTot.length ? knownTot.reduce((a, st) => a + (st.total_sec ?? 0), 0) / knownTot.length : null;
  const weightOf = (st: BStage) => (st.total_sec != null && st.total_sec > 0 ? st.total_sec : avgSec ?? 1);
  const doneOf = (st: BStage) => (st.state === "끝남" ? weightOf(st) : st.total_sec ? Math.min(st.done_sec, st.total_sec) : 0);
  const groups = GROUPS.map((name, i) => {
    const list = stages.filter((st) => groupOf(st.stage) === i);
    const passed = list.filter((st) => st.state === "끝남").length;
    // 할 단계가 하나도 없었는데(결함 없음) 뒤 공정이 이미 시작됐으면 "해당 없음"으로 끝난 것으로 본다 (초록)
    const skipped = list.length === 0 && (i < curGroup || stages.some((st) => groupOf(st.stage) > i && st.attempts > 0));
    const state: "done" | "cur" | "todo" = skipped || (list.length > 0 && passed === list.length) ? "done" : i === curGroup ? "cur" : "todo";
    const w = list.reduce((a, st) => a + weightOf(st), 0);
    const d = list.reduce((a, st) => a + doneOf(st), 0);
    return { name, total: list.length, passed, state, skipped, w, d };
  });
  const sumW = groups.reduce((a, g) => a + g.w, 0);
  const sumD = groups.reduce((a, g) => a + g.d, 0);
  const segCols = groups.map((g) => `${Math.max(g.w, sumW * 0.1, 1)}fr`).join(" ");

  // 남은 시간 (지난 기록으로 낸 예상)
  let remainSec: number | null = null;
  const known = stages.filter((st) => st.state !== "끝남" && st.total_sec != null);
  if (known.length > 0) remainSec = known.reduce((a, st) => a + Math.max(0, (st.total_sec ?? 0) - st.done_sec), 0);
  const eta = remainSec != null ? new Date(Date.now() + remainSec * 1000).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false }) : null;

  // 건너뛴 단계도 끝난 것으로 센다 (예: 6/14 + 건너뜀 2 → 8/16)
  const skippedN = prog?.stages_skipped ?? 0;
  const doneN = prog ? prog.stages_passed + skippedN : 0;
  const allN = prog ? prog.stages_total + skippedN : 0;
  // 전체 진행률: 시간 기준 (시간 정보가 없으면 단계 수 기준)
  const pct = sumW > 0 ? (sumD / sumW) * 100 : prog && allN > 0 ? (doneN / allN) * 100 : null;
  const startedMs = run?.started_at ? new Date(run.started_at).getTime() : NaN;
  const elapsedMin = Number.isFinite(startedMs) ? Math.max(0, Math.round((Date.now() - startedMs) / 60000)) : null;
  const inspPass = insp.length > 0 ? (insp.filter((i) => i.passed).length / insp.length) * 100 : null;
  const envBad = env != null && !env.ok;
  const rework = prog?.rework_count ?? 0;
  const linkBad = s.link_status === "offline";
  const hullCurrent = { cellId: run?.cell_id ?? null, result: run?.result ?? null, pct, task: step?.stage ? stageName(step.stage) : null };


  return (
    <div className="ctl-ops">
      {/* 맨 위 전체 크기 3D 선체: 칸 상태 색 (파랑 끝남 · 노랑 여러 번 · 빨강 문제 · 작업 중 슬라이드 + %) */}
      <HullStatus3D client={client} current={hullCurrent} />

      {/* 지금 상황: 전체 진행률(시간 기준) + 4대 공정 막대 + 완료 예정 */}
      <div className="panel ctl-strip ctl-strip2">
        <div className="ctl-strip-main">
          <div className="ctl-strip-top">
            <h3>
              <span className="ctl-dot" /> 지금 {run ? `작업 ${run.run_id} · ${run.cell_id ?? "-"}` : "대기 중"}
              {step && <span className="ctl-now"> · {stageName(step.stage)}</span>}
              {elapsedMin != null && <span className="ctl-since"> · {run?.started_at.slice(11, 16)} 시작 ({fmtMinutes(elapsedMin * 60)} 지남)</span>}
            </h3>
          </div>
          <div className="ctl-bigpct">
            <b>{pct != null ? pct.toFixed(0) : "-"}</b>
            <i>%</i>
            <div>
              <strong>전체 진행률</strong>
              <span>{prog ? `${doneN}/${allN} 단계 합격${skippedN > 0 ? ` (건너뜀 ${skippedN})` : ""}` : "작업 없음"}</span>
            </div>
          </div>
          <div className="ctl-seg4" style={{ gridTemplateColumns: segCols }}>
            {groups.map((g, i) => {
              const fill = g.skipped ? 100 : g.w > 0 ? (g.d / g.w) * 100 : 0;
              return (
                <div key={g.name} className={`ctl-seg4-item ${g.state}`}>
                  <div className="ctl-seg4-bar">
                    <div style={{ width: `${fill}%` }} />
                  </div>
                  <div className="ctl-seg4-text">
                    <span>
                      {g.state === "done" ? "✓ " : `${"①②③④"[i]} `}
                      {g.name}
                    </span>
                    <span>{g.state === "cur" ? `진행 중 ${fill.toFixed(0)}%` : g.skipped ? "해당 없음" : g.state === "done" ? "끝남" : "대기"}</span>
                  </div>
                </div>
              );
            })}
          </div>
          {(envBad || rework > 0 || linkBad) && (
            <div className="ctl-warns">
              {envBad && (
                <button type="button" className="ctl-warn" onClick={() => setCalOpen(true)}>
                  <AlertTriangle size={14} /> 오늘 작업 불가 ({(env?.reasons ?? []).join(" / ") || "환경 조건"}) · 이력 보기 ›
                </button>
              )}
              {rework > 0 && (
                <span className="ctl-warn static">
                  <AlertTriangle size={14} /> 재작업 {rework}회 발생
                </span>
              )}
              {linkBad && (
                <button type="button" className="ctl-warn" onClick={() => scrollTo("ops-motor")}>
                  <AlertTriangle size={14} /> 로봇 연결 끊김 · 모터 그래프 보기 ›
                </button>
              )}
            </div>
          )}
        </div>
        <div className="ctl-strip-eta">
          <span className="ctl-eta-label">완료 예정</span>
          <b>{eta ?? "-"}</b>
          <strong>{remainSec != null ? `${fmtMinutes(remainSec)} 남음` : "지난 기록이 쌓이면 표시"}</strong>
          <span className="ctl-eta-note">지난 기록 기준 · 재작업이 생기면 늘어나요</span>
        </div>
      </div>

      {/* KPI 4개: 크기·형식 통일 */}
      <div className="ctl-kpis">
        <Kpi label="오늘 작업" value={env ? (env.ok ? "가능" : "불가") : "-"} sub={env ? `습도 ${Math.round(env.humidity)}% · ${Math.round(env.temp_c)}°C` : "환경 기록 없음"} warn={envBad} onClick={() => setCalOpen(true)} />
        <Kpi label="재작업" value={`${rework}회`} sub={rework > 0 ? "이 작업에서 누적" : "없음"} warn={rework > 0} />
        <Kpi label="검사 합격률 (현재 작업)" value={inspPass != null ? `${inspPass.toFixed(0)}%` : "-"} sub={insp.length > 0 ? `검사 ${insp.length}번 중 합격 ${insp.filter((i) => i.passed).length}번` : "검사 기록 없음"} />
        <Kpi label="걸린 시간" value={elapsedMin != null ? fmtMinutes(elapsedMin * 60) : "-"} sub={run?.started_at ? `${run.started_at.slice(11, 16)} 시작` : "작업 없음"} />
      </div>

      <div className="ctl-cols">
        {/* 왼쪽: 흐름도 (정해진 영역 안에서 끌기) */}
        <LiveFlowPanel s={s} picked={picked} onPick={setPicked} />

        <div className="ctl-right">
          {/* 현재 작업 */}
          <div className="panel ctl-task">
            <div className="block-head">
              <h3>현재 작업</h3>
              {run && <span className={`lvl-tag ${resultCls(run.result)}`}>{run.result}</span>}
            </div>
            <dl className="ctl-dl">
              <div>
                <dt>지금 단계</dt>
                <dd>{step ? `${stageName(step.stage)}${step.attempt ? ` · ${step.attempt}회차` : ""}` : "-"}</dd>
              </div>
              <div>
                <dt>오늘 작업</dt>
                <dd className={env && !env.ok ? "bad" : ""}>
                  {env ? (env.ok ? "가능" : "불가") : "-"}
                  {env && (
                    <span className="ctl-sub">
                      {" "}
                      · {fmtNum(env.temp_c)}℃ · 습도 {fmtNum(env.humidity)}%
                    </span>
                  )}
                  <button type="button" className="ctl-icon-btn" title="지난 환경 이력 보기" aria-label="지난 환경 이력 달력 열기" onClick={() => setCalOpen(true)}>
                    <CalendarDays size={16} />
                  </button>
                </dd>
              </div>
            </dl>
            {step?.reason && <p className="ctl-reason">판단 이유: {step.reason}</p>}
          </div>

          {/* 단계별 진행률 (칸을 누르면 그 단계가 강조) */}
          <StageProgress stages={stages} pickedStage={pickedStage} picked={picked} onClear={() => setPicked(null)} />

          {/* 시간순 작업 로그: 최신 3줄은 강조 */}
          <RunTimeline client={client} runId={runId ?? latest?.id ?? null} />
        </div>
      </div>

      {/* 아래: 모터 그래프 + 시간순 작업 로그 (검사 결과는 접어 둠) */}
      <div className="ctl-bottom" id="ops-motor">
        <MotorGraphPanel client={client} runId={runId ?? latest?.id ?? null} />
        <div className="ctl-logcol">
          <details className="panel ctl-legacy" open>
            <summary>검사 결과 (불합격 먼저)</summary>
            <div className="ctl-legacy-body">
              <InspectionPanel client={client} day={(run?.started_at ?? "").slice(0, 10) || latest?.day || todayIso()} runId={runId ?? latest?.id ?? null} />
            </div>
          </details>
        </div>
      </div>

      {/* 지난 환경 이력 달력 (팝오버) */}
      {calOpen && (
        <div className="ctl-modal" role="dialog" aria-label="환경 이력 달력" onClick={() => setCalOpen(false)}>
          <div className="ctl-modal-body" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="ctl-modal-close btn btn-xs btn-ghost" onClick={() => setCalOpen(false)} aria-label="닫기">
              <X size={14} /> 닫기
            </button>
            <EnvCalendarPanel client={client} />
          </div>
        </div>
      )}
    </div>
  );
}

/** 이 작업의 단계별 진행률. 시도별 내역은 보여주지 않는다 */
function StageProgress({ stages, pickedStage, picked, onClear }: { stages: BStage[]; pickedStage: string | null; picked: PickedNode | null; onClear: () => void }) {
  const rowRef = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    rowRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [pickedStage]);
  // 다음 차례: 진행 중인 단계 바로 다음(진행 중인 단계가 없으면 표시하지 않음)
  const curIdx = stages.findIndex((x) => x.state === "진행중");
  const nextIdx = curIdx >= 0 ? (curIdx + 1 < stages.length && stages[curIdx + 1].state !== "끝남" ? curIdx + 1 : -1) : -1;
  return (
    <div className="panel ctl-stages">
      <div className="block-head">
        <h3>단계별 진행률</h3>
        {picked && (
          <button type="button" className="btn btn-xs btn-ghost" onClick={onClear} title="선택한 칸 해제">
            누른 칸 · {picked.title} ✕
          </button>
        )}
      </div>
      {stages.length === 0 ? (
        <p className="text-muted">진행 중인 작업이 없어요.</p>
      ) : (
        <ul>
          {stages.map((st, i) => {
            const ratio = st.state === "끝남" ? 1 : st.total_sec ? Math.min(1, st.done_sec / st.total_sec) : 0;
            const on = st.stage === pickedStage;
            return (
              <li key={st.stage} ref={on ? rowRef : undefined} className={`${on ? "on" : ""} ${st.state === "진행중" ? "cur" : ""} ${st.state === "끝남" ? "done" : ""} ${i === nextIdx ? "next" : ""}`}>
                <span className="ctl-st-name">{stageName(st.stage)}{i === nextIdx ? <b className="ctl-st-next">다음</b> : null}</span>
                <span className="ctl-st-bar">
                  <i style={{ width: `${ratio * 100}%` }} />
                </span>
                <span className="ctl-st-state">{st.state}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function resultCls(r: string): string {
  if (r === "환경대기" || r === "실패" || r === "중단") return "lvl-error";
  if (r === "확인대기" || r === "진행중") return "lvl-warning";
  return "";
}

function Kpi({ label, value, sub, warn, onClick }: { label: string; value: string; sub: string; warn?: boolean; onClick?: () => void }) {
  const body = (
    <>
      <span className="ctl-kpi-label">{label}</span>
      <strong className={`ctl-kpi-value ${warn ? "warn" : ""}`}>{value}</strong>
      <span className="ctl-kpi-sub">{sub}</span>
    </>
  );
  return onClick ? (
    <button type="button" className="ctl-kpi click" onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className="ctl-kpi">{body}</div>
  );
}
