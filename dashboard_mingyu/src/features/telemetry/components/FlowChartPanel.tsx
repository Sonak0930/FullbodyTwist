/**
 * 텔레메트리: 보호도장 작업 흐름도 (Mermaid) 에 지금 단계 불 켜기.
 * - 흐름도는 처음 한 번만 그린다 (mermaid · ELK 는 이 칸을 열 때 불러옴).
 * - 백엔드 /status 의 current_step(판단 기록 마지막 줄)으로 지금 칸·지난 칸을 칠한다.
 * - 색만으로 구분하지 않게 위에 글로도 "지금: …" 을 쓴다.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { GitBranch, RefreshCw } from "lucide-react";
import { BackendClient, stageName, type BStatus } from "../api/backendClient";
import { FLOW_MMD, KIND_LABEL, flowStateOf } from "../flow/coatingFlow";

const POLL_MS = 3000;

let mermaidReady: Promise<typeof import("mermaid").default> | null = null;
function loadMermaid() {
  if (!mermaidReady) {
    mermaidReady = (async () => {
      const [{ default: mermaid }, { default: elkLayouts }] = await Promise.all([
        import("mermaid"),
        import("@mermaid-js/layout-elk"),
      ]);
      mermaid.registerLayoutLoaders(elkLayouts);
      mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: "default" });
      return mermaid;
    })();
  }
  return mermaidReady;
}

/** 칸 색: mermaid 가 classDef 를 id 선택자 + !important 로 넣어서, 모양 요소에 직접 important 로 덮는다 */
const PAINT: Record<string, { fill: string; stroke: string; width?: string }> = {
  done: { fill: "#dff0e2", stroke: "#5f9a68" },
  current: { fill: "#fff3ea", stroke: "#e76624", width: "3.5px" },
  wait: { fill: "#fdf6e9", stroke: "#c9a86a", width: "3.5px" },
  review: { fill: "#fff6dc", stroke: "#d28e05", width: "3.5px" },
};
function paint(g: SVGGElement, kind: keyof typeof PAINT | null) {
  g.querySelectorAll<SVGElement>("rect, polygon, path, circle").forEach((el) => {
    if (el.closest("g.label")) return; // 글자 칸은 그대로
    for (const prop of ["fill", "stroke", "stroke-width"]) el.style.removeProperty(prop);
    if (!kind) return;
    const c = PAINT[kind];
    el.style.setProperty("fill", c.fill, "important");
    el.style.setProperty("stroke", c.stroke, "important");
    if (c.width) el.style.setProperty("stroke-width", c.width, "important");
  });
}

/** 그려진 SVG 에서 칸 이름(B1, B1a …) → 그 칸의 <g> */
function nodeMap(svg: SVGSVGElement): Map<string, SVGGElement> {
  const m = new Map<string, SVGGElement>();
  svg.querySelectorAll<SVGGElement>("g.node").forEach((g) => {
    const hit = /flowchart-([A-Za-z0-9_]+)-\d+$/.exec(g.id);
    if (hit) m.set(hit[1], g);
  });
  return m;
}

