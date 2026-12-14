// FastAPI 응답(JSON) → 텔레메트리 타입. 서버 필드 이름이 달라도 받아들이도록 여러 별칭을 본다.
import type { InspectionItem, LogEntry, ProcessItem, ProgressData, ResultsData } from "../types";

function toNum(value: unknown, fallback: number | null = null): number | null {
  if (value === null || value === undefined || typeof value === "boolean") {
    return fallback;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function toPct(value: unknown, fallback = 0): number {
  const n = toNum(value, fallback);
  if (n === null) return fallback;
  if (n > 0 && n <= 1) return Math.round(n * 10000) / 100;
  return Math.max(0, Math.min(100, Math.round(n * 100) / 100));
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

export function normalizeProgress(raw: unknown): ProgressData {
  const data: Record<string, unknown> =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : { processes: Array.isArray(raw) ? raw : [] };

  const items = extractList(data, "processes", "steps", "items");
  const processes: ProcessItem[] = items
    .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === "object"))
    .map((it, idx) => ({
      no: Number(pick(it, "no", "step_no", "id") ?? idx),
      name: String(pick(it, "name", "process", "title") ?? `공정 ${idx}`),
      progress: toPct(pick(it, "progress", "progress_pct", "completion_rate", "rate"), 0),
      status: String(pick(it, "status", "state") ?? "대기"),
      target_criteria: String(pick(it, "target_criteria", "criteria", "threshold") ?? "-"),
    }));

  const envObj =
    data.environment && typeof data.environment === "object"
      ? (data.environment as Record<string, unknown>)
      : data;

  const temperature_c = toNum(pick(envObj, "temperature_c", "temp_c", "temperature"));
  const humidity_rh = toNum(pick(envObj, "humidity_rh", "humidity", "rh"));
  const steel_temp_c = toNum(pick(envObj, "steel_temp_c", "surface_temp_c"));
  const dew_point_c = toNum(pick(envObj, "dew_point_c", "dew_point"));
  let gate_ok = pick<boolean>(envObj, "gate_ok", "env_ok", "allowed") ?? null;
  if (gate_ok === null && humidity_rh !== null) {
    const dewOk =
      steel_temp_c === null || dew_point_c === null
        ? true
        : steel_temp_c >= dew_point_c + 3.0;
    gate_ok = humidity_rh <= 85.0 && dewOk;
  }

  const rawOverall = pick(data, "overall_progress", "total_progress", "progress", "progress_pct");
  const overall_progress =
    rawOverall !== undefined
      ? toPct(rawOverall, 0)
      : processes.length
        ? Math.round((processes.reduce((acc, p) => acc + p.progress, 0) / processes.length) * 10) / 10
        : 0;

  return {
    overall_progress,
    current_step: String(pick(data, "current_step", "current_process", "active_step") ?? "-"),
    fsm_state: String(pick(data, "fsm_state", "state", "supervisor_state") ?? "Idle"),
    environment: { temperature_c, humidity_rh, steel_temp_c, dew_point_c, gate_ok },
    processes,
    raw,
  };
}

export function normalizeResults(raw: unknown): ResultsData {
  const data: Record<string, unknown> =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : { inspections: Array.isArray(raw) ? raw : [] };

  const inspections: InspectionItem[] = extractList(data, "inspections", "results", "items")
    .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === "object"))
    .map((it, idx) => {
      const score = toPct(pick(it, "score", "rate", "coverage", "value"), 0);
      const threshold = toPct(pick(it, "threshold", "target", "criteria"), 95);
      const passedRaw = pick<boolean>(it, "passed", "pass", "ok");
      return {
        no: Number(pick(it, "no", "step_no", "id") ?? idx),
        process: String(pick(it, "process", "name", "step_name") ?? `공정 ${idx}`),
        score,
        threshold,
        passed: passedRaw !== undefined ? Boolean(passedRaw) : score >= threshold,
        rework_count: Number(toNum(pick(it, "rework_count", "reworks"), 0) ?? 0),
        image_id: String(pick(it, "image_id", "image", "image_url") ?? ""),
        timestamp: String(pick(it, "timestamp", "created_at", "time") ?? ""),
      };
    });

  const logs: LogEntry[] = extractList(data, "logs", "events", "history")
    .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === "object"))
    .map((it) => ({
      timestamp: String(pick(it, "timestamp", "time", "created_at") ?? ""),
      level: String(pick(it, "level", "severity") ?? "INFO").toUpperCase(),
      process: String(pick(it, "process", "step", "process_name") ?? "-"),
      fsm_state: String(pick(it, "fsm_state", "state") ?? "-"),
      message: String(pick(it, "message", "detail", "msg") ?? ""),
    }));

  return { inspections, logs, raw };
}
