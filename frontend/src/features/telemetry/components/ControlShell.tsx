/**
 * 관제·로그 (LIVE) 화면 전체. 한 페이지.
 *  - 위: 진행 바 · KPI · 선체 미니맵
 *  - 가운데: 작업 흐름도 + 현재 작업 · 단계별 진행률 · 방금 일
 *  - 아래: 모터 그래프 + 시간순 작업 로그 (검사 결과는 접어 둠)
 * 예전 화면으로 되돌리려면 TelemetryView 의 USE_CONTROL_SHELL 을 false 로.
 */
import { progressRunsCache } from "../hullCellStatus";
import { DEMO_CELL, scenarioWork } from "../api/demoScenario";
import { isBackendDemo } from "../api/backendClient";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowLeft, ClipboardCheck, OctagonAlert, RadioTower, X } from "lucide-react";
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
import { useHullStatus } from "./HullMiniMap";
import { StageDetailCard } from "./StageDetailCard";
import { LiveFlowPanel, type PickedNode } from "./LiveFlowPanel";
import { FlowDiagramPage } from "./FlowDiagramPage";
import { MotorGraphPanel } from "./MotorGraphPanel";
import { StageLogPanel } from "./StageLogPanel";
import { HoloShipMap } from "../../vessel/ui/HoloShipMap";
import { HullStatus3D } from "./HullStatus3D";
import { workCellHint } from "../../../shared/domain/workCell";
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

