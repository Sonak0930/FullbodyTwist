import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CalendarDays,
  Camera,
  ClipboardCheck,
  Cpu,
  Gauge,
  ListChecks,
  RadioTower,
  Crosshair,
} from "lucide-react";
import {
  BackendClient,
  STAGE_NAMES,
  fmtNum,
  stageName,
  todayIso,
  type BCalendar,
  type BEnvRow,
  type BErrRun,
  type BErrStat,
  type BErrSummary,
  type BFrame,
  type BImage,
  type BInspection,
  type BProgress,
  type BReview,
  type BStatus,
} from "../api/backendClient";
import { LineChart, PenPathChart, SERIES_COLORS } from "./MiniCharts";

// 환경 확인만 하는 단계(로봇 작업·검사 없음). 백엔드 db.GATE_STAGES 와 같게
const GATE_STAGES = ["BE_blast_env", "D0_paint_env"];

const JOINTS = ["J1 베이스", "J2 어깨", "J3 팔꿈치", "J4 손목", "J5 회전"];
const KIND_NAMES: Record<string, string> = {
  before: "작업 전",
  depth: "깊이",
  annotated: "결함 표시",
  path: "작업 경로",
  after: "작업 후",
};
const KIND_ORDER = Object.keys(KIND_NAMES);
const RESULT_CLS: Record<string, string> = {
  통과: "lvl-info",
  진행중: "lvl-warning",
  확인대기: "lvl-warning",
  환경대기: "lvl-error",
  실패: "lvl-error",
  중단: "lvl-error",
};
const STAGE_STATE_CLS: Record<string, string> = {
  끝남: "lvl-info",
  진행중: "lvl-warning",
  "재작업 남음": "lvl-warning",
  남음: "flow-status-wait",
};
// 상태 색은 아이콘·글자와 같이 쓴다 (색만으로 뜻을 전하지 않음)
const ENV_STATUS = {
  ok: { cls: "env-ok", icon: "✓", label: "작업 가능" },
  partial: { cls: "env-partial", icon: "!", label: "일부 시간 불가" },
  bad: { cls: "env-bad", icon: "✕", label: "하루 종일 불가" },
} as const;

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function useClient(baseUrl: string) {
  return useMemo(() => new BackendClient(baseUrl), [baseUrl]);
}

