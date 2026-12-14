import { useMemo, useState } from "react";
import { Check, Hammer, PaintRoller, ScanSearch, ShieldCheck, Wind, type LucideIcon } from "lucide-react";
import { CAMERA_SPECS, INSPECTOR_SPECS, SHORT_TOOL_NAMES } from "../three/toolCatalog";

/**
 * 오른쪽 패널 공정 흐름도 (세부 공정 단위).
 * - 노드 = 시뮬레이터 공정 단계(B1~E4). 높이는 고정이고, 작업이 진행되면 노드 줄이 위로 올라가
 *   지금 공정이 늘 두 번째 줄에 보인다 (끝난 노드는 위로 빠지고 다음 노드가 아래에서 올라온다).
 * - 지나온 리본에는 위→아래로 흐르는 그라데이션.
 * - 노드를 누르면 그 공정에 쓰는 검사 모듈(CAM·INS)이 칩으로 펼쳐진다 (버튼을 늘리지 않는 모듈 선택기).
 * 롤백: RobotSimView 의 PROCESS_FLOW_PANEL = false, 또는 /tmp 백업의 묶음(5단계) 버전.
 */

export interface FlowStage {
  shortLabel: string;
  toolId?: string;
  inspector?: string;
  done: boolean;
  active: boolean;
}

const PHASE_ICON: Record<string, LucideIcon> = { A: ScanSearch, B: Hammer, C: Wind, D: PaintRoller, E: ShieldCheck };

const MODULE_NAME: Record<string, string> = Object.fromEntries(
  [...CAMERA_SPECS, ...INSPECTOR_SPECS].map((m) => [m.id, m.name_ko.split(" · ")[0]])
);

/** "CAM-2(UV), INS-4", "CAM-1~4, INS-1~5" → [{id, note}] */
export function parseModules(s?: string): Array<{ id: string; note?: string }> {
  if (!s) return [];
  const out: Array<{ id: string; note?: string }> = [];
  for (const part of s.split(",")) {
    const m = part.trim().match(/^(CAM|INS)-(\d)(?:~(\d))?(?:\((.+)\))?/);
    if (!m) continue;
    const a = +m[2], b = m[3] ? +m[3] : a;
    for (let i = a; i <= b; i++) out.push({ id: `${m[1]}-${i}`, note: m[4] });
  }
  return out;
}

const W = 280;
const ROW = 74;
const R = 21;
const XL = 52;
const XR = W - 52;
const VISIBLE = 5;
const TOP = 30;

const code = (s: string) => s.split("·")[0].trim();
const name = (s: string) => s.split("·")[1]?.trim() ?? s;

