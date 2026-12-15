/**
 * 칸 하나의 보호도장 작업 흐름도 (전체 크기 어두운 패널).
 * - 흐름도 그림은 기존 격자 그리기(buildGridSvg)를 그대로 쓰고, 칸 색만 이 칸의 단계 상태(StageRec.state)로 칠한다.
 * - 단계 → 흐름도 칸은 STAGE_FLOW(judge·work·env·wait·inspect). 한 칸이 두 단계에 걸치면 더 급한 상태가 이긴다.
 * - 칸을 누르면 그 단계 id, 빈 곳을 누르면 null 로 onPickStage. 5px 넘게 움직이면 끌기(옮기기)로 본다.
 * - 휠 = 커서 기준 확대/축소 (0.4~2.5). Esc 키는 비상정지라서 묶지 않는다.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CellAttemptData, StageRec } from "../cellAttemptTypes";
import { CELL_STYLE } from "../hullCellStatus";
import { FLOW_MMD, STAGE_FLOW } from "../flow/coatingFlow";
import { buildGridSvg } from "../flow/gridLayout";
import { labelOf, loadMermaid, nodeMap } from "./FlowControlPreview";
import "../cellFlowView.css";

type Tone = "done" | "repeat" | "problem" | "active" | "handoff" | "pending";

const TONE_COLOR: Record<Tone, string> = {
  done: CELL_STYLE.done.color,
  repeat: CELL_STYLE.repeat.color,
  problem: CELL_STYLE.problem.color,
  handoff: CELL_STYLE.problem.color,
  active: CELL_STYLE.active.color,
  pending: "#64748b",
};
// 한 칸이 여러 단계에 걸칠 때 (예: B6 = 블라스팅 작업 + 블라스팅 검사) 더 급한 상태를 보인다
const TONE_RANK: Record<Tone, number> = { pending: 0, done: 1, repeat: 2, problem: 3, handoff: 4, active: 5 };
const ALL_TONES: Tone[] = ["done", "repeat", "problem", "active", "handoff", "pending"];

const STAGE_IDS = Object.keys(STAGE_FLOW);

/** 단계 → 흐름도 칸 id 목록 (중복 제거) */
export function nodesOfStage(stage: string): string[] {
  const n = STAGE_FLOW[stage];
  if (!n) return [];
  return [...new Set([n.judge, n.work, n.env, n.wait, n.inspect].filter((x): x is string => !!x))];
}

/** 흐름도 칸 → 단계 id. 그 칸이 판단 칸인 단계를 먼저, 없으면 STAGE_FLOW 순서로 처음 포함하는 단계 */
export function stageOfNode(nodeId: string): string | null {
  const byJudge = STAGE_IDS.find((s) => STAGE_FLOW[s].judge === nodeId);
  if (byJudge) return byJudge;
  return STAGE_IDS.find((s) => nodesOfStage(s).includes(nodeId)) ?? null;
}

const toneOfStage = (st: StageRec): Tone => (st.handoff?.status === "requested" ? "handoff" : st.state);

const ZMIN = 0.4;
const ZMAX = 2.5;
const clampZ = (z: number) => Math.min(ZMAX, Math.max(ZMIN, z));
const SVGNS = "http://www.w3.org/2000/svg";
let instanceSeq = 0;

