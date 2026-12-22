import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Hammer, PaintRoller, ScanSearch, ShieldCheck, Thermometer, Wind, type LucideIcon } from "lucide-react";
import { PROCESS_SPECS, type FlowchartProcessSpec } from "../../../shared/domain/process";
import { CAMERA_SPECS, INSPECTOR_SPECS } from "../../tooling/domain/toolCatalog";
import type { PipelineStatus } from "../application/DefectPipeline";

/**
 * 공정 흐름 (frontend 기준으로 다시 만듦, 2026-12-14).
 * - 노드 = 흐름도 기준 4대 공정 · 15개 노드 (mockData PROCESS_SPECS: B1 … E4·E5). 텔레메트리 표와 같은 목록.
 *   전공정 시뮬레이터의 단계(DefectPipeline stage.node)를 노드에 묶는다. D1은 스트라이프·스프레이 두 단계가 한 노드.
 *   A·인지 / B0·탈지 같은 앞 단계는 맨 위 '준비' 노드.
 * - 판단 노드(BE·D0 환경 확인, E4·E5 품질 판정)는 마름모. 지금 공정은 주황, 끝난 리본은 위→아래 흐르는 그라데이션.
 * - 흐름도 칸은 사용자가 스크롤해서 다음 공정들을 볼 수 있다 (2026-12-15). 지금 노드가 바뀌면 둘째 줄로
 *   부드럽게 따라가되, 사용자가 방금(FOLLOW_PAUSE_MS) 스크롤했으면 따라가지 않는다. 오른쪽 패널 자체는 스크롤 없음.
 * - 노드를 누르면 판정 기준 + 공구 + 검사 장비(CAM-1~4 · INS-1~5) 칩.
 * 롤백: RobotSimView 에서 <ProcessFlow> 카드를 지우면 된다.
 */

type NodeState = "idle" | "done" | "active";
interface FlowNode {
  key: string;
  code: string;
  title: string;
  phase: string;
  spec?: FlowchartProcessSpec;
  gate: boolean;
  state: NodeState;
  /** 노드 안 단계 수 · 끝난 단계 수 (D1처럼 여러 단계일 때) */
  sub?: [number, number];
}

const SHORT: Record<string, string> = {
  B1: "슬래그 치핑", B2: "스패터·국소 연삭", B3: "비드 덧살 연삭", B4: "모서리 라운딩", B5: "녹 국부 전처리",
  BE: "블라스팅 환경", "B6·Q1": "블라스팅·청정도", C1: "분진 제거", C2: "유분·염분 제거",
  D0: "도장 환경", D1: "층별 도장", E1: "표면 확인", E2: "도막 두께", E3: "도장 결함 판별", "E4·E5": "판정·재작업",
};
const GATES = new Set(["BE", "D0", "E4·E5"]);
const PHASE_SHORT: Record<string, string> = { "① 표면처리": "① 표면처리", "② 청소": "② 청소", "③ 도장": "③ 도장", "④ 검사·후속": "④ 검사·후속" };

function iconFor(code: string): LucideIcon {
  if (code === "준비") return ScanSearch;
  if (code === "BE" || code === "D0") return Thermometer;
  if (code[0] === "B") return Hammer;
  if (code[0] === "C") return Wind;
  if (code[0] === "D") return PaintRoller;
  return ShieldCheck;
}

const MODULE_NAME: Record<string, string> = Object.fromEntries(
  [...CAMERA_SPECS, ...INSPECTOR_SPECS].map((m) => [m.id, m.name_ko.split(" · ")[0]])
);

/** "CAM-2(UV), INS-4", "CAM-1~4", "층수 로그, CAM-2(누락)" → 장비 칩 + 그 밖의 글 */
function parseModules(s?: string): Array<{ id: string; note?: string; plain?: boolean }> {
  if (!s) return [];
  const out: Array<{ id: string; note?: string; plain?: boolean }> = [];
  for (const raw of s.split(",")) {
    const part = raw.trim();
    const m = part.match(/^(CAM|INS)-(\d)(?:~(\d))?(?:\((.+)\))?/);
    if (!m) {
      if (part && part !== "—") out.push({ id: part, plain: true });
      continue;
    }
    const a = +m[2], b = m[3] ? +m[3] : a;
    for (let i = a; i <= b; i++) out.push({ id: `${m[1]}-${i}`, note: m[4] });
  }
  return out;
}

