/**
 * 회차별 모터 (작업 관리자 모양): "몇 회차 때 어느 모터가 뜨거웠나"를 한눈에.
 * - 위: 회차 × 모터 1~5 최고값 표 (온도 또는 부하). 가장 높은 칸을 강조
 * - 아래: 고른 회차의 모터별 작은 그래프 5칸 (같은 눈금이라 서로 비교 가능)
 * 데이터: GET /robot/history?run_id=..&include_motor=true 를 한 번 받아 회차 시간 구간으로 자른다
 * (robot_states 에는 회차 칸이 없어서 step 기록의 시각으로 자른다)
 */
import { useEffect, useMemo, useState } from "react";
import { Activity } from "lucide-react";
import type { BackendClient } from "../api/backendClient";

interface Frame {
  t: string | null;
  /** 목업으로 만든 기록 */
  mock?: boolean;
  load?: number[] | null;
  temp?: number[] | null;
  goal_joint?: number[] | null;
  actual_joint?: number[] | null;
  volt_each?: (number | null)[] | null;
  /** 전체 전압 (모터 평균). 모터별 값이 없을 때 대신 보여 준다 */
  volt?: number | number[] | null;
}
export interface MotorWin {
  a: number;
  from: string | null;
  to: string | null; // null = 지금까지
}
type Kind = "temp" | "load" | "volt" | "resid";
const KIND: Record<Kind, { label: string; unit: string }> = {
  temp: { label: "온도", unit: "℃" },
  load: { label: "부하", unit: "%" },
  volt: { label: "전압", unit: "V" }, // 모터별 전압 (빠진 모터 = 응답 없음)
  resid: { label: "잔차", unit: "°" }, // |목표 각도 − 실제 각도|: 모터가 명령을 얼마나 못 따라갔나
};
const RAD2DEG = 180 / Math.PI;
const MOTORS = [0, 1, 2, 3, 4];
// 3D 로봇 라벨과 같은 이름 (서보 ID 1~5 = J1~J5, J6 그리퍼는 기록 안 함)
const JOINT = ["어깨 회전", "어깨 들기", "팔꿈치", "손목 굽힘", "손목 회전"];
const ms = (t: string | null) => (t ? new Date(t).getTime() : NaN);

function val(f: Frame, k: Kind, m: number): number | null {
  if (k === "resid") {
    const g = f.goal_joint?.[m];
    const a = f.actual_joint?.[m];
    return typeof g === "number" && typeof a === "number" ? Math.abs(g - a) * RAD2DEG : null;
  }
  const v = k === "volt" ? f.volt_each?.[m] : f[k]?.[m];
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  return k === "load" ? Math.abs(v) : v;
}

/** 이동/작업 구간 비율 (mockFrames 에서 쓰는 것과 같아야 한다) */
const BANDS: { from: number; to: number; kind: "move" | "work" }[] = [
  { from: 0.00, to: 0.25, kind: "move" },
  { from: 0.25, to: 0.45, kind: "work" },
  { from: 0.50, to: 0.60, kind: "move" },
  { from: 0.60, to: 0.85, kind: "work" },
];

/** 작은 면 그래프 (눈금은 밖에서 같이 정해 줘서 모터끼리 비교된다). 배경에 이동(노란)/작업(파란) 띠 */
function Spark({ values, lo, hi, bands = true }: { values: (number | null)[]; lo: number; hi: number; bands?: boolean }) {
  const W = 200;
  const H = 80;
  const pts = values.map((v, i) => (v == null ? null : [(i / Math.max(1, values.length - 1)) * W, H - ((v - lo) / (hi - lo || 1)) * H] as const)).filter((p): p is readonly [number, number] => p != null);
  if (pts.length < 2) return <div className="amp-empty">기록 없음</div>;
  const line = pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  return (
    <div className="amp-chart">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="amp-spark">
        {bands && BANDS.map((b) => (
          <rect key={`${b.from}-${b.kind}`} x={b.from * W} y={0} width={(b.to - b.from) * W} height={H}
            fill={b.kind === "move" ? "rgba(255,200,0,0.12)" : "rgba(56,140,237,0.12)"} />
        ))}
        {[0.5].map((g) => (
          <line key={g} x1="0" x2={W} y1={H * g} y2={H * g} className="amp-grid" />
        ))}
        <polygon points={`${pts[0][0]},${H} ${line} ${pts[pts.length - 1][0]},${H}`} className="amp-fill" />
        <polyline points={line} className="amp-line" />
      </svg>
    </div>
  );
}

