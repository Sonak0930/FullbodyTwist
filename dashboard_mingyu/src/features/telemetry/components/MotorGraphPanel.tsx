import { useEffect, useMemo, useState } from "react";
import { Activity } from "lucide-react";
import { BackendClient, fmtNum } from "../api/backendClient";
import { LineChart, SERIES_COLORS } from "./MiniCharts";

// 모터 그래프: 한 작업(run)의 모터 1~5번 중 하나를 골라 각도(목표·실제), 부하, 온도, 전압을 선 그래프로 본다.
// 데이터: GET /robot/history?run_id=..&mode=both&include_motor=true (백엔드는 모터 1~5번만 저장)

interface MotorFrame {
  t: string | null;
  goal_joint?: number[] | null;
  actual_joint?: number[] | null;
  load?: number[] | null;
  temp?: number[] | null;
  volt?: number | number[] | null; // 전압은 모터별이 아니라 서보 전체 평균 한 값으로 저장됨
}
interface MotorHistory {
  run_id: number | null;
  count: number;
  frames: MotorFrame[];
}

const MOTORS = [1, 2, 3, 4, 5];
const MAX_POINTS = 600; // 그래프가 너무 빽빽하지 않게 이 개수로 줄여서 그린다
const RAD2DEG = 180 / Math.PI;

function thin<T>(rows: T[]): T[] {
  if (rows.length <= MAX_POINTS) return rows;
  const step = rows.length / MAX_POINTS;
  return Array.from({ length: MAX_POINTS }, (_, i) => rows[Math.floor(i * step)]);
}

function pick(a: number[] | null | undefined, i: number): number | null {
  const v = a?.[i];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function voltOf(f: MotorFrame, i: number): number | null {
  const v = Array.isArray(f.volt) ? f.volt[i] : f.volt;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function MotorGraphPanel({ client, runId }: { client: BackendClient; runId: number | null }) {
  const [motor, setMotor] = useState(1);
  const [frames, setFrames] = useState<MotorFrame[]>([]);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (runId === null) {
      setFrames([]);
      setErr("");
      return;
    }
    let alive = true;
    setLoading(true);
    client
      .get<MotorHistory>("/robot/history", { run_id: runId, mode: "both", include_motor: "true" })
      .then((h) => {
        if (!alive) return;
        setFrames(h.frames ?? []);
        setErr("");
      })
      .catch((e) => alive && setErr(errText(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [client, runId]);

  const idx = motor - 1;
  const rows = useMemo(() => thin(frames.filter((f) => f.t)), [frames]);
  const times = useMemo(() => rows.map((f) => f.t as string), [rows]);
  const deg = (a: number[] | null | undefined, f: number) => {
    const v = pick(a, f);
    return v === null ? null : Math.round(v * RAD2DEG * 10) / 10;
  };
  const goal = useMemo(() => rows.map((f) => deg(f.goal_joint, idx)), [rows, idx]);
  const actual = useMemo(() => rows.map((f) => deg(f.actual_joint, idx)), [rows, idx]);
  const load = useMemo(() => rows.map((f) => pick(f.load, idx)), [rows, idx]);
  const temp = useMemo(() => rows.map((f) => pick(f.temp, idx)), [rows, idx]);
  const volt = useMemo(() => rows.map((f) => voltOf(f, idx)), [rows, idx]);

  const last = <T,>(a: (T | null)[]): T | null => {
    for (let i = a.length - 1; i >= 0; i--) if (a[i] !== null) return a[i];
    return null;
  };

  return (
    <div className="panel">
      <div className="block-head">
        <h3>
          <Activity size={16} /> 모터 그래프
        </h3>
        <div className="toolbar-group">
          <div className="seg-group">
            {MOTORS.map((m) => (
              <button key={m} type="button" className={`seg-btn ${motor === m ? "active" : ""}`} onClick={() => setMotor(m)}>
                모터 {m}
              </button>
            ))}
          </div>
        </div>
      </div>

      {runId === null ? (
        <p className="text-muted">위에서 작업을 고르면 그 작업의 모터 기록이 나와요.</p>
      ) : err ? (
        <p className="text-danger">모터 기록을 못 불러왔어요: {err}</p>
      ) : loading ? (
        <p className="text-muted">불러오는 중…</p>
      ) : rows.length === 0 ? (
        <p className="text-muted">이 작업에는 모터 기록이 없어요.</p>
      ) : (
        <>
          <p className="kpi-sub">
            {runId}번 작업 · 모터 {motor} · 마지막 값: 실제 {fmtNum(last(actual))}° (목표 {fmtNum(last(goal))}°) · 부하 {fmtNum(last(load))}% ·
            온도 {fmtNum(last(temp))}℃ · 전압 {fmtNum(last(volt))}V
          </p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: "1rem" }}>
            <div>
              <span className="kpi-label">각도 (°) · 점선 = 목표, 실선 = 실제</span>
              <LineChart
                times={times}
                unit="도"
                series={[
                  { name: "목표", values: goal, dash: true, color: SERIES_COLORS[0] },
                  { name: "실제", values: actual, color: SERIES_COLORS[1] },
                ]}
              />
            </div>
            <div>
              <span className="kpi-label">부하 (%)</span>
              <LineChart times={times} unit="%" series={[{ name: "부하", values: load, color: SERIES_COLORS[2] }]} />
            </div>
            <div>
              <span className="kpi-label">온도 (℃)</span>
              <LineChart times={times} unit="℃" series={[{ name: "온도", values: temp, color: SERIES_COLORS[3] }]} />
            </div>
            <div>
              <span className="kpi-label">전압 (V) · 모터별이 아니라 전체 평균</span>
              <LineChart times={times} unit="V" series={[{ name: "전압", values: volt, color: SERIES_COLORS[4] }]} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
