/**
 * 작업 흐름도를 큰 칸 6개(작업 시작 · 환경 인식 · ①표면처리 · ②청소 · ③도장 · ④검사)로 나눠 3D 캐러셀로 돌려 보여 준다.
 * - 흐름도 코드는 coatingFlow.ts 의 FLOW_MMD 한 곳에서 잘라 쓴다 (subgraph P1~P4 → 칸 하나씩)
 * - 지금 칸이 들어 있는 큰 칸으로 저절로 돈다 (옆 칸을 누르거나 ◀ ▶ 를 누르면 따라가기 꺼짐, "지금 칸으로" 로 복귀)
 * - 앞에 온 큰 칸 안의 블록을 누르면 onPick 으로 알려 준다 (오른쪽 탭이 그 단계를 연다)
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, GitBranch } from "lucide-react";
import type { BStatus } from "../api/backendClient";
import { FLOW_MMD, flowStateOf } from "../flow/coatingFlow";
import { loadMermaid } from "./FlowControlPreview";
import type { PickedNode } from "./LiveFlowPanel";

// ---------------------------------------------------------------- 큰 칸 나누기
interface Section {
  key: string;
  no: string;
  title: string;
  sub: string;
  ids: Set<string>;
  code: string;
}

const NODE_DEF = /^\s*([A-Za-z][A-Za-z0-9_]*)\s*(\[\[|\[\(|\[\/|\(\[|\(\(|\{\{|\[|\{|\()/;
const EDGE_TO = /(?:-->|-\.->|==>)(?:\|[^|]*\|)?\s*([A-Za-z][A-Za-z0-9_]*)/g;

/** FLOW_MMD 의 노드 정의 줄 하나(예: B1{"슬래그 존재?"})를 id → 정의 문자열로 */
function nodeDefs(src: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const raw of src.split("\n")) {
    const line = raw.trim();
    // 화살표 줄의 오른쪽 노드 정의도 잡는다 (예: B1 -->|Yes| B1a["…"])
    const parts = line.split(/\s*(?:-->|-\.->|==>)(?:\|[^|]*\|)?\s*/);
    for (const p of parts) {
      const hit = NODE_DEF.exec(p);
      if (hit && /["\]\}\)]$/.test(p) && !m.has(hit[1])) m.set(hit[1], p);
    }
  }
  return m;
}

const DARK_CLASSES = [
  "classDef process fill:#132131,stroke:#4a6b8c,color:#d6e6f5",
  "classDef decision fill:#0f1a26,stroke:#4a6b8c,color:#d6e6f5",
  "classDef inspection fill:#0f2420,stroke:#3f8f80,color:#cdeee7",
  "classDef gate fill:#0f2420,stroke:#3f8f80,color:#cdeee7",
  "classDef wait fill:#2a220e,stroke:#a8873f,color:#f2e2bd",
  "classDef finish fill:#11261a,stroke:#4f9a63,color:#cdeed6",
];

function buildSections(): Section[] {
  const lines = FLOW_MMD.split("\n");
  const defs = nodeDefs(FLOW_MMD);
  const classOf = new Map<string, string>();
  for (const l of lines) {
    const hit = /^\s*class\s+([\w,]+)\s+(\w+)\s*$/.exec(l);
    if (hit) hit[1].split(",").forEach((id) => classOf.set(id, hit[2]));
  }
  const finish = (ids: Set<string>, body: string[]) => {
    const out = ["flowchart TD", ...body.map((b) => `  ${b.trim()}`), ...DARK_CLASSES.map((c) => `  ${c}`)];
    const byCls = new Map<string, string[]>();
    ids.forEach((id) => {
      const c = classOf.get(id);
      if (c) byCls.set(c, [...(byCls.get(c) ?? []), id]);
    });
    byCls.forEach((v, c) => out.push(`  class ${v.join(",")} ${c}`));
    return `%%{init: {"theme": "dark", "flowchart": {"curve": "basis", "nodeSpacing": 28, "rankSpacing": 34, "wrappingWidth": 260}}}%%\n${out.join("\n")}`;
  };

  const sec: Section[] = [];
  sec.push({ key: "S", no: "", title: "작업 시작", sub: "Start", ids: new Set(["S"]), code: finish(new Set(["S"]), [defs.get("S") ?? 'S(["작업 시작"])']) });
  sec.push({ key: "A", no: "", title: "환경 인식 및 작업량 산출", sub: "YOLO · OpenCV", ids: new Set(["A"]), code: finish(new Set(["A"]), [defs.get("A") ?? 'A["환경 인식"]']) });

  const TITLES: Record<string, [string, string, string]> = {
    P1: ["①", "표면처리", "Surface Preparation"],
    P2: ["②", "청소", "Cleaning"],
    P3: ["③", "도장", "Coating Application"],
    P4: ["④", "검사 및 후속 조치", "Inspection & Follow-up"],
  };
  for (const key of ["P1", "P2", "P3", "P4"]) {
    const start = lines.findIndex((l) => new RegExp(`^\\s*subgraph ${key}\\b`).test(l));
    if (start < 0) continue;
    let end = start + 1;
    while (end < lines.length && !/^\s*end\s*$/.test(lines[end])) end++;
    const body = lines.slice(start + 1, end).filter((l) => l.trim() && !/^\s*direction\b/.test(l));
    const ids = new Set<string>();
    body.forEach((l) => {
      const d = NODE_DEF.exec(l);
      if (d) ids.add(d[1]);
      const first = /^\s*([A-Za-z][A-Za-z0-9_]*)/.exec(l);
      if (first) ids.add(first[1]);
      for (const e of l.matchAll(EDGE_TO)) ids.add(e[1]);
    });
    if (key === "P4") {
      // 마지막 칸에 "작업 완료" 를 붙인다
      body.push(`E4 -->|Yes| ${defs.get("M") ?? 'M(["작업 완료"])'}`);
      ids.add("M");
    }
    const [no, title, sub] = TITLES[key];
    sec.push({ key, no, title, sub, ids, code: finish(ids, body) });
  }
  return sec;
}

const SECTIONS = buildSections();
function sectionOf(id: string | null | undefined): number {
  if (!id) return 0;
  const i = SECTIONS.findIndex((s) => s.ids.has(id));
  return i < 0 ? 0 : i;
}

// ---------------------------------------------------------------- 그리기 (한 번에 하나씩)
let seq = 0;
let chain: Promise<unknown> = Promise.resolve();
function render(code: string): Promise<string> {
  const job = chain.then(async () => (await (await loadMermaid()).render(`fcar-${++seq}`, code)).svg);
  chain = job.catch(() => undefined);
  return job;
}

function labelText(g: SVGGElement): string {
  return (g.textContent ?? "").replace(/\s+/g, " ").trim();
}

// ---------------------------------------------------------------- 카드 하나
function Card({
  sec,
  front,
  state,
  picked,
  onNode,
}: {
  sec: Section;
  front: boolean;
  state: { current: string | null; done: string[]; paint: string };
  picked: string | null;
  onNode: (id: string, title: string) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const nodesRef = useRef<Map<string, SVGGElement>>(new Map());
  const onNodeRef = useRef(onNode);
  onNodeRef.current = onNode;
  const [drawn, setDrawn] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    let alive = true;
    render(sec.code)
      .then((svg) => {
        if (!alive || !boxRef.current) return;
        boxRef.current.innerHTML = svg;
        const el = boxRef.current.querySelector("svg");
        // 카드 너비에 맞추되 원래 크기보다 키우지 않는다 (mermaid 가 max-width 로 원래 크기를 적어 둠). 길면 카드 안에서 위아래로 스크롤
        if (el) {
          el.style.width = "100%";
          el.style.height = "auto";
        }
        const m = new Map<string, SVGGElement>();
        boxRef.current.querySelectorAll<SVGGElement>("g.node").forEach((g) => {
          const hit = /flowchart-([A-Za-z0-9_]+)-\d+$/.exec(g.id);
          if (!hit) return;
          m.set(hit[1], g);
          g.addEventListener("click", (e) => {
            if (!boxRef.current?.closest(".fcar-card.front")) return; // 앞 칸에서만
            e.stopPropagation();
            onNodeRef.current(hit[1], labelText(g));
          });
        });
        nodesRef.current = m;
        setDrawn(true);
      })
      .catch((e) => alive && setErr(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [sec.code]);

  useEffect(() => {
    if (!drawn) return;
    nodesRef.current.forEach((g, id) => {
      g.classList.toggle("fcar-cur", id === state.current);
      g.classList.toggle("fcar-done", id !== state.current && state.done.includes(id));
      g.classList.toggle("fcar-todo", id !== state.current && !state.done.includes(id));
      g.classList.toggle("fcar-picked", id === picked);
      g.classList.toggle("review", id === state.current && state.paint === "review");
    });
  }, [drawn, state, picked]);

  useEffect(() => {
    if (!drawn || !front || !state.current) return;
    const g = nodesRef.current.get(state.current);
    const box = boxRef.current;
    if (!g || !box) return;
    const t = window.setTimeout(() => {
      const b = box.getBoundingClientRect();
      const r = g.getBoundingClientRect();
      box.scrollTo({ top: box.scrollTop + (r.top - b.top) - b.height / 2 + r.height / 2, behavior: "smooth" });
    }, 850); // 회전이 끝난 뒤
    return () => window.clearTimeout(t);
  }, [drawn, front, state.current]);

  const has = state.current ? sec.ids.has(state.current) : false;
  const doneN = [...sec.ids].filter((id) => state.done.includes(id)).length;
  return (
    <>
      <div className="fcar-card-head">
        <span className="fcar-no">{sec.no}</span>
        <b>{sec.title}</b>
        <span className="fcar-sub">{sec.sub}</span>
        {has ? <span className="fcar-badge cur">지금</span> : doneN > 0 && doneN >= sec.ids.size ? <span className="fcar-badge done">끝남</span> : null}
      </div>
      {err && <p className="text-danger">못 그렸어요: {err}</p>}
      <div ref={boxRef} className={`fcar-svg ${front ? "" : "dim"}`} />
    </>
  );
}

// ---------------------------------------------------------------- 캐러셀
export function FlowCarousel({ s, picked, onPick }: { s: BStatus | null; picked: PickedNode | null; onPick: (n: PickedNode | null) => void }) {
  const fs = useMemo(() => flowStateOf(s), [s]);
  const paint = fs.kind === "review" ? "review" : "current";
  const state = useMemo(() => ({ current: fs.current, done: fs.done, paint }), [fs, paint]);
  const curSec = sectionOf(fs.current);
  const [idx, setIdx] = useState(curSec);
  const [follow, setFollow] = useState(true);
  const n = SECTIONS.length;

  useEffect(() => {
    if (follow) setIdx((i) => nearest(i, curSec, n));
  }, [follow, curSec, n]);

  const go = (to: number) => {
    setFollow(false);
    setIdx(to);
  };

  // 돌고 있을 때만 3D. 멈추면 앞 칸을 변형 없는 2D 겹침 카드로 보여 줘서 글씨가 흐려지지 않게 한다
  // (3D 로 돌린 카드는 브라우저가 그림처럼 찍어서 돌리기 때문에 멈춰 있어도 글씨가 뭉개짐)
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    setSettled(false);
    const t = window.setTimeout(() => setSettled(true), 850); // 회전 0.8초 뒤
    return () => window.clearTimeout(t);
  }, [idx]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input, textarea, select")) return;
      if (e.key === "ArrowLeft") go(idx - 1);
      if (e.key === "ArrowRight") go(idx + 1);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  // 무대 크기 → 카드 크기·회전 반지름 (px)
  const stageRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 800, h: 520 });
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBox({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const cardW = Math.round(box.w * 0.6);
  const cardH = Math.round(box.h * 0.92);
  const radius = Math.round((cardW / 2 / Math.tan(Math.PI / n)) * 1.04);
  const vars = { ["--fcar-w" as string]: `${cardW}px`, ["--fcar-h" as string]: `${cardH}px`, ["--fcar-r" as string]: `${radius}px` };

  const front = ((idx % n) + n) % n;
  const step = 360 / n;

  return (
    <div className="panel fcar">
      <div className="block-head">
        <h3>
          <GitBranch size={16} /> 작업 흐름도
          <span className="text-muted"> · {SECTIONS[front].no} {SECTIONS[front].title}</span>
        </h3>
        <div className="fcar-ctl">
          <button type="button" className="btn btn-xs btn-ghost" aria-label="이전 칸" onClick={() => go(idx - 1)}>
            <ChevronLeft size={14} />
          </button>
          <button type="button" className="btn btn-xs btn-ghost" aria-label="다음 칸" onClick={() => go(idx + 1)}>
            <ChevronRight size={14} />
          </button>
          <button type="button" className={`btn btn-xs ${follow ? "btn-ghost" : "btn-primary"}`} onClick={() => setFollow(true)}>
            {follow ? "지금 칸 따라가는 중" : "◎ 지금 칸으로"}
          </button>
        </div>
      </div>

      <div className={`fcar-stage ${settled ? "settled" : ""}`} ref={stageRef} style={vars}>
        <div className="fcar-ring" style={{ transform: `translateZ(calc(var(--fcar-r) * -1)) rotateY(${-idx * step}deg)` }}>
          {SECTIONS.map((sec, i) => {
            const isFront = i === front;
            return (
              <div
                key={sec.key}
                className={`fcar-card ${isFront ? "front" : ""} ${sec.ids.has(fs.current ?? "") ? "has-cur" : ""}`}
                style={{ transform: `rotateY(${i * step}deg) translateZ(var(--fcar-r))` }}
                onClick={() => !isFront && go(nearest(idx, i, n))}
                aria-hidden={!isFront}
              >
                <Card sec={sec} front={isFront} state={state} picked={picked?.id ?? null} onNode={(id, title) => onPick({ id, title })} />
              </div>
            );
          })}
        </div>
        {/* 멈춰 있을 때 보이는 앞 칸 (변형 없음 → 선명). 늘 그려 두고 보이기만 바꿔서 깜빡이지 않게 */}
        <div
          className={`fcar-card front fcar-flat ${settled ? "on" : ""} ${SECTIONS[front].ids.has(fs.current ?? "") ? "has-cur" : ""}`}
          aria-hidden={!settled}
        >
          <Card key={SECTIONS[front].key} sec={SECTIONS[front]} front={settled} state={state} picked={picked?.id ?? null} onNode={(id, title) => onPick({ id, title })} />
        </div>
      </div>

      <div className="fcar-dots" role="tablist" aria-label="큰 칸">
        {SECTIONS.map((sec, i) => (
          <button
            key={sec.key}
            type="button"
            role="tab"
            aria-selected={i === front}
            className={`fcar-dot ${i === front ? "on" : ""} ${i === curSec ? "cur" : ""}`}
            onClick={() => go(nearest(idx, i, n))}
          >
            {sec.no ? `${sec.no} ` : ""}
            {sec.title}
          </button>
        ))}
      </div>
    </div>
  );
}

/** 지금 각도(idx)에서 target 칸으로 가장 짧게 도는 idx */
function nearest(idx: number, target: number, n: number): number {
  const cur = ((idx % n) + n) % n;
  let d = target - cur;
  if (d > n / 2) d -= n;
  if (d < -n / 2) d += n;
  return idx + d;
}
