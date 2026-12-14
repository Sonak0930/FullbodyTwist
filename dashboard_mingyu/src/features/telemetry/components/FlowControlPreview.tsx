/**
 * 관제 화면 미리보기 (예시 데이터). 실제 기록과 연결되지 않았다.
 * 지우려면: 이 파일 + ../flowControlPreview.css 삭제, TelemetryView.tsx 의 FlowControlPreview 관련 줄 삭제.
 *
 * 한 화면에 답하려는 질문 세 가지
 *   1) 지금 무슨 작업이 얼마나 됐나?   → 맨 위 '지금 진행 중' 카드 (작업 이름 · 회차 · 진행률 막대) + 오른쪽 숫자 4개
 *                                      사람이 할 일이 있을 때(확인 필요 / 작업 불가)만 카드가 노랑·빨강 경고로 바뀐다
 *   2) 지금 어디까지 왔나?             → 4대 공정 단계 줄 + 흐름도 (지금 칸 노랑 깜빡임, 끝난 칸 반투명+초록 체크, 남은 칸 회색)
 *   3) 이 칸은 어땠나?                 → 흐름도 칸을 누르면 오른쪽에 시도 기록
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, CloudRain, GitBranch, X } from "lucide-react";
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
type Paint = "done" | "current" | "wait" | "review" | "todo";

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
  /** 맨 위 카드: 지금 작업 */
  task: { stage: string; name: string; detail: string; attempt: number | null; pct: number | null; pctText: string };
  /** 4대 공정 각각 몇 칸 중 몇 칸 지났나 */
  stageDone: [string, string, string, string];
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
    task: {
      stage: "② 청소",
      name: "연마재 및 분진 제거",
      detail: "도구: 진공 흡입 노즐 · 에어 블로 · 경로: 상부→하부 면형 작업",
      attempt: 2,
      pct: 50,
      pctText: "남은 결함 2개 중 1개 제거",
    },
    stageDone: ["13/13", "1/4", "0/4", "0/6"],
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
    task: {
      stage: "② 청소",
      name: "연마재 · 분진 잔류 판단",
      detail: "기준: 분진 등급 ≤ 1 · 3회 작업 후 남은 비율 18% (기준 10% 이하)",
      attempt: 3,
      pct: 82,
      pctText: "결함 82% 제거 · 기준까지 8%p 부족",
    },
    stageDone: ["13/13", "0/4", "0/4", "0/6"],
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
    task: {
      stage: "③ 도장",
      name: "작업 대기 · 제습 / 가열",
      detail: "기준: RH ≤ 85% · 강판 ≥ 이슬점 + 3℃",
      attempt: null,
      pct: null,
      pctText: "습도 91% → 85% 이하가 되면 자동으로 이어져요",
    },
    stageDone: ["13/13", "4/4", "1/4", "0/6"],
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
  pct?: number; // 진행 중일 때 이번 회차가 얼마나 됐나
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
    { n: 2, text: "남은 2개 중 1개 제거", ok: null, pct: 50 },
  ],
};
const REVIEW_ATTEMPTS: Attempt[] = [
  { n: 1, text: "처음 8개 → 남음 3개 (38%)", ok: false },
  { n: 2, text: "처음 3개 → 남음 2개 (25%)", ok: false },
  { n: 3, text: "처음 2개 → 남음 2개 (18%)", ok: false },
];