export function CellFlowView({
  data,
  selectedStage,
  onPickStage,
}: {
  data: CellAttemptData;
  selectedStage: string | null;
  onPickStage: (stage: string | null) => void;
}): JSX.Element {
  const uid = useMemo(() => `cfv${++instanceSeq}`, []);
  const boxRef = useRef<HTMLDivElement>(null);
  const nodesRef = useRef<Map<string, SVGGElement>>(new Map());
  const natRef = useRef({ w: 0, h: 0 });
  const zoomRef = useRef(1);
  const fittedRef = useRef(true); // 사용자가 직접 확대/축소하기 전엔 너비 맞춤을 유지
  const initScrollRef = useRef(false);
  const onPickRef = useRef(onPickStage);
  onPickRef.current = onPickStage;
  const [drawn, setDrawn] = useState(false);
  const [drawErr, setDrawErr] = useState("");
  const [zoom, setZoom] = useState(1);
  const [boxW, setBoxW] = useState(0);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ x: number; y: number; sl: number; st: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);

  // 칸 id → 상태 (여러 단계면 급한 쪽)
  const { nodeTone, stageTone } = useMemo(() => {
    const nodeTone = new Map<string, Tone>();
    const stageTone = new Map<string, Tone>();
    data.stages.forEach((st) => {
      const t = toneOfStage(st);
      stageTone.set(st.stage, t);
      nodesOfStage(st.stage).forEach((id) => {
        const prev = nodeTone.get(id);
        if (!prev || TONE_RANK[t] > TONE_RANK[prev]) nodeTone.set(id, t);
      });
    });
    return { nodeTone, stageTone };
  }, [data]);

  // 보여 줄 단계: 진행 중 → 인계 요청 → 불합격 → 없으면 null
  const focusStage = useMemo(() => {
    const by = (t: Tone) => data.stages.find((s) => toneOfStage(s) === t)?.stage;
    return by("active") ?? by("handoff") ?? by("problem") ?? null;
  }, [data]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBoxW(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 그림은 한 번만
  useEffect(() => {
    let alive = true;
    loadMermaid()
      .then((m) => buildGridSvg(m, FLOW_MMD))
      .then((svgText) => {
        const box = boxRef.current;
        if (!alive || !box) return;
        box.querySelector(".cfv-stage")!.innerHTML = svgText;
        const svg = box.querySelector("svg");
        if (!svg) return;
        const vb = svg.viewBox.baseVal;
        natRef.current = { w: vb.width, h: vb.height };
        svg.removeAttribute("width");
        svg.removeAttribute("height");
        // 공용 띠 무늬(진행 중 칸 훑기)
        const defs = svg.querySelector("defs") ?? svg.insertBefore(document.createElementNS(SVGNS, "defs"), svg.firstChild);
        const grad = document.createElementNS(SVGNS, "linearGradient");
        grad.setAttribute("id", `${uid}-sweep`);
        grad.setAttribute("x1", "0");
        grad.setAttribute("x2", "1");
        [
          ["0", "0"],
          ["0.5", "0.55"],
          ["1", "0"],
        ].forEach(([off, op]) => {
          const s = document.createElementNS(SVGNS, "stop");
          s.setAttribute("offset", off);
          s.setAttribute("stop-color", TONE_COLOR.active);
          s.setAttribute("stop-opacity", op);
          grad.appendChild(s);
        });
        defs.appendChild(grad);
        nodesRef.current = nodeMap(svg);
        nodesRef.current.forEach((g, id) => {
          const shape = g.querySelector(":scope > rect, :scope > polygon");
          shape?.classList.add("cfv-shape");
          g.dataset.node = id;
          if (stageOfNode(id)) g.classList.add("cfv-pickable");
        });
        setDrawn(true);
      })
      .catch((e) => alive && setDrawErr(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [uid]);

  // ------------------------------------------------------------ 확대/축소
  const applyZoom = useCallback((zIn: number, clientX?: number, clientY?: number) => {
    const box = boxRef.current;
    const svg = box?.querySelector("svg");
    const { w, h } = natRef.current;
    if (!box || !svg || !w) return;
    const z = clampZ(zIn);
    const old = zoomRef.current;
    const b = box.getBoundingClientRect();
    const px = clientX ?? b.left + b.width / 2;
    const py = clientY ?? b.top + b.height / 2;
    const r0 = svg.getBoundingClientRect();
    const ux = r0.width ? (px - r0.left) / (w * old) : 0.5;
    const uy = r0.height ? (py - r0.top) / (h * old) : 0;
    svg.style.width = `${w * z}px`;
    svg.style.height = `${h * z}px`;
    const r1 = svg.getBoundingClientRect();
    box.scrollLeft += r1.left + ux * w * z - px;
    box.scrollTop += r1.top + uy * h * z - py;
    zoomRef.current = z;
    setZoom(z);
  }, []);

  const fitZoom = useCallback(() => {
    const box = boxRef.current;
    const { w } = natRef.current;
    if (!box || !w) return 1;
    return clampZ((box.clientWidth - 32) / w);
  }, []);

  const centerOn = useCallback((el: Element, smooth = true) => {
    const box = boxRef.current;
    if (!box) return;
    const b = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    box.scrollTo({
      top: box.scrollTop + (r.top - b.top) - b.height / 2 + r.height / 2,
      left: box.scrollLeft + (r.left - b.left) - b.width / 2 + r.width / 2,
      behavior: smooth && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto",
    });
  }, []);

  const goFocus = useCallback(
    (smooth = true) => {
      const st = focusStage;
      if (!st) return false;
      const n = STAGE_FLOW[st];
      const el = nodesRef.current.get(n.judge) ?? nodesRef.current.get(n.work);
      if (!el) return false;
      centerOn(el, smooth);
      return true;
    },
    [focusStage, centerOn],
  );

  // 너비 맞춤 (처음 + 사용자가 확대하기 전 창 크기 바뀔 때)
  useEffect(() => {
    if (!drawn || !boxW) return;
    if (fittedRef.current) applyZoom(fitZoom());
    if (!initScrollRef.current) {
      initScrollRef.current = true;
      if (!goFocus(false) && boxRef.current) boxRef.current.scrollTop = 0;
    }
  }, [drawn, boxW, applyZoom, fitZoom, goFocus]);

  // 휠 확대/축소 (passive 가 아니어야 페이지 스크롤을 막을 수 있다)
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const onWheel = (e: WheelEvent) => {
      if (!natRef.current.w) return;
      e.preventDefault();
      const k = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015));
      fittedRef.current = false;
      applyZoom(zoomRef.current * k, e.clientX, e.clientY);
    };
    box.addEventListener("wheel", onWheel, { passive: false });
    return () => box.removeEventListener("wheel", onWheel);
  }, [applyZoom]);

  // ------------------------------------------------------------ 칠하기
  useEffect(() => {
    if (!drawn) return;
    const svg = boxRef.current?.querySelector("svg");
    if (!svg) return;
    const nodes = nodesRef.current;
    const started = data.stages.some((s) => toneOfStage(s) !== "pending");
    const allDone = data.stages.length > 0 && data.stages.every((s) => s.state === "done" || s.state === "repeat");

    nodes.forEach((g, id) => {
      g.querySelectorAll(".cfv-deco").forEach((n) => n.remove());
      ALL_TONES.forEach((t) => g.classList.remove(`cfv-t-${t}`));
      g.classList.remove("cfv-neutral", "cfv-lit");
      const t = nodeTone.get(id);
      if (t) {
        g.classList.add(`cfv-t-${t}`);
        g.style.setProperty("--c", TONE_COLOR[t]);
      } else {
        g.classList.add("cfv-neutral");
        g.style.removeProperty("--c");
        if ((id === "S" || id === "A") && started) g.classList.add("cfv-lit");
        if (id === "M" && allDone) g.classList.add("cfv-lit");
        // 단계에 안 걸린 칸(예: 데이터에 없는 단계)은 아직 안 한 칸처럼 흐리게
        if (stageOfNode(id)) {
          g.classList.remove("cfv-neutral");
          g.classList.add("cfv-t-pending");
          g.style.setProperty("--c", TONE_COLOR.pending);
        }
      }
      const shape = g.querySelector<SVGGraphicsElement>(".cfv-shape");
      if (!shape) return;
      // 진행 중: 왼쪽 → 오른쪽으로 훑는 빛
      if (t === "active") {
        const bb = shape.getBBox();
        const clip = document.createElementNS(SVGNS, "clipPath");
        const clipId = `${uid}-clip-${id}`;
        clip.setAttribute("id", clipId);
        clip.setAttribute("class", "cfv-deco");
        const cl = shape.cloneNode(false) as SVGElement;
        cl.removeAttribute("class");
        clip.appendChild(cl);
        const sw = Math.max(24, bb.width * 0.45);
        const sweep = document.createElementNS(SVGNS, "rect");
        sweep.setAttribute("class", "cfv-deco cfv-sweep");
        sweep.setAttribute("x", String(bb.x - sw));
        sweep.setAttribute("y", String(bb.y));
        sweep.setAttribute("width", String(sw));
        sweep.setAttribute("height", String(bb.height));
        sweep.setAttribute("fill", `url(#${uid}-sweep)`);
        sweep.setAttribute("clip-path", `url(#${clipId})`);
        sweep.style.setProperty("--run", `${bb.width + sw}px`);
        sweep.style.pointerEvents = "none";
        // 텍스트 아래에 둔다
        shape.after(clip, sweep);
      }
    });

    // 인계 요청 배지: 그 단계의 판단 칸 오른쪽 위
    data.stages.forEach((st) => {
      if (st.handoff?.status !== "requested") return;
      const g = nodes.get(STAGE_FLOW[st.stage]?.judge ?? "");
      const shape = g?.querySelector<SVGGraphicsElement>(".cfv-shape");
      if (!g || !shape) return;
      const bb = shape.getBBox();
      const isDiamond = shape.tagName === "polygon";
      const bx = isDiamond ? bb.x + bb.width * 0.72 : bb.x + bb.width - 16;
      const by = bb.y - 9;
      const badge = document.createElementNS(SVGNS, "g");
      badge.setAttribute("class", "cfv-deco cfv-badge");
      const r = document.createElementNS(SVGNS, "rect");
      r.setAttribute("x", String(bx));
      r.setAttribute("y", String(by));
      r.setAttribute("width", "34");
      r.setAttribute("height", "17");
      r.setAttribute("rx", "8.5");
      const tx = document.createElementNS(SVGNS, "text");
      tx.setAttribute("x", String(bx + 17));
      tx.setAttribute("y", String(by + 12.5));
      tx.setAttribute("text-anchor", "middle");
      tx.setAttribute("font-size", "10.5");
      tx.setAttribute("font-weight", "700");
      tx.textContent = "인계";
      badge.append(r, tx);
      g.appendChild(badge);
    });

    // 선: 끝난 칸끼리(또는 끝난 칸 → 진행 중 칸) 이어진 선은 살짝 밝게
    const lit = (id: string) => {
      const t = nodeTone.get(id);
      if (t === "done" || t === "repeat") return true;
      return !t && nodes.get(id)?.classList.contains("cfv-lit");
    };
    svg.querySelectorAll<SVGPathElement>("path.flowchart-link").forEach((p) => {
      const from = /(?:^|\s)LS-(\S+)/.exec(p.getAttribute("class") ?? "")?.[1];
      const to = /(?:^|\s)LE-(\S+)/.exec(p.getAttribute("class") ?? "")?.[1];
      const on = !!from && !!to && lit(from) && (lit(to) || nodeTone.get(to) === "active");
      p.classList.toggle("cfv-edge-lit", on);
    });
  }, [drawn, data, nodeTone, uid]);

  // 고른 단계: 흰 빛 테두리
  useEffect(() => {
    if (!drawn) return;
    const sel = new Set(selectedStage ? nodesOfStage(selectedStage) : []);
    nodesRef.current.forEach((g, id) => g.classList.toggle("cfv-sel", sel.has(id)));
  }, [drawn, selectedStage]);

  // ------------------------------------------------------------ 끌기 / 누르기
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !boxRef.current) return;
    if ((e.target as Element).closest(".cfv-tools, .cfv-legend")) return;
    const box = boxRef.current;
    dragRef.current = { x: e.clientX, y: e.clientY, sl: box.scrollLeft, st: box.scrollTop, moved: false };
    const move = (ev: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = ev.clientX - d.x;
      const dy = ev.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) > 5) {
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
      window.removeEventListener("pointercancel", up);
      const d = dragRef.current;
      dragRef.current = null;
      setDragging(false);
      if (d?.moved) {
        suppressClick.current = true;
        window.setTimeout(() => (suppressClick.current = false), 0);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const onClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressClick.current) return;
    const g = (e.target as Element).closest<SVGGElement>("g.node");
    const id = g?.dataset.node;
    onPickRef.current(id ? stageOfNode(id) : null);
  };

  const step = (k: number) => {
    fittedRef.current = false;
    applyZoom(zoomRef.current * k);
  };

  const selTitle = selectedStage ? labelOf(nodesRef.current.get(STAGE_FLOW[selectedStage]?.judge ?? "")).title : "";
  const selTone = selectedStage ? stageTone.get(selectedStage) : undefined;

  return (
    <div className="cfv">
      <div ref={boxRef} className={`cfv-box ${dragging ? "dragging" : ""}`} onPointerDown={onPointerDown} onClick={onClick}>
        <div className="cfv-stage" />
      </div>
      {drawErr && <p className="cfv-msg cfv-err">오류: 흐름도를 못 그렸어요 ({drawErr})</p>}
      {!drawn && !drawErr && <p className="cfv-msg">흐름도 그리는 중…</p>}

      <div className="cfv-tools" role="toolbar" aria-label="흐름도 보기">
        <button type="button" aria-label="축소" onClick={() => step(1 / 1.2)}>
          −
        </button>
        <span className="cfv-zoom-val">{Math.round(zoom * 100)}%</span>
        <button type="button" aria-label="확대" onClick={() => step(1.2)}>
          +
        </button>
        <button
          type="button"
          onClick={() => {
            fittedRef.current = true;
            applyZoom(fitZoom());
          }}
        >
          맞춤
        </button>
        <button type="button" className="cfv-now" disabled={!focusStage} onClick={() => goFocus(true)}>
          ◎ 지금 단계로
        </button>
      </div>

      {selectedStage && (
        <div className="cfv-picked" style={{ ["--c" as string]: TONE_COLOR[selTone ?? "pending"] }}>
          <i /> {selTitle || selectedStage}
        </div>
      )}

      <div className="cfv-legend" aria-label="색 설명">
        <span>
          <i className="sw" style={{ ["--c" as string]: TONE_COLOR.done }} /> 완료
        </span>
        <span>
          <i className="sw" style={{ ["--c" as string]: TONE_COLOR.repeat }} /> 여러 번
        </span>
        <span>
          <i className="sw handoff" style={{ ["--c" as string]: TONE_COLOR.problem }} /> 불합격·인계
        </span>
        <span>
          <i className="sw active" style={{ ["--c" as string]: TONE_COLOR.active }} /> 진행 중
        </span>
        <span>
          <i className="sw pending" style={{ ["--c" as string]: TONE_COLOR.pending }} /> 안 함
        </span>
      </div>
    </div>
  );
}
