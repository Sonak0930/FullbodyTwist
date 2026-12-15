/**
 * 운영 화면용 작업 흐름도 (실제 /status 데이터).
 * - 정해진 영역 안에서만 마우스로 끌어서 옮긴다. 기본은 지금 칸을 따라간다 (끌면 꺼짐, "지금 칸으로" 로 복귀)
 * - 색은 지금 칸 하나만. 지난 칸 초록 테두리, 대기·확인 필요 노랑, 나머지 회색. 지금 공정에서 먼 공정은 흐리게
 * - 칸을 누르면 onPick 으로 알려준다 (오른쪽의 단계별 진행률이 그 단계를 강조)
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { GitBranch } from "lucide-react";
import type { BStatus } from "../api/backendClient";
import { FLOW_MMD, flowStateOf } from "../flow/coatingFlow";
import { buildGridSvg } from "../flow/gridLayout";
import { CUR_COLOR, applyFocus, labelOf, loadMermaid, nodeMap, styleNode, type Paint } from "./FlowControlPreview";
import "../flowControlPreview.css";

export interface PickedNode {
  id: string;
  title: string;
}

export function LiveFlowPanel({ s, picked, onPick }: { s: BStatus | null; picked: PickedNode | null; onPick: (n: PickedNode | null) => void }) {
  const fs = useMemo(() => flowStateOf(s), [s]);
  const paint: Paint = fs.kind === "review" ? "review" : fs.current === "BEa" || fs.current === "D0a" ? "wait" : "current";
  const boxRef = useRef<HTMLDivElement>(null);
  const nodesRef = useRef<Map<string, SVGGElement>>(new Map());
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;
  const [drawn, setDrawn] = useState(false);
  const [drawErr, setDrawErr] = useState("");
  const [zoom, setZoom] = useState(1); // 1 = 영역 너비에 맞춤
  const [boxW, setBoxW] = useState(0);
  const [follow, setFollow] = useState(true);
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

  // 흐름도는 처음 한 번만 그린다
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
          g.addEventListener("click", () => onPickRef.current({ id, title: labelOf(g).title }));
        });
        setDrawn(true);
      })
      .catch((e) => alive && setDrawErr(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const svg = boxRef.current?.querySelector("svg");
    if (!svg || !boxW) return;
    svg.style.width = `${Math.max(320, (boxW - 24) * zoom)}px`;
    svg.style.height = "auto";
    svg.style.maxWidth = "none";
  }, [drawn, zoom, boxW]);

  // 상태가 바뀔 때마다 칠한다
  useEffect(() => {
    if (!drawn) return;
    const svg = boxRef.current?.querySelector("svg");
    if (!svg) return;
    const nodes = nodesRef.current;
    nodes.forEach((g, id) => {
      if (id === fs.current) styleNode(g, "cur", paint);
      else if (fs.done.includes(id)) styleNode(g, "done", paint);
      else styleNode(g, "todo", paint);
    });
    applyFocus(svg, nodes, fs.current ?? "S", paint);
  }, [drawn, fs, paint]);

  useEffect(() => {
    nodesRef.current.forEach((g, id) => g.classList.toggle("fp-picked", picked?.id === id));
  }, [drawn, picked]);

  const centerOn = (el: Element) => {
    const box = boxRef.current;
    if (!box) return;
    const b = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    box.scrollTo({
      top: box.scrollTop + (r.top - b.top) - b.height / 2 + r.height / 2,
      left: box.scrollLeft + (r.left - b.left) - b.width / 2 + r.width / 2,
      behavior: "smooth",
    });
  };

  useEffect(() => {
    if (!drawn || !boxW || !follow || !fs.current) return;
    const cur = nodesRef.current.get(fs.current);
    if (!cur) return;
    const id = window.setTimeout(() => centerOn(cur), 60);
    return () => window.clearTimeout(id);
  }, [drawn, fs.current, zoom, boxW, follow]); // eslint-disable-line react-hooks/exhaustive-deps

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

  return (
    <div className="panel ctl-flow" style={{ ["--cur" as string]: CUR_COLOR[paint] }}>
      <div className="block-head">
        <h3>
          <GitBranch size={16} /> 작업 흐름도
        </h3>
        <div className="fp-zoom">
          <span className="kpi-sub">끌어서 옮기고, 칸을 누르면 단계 진행률이 강조돼요</span>
          <button type="button" className="btn btn-xs btn-ghost" aria-label="축소" onClick={() => setZoom((z) => Math.max(0.8, Math.round((z - 0.2) * 10) / 10))}>
            −
          </button>
          <span className="fp-zoom-val">{Math.round(zoom * 100)}%</span>
          <button type="button" className="btn btn-xs btn-ghost" aria-label="확대" onClick={() => setZoom((z) => Math.min(2.4, Math.round((z + 0.2) * 10) / 10))}>
            +
          </button>
          <button type="button" className={`btn btn-xs ${follow ? "btn-ghost" : "btn-primary"}`} onClick={() => setFollow(true)}>
            {follow ? "지금 칸 따라가는 중" : "◎ 지금 칸으로"}
          </button>
        </div>
      </div>
      <div className="fp-legend">
        <span>
          <i className="sw cur" /> 지금 칸
        </span>
        <span>
          <i className="sw done" /> 끝난 칸
        </span>
        <span>
          <i className="sw todo" /> 아직
        </span>
        <span>
          <i className="sw review" /> 확인·대기
        </span>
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
  );
}
