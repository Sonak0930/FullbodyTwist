import type {
  ProgressData,
  QAMessage,
  ReportResult,
  ResultsData,
  RobotTelemetry,
  TabletSceneState,
  ZoneRect,
} from "../../types";

/** 우리 백엔드(Gemini) 응답 모양: POST /qa · POST /report */
interface BackendQaReply {
  answer: string;
  used_llm: boolean;
  llm_error: string | null;
  calls: { name: string; args: Record<string, unknown> }[];
  status_text: string | null;
  evidence?: QAMessage["evidence"];
}
interface BackendReportReply {
  title: string;
  report: string;
  used_llm: boolean;
  llm_error: string | null;
  run_ids: number[];
  facts: string;
}

export const DEFAULT_FASTAPI_URL = "/api";
export const DEFAULT_OLLAMA_URL = "http://localhost:11434";

const THINK_RE = /<think>[\s\S]*?<\/think>/gi;

export function stripThinkTags(text: string): string {
  return (text || "").replace(THINK_RE, "").trim();
}

export function deriveWsUrl(baseUrl: string): string {
  const cleaned = (baseUrl || DEFAULT_FASTAPI_URL).trim().replace(/\/+$/, "");
  if (cleaned.startsWith("/")) {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${window.location.host}${cleaned}/ws/robot`;
  }
  const withProto = /^https?:\/\//i.test(cleaned) ? cleaned : `http://${cleaned}`;
  const url = new URL(withProto);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const path = url.pathname.replace(/\/+$/, "");
  url.pathname = path ? `${path}/ws/robot` : "/ws/robot";
  return url.toString();
}

function toNum(value: unknown, fallback: number | null = null): number | null {
  if (value === null || value === undefined || typeof value === "boolean") {
    return fallback;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function pick<T = unknown>(obj: Record<string, unknown>, ...keys: string[]): T | undefined {
  for (const key of keys) {
    if (obj[key] !== undefined && obj[key] !== null) {
      return obj[key] as T;
    }
  }
  return undefined;
}

function extractList(payload: unknown, ...keys: string[]): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    for (const key of keys) {
      if (Array.isArray(record[key])) return record[key] as unknown[];
    }
  }
  return [];
}

function parseJoints(rawJoints: unknown): { rad: number[]; deg: number[] } {
  const vals: number[] = [];
  if (Array.isArray(rawJoints)) {
    for (let i = 0; i < 6; i++) vals.push(toNum(rawJoints[i], 0) ?? 0);
  } else if (rawJoints && typeof rawJoints === "object") {
    const rec = rawJoints as Record<string, unknown>;
    for (let i = 1; i <= 6; i++) {
      const v = pick(rec, `J${i}`, `j${i}`, `joint_${i}`);
      vals.push(toNum(v, 0) ?? 0);
    }
  } else {
    vals.push(0, -1.7, 1.6, 0.9, 0, 0);
  }

  // If any magnitude exceeds 3.3, assume degrees were sent and convert to radians
  const looksLikeDegrees = vals.some((v) => Math.abs(v) > 3.3);
  if (looksLikeDegrees) {
    return {
      rad: vals.map((d) => (d * Math.PI) / 180),
      deg: vals.map((d) => Math.round(d * 10) / 10),
    };
  }
  return {
    rad: vals,
    deg: vals.map((r) => Math.round(((r * 180) / Math.PI) * 10) / 10),
  };
}

const TOOL_ID_ALIASES: Record<string, string> = {
  "01_needle_scaler": "01_needle_scaler",
  needle_scaler: "01_needle_scaler",
  "1": "01_needle_scaler",
  t1: "01_needle_scaler",
  "02_disc_grinder": "02_disc_grinder",
  scraper: "02_disc_grinder",
  "2": "02_disc_grinder",
  t2: "02_disc_grinder",
  "03_power_wire_brush": "03_power_wire_brush",
  disc_grinder: "03_power_wire_brush",
  wire_brush: "03_power_wire_brush",
  "3": "03_power_wire_brush",
  t3: "03_power_wire_brush",
  "04_blasting_nozzle": "04_blasting_nozzle",
  tool4: "04_blasting_nozzle",
  blasting_nozzle: "04_blasting_nozzle",
  "4": "04_blasting_nozzle",
  t4: "04_blasting_nozzle",
  "05_vacuum_air_nozzle": "05_vacuum_air_nozzle",
  tool5: "05_vacuum_air_nozzle",
  vacuum_air_nozzle: "05_vacuum_air_nozzle",
  "5": "05_vacuum_air_nozzle",
  t5: "05_vacuum_air_nozzle",
  "06_pressure_fed_stripe_brush": "06_pressure_fed_stripe_brush",
  tool6: "06_pressure_fed_stripe_brush",
  stripe_brush: "06_pressure_fed_stripe_brush",
  "6": "06_pressure_fed_stripe_brush",
  t6: "06_pressure_fed_stripe_brush",
  "07_airless_spray_gun": "07_airless_spray_gun",
  tool7: "07_airless_spray_gun",
  airless_spray_gun: "07_airless_spray_gun",
  "7": "07_airless_spray_gun",
  t7: "07_airless_spray_gun",
  "08_multi_inspector": "08_multi_inspector",
  tool8: "08_multi_inspector",
  t8: "08_multi_inspector",
  "8": "08_multi_inspector",
  multi_inspector: "08_multi_inspector",
  inspector: "08_multi_inspector",
  "09_solvent_wiper": "09_solvent_wiper",
  tool9: "09_solvent_wiper",
  t9: "09_solvent_wiper",
  "9": "09_solvent_wiper",
  solvent_wiper: "09_solvent_wiper",
  wiper: "09_solvent_wiper",
  pen_v41: "pen_v41",
  pen: "pen_v41",
};

export function normalizeToolId(raw: unknown): string | undefined {
  if (raw === null || raw === undefined) return undefined;
  const key = String(raw).trim().toLowerCase();
  return TOOL_ID_ALIASES[key];
}

export function normalizeRobotFrame(raw: unknown): RobotTelemetry {
  const data = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const ee =
    (data.end_effector as Record<string, unknown> | undefined) ??
    (data.position as Record<string, unknown> | undefined) ??
    {};
  const x = toNum(data.x ?? ee.x, 150) ?? 150;
  const y = toNum(data.y ?? ee.y, 100) ?? 100;
  const z = toNum(data.z ?? ee.z, 19) ?? 19;
  const { rad, deg } = parseJoints(pick(data, "joints", "joint_angles", "angles"));
  const rawTile = pick(data, "tile_id", "tile", "plate_id", "hull_tile");
  const rawSurface = pick(data, "surface_url", "photo", "background_url", "image_url");

  return {
    x,
    y,
    z,
    joints: rad,
    jointsDeg: deg,
    fsm_state: String(pick(data, "fsm_state", "state") ?? "Idle"),
    process: String(pick(data, "process", "current_process", "step") ?? "-"),
    pressure: toNum(pick(data, "pressure", "pen_pressure"), 0) ?? 0,
    velocity: toNum(pick(data, "velocity", "speed"), 0) ?? 0,
    contact: Boolean(pick(data, "contact", "pen_down") ?? false),
    masking_zones: extractList(data, "masking_zones", "exclusion_zones") as ZoneRect[],
    target_zones: extractList(data, "target_zones", "defects") as ZoneRect[],
    planned_path: extractList(data, "planned_path", "path") as [number, number][],
    timestamp: String(pick(data, "timestamp", "time") ?? new Date().toTimeString().slice(0, 8)),
    tool_id: normalizeToolId(pick(data, "tool_id", "tool", "active_tool", "end_effector_id", "tool_slot")),
    tile_id: typeof rawTile === "string" && rawTile.trim() ? rawTile.trim() : undefined,
    surface_url: typeof rawSurface === "string" && rawSurface.trim() ? rawSurface.trim() : undefined,
    clear_trail: Boolean(pick(data, "clear_trail", "clear", "reset_canvas") ?? false),
  };
}

export class FastAPIClient {
  readonly baseUrl: string;

  constructor(baseUrl: string = DEFAULT_FASTAPI_URL) {
    this.baseUrl = (baseUrl || DEFAULT_FASTAPI_URL).trim().replace(/\/+$/, "");
  }

  private url(path: string): string {
    return `${this.baseUrl}/${path.replace(/^\/+/, "")}`;
  }

  async checkConnection(): Promise<{ ok: boolean; message: string }> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 2500);
    try {
      const resp = await fetch(this.url("/progress"), { signal: controller.signal });
      if (resp.ok) return { ok: true, message: `연결됨 (${resp.status})` };
      return { ok: false, message: `HTTP ${resp.status}` };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : "연결 실패" };
    } finally {
      window.clearTimeout(timer);
    }
  }

  async postQa(
    question: string,
    history: Pick<QAMessage, "role" | "content">[] = [],
    extra: { review_id?: number } = {}
  ): Promise<{ answer: string; image_ids: string[]; calls: QAMessage["calls"]; ok: boolean; evidence?: QAMessage["evidence"] }> {
    const resp = await fetch(this.url("/qa"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, history, ...extra }),
    });
    if (!resp.ok) throw new Error(`POST /qa HTTP ${resp.status}`);
    const data = (await resp.json()) as Record<string, unknown>;
    const imgs = extractList(data, "image_ids", "images", "evidence_images").map(String);
    if (typeof data.used_llm === "boolean") {
      // 우리 백엔드 (Gemini): 못 부르면 이유와 지금 상태를 대신 보여 준다
      const b = data as unknown as BackendQaReply;
      return b.used_llm
        ? { answer: b.answer, image_ids: imgs, calls: b.calls ?? [], ok: true, evidence: b.evidence ?? [] }
        : {
            answer: `AI 모델을 못 불러서 답을 만들 수 없어요. (${b.llm_error ?? "이유 모름"})\n\n지금 상태: ${b.status_text ?? "-"}`,
            image_ids: imgs,
            calls: [],
            ok: false,
          };
    }
    return {
      answer: String(pick(data, "answer", "response", "text", "content") ?? ""),
      image_ids: imgs,
      calls: [],
      ok: true,
    };
  }

  /** 보고서. 우리 백엔드는 run_id(작업 하나) 또는 date(그날 전체)를 받는다 */
  async postReport(opts: { focus?: string; run_id?: number; date?: string } = {}): Promise<ReportResult> {
    const resp = await fetch(this.url("/report"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ report_type: "summary", focus: opts.focus ?? "", run_id: opts.run_id, date: opts.date }),
    });
    if (resp.status === 404) throw new Error("조건에 맞는 작업 기록이 없어요.");
    if (!resp.ok) throw new Error(`POST /report HTTP ${resp.status}`);
    const data = (await resp.json()) as Record<string, unknown>;
    const imgs = extractList(data, "image_ids", "images").map(String);
    const b = data as unknown as Partial<BackendReportReply>;
    return {
      report: String(pick(data, "report", "markdown", "content", "text") ?? ""),
      image_ids: imgs,
      generated_at: String(pick(data, "generated_at", "timestamp") ?? new Date().toLocaleString("ko-KR")),
      title: b.title,
      facts: b.facts,
      run_ids: b.run_ids,
      used_llm: b.used_llm,
      llm_error: b.llm_error,
    };
  }

  /** 근거 사진 주소: /assets/… (git 그림)은 화면 서버에서 그대로, /images/… 는 백엔드로 */
  evidenceUrl(url: string): string {
    if (/^https?:\/\//i.test(url) || url.startsWith("/assets/")) return url;
    return this.url(url);
  }

  getImageUrl(imageId: string): string {
    if (/^https?:\/\//i.test(imageId)) return imageId;
    return this.url(`/images/${imageId.replace(/^\/+/, "")}`);
  }

  /** 백엔드 POST /estop: 로봇 서버(8770)로 넘기고 DB 에 남긴다. 실패하면 null */
  async postEmergencyStop(
    active: boolean,
    eventId?: string
  ): Promise<{ ok: boolean; event_id: string; robot_delivered: boolean; robot?: Record<string, unknown> | null } | null> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3000);
    try {
      const resp = await fetch(this.url("/estop"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        keepalive: true,
        signal: controller.signal,
        body: JSON.stringify({
          active,
          source: "dashboard",
          event_id: eventId,
          reason: active ? "대시보드 비상 정지" : "비상 정지 해제",
          timestamp: new Date().toISOString(),
        }),
      });
      if (!resp.ok) return null;
      return (await resp.json()) as { ok: boolean; event_id: string; robot_delivered: boolean; robot?: Record<string, unknown> | null };
    } catch {
      return null;
    } finally {
      window.clearTimeout(timer);
    }
  }

  async getTabletScene(): Promise<TabletSceneState | null> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 2000);
    try {
      const resp = await fetch(this.url("/tablet_scene"), { signal: controller.signal });
      if (!resp.ok) return null;
      const data = (await resp.json()) as Record<string, unknown>;
      const rawTile = pick(data, "tile_id", "tile", "plate_id", "hull_tile");
      const rawSurface = pick(data, "surface_url", "photo", "background_url", "image_url");
      const rawRot = pick(data, "rot180", "rot", "rotated");
      return {
        tile_id: typeof rawTile === "string" && rawTile.trim() ? rawTile.trim() : undefined,
        surface_url: typeof rawSurface === "string" && rawSurface.trim() ? rawSurface.trim() : undefined,
        tool_id: normalizeToolId(pick(data, "tool_id", "tool", "active_tool", "end_effector_id", "tool_slot")),
        rot180: rawRot !== undefined ? Boolean(rawRot === true || rawRot === 180 || rawRot === "180") : undefined,
        clear_trail: Boolean(pick(data, "clear_trail", "clear", "reset_canvas") ?? false),
        process: typeof data.process === "string" ? data.process : undefined,
        fsm_state: typeof data.fsm_state === "string" ? data.fsm_state : undefined,
      };
    } catch {
      return null;
    } finally {
      window.clearTimeout(timer);
    }
  }
}

