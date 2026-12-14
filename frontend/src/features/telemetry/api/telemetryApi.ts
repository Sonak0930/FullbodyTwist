// 텔레메트리 데이터 출처 한 곳: DEMO 는 가짜 데이터, LIVE 는 FastAPI GET /progress · GET /results.
import type { DataSourceMode } from "../../../types";
import type { ProgressData, ResultsData } from "../types";
import { getDemoProgress, getDemoResults } from "./demoData";
import { normalizeProgress, normalizeResults } from "./normalize";

export interface TelemetrySnapshot {
  progress: ProgressData;
  results: ResultsData;
  /** GET /reviews?status=all 원본 (LIVE 에서만, 실패하면 null) */
  reviewsRaw: unknown;
}

function joinUrl(baseUrl: string, path: string): string {
  const base = (baseUrl || "/api").trim().replace(/\/+$/, "");
  return `${base}/${path.replace(/^\/+/, "")}`;
}

export async function fetchProgress(baseUrl: string): Promise<ProgressData> {
  const resp = await fetch(joinUrl(baseUrl, "/progress"));
  if (!resp.ok) throw new Error(`GET /progress HTTP ${resp.status}`);
  return normalizeProgress(await resp.json());
}

export async function fetchResults(baseUrl: string): Promise<ResultsData> {
  const resp = await fetch(joinUrl(baseUrl, "/results"));
  if (!resp.ok) throw new Error(`GET /results HTTP ${resp.status}`);
  return normalizeResults(await resp.json());
}

/** 관리자 확인 목록. 진행률 트리의 덧붙임이라 실패해도 null 로 넘어간다 */
export async function fetchReviewsRaw(baseUrl: string): Promise<unknown> {
  try {
    const resp = await fetch(joinUrl(baseUrl, "/reviews?status=all"));
    return resp.ok ? await resp.json() : null;
  } catch {
    return null;
  }
}

export function demoSnapshot(tick: number): TelemetrySnapshot {
  return { progress: getDemoProgress(tick), results: getDemoResults(tick), reviewsRaw: null };
}

/** 한 번 조회. DEMO 는 tick 으로 값을 만든다. LIVE 실패는 throw. */
export async function loadTelemetry(
  source: DataSourceMode,
  fastapiUrl: string,
  demoTick: number
): Promise<TelemetrySnapshot> {
  if (source === "demo") return demoSnapshot(demoTick);
  const [progress, results, reviewsRaw] = await Promise.all([
    fetchProgress(fastapiUrl),
    fetchResults(fastapiUrl),
    fetchReviewsRaw(fastapiUrl),
  ]);
  return { progress, results, reviewsRaw };
}
