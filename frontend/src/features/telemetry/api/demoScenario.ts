// DEMO 시나리오 재생: 실제 한 작업(칸 1개)을 재현한 기록을 2초마다 한 줄씩 펼쳐 보여 준다.
// 값은 가짜지만 모양은 LIVE 백엔드 응답(/steps · /results · /reviews · /progress 의 run)과 같아서,
// 화면은 LIVE 와 똑같은 경로(liveCellAttempts)로 그린다.
import type { BInspection, BProgressRun, BReview, BStep } from "./backendClient";

export const DEMO_CELL = "P-c25-r03";
const RUN_ID = 17;
const START = "2026-12-21T14:00:00";
export const TICK_MS = 2000;

// 판단·작업·검사 기록을 시간순으로 적는다 (배열 순서 = 재생 순서)
const STEPS: BStep[] = [
  { step_id: 1, run_id: RUN_ID, t: "14:00:00", node: "칸확인", stage: null, attempt: null, cell_id: DEMO_CELL, tool: null, decision: null, reason: "칸 P-c25-r03 확인" },
  { step_id: 2, run_id: RUN_ID, t: "14:00:20", node: "검출", stage: null, attempt: null, cell_id: DEMO_CELL, tool: null, decision: null, reason: "B1 슬래그 2개 · B2 스패터 0개 · B3 비드 0개 · B4 모서리 1곳" },
  // B1 슬래그: 있음 → 작업 → 검사 통과
  { step_id: 3, run_id: RUN_ID, t: "14:00:40", node: "작업판단", stage: "B1_slag", attempt: 1, cell_id: DEMO_CELL, tool: "니들 스케일러", decision: "예", reason: "B1 슬래그 2개 검출 → 면형 작업" },
  { step_id: 4, run_id: RUN_ID, t: "14:01:30", node: "작업", stage: "B1_slag", attempt: 1, cell_id: DEMO_CELL, tool: "니들 스케일러", decision: null, reason: "면형 반복 작업" },
  // B2 스패터: 0개 → 건너뜀 (작업·검사 기록 없음)
  { step_id: 5, run_id: RUN_ID, t: "14:02:00", node: "작업판단", stage: "B2_spatter", attempt: 1, cell_id: DEMO_CELL, tool: null, decision: "아니오", reason: "스패터 대상 없음 → 다음 단계" },
  // B3 비드: 0개 → 건너뜀
  { step_id: 6, run_id: RUN_ID, t: "14:02:10", node: "작업판단", stage: "B3_bead", attempt: 1, cell_id: DEMO_CELL, tool: null, decision: "아니오", reason: "비드 대상 없음 → 다음 단계" },
  // B4 모서리: 있음 → 작업 → 검사
  { step_id: 7, run_id: RUN_ID, t: "14:02:20", node: "작업판단", stage: "B4_edge", attempt: 1, cell_id: DEMO_CELL, tool: "디스크 그라인더", decision: "예", reason: "모서리 1곳 → 라운딩 작업" },
  { step_id: 8, run_id: RUN_ID, t: "14:03:10", node: "작업", stage: "B4_edge", attempt: 1, cell_id: DEMO_CELL, tool: "디스크 그라인더", decision: null, reason: "R 1.7 mm 라운딩" },
  { step_id: 9, run_id: RUN_ID, t: "14:04:00", node: "종료", stage: "B4_edge", attempt: 1, cell_id: DEMO_CELL, tool: null, decision: "예", reason: "작업 완료" },
];

const INSPECTIONS: BInspection[] = [
  { insp_id: 1, run_id: RUN_ID, t: "14:01:50", stage: "B1_slag", attempt: 1, defect_type: null, found_count: 2, left_count: 0, left_pct: 0, pass_percentage: 100, passed: 1, cell_id: DEMO_CELL },
  { insp_id: 2, run_id: RUN_ID, t: "14:03:40", stage: "B4_edge", attempt: 1, defect_type: null, found_count: 1, left_count: 0, left_pct: 0, pass_percentage: 100, passed: 1, cell_id: DEMO_CELL },
];

const REVIEWS: BReview[] = [];

/** 재생 시점(tick)까지 펼쳐진 기록 */
function shown<T>(list: T[], tick: number): T[] {
  return list.slice(0, Math.max(0, Math.min(list.length, tick)));
}

/** 시나리오가 끝났는지 */
export function scenarioDone(tick: number): boolean {
  return tick >= STEPS.length;
}

/** 지금 재생 시점 번호 (2초마다 1 증가, 끝나면 멈춤). 이 페이지를 연 뒤부터 센다 */
const OPENED = Date.now();
export function scenarioTick(): number {
  return Math.floor((Date.now() - OPENED) / TICK_MS);
}

/** 백엔드 GET 을 흉내 내는 클라이언트 (재생 시점에 맞춘 기록만 돌려준다) */
export const demoScenarioClient = {
  get<T>(path: string, params?: unknown): Promise<T> {
    const tick = scenarioTick();
    const p = (params ?? {}) as Record<string, unknown>;
    if (Number(p.run_id) !== RUN_ID) return Promise.reject(new Error("demo: unknown run"));
    if (path === "/steps") return Promise.resolve({ items: shown(STEPS, tick) } as T);
    if (path === "/results") return Promise.resolve({ items: shown(INSPECTIONS, tick - 2) } as T);
    if (path === "/reviews") return Promise.resolve({ items: shown(REVIEWS, tick) } as T);
    return Promise.reject(new Error(`demo: ${path} not served`));
  },
};

/** 목록 화면에 보일 run 한 줄 (재생 중이면 진행중, 끝나면 통과) */
export function demoScenarioRuns(tick: number): BProgressRun[] {
  const ended = scenarioDone(tick);
  return [
    {
      run_id: RUN_ID,
      cell_id: DEMO_CELL,
      started_at: START,
      ended_at: ended ? "2026-12-21T14:04:00" : null,
      result: ended ? "통과" : "진행중",
      source: "demo",
      stages_total: 2,
      stages_skipped: 2,
      stages_passed: ended ? 2 : 1,
      rework_count: 0,
      time_pct: null,
      time_basis: null,
      stages: [],
    },
  ];
}