export class OllamaClient {
  readonly baseUrl: string;
  readonly model: string;

  constructor(baseUrl: string = DEFAULT_OLLAMA_URL, model = "qwen2.5:7b") {
    const trimmed = (baseUrl || DEFAULT_OLLAMA_URL).trim().replace(/\/+$/, "");
    // Route localhost:11434 through Vite dev proxy to prevent browser CORS blocks
    if (trimmed === "http://localhost:11434" || trimmed === "http://127.0.0.1:11434") {
      this.baseUrl = "/ollama";
    } else {
      this.baseUrl = trimmed;
    }
    this.model = model;
  }

  async listModels(): Promise<string[]> {
    try {
      const resp = await fetch(`${this.baseUrl}/api/tags`);
      if (!resp.ok) return [];
      const data = (await resp.json()) as { models?: { name?: string }[] };
      const names = (data.models ?? []).map((m) => m.name ?? "").filter(Boolean);
      return names.sort((a, b) => {
        const aq = a.toLowerCase().includes("qwen") ? 0 : 1;
        const bq = b.toLowerCase().includes("qwen") ? 0 : 1;
        return aq !== bq ? aq - bq : a.localeCompare(b);
      });
    } catch {
      return [];
    }
  }

  private async chat(messages: { role: string; content: string }[], temperature = 0.15): Promise<string> {
    const resp = await fetch(`${this.baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: this.model,
        messages,
        temperature,
        stream: false,
      }),
    });
    if (!resp.ok) throw new Error(`Ollama HTTP ${resp.status}`);
    const data = (await resp.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    return stripThinkTags(data.choices?.[0]?.message?.content ?? "");
  }

  private compactJson(progress: ProgressData, results: ResultsData): string {
    return JSON.stringify(
      {
        overall_progress: progress.overall_progress,
        current_step: progress.current_step,
        fsm_state: progress.fsm_state,
        environment: progress.environment,
        processes: progress.processes,
        inspections: results.inspections,
        recent_logs: results.logs.slice(-15),
      },
      null,
      2
    );
  }

  private matchImages(question: string, results: ResultsData): string[] {
    const q = question.toLowerCase();
    const imgs: string[] = [];
    for (const item of results.inspections) {
      if (!item.image_id) continue;
      const failQuery = /불합격|재작업|실패|오류|이미지|사진/.test(q);
      if (
        item.process.toLowerCase().slice(0, 3) && q.includes(item.process.toLowerCase().slice(0, 3)) ||
        (failQuery && (!item.passed || item.rework_count > 0))
      ) {
        imgs.push(item.image_id);
      }
    }
    if (!imgs.length && results.inspections.length) {
      const last = [...results.inspections].reverse().find((i) => i.image_id);
      if (last) imgs.push(last.image_id);
    }
    return imgs.slice(0, 3);
  }

  async askQa(
    question: string,
    progress: ProgressData,
    results: ResultsData,
    history: Pick<QAMessage, "role" | "content">[] = []
  ): Promise<{ answer: string; image_ids: string[] }> {
    const systemPrompt =
      "당신은 선박 보호도장 Physical AI 시스템의 읽기 전용 관제 AI입니다.\n" +
      "반드시 제공된 JSON 데이터 안의 사실과 수치만 근거로 한국어로 간결하게 답변하세요.\n" +
      "데이터에 없는 내용은 추측하지 말고 '조회된 데이터에 없음'으로 답하세요.";

    const messages = [
      { role: "system", content: systemPrompt },
      ...history.slice(-4),
      {
        role: "user",
        content: `[관제·검사 JSON]\n${this.compactJson(progress, results)}\n\n[질문]\n${question}`,
      },
    ];
    const answer = await this.chat(messages, 0.1);
    return {
      answer: answer || "응답이 비어 있습니다.",
      image_ids: this.matchImages(question, results),
    };
  }

  async generateReport(
    progress: ProgressData,
    results: ResultsData,
    focus = ""
  ): Promise<ReportResult> {
    const systemPrompt =
      "당신은 선박 보호도장 공정 관제 보고서 작성기입니다.\n" +
      "제공된 JSON 데이터만 근거로 마크다운 보고서를 작성하세요.\n" +
      "구성: 1) 작업 개요, 2) 환경 조건 게이트, 3) 공정별 진행률 및 검사 결과, 4) 불합격·재작업 사항, 5) 종합 의견.";
    const focusText = focus.trim() ? `\n중점 확인 항목: ${focus.trim()}` : "";
    const report = await this.chat(
      [
        { role: "system", content: systemPrompt },
        {
          role: "user",
          content: `[관제·검사 JSON]\n${this.compactJson(progress, results)}${focusText}`,
        },
      ],
      0.2
    );
    return {
      report,
      image_ids: results.inspections.map((i) => i.image_id).filter(Boolean).slice(0, 3),
      generated_at: new Date().toLocaleString("ko-KR"),
      model: this.model,
    };
  }
}

export function createRobotWebSocket(
  wsUrl: string,
  onFrame: (frame: RobotTelemetry) => void,
  onStatus: (status: { connected: boolean; error?: string }) => void
): () => void {
  let ws: WebSocket | null = null;
  let closedManually = false;

  try {
    ws = new WebSocket(wsUrl);
  } catch (err) {
    onStatus({
      connected: false,
      error: err instanceof Error ? err.message : "잘못된 WebSocket URL",
    });
    return () => {};
  }

  ws.onopen = () => onStatus({ connected: true });
  ws.onmessage = (evt) => {
    try {
      const parsed = JSON.parse(String(evt.data));
      onFrame(normalizeRobotFrame(parsed));
    } catch {
      // Ignore malformed non-JSON telemetry packets
    }
  };
  ws.onerror = () => {
    if (!closedManually) {
      onStatus({ connected: false, error: "WebSocket 연결 오류" });
    }
  };
  ws.onclose = () => {
    if (!closedManually) {
      onStatus({ connected: false });
    }
  };

  return () => {
    closedManually = true;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      ws.close();
    }
  };
}
