/**
 * 관제 화면 미리보기 (예시 데이터). 실제 기록과 연결되지 않았다.
 * 지우려면: 이 파일 + ../flowControlPreview.css 삭제, TelemetryView.tsx 의 FlowControlPreview 관련 줄 삭제.
 *
 * 한 화면에 답하려는 질문 세 가지
 *   1) 지금 사람이 해야 할 일이 있나?   → 맨 위 큰 띠 (정상 / 확인 필요 / 작업 불가)
 *   2) 지금 어디까지 왔나?             → 왼쪽 흐름도 (지금 칸 깜빡임, 지난 칸 초록) + 4대 공정 막대
 *   3) 이 칸은 어땠나?                 → 흐름도 칸을 누르면 오른쪽에 시도 기록
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, CloudRain, GitBranch, X } from "lucide-react";
import { FLOW_MMD } from "../flow/coatingFlow";
import { buildGridSvg } from "../flow/gridLayout";
import "../flowControlPreview.css";

let mermaidReady: Promise<typeof import("mermaid").default> | null = null;
function loadMermaid() {
  if (!mermaidReady) {
    mermaidReady = import("mermaid").then(({ default: mermaid }) => {
      mermaid.initialize({ startOnLoad: false, securityLevel: "strict" });
      return mermaid;
    });
  }
  return mermaidReady;
}

// ---------------------------------------------------------------- 예시 상황
type ScenarioKey = "normal" | "review" | "env";
type Tone = "ok" | "warn" | "danger";
type Paint = "done" | "current" | "wait" | "review";

const BASE_DONE = ["S", "A", "B1", "B1a", "B2", "B2a", "B3", "B3a", "B4", "B4a", "B5", "B5a", "BE", "B6", "Q1"];

interface Scenario {
  label: string;
  current: string;
  paint: Paint;
  done: string[];
  tone: Tone;
  headline: string;
  sub: string;
  needsAction: boolean;
  envOk: boolean;
  env: string;
  progressPct: number;
  passed: number;
  rework: number;
  eta: string;
  stages: [StageState, StageState, StageState, StageState];
  nowText: string;
  events: { t: string; tone: Tone | "info"; text: string }[];
}
type StageState = "done" | "current" | "blocked" | "todo";

const SCENARIOS: Record<ScenarioKey, Scenario> = {
  normal: {
    label: "정상 진행",
    current: "C1a",
    paint: "current",
    done: [...BASE_DONE, "C1"],
    tone: "ok",
    headline: "지금 할 일 없음 · 자동으로 진행 중",
    sub: "② 청소 · 연마재·분진 제거 작업 중이에요",
    needsAction: false,
    envOk: true,
    env: "습도 64% · 22℃",
    progressPct: 41,
    passed: 6,
    rework: 3,
    eta: "약 38분",
    stages: ["done", "current", "todo", "todo"],
    nowText: "② 청소 · 연마재·분진 제거 (2회차)",
    events: [
      { t: "14:12", tone: "info", text: "분진 제거 2회차 시작 (1회차: 남은 결함 2개, 불합격)" },
      { t: "14:08", tone: "warn", text: "블라스팅 재작업 1회 후 합격 (Sa 2.5)" },
      { t: "13:51", tone: "ok", text: "① 표면처리 전 단계 합격" },
    ],
  },
  review: {
    label: "확인 필요",
    current: "C1",
    paint: "review",
    done: [...BASE_DONE],
    tone: "warn",
    headline: "관리자 확인 필요 1건",
    sub: "분진 제거를 3번 했는데 남은 비율 18% (기준 10% 이하). 어떻게 할지 정해 주세요.",
    needsAction: true,
    envOk: true,
    env: "습도 64% · 22℃",
    progressPct: 40,
    passed: 6,
    rework: 5,
    eta: "답을 기다리는 중",
    stages: ["done", "blocked", "todo", "todo"],
    nowText: "② 청소 · 연마재·분진 판단 (관리자 확인 대기)",
    events: [
      { t: "14:20", tone: "warn", text: "관리자 확인 요청: 분진 3회 작업 후에도 기준 미달" },
      { t: "14:17", tone: "info", text: "분진 제거 3회차 끝 → 남은 비율 18%" },
      { t: "14:08", tone: "ok", text: "블라스팅 합격 (Sa 2.5)" },
    ],
  },
  env: {
    label: "작업 불가",
    current: "D0a",
    paint: "wait",
    done: [...BASE_DONE, "C1", "C1a", "C2", "C2a", "D0"],
    tone: "danger",
    headline: "지금 작업 불가 · 환경 대기",
    sub: "습도 91% (기준 85% 이하). 제습 중이고, 조건이 회복되면 자동으로 이어져요.",
    needsAction: false,
    envOk: false,
    env: "습도 91% · 22℃",
    progressPct: 62,
    passed: 10,
    rework: 4,
    eta: "환경 회복 후 약 22분",
    stages: ["done", "done", "blocked", "todo"],
    nowText: "③ 도장 · 환경 대기 (제습 · 가열)",
    events: [
      { t: "15:02", tone: "danger", text: "도장 환경 조건 불충족: 습도 91% > 85%" },
      { t: "14:58", tone: "ok", text: "② 청소 합격 (염분 38 mg/m²)" },
      { t: "14:40", tone: "info", text: "연마재 잔류 재흡입 1회" },
    ],
  },
};

const STAGE_NAMES = ["① 표면처리", "② 청소", "③ 도장", "④ 검사·후속"];
const STAGE_STATE_TEXT: Record<StageState, string> = { done: "끝남", current: "진행 중", blocked: "멈춤", todo: "대기" };

interface Attempt {
  n: number;
  text: string;
  ok: boolean | null; // null = 진행 중
}
const ATTEMPTS: Record<string, Attempt[]> = {
  B1a: [
    { n: 1, text: "처음 12개 → 남음 3개 (25%)", ok: false },
    { n: 2, text: "처음 3개 → 남음 0개", ok: true },
  ],
  B6: [
    { n: 1, text: "청정도 Sa 2 → 기준 Sa 2.5 미달", ok: false },
    { n: 2, text: "청정도 Sa 2.5 · 조도 52 μm", ok: true },
  ],
  C1a: [
    { n: 1, text: "처음 8개 → 남음 2개 (25%)", ok: false },
    { n: 2, text: "작업 중…", ok: null },
  ],
};
const REVIEW_ATTEMPTS: Attempt[] = [
  { n: 1, text: "처음 8개 → 남음 3개 (38%)", ok: false },
  { n: 2, text: "처음 3개 → 남음 2개 (25%)", ok: false },
  { n: 3, text: "처음 2개 → 남음 2개 (18%)", ok: false },
];

// ---------------------------------------------------------------- 흐름도 칠하기 (FlowChartPanel 과 같은 색)
const PAINT: Record<Paint, { fill: string; stroke: string; width?: string }> = {
  done: { fill: "#12351f", stroke: "#10b981" },
  current: { fill: "#3d200d", stroke: "#fb923c", width: "3.5px" },
  wait: { fill: "#3a1414", stroke: "#ef4444", width: "3.5px" },
  review: { fill: "#3d3008", stroke: "#f59e0b", width: "3.5px" },
};
function paintNode(g: SVGGElement, kind: Paint | null) {
  g.querySelectorAll<SVGElement>("rect, polygon, path, circle").forEach((el) => {
    if (el.closest("g.label")) return;
    for (const prop of ["fill", "stroke", "stroke-width"]) el.style.removeProperty(prop);
    if (!kind) return;
    const c = PAINT[kind];
    el.style.setProperty("fill", c.fill, "important");
    el.style.setProperty("stroke", c.stroke, "important");
    if (c.width) el.style.setProperty("stroke-width", c.width, "important");
  });
}
function nodeMap(svg: SVGSVGElement): Map<string, SVGGElement> {
  const m = new Map<string, SVGGElement>();
  svg.querySelectorAll<SVGGElement>("g.node").forEach((g) => {
    const hit = /flowchart-([A-Za-z0-9_]+)-\d+$/.exec(g.id);
    if (hit) m.set(hit[1], g);
  });
  return m;
}
/** 칸 안 글자: 첫 줄 = 이름, 나머지 = 설명 */
function labelOf(g: SVGGElement | undefined): { title: string; rest: string } {
  if (!g) return { title: "", rest: "" };
  const lines = [...g.querySelectorAll("tspan")].map((t) => (t.textContent ?? "").trim()).filter(Boolean);
  const all = lines.length ? lines : (g.textContent ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
  return { title: all[0] ?? "", rest: all.slice(1).join(" · ") };
}

// ---------------------------------------------------------------- 화면
export function FlowControlPreview({ onClose }: { onClose: () => void }) {
  const [key, setKey] = useState<ScenarioKey>("normal");
  const sc = SCENARIOS[key];
  const boxRef = useRef<HTMLDivElement>(null);
  const nodesRef = useRef<Map<string, SVGGElement>>(new Map());
  const [drawn, setDrawn] = useState(false);
  const [drawErr, setDrawErr] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1); // 1 = 칸 너비에 딱 맞춤
  const [boxW, setBoxW] = useState(0);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBoxW(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let alive = true;
    loadMermaid()
      .then((m) => buildGridSvg(m, FLOW_MMD))
      .then((svg) => {
        if (!alive || !boxRef.current) return;
        boxRef.current.innerHTML = svg;
        const el = boxRef.current.querySelector("svg");
        if (el) nodesRef.current = nodeMap(el);
        nodesRef.current.forEach((g, id) => {
          g.style.cursor = "pointer";
          g.addEventListener("click", () => setPicked(id));
        });
        setDrawn(true);
      })
      .catch((e) => alive && setDrawErr(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, []);

  // 흐름도 크기: 칸 너비에 맞춘 뒤 zoom 배율
  useEffect(() => {
    const svg = boxRef.current?.querySelector("svg");
    if (!svg || !boxW) return;
    svg.style.width = `${Math.max(320, (boxW - 24) * zoom)}px`;
    svg.style.height = "auto";
    svg.style.maxWidth = "none";
  }, [drawn, zoom, boxW]);

  // 상황이 바뀌면 칠한다
  useEffect(() => {
    if (!drawn) return;
    const nodes = nodesRef.current;
    nodes.forEach((g) => {
      g.classList.remove("fc-current");
      paintNode(g, null);
    });
    sc.done.forEach((n) => {
      const g = nodes.get(n);
      if (g) paintNode(g, "done");
    });
    const cur = nodes.get(sc.current);
    if (cur) {
      cur.classList.add("fc-current");
      paintNode(cur, sc.paint);
    }
  }, [drawn, sc]);

  // 지금 칸이 한가운데 오게 스크롤
  useEffect(() => {
    if (!drawn || !boxW) return;
    const cur = nodesRef.current.get(sc.current);
    const box = boxRef.current;
    if (!cur || !box) return;
    const id = window.setTimeout(() => {
      const b = box.getBoundingClientRect();
      const r = cur.getBoundingClientRect();
      box.scrollTo({
        top: box.scrollTop + (r.top - b.top) - b.height / 2 + r.height / 2,
        left: box.scrollLeft + (r.left - b.left) - b.width / 2 + r.width / 2,
        behavior: "smooth",
      });
    }, 60);
    return () => window.clearTimeout(id);
  }, [drawn, sc, zoom, boxW]);

  // 누른 칸 표시
  useEffect(() => {
    nodesRef.current.forEach((g, id) => g.classList.toggle("fp-picked", id === picked));
  }, [picked, drawn]);

  const shown = picked ?? sc.current;
  const label = useMemo(() => labelOf(nodesRef.current.get(shown)), [shown, drawn]);
  const state = shown === sc.current ? (sc.paint === "current" ? "지금 진행 중" : sc.paint === "review" ? "관리자 확인 대기" : "환경 대기") : sc.done.includes(shown) ? "끝남" : "아직 안 함";
  const attempts: Attempt[] =
    key === "review" && (shown === "C1" || shown === "C1a")
      ? REVIEW_ATTEMPTS
      : ATTEMPTS[shown] ?? (sc.done.includes(shown) && !/^[SAM]$/.test(shown) ? [{ n: 1, text: "한 번에 합격", ok: true }] : []);

  const ToneIcon = sc.tone === "ok" ? CheckCircle2 : sc.tone === "warn" ? AlertTriangle : CloudRain;

  return (
    <div className="fp-root">
      <div className="fp-ribbon">
        <span>
          <GitBranch size={14} /> <strong>새 관제 화면 미리보기</strong> · 예시 데이터예요. 실제 기록과 연결되지 않았고, 아무것도 바뀌지 않아요.
        </span>
        <div className="fp-ribbon-right">
          <span className="fp-ribbon-label">예시 상황</span>
          <div className="seg-group">
            {(Object.keys(SCENARIOS) as ScenarioKey[]).map((k) => (
              <button key={k} type="button" className={`seg-btn ${key === k ? "active" : ""}`} onClick={() => setKey(k)}>
                {SCENARIOS[k].label}
              </button>
            ))}
          </div>
          <button type="button" className="btn btn-xs btn-ghost" onClick={onClose}>
            <X size={13} /> 원래 화면으로
          </button>
        </div>
      </div>

      {/* 1) 지금 사람이 할 일이 있나 */}
      <div className={`fp-banner fp-${sc.tone}`} role="status" aria-live="polite">
        <ToneIcon size={28} aria-hidden />
        <div className="fp-banner-text">
          <strong>{sc.headline}</strong>
          <span>{sc.sub}</span>
        </div>
        {sc.needsAction && (
          <div className="fp-actions" title="미리보기라 눌러도 아무 일도 없어요">
            <button type="button" className="btn btn-xs btn-primary" disabled>다시 작업</button>
            <button type="button" className="btn btn-xs btn-accent" disabled>통과 처리</button>
            <button type="button" className="btn btn-xs btn-danger" disabled>이 칸 중단</button>
          </div>
        )}
      </div>

      <div className="fp-grid">
        {/* 2) 지금 어디까지 왔나: 흐름도가 메인 */}
        <div className="panel fp-flow">
          <div className="block-head">
            <h3>
              <GitBranch size={16} /> 작업 흐름도
              <span className="text-muted"> · 작업 3 · S-c40-r04</span>
            </h3>
            <div className="fp-zoom">
              <span className="kpi-sub">칸을 누르면 오른쪽에 자세히 나와요</span>
              <button type="button" className="btn btn-xs btn-ghost" aria-label="축소" onClick={() => setZoom((z) => Math.max(0.8, Math.round((z - 0.2) * 10) / 10))}>−</button>
              <button type="button" className="btn btn-xs btn-ghost" onClick={() => setZoom(1)}>맞춤 {Math.round(zoom * 100)}%</button>
              <button type="button" className="btn btn-xs btn-ghost" aria-label="확대" onClick={() => setZoom((z) => Math.min(2, Math.round((z + 0.2) * 10) / 10))}>+</button>
            </div>
          </div>
          <div className="fp-legend">
            <span><i className="sw cur" /> 지금 칸</span>
            <span><i className="sw done" /> 끝난 칸</span>
            <span><i className="sw todo" /> 아직</span>
            {key === "review" && <span><i className="sw review" /> 확인 대기</span>}
            {key === "env" && <span><i className="sw wait" /> 환경 대기</span>}
          </div>
          {drawErr && <p className="text-danger">흐름도를 못 그렸어요: {drawErr}</p>}
          {!drawn && !drawErr && <p className="text-muted">흐름도 그리는 중…</p>}
          <div ref={boxRef} className="fp-svg" />
        </div>

        {/* 3) 오른쪽 상황판 */}
        <div className="fp-side">
          <div className="panel fp-now">
            <span className="kpi-label">지금 단계</span>
            <strong>{sc.nowText}</strong>
          </div>

          <div className="fp-kpis">
            <div className={`fp-kpi ${sc.envOk ? "" : "fp-danger"}`}>
              <span className="kpi-label">오늘 작업</span>
              <strong>{sc.envOk ? "가능" : "불가"}</strong>
              <span className="kpi-sub">{sc.env}</span>
            </div>
            <div className="fp-kpi">
              <span className="kpi-label">전체 진행률</span>
              <strong>{sc.progressPct}%</strong>
              <span className="kpi-sub">합격 {sc.passed}/16 단계</span>
            </div>
            <div className="fp-kpi">
              <span className="kpi-label">재작업</span>
              <strong>{sc.rework}회</strong>
              <span className="kpi-sub">이 작업에서 누적</span>
            </div>
            <div className="fp-kpi">
              <span className="kpi-label">남은 시간(예상)</span>
              <strong className="fp-kpi-sm">{sc.eta}</strong>
              <span className="kpi-sub">지난 기록 기준</span>
            </div>
          </div>

          <div className="panel">
            <div className="block-head"><h3>4대 공정 한눈에</h3></div>
            <div className="fp-stages">
              {STAGE_NAMES.map((name, i) => (
                <div key={name} className={`fp-stage fp-s-${sc.stages[i]}`}>
                  <div className="fp-stage-bar" />
                  <span className="fp-stage-name">{name}</span>
                  <span className="fp-stage-state">{STAGE_STATE_TEXT[sc.stages[i]]}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="panel">
            <div className="block-head">
              <h3>
                {picked ? "누른 칸" : "지금 칸"} · {label.title || shown}
              </h3>
              <span className={`lvl-tag ${state === "끝남" ? "lvl-info" : state === "아직 안 함" ? "" : "lvl-warning"}`}>{state}</span>
            </div>
            {label.rest && <p className="kpi-sub fp-rest">{label.rest}</p>}
            {attempts.length === 0 ? (
              <p className="text-muted">{state === "아직 안 함" ? "아직 시작하지 않아서 기록이 없어요." : "지금 이 칸에서 기다리는 중이에요. 시도 기록은 작업이 시작되면 여기에 쌓여요."}</p>
            ) : (
              <ul className="fp-attempts">
                {attempts.map((a) => (
                  <li key={a.n}>
                    <span className="fp-n">{a.n}회차</span>
                    <span className="fp-at">{a.text}</span>
                    <span className={`fp-res ${a.ok === null ? "run" : a.ok ? "ok" : "bad"}`}>{a.ok === null ? "진행 중" : a.ok ? "합격" : "불합격"}</span>
                  </li>
                ))}
              </ul>
            )}
            {picked && (
              <button type="button" className="btn btn-xs btn-ghost" onClick={() => setPicked(null)}>
                지금 칸으로 돌아가기
              </button>
            )}
          </div>

          <div className="panel">
            <div className="block-head"><h3>방금 있었던 일</h3></div>
            <ul className="fp-events">
              {sc.events.map((e) => (
                <li key={e.t + e.text}>
                  <span className="mono fp-et">{e.t}</span>
                  <i className={`fp-dot fp-d-${e.tone}`} />
                  <span>{e.text}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
