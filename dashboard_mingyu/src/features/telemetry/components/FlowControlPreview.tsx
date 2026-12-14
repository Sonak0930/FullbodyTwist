/**
 * 관제 화면 미리보기 (예시 데이터). 실제 기록과 연결되지 않았다.
 * 지우려면: 이 파일 + ../flowControlPreview.css 삭제, TelemetryView.tsx 의 FlowControlPreview 관련 줄 삭제.
 *
 * 한 화면에 답하려는 질문
 *   1) 전체가 어디까지 왔고 언제 끝나나? → 맨 위 카드: 전체 진행률(크게) + 4대 공정을 합친 막대 + 오른쪽 끝 완료 예상 시각
 *   2) 지금 무슨 작업을 얼마나 했나?     → 같은 카드 아래쪽: 지금 작업 이름 · 회차 · 작은 진행률 막대
 *   3) 흐름에서 어디인가?               → 흐름도 (지금 칸 노랑 깜빡임, 끝난 칸 반투명 + 네모 작업 칸만 초록 체크, 남은 칸 회색)
 *   4) 이 칸은 왜 다시 하나?            → 시도 기록: 회차마다 누적 제거율 막대 + 합격 기준선(90%)
 *   5) 다음엔 뭘 하고 몇 시쯤인가?       → 다음 순서 (칸마다 예상 시간 · 예상 시각)
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, CloudRain, Clock3, GitBranch, X } from "lucide-react";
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

// ---------------------------------------------------------------- 공정 (백엔드 16단계를 4대 공정으로 묶음)
const STAGES = [
  { name: "표면처리", cells: 8 }, // B1~B5, BE, B6, Q1
  { name: "청소", cells: 2 }, // C1, C2
  { name: "도장", cells: 2 }, // D0, D1
  { name: "검사·후속", cells: 4 }, // E1~E4
] as const;
const TOTAL_CELLS = STAGES.reduce((a, s) => a + s.cells, 0);
/** 합격 기준: 결함을 처음 개수의 90% 이상 제거 (= 남은 결함 10% 이하) */
const PASS_RATE = 90;

// ---------------------------------------------------------------- 예시 상황
type ScenarioKey = "normal" | "review" | "env";
type Tone = "ok" | "warn" | "danger";
type Paint = "done" | "current" | "wait" | "review" | "todo";

const BASE_DONE = ["S", "A", "B1", "B1a", "B2", "B2a", "B3", "B3a", "B4", "B4a", "B5", "B5a", "BE", "B6", "Q1"];

interface Attempt {
  n: number;
  /** 결함 개수로 판정하는 칸: 처음 개수(1회차 시작) · 이번 회차 시작 · 끝(진행 중이면 지금) */
  base?: number;
  before?: number;
  after?: number;
  /** 개수로 못 세는 칸(블라스팅 등)은 글로만 */
  text?: string;
  ok: boolean | null; // null = 진행 중
}

interface NextStep {
  name: string;
  min: number;
  maybe?: boolean; // 판정에 따라 건너뛸 수 있는 칸
}

interface Scenario {
  label: string;
  current: string;
  paint: Paint;
  done: string[];
  tone: Tone;
  sub: string;
  needsAction: boolean;
  envOk: boolean;
  env: string;
  /** 4대 공정 각각 얼마나 했나 (0~1). 전체 진행률은 이걸 칸 수로 가중해서 계산 */
  stageFrac: [number, number, number, number];
  curStage: number;
  rework: number;
  elapsedMin: number;
  /** 남은 시간(분). null = 사람 답 / 환경 회복을 기다려서 모름 */
  etaMin: number | null;
  etaNote: string;
  task: { name: string; detail: string; attempt: number | null; pct: number | null; pctText: string };
  next: NextStep[];
}

