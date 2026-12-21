// DEMO 시나리오 재생: 실제 한 작업(칸 1개)을 재현한 기록을 2초마다 한 줄씩 펼쳐 보여 준다.
// 값은 가짜지만 모양은 LIVE 백엔드 응답(/steps · /results · /reviews · /progress 의 run)과 같아서,
// 화면은 LIVE 와 똑같은 경로(liveCellAttempts · 알림함)로 그린다.
// 중간에 모서리 검사가 불합격해 확인 요청이 뜨고, 알림함에서 답할 때까지 재생이 멈춘다.
// 답(재작업 · 통과 · 중단)에 따라 뒤의 기록이 갈라진다. 답은 화면 안에서만 기억한다 (새로고침하면 처음부터).
// 기록과 작업 흐름이 한 세트다: '작업' 기록마다 모사 실험이 같은 단계의 3D 동작을 재생하고(scenarioWork),
// 동작이 끝나거나 정해 둔 시간이 지날 때까지 시계를 세운다(holdScenario). '녹화용 시연' 버튼은 처음부터 다시 튼다(restartScenario).
import type { BInspection, BProgressRun, BReview, BStage, BStep } from "./backendClient";

export const DEMO_CELL = "P-c25-r03";
const RUN_ID = 900001; // 시연 DB 의 작업 번호와 겹치지 않는 값
const REVIEW_ID = 900001;
const START = "2026-12-21T14:00:00";
export const TICK_MS = 2000;

type Answer = "retry" | "accept" | "abort";
type DemoReview = BReview & {
  status: "waiting" | "answered";
  requested_at: string;
  answer: Answer | null;
  answered_by: string | null;
  answered_at: string | null;
  note: string | null;
  retry_count: number | null;
};

/** 재생 한 칸 = 판단·작업 기록 하나 또는 검사 결과 하나 (배열 순서 = 재생 순서) */
type Ev = { step: BStep } | { insp: BInspection };

let stepId = 0;
const step = (t: string, node: string, stage: string | null, attempt: number | null, decision: string | null, reason: string, tool: string | null = null): Ev =>
  ({ step: { step_id: ++stepId, run_id: RUN_ID, t: `2026-12-21T${t}`, node, stage, attempt, cell_id: DEMO_CELL, tool, decision, reason } });
const insp = (t: string, stage: string, attempt: number, found: number, left: number): Ev => ({
  insp: {
    insp_id: ++stepId, run_id: RUN_ID, t: `2026-12-21T${t}`, stage, attempt, defect_type: null, found_count: found, left_count: left,
    left_pct: Math.round((left / found) * 100), pass_percentage: 10, passed: left === 0 ? 1 : 0, cell_id: DEMO_CELL,
  },
});

const GRINDER = "디스크 그라인더";

/** 확인 요청이 뜨기 전까지 */
const BEFORE: Ev[] = [
  step("14:00:00", "칸확인", null, null, null, "칸 P-c25-r03 확인"),
  step("14:00:20", "검출", null, null, null, "B1 슬래그 2개 · B2 스패터 0개 · B3 비드 0개 · B4 모서리 1곳"),
  // B1 슬래그: 있음 → 작업 → 검사 통과
  step("14:00:40", "작업판단", "B1_slag", 1, "예", "B1 슬래그 2개 검출 → 면형 작업", "니들 스케일러"),
  step("14:01:30", "작업", "B1_slag", 1, null, "면형 반복 작업", "니들 스케일러"),
  insp("14:01:50", "B1_slag", 1, 2, 0),
  // B2 스패터 · B3 비드: 0개 → 건너뜀 (작업·검사 기록 없음)
  step("14:02:00", "작업판단", "B2_spatter", 1, "아니오", "스패터 대상 없음 → 다음 단계"),
  step("14:02:10", "작업판단", "B3_bead", 1, "아니오", "비드 대상 없음 → 다음 단계"),
  // B4 모서리: 2회 작업해도 불합격 → 관리자 확인 요청
  step("14:02:20", "작업판단", "B4_edge", 1, "예", "모서리 1곳 → 라운딩 작업", GRINDER),
  step("14:03:10", "작업", "B4_edge", 1, null, "R 1.2 mm 라운딩", GRINDER),
  insp("14:03:40", "B4_edge", 1, 1, 1),
  step("14:04:00", "작업", "B4_edge", 2, null, "R 1.6 mm 라운딩 (재작업)", GRINDER),
  insp("14:04:30", "B4_edge", 2, 1, 1),
  step("14:04:40", "관리자확인", "B4_edge", 2, null, "2회 작업 후에도 모서리 R 2 mm 미달 → 관리자 확인 요청"),
];

