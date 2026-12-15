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
export function loadMermaid() {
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
export type Paint = "done" | "current" | "wait" | "review";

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

// ---------------------------------------------------------------- 흐름도 칠하기
// 원칙: 색은 "지금 칸" 하나에만 쓴다. 나머지는 회색 (끝난 칸 = 채움, 아직 = 점선). 지금 공정에서 멀수록 흐리게.
type NodeKind = "done" | "todo" | "cur";
export const CUR_COLOR: Record<Paint, string> = { done: "#8b9bb0", current: "#ff8a1f", wait: "#ff8a1f", review: "#ef4444" };
const CUR_FILL: Record<Paint, string> = { done: "#131a24", current: "#2b1a0a", wait: "#2b1a0a", review: "#2b1012" };
const NODE_BASE_FILL = "#131a24"; // 모든 칸(마름모 포함) 바탕은 같은 어두운 회색. 색은 테두리로만

export function styleNode(g: SVGGElement, kind: NodeKind, paint: Paint) {
  const set = (el: SVGElement, prop: string, v: string | null) =>
    v === null ? el.style.removeProperty(prop) : el.style.setProperty(prop, v, "important");
  let shape: SVGGraphicsElement | null = null;
  g.querySelectorAll<SVGGraphicsElement>("rect, polygon, path, circle").forEach((el) => {
    if (el.closest("g.label")) return;
    shape = shape ?? el;
    if (kind === "cur") {
      set(el, "fill", CUR_FILL[paint]);
      set(el, "stroke", CUR_COLOR[paint]);
      set(el, "stroke-width", "2.5px");
      set(el, "stroke-dasharray", null);
    } else if (kind === "done") {
      set(el, "fill", NODE_BASE_FILL);
      set(el, "stroke", "#5d6c82");
      set(el, "stroke-width", "1.2px");
      set(el, "stroke-dasharray", null);
    } else {
      set(el, "fill", NODE_BASE_FILL);
      set(el, "stroke", "#3a475c");
      set(el, "stroke-width", "1.2px");
      set(el, "stroke-dasharray", "4 3");
    }
  });
  // 끝난 칸: 작은 ✓ 표시만
  g.querySelectorAll(".fp-check").forEach((n) => n.remove());
  if (kind === "done" && shape) {
    const bb = (shape as SVGGraphicsElement).getBBox();
    const t = document.createElementNS("http://www.w3.org/2000/svg", "text");
    t.setAttribute("class", "fp-check");
    t.setAttribute("x", String(bb.x + bb.width - (g.querySelector("polygon") ? bb.width / 2 + 2 : 12)));
    t.setAttribute("y", String(bb.y + (g.querySelector("polygon") ? 4 : 12)));
    t.setAttribute("font-size", "11");
    t.setAttribute("fill", "#8b9bb0");
    t.textContent = "✓";
    g.appendChild(t);
  }
  g.classList.toggle("fp-cur", kind === "cur");
  g.classList.toggle("fp-done", kind === "done");
  g.classList.toggle("fc-current", kind === "cur");
  g.classList.toggle("fp-todo", kind === "todo");
}

const SVGNS = "http://www.w3.org/2000/svg";
/** 공정 박스: 둥근 테두리 + 살짝 밝은 바탕 + 위쪽 헤더 줄(번호 · 한글 · 영문). 한 번만 만든다 */
function decorateClusters(svg: SVGSVGElement) {
  svg.querySelectorAll<SVGGElement>("g.cluster").forEach((c) => {
    if (c.dataset.deco) return;
    c.dataset.deco = "1";
    const r = c.querySelector("rect");
    const t = c.querySelector("text");
    if (!r || !t) return;
    const raw = (t.textContent ?? "").trim();
    const m = /^(\S+)\s+(.+?)\s*·\s*(.+)$/.exec(raw);
    const num = m?.[1] ?? "";
    const ko = m?.[2] ?? raw;
    const en = m?.[3] ?? "";
    const x = parseFloat(r.getAttribute("x") ?? "0");
    const y = parseFloat(r.getAttribute("y") ?? "0");
    const w = parseFloat(r.getAttribute("width") ?? "0");
    r.setAttribute("rx", "14");
    r.setAttribute("fill", "#111925");
    r.setAttribute("stroke", "#2c384d");
    r.removeAttribute("stroke-dasharray");
    r.setAttribute("stroke-width", "1.5");
    const H = 40;
    const head = document.createElementNS(SVGNS, "path");
    head.setAttribute("d", `M${x} ${y + H} V${y + 14} Q${x} ${y} ${x + 14} ${y} H${x + w - 14} Q${x + w} ${y} ${x + w} ${y + 14} V${y + H} Z`);
    head.setAttribute("fill", "#1a2434");
    head.setAttribute("class", "fp-cl-head");
    const line = document.createElementNS(SVGNS, "line");
    line.setAttribute("x1", String(x));
    line.setAttribute("x2", String(x + w));
    line.setAttribute("y1", String(y + H));
    line.setAttribute("y2", String(y + H));
    line.setAttribute("stroke", "#2c384d");
    const badge = document.createElementNS(SVGNS, "text");
    badge.setAttribute("x", String(x + 16));
    badge.setAttribute("y", String(y + 26));
    badge.setAttribute("font-size", "17");
    badge.setAttribute("font-weight", "800");
    badge.setAttribute("fill", "#b4c0d0");
    badge.setAttribute("class", "fp-cl-num");
    badge.textContent = num;
    const name = document.createElementNS(SVGNS, "text");
    name.setAttribute("x", String(x + 16 + (num ? 28 : 0)));
    name.setAttribute("y", String(y + 26));
    name.setAttribute("font-size", "17");
    name.setAttribute("font-weight", "700");
    name.setAttribute("fill", "#f1f5f9");
    const en1 = document.createElementNS(SVGNS, "tspan");
    en1.textContent = ko;
    name.appendChild(en1);
    if (en) {
      const en2 = document.createElementNS(SVGNS, "tspan");
      en2.setAttribute("dx", "10");
      en2.setAttribute("font-size", "13");
      en2.setAttribute("font-weight", "500");
      en2.setAttribute("fill", "#8b9bb0");
      en2.textContent = en;
      name.appendChild(en2);
    }
    t.remove();
    r.after(head, line);
    // 제목 글자는 화살표 위에 올려서, 선이 글자를 가로지르지 않게 한다 (헤더 색 테두리로 선을 가림)
    for (const tx of [badge, name]) {
      tx.setAttribute("stroke", "#1a2434");
      tx.setAttribute("stroke-width", "8");
      tx.setAttribute("paint-order", "stroke");
      tx.setAttribute("stroke-linejoin", "round");
      svg.appendChild(tx);
    }
  });
}

export function nodeMap(svg: SVGSVGElement): Map<string, SVGGElement> {
  const m = new Map<string, SVGGElement>();
  svg.querySelectorAll<SVGGElement>("g.node").forEach((g) => {
    const hit = /flowchart-([A-Za-z0-9_]+)-\d+$/.exec(g.id);
    if (hit) m.set(hit[1], g);
  });
  return m;
}

// 공정(큰 박스) P1~P4 에 속한 칸. S·A(시작·환경 인식)는 ①, M(끝)은 ④ 쪽으로 본다
const GROUPS: Record<string, string[]> = {
  P1: ["B1", "B1a", "B2", "B2a", "B3", "B3a", "B4", "B4a", "B5", "B5a", "BE", "BEa", "B6", "Q1"],
  P2: ["C1", "C1a", "C2", "C2a"],
  P3: ["D0", "D0a", "D1", "D1a"],
  P4: ["E1", "E2", "E3", "E4", "E5"],
};
const GROUP_IDX: Record<string, number> = { P1: 0, P2: 1, P3: 2, P4: 3 };
function stageIdxOf(id: string): number {
  const g = Object.keys(GROUPS).find((k) => GROUPS[k].includes(id));
  if (g) return GROUP_IDX[g];
  return id === "M" ? 3 : 0;
}
const opacityFor = (d: number) => (d === 0 ? 1 : d === 1 ? 0.5 : 0.22);

/** 지금 공정은 또렷하게, 이웃 공정은 반쯤, 먼 공정은 아주 흐리게. 선과 선 위 글자도 같이 */
export function applyFocus(svg: SVGSVGElement, nodes: Map<string, SVGGElement>, curId: string, paint: Paint) {
  decorateClusters(svg);
  const cur = stageIdxOf(curId);
  nodes.forEach((g, id) => (g.style.opacity = String(opacityFor(Math.abs(stageIdxOf(id) - cur)) * (g.classList.contains("fp-done") ? 0.6 : 1))));

  const boxes: { idx: number; x0: number; y0: number; x1: number; y1: number }[] = [];
  svg.querySelectorAll<SVGGElement>("g.cluster").forEach((c) => {
    const idx = GROUP_IDX[c.id] ?? 0;
    c.style.opacity = String(opacityFor(Math.abs(idx - cur)));
    const r = c.querySelector("rect");
    if (r) {
      if (idx === cur) {
        r.style.setProperty("stroke", CUR_COLOR[paint], "important");
        r.style.setProperty("stroke-width", "2px", "important");
      } else {
        r.style.removeProperty("stroke");
        r.style.removeProperty("stroke-width");
      }
      const x = parseFloat(r.getAttribute("x") ?? "0");
      const y = parseFloat(r.getAttribute("y") ?? "0");
      boxes.push({ idx, x0: x, y0: y, x1: x + parseFloat(r.getAttribute("width") ?? "0"), y1: y + parseFloat(r.getAttribute("height") ?? "0") });
    }
  });

  svg.querySelectorAll<SVGPathElement>("path.flowchart-link").forEach((pth) => {
    const cls = [...pth.classList];
    const from = cls.find((c) => c.startsWith("LS-"))?.slice(3) ?? "";
    const to = cls.find((c) => c.startsWith("LE-"))?.slice(3) ?? "";
    const d = Math.min(Math.abs(stageIdxOf(from) - cur), Math.abs(stageIdxOf(to) - cur));
    pth.style.opacity = String(opacityFor(d));
    pth.style.setProperty("stroke", "#6b7a90", "important");
  });

  // 선 위 글자("Yes", "재인식 및 검사" …): 글자 상자 중심이 들어 있는 공정 박스 기준
  svg.querySelectorAll<SVGTextElement>(":scope > text").forEach((t) => {
    const bb = t.getBBox();
    const cx = bb.x + bb.width / 2;
    const cy = bb.y + bb.height / 2;
    const box = boxes.find((b) => cx >= b.x0 && cx <= b.x1 && cy >= b.y0 && cy <= b.y1);
    const o = String(opacityFor(box ? Math.abs(box.idx - cur) : 2));
    t.style.opacity = o;
    const prev = t.previousElementSibling;
    if (prev && prev.tagName.toLowerCase() === "rect") (prev as SVGElement).style.opacity = o;
  });
}

/** 칸 안 글자: 첫 줄 = 이름, 나머지 = 설명 */
export function labelOf(g: SVGGElement | undefined): { title: string; rest: string } {
  if (!g) return { title: "", rest: "" };
  const tip = g.querySelector(":scope > title")?.textContent;
  const lines = tip ? tip.split("\n").map((t) => t.trim()).filter(Boolean) : [...g.querySelectorAll("tspan")].map((t) => (t.textContent ?? "").trim()).filter(Boolean);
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
  const [zoom, setZoom] = useState(1.2); // 1 = 칸 너비에 딱 맞춤
  const [boxW, setBoxW] = useState(0);
  const [follow, setFollow] = useState(true); // 지금 칸 따라가기 (끌어서 옮기면 꺼짐)
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ x: number; y: number; sl: number; st: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);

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

  // 상황이 바뀌면 칠한다 (색은 지금 칸 하나, 나머지는 회색)
  useEffect(() => {
    if (!drawn) return;
    const svg = boxRef.current?.querySelector("svg");
    if (!svg) return;
    const nodes = nodesRef.current;
    nodes.forEach((g, id) => {
      if (id === sc.current) styleNode(g, "cur", sc.paint);
      else if (sc.done.includes(id)) styleNode(g, "done", sc.paint);
      else styleNode(g, "todo", sc.paint);
    });
    applyFocus(svg, nodes, sc.current, sc.paint);
  }, [drawn, sc]);

  const centerOn = (el: Element, smooth = true) => {
    const box = boxRef.current;
    if (!box) return;
    const b = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    box.scrollTo({
      top: box.scrollTop + (r.top - b.top) - b.height / 2 + r.height / 2,
      left: box.scrollLeft + (r.left - b.left) - b.width / 2 + r.width / 2,
      behavior: smooth ? "smooth" : "auto",
    });
  };

  // 지금 칸이 한가운데 오게 (따라가기가 켜져 있을 때)
  useEffect(() => {
    if (!drawn || !boxW || !follow) return;
    const cur = nodesRef.current.get(sc.current);
    if (!cur) return;
    const id = window.setTimeout(() => centerOn(cur), 60);
    return () => window.clearTimeout(id);
  }, [drawn, sc, zoom, boxW, follow]);

  // 공정 탭을 누르면 그 공정 박스를 위쪽에 맞춰 보여준다
  const focusStage = (i: number) => {
    const box = boxRef.current;
    const c = box?.querySelector<SVGGElement>(`g.cluster#P${i + 1}`);
    if (!box || !c) return;
    setFollow(false);
    const b = box.getBoundingClientRect();
    const r = c.getBoundingClientRect();
    box.scrollTo({ top: box.scrollTop + (r.top - b.top) - 12, left: box.scrollLeft + (r.left - b.left) - 12, behavior: "smooth" });
  };

  // 끌어서 옮기기 (영역 안에서만). 조금이라도 끌었으면 칸 클릭으로 안 친다
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !boxRef.current) return;
    const box = boxRef.current;
    dragRef.current = { x: e.clientX, y: e.clientY, sl: box.scrollLeft, st: box.scrollTop, moved: false };
    const move = (ev: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = ev.clientX - d.x;
      const dy = ev.clientY - d.y;
      if (!d.moved && Math.abs(dx) + Math.abs(dy) > 5) {
        d.moved = true;
        setDragging(true);
      }
      if (d.moved) {
        box.scrollLeft = d.sl - dx;
        box.scrollTop = d.st - dy;
      }
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      const d = dragRef.current;
      dragRef.current = null;
      setDragging(false);
      if (d?.moved) {
        suppressClick.current = true;
        window.setTimeout(() => (suppressClick.current = false), 0);
        setFollow(false);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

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
              <button key={k} type="button" className={`seg-btn ${key === k ? "active" : ""}`} onClick={() => {
                  setKey(k);
                  setFollow(true);
                }}>
                {SCENARIOS[k].label}
              </button>
            ))}
          </div>
          <button type="button" className="btn btn-xs btn-ghost" onClick={onClose}>
            <X size={13} /> 원래 화면으로
          </button>
        </div>
      </div>

      {/* 이 화면이 무엇을 보여주는지: 크고 분명하게 */}
      <div className="fp-title">
        <h2>지금 로봇이 하는 일 <span>보호도장 작업 관제</span></h2>
        <p>
          <b>① 지금 어느 공정, 어느 칸인지</b> (왼쪽 흐름도) · <b>② 사람이 할 일이 있는지</b> (위 색 띠) · <b>③ 오늘 작업이 가능한지</b> (오른쪽) 를 한눈에 봅니다.
        </p>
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
        <div className="panel fp-flow" style={{ ["--cur" as string]: CUR_COLOR[sc.paint] }}>
          {/* 지금 어느 공정인지: 아주 조금 더 뚜렷하게 */}
          <div className="fp-stepper" role="list" aria-label="4대 공정">
            {STAGE_NAMES.map((name, i) => {
              const st = sc.stages[i];
              return (
                <button key={name} type="button" role="listitem" className={`fp-step fp-s-${st}`} onClick={() => focusStage(i)} title="이 공정으로 이동">
                  <span className="fp-step-name">{name}</span>
                  <span className="fp-step-state">{st === "current" ? "지금 진행" : STAGE_STATE_TEXT[st]}</span>
                </button>
              );
            })}
          </div>

          <div className="block-head">
            <h3>
              <GitBranch size={16} /> 작업 흐름도
              <span className="text-muted"> · 작업 3 · S-c40-r04</span>
            </h3>
            <div className="fp-zoom">
              <span className="kpi-sub">끌어서 옮기고, 칸을 누르면 오른쪽에 자세히 나와요</span>
              <button type="button" className="btn btn-xs btn-ghost" aria-label="축소" onClick={() => setZoom((z) => Math.max(0.8, Math.round((z - 0.2) * 10) / 10))}>−</button>
              <span className="fp-zoom-val">{Math.round(zoom * 100)}%</span>
              <button type="button" className="btn btn-xs btn-ghost" aria-label="확대" onClick={() => setZoom((z) => Math.min(2.4, Math.round((z + 0.2) * 10) / 10))}>+</button>
              <button type="button" className={`btn btn-xs ${follow ? "btn-ghost" : "btn-primary"}`} onClick={() => setFollow(true)}>
                {follow ? "지금 칸 따라가는 중" : "◎ 지금 칸으로"}
              </button>
            </div>
          </div>
          <div className="fp-legend">
            <span><i className="sw cur" /> 지금 칸</span>
            <span><i className="sw done" /> 끝난 칸</span>
            <span><i className="sw todo" /> 아직</span>
            {key !== "normal" && <span><i className="sw review" /> 확인·대기</span>}
          </div>
          {drawErr && <p className="text-danger">흐름도를 못 그렸어요: {drawErr}</p>}
          {!drawn && !drawErr && <p className="text-muted">흐름도 그리는 중…</p>}
          <div
            ref={boxRef}
            className={`fp-svg ${dragging ? "dragging" : ""}`}
            onPointerDown={onPointerDown}
            onClickCapture={(e) => {
              if (suppressClick.current) {
                e.stopPropagation();
                e.preventDefault();
              }
            }}
          />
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