// ---------------------------------------------------------------- 흐름도 칠하기
// 색은 세 가지만: 지금 = 노랑(깜빡임), 끝남 = 반투명 + 초록 체크, 남음 = 회색 하나로 통일.
// 사람이 봐야 하는 예외(확인 대기 = 주황, 환경 대기 = 빨강)만 따로.
const PAINT: Record<Paint, { fill: string; stroke: string; text: string; width?: string }> = {
  done: { fill: "#12291d", stroke: "#2f7a57", text: "#cfe9dc" },
  current: { fill: "#3a3108", stroke: "#facc15", text: "#fef9c3", width: "3px" },
  wait: { fill: "#3a1414", stroke: "#ef4444", text: "#fee2e2", width: "3px" },
  review: { fill: "#3d200d", stroke: "#fb923c", text: "#ffedd5", width: "3px" },
  todo: { fill: "#111823", stroke: "#4b5a70", text: "#c7d0dc", width: "1.2px" },
};
const SVG_NS = "http://www.w3.org/2000/svg";
function paintNode(g: SVGGElement, kind: Paint | null) {
  g.querySelector(":scope > g.fp-check")?.remove();
  g.classList.toggle("fp-done", kind === "done");
  g.querySelectorAll<SVGElement>("rect, polygon, path, circle").forEach((el) => {
    if (el.closest("g.label")) return;
    for (const prop of ["fill", "stroke", "stroke-width"]) el.style.removeProperty(prop);
    if (!kind) return;
    const c = PAINT[kind];
    el.style.setProperty("fill", c.fill, "important");
    el.style.setProperty("stroke", c.stroke, "important");
    if (c.width) el.style.setProperty("stroke-width", c.width, "important");
  });
  const text = g.querySelector<SVGTextElement>("text");
  if (text) {
    if (kind) text.style.setProperty("fill", PAINT[kind].text);
    else text.style.removeProperty("fill");
  }
  if (kind === "done") addCheck(g);
}
/** 끝난 칸 왼쪽 위에 초록 체크 */
function addCheck(g: SVGGElement) {
  const shape = g.querySelector<SVGGraphicsElement>("rect, polygon");
  if (!shape) return;
  const b = shape.getBBox();
  const diamond = shape.tagName === "polygon";
  // 마름모는 왼쪽 위 빗변 가운데, 네모는 왼쪽 위 모서리
  const x = diamond ? b.x + b.width * 0.25 : b.x + 2;
  const y = diamond ? b.y + b.height * 0.25 : b.y + 2;
  const c = document.createElementNS(SVG_NS, "g");
  c.setAttribute("class", "fp-check");
  c.setAttribute("transform", `translate(${x} ${y})`);
  c.innerHTML =
    '<circle r="9" fill="#10b981" stroke="#0a1018" stroke-width="2"/>' +
    '<path d="M-4 0.2 L-1.2 3 L4.2 -2.6" fill="none" stroke="#04150c" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>';
  g.appendChild(c);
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
    const done = new Set(sc.done);
    nodes.forEach((g, id) => {
      g.classList.toggle("fc-current", id === sc.current);
      paintNode(g, id === sc.current ? sc.paint : done.has(id) ? "done" : "todo");
    });
    // 선: 지나온 길은 흐리게, 지금 칸으로 들어오는 선은 노랑
    boxRef.current?.querySelectorAll<SVGPathElement>("path.flowchart-link").forEach((p) => {
      const from = /LS-([A-Za-z0-9_]+)/.exec(p.getAttribute("class") ?? "")?.[1] ?? "";
      const to = /LE-([A-Za-z0-9_]+)/.exec(p.getAttribute("class") ?? "")?.[1] ?? "";
      p.classList.toggle("fp-edge-done", done.has(from) && done.has(to));
      const now = done.has(from) && to === sc.current;
      p.classList.toggle("fp-edge-now", now);
      if (now) p.style.setProperty("stroke", PAINT[sc.paint].stroke, "important");
      else p.style.removeProperty("stroke");
    });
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
        // 옆으로는 지금 칸이 보일 만큼만 (가운데 맞추면 왼쪽 판단 줄이 잘린다)
        left: r.right > b.right - 16 ? box.scrollLeft + (r.right - b.right) + 24 : r.left < b.left + 16 ? box.scrollLeft + (r.left - b.left) - 24 : box.scrollLeft,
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

  const AlertIcon = sc.tone === "warn" ? AlertTriangle : CloudRain;
  const heroTag = sc.tone === "ok" ? "지금 진행 중" : sc.tone === "warn" ? "관리자 확인 필요" : "작업 멈춤 · 환경 대기";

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

      {/* 1) 지금 무슨 작업이 얼마나 됐나 + 숫자 4개 */}
      <div className={`fp-hero fp-${sc.tone}`} role="status" aria-live="polite">
        <div className="fp-hero-main">
          <span className="fp-hero-tag">
            <i className="fp-live" aria-hidden /> {heroTag} <span className="fp-hero-stage">· {sc.task.stage}</span>
          </span>
          <h2 className="fp-hero-name">
            {sc.task.name}
            {sc.task.attempt != null && <span className="fp-hero-try">{sc.task.attempt}회차</span>}
          </h2>
          <p className="fp-hero-detail">{sc.task.detail}</p>
          <div
            className={`fp-pbar ${sc.task.pct == null ? "fp-pbar-wait" : ""}`}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={sc.task.pct ?? undefined}
          >
            <div style={{ width: `${sc.task.pct ?? 100}%` }} />
          </div>
          <div className="fp-pmeta">
            <span>{sc.task.pctText}</span>
            {sc.task.pct != null && <strong>{sc.task.pct}%</strong>}
          </div>
          {sc.tone !== "ok" && (
            <div className="fp-alert">
              <AlertIcon size={18} aria-hidden />
              <span>{sc.sub}</span>
              {sc.needsAction && (
                <div className="fp-actions" title="미리보기라 눌러도 아무 일도 없어요">
                  <button type="button" className="btn btn-xs btn-primary" disabled>다시 작업</button>
                  <button type="button" className="btn btn-xs btn-accent" disabled>통과 처리</button>
                  <button type="button" className="btn btn-xs btn-danger" disabled>이 칸 중단</button>
                </div>
              )}
            </div>
          )}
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
            <div className="fp-mini-bar"><div style={{ width: `${sc.progressPct}%` }} /></div>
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
      </div>

      {/* 2) 4대 공정: 어디까지 왔나 */}
      <ol className="fp-stepper">
        {STAGE_NAMES.map((name, i) => {
          const st = sc.stages[i];
          return (
            <li key={name} className={`fp-step fp-s-${st}`}>
              <span className="fp-step-dot">{st === "done" ? <Check size={14} strokeWidth={3} /> : i + 1}</span>
              <span className="fp-step-text">
                <strong>{name.slice(2)}</strong>
                <span>
                  {STAGE_STATE_TEXT[st]} · {sc.stageDone[i]}칸
                </span>
              </span>
            </li>
          );
        })}
      </ol>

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
            <span><i className="sw todo" /> 남은 칸</span>
            {key === "review" && <span><i className="sw review" /> 확인 대기</span>}
            {key === "env" && <span><i className="sw wait" /> 환경 대기</span>}
          </div>
          {drawErr && <p className="text-danger">흐름도를 못 그렸어요: {drawErr}</p>}
          {!drawn && !drawErr && <p className="text-muted">흐름도 그리는 중…</p>}
          <div ref={boxRef} className="fp-svg" />
        </div>

        {/* 3) 오른쪽 상황판 */}
        <div className="fp-side">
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
                  <li key={a.n} className={a.ok === null ? "fp-att-run" : ""}>
                    <span className="fp-n">{a.n}회차</span>
                    <span className="fp-at">
                      {a.text}
                      {a.ok === null && a.pct != null && (
                        <span className="fp-att-bar" role="progressbar" aria-valuenow={a.pct} aria-valuemin={0} aria-valuemax={100}>
                          <span style={{ width: `${a.pct}%` }} />
                          <em>{a.pct}%</em>
                        </span>
                      )}
                    </span>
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
