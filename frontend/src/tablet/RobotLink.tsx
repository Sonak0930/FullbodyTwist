// 실물 연결 (frontend/dev_simulator/server/sim_server.py, vite 프록시 /api/robot → 8770). 예전 화면 sim_local/tablet_weld.html 의 동작을 옮긴 것.
//   펜 리더(pen_hid.py) 값 → 공구 효과 · 전체화면/연결 신호 · real_run 실제 접촉 반영 · 캘리브레이션 점 · 펜 위치 맞추기(P)
import { useEffect, useRef, useState } from "react";

export interface RobotLinkProps {
  geo: { scrW: number; scrH: number; ox: number; oy: number };
  /** pen_hid 값이 들어오는 동안 true (브라우저 펜 입력은 무시해야 중복이 없다) */
  hidRef: { current: boolean };
  /** bx·by = 작업 영역 mm, down = 필압이 문턱 이상 */
  onPen: (bx: number, by: number, p: number, down: boolean) => void;
  onPenUp: () => void;
  onClear: () => void;
  onTool: (tool: string) => void;
}

type Pt = [number, number];
interface Meas { target: Pt; meas: Pt; miss: number }
interface Calib {
  t: number; phase?: string; done?: number; n?: number; cur?: number; dz?: number;
  grid?: Pt[]; skip?: number[]; points?: Meas[]; verify?: Meas[]; paths?: Pt[][];
  before?: { mean: number }; after?: { mean: number }; miss_before?: number; miss_after?: number;
}
type Region = { kind?: string; bbox?: number[] };
interface Teach { i: number; msg: string; fitted: boolean }

// 손 보정 + 5개: 작업 영역 안(팔이 닿는 곳)
const TEACH_PTS: Pt[] = [[30, 25], [270, 25], [270, 175], [30, 175], [150, 100]];

const api = async (path: string, body?: unknown) => {
  const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
  return r.json();
};

const isFullscreen = () =>
  !!document.fullscreenElement || (Math.abs(innerWidth - screen.width) <= 1 && Math.abs(innerHeight - screen.height) <= 1);

