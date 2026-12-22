/**
 * 우리 FastAPI 백엔드(backend/main.py) 전용 연결 코드.
 *
 * - BackendClient: /status, /progress, /results, /reviews, /env/*, /robot/history, /images, /qa, /report
 * (3D 관제 탭 관절 칸은 이 파일을 안 쓴다. 기존 WS /ws/robot 연결이 관절 각·모터 온도·부하를 받는다)
 */
import { demoBackend } from "./demoScenario";
import { STAGES } from "../stages";

// ------------------------------------------------------------ 단계 이름
// 단계 ID·순서·이름은 팀 stages.ts (백엔드 db.STAGES 16단계) 한 곳에서 읽는다. A_scan = 환경인식 사진
export const STAGE_NAMES: Record<string, string> = {
  A_scan: "환경 인식",
  ...Object.fromEntries(STAGES.map((s) => [s.id, s.label])),
};

export function stageName(stage?: string | null): string {
  if (!stage) return "-";
  return STAGE_NAMES[stage] ?? stage;
}

// ------------------------------------------------------------ 백엔드 응답 모양
export interface BRun {
  run_id: number;
  cell_id: string | null;
  started_at: string;
  ended_at: string | null;
  result: string;
  source: string;
}

export interface BStage {
  stage: string;
  found_count: number | null;
  attempts: number;
  done_sec: number;
  total_sec: number | null;
  state: string;
}

export interface BRunProgress {
  stages_total: number;
  /** 할 필요 없어 건너뛴 단계 수 (stages_total 에는 안 들어 있음) */
  stages_skipped?: number;
  stages_passed: number;
  rework_count: number;
  time_pct: number | null;
  time_basis: string | null;
  stages: BStage[];
}

export interface BStep {
  step_id: number;
  run_id: number;
  t: string;
  node: string;
  stage: string | null;
  attempt: number | null;
  cell_id: string | null;
  tool: string | null;
  decision: string | null;
  reason: string | null;
}

export interface BEnv {
  t: string;
  temp_c: number;
  humidity: number;
  dew_point: number;
  surface_temp_c: number | null;
  ok: number;
  reasons: string[] | null;
}

export interface BStatus {
  robot_source: string;
  link_status: "connected" | "offline" | "no_data" | string;
  run: BRun | null;
  progress: BRunProgress | null;
  current_step: BStep | null;
  env: BEnv | null;
  waiting_reviews: number;
  robot: {
    t: string;
    moving: number;
    estop: number;
    track_err_mm: number | null;
    temp: number[] | null;
    load: number[] | null;
  } | null;
}

export type BProgressRun = BRun & BRunProgress;

export interface BProgress {
  /** 고른 날짜에 작업이 없을 때만: 가장 최근 작업의 날짜 */
  latest_date?: string | null;
  runs: BProgressRun[];
  summary: { runs: number; finished: number; passed: number; pass_rate: number | null };
}

export interface BInspection {
  insp_id: number;
  run_id: number;
  t: string;
  stage: string;
  attempt: number;
  defect_type: string | null;
  found_count: number | null;
  left_count: number | null;
  left_pct: number | null;
  pass_percentage: number;
  passed: number;
  cell_id: string | null;
}

export interface BReview {
  review_id: number;
  run_id: number;
  cell_id: string | null;
  stage: string;
  attempt: number;
  found_count: number | null;
  left_count: number | null;
  left_pct: number | null;
  pass_percentage: number;
  reason: string | null;
}

export interface BCalDay {
  date: string;
  total: number;
  bad: number;
  reasons: Record<string, number>;
  status: "ok" | "partial" | "bad";
}

export interface BCalendar {
  source: string;
  month: string;
  months: string[];
  days: BCalDay[];
}

export interface BEnvRow {
  t: string;
  run_id?: number;
  cell_id?: string;
  stage?: string;
  temp_c: number;
  humidity: number;
  dew_point: number;
  surface_temp_c: number | null;
  ok: number;
  reasons: string[] | null;
}

export interface BFrame {
  t: string;
  track_err_mm: number | null;
  joint?: number[] | null;
  goal_joint?: number[] | null; // mode=both 일 때 (rad)
  actual_joint?: number[] | null;
  goal_pen?: { bx: number; by: number; dz: number } | null; // 목표 펜 끝 (작업 영역 mm). 들어올 때만
  actual_pen?: { bx: number; by: number; dz: number } | null;
  temp?: number[] | null;
  load?: number[] | null;
}