const B5: Ev[] = [
  step("14:07:00", "작업판단", "B5_primer_rust", 1, "예", "프라이머 손상 1곳 → 브러시 작업", "파워 브러시"),
  step("14:07:40", "작업", "B5_primer_rust", 1, null, "열영향부 추종", "파워 브러시"),
  insp("14:08:10", "B5_primer_rust", 1, 1, 0),
  step("14:08:30", "종료", "B5_primer_rust", 1, "예", "작업 완료"),
];

/** 답에 따라 갈라지는 뒷부분 */
function after(r: DemoReview): Ev[] {
  const by = r.answered_by ?? "-";
  const note = r.note ? ` · ${r.note}` : "";
  const said = (text: string) => step("14:05:00", "관리자확인", "B4_edge", 2, null, `관리자 답: ${text}${note} (${by})`);
  if (r.answer === "retry") {
    return [
      said(`재작업 ${r.retry_count}회`),
      step("14:05:40", "작업", "B4_edge", 3, null, "R 2.1 mm 라운딩 (관리자 재작업 지시)", GRINDER),
      insp("14:06:20", "B4_edge", 3, 1, 0),
      ...B5,
    ];
  }
  if (r.answer === "accept") return [said("통과 처리 → 다음 단계"), ...B5];
  return [said("이 칸 중단"), step("14:05:20", "종료", "B4_edge", 2, "아니오", "관리자 지시로 작업 중단")];
}

/** 재생 시계: 시작 시각. 3D 동작을 보여 주는 동안(heldAt)은 멈춘다 */
let opened = Date.now();
let heldAt = 0;
let askedAt = 0;
const newReview = (): DemoReview => ({
  review_id: REVIEW_ID, run_id: RUN_ID, cell_id: DEMO_CELL, stage: "B4_edge", attempt: 2,
  found_count: 1, left_count: 1, left_pct: 100, pass_percentage: 10,
  reason: "모서리 R 2 mm 미달", // 화면이 "N회 작업 후"를 앞에 붙인다
  requested_at: "",
  status: "waiting", answer: null, answered_by: null, answered_at: null, note: null, retry_count: null,
});
let review = newReview();
let answeredAt = 0;
/** 답 뒤에 이어질 기록. 답할 때 한 번만 만든다 (볼 때마다 만들면 기록 번호가 바뀌어 같은 작업이 새 작업으로 보인다) */
let tail: Ev[] = [];

/** 지금까지 펼쳐진 기록. 확인 요청이 뜨면 답할 때까지 더 나가지 않는다 */
function snapshot() {
  const waitingNow = review.status === "waiting";
  const all = waitingNow ? BEFORE : [...BEFORE, ...tail];
  const now = heldAt || Date.now();
  const ticks = waitingNow
    ? Math.floor((now - opened) / TICK_MS)
    : BEFORE.length + Math.floor((now - answeredAt) / TICK_MS);
  const shown = all.slice(0, Math.max(0, ticks));
  const steps = shown.flatMap((e) => ("step" in e ? [e.step] : []));
  const insps = shown.flatMap((e) => ("insp" in e ? [e.insp] : []));
  const asked = shown.length >= BEFORE.length;
  if (asked && !askedAt) {
    askedAt = Date.now();
    review = { ...review, requested_at: new Date(askedAt).toISOString() };
  }
  const ended = !waitingNow && shown.length === all.length;
  const result = ended ? (review.answer === "abort" ? "중단" : "통과") : asked && waitingNow ? "확인대기" : "진행중";
  return { steps, insps, asked, ended, result };
}

/** 처음부터 다시 재생. 화면(알림함)은 'demo-restart' 를 듣고 앞 재생의 답·알림을 지운다 */
export function restartScenario(): void {
  opened = Date.now();
  heldAt = 0;
  askedAt = 0;
  answeredAt = 0;
  tail = [];
  review = newReview();
  window.dispatchEvent(new Event("demo-restart"));
}

/** 3D 동작을 보여 주는 동안 재생 시계를 세운다 / 다시 돌린다 */
export function holdScenario(on: boolean): void {
  if (on) {
    heldAt ||= Date.now();
    return;
  }
  if (!heldAt) return;
  const held = Date.now() - heldAt;
  opened += held;
  if (answeredAt) answeredAt += held;
  heldAt = 0;
}