export function FlowChartPanel({ baseUrl }: { baseUrl: string }) {
  const client = useMemo(() => new BackendClient(baseUrl), [baseUrl]);
  const boxRef = useRef<HTMLDivElement>(null);
  const nodesRef = useRef<Map<string, SVGGElement>>(new Map());
  const [drawn, setDrawn] = useState(false);
  const [drawErr, setDrawErr] = useState("");
  const [st, setSt] = useState<BStatus | null>(null);
  const [stErr, setStErr] = useState("");
  const [follow, setFollow] = useState(true);

  // 흐름도 그리기 (한 번)
  useEffect(() => {
    let alive = true;
    loadMermaid()
      .then((mermaid) => mermaid.render(`coatflow-${Date.now()}`, FLOW_MMD))
      .then(({ svg }) => {
        if (!alive || !boxRef.current) return;
        boxRef.current.innerHTML = svg;
        const el = boxRef.current.querySelector("svg");
        if (el) nodesRef.current = nodeMap(el); // 크기는 mermaid 가 정한 그대로 (넘치면 칸 안에서 스크롤)
        setDrawn(true);
      })
      .catch((e) => alive && setDrawErr(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, []);

  // 상태 받아 오기
  useEffect(() => {
    let alive = true;
    const tick = () =>
      client
        .get<BStatus>("/status")
        .then((s) => {
          if (!alive) return;
          setSt(s);
          setStErr("");
        })
        .catch((e) => alive && setStErr(e instanceof Error ? e.message : String(e)));
    void tick();
    const id = window.setInterval(tick, POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [client]);

  const flow = useMemo(() => flowStateOf(st), [st]);

  // 칸 칠하기
  useEffect(() => {
    if (!drawn) return;
    const nodes = nodesRef.current;
    nodes.forEach((g) => {
      g.classList.remove("fc-current", "fc-done");
      paint(g, null);
    });
    flow.done.forEach((n) => {
      const g = nodes.get(n);
      if (!g) return;
      g.classList.add("fc-done");
      paint(g, "done");
    });
    const cur = flow.current ? nodes.get(flow.current) : undefined;
    if (cur) {
      cur.classList.add("fc-current");
      paint(cur, flow.kind === "review" ? "review" : flow.kind === "wait" ? "wait" : "current");
      const box = boxRef.current;
      if (follow && box) {
        const b = box.getBoundingClientRect();
        const r = cur.getBoundingClientRect();
        box.scrollTo({ top: box.scrollTop + (r.top - b.top) - b.height / 2 + r.height / 2, behavior: "smooth" });
      }
    }
  }, [drawn, flow, follow]);

  const run = st?.run;
  const nowText = flow.current
    ? `${flow.stage ? `${stageName(flow.stage)} · ` : ""}${flow.kind ? KIND_LABEL[flow.kind] : ""}${flow.attempt ? ` (${flow.attempt}회차)` : ""}`
    : st?.current_step
      ? `${st.current_step.node} — 흐름도에 맞는 칸 없음`
      : "판단 기록 없음";

  return (
    <div className="panel flow-panel">
      <div className="block-head">
        <h3>
          <GitBranch size={16} /> 작업 흐름도 · 지금 단계
          {run && <span className="text-muted"> · 작업 {run.run_id} · {run.cell_id ?? "-"}</span>}
        </h3>
        <div className="toolbar-group">
          <label className="flow-follow">
            <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> 지금 칸 따라가기
          </label>
        </div>
      </div>

      <div className="flow-now" aria-live="polite">
        <span className={`flow-dot ${flow.kind === "review" ? "review" : flow.kind === "wait" ? "wait" : ""}`} />
        <strong>지금: {nowText}</strong>
        {flow.reason && <span className="text-muted"> · {flow.reason}</span>}
        {st && st.waiting_reviews > 0 && <span className="lvl-tag lvl-warning">관리자 확인 대기 {st.waiting_reviews}건</span>}
        {flow.t && <span className="text-muted flow-t">{flow.t.slice(11, 19)}</span>}
      </div>

      <div className="flow-legend">
        <span>
          <i className="sw cur" /> 지금 칸
        </span>
        <span>
          <i className="sw done" /> 지난 칸
        </span>
        <span>
          <i className="sw wait" /> 환경 대기
        </span>
        <span>
          <i className="sw review" /> 관리자 확인 대기
        </span>
      </div>

      {stErr && (
        <p className="text-danger">
          <RefreshCw size={12} /> 상태를 못 받았어요: {stErr}
        </p>
      )}
      {drawErr && <p className="text-danger">흐름도를 못 그렸어요: {drawErr}</p>}
      {!drawn && !drawErr && <p className="text-muted">흐름도 그리는 중…</p>}
      <div ref={boxRef} className="flow-svg" />

      <p className="cr-note">
        ④ 검사 및 후속 조치(E1~E5)는 백엔드에 아직 그 단계 기록이 없어서 불이 들어오지 않아요. 단계별 재검사는 흐름도의 '재인식 및 검사' 점선처럼
        판단 칸으로 돌아가 표시돼요.
      </p>
    </div>
  );
}