/** GET /robot/error_summary 의 평균·95%·최대 */
export interface BErrStat {
  avg: number;
  p95: number;
  max: number;
}

export interface BErrSummaryCore {
  samples: number;
  with_goal: number; // 목표 관절이 같이 들어온 표본 수
  track_err_mm: BErrStat | null;
  joint_err_deg: (BErrStat | null)[]; // 관절 5개 |목표 - 실제|
}

export interface BErrRun extends BErrSummaryCore {
  run_id: number;
  motion_model: string;
  started_at: string | null;
  result: string | null;
}

export interface BErrModel extends BErrSummaryCore {
  motion_model: string;
  runs: number;
}

export interface BErrSummary {
  runs: BErrRun[];
  models: BErrModel[];
  note: string;
}

export interface BImage {
  image_id: number;
  stage: string;
  kind: string;
  attempt: number | null;
  taken_at: string;
  url: string;
}

export interface BToolCall {
  name: string;
  args: Record<string, unknown>;
}

export interface BQaResponse {
  answer: string;
  used_llm: boolean;
  llm_error: string | null;
  calls: BToolCall[];
  status_text: string | null;
}

export interface BReportResponse {
  title: string;
  report: string;
  used_llm: boolean;
  llm_error: string | null;
  run_ids: number[];
  facts: string;
}

// ------------------------------------------------------------ 요청
export class BackendError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

type Params = Record<string, string | number | boolean | null | undefined>;

/** DEMO 모드면 백엔드 요청에 ?source=demo 를 붙여 시연 DB 를 읽는다 (backend/main.py DataSourceMiddleware) */
let demoSource = false;
export const setBackendDemo = (on: boolean) => {
  demoSource = on;
};
export const isBackendDemo = () => demoSource;

export class BackendClient {
  readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = (baseUrl || "/api").trim().replace(/\/+$/, "");
  }

  url(path: string, params?: Params): string {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params ?? {})) {
      if (v !== null && v !== undefined && v !== "") qs.set(k, String(v));
    }
    if (demoSource) qs.set("source", "demo");
    const q = qs.toString();
    return `${this.baseUrl}/${path.replace(/^\/+/, "")}${q ? `?${q}` : ""}`;
  }

  private async send<T>(path: string, init: RequestInit, params?: Params, timeoutMs = 8000): Promise<T> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(this.url(path, params), { ...init, signal: controller.signal });
      if (!resp.ok) {
        let detail = "";
        try {
          const body = (await resp.json()) as { detail?: unknown };
          detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail ?? "");
        } catch {
          // 본문이 JSON 이 아니면 상태 코드만
        }
        throw new BackendError(`${init.method ?? "GET"} ${path} HTTP ${resp.status}${detail ? ` · ${detail}` : ""}`, resp.status);
      }
      return (await resp.json()) as T;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw new BackendError(`${path} 응답 시간 초과 (${Math.round(timeoutMs / 1000)}초)`, 0);
      }
      throw err;
    } finally {
      window.clearTimeout(timer);
    }
  }

  get<T>(path: string, params?: Params, timeoutMs?: number): Promise<T> {
    const real = () => this.send<T>(path, { method: "GET" }, params, timeoutMs);
    return demoSource ? demoBackend<T>("GET", path, params ?? {}, null, real) : real();
  }

  post<T>(path: string, body: unknown, timeoutMs?: number): Promise<T> {
    const real = () =>
      this.send<T>(
        path,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
        undefined,
        timeoutMs
      );
    return demoSource ? demoBackend<T>("POST", path, {}, body, real) : real();
  }

  /** /images 목록의 url("/images/12") → 브라우저가 쓸 주소 */
  imageSrc(url: string): string {
    return this.url(url);
  }
}

/** /status 응답인지 (우리 백엔드인지) 확인 */
export function isBackendStatus(raw: unknown): raw is BStatus {
  return Boolean(raw && typeof raw === "object" && "link_status" in raw && "run" in raw);
}

// ------------------------------------------------------------ 기타
export function todayIso(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fmtNum(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "-";
  return Number.isInteger(v) ? String(v) : v.toFixed(digits);
}
