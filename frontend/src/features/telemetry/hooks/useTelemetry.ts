// 텔레메트리 상태: 2초 주기 자동 조회(autoRefresh), DEMO/LIVE 전환, 실패 메시지.
// 앱에서 한 번만 호출하고(App.tsx), 결과를 TelemetryView 와 다른 화면이 같이 읽는다.
import { useCallback, useEffect, useRef, useState } from "react";
import { demoSnapshot, loadTelemetry } from "../api/telemetryApi";
import type { ProgressData, ResultsData, TelemetryOptions, TelemetryState } from "../types";

export const TELEMETRY_REFRESH_MS = 2000;

export function useTelemetry({ dataSource, fastapiUrl, autoRefresh }: TelemetryOptions): TelemetryState {
  const [progress, setProgress] = useState<ProgressData | null>(() => demoSnapshot(0).progress);
  const [results, setResults] = useState<ResultsData | null>(() => demoSnapshot(0).results);
  const [reviewsRaw, setReviewsRaw] = useState<unknown>(null);
  const [error, setError] = useState("");
  const demoTick = useRef(0);

  const refresh = useCallback(async () => {
    if (dataSource === "demo") demoTick.current += 1;
    try {
      const snap = await loadTelemetry(dataSource, fastapiUrl, demoTick.current);
      setProgress(snap.progress);
      setResults(snap.results);
      setReviewsRaw(snap.reviewsRaw);
      setError("");
    } catch (err) {
      setError(`FastAPI(${fastapiUrl}) 조회 실패: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [dataSource, fastapiUrl]);

  useEffect(() => {
    void refresh();
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      void refresh();
    }, TELEMETRY_REFRESH_MS);
    return () => window.clearInterval(id);
  }, [refresh, autoRefresh]);

  const refreshNow = useCallback(() => void refresh(), [refresh]);

  return { progress, results, reviewsRaw, error, refresh: refreshNow };
}
