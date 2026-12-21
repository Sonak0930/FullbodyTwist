/**
 * 칸 상세(더블클릭 화면) B안: 단계 × attempt × 점검 항목 매트릭스의 데이터 모양 (작업자들이 같이 쓰는 약속).
 * DB 스키마 포함 관계를 따른다: run(칸 1개 작업) > stage(B1_slag … E4_judge) > attempt(1회차, 재작업 2·3…) > step(판단 기록).
 *  - 점검 항목 결과는 inspections 표(단계·회차별 1줄, 측정값은 detail JSON)에 대응한다.
 *  - 관리자 인계는 reviews 표(확인 요청)·runs.result "확인대기"·step "관리자확인"에 대응한다.
 */
import type { CellState } from "./hullCellStatus";

/** 매트릭스 한 칸: 통과 ✓ / 불합격 ✗ / 아직 안 잼 — */
export type CheckMark = "pass" | "fail" | "none";

/** 단계별 점검 항목 (매트릭스의 열) */
export interface CheckItemDef {
  key: string;
  label: string;
  /** 합격 기준 글 (예: "≤ 50 mg/m²") */
  threshold: string;
}

/** attempt 한 줄에서 항목 하나의 결과 (매트릭스의 칸) */
export interface CheckResult {
  mark: CheckMark;
  /** 잰 값 글 (예: "68 mg/m²") */
  value?: string;
  /** 처음 찾은 결함 수 · 이번 회차 뒤 남은 결함 수 (inspections.found_count / left_count) */
  found?: number;
  left?: number;
  /** 불합격 이유 한 줄 */
  reason?: string;
}

/** 판단 기록 한 줄 (steps 표: 칸확인 / 검출 / 작업판단 / 환경검사 / 작업 / 검사 / 관리자확인 / 종료) */
export interface StepRec {
  node: string;
  /** HH:MM:SS */
  t: string;
  decision?: string;
  reason?: string;
}

export type AttemptResult = "통과" | "불합격" | "진행중" | "대기";

/** attempt(회차) 한 줄 (매트릭스의 행) */
export interface AttemptRec {
  attempt: number;
  result: AttemptResult;
  /** 시작·끝 시각 HH:MM */
  start: string;
  end?: string;
  /** 이 회차 작업 진행률 0~100 */
  pct: number;
  tool?: string;
  /** 경로 (점/선/면 · 순서) */
  path?: string;
  steps: StepRec[];
  /** 항목 key → 결과 */
  checks: Record<string, CheckResult>;
  /** 작업 전·후 사진 주소 (LIVE 에서 받을 수 있을 때만. 없으면 화면이 자리 그림을 만든다) */
  images?: { before?: string; after?: string };
}

/** 관리자 인계 상태 */
export interface HandoffState {
  status: "requested" | "manual_done" | "resumed";
  note: string;
  /** HH:MM */
  at: string;
}

export interface StageRec {
  /** 단계 ID (B1_slag …) */
  stage: string;
  name: string;
  /** ① 표면처리 / ② 청소 / ③ 도장 / ④ 검사 */
  group: string;
  /** skip: 작업판단이 "아니오"로 넘어가 이 단계를 하지 않음 (완료 아님) */
  state: CellState | "pending" | "skip";
  items: CheckItemDef[];
  attempts: AttemptRec[];
  handoff?: HandoffState;
}

export interface CellAttemptData {
  cellId: string;
  runId?: number;
  stages: StageRec[];
}

/**
 * 관리자 인계 규칙 (바꾸기 쉬운 상수):
 *  - 같은 항목이 연속 consecutiveFails 번 불합격이거나
 *  - 통과 없이 maxAttempts 회차 이상 했으면 → "관리자 확인 필요"
 * (백엔드 슈퍼바이저는 한 단계 최대 5회 뒤 reviews 를 만든다. 화면은 그보다 일찍 알린다)
 */
export const HANDOFF_RULE = { consecutiveFails: 2, maxAttempts: 3 };

/** 이 단계가 관리자 확인이 필요한가 + 이유 */
export function managerNeed(st: StageRec): { need: boolean; reason?: string; item?: string } {
  if (st.handoff) return { need: false };
  const done = st.attempts.filter((a) => a.result !== "대기" && a.result !== "진행중");
  if (done.some((a) => a.result === "통과")) return { need: false };
  for (const it of st.items) {
    let run = 0;
    for (const a of done) run = a.checks[it.key]?.mark === "fail" ? run + 1 : 0;
    if (run >= HANDOFF_RULE.consecutiveFails) {
      return { need: true, item: it.key, reason: `${it.label} ${run}회 연속 불합격` };
    }
  }
  if (done.length >= HANDOFF_RULE.maxAttempts) return { need: true, reason: `${done.length}회차까지 통과 못 함` };
  return { need: false };
}