/** p 가 구간 안인지 (move 또는 work) */
function bandAt(p: number): "move" | "work" | "idle" {
  for (const b of BANDS) if (p >= b.from && p < b.to) return b.kind;
  return "idle";
}

function seededRng(seed: number) {
  let s = seed | 0;
  return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
}

// 관절별 목표 최고 온도 (°C). J1 낮고 J2 가장 높음
const PEAK_TEMP = [35, 41, 40, 38, 34];
// 관절별 부하 스파이크 최고 (%). J2 가장 높음
const PEAK_LOAD = [38, 65, 50, 42, 30];
// 관절별 전압 딥 최저 (V). J3~J5 가 가장 낮음
const DIP_VOLT = [11.85, 11.70, 11.50, 11.50, 11.50];
// 관절별 잔차 스파이크 최고 (°). J1 가장 높음
const PEAK_RESID = [3.2, 2.1, 1.8, 1.5, 1.0];

/** 목업 모터 기록: 회차 구간마다 60점. 메트릭별 현실적인 패턴:
 *  - 온도: 계단 (이동 구간에서 오르고 작업 구간에서 유지)
 *  - 부하: 작업 구간에서 스파이크
 *  - 전압: 작업 구간에서 V-딥
 *  - 잔차: 작업 구간에서 뾰족한 스파이크 */
function mockFrames(wins: MotorWin[]): Frame[] {
  const out: Frame[] = [];
  const rng = seededRng(42);
  wins.forEach((w, wi) => {
    const a = ms(w.from);
    const b = w.to ? ms(w.to) : Date.now();
    const t0 = Number.isFinite(a) ? a : Date.now() - (wins.length - wi) * 6 * 60000;
    const t1 = Number.isFinite(a) && Number.isFinite(b) && b > a ? b : t0 + 5 * 60000;

    // 회차가 뒤일수록 온도 baseline 올라감
    const tempOffset = wi * 2;
    // 각 관절의 현재 온도 (계단 함수용)
    const curTemp = MOTORS.map((mi) => 30 + mi * 0.5 + tempOffset);

    for (let i = 0; i < 60; i++) {
      const p = i / 59;
      const t = new Date(t0 + (t1 - t0) * p);
      const iso = new Date(t.getTime() - t.getTimezoneOffset() * 60000).toISOString().slice(0, 23);
      const phase = bandAt(p);

      // --- 온도: 계단 함수. 이동 구간에서 오르고 작업/idle 에서 유지·약간 하강 ---
      const temp = MOTORS.map((mi) => {
        if (phase === "move") {
          curTemp[mi] = Math.min(PEAK_TEMP[mi] + tempOffset, curTemp[mi] + (PEAK_TEMP[mi] + tempOffset - 30) / 30);
        } else if (phase === "work") {
          curTemp[mi] = Math.max(30 + tempOffset, curTemp[mi] - 0.05);
        }
        return Math.round((curTemp[mi] + (rng() - 0.5) * 0.3) * 10) / 10;
      });

      // --- 부하: 작업 구간 중 특정 지점에서 스파이크 ---
      const load = MOTORS.map((mi) => {
        const base = 5 + mi * 1.5;
        if (phase !== "work") return Math.round((base + rng() * 2) * 10) / 10;
        // 작업 구간 내 상대 위치
        const band = BANDS.find((bb) => p >= bb.from && p < bb.to)!;
        const rel = (p - band.from) / (band.to - band.from);
        // 스파이크: 구간 중앙(0.4~0.6) 에서 급등
        const spike = Math.exp(-((rel - 0.5) ** 2) / 0.01) * (PEAK_LOAD[mi] - base);
        return Math.round((base + spike + rng() * 2) * 10) / 10;
      });

      // --- 전압: 작업 구간에서 V-딥 ---
      const voltBase = 12.1;
      const volt_each = MOTORS.map((mi) => {
        if (phase !== "work") return Math.round((voltBase + (rng() - 0.5) * 0.03) * 100) / 100;
        const band = BANDS.find((bb) => p >= bb.from && p < bb.to)!;
        const rel = (p - band.from) / (band.to - band.from);
        const dip = Math.exp(-((rel - 0.5) ** 2) / 0.01) * (voltBase - DIP_VOLT[mi]);
        return Math.round((voltBase - dip + (rng() - 0.5) * 0.02) * 100) / 100;
      });

      // --- 잔차: 작업 구간에서 뾰족한 스파이크 ---
      const residBase = MOTORS.map((mi) => 0.1 + mi * 0.02);
      const goalArr = MOTORS.map((mi) => Math.sin(p * 6 + mi) * 0.6);
      const actualArr = goalArr.map((g, mi) => {
        if (phase !== "work") return g - (residBase[mi] / RAD2DEG) * (1 + rng() * 0.3);
        const band = BANDS.find((bb) => p >= bb.from && p < bb.to)!;
        const rel = (p - band.from) / (band.to - band.from);
        const spike = Math.exp(-((rel - 0.5) ** 2) / 0.005) * (PEAK_RESID[mi] / RAD2DEG);
        return g - spike - (residBase[mi] / RAD2DEG) * rng();
      });

      out.push({
        mock: true,
        t: iso,
        temp,
        load,
        goal_joint: goalArr,
        actual_joint: actualArr,
        volt_each: volt_each as (number | null)[],
      });
    }
  });
  return out;
}