/** 고른 지난 작업(run) 한 건을 흐름도 화면이 쓰는 /status 모양으로. 끝나지 않은 작업이면 계속 새로 받는다 */
function useRunView(client: BackendClient, runId: number | null, live: BStatus | null, steps: BStep[]): BStatus | null {
  const [p, setP] = useState<BProgress["runs"][number] | null>(null);
  useEffect(() => {
    setP(null);
    if (runId == null) return;
    let alive = true;
    const pull = () =>
      client
        .get<BProgress>("/progress", { run_id: runId })
        .then((r) => alive && setP(r.runs[0] ?? null))
        .catch(() => undefined);
    void pull();
    const id = window.setInterval(pull, 5000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [client, runId]);
  return useMemo(() => {
    if (runId == null || !p) return null;
    const { run_id, cell_id, started_at, ended_at, result, source, ...prog } = p;
    return {
      robot_source: live?.robot_source ?? "",
      link_status: live?.link_status ?? "no_data",
      run: { run_id, cell_id, started_at, ended_at, result, source },
      progress: prog,
      current_step: steps.length ? steps[steps.length - 1] : null,
      env: null,
      waiting_reviews: live?.waiting_reviews ?? 0,
      robot: null,
    };
  }, [runId, p, live, steps]);
}

/** 선체 전체 시간: 칸 하나 평균 시간 · 지금까지 쓴 작업 시간 (끝난 작업 기준) */
function useShipTimes(client: BackendClient) {
  const [runs, setRuns] = useState<BProgress["runs"]>([]);
  useEffect(() => {
    let alive = true;
    const pull = () =>
      client
        .get<BProgress>("/progress")
        .then((r) => alive && setRuns(r.runs))
        .catch(() => undefined);
    void pull();
    const id = window.setInterval(pull, 15000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [client]);
  return useMemo(() => {
    const dur = (r: BProgress["runs"][number]) => (r.ended_at ? (new Date(r.ended_at).getTime() - new Date(r.started_at).getTime()) / 1000 : NaN);
    const ended = runs.map(dur).filter((x) => Number.isFinite(x) && x > 0);
    const passed = runs.filter((r) => r.result === "통과").map(dur).filter((x) => Number.isFinite(x) && x > 0);
    const base = passed.length ? passed : ended; // 칸 하나 끝까지 걸린 시간: 통과한 작업 평균 (없으면 끝난 작업 전체)
    return {
      avgCellSec: base.length ? base.reduce((a, b) => a + b, 0) / base.length : null,
      spentSec: ended.reduce((a, b) => a + b, 0),
      firstStart: runs.length ? runs[0].started_at : null,
    };
  }, [runs]);
}

/** 작업 기록이 있는 칸 목록 (칸마다 가장 최근 작업 하나). 흐름도 화면의 "칸 고르기"용 */
function useRunList(client: BackendClient, on: boolean) {
  const [runs, setRuns] = useState<BProgress["runs"]>([]);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    client
      .get<BProgress>("/progress")
      .then((r) => {
        progressRunsCache.runs = r.runs; // 선박 3D 가 다시 열릴 때 바로 쓰게
        if (alive) setRuns(r.runs);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [client, on]);
  return useMemo(() => {
    const last = new Map<string, BProgress["runs"][number]>();
    for (const r of runs) if (r.cell_id) last.set(r.cell_id, r); // run_id 순 → 마지막이 최근
    return [...last.values()].sort((a, b) => b.run_id - a.run_id);
  }, [runs]);
}

/** 선체 전체 작업 칸 수 (양현 kcs_tiles.json). 한 번만 읽는다 */
let tileTotalCache: Promise<number> | null = null;
function useTileTotal(): number | null {
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    if (!tileTotalCache) {
      tileTotalCache = fetch("/kcs_sim/kcs_tiles.json")
        .then((r) => (r.ok ? r.json() : []))
        .then((a: unknown[]) => a.length)
        .catch(() => 0);
    }
    void tileTotalCache.then((v) => alive && setN(v > 0 ? v : null));
    return () => {
      alive = false;
    };
  }, []);
  return n;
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

/** 선체 전체 남은 작업을 '일'로 바꿀 때 하루 작업 시간 (거제 작업 시간 08~17시 = 9시간, 환경 데이터셋과 같은 기준) */
const WORK_HOURS_PER_DAY = 9;

/** true: 관제·로그 탭에 선박 격자만 보인다 (옛 전체 화면으로 되돌리려면 false) */
const SHIP_ONLY = true;

// ---------------------------------------------------------------- 메인
interface ControlShellProps {
  baseUrl: string;
  dataSource: DataSourceMode;
  telemetry: TelemetryState;
}

export function ControlShell({ baseUrl }: ControlShellProps) {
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
      {!SHIP_ONLY && <div className="ctl-head">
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
      </div>}

      <OpsView client={client} baseUrl={baseUrl} live={live} scrollTo={scrollTo} />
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
  baseUrl,
  live,
  scrollTo,
}: {
  client: BackendClient;
  baseUrl: string;
  live: ReturnType<typeof useLive>;
  scrollTo: (id: string) => void;
}) {
  const { s, err } = live;
  const runId = s?.run?.run_id ?? null;
  const { steps, insp } = useRunExtras(client, runId);
  const [picked, setPicked] = useState<PickedNode | null>(null);
  const [calOpen, setCalOpen] = useState(false);
  // 선박 격자만 보기: 주황 칸을 누르면 흐름도(머메이드) 페이지로, 뒤로가기로 선박 화면으로
  const [page, setPage] = useState<"ship" | "flow">("ship");
  // 흐름도에서 볼 작업: null = 지금 작업, 숫자 = 고른 지난 작업
  const [viewRun, setViewRun] = useState<number | null>(null);
  const viewExtras = useRunExtras(client, viewRun);
  const viewS = useRunView(client, viewRun, s, viewExtras.steps);
  const runList = useRunList(client, true); // 선체 칸 더블클릭 때도 쓴다
  const shipTimes = useShipTimes(client);
  const tileTotal = useTileTotal();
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

  // 훅은 아래 조기 반환보다 위에 둔다 (호출 순서가 바뀌면 React 오류)
  const hullStatus = useHullStatus(client, s?.run?.cell_id ?? null, s?.run?.result ?? null);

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

  // 지금 작업 중인 단계의 진행률 (이 단계의 지난 기록 시간 기준) + 이번 회차 시작 때 남은 결함
  const curSt = step?.stage ? stages.find((st) => st.stage === step.stage) : undefined;
  const curPct = curSt ? (curSt.state === "끝남" ? 100 : curSt.total_sec ? Math.min(100, (curSt.done_sec / curSt.total_sec) * 100) : null) : null;
  const curAttempt = step?.attempt ?? 1;
  const prevInsp = step?.stage
    ? insp.filter((i) => i.stage === step.stage && i.attempt < curAttempt).sort((x, y) => y.attempt - x.attempt)[0]
    : undefined;
  const startLeft = curAttempt > 1 ? prevInsp?.left_count ?? null : curSt?.found_count ?? null;

  // 건너뛴 단계도 끝난 것으로 센다 (예: 6/14 + 건너뜀 2 → 8/16)
  const skippedN = prog?.stages_skipped ?? 0;
  const doneN = prog ? prog.stages_passed + skippedN : 0;
  const allN = prog ? prog.stages_total + skippedN : 0;
  // 전체 진행률: 시간 기준 (시간 정보가 없으면 단계 수 기준)
  const pct = sumW > 0 ? (sumD / sumW) * 100 : prog && allN > 0 ? (doneN / allN) * 100 : null;
  // 작업 위치 카드: 칸 번호(S-c40-r04) → 칸 id, 뒤 두 글자(tl/tr/bl/br) → 구역
  const locTile = run?.cell_id ? run.cell_id.replace(/-(tl|tr|bl|br)$/, "") : null;
  const locQuad = ({ tl: "q1", tr: "q2", bl: "q3", br: "q4" } as Record<string, "q1" | "q2" | "q3" | "q4">)[run?.cell_id?.split("-").pop() ?? ""] ?? "full";
  // 3D 관제와 같은 이름 규칙: 사분면이 있으면 작업 단위(S-U082-06), 없으면 칸 번호(S-c41-r03)
  const cellName = run?.cell_id ?? null; // 칸 하나 = cell_id 하나 (사분면 4개 묶음 이름은 쓰지 않음)
  const cellHint = locTile ? workCellHint(locTile, locQuad) : "";
  const hullDone = [...hullStatus.values()].filter((v) => v === "done").length;
  const startedMs = run?.started_at ? new Date(run.started_at).getTime() : NaN;
  const elapsedMin = Number.isFinite(startedMs) ? Math.max(0, Math.round((Date.now() - startedMs) / 60000)) : null;
  const envBad = env != null && !env.ok;
  const rework = prog?.rework_count ?? 0;
  const linkBad = s.link_status === "offline";

  // 선박 격자만 보기 (SHIP_ONLY). 칸 하나에 대해 진행률(%)과 남은 시간만 보여 준다.
  if (SHIP_ONLY && page === "flow") {
    return (
      <div className="ctl-shiponly-flow">
        <div className="ctl-flow-top">
          <button type="button" className="ctl-back" onClick={() => setPage("ship")}>
            <ArrowLeft size={15} /> 선박 화면으로
          </button>
          <label className="ctl-runpick">
            칸
            <select value={viewRun ?? ""} onChange={(e) => setViewRun(e.target.value ? Number(e.target.value) : null)}>
              <option value="">지금 작업{run?.cell_id ? ` (${run.cell_id})` : ""}</option>
              {runList
                .filter((r) => r.run_id !== run?.run_id)
                .map((r) => (
                  <option key={r.run_id} value={r.run_id}>
                    {r.cell_id} · #{r.run_id} · {r.result} · {r.started_at.slice(5, 16).replace("T", " ")}
                  </option>
                ))}
            </select>
          </label>
        </div>
        <div className="ctl-shiponly-flowbody">
          {viewRun != null && !viewS ? (
            <p className="text-muted">고른 작업을 불러오는 중…</p>
          ) : (
            <FlowDiagramPage
              s={viewRun != null ? viewS : s}
              picked={picked}
              onPick={setPicked}
              steps={viewRun != null ? viewExtras.steps : steps}
              insp={viewRun != null ? viewExtras.insp : insp}
              baseUrl={baseUrl}
            />
          )}
        </div>
      </div>
    );
  }
  if (SHIP_ONLY) {
    // 연결 끊김: 끊겼을 때만 구석에 작게 (평소엔 안 보임). 화면 값이 언제 것인지 같이 적는다
    const lastT = s.robot?.t ? new Date(s.robot.t).getTime() : NaN;
    const agoMin = Number.isFinite(lastT) ? Math.max(0, Math.round((Date.now() - lastT) / 60000)) : null;
    const lost = linkBad ? `로봇 연결 끊김${agoMin != null ? ` · ${agoMin}분 전 값` : ""}` : err ? "서버 응답 없음 · 마지막 값 표시 중" : null;
    return (
      <div className="ctl-shiponly">
        {lost && (
          <div className="ctl-lost" role="status" title={err || "로봇 상태가 들어오지 않아요"}>
            <AlertTriangle size={13} /> {lost}
          </div>
        )}
        {/* 선체 3D: 재민 디자인(HullStatus3D). 작업 중 칸으로 가까이 다가가 시작, 칸 더블클릭 → 이 틀의 흐름도 페이지 */}
        <HullStatus3D
          client={client}
          noPreview
          current={{
            cellId: run?.cell_id ?? null,
            result: run?.result ?? null,
            pct,
            task: step?.stage ? stageName(step.stage) : null,
            remain: run ? (remainSec != null ? `${fmtMinutes(remainSec)} 남음` : "계산 중") : null,
          }}
          onOpenCell={(tile) => {
            // 칸 한 개 = cell_id 한 개. 그 칸의 가장 최근 작업으로 흐름도를 연다 (지금 작업 칸이면 지금 작업)
            const base = (id: string | null) => (id ?? "").replace(/-(tl|tr|bl|br)$/, "");
            if (run && base(run.cell_id) === tile) setViewRun(null);
            else {
              // 그 칸의 가장 최근 작업(run)을 연다 (완료된 칸도 진행 요약·회차 상세가 다 보이게)
              const hit = runList.filter((r) => base(r.cell_id) === tile).sort((x, y) => y.run_id - x.run_id)[0];
              if (!hit) return; // 작업 기록이 없는 칸
              setViewRun(hit.run_id);
            }
            setPage("flow");
          }}
          footer={(() => {
            // 남은 칸 × 칸 평균 시간 + 지금 칸 남은 시간 = 남은 작업 시간 (쉬지 않고 계속 했을 때)
            const avg = shipTimes.avgCellSec;
            const doneN = [...hullStatus.values()].filter((v) => v !== "cur").length; // 작업 중 칸 빼고 모두 완료
            const leftCells = tileTotal != null ? Math.max(0, tileTotal - doneN - (run ? 1 : 0)) : null;
            const remainAll = avg != null && leftCells != null ? leftCells * avg + (remainSec ?? 0) : null;
            const hullPct = tileTotal ? (doneN / tileTotal) * 100 : null;
            const pctTxt = hullPct == null ? "-" : hullPct > 0 && hullPct < 0.1 ? "<0.1" : hullPct.toFixed(1);
            const live = run?.cell_id && run.result === "진행중";
            return (
              <div className="ctl-sum">
                <div className="ctl-sum-grid">
                  <div className="ctl-sum-k">
                    <span>선체 전체 진행</span>
                    <b>{pctTxt}%</b>
                    <em>{doneN.toLocaleString()} / {tileTotal != null ? tileTotal.toLocaleString() : "-"}칸 완료</em>
                  </div>
                  <div className="ctl-sum-k">
                    <span>지금까지 작업</span>
                    <b>{fmtMinutes(shipTimes.spentSec)}</b>
                    <em>칸당 평균 {avg != null ? fmtMinutes(avg) : "-"}</em>
                  </div>
                  <div className="ctl-sum-k" title={`남은 칸 수 × 칸당 평균 시간을 하루 작업 ${WORK_HOURS_PER_DAY}시간으로 나눈 값. 환경 대기·쉬는 날은 빼지 않았어요`}>
                    <span>남은 작업</span>
                    <b>{remainAll != null ? `약 ${Math.max(1, Math.ceil(remainAll / 3600 / WORK_HOURS_PER_DAY)).toLocaleString()}일` : "-"}</b>
                    <em>하루 {WORK_HOURS_PER_DAY}시간 작업 기준</em>
                  </div>
                </div>
                <div className="ctl-sum-bar">
                  <i style={{ width: `${Math.min(100, Math.max(hullPct ?? 0, doneN > 0 ? 0.6 : 0))}%` }} />
                </div>
                {/* 지금 칸은 한 줄만. 누르면 그 칸 공정 화면에서 자세히 */}
                <button
                  type="button"
                  className="ctl-sum-now"
                  onClick={() => {
                    setViewRun(run ? null : latest?.id ?? null);
                    setPage("flow");
                  }}
                >
                  {live ? (
                    <>
                      <i className="dot" /> {isBackendDemo() && run!.cell_id === DEMO_CELL && scenarioWork().result === "확인대기" ? "확인 대기" : "작업 중"} <b>{run!.cell_id}</b>
                      {step?.stage && <> · {stageName(step.stage)}</>}
                      {pct != null && <> · {Math.round(pct)}%</>}
                      <span className="go">자세히 ›</span>
                    </>
                  ) : (
                    <>
                      지금 작업 중인 칸 없음 <span className="go">칸별 작업 기록 ›</span>
                    </>
                  )}
                </button>
              </div>
            );
          })()}
        />
      </div>
    );
  }

  return (
    <div className="ctl-dock">
      <div className="ctl-ops ctl-main">
      <div className="ctl-cols">
        {/* 왼쪽: 작업 흐름도 */}
        <LiveFlowPanel s={s} picked={picked} onPick={setPicked} />
        {/* 오른쪽: 지금 상황 + 선택한 작업 (합침) */}
        <div className="ctl-nowcol">
      {/* 지금 상황: 한 칸에 위에서 아래로 (지금 작업 → 전체 진행률 → 4대 공정 → 알림) */}
      <div className="panel ctl-now2">
        <div className="ctl-now2-top">
          <span className="ctl-now2-id">
            <span className="ctl-dot" /> {run ? `작업 ${run.run_id}` : "대기 중"}
          </span>
          {run && <code className="ctl-cell" title={cellHint ? `칸 위치 ${cellHint}` : undefined}>{cellName ?? "-"}</code>}
          {elapsedMin != null && <span className="ctl-now2-time">{run?.started_at.slice(11, 16)} 시작 · {fmtMinutes(elapsedMin * 60)} 지남</span>}
        </div>

        {step?.stage ? (
          <div className="ctl-now2-cur">
            <div className="ctl-now2-label">지금 하는 일</div>
            <div className="ctl-now2-title">
              <h2>{stageName(step.stage)}</h2>
              {step.attempt != null && <em className="ctl-now2-try">{step.attempt}회차</em>}
            </div>
            {step.tool && <div className="ctl-now2-tool">도구 · {step.tool}</div>}
            {curSt && (
              <>
                <div className="ctl-now2-bar">
                  <div className="ctl-now2-track">
                    <i style={{ width: `${curPct ?? 0}%` }} />
                  </div>
                  <b>{curPct != null ? `${curPct.toFixed(0)}%` : "-"}</b>
                </div>
                <div className="ctl-now2-sub">
                  {startLeft != null
                    ? `이번 회차 시작 때 남은 결함 ${startLeft}개${curPct != null ? " · 지난 기록 기준 진행률" : ""}`
                    : curPct != null
                      ? "지난 기록 기준 진행률"
                      : "지난 기록이 쌓이면 진행률이 표시돼요"}
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="ctl-now2-cur">
            <div className="ctl-now2-title">
              <h2>지금 하는 작업 없음</h2>
            </div>
          </div>
        )}

        <div className="ctl-now2-all">
          <div className="ctl-now2-pct">
            <b>{pct != null ? pct.toFixed(0) : "-"}</b>
            <i>%</i>
          </div>
          <div className="ctl-now2-allt">
            <strong>전체 진행률</strong>
            <span>{prog ? `${doneN}/${allN} 단계 합격${skippedN > 0 ? ` (건너뜀 ${skippedN})` : ""}` : "작업 없음"}</span>
          </div>
          <div className="ctl-now2-eta">
            <small>완료 예정</small>
            <b>{eta ?? "-"}</b>
            <span>{remainSec != null ? `약 ${fmtMinutes(remainSec)} 남음` : "기록이 쌓이면 표시"}</span>
          </div>
        </div>

        <div className="ctl-seg4 ctl-seg4b" style={{ gridTemplateColumns: segCols }}>
          {groups.map((g, i) => {
            const fill = g.skipped ? 100 : g.w > 0 ? (g.d / g.w) * 100 : 0;
            return (
              <div key={g.name} className={`ctl-seg4-item ${g.state}`}>
                <div className="ctl-seg4-bar">
                  <div style={{ width: `${fill}%` }} />
                </div>
                <div className="ctl-seg4-name">
                  {g.state === "done" ? "✓ " : `${"①②③④"[i]} `}
                  {g.name}
                </div>
                <div className="ctl-seg4-state">{g.state === "cur" ? `진행 중 ${fill.toFixed(0)}%` : g.skipped ? "해당 없음" : g.state === "done" ? "끝남" : "대기"}</div>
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
          <StageDetailCard
            stage={pickedStage ?? step?.stage ?? null}
            isCurrent={pickedStage == null || pickedStage === (step?.stage ?? null)}
            stages={stages}
            insp={insp}
            curAttempt={step?.attempt ?? null}
            curTool={step?.tool ?? null}
          />
        </div>
      </div>

      {/* 아래: 모터 그래프 + 검사 결과 나란히 */}
      <div className="ctl-lower" id="ops-motor">
        <MotorGraphPanel client={client} runId={runId ?? latest?.id ?? null} />
        <details className="panel ctl-legacy ctl-insp" open>
          <summary>검사 결과 (불합격 먼저)</summary>
          <div className="ctl-legacy-body">
            <InspectionPanel client={client} day={(run?.started_at ?? "").slice(0, 10) || latest?.day || todayIso()} runId={runId ?? latest?.id ?? null} />
          </div>
        </details>
      </div>
      </div>

      <aside className="ctl-aside">
          {/* 3D 관제 오른쪽 창과 같은 모양: 상태 칩 → 작업 위치 → (배 대신) 선체 작업 진행 → 단계별 진행·로그 */}
          <div className="ctl-chips">
            <span className={`ctl-chip ${linkBad ? "bad" : "ok"}`}>
              <i /> {linkBad ? "연결 끊김" : "LIVE"}
            </span>
            <button type="button" className={`ctl-chip ${envBad ? "bad" : env ? "ok" : ""}`} onClick={() => setCalOpen(true)} title="지난 환경 이력 보기">
              <i /> 환경 {env ? (env.ok ? "가능" : "불가") : "N/A"}
              {env && ` · ${fmtNum(env.temp_c)}℃ · 습도 ${fmtNum(env.humidity)}%`}
            </button>
          </div>
          {locTile && (
            <section className="mc-loc-card compact loc-v-f ctl-loc" title="끌어서 돌리기 · 휠로 확대/축소 · 더블클릭하면 처음 시점">
              <HoloShipMap variant="f" rotatable paint={hullStatus} tileId={locTile} quadrant={locQuad} cellLabel={cellName ?? locTile} />
              <div className="ctl-hull-head">
                <strong>선체 작업 진행</strong>
                <span>통과 {hullDone}칸 · 작업된 칸 {hullStatus.size}</span>
              </div>
              <div className="ctl-hull-legend">
                <span><i style={{ background: "#ff8a1f" }} />지금</span>
                <span><i style={{ background: "#10b981" }} />통과</span>
                <span><i style={{ background: "#ef4444" }} />확인대기</span>
                <span><i style={{ background: "#5d6c82" }} />중단·끊김</span>
                <span><i style={{ background: "transparent", border: "1px solid #5d6c82" }} />아직</span>
              </div>
            </section>
          )}
          <StageLogPanel
            client={client}
            runId={runId ?? latest?.id ?? null}
            stages={stages}
            steps={steps}
            insp={insp}
            curStage={step?.stage ?? null}
            curAttempt={step?.attempt ?? null}
            curTool={step?.tool ?? null}
            curReason={step?.reason ?? null}
            pickedStage={pickedStage}
            picked={picked}
            onClear={() => setPicked(null)}
          />
        </aside>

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