export function RobotLink(props: RobotLinkProps) {
  const p = useRef(props);
  p.current = props;
  const [calib, setCalib] = useState<Calib | null>(null);
  const [tip, setTip] = useState<{ bx: number; by: number } | null>(null);
  const [run, setRun] = useState<{ id: string; on: boolean } | null>(null);
  const [regions, setRegions] = useState<Region[]>([]);
  const [teach, setTeach] = useState<Teach | null>(null);
  const teachRef = useRef<Teach | null>(null);
  const busyRef = useRef(false);

  const putTeach = (t: Teach | null) => { teachRef.current = t; setTeach(t); };

  async function teachTap() {
    const t = teachRef.current;
    if (!t || busyRef.current || t.i >= TEACH_PTS.length) return;
    busyRef.current = true;
    try {
      const r = await api("/api/robot/teach", { op: "add", target: TEACH_PTS[t.i] });
      if (!r.ok) return putTeach({ ...t, msg: `못 찍었어요: ${r.error || ""}` });
      const i = t.i + 1;
      if (i < TEACH_PTS.length) return putTeach({ ...t, i, msg: `${i}/5 찍었어요. 다음 + 에 펜 끝을 대세요.` });
      const f = await api("/api/robot/teach", { op: "fit" });
      putTeach({
        i, fitted: !!f.ok,
        msg: f.ok
          ? `팔 계산 ↔ + 차이 평균 ${f.before[0]} → ${f.after[0]} mm (최대 ${f.before[1]} → ${f.after[1]}). 실물 팔로 찍었으면 A = 로봇 보정 적용, P = 닫기`
          : `로봇 보정 계산 실패: ${f.error || ""}`,
      });
    } catch {
      putTeach({ ...t, msg: "서버 응답이 없어요" });
    } finally {
      busyRef.current = false;
    }
  }

  useEffect(() => {
    const onKey = async (e: KeyboardEvent) => {
      const k = e.key.toLowerCase(), t = teachRef.current;
      if (k === "p") {
        if (t) { putTeach(null); api("/api/robot/teach", { op: "stop" }).catch(() => {}); }
        else {
          p.current.onPenUp();
          await api("/api/robot/teach", { op: "start" }).catch(() => {});
          putTeach({ i: 0, fitted: false, msg: "빨간 + 한가운데에 펜 끝을 대세요 (스페이스 = 지금 자리로 찍기, P = 취소)" });
        }
      } else if (t && (k === " " || k === "enter")) { e.preventDefault(); teachTap(); }
      else if (t?.fitted && k === "a") {
        const r = await api("/api/robot/teach", { op: "fit", apply: true });
        putTeach({ ...t, fitted: false, msg: r.ok && r.applied ? `로봇 보정 적용함 (joint_map.json, 이전 것은 .bak) · 평균 ${r.after[0]} mm` : `적용 못 함: ${r.error || ""}` });
      } else if (k === "f") {
        if (document.fullscreenElement) document.exitFullscreen();
        else document.documentElement.requestFullscreen().catch(() => {});
      }
    };
    window.addEventListener("keydown", onKey);

    // 살아 있음 + 전체화면 여부 (real_run·calibrate 가 시작 전에 확인)
    const beat = () => {
      api("/api/robot/tablet_alive", { fs: isFullscreen(), w: innerWidth, h: innerHeight, sw: screen.width, sh: screen.height }).catch(() => {});
    };
    beat();
    const beatId = window.setInterval(beat, 2000);

    let alive = true, timer = 0, seq: number | null = null, down = false, th = 0.02;
    let ext: string | null = null, extRun = false, clearId = 0, runId = "", ver: number | null = null, verAt = 0;
    let calibCut = 0, lastDone = 0, calibKey = "", mark: number | null = null;
    let clearSig: unknown;
    let first = true;

    const feed = (bx: number, by: number, pr: number) => {
      const isDown = pr >= th;
      if (teachRef.current) { if (isDown && !down) teachTap(); }
      else p.current.onPen(bx, by, pr, isDown);
      down = isDown;
    };
    const lift = () => { down = false; p.current.onPenUp(); };

    const tick = async () => {
      try {
        const s = await api("/api/robot/state");
        if (!alive) return;

        // 1) 펜
        const pen = s.pen;
        const fresh = pen && (pen.src === "hid" || pen.src === "supervisor") && Date.now() / 1000 - (pen.ts || 0) < 2;
        if (!fresh) {
          if (p.current.hidRef.current) { p.current.hidRef.current = false; lift(); }
          seq = pen?.seq ?? seq;
        } else {
          p.current.hidRef.current = true;
          if (seq === null || pen.seq < seq) seq = pen.seq ?? 0;       // 처음 열었거나 리더를 다시 켬
          for (const [sq, bx, by, pr] of (pen.trail ?? []) as number[][]) {
            if (sq > seq!) { seq = sq; feed(bx, by, pr); }
          }
          if (pen.state === "out" && down) lift();
        }

        // 2) 설정 (시뮬레이터의 '지우기'·접촉 문턱)
        const set = s.tab_set ?? {};
        if (typeof set.th === "number") th = set.th;
        if (!first && set.clear !== clearSig) p.current.onClear();
        clearSig = set.clear;

        // 3) real_run 실제 접촉 반영: 새 실행이면 화면을 비우고 시나리오 영역을 표시, 펜이 닿은 곳에만 효과가 남는다
        const tm = s.tablet_mode;
        if (tm?.run && tm.run !== runId) {
          runId = tm.run; ver = null; extRun = true;
          window.clearTimeout(clearId);
          p.current.onClear();
          setRun({ id: tm.run, on: true });
        } else if (!tm && runId) {
          setRun({ id: runId, on: false });
          runId = "";
        }
        if (runId && Date.now() - verAt > 400) {
          verAt = Date.now();
          const t = await api("/api/tablet_state");
          if (t.ok && t.ver !== ver) {
            ver = t.ver;
            setRegions(Object.values((t.surface ?? {}) as Record<string, Region>));
            if (t.tool) p.current.onTool(t.tool);
          }
        }

        // 4) 실험(calibrate·dot_center 등)이 끝나면 잠시 뒤 지움. real_run 결과는 남겨 둔다
        if (ext && !s.external && !extRun) {
          clearId = window.setTimeout(() => {
            p.current.onClear();
            calibCut = lastDone;
            setCalib(null); setTip(null); calibKey = "";
          }, ["잔차학습", "도구 점"].includes(s.calib?.phase) ? 60000 : 5000);
        }
        if (s.external && !ext) { window.clearTimeout(clearId); extRun = !!tm; }
        ext = s.external;

        // 5) 캘리브레이션 표시
        const c: Calib | null = s.calib && s.calib.t > calibCut && Date.now() / 1000 - s.calib.t < 90 ? s.calib : null;
        lastDone = s.calib?.t ?? lastDone;
        const tp = c && s.last?.tip ? s.last.tip : null;
        const key = JSON.stringify([c, tp]);
        if (key !== calibKey) { calibKey = key; setCalib(c); setTip(tp); }

        // 6) 시뮬레이터 창의 Enter = 지금 자리로 찍기
        if (teachRef.current && s.teach) {
          if (mark !== null && s.teach.mark > mark) teachTap();
          mark = s.teach.mark;
        } else mark = null;
        first = false;
      } catch {
        if (p.current.hidRef.current) { p.current.hidRef.current = false; lift(); }
      }
      if (alive) timer = window.setTimeout(tick, 16);
    };
    tick();

    return () => {
      alive = false;
      window.clearTimeout(timer);
      window.clearTimeout(clearId);
      window.clearInterval(beatId);
      window.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { geo } = props;
  const txt = (x: number, y: number, s: string, color: string, size = 3) => (
    <text x={x} y={y} fill={color} fontSize={size} textAnchor="middle" dominantBaseline="middle" stroke="rgba(255,255,255,.9)" strokeWidth={size / 4} paintOrder="stroke">{s}</text>
  );
  const measured = new Map<string, Meas>();
  for (const m of [...(calib?.points ?? []), ...(calib?.verify ?? [])]) measured.set(m.target.join(), m);
  let line = calib ? `캘리브레이션 · ${calib.phase ?? ""} · 점 ${calib.done ?? 0}/${calib.n ?? 0}` : "";
  if (calib?.before && calib.after) line += ` · 계산↔태블릿 ${calib.before.mean} → ${calib.after.mean} mm`;
  if (calib?.miss_before != null && calib.miss_after != null) line += ` · 빗나감 ${calib.miss_before} → ${calib.miss_after} mm`;
  const cur = calib?.cur != null ? calib.grid?.[calib.cur] : undefined;

  return (
    <svg
      viewBox={`${-geo.ox} ${-geo.oy} ${geo.scrW} ${geo.scrH}`}
      preserveAspectRatio="none"
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", zIndex: 50, pointerEvents: teach ? "auto" : "none" }}
      onPointerDown={(e) => { if (e.pointerType !== "pen") teachTap(); /* 펜은 pen_hid 값으로 찍는다 */ }}
    >
      {run && regions.map((r, i) => r.bbox && (
        <g key={i}>
          <rect x={r.bbox[0]} y={r.bbox[1]} width={r.bbox[2] - r.bbox[0]} height={r.bbox[3] - r.bbox[1]} fill="none" stroke="#f59e0b" strokeWidth={0.6} strokeDasharray="3 1.5" />
          {txt((r.bbox[0] + r.bbox[2]) / 2, r.bbox[1] - 3, r.kind ?? "", "#b45309")}
        </g>
      ))}
      {run && txt(150, -6, run.on ? `실물 실행 ${run.id}: 실제 접촉 반영 중` : `실물 실행 ${run.id} 끝: 지금 화면이 실제로 닿은 결과`, "#b91c1c", 4)}

      {calib && (
        <g>
          {calib.paths?.map((L, i) => <polyline key={i} points={L.join(" ")} fill="none" stroke="rgba(220,38,38,.75)" strokeWidth={0.6} />)}
          {calib.grid?.map(([x, y], i) => {
            const d = measured.get([x, y].join());
            if (calib.skip?.includes(i) && !d) return <g key={i}>{txt(x, y, "✕ 못 닿음", "#78716c")}</g>;
            return (
              <g key={i}>
                <circle cx={x} cy={y} r={3} fill="none" stroke="#dc2626" strokeWidth={0.6} />
                <circle cx={x} cy={y} r={1.3} fill="#dc2626" />
                {txt(x, y - 5.5, String(i + 1), "#57534e")}
                {d && <>
                  <line x1={x} y1={y} x2={d.meas[0]} y2={d.meas[1]} stroke="#111" strokeWidth={0.4} />
                  <circle cx={d.meas[0]} cy={d.meas[1]} r={1.1} fill="#111" />
                  {txt(x, y + 6, `${d.miss.toFixed(1)} mm`, "#b91c1c")}
                </>}
              </g>
            );
          })}
          {cur && <circle cx={cur[0]} cy={cur[1]} r={5} fill="none" stroke="#2563eb" strokeWidth={1} />}
          {cur && calib.dz != null && txt(cur[0], cur[1] + 9.5, `높이 ${calib.dz.toFixed(1)} mm`, "#1d4ed8")}
          {tip && <path d={`M${tip.bx - 4} ${tip.by}h8M${tip.bx} ${tip.by - 4}v8`} stroke="#ea580c" strokeWidth={0.6} />}
          {txt(150, 6, line, "#1c1917", 3.4)}
        </g>
      )}

      {teach && (
        <g>
          <rect x={-geo.ox} y={-geo.oy} width={geo.scrW} height={geo.scrH} fill="rgba(255,255,255,.65)" />
          {TEACH_PTS.map(([x, y], n) => (
            <g key={n} stroke={n === teach.i ? "#dc2626" : n < teach.i ? "#16a34a" : "#a8a29e"} strokeWidth={n === teach.i ? 0.6 : 0.4} fill="none">
              <path d={`M${x - 8} ${y}h16M${x} ${y - 8}v16`} />
              {n === teach.i && <circle cx={x} cy={y} r={3} />}
            </g>
          ))}
          {txt(150, 130, "펜 위치 맞추기", "#1c1917", 6)}
          {txt(150, 140, teach.msg, "#1c1917", 4)}
        </g>
      )}
    </svg>
  );
}