export function buildFlowNodes(status: PipelineStatus | null, override?: Record<string, NodeState>): FlowNode[] {
  const stages = status?.stages ?? [];
  const known = new Set(PROCESS_SPECS.map((s) => s.node));
  const stateOf = (list: typeof stages): { state: NodeState; sub?: [number, number] } => {
    // 녹화 재생은 단계 하나만 돌리므로, 그 밖의 단계를 완료로 칠하지 않는다
    if (!list.length) return { state: status?.completed && !status.scenarioLabel?.startsWith("녹화 재생") ? "done" : "idle" };
    const done = list.filter((s) => s.done).length;
    const state: NodeState = list.some((s) => s.active) ? "active" : done === list.length ? "done" : "idle";
    return { state, sub: list.length > 1 ? [list.length, done] : undefined };
  };
  const nodes: FlowNode[] = [];
  const pre = stages.filter((s) => !s.node || !known.has(s.node));
  if (pre.length) {
    const st = stateOf(pre);
    nodes.push({
      key: "pre", code: "준비", title: pre.map((s) => s.shortLabel.split("·")[1] ?? s.shortLabel).join(" · "),
      phase: "준비", gate: false, ...st,
    });
  }
  for (const spec of PROCESS_SPECS) {
    const st = stateOf(stages.filter((s) => s.node === spec.node));
    nodes.push({
      key: spec.node, code: spec.node, title: SHORT[spec.node] ?? spec.name, phase: spec.phase,
      spec, gate: GATES.has(spec.node), ...st,
      // 녹화 재생: 3D 동작이 아니라 시나리오 기록을 따른다
      ...(override && { state: override[spec.node] ?? "idle" }),
    });
  }
  return nodes;
}

const W = 280;
const ROW = 62;
const R = 18;
const XL = 44;
const XR = W - 44;
const TOP = 26;
/** 사용자가 직접 스크롤한 뒤 자동 따라가기를 멈추는 시간 */
const FOLLOW_PAUSE_MS = 8000;