export function ProcessFlow({ stages, completed }: { stages: FlowStage[]; completed?: boolean }) {
  const [picked, setPicked] = useState<number | null>(null);
  const n = stages.length;
  const pos = stages.map((_, i) => ({ x: i % 2 === 0 ? XL : XR, y: TOP + i * ROW }));
  const H = TOP + Math.max(0, n - 1) * ROW + R + 34;
  const viewH = TOP + (VISIBLE - 1) * ROW + R + 12;
  const activeIdx = stages.findIndex((s) => s.active);
  let litTo = activeIdx;
  if (litTo < 0) litTo = completed ? n - 1 : stages.reduce((a, s, i) => (s.done ? i : a), -1);
  // 지금 공정이 두 번째 줄에 오도록 위로 민다
  const focusIdx = activeIdx >= 0 ? activeIdx : completed ? n - 1 : 0;
  const maxOff = Math.max(0, H - viewH);
  const off = Math.max(0, Math.min(maxOff, (focusIdx - 1) * ROW));

  const seg = (i: number) => {
    const a = pos[i], b = pos[i + 1];
    return `M${a.x},${a.y} C${a.x},${a.y + ROW * 0.6} ${b.x},${b.y - ROW * 0.6} ${b.x},${b.y}`;
  };
  const lead = pos.length ? `M${pos[0].x},${-ROW} L${pos[0].x},${pos[0].y}` : "";
  const tailEnd = pos[n - 1];
  const tail = tailEnd ? `M${tailEnd.x},${tailEnd.y} L${tailEnd.x},${H + ROW}` : "";
  const paths = [lead, ...pos.slice(0, -1).map((_, i) => seg(i))];

  const show = picked ?? (activeIdx >= 0 ? activeIdx : null);
  const showStage = show != null ? stages[show] : null;
  const mods = useMemo(() => parseModules(showStage?.inspector), [showStage?.inspector]);

  if (!n) return null;
  return (
    <div className="pflow">
      <div className="pflow-view" style={{ height: viewH }}>
        <svg viewBox={`0 0 ${W} ${viewH}`} width="100%" height={viewH} style={{ display: "block", overflow: "hidden" }} aria-label="공정 흐름도">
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
          <g className="pflow-track" style={{ transform: `translateY(${-off}px)` }}>
            {[...paths, tail].map((d, k) => (
              <path key={`bg${k}`} d={d} fill="none" stroke="#16212e" strokeWidth={14} strokeLinecap="round" />
            ))}
            {paths.map((d, k) => {
              if (k > litTo) {
                if (k === litTo + 1 && activeIdx >= 0)
                  return <path key={`nx${k}`} d={d} fill="none" stroke="#22a6c8" strokeOpacity={0.35} strokeWidth={5} strokeLinecap="round" strokeDasharray="3 9" className="pflow-dash" />;
                return null;
              }
              return (
                <g key={`lit${k}`}>
                  <path d={d} fill="none" stroke="url(#pflowLit)" strokeWidth={14} strokeLinecap="round" />
                  <path d={d} fill="none" stroke="url(#pflowSheen)" strokeWidth={7} strokeLinecap="round" />
                </g>
              );
            })}
            {completed && <path d={tail} fill="none" stroke="url(#pflowLit)" strokeWidth={14} strokeLinecap="round" />}

            {stages.map((st, i) => {
              const { x, y } = pos[i];
              const left = x === XL;
              const tx = left ? x + R + 12 : x - R - 12;
              const anchor = left ? "start" : "end";
              const c = code(st.shortLabel);
              const ph = c[0];
              const Icon = PHASE_ICON[ph] ?? ShieldCheck;
              const isPick = show === i;
              const iconColor = st.active ? "#fff" : st.done ? "#0f3b57" : "#5b6b80";
              const tool = st.toolId ? SHORT_TOOL_NAMES[st.toolId] : "";
              return (
                <g key={i} className="pflow-node" onClick={() => setPicked((p) => (p === i ? null : i))}>
                  {st.active && <circle cx={x} cy={y} r={R + 6} fill="none" stroke="#fb923c" strokeWidth={2} className="pflow-pulse" />}
                  {isPick && !st.active && <circle cx={x} cy={y} r={R + 5} fill="none" stroke="#7cf7ff" strokeWidth={1.5} strokeDasharray="3 3" />}
                  <circle cx={x} cy={y} r={R + 3.5} fill={st.active ? "#7c2d12" : st.done ? "#1e6f93" : "#1b2532"} />
                  <circle cx={x} cy={y} r={R} fill={st.active ? "url(#pflowNodeAct)" : st.done ? "url(#pflowNodeDone)" : "#0e151e"}
                    stroke={st.active ? "#fed7aa" : st.done ? "#e0f2fe" : "#2a3646"} strokeWidth={1.5} filter="url(#pflowShadow)" />
                  <Icon x={x - 10} y={y - 10} size={20} strokeWidth={1.8} color={iconColor} />
                  {st.done && !st.active && (
                    <g>
                      <circle cx={x + R * 0.72} cy={y - R * 0.72} r={7} fill="#10b981" stroke="#0b1118" strokeWidth={2} />
                      <Check x={x + R * 0.72 - 5} y={y - R * 0.72 - 5} size={10} strokeWidth={3.2} color="#fff" />
                    </g>
                  )}
                  <text x={tx} y={y - 2} textAnchor={anchor} className={`pflow-title ${st.active ? "act" : st.done ? "done" : ""}`}>
                    {c} · {name(st.shortLabel)}
                  </text>
                  <text x={tx} y={y + 14} textAnchor={anchor} className={`pflow-desc ${st.active ? "act" : ""}`}>
                    {st.active ? `진행 중 · ${tool}` : st.done ? "완료" : tool}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      </div>
      <div className="pflow-mods">
        {showStage ? (
          <>
            <span className="pflow-mods-k">{code(showStage.shortLabel)} 검사 모듈</span>
            {mods.length ? (
              mods.map((m) => (
                <span key={m.id + (m.note ?? "")} className="pflow-chip" title={MODULE_NAME[m.id] ?? m.id}>
                  <b>{m.id}</b>
                  {MODULE_NAME[m.id] ?? ""}
                  {m.note ? ` · ${m.note}` : ""}
                </span>
              ))
            ) : (
              <span className="pflow-mods-none">기록 로그만 사용</span>
            )}
          </>
        ) : (
          <span className="pflow-mods-none">노드를 누르면 그 공정의 검사 모듈이 보여요</span>
        )}
      </div>
    </div>
  );
}