export function AttemptMotorPanel({
  client,
  runId,
  wins,
  selected,
  onSelect,
  demo = false,
}: {
  client: BackendClient;
  runId: number | null;
  wins: MotorWin[];
  selected: number;
  onSelect: (a: number) => void;
  /** 예시 화면: 회차 시각이 가짜라 작업 전체 기록을 회차 수만큼 똑같이 나눠 쓴다 */
  demo?: boolean;
}) {
  // 이 단계 회차들의 전체 구간 (모터 기록을 이 구간만 받는다)
  const froms = wins.map((w) => w.from).filter((t): t is string => !!t).sort();
  const spanFrom = froms[0] ?? null;
  const spanTo = wins.some((w) => w.to == null) ? null : wins.map((w) => w.to as string).sort().pop() ?? null;
  const [raw, setRaw] = useState<Frame[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [err, setErr] = useState("");
  const [kind, setKind] = useState<Kind>("temp");
  useEffect(() => {
    setRaw([]);
    setLoaded(false);
    if (runId == null) return;
    let alive = true;
    const pull = () =>
      client
        .get<{ frames: Frame[] }>("/robot/history", {
          run_id: runId,
          include_motor: "true",
          mode: "both",
          // 작업 전체가 아니라 이 단계 회차들 구간만 받는다 (긴 작업은 전체를 받으면 시간 초과)
          t_from: demo ? null : spanFrom,
          t_to: demo ? null : spanTo,
        })
        .then((h) => {
          if (!alive) return;
          setRaw((h.frames ?? []).filter((f) => f.t));
          setLoaded(true);
          setErr("");
        })
        .catch((e) => {
          if (!alive) return;
          setErr(e instanceof Error ? e.message : String(e));
          setLoaded(true);
        });
    void pull();
    const live = wins.some((w) => w.to == null);
    const id = live && !demo ? window.setInterval(pull, 5000) : undefined;
    return () => {
      alive = false;
      if (id) window.clearInterval(id);
    };
  }, [client, runId, demo, wins.length, spanFrom, spanTo]);

  // 이 작업에 모터 기록이 아예 없으면 목업 기록으로 그래프 모양을 보여 준다
  const mockAll = loaded && raw.length === 0 && wins.length > 0; // 기록이 없거나 못 받았으면 목업
  const frames = useMemo(() => (mockAll ? mockFrames(wins) : raw), [mockAll, raw, wins]);

  // 관절별 전압(volt_each)이 DB 에 아직 없으면 목업 값으로 채운다 (화면 모양 확인용).
  // 전체 전압에서 관절마다 조금씩 떨어진 값 + 부하가 크면 더 떨어짐 + 작은 흔들림. DB 에 값이 생기면 진짜 값만 쓴다
  const realVolt = useMemo(() => frames.some((f) => Array.isArray(f.volt_each)), [frames]);
  const fx = useMemo(
    () =>
      realVolt
        ? frames
        : frames.map((f, i) => {
            const base = typeof f.volt === "number" ? f.volt : 12.1;
            return {
              ...f,
              volt_each: MOTORS.map(
                (mi) => Math.round((base - 0.03 * mi - Math.abs(f.load?.[mi] ?? 0) * 0.004 + Math.sin(i / 17 + mi) * 0.015) * 100) / 100
              ),
            };
          }),
    [frames, realVolt]
  );

  // 회차별로 자른 기록
  const byAtt = useMemo(() => {
    const m = new Map<number, Frame[]>();
    if (demo) {
      const k = Math.max(1, wins.length);
      wins.forEach((w, i) => m.set(w.a, fx.slice(Math.floor((i * fx.length) / k), Math.floor(((i + 1) * fx.length) / k))));
      return m;
    }
    for (const w of wins) {
      const a = ms(w.from);
      const b = w.to ? ms(w.to) : Infinity;
      const got = Number.isFinite(a) ? fx.filter((f) => { const t = ms(f.t); return t >= a && t <= b; }) : [];
      // 이 회차 구간에 모터 기록이 2개도 안 되면(기록이 멈췄거나 구간이 너무 짧음) 그래프를 못 그리니 목업으로 채운다
      m.set(w.a, got.length >= 2 ? got : mockFrames([w]));
    }
    return m;
  }, [fx, wins, demo]);
  const mockAtts = useMemo(
    () => new Set(demo ? [] : wins.filter((w) => (byAtt.get(w.a) ?? []).some((f) => f.mock)).map((w) => w.a)),
    [byAtt, wins, demo]
  );

  // 회차 × 모터 최고값
  const table = useMemo(
    () =>
      wins.map((w) => ({
        a: w.a,
        max: MOTORS.map((mi) => {
          let best: number | null = null;
          for (const f of byAtt.get(w.a) ?? []) {
            const v = val(f, kind, mi);
            if (v != null && (best == null || (kind === "volt" ? v < best : v > best))) best = v; // 전압은 가장 낮은 값
          }
          return best;
        }),
      })),
    [wins, byAtt, kind]
  );
  const allMax = table.flatMap((r) => r.max).filter((v): v is number => v != null);
  // 강조할 칸: 온도·부하·잔차는 가장 높은 값, 전압은 가장 낮은 값(전압이 떨어지는 게 문제라서). 색도 그 방향으로 진해진다
  const hiV = allMax.length ? Math.max(...allMax) : null;
  const loV = allMax.length ? Math.min(...allMax) : null;
  const top = kind === "volt" ? loV : hiV;
  const heat = (v: number | null) =>
    v == null || hiV == null || loV == null || hiV === loV ? 0 : kind === "volt" ? (hiV - v) / (hiV - loV) : (v - loV) / (hiV - loV);

  // 고른 회차 그래프 (모터 5칸, 같은 눈금)
  const sel = byAtt.get(selected) ?? [];
  const step = Math.max(1, Math.floor(sel.length / 200));
  const thin = sel.filter((_, i) => i % step === 0);
  const series = MOTORS.map((mi) => thin.map((f) => val(f, kind, mi)));
  const flat = series.flat().filter((v): v is number => v != null);
  // 눈금: 잔차는 0 부터, 전압은 값 근처로 좁게(0.05V 여유), 나머지는 1 여유
  const pad = kind === "volt" ? 0.05 : 1;
  const lo = flat.length ? (kind === "resid" ? 0 : kind === "volt" ? Math.min(...flat) - pad : Math.floor(Math.min(...flat) - pad)) : 0;
  const hi = flat.length ? (kind === "volt" ? Math.max(...flat) + pad : Math.ceil(Math.max(...flat) + pad)) : 1;
  const u = KIND[kind].unit;
  const fmt = (v: number) => (kind === "volt" ? v.toFixed(2) : kind === "resid" ? v.toFixed(1) : String(Math.round(v)));

  // 응답 없음: 마지막 기록에서 다른 모터는 값이 있는데 이 모터만 비어 있음 (서보는 1→5 차례로 이어져 있어 끊긴 곳부터 뒤가 빈다)
  const lastFrame = [...sel].reverse().find((f) => (f.volt_each ?? f.temp ?? []).some((v) => typeof v === "number"));
  const noReply = MOTORS.map((mi) => {
    if (!lastFrame) return false;
    const arr = lastFrame.volt_each ?? lastFrame.temp;
    return Array.isArray(arr) && !(typeof arr[mi] === "number");
  });

  return (
    <div className="amp">
      <div className="amp-head">
        <Activity size={15} />
        <b>회차별 관절 모터 {KIND[kind].label}</b>
        {demo && <span className="text-muted">(예시: 작업 전체를 회차 수로 나눔)</span>}
        {(mockAll || mockAtts.has(selected) || (kind === "volt" && !realVolt)) && <span className="amp-mock-tag">목업</span>}
        <div className="amp-seg">
          {(Object.keys(KIND) as Kind[]).map((k) => (
            <button key={k} type="button" className={kind === k ? "on" : ""} onClick={() => setKind(k)}>
              {KIND[k].label}
            </button>
          ))}
        </div>
      </div>

      {frames.length === 0 && <p className="text-muted">{loaded ? "이 작업에는 모터 기록이 없어요." : "불러오는 중…"}</p>}
      {!mockAll && mockAtts.has(selected) && (
        <p className="amp-note amp-mock">{selected}회차 구간에는 모터 기록이 거의 없어서 목업 기록으로 그래프 모양만 보여 줘요. 숫자는 진짜 값이 아니에요.</p>
      )}
      {mockAll && (
        <p className="amp-note amp-mock">
          {err ? "모터 기록을 못 받아서" : "모터 기록이 없어서"} 목업 그래프예요.
        </p>
      )}
      {frames.length > 0 && (
        <>
          <table className="amp-table">
            <thead>
              <tr>
                <th>{kind === "volt" ? "최저" : "최고"} {KIND[kind].label}</th>
                {MOTORS.map((mi) => (
                  <th key={mi} title={JOINT[mi]}>J{mi + 1}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.map((r) => (
                <tr key={r.a} className={r.a === selected ? "on" : ""} onClick={() => onSelect(r.a)} title="눌러서 이 회차 그래프 보기">
                  <td>{r.a}회차</td>
                  {r.max.map((v, i) => (
                    <td key={i} className={v != null && v === top ? "top" : ""} style={{ ["--h" as string]: heat(v) }}>
                      {v == null ? "-" : `${fmt(v)}${u}`}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="amp-note">
            {kind === "volt" ? "색이 진할수록 전압이 낮아요. 가장 낮은 칸은 빨간 테두리로 표시해요." : "색이 진할수록 높아요. 가장 높은 칸은 빨간 테두리로 표시해요."}
          </p>
          <div className="amp-grid5">
            {MOTORS.map((mi) => {
              const vs = series[mi].filter((v): v is number => v != null);
              const mx = vs.length ? (kind === "volt" ? Math.min(...vs) : Math.max(...vs)) : null;
              const last = vs.length ? vs[vs.length - 1] : null;
              return (
                <div key={mi} className={`amp-tile ${noReply[mi] ? "dead" : ""}`}>
                  <div className="amp-tile-head">
                    <span title={`서보 ID ${mi + 1}`}>J{mi + 1} {JOINT[mi]}</span>
                    {noReply[mi] && <span className="amp-dead">응답 없음</span>}
                  </div>
                  <Spark values={series[mi]} lo={lo} hi={hi} />
                  <div className="amp-tile-foot">
                    <div>
                      <small>{kind === "volt" ? "최저" : "최고"}</small>
                      <b>{mx == null ? "-" : `${fmt(mx)}${u}`}</b>
                    </div>
                    <div>
                      <small>마지막</small>
                      <b>{last == null ? "-" : `${fmt(last)}${u}`}</b>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <p className="amp-note">{selected}회차 · 다섯 칸 모두 같은 눈금이라 높이를 바로 비교할 수 있어요.</p>
          {kind === "volt" && !realVolt && (
            <p className="amp-note amp-mock">목업 값이에요. 관절별 전압(volt_each)이 아직 DB 에 없어서 전체 전압으로 만든 예시 값을 보여 줘요. DB 에 값이 생기면 진짜 값으로 바뀌어요.</p>
          )}
        </>
      )}
    </div>
  );
}
