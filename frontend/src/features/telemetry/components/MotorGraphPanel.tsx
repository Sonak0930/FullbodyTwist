import { useEffect, useMemo, useState } from "react";
import { Activity } from "lucide-react";
import { BackendClient, fmtNum } from "../api/backendClient";
import { LineChart } from "./MiniCharts";

// 색은 주황·빨강·회색만 (목표 = 회색 점선, 실제·값 = 주황, 잔차 = 빨강)
const ORANGE = "#ff8a1f";
const RED = "#ef4444";
const MUTED = "#8b9bb0";

// 모터 그래프: 한 작업(run)의 모터 1~5번 중 하나를 골라 각도(목표·실제), 부하, 온도, 전압을 선 그래프로 본다.
// 데이터: GET /robot/history?run_id=..&mode=both&include_motor=true (백엔드는 모터 1~5번만 저장)

interface MotorFrame {
  t: string | null;
  goal_joint?: number[] | null;
  actual_joint?: number[] | null;
  load?: number[] | null;
  temp?: number[] | null;
  // 전압·전류: 백엔드가 지금은 서보 전체 값 하나(전압 평균, 전류 합계)로 저장한다. 모터별 목록([5개])으로 바뀌면 자동으로 모터별로 그린다
  volt?: number | number[] | null;
  current_ma?: number | number[] | null;
  /** 모터별 값 (있으면 이걸로 모터별 그래프를 그린다) */
  volt_each?: (number | null)[] | null;
  current_each?: (number | null)[] | null;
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

function scalarOrList(v: number | number[] | null | undefined, i: number): number | null {
  const x = Array.isArray(v) ? v[i] : v;
  return typeof x === "number" && Number.isFinite(x) ? x : null;
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function MotorGraphPanel({
  client,
  runId,
  tFrom,
  tTo,
  compact = false,
  title = "모터 그래프",
}: {
  client: BackendClient;
  runId: number | null;
  /** 있으면 이 시각부터·까지만 (예: 한 회차 동안) */
  tFrom?: string | null;
  tTo?: string | null;
  /** 좁은 패널용: 그래프를 한 줄에 하나씩 */
  compact?: boolean;
  title?: string;
}) {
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
      .get<MotorHistory>("/robot/history", { run_id: runId, mode: "both", include_motor: "true", t_from: tFrom ?? null, t_to: tTo ?? null })
      .then((h) => {
        if (!alive) return;
        // 모터별 전압·전류가 있으면 그걸 쓴다 (없으면 예전처럼 전체 값 하나)
        setFrames((h.frames ?? []).map((f) => ({
          ...f,
          volt: Array.isArray(f.volt_each) ? (f.volt_each.map((v) => v ?? NaN) as number[]) : f.volt,
          current_ma: Array.isArray(f.current_each) ? (f.current_each.map((v) => v ?? NaN) as number[]) : f.current_ma,
        })));
        setErr("");
      })
      .catch((e) => alive && setErr(errText(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [client, runId, tFrom, tTo]);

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
  const resid = useMemo(
    () => rows.map((_f, i) => (goal[i] !== null && actual[i] !== null ? Math.round(((goal[i] as number) - (actual[i] as number)) * 10) / 10 : null)),
    [rows, goal, actual],
  );
  const volt = useMemo(() => rows.map((f) => scalarOrList(f.volt, idx)), [rows, idx]);
  const curr = useMemo(() => rows.map((f) => scalarOrList(f.current_ma, idx)), [rows, idx]);
  // 전압·전류가 모터별 목록으로 오는지 (아니면 전체 값 하나라서 모터를 바꿔도 같다)
  const voltPerMotor = useMemo(() => frames.some((f) => Array.isArray(f.volt)), [frames]);
  const currPerMotor = useMemo(() => frames.some((f) => Array.isArray(f.current_ma)), [frames]);

  const last = <T,>(a: (T | null)[]): T | null => {
    for (let i = a.length - 1; i >= 0; i--) if (a[i] !== null) return a[i];
    return null;
  };
  const maxOf = (a: (number | null)[], abs = false): number | null => {
    const v = a.filter((x): x is number => x !== null).map((x) => (abs ? Math.abs(x) : x));
    return v.length ? Math.max(...v) : null;
  };

  return (
    <div className="panel">
      <div className="block-head">
        <h3>
          <Activity size={16} /> {title}
        </h3>
        <div className="toolbar-group">
          <div className="seg-group">
            {MOTORS.map((m) => (
              <button key={m} type="button" className={`seg-btn ${motor === m ? "active" : ""}`} onClick={() => setMotor(m)}>
                J{m}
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
            {runId}번 작업 · J{motor} · 마지막 값: 실제 {fmtNum(last(actual))}° (목표 {fmtNum(last(goal))}°, 잔차 {fmtNum(last(resid))}°) · 부하{" "}
            {fmtNum(last(load))}% · 온도 {fmtNum(last(temp))}℃ · 전류 {fmtNum(last(curr))}mA · 전압 {fmtNum(last(volt))}V
          </p>
          <p className="kpi-sub">
            이 작업 동안 최고: 온도 {fmtNum(maxOf(temp))}℃ · 부하 {fmtNum(maxOf(load, true))}% · 잔차 크기 {fmtNum(maxOf(resid, true))}°
          </p>
          <div style={{ display: "grid", gridTemplateColumns: compact ? "1fr" : "repeat(auto-fit, minmax(320px, 1fr))", gap: "1rem" }}>
            <div>
              <span className="kpi-label">각도 (°) · 점선 = 목표, 실선 = 실제</span>
              <LineChart
                times={times}
                unit="도"
                series={[
                  { name: "목표", values: goal, dash: true, color: MUTED },
                  { name: "실제", values: actual, color: ORANGE },
                ]}
              />
            </div>
            <div>
              <span className="kpi-label">잔차 (°) · 목표 − 실제, 0에 가까울수록 잘 따라감</span>
              <LineChart times={times} unit="도" series={[{ name: "잔차", values: resid, color: RED }]} />
            </div>
            <div>
              <span className="kpi-label">부하 (%)</span>
              <LineChart times={times} unit="%" series={[{ name: "부하", values: load, color: ORANGE }]} />
            </div>
            <div>
              <span className="kpi-label">온도 (℃)</span>
              <LineChart times={times} unit="℃" series={[{ name: "온도", values: temp, color: ORANGE }]} />
            </div>
            <div>
              <span className="kpi-label">전류 (mA){currPerMotor ? "" : " · 모터별이 아니라 전체 합계"}</span>
              <LineChart times={times} unit="mA" series={[{ name: "전류", values: curr, color: ORANGE }]} />
            </div>
            <div>
              <span className="kpi-label">전압 (V){voltPerMotor ? "" : " · 모터별이 아니라 전체 평균"}</span>
              <LineChart times={times} unit="V" series={[{ name: "전압", values: volt, color: ORANGE }]} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