const SCENARIOS: Record<ScenarioKey, Scenario> = {
  normal: {
    label: "정상 진행",
    current: "C1a",
    paint: "current",
    done: [...BASE_DONE, "C1"],
    tone: "ok",
    sub: "",
    needsAction: false,
    envOk: true,
    env: "습도 64% · 22℃",
    stageFrac: [1, 0.25, 0, 0],
    curStage: 1,
    rework: 3,
    elapsedMin: 52,
    etaMin: 38,
    etaNote: "지난 기록 기준",
    task: {
      name: "연마재 및 분진 제거",
      detail: "도구: 진공 흡입 노즐 · 에어 블로 · 경로: 상부→하부 면형 작업",
      attempt: 2,
      pct: 50,
      pctText: "이번 회차: 남은 결함 2개 중 1개 제거",
    },
    next: [
      { name: "연마재·분진 재검사", min: 3 },
      { name: "유분·염분 오염 판단", min: 2 },
      { name: "표면 오염물 제거", min: 6, maybe: true },
      { name: "도장 환경 확인", min: 1 },
      { name: "층별 도장 (4층)", min: 20 },
      { name: "검사 및 후속 조치", min: 6 },
    ],
  },
  review: {
    label: "확인 필요",
    current: "C1",
    paint: "review",
    done: [...BASE_DONE],
    tone: "warn",
    sub: "분진 제거를 3번 했는데 제거율 82% (기준 90% 이상). 어떻게 할지 정해 주세요.",
    needsAction: true,
    envOk: true,
    env: "습도 64% · 22℃",
    stageFrac: [1, 0.2, 0, 0],
    curStage: 1,
    rework: 5,
    elapsedMin: 61,
    etaMin: null,
    etaNote: "관리자 답을 기다리는 중",
    task: {
      name: "연마재 · 분진 잔류 판단",
      detail: "기준: 결함 90% 이상 제거 (분진 등급 ≤ 1)",
      attempt: 3,
      pct: 82,
      pctText: "누적 제거율 82% · 기준 90%까지 8%p 부족",
    },
    next: [
      { name: "관리자 판단", min: 0 },
      { name: "유분·염분 오염 판단", min: 2 },
      { name: "도장 환경 확인", min: 1 },
      { name: "층별 도장 (4층)", min: 20 },
      { name: "검사 및 후속 조치", min: 6 },
    ],
  },
  env: {
    label: "작업 불가",
    current: "D0a",
    paint: "wait",
    done: [...BASE_DONE, "C1", "C1a", "C2", "C2a", "D0"],
    tone: "danger",
    sub: "습도 91% (기준 85% 이하). 제습 중이고, 조건이 회복되면 자동으로 이어져요.",
    needsAction: false,
    envOk: false,
    env: "습도 91% · 22℃",
    stageFrac: [1, 1, 0, 0],
    curStage: 2,
    rework: 4,
    elapsedMin: 74,
    etaMin: null,
    etaNote: "환경 회복 후 약 26분",
    task: {
      name: "작업 대기 · 제습 / 가열",
      detail: "기준: RH ≤ 85% · 강판 ≥ 이슬점 + 3℃",
      attempt: null,
      pct: null,
      pctText: "습도 91% → 85% 이하가 되면 자동으로 이어져요",
    },
    next: [
      { name: "도장 환경 재확인", min: 0 },
      { name: "층별 도장 (4층)", min: 20 },
      { name: "검사 및 후속 조치", min: 6 },
    ],
  },
};

const ATTEMPTS: Record<string, Attempt[]> = {
  B1a: [
    { n: 1, base: 12, before: 12, after: 3, ok: false },
    { n: 2, base: 12, before: 3, after: 0, ok: true },
  ],
  B6: [
    { n: 1, text: "청정도 Sa 2 → 기준 Sa 2.5 미달", ok: false },
    { n: 2, text: "청정도 Sa 2.5 · 조도 52 μm", ok: true },
  ],
  C1a: [
    { n: 1, base: 8, before: 8, after: 2, ok: false },
    { n: 2, base: 8, before: 2, after: 1, ok: null },
  ],
};
const REVIEW_ATTEMPTS: Attempt[] = [
  { n: 1, base: 11, before: 11, after: 5, ok: false },
  { n: 2, base: 11, before: 5, after: 3, ok: false },
  { n: 3, base: 11, before: 3, after: 2, ok: false },
];