// ============================================================ 실시간: 현재 작업 + 확인 필요
export function LiveControl({ baseUrl }: { baseUrl: string }) {
  const client = useClient(baseUrl);
  const [s, setS] = useState<BStatus | null>(null);
  const [reviews, setReviews] = useState<BReview[]>([]);
  const [err, setErr] = useState("");
  const [who, setWho] = useState("");
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const [st, rv] = await Promise.all([
        client.get<BStatus>("/status"),
        client.get<{ items: BReview[] }>("/reviews", { status: "waiting" }),
      ]);
      setS(st);
      setReviews(rv.items);
      setErr("");
    } catch (e) {
      setErr(errText(e));
    }
  }, [client]);

  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), 2000);
    return () => window.clearInterval(id);
  }, [load]);

  async function answer(r: BReview, ans: "retry" | "accept" | "abort", label: string) {
    setBusy(r.review_id);
    try {
      await client.post(`/reviews/${r.review_id}`, {
        answer: ans,
        answered_by: who.trim() || null,
        note: notes[r.review_id]?.trim() || null,
      });
      setMsg({ ok: true, text: `${r.review_id}번에 '${label}' 답을 보냈어요.` });
      void load();
    } catch (e) {
      const t = errText(e);
      setMsg({ ok: false, text: t.includes("409") ? "이미 답한 요청이에요." : `보내기 실패: ${t}` });
    } finally {
      setBusy(null);
    }
  }

  if (!s) {
    return (
      <div className="panel">
        <div className="block-head">
          <h3>
            <RadioTower size={16} /> 현재 작업 (백엔드 실시간)
          </h3>
        </div>
        <p className="text-muted">{err ? `백엔드 응답 없음: ${err}` : "불러오는 중…"}</p>
      </div>
    );
  }

  const { run, current_step: step, env, robot } = s;
  const prog = s.progress;
  const link = {
    connected: { dot: "dot-ok", text: "연결" },
    offline: { dot: "dot-danger", text: "끊김" },
    no_data: { dot: "dot-muted", text: "데이터 없음" },
  }[s.link_status] ?? { dot: "dot-muted", text: s.link_status };
  const basis = prog?.time_basis === "found_counts" ? "검출 결함 수 기준" : prog?.time_basis === "average" ? "단계 평균으로 추정" : "";

  return (
    <>
      <div className="panel">
        <div className="block-head">
          <h3>
            <RadioTower size={16} /> 현재 작업 (백엔드 실시간)
          </h3>
          <span className="kpi-sub">GET /status · 2초마다{err && ` · 마지막 요청 실패: ${err}`}</span>
        </div>

        <div className="cr-stat-grid">
          <div className="cr-stat">
            <span className="kpi-label">연결</span>
            <strong>
              <span className={`status-dot ${link.dot}`} /> {link.text}
              {s.robot_source === "fake" && <span className="text-muted"> (가짜 세계)</span>}
            </strong>
          </div>
          <div className="cr-stat">
            <span className="kpi-label">작업</span>
            <strong>
              {run ? (
                <>
                  {run.run_id}번 · {run.cell_id ?? "-"} <span className={`lvl-tag ${RESULT_CLS[run.result] ?? ""}`}>{run.result}</span>
                </>
              ) : (
                "대기"
              )}
            </strong>
          </div>
          <div className="cr-stat">
            <span className="kpi-label">지금 단계</span>
            <strong>{step ? `${step.node} · ${stageName(step.stage)}${step.attempt ? ` ${step.attempt}회차` : ""}` : "-"}</strong>
          </div>
          <div className="cr-stat">
            <span className="kpi-label">각도 차이</span>
            <strong className="mono">{robot?.track_err_mm != null ? `${robot.track_err_mm} mm` : "-"}</strong>
          </div>
          <div className="cr-stat">
            <span className="kpi-label">환경</span>
            <strong>
              {env ? (
                <>
                  <span className={`status-dot ${env.ok ? "dot-ok" : "dot-danger"}`} /> {env.ok ? "가능" : "불가"} · {fmtNum(env.humidity)}% ·{" "}
                  {fmtNum(env.temp_c)}℃
                </>
              ) : (
                "-"
              )}
            </strong>
          </div>
          <div className="cr-stat">
            <span className="kpi-label">확인 대기</span>
            <strong className={s.waiting_reviews ? "text-warn" : ""}>{s.waiting_reviews}건</strong>
          </div>
        </div>

        {run?.result === "확인대기" && (
          <div className="alert-banner cr-alert">
            <span>
              <AlertTriangle size={14} /> 관리자 확인을 기다리는 중이에요. 아래 &apos;확인 필요&apos;에서 답해 주세요.
            </span>
          </div>
        )}
        {run?.result === "환경대기" && env && (
          <div className="alert-banner cr-alert cr-alert-danger">
            <span>
              <AlertTriangle size={14} /> 작업 환경 불가 (환경대기): {(env.reasons ?? []).join(" / ")} · 기온 {fmtNum(env.temp_c)}℃, 습도{" "}
              {fmtNum(env.humidity)}%, 이슬점 {fmtNum(env.dew_point)}℃
              {env.surface_temp_c != null && `, 표면 ${fmtNum(env.surface_temp_c)}℃`}
            </span>
          </div>
        )}

        {prog && prog.stages_total > 0 && (
          <div className="cr-progress">
            <div className="bar-meta">
              <span>
                {prog.stages_passed}/{prog.stages_total} 단계 합격 · 재작업 {prog.rework_count}회
              </span>
              <span className="bar-val">
                {prog.time_pct != null ? `예상 시간 기준 ${prog.time_pct.toFixed(0)}% (${basis})` : "예상 시간: 지난 기록이 쌓이면 표시"}
              </span>
            </div>
            <div className="bar-track">
              <div
                className="bar-fill"
                style={{ width: `${Math.min(100, (prog.stages_passed / prog.stages_total) * 100)}%`, backgroundColor: "var(--accent)" }}
              />
            </div>
          </div>
        )}
        {step?.reason && <p className="cr-reason">판단 이유: {step.reason}</p>}

        {prog && prog.stages.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>단계</th>
                  <th>결함 수</th>
                  <th>회차</th>
                  <th>걸린 시간(초)</th>
                  <th>예상 전체(초)</th>
                  <th>상태</th>
                </tr>
              </thead>
              <tbody>
                {prog.stages.map((st) => (
                  <tr key={st.stage}>
                    <td>{stageName(st.stage)}</td>
                    <td className="mono">{st.found_count ?? "-"}</td>
                    <td className="mono">{st.attempts}</td>
                    <td className="mono">{fmtNum(st.done_sec)}</td>
                    <td className="mono">{fmtNum(st.total_sec)}</td>
                    <td>
                      <span className={`lvl-tag ${STAGE_STATE_CLS[st.state] ?? ""}`}>{st.state}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="panel">
        <div className="block-head">
          <h3>
            <ClipboardCheck size={16} /> 확인 필요 (관리자 답)
          </h3>
          <span className="kpi-sub">답은 저장만 해요. 로봇은 슈퍼바이저가 이 답을 읽고 움직여요.</span>
        </div>
        {msg && <p className={msg.ok ? "text-ok" : "text-danger"}>{msg.text}</p>}
        {reviews.length === 0 ? (
          <p className="text-muted">확인할 요청이 없어요.</p>
        ) : (
          <div className="cr-review-list">
            <input type="text" placeholder="답하는 사람" value={who} onChange={(e) => setWho(e.target.value)} />
            {reviews.map((r) => (
              <div key={r.review_id} className="cr-review">
                <div>
                  <strong>
                    {r.review_id}번 · {r.cell_id ?? "-"} · {stageName(r.stage)} · {r.attempt}회 작업
                  </strong>
                  <div className="text-muted">
                    처음 {r.found_count ?? "-"} → 남음 {r.left_count ?? "-"} ({fmtNum(r.left_pct)}% &gt; 기준 {r.pass_percentage}%)
                  </div>
                  {r.reason && <div>{r.reason}</div>}
                </div>
                <div className="cr-review-actions">
                  <input
                    type="text"
                    placeholder="메모"
                    value={notes[r.review_id] ?? ""}
                    onChange={(e) => setNotes((n) => ({ ...n, [r.review_id]: e.target.value }))}
                  />
                  <button type="button" className="btn btn-xs btn-primary" disabled={busy !== null} onClick={() => void answer(r, "retry", "재작업")}>
                    재작업
                  </button>
                  <button type="button" className="btn btn-xs btn-accent" disabled={busy !== null} onClick={() => void answer(r, "accept", "통과 처리")}>
                    통과 처리
                  </button>
                  <button type="button" className="btn btn-xs btn-danger" disabled={busy !== null} onClick={() => void answer(r, "abort", "이 칸 중단")}>
                    이 칸 중단
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

// ============================================================ 날짜별: 진행률 · 환경 달력 · 검사 결과 · 모터 · 사진
export function HistoryControl({ baseUrl }: { baseUrl: string }) {
  const client = useClient(baseUrl);
  const [day, setDay] = useState(todayIso);
  const [prog, setProg] = useState<BProgress | null>(null);
  const [progErr, setProgErr] = useState("");
  const [selRun, setSelRun] = useState<number | null>(null);
  const run = useRunFrames(client, selRun);
  const [errSum, setErrSum] = useState<BErrSummary | null>(null);
  const [errSumErr, setErrSumErr] = useState("");
  const [jumpNote, setJumpNote] = useState("");
  const jumped = useRef(false);

  useEffect(() => {
    let alive = true;
    setErrSum(null);
    client
      .get<BErrSummary>("/robot/error_summary", { date: day }, 15000)
      .then((r) => {
        if (!alive) return;
        setErrSum(r);
        setErrSumErr("");
      })
      .catch((e) => alive && setErrSumErr(errText(e)));
    return () => {
      alive = false;
    };
  }, [client, day]);

  useEffect(() => {
    let alive = true;
    client
      .get<BProgress>("/progress", { date: day })
      .then((p) => {
        if (!alive) return;
        setProg(p);
        setProgErr("");
        setSelRun((cur) => (p.runs.some((r) => r.run_id === cur) ? cur : p.runs.length ? p.runs[p.runs.length - 1].run_id : null));
      })
      .catch((e) => alive && setProgErr(errText(e)));
    return () => {
      alive = false;
    };
  }, [client, day]);

  // 처음 열었을 때 그날 기록이 없으면 가장 최근 작업이 있는 날짜로 한 번 옮긴다 (백엔드 /progress 의 latest_date)
  useEffect(() => {
    if (jumped.current || !prog) return;
    jumped.current = true;
    const d = prog.latest_date;
    if (prog.runs.length === 0 && d && d !== day) {
      setDay(d);
      setJumpNote(`${day} 에는 기록이 없어서 가장 최근 작업이 있는 ${d} 로 옮겼어요.`);
    }
  }, [prog, day]);

  const runs = prog?.runs ?? [];
  const sm = prog?.summary;

  return (
    <>
      <div className="panel">
        <div className="block-head">
          <h3>
            <Gauge size={16} /> 날짜별 작업 진행률
          </h3>
          <div className="toolbar-group">
            <input
              type="date"
              value={day}
              onChange={(e) => {
                if (!e.target.value) return;
                jumped.current = true;
                setDay(e.target.value);
                setJumpNote("");
              }}
            />
          </div>
        </div>
        {progErr && <p className="text-danger">백엔드 응답 없음: {progErr}</p>}
        {jumpNote && <p className="cr-note">{jumpNote}</p>}
        {sm && (
          <div className="kpi-grid cr-kpi">
            <div className="kpi-card">
              <span className="kpi-label">작업 수</span>
              <strong className="kpi-value">{sm.runs}</strong>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">완료</span>
              <strong className="kpi-value">{sm.finished}</strong>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">통과</span>
              <strong className="kpi-value text-ok">{sm.passed}</strong>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">통과율</span>
              <strong className="kpi-value">{sm.pass_rate != null ? `${(sm.pass_rate * 100).toFixed(0)}%` : "-"}</strong>
              <span className="kpi-sub">끝난 작업 중 통과</span>
            </div>
          </div>
        )}
        {runs.length === 0 ? (
          <p className="text-muted">이 날짜에 작업 기록이 없어요.</p>
        ) : (
          <>
            <p className="kpi-sub">막대 = 합격 단계 / 할 단계 (명세의 개수 기준). 줄을 누르면 아래 모터 상태·사진이 그 작업으로 바뀌어요.</p>
            <div className="cr-run-list">
              {runs.map((r) => (
                <button
                  type="button"
                  key={r.run_id}
                  className={`cr-run-row ${r.run_id === selRun ? "active" : ""}`}
                  onClick={() => setSelRun(r.run_id)}
                >
                  <div className="bar-meta">
                    <span>
                      <strong>작업 {r.run_id}</strong> · {r.cell_id ?? "-"} · {r.started_at.slice(11, 16)}{" "}
                      <span className={`lvl-tag ${RESULT_CLS[r.result] ?? ""}`}>{r.result}</span>
                    </span>
                    <span className="bar-val">
                      합격 {r.stages_passed}/{r.stages_total} · 재작업 {r.rework_count}회 · 예상 시간 {r.time_pct != null ? `${r.time_pct.toFixed(0)}%` : "-"}
                    </span>
                  </div>
                  <div className="bar-track">
                    <div
                      className="bar-fill"
                      style={{
                        width: `${r.stages_total ? Math.min(100, (r.stages_passed / r.stages_total) * 100) : 0}%`,
                        backgroundColor: r.result === "통과" ? "var(--ok)" : "var(--accent)",
                      }}
                    />
                  </div>
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {selRun !== null ? (
        <TrackingPanel
          runId={selRun}
          run={run}
          summary={errSum?.runs.find((r) => r.run_id === selRun)}
          summaryErr={errSumErr}
        />
      ) : (
        <div className="panel">
          <div className="block-head">
            <h3>
              <Crosshair size={16} /> 모터 추종 (각도 기준) · 목표 vs 실제
            </h3>
          </div>
          <p className="text-muted">
            이 날짜에 작업 기록이 없어요. 날짜를 바꾸면 그 날짜 작업의 점선(목표 = 명령 각도)·실선(실제 = 모터 각도)이 여기에 그려져요.
          </p>
        </div>
      )}

      <EnvCalendarPanel client={client} />
      <InspectionPanel client={client} day={day} />

      <div className="panel">
        <div className="block-head">
          <h3>
            <Cpu size={16} /> 작업 상세 (모터 상태 · 사진)
          </h3>
          {runs.length > 0 && (
            <div className="toolbar-group">
              <select value={selRun ?? ""} onChange={(e) => setSelRun(Number(e.target.value))}>
                {runs.map((r) => (
                  <option key={r.run_id} value={r.run_id}>
                    작업 {r.run_id} · {r.cell_id ?? "-"} · {r.result}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
        {selRun === null ? (
          <p className="text-muted">이 날짜에 작업 기록이 없어요.</p>
        ) : (
          <>
            <MotorCharts run={run} />
            <PhotoRows client={client} runId={selRun} />
          </>
        )}
      </div>

    </>
  );
}

// ------------------------------------------------------------ 작업 환경 달력
function EnvCalendarPanel({ client }: { client: BackendClient }) {
  const [source, setSource] = useState<"dataset" | "readings">("dataset");
  const [month, setMonth] = useState<string | null>(null);
  const [cal, setCal] = useState<BCalendar | null>(null);
  const [err, setErr] = useState("");
  const [pick, setPick] = useState<string | null>(null);
  const [rows, setRows] = useState<BEnvRow[]>([]);

  useEffect(() => {
    let alive = true;
    client
      .get<BCalendar>("/env/calendar", { source, month })
      .then((c) => {
        if (!alive) return;
        setCal(c);
        setErr("");
        const firstBad = c.days.find((d) => d.status !== "ok");
        setPick(firstBad?.date ?? c.days[0]?.date ?? null);
      })
      .catch((e) => alive && setErr(errText(e)));
    return () => {
      alive = false;
    };
  }, [client, source, month]);

  useEffect(() => {
    if (!pick) {
      setRows([]);
      return;
    }
    let alive = true;
    client
      .get<{ items: BEnvRow[] }>("/env/day", { source, date: pick })
      .then((d) => alive && setRows(d.items))
      .catch(() => alive && setRows([]));
    return () => {
      alive = false;
    };
  }, [client, source, pick]);

  const weeks = useMemo(() => {
    if (!cal) return [];
    const [y, m] = cal.month.split("-").map(Number);
    const first = new Date(y, m - 1, 1);
    const daysIn = new Date(y, m, 0).getDate();
    const lead = (first.getDay() + 6) % 7; // 월요일 시작
    const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: daysIn }, (_, i) => i + 1)];
    while (cells.length % 7) cells.push(null);
    const out: (number | null)[][] = [];
    for (let i = 0; i < cells.length; i += 7) out.push(cells.slice(i, i + 7));
    return out;
  }, [cal]);
  const byDate = useMemo(() => new Map((cal?.days ?? []).map((d) => [d.date, d])), [cal]);

  return (
    <div className="panel">
      <div className="block-head">
        <h3>
          <CalendarDays size={16} /> 작업 환경 달력
        </h3>
        <div className="toolbar-group">
          <div className="seg-group">
            <button
              type="button"
              className={`seg-btn ${source === "dataset" ? "active" : ""}`}
              onClick={() => {
                setSource("dataset");
                setMonth(null);
              }}
            >
              과거 날씨 (기상청 거제)
            </button>
            <button
              type="button"
              className={`seg-btn ${source === "readings" ? "active" : ""}`}
              onClick={() => {
                setSource("readings");
                setMonth(null);
              }}
            >
              작업 이력 (환경검사 기록)
            </button>
          </div>
          {cal && cal.months.length > 0 && (
            <select value={cal.month} onChange={(e) => setMonth(e.target.value)}>
              {cal.months.map((mo) => (
                <option key={mo} value={mo}>
                  {mo}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
      {err && <p className="text-danger">백엔드 응답 없음: {err}</p>}
      {cal && cal.months.length === 0 && (
        <p className="text-muted">{source === "readings" ? "환경 기록이 없어요." : "기상청 데이터셋 파일이 없어요."}</p>
      )}
      {cal && cal.months.length > 0 && (
        <div className="cr-cal-wrap">
          <div>
            <div className="cr-cal">
              {"월화수목금토일".split("").map((w) => (
                <div key={w} className="cr-cal-head">
                  {w}
                </div>
              ))}
              {weeks.flat().map((d, i) => {
                if (d === null) return <div key={`e${i}`} />;
                const date = `${cal.month}-${String(d).padStart(2, "0")}`;
                const info = byDate.get(date);
                if (!info) {
                  return (
                    <div key={date} className="cr-cal-cell cr-cal-none">
                      {d}
                    </div>
                  );
                }
                const st = ENV_STATUS[info.status];
                const why = Object.entries(info.reasons)
                  .map(([k, v]) => `${k} ${v}회`)
                  .join(", ");
                return (
                  <button
                    type="button"
                    key={date}
                    className={`cr-cal-cell ${st.cls} ${pick === date ? "picked" : ""}`}
                    title={`${date} ${st.label} · 불가 ${info.bad}/${info.total}${why ? ` (${why})` : ""}`}
                    onClick={() => setPick(date)}
                  >
                    <span>
                      <strong>{d}</strong> {st.icon}
                    </span>
                    <small>{info.bad === 0 ? `${info.total}회 모두 가능` : `불가 ${info.bad}/${info.total}회`}</small>
                  </button>
                );
              })}
            </div>
            <div className="cr-cal-legend">
              {Object.values(ENV_STATUS).map((st) => (
                <span key={st.cls} className={st.cls}>
                  {st.icon} {st.label}
                </span>
              ))}
              <span className="text-muted">불가 a/b회 = 측정 b번 중 a번 작업 불가</span>
            </div>
          </div>
          <div>
            <div className="kpi-sub">{pick ? `${pick} 자세히 (날짜를 누르면 바뀜)` : "날짜를 누르면 자세히 보여요"}</div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>시각</th>
                    {source === "readings" && <th>작업·단계</th>}
                    <th>기온(℃)</th>
                    <th>습도(%)</th>
                    <th>이슬점(℃)</th>
                    <th>표면(℃)</th>
                    <th>작업</th>
                    <th>불가 이유</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={`${r.t}-${i}`}>
                      <td className="mono">{r.t.slice(11, 16)}</td>
                      {source === "readings" && (
                        <td>
                          {r.run_id ?? "-"} · {stageName(r.stage)}
                        </td>
                      )}
                      <td className="mono">{fmtNum(r.temp_c)}</td>
                      <td className="mono">{fmtNum(r.humidity)}</td>
                      <td className="mono">{fmtNum(r.dew_point)}</td>
                      <td className="mono">{fmtNum(r.surface_temp_c)}</td>
                      <td>
                        <span className={`lvl-tag ${r.ok ? "lvl-info" : "lvl-error"}`}>{r.ok ? "✓ 가능" : "✕ 불가"}</span>
                      </td>
                      <td>{(r.reasons ?? []).join(" / ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------ 검사 결과
function InspectionPanel({ client, day }: { client: BackendClient; day: string }) {
  const [stage, setStage] = useState("");
  const [passed, setPassed] = useState<"" | "true" | "false">("");
  const [items, setItems] = useState<BInspection[]>([]);
  const [err, setErr] = useState("");

  useEffect(() => {
    let alive = true;
    client
      .get<{ items: BInspection[] }>("/results", { date: day, stage: stage || null, passed: passed || null })
      .then((r) => {
        if (!alive) return;
        setItems(r.items);
        setErr("");
      })
      .catch((e) => alive && setErr(errText(e)));
    return () => {
      alive = false;
    };
  }, [client, day, stage, passed]);

  const byStage = useMemo(() => {
    const m = new Map<string, { n: number; ok: number }>();
    for (const it of items) {
      const v = m.get(it.stage) ?? { n: 0, ok: 0 };
      v.n += 1;
      v.ok += it.passed ? 1 : 0;
      m.set(it.stage, v);
    }
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [items]);

  return (
    <div className="panel">
      <div className="block-head">
        <h3>
          <ListChecks size={16} /> 검사 결과 ({day})
        </h3>
        <div className="toolbar-group">
          <select value={stage} onChange={(e) => setStage(e.target.value)}>
            <option value="">전체 단계</option>
            {Object.keys(STAGE_NAMES)
              .filter((k) => k !== "A_scan" && !GATE_STAGES.includes(k))
              .map((k) => (
                <option key={k} value={k}>
                  {STAGE_NAMES[k]}
                </option>
              ))}
          </select>
          <select value={passed} onChange={(e) => setPassed(e.target.value as "" | "true" | "false")}>
            <option value="">합격·불합격 모두</option>
            <option value="true">합격</option>
            <option value="false">불합격</option>
          </select>
        </div>
      </div>
      {err && <p className="text-danger">백엔드 응답 없음: {err}</p>}
      {items.length === 0 ? (
        <p className="text-muted">조건에 맞는 검사 결과가 없어요.</p>
      ) : (
        <div className="cr-insp-grid">
          <div>
            <div className="kpi-sub">단계별 합격률 (검사 횟수 기준) · 합격 = 남은 비율 ≤ 기준(%) 또는 남은 결함 0</div>
            <div className="bar-list">
              {byStage.map(([st, v]) => {
                const pct = (v.ok / v.n) * 100;
                return (
                  <div key={st} className="bar-row" title={`${stageName(st)}: 검사 ${v.n}번 중 합격 ${v.ok}번`}>
                    <div className="bar-meta">
                      <span>{stageName(st)}</span>
                      <span className="bar-val">
                        {pct.toFixed(0)}% ({v.ok}/{v.n})
                      </span>
                    </div>
                    <div className="bar-track">
                      <div className="bar-fill" style={{ width: `${pct}%`, backgroundColor: "var(--accent)" }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>시각</th>
                  <th>작업</th>
                  <th>칸</th>
                  <th>단계</th>
                  <th>회차</th>
                  <th>처음</th>
                  <th>남음</th>
                  <th>남은 %</th>
                  <th>기준 %</th>
                  <th>판정</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it) => (
                  <tr key={it.insp_id}>
                    <td className="mono">{it.t.slice(11, 19)}</td>
                    <td className="mono">{it.run_id}</td>
                    <td className="mono">{it.cell_id ?? "-"}</td>
                    <td>{stageName(it.stage)}</td>
                    <td className="mono">{it.attempt}</td>
                    <td className="mono">{it.found_count ?? "-"}</td>
                    <td className="mono">{it.left_count ?? "-"}</td>
                    <td className="mono">{fmtNum(it.left_pct)}</td>
                    <td className="mono">{it.pass_percentage}</td>
                    <td>
                      <span className={`lvl-tag ${it.passed ? "lvl-info" : "lvl-error"}`}>{it.passed ? "✓ 합격" : "✕ 불합격"}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------ 작업 하나의 로봇 기록 (모터 그래프 · 모터 추종이 같이 씀)
const MAX_POINTS = 400;

interface RunFrames {
  frames: BFrame[] | null; // 그래프용으로 솎은 것 (요약 숫자는 백엔드가 전체로 계산)
  err: string;
}

function useRunFrames(client: BackendClient, runId: number | null): RunFrames {
  const [state, setState] = useState<RunFrames>({ frames: null, err: "" });

  useEffect(() => {
    if (runId === null) return;
    let alive = true;
    setState({ frames: null, err: "" });
    client
      .get<{ frames: BFrame[] }>("/robot/history", { run_id: runId, mode: "both", include_motor: true }, 15000)
      .then((h) => {
        if (!alive) return;
        // 점이 너무 많으면 고르게 솎아서 그린다
        const step = Math.max(1, Math.ceil(h.frames.length / MAX_POINTS));
        setState({ frames: h.frames.filter((_, i) => i % step === 0), err: "" });
      })
      .catch((e) => alive && setState({ frames: null, err: errText(e) }));
    return () => {
      alive = false;
    };
  }, [client, runId]);

  return state;
}

// ------------------------------------------------------------ 모터 상태 (작업 하나)
function MotorCharts({ run }: { run: RunFrames }) {
  const { frames, err } = run;
  if (err) return <p className="text-danger">모터 기록을 못 불러왔어요: {err}</p>;
  if (!frames) return <p className="text-muted">모터 기록 불러오는 중…</p>;
  if (!frames.length) return <p className="text-muted">이 작업의 모터 기록이 없어요.</p>;

  const times = frames.map((f) => f.t);
  const perJoint = (key: "temp" | "load") =>
    JOINTS.map((name, j) => ({ name, values: frames.map((f) => f[key]?.[j] ?? null) }));

  return (
    <div className="cr-motor">
      <div className="charts-grid">
        <div>
          <div className="kpi-sub">관절별 온도 (℃)</div>
          <LineChart times={times} series={perJoint("temp")} unit="℃" />
        </div>
        <div>
          <div className="kpi-sub">관절별 부하 (%)</div>
          <LineChart times={times} series={perJoint("load")} unit="%" />
        </div>
      </div>
      <div className="kpi-sub">명령 각도와 실제 각도 비교는 '모터 추종 (각도 기준)' 칸에 있어요.</div>
    </div>
  );
}

// ------------------------------------------------------------ 모터 추종 (각도 기준): 명령 각도 vs 모터 실제 각도 (작업 하나)
type TrackMode = "actual" | "goal" | "both";
const TRACK_MODES: { key: TrackMode; label: string }[] = [
  { key: "actual", label: "실제" },
  { key: "goal", label: "목표" },
  { key: "both", label: "둘 다" },
];
// 색은 계열(목표/실제)에 고정: 모드를 바꿔 한쪽이 빠져도 남은 쪽 색이 안 바뀜
const GOAL_COLOR = SERIES_COLORS[0];
const ACTUAL_COLOR = SERIES_COLORS[1];

const fmtStat = (v: number | null | undefined, d = 2) => (v == null ? "-" : v.toFixed(d));
const toDeg = (rad: number | null | undefined) => (rad == null ? null : Math.round(rad * (18000 / Math.PI)) / 100);

function TrackingPanel({
  runId,
  run,
  summary,
  summaryErr,
}: {
  runId: number;
  run: RunFrames;
  summary: BErrRun | undefined;
  summaryErr: string;
}) {
  const [mode, setMode] = useState<TrackMode>("both");
  const [joint, setJoint] = useState(2);
  const { frames, err } = run;
  const te = summary?.track_err_mm;

  const hasGoal = !!frames?.some((f) => f.goal_joint);
  const hasGoalPen = !!frames?.some((f) => f.goal_pen);
  const penTracks = [];
  if (frames && mode !== "actual" && hasGoalPen)
    penTracks.push({ name: "목표 펜 끝", color: GOAL_COLOR, dash: true, points: frames.map((f) => f.goal_pen ?? null) });
  if (frames && mode !== "goal") penTracks.push({ name: "실제 펜 끝", color: ACTUAL_COLOR, points: frames.map((f) => f.actual_pen ?? null) });
  const times = frames?.map((f) => f.t) ?? [];
  const jointSeries = [];
  if (frames && mode !== "actual")
    jointSeries.push({ name: `목표 ${JOINTS[joint]}`, color: GOAL_COLOR, dash: true, values: frames.map((f) => toDeg(f.goal_joint?.[joint])) });
  if (frames && mode !== "goal")
    jointSeries.push({ name: `실제 ${JOINTS[joint]}`, color: ACTUAL_COLOR, values: frames.map((f) => toDeg(f.actual_joint?.[joint])) });

  return (
    <div className="panel">
      <div className="block-head">
        <h3>
          <Crosshair size={16} /> 모터 추종 (각도 기준) · 작업 {runId}
        </h3>
        <div className="toolbar-group">
          <div className="seg-group" role="group" aria-label="보여줄 값">
            {TRACK_MODES.map((m) => (
              <button key={m.key} type="button" className={`seg-btn ${mode === m.key ? "active" : ""}`} onClick={() => setMode(m.key)}>
                {m.label}
              </button>
            ))}
          </div>
          <select value={joint} onChange={(e) => setJoint(Number(e.target.value))} aria-label="관절">
            {JOINTS.map((n, j) => (
              <option key={n} value={j}>
                {n}
              </option>
            ))}
          </select>
        </div>
      </div>

      {summaryErr && <p className="text-danger">오차 요약을 못 불러왔어요: {summaryErr}</p>}
      <div className="kpi-grid cr-track-kpi">
        <div className="kpi-card">
          <span className="kpi-label">각도 차이 평균</span>
          <strong className="kpi-value">{fmtStat(te?.avg)} mm</strong>
          <span className="kpi-sub">명령 각도와 모터 실제 각도를 펜 끝 위치로 계산해 잰 거리</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">95% (상위 5% 제외)</span>
          <strong className="kpi-value">{fmtStat(te?.p95)} mm</strong>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">최대</span>
          <strong className="kpi-value">{fmtStat(te?.max)} mm</strong>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">목표가 같이 온 표본</span>
          <strong className="kpi-value">
            {summary ? `${summary.with_goal.toLocaleString()} / ${summary.samples.toLocaleString()}` : "-"}
          </strong>
          <span className="kpi-sub">목표는 팔을 움직이는 프로그램이 보낼 때만 있어요</span>
        </div>
      </div>

      {err && <p className="text-danger">로봇 기록을 못 불러왔어요: {err}</p>}
      {!err && !frames && <p className="text-muted">로봇 기록 불러오는 중…</p>}
      {frames && !frames.length && <p className="text-muted">이 작업의 로봇 기록이 없어요.</p>}
      {frames && frames.length > 0 && (
        <>
        <div className="cr-track-grid">
          <div className="cr-motor">
            <div className="kpi-sub">
              펜 끝 궤적 (각도로 계산한 위치 · 태블릿에 그려진 선 아님) · 목표는 점선, 실제는 실선
              {!hasGoalPen && mode !== "actual" && " · 이 작업은 목표 펜 끝 기록이 없어요 (실제만 그림)"}
            </div>
            <PenPathChart times={times} tracks={penTracks} />
          </div>
          <div>
            <div className="kpi-sub">관절별 |목표 − 실제| (°) · 전체 표본 기준</div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>관절</th>
                    <th className="cr-num">평균</th>
                    <th className="cr-num">95%</th>
                    <th className="cr-num">최대</th>
                  </tr>
                </thead>
                <tbody>
                  {JOINTS.map((n, j) => {
                    const st: BErrStat | null | undefined = summary?.joint_err_deg[j];
                    return (
                      <tr key={n} className={`cr-row-click ${j === joint ? "cr-row-sel" : ""}`} onClick={() => setJoint(j)}>
                        <td>{n}</td>
                        <td className="cr-num">{fmtStat(st?.avg)}</td>
                        <td className="cr-num">{fmtStat(st?.p95)}</td>
                        <td className="cr-num">{fmtStat(st?.max)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
        <div className="charts-grid">
          <div>
            <div className="kpi-sub">
              관절 비교: {JOINTS[joint]} (°) · 목표는 점선, 실제는 실선
              {!hasGoal && mode !== "actual" && " · 이 작업은 목표 관절 기록이 없어요"}
            </div>
            <LineChart times={times} series={jointSeries} unit="°" />
          </div>
          <div>
            <div className="kpi-sub">각도 차이 (mm)</div>
            <LineChart times={times} series={[{ name: "각도 차이", color: SERIES_COLORS[2], values: frames.map((f) => f.track_err_mm) }]} unit="mm" />
          </div>
        </div>
        </>
      )}
      <p className="cr-note">
        이 칸은 <strong>모터가 명령 각도까지 돌았는지</strong>를 봐요. 펜을 누를 때 팔이 휘는 것, 기어 유격, 태블릿 위치 어긋남은 여기 안 보여요.
        MLP 보정은 어디로 가라고 할지(명령)만 바꾸고 모터가 명령을 따라가는 실력은 바꾸지 않아서, 보정 효과는 이 칸에 안 보여요 (그리려던 선과 태블릿에 그려진 선을 비교해야 보여요).
        목표 펜 끝 위치는 시뮬레이터가 보내 줄 때만 있어요 (팔이 움직이는 동안). 그래프는 최대 {MAX_POINTS}점으로 솎아서 그리고, 위 숫자는 전체 표본으로 계산해요.
      </p>
    </div>
  );
}

// ------------------------------------------------------------ 작업 사진 (작업 하나)
function PhotoRows({ client, runId }: { client: BackendClient; runId: number }) {
  const [every, setEvery] = useState(false);
  const [items, setItems] = useState<BImage[] | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    let alive = true;
    setItems(null);
    client
      .get<{ items: BImage[] }>("/images", { run_id: runId, latest: every ? "false" : "true" })
      .then((r) => {
        if (!alive) return;
        setItems(r.items);
        setErr("");
      })
      .catch((e) => alive && setErr(errText(e)));
    return () => {
      alive = false;
    };
  }, [client, runId, every]);

  const byStage = useMemo(() => {
    const m = new Map<string, BImage[]>();
    for (const it of items ?? []) m.set(it.stage, [...(m.get(it.stage) ?? []), it]);
    return [...m.entries()]
      .sort(([a], [b]) => a.localeCompare(b)) // 단계 ID 가 숫자로 시작해서 글자 순 = 작업 순
      .map(([st, list]) => [st, list.sort((a, b) => (a.attempt ?? 0) - (b.attempt ?? 0) || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind))] as const);
  }, [items]);

  return (
    <div className="cr-photos">
      <div className="block-head">
        <h3>
          <Camera size={16} /> 작업 사진
        </h3>
        <label className="cr-check">
          <input type="checkbox" checked={every} onChange={(e) => setEvery(e.target.checked)} /> 회차마다 모두 보기
        </label>
      </div>
      {err && <p className="text-danger">사진 목록을 못 불러왔어요: {err}</p>}
      {items && items.length === 0 && <p className="text-muted">이 작업에 저장된 사진이 없어요.</p>}
      {byStage.map(([st, list]) => (
        <div key={st} className="cr-photo-stage">
          <div className="cr-photo-title">{st === "A_scan" ? "환경 인식 (작업 전 스캔)" : stageName(st)}</div>
          <div className="evidence-grid cr-photo-grid">
            {list.map((it) => {
              const cap = `${KIND_NAMES[it.kind] ?? it.kind}${it.attempt ? ` · ${it.attempt}회차` : ""} · ${it.taken_at.slice(11, 19)}`;
              return (
                <figure key={it.image_id} className="evidence-item">
                  <a href={client.imageSrc(it.url)} target="_blank" rel="noreferrer">
                    <img src={client.imageSrc(it.url)} alt={`${stageName(st)} ${cap}`} loading="lazy" />
                  </a>
                  <figcaption>{cap}</figcaption>
                </figure>
              );
            })}
          </div>
        </div>
      ))}
      {items && items.length > 0 && <p className="kpi-sub">사진 {items.length}장 · 누르면 원본이 새 창으로 열려요.</p>}
    </div>
  );
}