export function ProcessFlow({ status, override }: { status: PipelineStatus | null; override?: Record<string, NodeState> }) {
  const [picked, setPicked] = useState<string | null>(null);
  const nodes = useMemo(() => buildFlowNodes(status, override), [status, override]);
  const completed = !!status?.completed && !status.scenarioLabel?.startsWith("녹화 재생");
  const n = nodes.length;
  const pos = nodes.map((_, i) => ({ x: i % 2 === 0 ? XL : XR, y: TOP + i * ROW }));
  const H = TOP + Math.max(0, n - 1) * ROW + R + 30;
  const activeIdx = nodes.findIndex((s) => s.state === "active");
  let litTo = activeIdx;
  if (litTo < 0) litTo = completed ? n - 1 : nodes.reduce((a, s, i) => (s.state === "done" ? i : a), -1);
  const focusIdx = activeIdx >= 0 ? activeIdx : completed ? n - 1 : Math.max(0, litTo);
  const viewRef = useRef<HTMLDivElement>(null);
  const userAt = useRef(0);
  const markUser = () => { userAt.current = performance.now(); };
  useEffect(() => {
    const el = viewRef.current;
    if (!el || performance.now() - userAt.current < FOLLOW_PAUSE_MS) return;
    el.scrollTo({ top: Math.max(0, (focusIdx - 1) * ROW * (el.clientWidth / W)), behavior: "smooth" });
  }, [focusIdx]);

  const seg = (i: number) => {
    const a = pos[i], b = pos[i + 1];
    return `M${a.x},${a.y} C${a.x},${a.y + ROW * 0.6} ${b.x},${b.y - ROW * 0.6} ${b.x},${b.y}`;
  };
  const lead = pos.length ? `M${pos[0].x},${-ROW} L${pos[0].x},${pos[0].y}` : "";
  const tailEnd = pos[n - 1];
  const tail = tailEnd ? `M${tailEnd.x},${tailEnd.y} L${tailEnd.x},${H + ROW}` : "";
  const paths = [lead, ...pos.slice(0, -1).map((_, i) => seg(i))];

  const show = picked ? nodes.find((s) => s.key === picked) ?? null : activeIdx >= 0 ? nodes[activeIdx] : null;
  const mods = useMemo(() => parseModules(show?.spec?.inspector), [show?.spec?.inspector]);

  if (!n) return null;
  return (
    <div className="pflow">
      <div className="pflow-view" ref={viewRef} onWheel={markUser} onTouchMove={markUser} onPointerDown={markUser} onKeyDown={markUser} tabIndex={0}>
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: "block", overflow: "hidden", aspectRatio: `${W} / ${H}` }} aria-label="공정 흐름도">
          <defs>
            <linearGradient id="pflowLit" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2={H}>
              <stop offset="0" stopColor="#67e8f9" />
              <stop offset="0.5" stopColor="#22a6c8" />
              <stop offset="1" stopColor="#1e40af" />
            </linearGradient>
            <linearGradient id="pflowSheen" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2={ROW * 1.4}>
              <stop offset="0" stopColor="#ffffff" stopOpacity="0" />
              <stop offset="0.5" stopColor="#e0f7ff" stopOpacity="0.85" />
              <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
              <animateTransform attributeName="gradientTransform" type="translate" from={`0 ${-ROW * 1.4}`} to={`0 ${H}`} dur={`${Math.max(2.5, H / 260)}s`} repeatCount="indefinite" />
            </linearGradient>
            <radialGradient id="pflowNodeAct" cx="0.35" cy="0.3" r="0.8">
              <stop offset="0" stopColor="#fdba74" />
              <stop offset="1" stopColor="#ea580c" />
            </radialGradient>
            <radialGradient id="pflowNodeDone" cx="0.35" cy="0.3" r="0.8">
              <stop offset="0" stopColor="#e0f2fe" />
              <stop offset="1" stopColor="#b6d4e6" />
            </radialGradient>
            <filter id="pflowShadow" x="-50%" y="-50%" width="200%" height="200%">
              <feDropShadow dx="0" dy="3" stdDeviation="3" floodColor="#000" floodOpacity="0.55" />
            </filter>
          </defs>
          <g className="pflow-track">
            {[...paths, tail].map((d, k) => (
              <path key={`bg${k}`} d={d} fill="none" stroke="#16212e" strokeWidth={12} strokeLinecap="round" />
            ))}
            {paths.map((d, k) => {
              if (k > litTo) {
                if (k === litTo + 1 && activeIdx >= 0)
                  return <path key={`nx${k}`} d={d} fill="none" stroke="#22a6c8" strokeOpacity={0.35} strokeWidth={4} strokeLinecap="round" strokeDasharray="3 9" className="pflow-dash" />;
                return null;
              }
              return (
                <g key={`lit${k}`}>
                  <path d={d} fill="none" stroke="url(#pflowLit)" strokeWidth={12} strokeLinecap="round" />
                  <path d={d} fill="none" stroke="url(#pflowSheen)" strokeWidth={6} strokeLinecap="round" />
                </g>
              );
            })}
            {completed && <path d={tail} fill="none" stroke="url(#pflowLit)" strokeWidth={12} strokeLinecap="round" />}

            {nodes.map((st, i) => {
              const { x, y } = pos[i];
              const left = x === XL;
              const tx = left ? x + R + 12 : x - R - 12;
              const anchor = left ? "start" : "end";
              const Icon = iconFor(st.code);
              const act = st.state === "active", done = st.state === "done";
              const isPick = show?.key === st.key;
              const iconColor = act ? "#fff" : done ? "#0f3b57" : "#5b6b80";
              const phaseStart = i === 0 || nodes[i - 1].phase !== st.phase;
              const tool = st.spec?.tool && st.spec.tool !== "—" ? st.spec.tool.split(/[,→]/)[0].trim() : st.gate ? "판단 · 안 되면 대기" : "";
              const shape = (r: number, props: React.SVGProps<SVGElement>) =>
                st.gate
                  ? <rect x={x - r * 0.86} y={y - r * 0.86} width={r * 1.72} height={r * 1.72} rx={4} transform={`rotate(45 ${x} ${y})`} {...(props as React.SVGProps<SVGRectElement>)} />
                  : <circle cx={x} cy={y} r={r} {...(props as React.SVGProps<SVGCircleElement>)} />;
              return (
                <g key={st.key} className="pflow-node" onClick={() => setPicked((p) => (p === st.key ? null : st.key))}>
                  {phaseStart && st.phase !== "준비" && (
                    <text x={tx} y={y - 21} textAnchor={anchor} className="pflow-phase">
                      {PHASE_SHORT[st.phase] ?? st.phase}
                    </text>
                  )}
                  {act && shape(R + 6, { fill: "none", stroke: "#fb923c", strokeWidth: 2, className: "pflow-pulse" })}
                  {isPick && !act && shape(R + 5, { fill: "none", stroke: "#7cf7ff", strokeWidth: 1.5, strokeDasharray: "3 3" })}
                  {shape(R + 3, { fill: act ? "#7c2d12" : done ? "#1e6f93" : "#1b2532" })}
                  {shape(R, {
                    fill: act ? "url(#pflowNodeAct)" : done ? "url(#pflowNodeDone)" : "#0e151e",
                    stroke: act ? "#fed7aa" : done ? "#e0f2fe" : "#2a3646", strokeWidth: 1.5, filter: "url(#pflowShadow)",
                  })}
                  <Icon x={x - 9} y={y - 9} size={18} strokeWidth={1.8} color={iconColor} />
                  {done && (
                    <g>
                      <circle cx={x + R * 0.75} cy={y - R * 0.75} r={6.5} fill="#10b981" stroke="#0b1118" strokeWidth={2} />
                      <Check x={x + R * 0.75 - 4.5} y={y - R * 0.75 - 4.5} size={9} strokeWidth={3.2} color="#fff" />
                    </g>
                  )}
                  <text x={tx} y={y - 2} textAnchor={anchor} className={`pflow-title ${act ? "act" : done ? "done" : ""}`}>
                    <tspan className="pflow-code">{st.code}</tspan> {st.title}
                  </text>
                  <text x={tx} y={y + 13} textAnchor={anchor} className={`pflow-desc ${act ? "act" : ""}`}>
                    {act
                      ? `진행 중${st.sub ? ` ${st.sub[1] + 1}/${st.sub[0]}` : ""} · ${status?.motionLabel && status.motionLabel !== "-" ? status.motionLabel : tool}`
                      : done ? "완료" : tool}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      </div>
      <div className="pflow-mods">
        {show?.spec ? (
          <>
            <div className="pflow-mods-head">
              <span className="pflow-mods-k">{show.code} · {show.spec.name}</span>
              <span className="pflow-mods-crit">기준 {show.spec.criteria}</span>
            </div>
            <div className="pflow-mods-row">
              {show.spec.tool !== "—" && <span className="pflow-chip tool">{show.spec.tool}</span>}
              {mods.map((m) =>
                m.plain ? (
                  <span key={m.id} className="pflow-chip plain">{m.id}</span>
                ) : (
                  <span key={m.id + (m.note ?? "")} className="pflow-chip" title={MODULE_NAME[m.id] ?? m.id}>
                    <b>{m.id}</b>
                    {MODULE_NAME[m.id] ?? ""}
                    {m.note ? ` · ${m.note}` : ""}
                  </span>
                )
              )}
            </div>
          </>
        ) : show ? (
          <span className="pflow-mods-none">준비 단계 · {show.title}</span>
        ) : (
          <span className="pflow-mods-none">노드를 누르면 판정 기준·공구·검사 장비가 보여요</span>
        )}
      </div>
    </div>
  );
}