const overallPct = (f: Scenario["stageFrac"]) => Math.round((STAGES.reduce((a, s, i) => a + s.cells * f[i], 0) / TOTAL_CELLS) * 100);
const passedCells = (f: Scenario["stageFrac"]) => STAGES.reduce((a, s, i) => a + Math.floor(s.cells * f[i]), 0);
const clock = (d: Date) => d.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
const addMin = (d: Date, m: number) => new Date(d.getTime() + m * 60000);
const dur = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m}분`);

// ---------------------------------------------------------------- 흐름도 칠하기
// 색은 세 가지만: 지금 = 노랑(깜빡임), 끝남 = 반투명(네모 작업 칸은 초록 체크), 남음 = 회색 하나로 통일.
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
/** 실제로 수행한 네모 작업 칸 왼쪽 위에만 초록 체크 (마름모 판단 칸, 둥근 시작·끝 칸은 없음) */
function addCheck(g: SVGGElement) {
  const shape = g.querySelector<SVGRectElement>(":scope > rect");
  if (!shape) return; // 마름모(polygon)
  const b = shape.getBBox();
  if (Number(shape.getAttribute("rx")) >= b.height / 2 - 1) return; // 둥근 시작·끝 칸
  const c = document.createElementNS(SVG_NS, "g");
  c.setAttribute("class", "fp-check");
  c.setAttribute("transform", `translate(${b.x + 2} ${b.y + 2})`);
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

// ---------------------------------------------------------------- 시도 한 줄: 누적 제거율 막대 + 합격 기준선
function AttemptRow({ a }: { a: Attempt }) {
  const res = <span className={`fp-res ${a.ok === null ? "run" : a.ok ? "ok" : "bad"}`}>{a.ok === null ? "진행 중" : a.ok ? "합격" : "불합격"}</span>;
  if (a.base == null || a.before == null || a.after == null) {
    return (
      <li className={a.ok === null ? "fp-att-run" : ""}>
        <span className="fp-n">{a.n}회차</span>
        <span className="fp-at">{a.text}</span>
        {res}
      </li>
    );
  }
  const rate = Math.round(((a.base - a.after) / a.base) * 100);
  const gap = PASS_RATE - rate;
  const tone = a.ok === null ? "run" : a.ok ? "ok" : "bad";
  const tip =
    `처음 결함 ${a.base}개 중 지금까지 ${a.base - a.after}개 제거 → 누적 제거율 ${rate}%\n` +
    `이번 회차: ${a.before}개 중 ${a.before - a.after}개 제거\n` +
    `합격 기준: 처음 개수의 ${PASS_RATE}% 이상 제거 (남은 결함 ${100 - PASS_RATE}% 이하)`;
  return (
    <li className={`fp-att ${a.ok === null ? "fp-att-run" : ""}`} title={tip}>
      <span className="fp-n">{a.n}회차</span>
      <span className="fp-at">
        <span className="fp-att-line">
          <strong className={tone}>{rate}% 제거</strong>
          <span className="fp-att-why">
            {a.ok === null ? (gap > 0 ? `작업 중 · 합격선까지 ${gap}%p` : "작업 중 · 합격선 넘음") : a.ok ? `합격선 ${PASS_RATE}% 넘음` : `합격선 ${PASS_RATE}%에 ${gap}%p 모자람`}
          </span>
          <span className="fp-att-count">
            결함 {a.before}→{a.after}개
          </span>
        </span>
        <span className={`fp-rate ${tone}`}>
          <span className="fp-rate-fill" style={{ width: `${rate}%` }} />
          <span className="fp-rate-pass" style={{ left: `${PASS_RATE}%` }} />
        </span>
      </span>
      {res}
    </li>
  );
}

// ---------------------------------------------------------------- 화면
export function FlowControlPreview({ onClose }: { onClose: () => void }) {
  const [key, setKey] = useState<ScenarioKey>("normal");
  const sc = SCENARIOS[key];
  const boxRef = useRef<HTMLDivElement>(null);
  const nodesRef = useRef<Map<string, SVGGElement>>(new Map());
  const firstFocus = useRef(true);
  const [drawn, setDrawn] = useState(false);
  const [drawErr, setDrawErr] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1); // 1 = 칸 너비에 딱 맞춤
  const [boxW, setBoxW] = useState(0);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30000);
    return () => window.clearInterval(id);
  }, []);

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
    // 선: 지나온 길은 흐리게, 지금 칸으로 들어오는 선은 지금 칸 색
    boxRef.current?.querySelectorAll<SVGPathElement>("path.flowchart-link").forEach((p) => {
      const from = /LS-([A-Za-z0-9_]+)/.exec(p.getAttribute("class") ?? "")?.[1] ?? "";
      const to = /LE-([A-Za-z0-9_]+)/.exec(p.getAttribute("class") ?? "")?.[1] ?? "";
      p.classList.toggle("fp-edge-done", done.has(from) && done.has(to));
      const into = done.has(from) && to === sc.current;
      p.classList.toggle("fp-edge-now", into);
      if (into) p.style.setProperty("stroke", PAINT[sc.paint].stroke, "important");
      else p.style.removeProperty("stroke");
    });
  }, [drawn, sc]);

  // 지금 칸이 보이게 흐름도를 내린다. 첫 화면(새로고침 포함)에서는 바로, 그 뒤 상황을 바꿀 땐 부드럽게.
  // 흐름도 칸 아래쪽이 화면 밖에 걸쳐 있을 수 있어서, '화면에 실제로 보이는 부분'의 가운데에 맞춘다.
  useEffect(() => {
    if (!drawn || !boxW) return;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        const cur = nodesRef.current.get(sc.current);
        const box = boxRef.current;
        if (!cur || !box) return;
        const b = box.getBoundingClientRect();
        const r = cur.getBoundingClientRect();
        const visTop = Math.max(b.top, 0);
        const visBottom = Math.min(b.bottom, window.innerHeight);
        const target = visBottom - visTop > 160 ? (visTop + visBottom) / 2 : b.top + b.height / 2;
        box.scrollTo({
          top: box.scrollTop + (r.top + r.height / 2) - target,
          // 옆으로는 지금 칸이 보일 만큼만 (가운데 맞추면 왼쪽 판단 줄이 잘린다)
          left: r.right > b.right - 16 ? box.scrollLeft + (r.right - b.right) + 24 : r.left < b.left + 16 ? box.scrollLeft + (r.left - b.left) - 24 : box.scrollLeft,
          behavior: firstFocus.current ? "auto" : "smooth",
        });
        firstFocus.current = false;
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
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
  const showsRate = attempts.some((a) => a.base != null);

  const pct = overallPct(sc.stageFrac);
  const passed = passedCells(sc.stageFrac);
  const finishAt = sc.etaMin != null ? addMin(now, sc.etaMin) : null;
  const startedAt = addMin(now, -sc.elapsedMin);
  const AlertIcon = sc.tone === "warn" ? AlertTriangle : CloudRain;
  const heroTag = sc.tone === "ok" ? "지금 진행 중" : sc.tone === "warn" ? "관리자 확인 필요" : "작업 멈춤 · 환경 대기";

  // 다음 순서: 칸마다 예상 시작 시각 (멈춘 상황이면 시각을 모름)
  let acc = 0;
  const nextRows = sc.next.map((s) => {
    const at = sc.etaMin != null ? addMin(now, acc) : null;
    acc += s.min;
    return { ...s, at };
  });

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

      {/* 1) 전체 진행 + 완료 예상 */}
      <div className={`fp-hero fp-${sc.tone}`} role="status" aria-live="polite">
        <div className="fp-hero-main">
          <span className="fp-hero-tag">
            <i className="fp-live" aria-hidden /> {heroTag}
            <span className="fp-hero-stage">
              · 작업 3 · S-c40-r04 · 시작 {clock(startedAt)} ({dur(sc.elapsedMin)} 지남)
            </span>
          </span>

          <div className="fp-overall">
            <strong className="fp-overall-pct">
              {pct}
              <small>%</small>
            </strong>
            <span className="fp-overall-label">
              전체 진행률
              <em>
                {passed}/{TOTAL_CELLS} 단계 합격
              </em>
            </span>
          </div>

          {/* 4대 공정을 합친 막대: 칸 수만큼 너비, 끝난 만큼 채움 */}
          <div className="fp-seg" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="전체 진행률">
            {STAGES.map((s, i) => {
              const f = sc.stageFrac[i];
              const st = f >= 1 ? "done" : i === sc.curStage ? (sc.tone === "ok" ? "current" : "blocked") : "todo";
              return (
                <div key={s.name} className={`fp-seg-part fp-s-${st}`} style={{ flexGrow: s.cells }}>
                  <div className="fp-seg-track">
                    <div className="fp-seg-fill" style={{ width: `${Math.round(f * 100)}%` }} />
                    {st !== "done" && st !== "todo" && <i className="fp-seg-here" style={{ left: `${Math.round(f * 100)}%` }} />}
                  </div>
                  <span className="fp-seg-label">
                    {st === "done" ? <Check size={13} strokeWidth={3} /> : <b>{i + 1}</b>}
                    {s.name}
                    <em>{st === "done" ? "끝남" : st === "todo" ? "대기" : st === "current" ? `진행 중 ${Math.round(f * 100)}%` : "멈춤"}</em>
                  </span>
                </div>
              );
            })}
          </div>

          {/* 2) 지금 작업 (작게) */}
          <div className="fp-task">
            <div className="fp-task-head">
              <span className="fp-task-k">지금 작업</span>
              <strong>{sc.task.name}</strong>
              {sc.task.attempt != null && <span className="fp-hero-try">{sc.task.attempt}회차</span>}
              <span className="fp-task-detail">{sc.task.detail}</span>
            </div>
            <div className="fp-task-bar">
              <div className={`fp-pbar ${sc.task.pct == null ? "fp-pbar-wait" : ""}`}>
                <div style={{ width: `${sc.task.pct ?? 100}%` }} />
              </div>
              <span className="fp-task-pct">{sc.task.pct != null ? `${sc.task.pct}%` : "—"}</span>
            </div>
            <span className="fp-task-text">{sc.task.pctText}</span>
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

        {/* 카드 오른쪽 끝: 끝나는 시각 */}
        <div className="fp-finish">
          <span className="fp-finish-k">
            <Clock3 size={14} /> 완료 예상
          </span>
          <strong className="fp-finish-at">{finishAt ? clock(finishAt) : "미정"}</strong>
          <span className="fp-finish-left">{sc.etaMin != null ? `${dur(sc.etaMin)} 남음` : sc.etaNote}</span>
          {sc.etaMin != null && <span className="fp-finish-note">{sc.etaNote} · 재작업이 생기면 늘어나요</span>}
        </div>
      </div>

      {/* 보조 숫자 */}
      <div className="fp-kpis">
        <div className={`fp-kpi ${sc.envOk ? "" : "fp-danger"}`}>
          <span className="kpi-label">오늘 작업</span>
          <strong>{sc.envOk ? "가능" : "불가"}</strong>
          <span className="kpi-sub">{sc.env}</span>
        </div>
        <div className="fp-kpi">
          <span className="kpi-label">재작업</span>
          <strong>{sc.rework}회</strong>
          <span className="kpi-sub">이 작업에서 누적</span>
        </div>
        <div className={`fp-kpi ${sc.needsAction ? "fp-warnbox" : ""}`}>
          <span className="kpi-label">관리자 확인 대기</span>
          <strong>{sc.needsAction ? "1건" : "없음"}</strong>
          <span className="kpi-sub">{sc.needsAction ? "4분째 기다리는 중" : "사람이 할 일 없음"}</span>
        </div>
        <div className="fp-kpi">
          <span className="kpi-label">걸린 시간</span>
          <strong>{dur(sc.elapsedMin)}</strong>
          <span className="kpi-sub">비슷한 칸 평균 1시간 25분</span>
        </div>
      </div>

      <div className="fp-grid">
        {/* 3) 흐름도 */}
        <div className="panel fp-flow">
          <div className="block-head">
            <h3>
              <GitBranch size={16} /> 작업 흐름도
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

        {/* 오른쪽 */}
        <div className="fp-side">
          <div className="panel">
            <div className="block-head">
              <h3>
                {picked ? "누른 칸" : "지금 칸"} · {label.title || shown}
              </h3>
              <span className={`lvl-tag ${state === "끝남" ? "lvl-info" : state === "아직 안 함" ? "" : "lvl-warning"}`}>{state}</span>
            </div>
            {label.rest && <p className="kpi-sub fp-rest">{label.rest}</p>}
            {showsRate && (
              <p className="fp-rate-legend">
                막대 = 처음 결함 중 지금까지 없앤 비율 · <i /> 합격선 {PASS_RATE}%
              </p>
            )}
            {attempts.length === 0 ? (
              <p className="text-muted">{state === "아직 안 함" ? "아직 시작하지 않아서 기록이 없어요." : "지금 이 칸에서 기다리는 중이에요. 시도 기록은 작업이 시작되면 여기에 쌓여요."}</p>
            ) : (
              <ul className="fp-attempts">
                {attempts.map((a) => (
                  <AttemptRow key={a.n} a={a} />
                ))}
              </ul>
            )}
            {picked && (
              <button type="button" className="btn btn-xs btn-ghost" onClick={() => setPicked(null)}>
                지금 칸으로 돌아가기
              </button>
            )}
          </div>

          {/* 5) 다음 순서 */}
          <div className="panel">
            <div className="block-head">
              <h3>다음 순서</h3>
              <span className="kpi-sub">{finishAt ? `${clock(finishAt)}에 끝나요` : "다시 움직이면 시각을 계산해요"}</span>
            </div>
            <ol className="fp-next">
              {nextRows.map((s, i) => (
                <li key={s.name} className={`${i === 0 ? "fp-next-first" : ""} ${s.maybe ? "fp-next-maybe" : ""}`}>
                  <span className="mono fp-next-at">{s.at ? clock(s.at) : "--:--"}</span>
                  <span className="fp-next-name">
                    {s.name}
                    {s.maybe && <em>필요할 때만</em>}
                  </span>
                  <span className="fp-next-min">{s.min ? `약 ${s.min}분` : ""}</span>
                </li>
              ))}
              <li className="fp-next-end">
                <span className="mono fp-next-at">{finishAt ? clock(finishAt) : "--:--"}</span>
                <span className="fp-next-name">작업 완료</span>
                <span />
              </li>
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
}
