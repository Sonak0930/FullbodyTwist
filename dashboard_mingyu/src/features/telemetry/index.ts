/**
 * 텔레메트리 모듈 공개 입구. 앱의 다른 파일은 반드시 여기서만 import 한다.
 * (features/telemetry/ 안쪽 파일을 직접 import 하지 말 것 → 내부는 담당자가 자유롭게 바꿀 수 있다)
 */
export { TelemetryView } from "./components/TelemetryView";
export { useTelemetry, TELEMETRY_REFRESH_MS } from "./hooks/useTelemetry";
export { fetchProgress, fetchResults } from "./api/telemetryApi";
export { BackendClient, todayIso, stageName } from "./api/backendClient";
export type { BProgress } from "./api/backendClient";
export { normalizeProgress, normalizeResults } from "./api/normalize";
export type {
  EnvironmentGate,
  InspectionItem,
  LogEntry,
  ProcessItem,
  ProgressData,
  ResultsData,
  TelemetryOptions,
  TelemetryState,
} from "./types";