/** 모사 실험의 공정 단계 key (features/surface pipeline) */
const SCENE_KEY: Record<string, string> = { B1_slag: "b1_slag", B4_edge: "b4_edge", B5_primer_rust: "b5_rust" };
const WORK_NAME: Record<string, string> = { B1_slag: "B1 슬래그 제거", B4_edge: "B4 모서리 라운딩", B5_primer_rust: "B5 녹 전처리" };

/** 지금까지 재생된 마지막 '작업' 기록과 재생 상태 */
export function scenarioWork() {
  const s = snapshot();
  const last = s.steps.filter((x) => x.node === "작업").pop();
  const stage = last?.stage ?? "";
  const attempt = last?.attempt ?? 1;
  return {
    result: s.result,
    ended: s.ended,
    work: last
      ? { id: last.step_id, key: SCENE_KEY[stage], label: `${WORK_NAME[stage]}${attempt > 1 ? ` · ${attempt}회차 재작업` : ""}` }
      : null,
  };
}

/** 모사 실험 '공정 흐름' 카드: 지금까지 펼쳐진 기록으로 본 노드 상태 (다른 화면과 같은 기록) */
export function scenarioFlow() {
  const s = snapshot();
  const nodes: Record<string, "done" | "active"> = {};
  for (const x of s.steps) {
    if (!x.stage) continue;
    const node = x.stage.split("_")[0];
    const skipped = x.node === "작업판단" && x.decision === "아니오"; // 대상이 없어 건너뜀
    const passed = s.insps.some((i) => i.stage === x.stage && i.passed) || (x.stage === "B4_edge" && review.answer === "accept" && s.steps.some((y) => y.stage === "B5_primer_rust"));
    nodes[node] = skipped || passed ? "done" : "active";
  }
  if (s.ended && review.answer === "abort") delete nodes.B4;
  const done = Object.values(nodes).filter((v) => v === "done").length;
  const current = Object.keys(nodes).filter((k) => nodes[k] === "active").pop();
  const header =
    s.result === "확인대기" ? `${current} · 확인 대기` : s.ended ? s.result : current ? `${current} · 진행중` : done ? "진행중" : "검출 중";
  return { nodes, header, sub: `녹화 기록 · ${done}단계 끝남` };
}

/** 사이드바 FSM 표시 */
export function scenarioFsm(): string {
  const s = snapshot();
  if (s.result === "확인대기") return "확인대기";
  if (s.result === "통과") return "Completed";
  if (s.result === "중단") return "Stopped";
  const node = s.steps[s.steps.length - 1]?.node;
  return node === "작업" ? "Execution" : node ? "Inspection" : "Idle";
}

/** 지금 재생 상태: 진행중 · 확인대기 · 통과 · 중단 */
export function scenarioResult(): string {
  return snapshot().result;
}

/** 백엔드 GET /reviews · POST /reviews/{id} 와 /steps · /results 를 흉내 내는 클라이언트 */
export const demoScenarioClient = {
  get<T>(path: string, params?: unknown): Promise<T> {
    const p = (params ?? {}) as Record<string, unknown>;
    if (p.run_id !== undefined && Number(p.run_id) !== RUN_ID) return Promise.reject(new Error("demo: unknown run"));
    const s = snapshot();
    if (path === "/steps") return Promise.resolve({ items: s.steps } as T);
    if (path === "/results") return Promise.resolve({ items: s.insps } as T);
    if (path === "/reviews") {
      const want = p.status ?? "waiting";
      const items = s.asked && (want === "all" || want === review.status) ? [{ ...review }] : [];
      return Promise.resolve({ items } as T);
    }
    if (path === "/progress") return Promise.resolve({ runs: demoScenarioRuns() } as T);
    return Promise.reject(new Error(`demo: ${path} not served`));
  },
  post<T>(path: string, body: unknown): Promise<T> {
    if (path !== `/reviews/${REVIEW_ID}` || !snapshot().asked) return Promise.reject(new Error("demo: 404"));
    if (review.status !== "waiting") return Promise.reject(new Error("demo: 409"));
    const b = body as { answer: Answer; answered_by?: string | null; note?: string; retry_count?: number };
    answeredAt = Date.now();
    review = {
      ...review, status: "answered", answer: b.answer, answered_by: b.answered_by ?? null,
      answered_at: new Date(answeredAt).toISOString(), note: b.note ?? null, retry_count: b.retry_count ?? null,
    };
    tail = after(review);
    return Promise.resolve({ ok: true } as T);
  },
};

/** 화면에 펼쳐진 기록으로 만든 단계별 진행 (/progress 의 stages 모양). 시간은 단계당 1분으로 친다 */
function stageRows(s: ReturnType<typeof snapshot>): BStage[] {
  const aborted = review.answer === "abort";
  return ["B1_slag", "B4_edge", "B5_primer_rust"]
    .filter((stage) => !(aborted && stage === "B5_primer_rust"))
    .map((stage) => {
      const insps = s.insps.filter((i) => i.stage === stage);
      const works = s.steps.filter((x) => x.stage === stage && x.node === "작업");
      const accepted = stage === "B4_edge" && review.answer === "accept";
      const passed = accepted || insps.some((i) => i.passed);
      const state = passed ? "끝남" : works.length ? "진행중" : "남음";
      return {
        stage,
        found_count: stage === "B1_slag" ? 2 : 1,
        attempts: Math.max(0, ...works.map((x) => x.attempt ?? 1)),
        done_sec: passed ? 60 : works.length ? 30 : 0,
        total_sec: 60,
        state,
      };
    });
}

/** 목록 화면에 보일 run 한 줄 */
export function demoScenarioRuns(): BProgressRun[] {
  const s = snapshot();
  const stages = stageRows(s);
  return [
    {
      run_id: RUN_ID,
      cell_id: DEMO_CELL,
      started_at: START,
      ended_at: s.ended ? "2026-12-21T14:09:00" : null,
      result: s.result,
      source: "demo",
      stages_total: 3,
      stages_skipped: 2,
      stages_passed: stages.filter((x) => x.state === "끝남").length,
      rework_count: stages.reduce((a, x) => a + Math.max(0, x.attempts - 1), 0),
      time_pct: null,
      time_basis: null,
      stages,
    },
  ];
}

// ------------------------------------------------------------ DEMO 모드의 백엔드
/*
 * DEMO 화면들(3D 관제 · 모사 실험 · 관제·로그 · 알림함)이 같은 것을 보게 하는 한 곳.
 * BackendClient 의 모든 요청이 여기를 지난다: 지난 기록은 시연 DB 그대로, '지금 작업'은 이 시나리오.
 * 시연 DB 에 남아 있는 '진행중' 작업은 뺀다 (멈춰 있는 가짜 현재 작업이 되기 때문).
 */
const OPEN = ["진행중", "확인대기", "환경대기"];

/** 화면들이 '작업 중'으로 알아보게, 확인 대기도 끝나기 전까지는 진행중으로 보낸다 */
function currentRun(): BProgressRun {
  const run = demoScenarioRuns()[0];
  return { ...run, result: run.ended_at ? run.result : "진행중" };
}

export async function demoBackend<T>(method: string, path: string, params: Record<string, unknown>, body: unknown, real: () => Promise<T>): Promise<T> {
  const route = `/${path.replace(/^\/+/, "")}`;
  if (method === "POST") return route === `/reviews/${REVIEW_ID}` ? demoScenarioClient.post<T>(route, body) : real();

  const mine = Number(params.run_id) === RUN_ID;
  if (route === "/progress") {
    if (mine || params.cell_id === DEMO_CELL) return { runs: [currentRun()] } as T;
    if (params.run_id !== undefined || params.cell_id !== undefined) return real();
    const past = (await real()) as { runs: BProgressRun[] };
    const runs = past.runs.filter((r) => !OPEN.includes(r.result) && r.cell_id !== DEMO_CELL);
    return { ...past, runs: [...runs, currentRun()] } as T;
  }
  if (route === "/status") {
    const past = (await real().catch(() => ({}))) as Record<string, unknown>;
    const s = snapshot();
    const { run_id, cell_id, started_at, ended_at, result, source, ...progress } = currentRun();
    return {
      ...past,
      robot_source: "demo",
      link_status: "connected",
      run: { run_id, cell_id, started_at, ended_at, result, source },
      progress,
      current_step: s.steps[s.steps.length - 1] ?? null,
      waiting_reviews: s.asked && review.status === "waiting" ? 1 : 0,
      robot: null,
    } as T;
  }
  if (mine && (route === "/steps" || route === "/results" || route === "/reviews")) return demoScenarioClient.get<T>(route, params);
  if (route === "/reviews" && params.run_id === undefined) {
    const current = await demoScenarioClient.get<{ items: unknown[] }>(route, params);
    if ((params.status ?? "waiting") === "waiting") return current as T;
    const past = (await real()) as { items: unknown[] };
    return { ...past, items: [...past.items, ...current.items] } as T;
  }
  return real();
}
