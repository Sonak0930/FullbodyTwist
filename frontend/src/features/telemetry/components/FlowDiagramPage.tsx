/**
 * 칸(run) 하나의 작업 흐름을 머메이드로 보여 주는 화면.
 * DB 포함 관계: run > stage(16단계) > attempt(회차) > step(칸확인·검출·작업판단·환경검사·작업·검사·관리자확인·종료)
 *
 * - 맨 위: 이 칸 요약 (칸 이름, 작업 번호, 결과, 지금 무엇을 하는지)
 * - 단계 줄: 16단계를 한 줄로. 지금 단계 주황, 끝난 단계 초록, 건너뛴 단계 점선, 아직 회색. 누르면 그 단계를 연다
 * - 왼쪽: 작업 흐름도를 큰 칸 6개로 나눈 3D 캐러셀 (FlowCarousel). 블록을 누르면 그 단계를 오른쪽 탭에 연다
 * - 오른쪽: 고른 단계의 회차·스텝 흐름도 (DB steps 로 그때그때 그림). 지금 하고 있는 스텝은 주황으로 깜빡이고 따라간다
 *
 * 연결: ControlShell 이 { s, picked, onPick, steps, insp } 를 넘긴다. steps 가 없으면 오른쪽은 안내만 보인다.
 * 이 파일은 읽기만 한다 (백엔드 호출 없음).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ListTree, X } from "lucide-react";
import { BackendClient, type BEnv, type BImage, type BInspection, type BStatus, type BStep } from "../api/backendClient";
import { STAGES, stageLabel } from "../stages";
import { loadMermaid } from "./FlowControlPreview";
import type { PickedNode } from "./LiveFlowPanel";
import { StageCardList } from "./StageCardList";
import { demoCellAttempts, liveCellAttempts } from "../cellAttempts";
import type { CellAttemptData } from "../cellAttemptTypes";
import { AttemptMotorPanel } from "./AttemptMotorPanel";
import "../flowDiagramPage.css";

export interface FlowDiagramPageProps {
  s: BStatus | null;
  picked?: PickedNode | null;
  onPick?: (n: PickedNode | null) => void;
  /** 이 run 의 판단 기록 (/steps?run_id=) */
  steps?: BStep[];
  /** 이 run 의 검사 결과 (/results?run_id=) */
  insp?: BInspection[];
  /** 백엔드 주소 (사진 받을 때). 없으면 "/api" */
  baseUrl?: string;
}

type Tab = "sum" | "att" | "photo" | "flow";

/** 단계 줄·상세에서 쓰는 특별 단계: 시작(칸확인·검출)과 종료 */
const START = "_start";
const END = "_end";


/** 단계 줄 공정 묶음 (재민 단계 카드와 같은 묶음) */
const STAGE_GROUPS: { name: string; stages: string[] }[] = [
  { name: "표면처리", stages: ["B1_slag", "B2_spatter", "B3_bead", "B4_edge", "B5_primer_rust", "BE_blast_env", "B6_blast", "Q1_blast_check"] },
  { name: "청소", stages: ["C1_dust", "C2_oil_salt"] },
  { name: "도장", stages: ["D0_paint_env", "D1_coat"] },
  { name: "검사", stages: ["E1_surface", "E2_dft", "E3_defect", "E4_judge"] },
];

// ---------------------------------------------------------------- 단계 상태
type StageState = "cur" | "done" | "skip" | "review" | "todo";

function stageStates(steps: BStep[], s: BStatus | null): Map<string, StageState> {
  const out = new Map<string, StageState>();
  const cur = s?.current_step;
  const finished = cur?.node === "종료" || (s?.run && s.run.result !== "진행중");
  const seen = new Map<string, BStep[]>();
  steps.forEach((st) => {
    if (!st.stage) return;
    const a = seen.get(st.stage) ?? [];
    a.push(st);
    seen.set(st.stage, a);
  });
  // 끝난 작업: 실제로 기록이 있는 마지막 단계까지만 "끝남". 중단된 작업은 그 뒤 단계를 끝남으로 칠하지 않는다
  const lastSeen = STAGES.reduce((m, x, i) => (seen.has(x.id) ? i : m), -1);
  const curIdx = cur?.stage && !finished ? STAGES.findIndex((x) => x.id === cur.stage) : finished ? (s?.run?.result === "통과" ? STAGES.length : lastSeen + 1) : -1;
  STAGES.forEach((sg, i) => {
    const list = seen.get(sg.id) ?? [];
    const skipped = list.length > 0 && list.every((x) => x.node === "작업판단" && x.decision === "아니오");
    if (sg.id === cur?.stage && !finished) out.set(sg.id, cur?.node === "관리자확인" ? "review" : "cur");
    else if (skipped) out.set(sg.id, "skip");
    else if (list.length > 0 || i < curIdx) out.set(sg.id, "done");
    else out.set(sg.id, "todo");
  });
  out.set(START, curIdx >= 0 || finished ? "done" : cur ? "cur" : "todo");
  out.set(END, finished ? "done" : "todo");
  return out;
}

// ---------------------------------------------------------------- 머메이드 코드 만들기
/** 머메이드 글자 안전하게 (strict 모드: 따옴표·꺾쇠는 엔티티로) */
function esc(t: string | null | undefined, max = 46): string {
  let v = (t ?? "").replace(/\s+/g, " ").trim();
  if (v.length > max) v = `${v.slice(0, max - 1)}…`;
  return v.replace(/#/g, "#35;").replace(/"/g, "#quot;").replace(/</g, "#lt;").replace(/>/g, "#gt;");
}

function hhmmss(t: string | null | undefined): string {
  return t ? t.slice(11, 19) : "";
}

interface DNode {
  id: string;
  steps: BStep[];
  cls: string;
  code: string;
}

interface Detail {
  code: string;
  nodes: Map<string, DNode>;
  curNode: string | null;
}

function stepsOf(sel: string, steps: BStep[]): BStep[] {
  if (sel === START) return steps.filter((x) => !x.stage && (x.node === "칸확인" || x.node === "검출"));
  if (sel === END) return steps.filter((x) => x.node === "종료");
  return steps.filter((x) => x.stage === sel);
}

function buildDetail(sel: string, steps: BStep[], insp: BInspection[], curStepId: number | null): Detail | null {
  const list = stepsOf(sel, steps);
  if (list.length === 0) return null;

  const nodes = new Map<string, DNode>();
  const order: DNode[] = [];
  const groups: { attempt: number; ids: string[] }[] = [];
  let n = 0;

  const push = (attempt: number, st: BStep[], label: string, shape: "box" | "hex" | "sub" | "round", cls: string) => {
    const id = `n${n++}`;
    const open = { box: '["', hex: '{{"', sub: '[["', round: '(["' }[shape];
    const close = { box: '"]', hex: '"}}', sub: '"]]', round: '"])' }[shape];
    const isCur = curStepId != null && st.some((x) => x.step_id === curStepId);
    const node: DNode = { id, steps: st, cls: isCur ? "cur" : cls, code: `${id}${open}${label}${close}` };
    nodes.set(id, node);
    order.push(node);
    let g = groups[groups.length - 1];
    if (!g || g.attempt !== attempt) {
      g = { attempt, ids: [] };
      groups.push(g);
    }
    g.ids.push(id);
  };

  for (let i = 0; i < list.length; i++) {
    const st = list[i];
    const at = st.attempt ?? 0;
    switch (st.node) {
      case "작업": {
        // 같은 회차의 연속된 작업은 한 칸으로
        const run = [st];
        while (i + 1 < list.length && list[i + 1].node === "작업" && (list[i + 1].attempt ?? 0) === at) run.push(list[++i]);
        push(at, run, `<b>작업</b> · 대상 ${run.length}곳<br/>${esc(st.tool ?? "", 30)}`, "box", "done");
        break;
      }
      case "검사": {
        const r = insp.find((x) => x.stage === st.stage && x.attempt === st.attempt);
        const nums = r && r.found_count != null ? `${r.found_count}개 중 ${r.left_count ?? "?"}개 남음 · ${r.left_pct ?? "?"}%` : esc(st.reason, 34);
        const ok = st.decision === "예";
        push(at, [st], `<b>검사 · ${ok ? "합격" : "불합격"}</b><br/>${esc(nums, 40)}`, "hex", ok ? "pass" : "fail");
        break;
      }
      case "관리자확인": {
        // 요청·답이 두 줄로 오므로 한 칸에 묶는다
        const pair = [st];
        if (i + 1 < list.length && list[i + 1].node === "관리자확인" && (list[i + 1].attempt ?? 0) === at) pair.push(list[++i]);
        const last = pair[pair.length - 1];
        const answered = pair.length > 1 || /관리자 답/.test(last.reason ?? "");
        const ans = /accept/.test(last.reason ?? "") ? "통과 처리" : /retry/.test(last.reason ?? "") ? "재작업 지시" : /abort|stop/.test(last.reason ?? "") ? "중단" : "";
        push(at, pair, `<b>관리자 확인</b><br/>${answered ? esc(ans || last.reason, 30) : "답 기다리는 중"}`, "sub", answered ? "done" : "review");
        break;
      }
      case "환경검사": {
        const ok = st.decision !== "아니오";
        push(at, [st], `<b>환경 검사 · ${ok ? "작업 가능" : "대기"}</b><br/>${esc(st.reason, 40)}`, "sub", ok ? "pass" : "fail");
        break;
      }
      case "작업판단":
        push(at, [st], `<b>작업 판단 · ${esc(st.decision ?? "-", 6)}</b><br/>${esc(st.reason, 40)}`, "box", st.decision === "아니오" ? "skip" : "done");
        break;
      case "칸확인":
        push(at, [st], `<b>칸 확인</b><br/>${esc(st.reason, 30)}`, "round", "done");
        break;
      case "검출":
        push(at, [st], `<b>검출</b><br/>${esc(st.reason, 44)}`, "box", "done");
        break;
      case "종료":
        push(at, [st], `<b>종료</b><br/>${esc(st.reason, 30)}`, "round", "done");
        break;
      default:
        push(at, [st], `<b>${esc(st.node, 12)}</b><br/>${esc(st.reason, 40)}`, "box", "done");
    }
  }

  const lines: string[] = [
    `%%{init: {"theme": "dark", "flowchart": {"curve": "basis", "nodeSpacing": 24, "rankSpacing": 30, "htmlLabels": true}}}%%`,
    "flowchart TD",
  ];
  const byId = (id: string) => nodes.get(id)!;
  for (const g of groups) {
    if (g.attempt > 0 && sel !== START && sel !== END) {
      lines.push(`  subgraph AT${g.attempt}_${g.ids[0]}["${g.attempt}회차${g.attempt > 1 ? " · 재작업" : ""}"]`);
      lines.push("    direction TB");
      g.ids.forEach((id) => lines.push(`    ${byId(id).code}`));
      lines.push("  end");
    } else {
      g.ids.forEach((id) => lines.push(`  ${byId(id).code}`));
    }
  }
  for (let i = 0; i + 1 < order.length; i++) {
    const a = order[i];
    const b = order[i + 1];
    const last = a.steps[a.steps.length - 1];
    let lbl = "";
    if (last.node === "검사" && last.decision === "아니오") lbl = /관리자/.test(last.reason ?? "") ? "확인 요청" : "재작업";
    else if (last.node === "관리자확인" && /retry/.test(last.reason ?? "")) lbl = "다시";
    lines.push(lbl ? `  ${a.id} -.->|${lbl}| ${b.id}` : `  ${a.id} --> ${b.id}`);
  }
  lines.push(
    "  classDef done fill:#132131,stroke:#3b5874,color:#cfe3f5",
    "  classDef pass fill:#0f2a22,stroke:#10b981,color:#c9f5e4",
    "  classDef fail fill:#2d1616,stroke:#ef4444,color:#fbd5d5",
    "  classDef skip fill:#141a22,stroke:#55606e,color:#8b9bb0,stroke-dasharray:4 3",
    "  classDef review fill:#33290a,stroke:#f59e0b,color:#fde9b8,stroke-width:2px",
    "  classDef cur fill:#3a2306,stroke:#ff8a1f,color:#ffe1c2,stroke-width:3px"
  );
  const byCls = new Map<string, string[]>();
  order.forEach((d) => byCls.set(d.cls, [...(byCls.get(d.cls) ?? []), d.id]));
  byCls.forEach((ids, cls) => lines.push(`  class ${ids.join(",")} ${cls}`));

  const cur = order.find((d) => d.cls === "cur")?.id ?? null;
  return { code: lines.join("\n"), nodes, curNode: cur };
}

// ---------------------------------------------------------------- 그리기 (한 번에 하나씩)
let renderSeq = 0;
let renderChain: Promise<unknown> = Promise.resolve();
function renderMmd(code: string): Promise<string> {
  const job = renderChain.then(async () => {
    const m = await loadMermaid();
    const { svg } = await m.render(`fdp-${++renderSeq}`, code);
    return svg;
  });
  renderChain = job.catch(() => undefined);
  return job;
}

// ---------------------------------------------------------------- 단계 요약 (진행률 · 재작업 회차 · 회차별 검사 결과)
function StageSummary({ stage, s, insp, state }: { stage: string; s: BStatus | null; insp: BInspection[]; state: StageState }) {
  const p = s?.progress?.stages.find((x) => x.stage === stage);
  const pct =
    state === "done" || state === "skip"
      ? 100
      : p && p.total_sec
        ? Math.min(100, Math.round((p.done_sec / p.total_sec) * 100))
        : state === "todo"
          ? 0
          : null;
  const lastAttempt = Math.max(p?.attempts ?? 0, ...insp.map((x) => x.attempt), 0);
  const rework = Math.max(0, lastAttempt - 1);
  const found = p?.found_count ?? insp[0]?.found_count ?? null;
  const lastInsp = insp[insp.length - 1];
  return (
    <div className="fdp-sum">
      <div className="fdp-sum-row">
        <div className="fdp-kv">
          <span>진행률</span>
          <b>{pct == null ? "-" : `${pct}%`}</b>
          <div className={`fdp-bar ${state}`}>
            <i style={{ width: `${pct ?? 0}%` }} />
          </div>
        </div>
        <div className="fdp-kv">
          <span>회차</span>
          <b>{lastAttempt ? `${lastAttempt}회차` : "-"}</b>
          <small>{rework > 0 ? `재작업 ${rework}번` : lastAttempt ? "첫 작업" : "작업 없음"}</small>
        </div>
        <div className="fdp-kv">
          <span>검출</span>
          <b>{found ?? "-"}{found != null && "개"}</b>
          <small>{lastInsp ? `지금 남음 ${lastInsp.left_count ?? "-"}개` : "검사 전"}</small>
        </div>
        <div className="fdp-kv">
          <span>상태</span>
          <b className={`fdp-st ${state}`}>{STATE_TXT[state]}</b>
          {p?.state && <small>{p.state}</small>}
        </div>
      </div>
      {insp.length > 0 ? (
        <table className="fdp-insp">
          <thead>
            <tr>
              <th>회차</th>
              <th>검출</th>
              <th>남음</th>
              <th>남은 비율</th>
              <th>기준</th>
              <th>결과</th>
            </tr>
          </thead>
          <tbody>
            {insp.map((r) => (
              <tr key={r.insp_id} className={r.passed ? "ok" : "bad"}>
                <td>{r.attempt}회차{r.attempt > 1 ? " (재작업)" : ""}</td>
                <td>{r.found_count ?? "-"}</td>
                <td>{r.left_count ?? "-"}</td>
                <td>
                  <span className="fdp-mini">
                    <i style={{ width: `${Math.min(100, r.left_pct ?? 0)}%` }} />
                  </span>
                  {r.left_pct ?? "-"}%
                </td>
                <td>≤ {r.pass_percentage}%</td>
                <td>{r.passed ? "합격" : "불합격"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-muted fdp-noinsp">이 단계는 검사 기록이 없어요.</p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 회차별 사진 (작업 전 → 경로 → 작업 후 + 검사 결과)
const KIND_TXT: Record<string, string> = { before: "처음 사진", annotated: "검출 표시", depth: "깊이", path: "작업 경로", after: "작업 후 재인식" };

function Shot({ img, label, sub, src, onZoom }: { img?: BImage; label: string; sub?: string; src: (u: string) => string; onZoom: (u: string, t: string) => void }) {
  return (
    <figure className="fdp-shot">
      {img ? (
        <button type="button" className="fdp-shot-img" onClick={() => onZoom(src(img.url), label)} title="크게 보기">
          <img src={src(img.url)} alt={label} loading="lazy" />
        </button>
      ) : (
        <div className="fdp-shot-img empty">사진 없음</div>
      )}
      <figcaption>
        <b>{label}</b>
        {sub && <span>{sub}</span>}
      </figcaption>
    </figure>
  );
}

function AttemptPhotos({
  stage,
  photos,
  scan,
  insp,
  steps,
  src,
  err,
}: {
  stage: string;
  photos: BImage[];
  scan: BImage[];
  insp: BInspection[];
  steps: BStep[];
  src: (u: string) => string;
  err: string;
}) {
  const [zoom, setZoom] = useState<{ u: string; t: string } | null>(null);
  const onZoom = (u: string, t: string) => setZoom({ u, t });
  const scanOf = (k: string) => scan.find((x) => x.kind === k);
  const firstShot = scanOf("annotated") ?? scanOf("before");

  if (err) return <p className="text-danger">사진을 못 받았어요: {err}</p>;
  if (stage === END) return <p className="text-muted">종료 단계는 사진이 없어요.</p>;
  if (stage === START) {
    const det = steps.find((x) => x.node === "검출");
    return (
      <div className="fdp-photos">
        {det && <p className="fdp-photo-note">{det.reason}</p>}
        <div className="fdp-shots">
          {["before", "annotated", "depth"].map((k) => (
            <Shot key={k} img={scanOf(k)} label={KIND_TXT[k]} src={src} onZoom={onZoom} />
          ))}
        </div>
        {zoom && <Zoom z={zoom} onClose={() => setZoom(null)} />}
      </div>
    );
  }

  const attempts = [...new Set([...photos.map((x) => x.attempt ?? 1), ...insp.map((x) => x.attempt)])].sort((a, b) => a - b);
  if (attempts.length === 0) return <p className="text-muted">이 단계는 아직 사진이 없어요. 작업을 했으면 회차마다 작업 경로·작업 후 사진이 쌓여요.</p>;
  const pic = (a: number, k: string) => photos.filter((x) => (x.attempt ?? 1) === a && x.kind === k).pop();
  const ins = (a: number) => insp.filter((x) => x.attempt === a).pop();
  const found = insp[0]?.found_count ?? null;

  return (
    <div className="fdp-photos">
      {attempts.map((a) => {
        const r = ins(a);
        const prev = a > 1 ? ins(a - 1) : undefined;
        const before = a === 1 ? found : prev?.left_count ?? null;
        const after = r?.left_count ?? null;
        const removed = before != null && after != null ? before - after : null;
        const work = steps.filter((x) => x.node === "작업" && x.attempt === a);
        const review = steps.some((x) => x.node === "관리자확인" && x.attempt === a);
        const tone = !r ? "wait" : r.passed ? "ok" : "bad";
        return (
          <section key={a} className={`fdp-att ${tone}`}>
            <header>
              <b>{a}회차</b>
              <span className="fdp-att-kind">{a === 1 ? "첫 작업" : `재작업 ${a - 1}번째`}</span>
              {work[0]?.tool && <span className="text-muted">· {work[0].tool} · 대상 {work.length}곳</span>}
              <span className={`fdp-verdict ${tone}`}>{!r ? "검사 전" : r.passed ? "합격" : review ? "불합격 · 관리자 확인" : "불합격 → 재작업"}</span>
            </header>
            <div className="fdp-count">
              <span>
                작업 전 <b>{before ?? "-"}</b>개
              </span>
              <span className="arrow">→</span>
              <span>
                작업 후 <b>{after ?? "-"}</b>개 남음
              </span>
              {removed != null && <span className="fdp-removed">{removed}개 지움</span>}
              {r && (
                <span className="text-muted">
                  남은 비율 {r.left_pct ?? "-"}% (기준 ≤ {r.pass_percentage}%)
                </span>
              )}
            </div>
            <div className="fdp-shots">
              <Shot img={a === 1 ? firstShot : pic(a - 1, "after")} label="작업 전" sub={a === 1 ? "처음 상태 (환경 인식)" : `${a - 1}회차 작업 후`} src={src} onZoom={onZoom} />
              <Shot img={pic(a, "after")} label="작업 후 재인식" sub={r ? `${after ?? "-"}개 남음` : undefined} src={src} onZoom={onZoom} />
            </div>
          </section>
        );
      })}
      {zoom && <Zoom z={zoom} onClose={() => setZoom(null)} />}
    </div>
  );
}

function Zoom({ z, onClose }: { z: { u: string; t: string }; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fdp-zoom" role="dialog" aria-label={z.t} onClick={onClose}>
      <figure>
        <img src={z.u} alt={z.t} />
        <figcaption>{z.t} · 누르거나 Esc 로 닫기</figcaption>
      </figure>
    </div>
  );
}

// ---------------------------------------------------------------- 회차 상세 (블록을 누르면 여는 탭)
const fmtDur = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : m > 0 ? `${m}분 ${s % 60}초` : `${s}초`;
};
const ms = (t: string | null | undefined) => (t ? new Date(t).getTime() : NaN);

/** 환경검사 기록 한 줄 (env_readings) */
type BEnvRow = BEnv & { env_id: number; run_id: number; stage: string | null; attempt: number | null; source: string };
/** 환경 확인 단계: 그 단계 자신, 또는 그 단계 앞의 확인 단계 (블라스팅 → 블라스팅 환경 확인, 도장 → 도장 환경 확인) */
const GATE_OF: Record<string, string> = { B6_blast: "BE_blast_env", D1_coat: "D0_paint_env" };
/** 트리 순서: attempt 안 step */
const ATT_NODES = ["작업판단", "환경검사", "작업", "검사", "관리자확인"] as const;

interface AttWin {
  a: number;
  start: string | null;
  end: string | null; // null = 아직 진행 중
  insp: BInspection | undefined;
}

/** 단계의 회차별 시간 구간: 시작 = 그 회차 첫 기록, 끝 = 그 회차 검사 기록 (없으면 다음 회차 시작 → 작업 끝) */
function attemptWindows(stSteps: BStep[], insp: BInspection[], runEnd: string | null): AttWin[] {
  const nums = [...new Set([...stSteps.map((x) => x.attempt ?? 1), ...insp.map((x) => x.attempt)])].sort((a, b) => a - b);
  return nums.map((a, i) => {
    const mine = stSteps.filter((x) => (x.attempt ?? 1) === a);
    const r = insp.filter((x) => x.attempt === a).pop();
    const nextStart = stSteps.find((x) => (x.attempt ?? 1) === nums[i + 1])?.t ?? null;
    const lastT = mine.length ? mine[mine.length - 1].t : null;
    const start = mine[0]?.t ?? r?.t ?? null;
    const end = r?.t ?? nextStart ?? (runEnd ? lastT ?? runEnd : null);
    return { a, start, end, insp: r };
  });
}

/** 지금 시각에서 min 분 전 (DB 와 같은 형식: 현지 시각, Z 없음) */
const localIso = (minAgo: number) => {
  const d = new Date(Date.now() - minAgo * 60000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 23);
};

/** 화면 확인용 예시: 이 단계가 지금 3회차 진행 중이라고 가정 (1·2회차 불합격). DB 에는 아무것도 안 쓴다 */
function demoAttempt3(stage: string, runId: number, found: number): { wins: AttWin[]; steps: BStep[] } {
  const F = Math.max(2, found);
  const left = [Math.ceil(F / 2), 1];
  let id = -1;
  const step = (min: number, node: string, attempt: number, decision: string | null, reason: string, tool: string | null = null): BStep => ({
    step_id: id--, run_id: runId, t: localIso(min), node, stage, attempt, cell_id: null, tool, decision, reason,
  });
  const ins = (min: number, a: number, l: number): BInspection => ({
    insp_id: id--, run_id: runId, t: localIso(min), stage, attempt: a, defect_type: null, found_count: F, left_count: l,
    left_pct: Math.round((l / F) * 1000) / 10, pass_percentage: 10, passed: 0, cell_id: null,
  });
  const i1 = ins(14, 1, left[0]);
  const i2 = ins(8, 2, left[1]);
  return {
    wins: [
      { a: 1, start: localIso(20), end: i1.t, insp: i1 },
      { a: 2, start: localIso(14), end: i2.t, insp: i2 },
      { a: 3, start: localIso(4), end: null, insp: undefined },
    ],
    steps: [
      step(20, "작업판단", 1, "예", `대상 ${F}곳`),
      step(16, "작업", 1, "예", `${F}곳 작업 완료`, "치핑 해머(니들 스케일러)"),
      step(14, "검사", 1, "아니오", `남은 결함 ${left[0]}/${F} → 재작업`),
      step(14, "작업판단", 2, "예", `남은 ${left[0]}곳만 대상`),
      step(10, "작업", 2, "예", `${left[0]}곳 작업 완료`, "치핑 해머(니들 스케일러)"),
      step(8, "검사", 2, "아니오", `남은 결함 ${left[1]}/${F} → 재작업`),
      step(4, "작업판단", 3, "예", `남은 ${left[1]}곳만 대상`),
      step(2, "작업", 3, "예", "작업 중", "치핑 해머(니들 스케일러)"),
    ],
  };
}

function AttemptDetail({
  stage,
  stSteps,
  insp,
  stageTotalSec,
  stageDoneSec,
  runId,
  runEnd,
  client,
  photos,
  scan,
  src,
  envRows,
  cellId,
}: {
  cellId: string | null;
  envRows: BEnvRow[];
  photos: BImage[];
  scan: BImage[];
  src: (u: string) => string;
  stage: string;
  stSteps: BStep[];
  insp: BInspection[];
  stageTotalSec: number | null;
  stageDoneSec: number;
  runId: number | null;
  runEnd: string | null;
  client: BackendClient;
}) {
  const realWins = useMemo(() => attemptWindows(stSteps, insp, runEnd), [stSteps, insp, runEnd]);
  // 예시 보기: 지금이 3회차라고 가정 (앞선 회차 결과 칸 확인용). 단계·작업이 바뀌면 끈다
  const [demo, setDemo] = useState(false);
  useEffect(() => setDemo(false), [stage, runId]);
  const demoData = useMemo(() => (demo ? demoAttempt3(stage, runId ?? 0, insp[0]?.found_count ?? 6) : null), [demo, stage, runId, insp]);
  const wins = demoData ? demoData.wins : realWins;
  const stepsUse = demoData ? demoData.steps : stSteps;
  const [pick, setPick] = useState<number | null>(null); // null = 마지막 회차
  useEffect(() => setPick(null), [stage, runId, demo]);
  const w = wins.find((x) => x.a === pick) ?? wins[wins.length - 1];
  const ongoing = !!w && w.end == null;
  const [zoom, setZoom] = useState<{ u: string; t: string } | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!ongoing) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [ongoing]);

  if (stage === START || stage === END) return <p className="text-muted">작업 단계(블록)를 누르면 회차 내용이 나와요.</p>;
  const demoBtn = (
    <button type="button" className={`fdp-ad-btn demo ${demo ? "on" : ""}`} onClick={() => setDemo((v) => !v)} title="DB 는 그대로 두고 화면만 예시로 채워 봐요">
      {demo ? "예시 끄기" : "3회차 가정 보기"}
    </button>
  );
  if (!w)
    return (
      <div className="fdp-ad">
        <p className="text-muted">이 단계는 아직 작업한 회차가 없어요.</p>
        <div className="fdp-ad-pick">{demoBtn}</div>
      </div>
    );

  // 회차 1번 걸리는 시간 예상: 이 단계에서 끝난 회차들의 평균. 없으면 단계 전체 예상에서 남은 시간
  const doneDur = wins.filter((x) => x.end && x.start).map((x) => (ms(x.end) - ms(x.start)) / 1000).filter((x) => x > 0);
  const avg = doneDur.length ? doneDur.reduce((a, b) => a + b, 0) / doneDur.length : null;
  // 끝 기록(검사)이 없는데 마지막 기록도 10분 넘게 없으면 '진행 중'이 아니라 기록이 멈춘 것 (작업 중단·기록 끊김).
  // 그때는 지금 시각까지 세지 않고 마지막 기록까지만 소요 시간으로 센다
  const lastT = stepsUse.filter((x) => (x.attempt ?? 1) === w.a).map((x) => x.t).pop() ?? w.start;
  const stale = ongoing && !demo && Number.isFinite(ms(lastT)) && now - ms(lastT) > 10 * 60 * 1000;
  const running = ongoing && !stale;
  const endMs = w.end ? ms(w.end) : stale ? ms(lastT) : now;
  const elapsed = w.start ? (endMs - ms(w.start)) / 1000 : null;
  let remain: number | null = null;
  let basis = "";
  if (running) {
    if (avg != null && elapsed != null) {
      remain = Math.max(0, avg - elapsed);
      basis = `앞선 회차 ${doneDur.length}번 평균 ${fmtDur(avg)} 기준`;
    } else if (stageTotalSec != null) {
      remain = Math.max(0, stageTotalSec - stageDoneSec);
      basis = "지난 작업들의 이 단계 평균 시간 기준";
    }
  }

  // 이 회차 step (트리 순서). 작업판단이 이 회차에 없으면(예전 기록) 단계 첫 판단을 같이 보여 준다
  const attSteps = stepsUse.filter((x) => (x.attempt ?? 1) === w.a);
  const judgeFallback = attSteps.some((x) => x.node === "작업판단") ? [] : stepsUse.filter((x) => x.node === "작업판단" && x.attempt == null);
  const byNode = (n: string) => (n === "작업판단" ? [...judgeFallback, ...attSteps.filter((x) => x.node === n)] : attSteps.filter((x) => x.node === n));


  // 실제 격자 사진 (작업환경 시뮬레이터 칸 그림, git 에 있음): cell_id 끝의 사분면(-tl 등)은 떼고 찾는다
  const tileId = cellId ? cellId.replace(/-(tl|tr|bl|br)$/, "") : null;
  const tileImg: BImage | undefined = tileId
    ? { image_id: -1, stage: "A_scan", kind: "before", attempt: 1, taken_at: "", url: `/assets/rendered_tiles/${tileId.split("-")[0]}/${tileId}_tab.jpg` }
    : undefined;
  const picOf = (a: number, k: string) => photos.filter((x) => (x.attempt ?? 1) === a && x.kind === k).pop();
  // 작업 전: 이 회차 시작 사진(슈퍼바이저가 보냄) → 1회차면 실제 격자 사진 → 앞 회차 작업 후 → 환경 인식 사진
  const beforeImg =
    picOf(w.a, "before") ??
    (w.a === 1 ? tileImg ?? scan.find((x) => x.kind === "before") : picOf(w.a - 1, "after"));

  // 환경 판단: 이 단계(또는 앞의 확인 단계)의 이 회차 측정. 없으면 그 단계의 마지막 측정
  const gate = GATE_OF[stage] ?? stage;
  const envAll = envRows.filter((x) => x.stage === stage || x.stage === gate);
  const env = envAll.filter((x) => (x.attempt ?? 1) === w.a).pop() ?? (gate !== stage ? envAll.pop() : undefined);
  const reasons: string[] = env?.reasons == null ? [] : Array.isArray(env.reasons) ? env.reasons : (() => { try { return JSON.parse(String(env.reasons)); } catch { return [String(env.reasons)]; } })();
  const margin = env && env.surface_temp_c != null ? env.surface_temp_c - env.dew_point : null;

  return (
    <div className="fdp-ad">
      <div className="fdp-ad-pick" role="tablist" aria-label="회차">
        {wins.map((x) => (
          <button
            key={x.a}
            type="button"
            role="tab"
            aria-selected={x.a === w.a}
            className={`fdp-ad-btn ${x.a === w.a ? "on" : ""} ${!x.insp ? (x.end ? "" : "cur") : x.insp.passed ? "ok" : "bad"}`}
            onClick={() => setPick(x.a)}
          >
            {x.a}회차
          </button>
        ))}
        {demoBtn}
      </div>
      {demo && <p className="fdp-ad-demo">예시 화면이에요. 지금 3회차 진행 중이라고 가정한 값이고, DB 에는 아무것도 저장하지 않아요.</p>}

      <div className="fdp-sum-row">
        <div className="fdp-kv">
          <span>{w.a}회차 상태</span>
          <b>{running ? "진행 중" : stale ? "기록 멈춤" : w.insp ? (w.insp.passed ? "합격" : "불합격") : "끝남"}</b>
          <small>{w.a === 1 ? "첫 작업" : `재작업 ${w.a - 1}번째`}</small>
        </div>
        <div className="fdp-kv">
          <span>{w.a}회차 소요 시간</span>
          <b>{elapsed != null ? fmtDur(elapsed) : "-"}</b>
          <small>
            {w.start ? `${hhmmss(w.start)} ~ ${running ? "지금" : hhmmss(w.end ?? lastT)}` : ""}
            {running && " (진행 중)"}
          </small>
        </div>
        <div className="fdp-kv">
          <span>{running ? "회차 끝까지" : "끝난 시각"}</span>
          <b>{running ? (remain != null ? `약 ${fmtDur(remain)}` : "계산 중") : stale ? hhmmss(lastT) : w.end ? hhmmss(w.end) : "끝남"}</b>
          <small>{running ? basis || "끝난 회차가 생기면 계산" : stale ? "마지막 기록 (검사 기록 없음)" : "끝남"}</small>
        </div>
      </div>

      <h4 className="fdp-ad-h">{w.a}회차 기록</h4>
      <ol className="fdp-ad-tree">
        {ATT_NODES.map((n) => {
          const list = byNode(n);
          if (n === "환경검사" && list.length === 0 && !env) return null; // 환경 확인이 없는 단계
          if (n === "관리자확인" && list.length === 0) return null; // 불합격이 이어질 때만
          const last = list[list.length - 1];
          const tone = !last ? "wait" : last.decision === "아니오" ? (n === "작업판단" ? "skip" : "bad") : "ok";
          return (
            <li key={n} className={`fdp-ad-node ${tone}`}>
              <b>{n}</b>
              {list.length > 1 && <span className="text-muted"> ×{list.length}</span>}
              <span className="fdp-ad-node-r">{last ? `${hhmmss(last.t)} · ${last.reason ?? last.decision ?? ""}` : ongoing ? "아직" : "기록 없음"}</span>
            </li>
          );
        })}
      </ol>

      {env && (
        <>
          <h4 className="fdp-ad-h">
            환경 판단 {env.stage !== stage && <span className="text-muted">({stageLabel(env.stage ?? "")} · {env.attempt ?? 1}회차 측정)</span>}
          </h4>
          <div className={`fdp-env ${env.ok ? "ok" : "bad"}`}>
            <div className="fdp-env-verdict">
              <b>{env.ok ? "작업 가능" : "작업 불가"}</b>
              <small>
                {hhmmss(env.t)} · {env.source === "sensor" ? "센서 실측" : "기상청 자료로 만든 값(stub)"}
              </small>
            </div>
            <div className="fdp-env-grid">
              <div><span>기온</span><b>{env.temp_c.toFixed(1)}℃</b></div>
              <div><span>상대습도</span><b className={env.humidity > 85 ? "bad" : ""}>{env.humidity.toFixed(0)}%</b><small>기준 ≤ 85%</small></div>
              <div><span>이슬점</span><b>{env.dew_point.toFixed(1)}℃</b></div>
              <div>
                <span>강판 표면온도</span>
                <b className={margin != null && margin < 3 ? "bad" : ""}>{env.surface_temp_c != null ? `${env.surface_temp_c.toFixed(1)}℃` : "-"}</b>
                <small>{margin != null ? `이슬점 +${margin.toFixed(1)}℃ (기준 ≥ +3℃)` : "측정 없음"}</small>
              </div>
            </div>
            {reasons.length > 0 && <p className="fdp-env-why">안 되는 이유: {reasons.join(" · ")}</p>}
          </div>
        </>
      )}

      <h4 className="fdp-ad-h">{w.a}회차 사진</h4>
      <div className="fdp-shots">
        <Shot
          img={beforeImg}
          label="작업 전"
          sub={beforeImg === tileImg ? `실제 격자 ${tileId}` : w.a === 1 ? "처음 상태 (환경 인식)" : `${w.a - 1}회차 작업 후`}
          src={src}
          onZoom={(u, t) => setZoom({ u, t })}
        />
        <Shot
          img={photos.filter((x) => (x.attempt ?? 1) === w.a && x.kind === "after").pop()}
          label="작업 후 재인식"
          sub={w.insp ? `${w.insp.left_count ?? "-"}개 남음` : ongoing ? "작업 중" : undefined}
          src={src}
          onZoom={(u, t) => setZoom({ u, t })}
        />
      </div>
      {zoom && <Zoom z={zoom} onClose={() => setZoom(null)} />}

      <AttemptMotorPanel
        client={client}
        runId={runId}
        demo={demo}
        selected={w.a}
        onSelect={setPick}
        wins={wins.map((x) => {
          // 회차 구간 전체: 회차 시작 ~ 그 회차 검사 기록 (진행 중이면 지금까지).
          // "마지막 작업 기록"까지로 자르면, 작업 기록을 동작 시작 때 남기는 경우(가짜 세계) 구간이 0이 되어 그래프가 비었다
          const last = stepsUse.filter((st) => (st.attempt ?? 1) === x.a).map((st) => st.t).pop() ?? null;
          return { a: x.a, from: x.start, to: x.end ?? (stale ? last : null) };
        })}
      />
    </div>
  );
}

// ---------------------------------------------------------------- 화면
const STATE_TXT: Record<StageState, string> = { cur: "지금", done: "끝남", skip: "건너뜀", review: "확인 대기", todo: "아직" };

export function FlowDiagramPage({ s, steps, insp, baseUrl }: FlowDiagramPageProps) {
  const client = useMemo(() => new BackendClient(baseUrl ?? "/api"), [baseUrl]);
  const [tab, setTab] = useState<Tab>("sum");
  const run = s?.run ?? null;
  const cur = s?.current_step ?? null;
  const allSteps = useMemo(() => (steps ?? []).filter((x) => !run || x.run_id === run.run_id).sort((a, b) => a.step_id - b.step_id), [steps, run]);
  const states = useMemo(() => stageStates(allSteps, s), [allSteps, s]);

  // 지금 단계 (없으면 시작, 끝났으면 종료)
  const curStage = cur?.node === "종료" ? END : cur?.stage ?? START;
  const [sel, setSel] = useState<string | null>(null); // null = 지금 단계 따라감
  // 끝난 작업이면 마지막으로 일한 단계를 먼저 보여 준다 (완료된 칸도 진행 요약·회차 상세가 바로 보이게)
  const lastWorked = useMemo(() => [...allSteps].reverse().find((x) => x.stage && x.node !== "종료")?.stage ?? null, [allSteps]);
  const shown = sel ?? (curStage === END && lastWorked ? lastWorked : curStage);

  // 다른 칸(run)으로 바뀌면 다시 따라가기
  // 오른쪽 탭: 재민 관제처럼 단계를 누르면 열리고 X 로 닫는다
  const [panelOpen, setPanelOpen] = useState(false);
  const [cardGroup, setCardGroup] = useState<{ name: string; n: number } | null>(null); // 단계 줄에서 누른 묶음 → 왼쪽 카드
  useEffect(() => { setSel(null); setPanelOpen(false); }, [run?.run_id]);


  const detail = useMemo(
    () => buildDetail(shown, allSteps, (insp ?? []).filter((x) => !run || x.run_id === run.run_id), cur && cur.run_id === run?.run_id ? cur.step_id : null),
    [shown, allSteps, insp, cur, run]
  );

  // 오른쪽 상세 그리기
  const boxRef = useRef<HTMLDivElement>(null);
  const [err, setErr] = useState("");
  const [pickedStep, setPickedStep] = useState<DNode | null>(null);
  const lastCode = useRef("");
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    if (tab !== "flow") return; // 작업 흐름 탭은 회차 상세와 겹쳐서 버튼을 뺐다 (그리기도 안 함)
    if (!detail) {
      box.innerHTML = "";
      lastCode.current = "";
      return;
    }
    if (detail.code === lastCode.current) return;
    let alive = true;
    renderMmd(detail.code)
      .then((svg) => {
        if (!alive || !boxRef.current) return;
        const keep = lastCode.current !== "" && boxRef.current.dataset.stage === shown;
        const prevTop = boxRef.current.scrollTop;
        boxRef.current.innerHTML = svg;
        boxRef.current.dataset.stage = shown;
        lastCode.current = detail.code;
        setErr("");
        const el = boxRef.current.querySelector("svg");
        // 머메이드가 정한 자연 크기(max-width) 그대로. 좁으면 줄어들고 넓어도 커지지 않는다
        if (el) el.style.height = "auto";
        boxRef.current.querySelectorAll<SVGGElement>("g.node").forEach((g) => {
          const hit = /flowchart-(n\d+)-\d+$/.exec(g.id);
          const d = hit ? detail.nodes.get(hit[1]) : undefined;
          if (!d) return;
          g.style.cursor = "pointer";
          if (d.cls === "cur") g.classList.add("fdp-cur");
          g.addEventListener("click", () => setPickedStep(d));
        });
        // 지금 스텝 따라가기 (같은 단계를 보고 있으면 스크롤 유지, 지금 칸이 있으면 그쪽으로)
        const curG = boxRef.current.querySelector<SVGGElement>("g.fdp-cur");
        if (curG) {
          const b = boxRef.current.getBoundingClientRect();
          const r = curG.getBoundingClientRect();
          boxRef.current.scrollTo({ top: boxRef.current.scrollTop + (r.top - b.top) - b.height / 2 + r.height / 2, behavior: keep ? "smooth" : "auto" });
        } else if (keep) boxRef.current.scrollTop = prevTop;
      })
      .catch((e) => alive && setErr(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [detail, shown, tab]);

  useEffect(() => setPickedStep(null), [shown]);

  const stageInsp = useMemo(
    () => (insp ?? []).filter((x) => x.stage === shown && (!run || x.run_id === run.run_id)).sort((a, b) => a.attempt - b.attempt || a.insp_id - b.insp_id),
    [insp, shown, run]
  );

  // 회차별 사진 (/images). 지금 단계를 보고 있으면 계속 새로 받는다
  const [photos, setPhotos] = useState<BImage[]>([]);
  const [scanPhotos, setScanPhotos] = useState<BImage[]>([]);
  const [photoErr, setPhotoErr] = useState("");
  const runId = run?.run_id ?? null;
  const live = shown === curStage;
  useEffect(() => {
    setPhotos([]);
    if (runId == null || shown === END || shown === START) return;
    let alive = true;
    const pull = () =>
      client
        .get<{ items: BImage[] }>("/images", { run_id: runId, stage: shown })
        .then((r) => {
          if (!alive) return;
          setPhotos(r.items);
          setPhotoErr("");
        })
        .catch((e) => alive && setPhotoErr(e instanceof Error ? e.message : String(e)));
    void pull();
    const id = live ? window.setInterval(pull, 5000) : undefined;
    return () => {
      alive = false;
      if (id) window.clearInterval(id);
    };
  }, [client, runId, shown, live]);
  // 처음 상태(환경 인식 사진): 1회차 "작업 전" 으로 쓴다
  useEffect(() => {
    setScanPhotos([]);
    if (runId == null) return;
    let alive = true;
    client
      .get<{ items: BImage[] }>("/images", { run_id: runId, stage: "A_scan" })
      .then((r) => alive && setScanPhotos(r.items))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [client, runId]);
  // 왼쪽 단계 카드용 데이터 (재민 cellAttempts): 이 작업(run) 하나로 만든다. 못 받으면 예시
  const [cardData, setCardData] = useState<CellAttemptData | null>(null);
  const cardKey = `${run?.run_id ?? ""}|${allSteps.length}|${(insp ?? []).length}`;
  useEffect(() => {
    if (!run) {
      setCardData(null);
      return;
    }
    let alive = true;
    const one = s?.progress ? [{ ...run, ...s.progress }] : [];
    liveCellAttempts(client, run.cell_id ?? "", one)
      .then((d) => alive && setCardData(d ?? demoCellAttempts(run.cell_id ?? "", undefined)))
      .catch(() => alive && setCardData(demoCellAttempts(run.cell_id ?? "", undefined)));
    return () => {
      alive = false;
    };
    // 단계 기록이 늘어날 때만 다시 만든다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, cardKey]);

  // 이 작업의 환경검사 기록 (회차 상세의 환경 판단)
  const [envRows, setEnvRows] = useState<BEnvRow[]>([]);
  useEffect(() => {
    setEnvRows([]);
    if (runId == null) return;
    let alive = true;
    const pull = () =>
      client
        .get<{ items: BEnvRow[] }>("/env/readings", { run_id: runId })
        .then((r) => alive && setEnvRows(r.items))
        .catch(() => undefined);
    void pull();
    const id = live ? window.setInterval(pull, 5000) : undefined;
    return () => {
      alive = false;
      if (id) window.clearInterval(id);
    };
  }, [client, runId, live]);

  const shownLabel = shown === START ? "시작 · 칸 확인·검출" : shown === END ? "종료" : stageLabel(shown);
  const attempts = useMemo(() => new Set(stepsOf(shown, allSteps).map((x) => x.attempt).filter((x): x is number => x != null)).size, [shown, allSteps]);
  const nowTxt = cur
    ? `${cur.stage ? `${stageLabel(cur.stage)} · ` : ""}${cur.node}${cur.attempt ? ` · ${cur.attempt}회차` : ""}`
    : "기록 없음";

  const chips: { id: string; label: string }[] = [{ id: START, label: "시작" }, ...STAGES.map((x) => ({ id: x.id, label: x.label })), { id: END, label: "종료" }];

  // 단계 줄 길이 = 예상 시간 (환경 인식 때 검출 수로 낸 예상, 없으면 지난 작업 평균). 시간을 모르는 단계는 평균 길이
  // 칸 아래 막대 = 그 단계에서 지금까지 한 만큼
  const pstages = s?.progress?.stages ?? [];
  const known = pstages.filter((x) => x.total_sec != null && x.total_sec > 0);
  const avgSec = known.length ? known.reduce((a, x) => a + (x.total_sec ?? 0), 0) / known.length : null;
  const timeOf = (id: string) => {
    if (id === START || id === END) return { w: 0, d: 0, fixed: true };
    const p = pstages.find((x) => x.stage === id);
    if (!p) return { w: 0, d: 0, fixed: true }; // 할 일 없는 단계 (건너뜀·해당 없음): 좁게
    const w = p.total_sec != null && p.total_sec > 0 ? p.total_sec : avgSec ?? 1;
    const d = p.state === "끝남" ? w : p.total_sec ? Math.min(p.done_sec, p.total_sec) : 0;
    return { w, d, fixed: false };
  };
  const chipTimes = new Map(chips.map((c) => [c.id, timeOf(c.id)]));

  // 단계 줄 묶음 계산: 실제 걸린 시간(그 단계 첫 기록 ~ 마지막 기록), 없으면 예상 시간
  const groupView = STAGE_GROUPS.map((g) => {
    const items = g.stages.map((id) => {
      const tm = chipTimes.get(id) ?? { w: 0, d: 0, fixed: true };
      const st = states.get(id) ?? "todo";
      const ss = stepsOf(id, allSteps);
      const t0 = ss.length ? Date.parse(ss[0].t) : NaN, t1 = ss.length ? Date.parse(ss[ss.length - 1].t) : NaN;
      const real = Number.isFinite(t0) && Number.isFinite(t1) && t1 > t0 ? (t1 - t0) / 1000 : st === "done" && !tm.fixed ? tm.w : 0;
      const att = new Set(ss.map((y) => y.attempt).filter((y) => y != null)).size;
      const plan = tm.fixed ? (avgSec ?? 60) * 0.12 : tm.w;
      const isDone = st === "done" || st === "skip";
      const w = isDone && real > 0 ? real : plan;
      const fill = st === "cur" || st === "review" ? (tm.w > 0 ? Math.min(100, (tm.d / tm.w) * 100) : 0) : 0;
      return { id, st, w, real, att, fill, plan, d: tm.d, long: false };
    });
    const reals = items.filter((x) => x.real > 0).map((x) => x.real);
    const avg = reals.length ? reals.reduce((a, x) => a + x, 0) / reals.length : 0;
    items.forEach((x) => { x.long = avg > 0 && x.real > avg * 1.2; }); // 평균보다 꽤 오래 걸린 단계만 밝게
    const allDone = items.every((x) => x.st === "done" || x.st === "skip");
    const anyStarted = items.some((x) => x.st !== "todo");
    const gst = allDone ? "done" : anyStarted ? "cur" : "todo";
    const remainSec = gst === "cur" ? items.reduce((a, x) => a + (x.st === "todo" ? x.plan : x.st === "cur" || x.st === "review" ? Math.max(0, x.plan - x.d) : 0), 0) : null;
    return { name: g.name, items, gw: items.reduce((a, x) => a + x.w, 0), gst, remainSec };
  });

  return (
    <div className="fdp">
      <div className="fdp-head">
        <span className="fdp-cell">{run?.cell_id ?? "-"}</span>
        <span className="fdp-meta">작업 #{run?.run_id ?? "-"} · {run?.result ?? "-"}</span>
        <span className={`fdp-now ${cur?.node === "관리자확인" ? "review" : ""}`}>
          <i /> 지금: <b>{nowTxt}</b>
          {cur?.reason && <span className="fdp-reason"> · {cur.reason}</span>}
        </span>
        {s?.progress && (
          <span className="fdp-meta">
            단계 {s.progress.stages_passed}/{s.progress.stages_total}
            {s.progress.time_pct != null && ` · ${Math.round(s.progress.time_pct)}%`}
          </span>
        )}
      </div>

      {/* 단계 줄: 공정 묶음 4칸(표면처리·청소·도장·검사). 길이 = 예상 시간.
          끝난 묶음 = 통째로 초록 (단계 길이 = 실제 걸린 시간)
          진행 중 묶음 = 주황 테두리, 지금 단계 주황 차오름 + 앞머리 깜빡임, 이름 옆 남은 시간
          아직 묶음 = 회색 통째 */}
      <div className="fdp-gstrip" role="tablist" aria-label="작업 단계">
        {groupView.map((g) => (
          <button
            key={g.name}
            type="button"
            className={`fdp-g ${g.gst}`}
            style={{ flexGrow: g.gw }}
            title={`${g.name} 단계 카드 보기`}
            onClick={() => {
              setCardGroup({ name: g.name, n: Date.now() }); // 왼쪽 단계 카드를 그 묶음으로
              if (g.gst === "cur") { setSel(null); setPanelOpen(true); }
            }}
          >
            <span className="fdp-g-t">
              {g.name}
              {g.gst === "cur" && g.remainSec != null && g.remainSec > 0 && <> · 약 {Math.max(1, Math.round(g.remainSec / 60))}분 남음</>}
            </span>
            <span className="fdp-gbar">
              {g.items.map((x) =>
                x.st === "cur" || x.st === "review" ? (
                  <span key={x.id} className={`fdp-gs now ${x.st}`} style={{ flexGrow: x.w }}>
                    <i style={{ width: `${x.fill}%` }} />
                    <b style={{ left: `${x.fill}%` }} />
                  </span>
                ) : (
                  <span key={x.id} className={`fdp-gs ${x.st === "done" || x.st === "skip" ? "dim" : "todo"}`} style={{ flexGrow: x.w }} />
                ),
              )}
            </span>
          </button>
        ))}
      </div>

      <div className={`fdp-body ${panelOpen ? "" : "closed"}`}>
        <div className="fdp-left">
          {/* 재민 단계 카드 (공정 묶음별). 카드를 누르면 오른쪽 회차 상세 */}
          {cardData ? (
            <StageCardList
              data={cardData}
              selectedStage={shown === START || shown === END ? null : shown}
              showGroup={cardGroup}
              onPickStage={(st) => {
                if (!st) return;
                setSel(st === curStage ? null : st);
                setTab("att");
                setPanelOpen(true);
              }}
            />
          ) : (
            <p className="text-muted">단계 기록을 불러오는 중…</p>
          )}
        </div>
        {panelOpen && (
        <div className="panel fdp-right fdp-right-in">
          <div className="block-head">
            <h3>
              <ListTree size={16} /> {shownLabel}
              {attempts > 0 && <span className="text-muted"> · {attempts}회차</span>}
              <span className={`fdp-tag ${states.get(shown) ?? "todo"}`}>{STATE_TXT[states.get(shown) ?? "todo"]}</span>
            </h3>
            <button type="button" className={`btn btn-xs ${sel ? "btn-primary" : "btn-ghost"}`} onClick={() => setSel(null)} disabled={!sel}>
              {sel ? "◎ 지금 단계로" : "지금 단계 따라가는 중"}
            </button>
            <button type="button" className="fdp-x" onClick={() => setPanelOpen(false)} aria-label="닫기" title="닫기">
              <X size={16} />
            </button>
          </div>
          <div className="fdp-tabs" role="tablist">
            {(
              [
                ["sum", "진행 요약"],
                ["att", "회차 상세"],
              ] as [Tab, string][]
            ).map(([k, t]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} className={`fdp-tab ${tab === k ? "on" : ""}`} onClick={() => setTab(k)}>
                {t}
              </button>
            ))}
          </div>
          <div className="fdp-pane">
            {tab === "sum" &&
              (shown !== START && shown !== END ? (
                <StageSummary stage={shown} s={s} insp={stageInsp} state={states.get(shown) ?? "todo"} />
              ) : shown === END ? (
                // 종료: 이 칸 전체 요약 (단계별 회차 수·결과). 누르면 그 단계로
                <div className="fdp-endsum">
                  <p className="text-muted">이 칸 작업 결과: <b>{run?.result ?? "-"}</b> · 단계를 누르면 그 단계의 진행 요약·회차 상세로 가요.</p>
                  {STAGES.filter((x) => stepsOf(x.id, allSteps).length > 0).map((x) => {
                    const n = new Set(stepsOf(x.id, allSteps).map((y) => y.attempt).filter((y) => y != null)).size;
                    const st = states.get(x.id) ?? "todo";
                    return (
                      <button key={x.id} type="button" className="fdp-endsum-row" onClick={() => { setSel(x.id); }}>
                        <span>{x.label}</span>
                        <span className="text-muted">{n > 0 ? `${n}회차` : "-"}</span>
                        <span className={`fdp-tag ${st}`}>{STATE_TXT[st]}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-muted">칸 확인과 결함 검출 단계예요. 사진 탭에서 처음 찍은 사진을 볼 수 있어요.</p>
              ))}
            {tab === "att" && (
              <AttemptDetail
                stage={shown}
                stSteps={stepsOf(shown, allSteps)}
                insp={stageInsp}
                stageTotalSec={s?.progress?.stages.find((x) => x.stage === shown)?.total_sec ?? null}
                stageDoneSec={s?.progress?.stages.find((x) => x.stage === shown)?.done_sec ?? 0}
                runId={run?.run_id ?? null}
                runEnd={run?.ended_at ?? null}
                client={client}
                photos={photos}
                scan={scanPhotos}
                envRows={envRows}
                cellId={run?.cell_id ?? null}
                src={(u) => (u.startsWith("/images/") ? client.imageSrc(u) : u)}
              />
            )}
            {tab === "photo" && (
              <AttemptPhotos stage={shown} photos={photos} scan={scanPhotos} insp={stageInsp} steps={stepsOf(shown, allSteps)} src={(u) => (u.startsWith("/images/") ? client.imageSrc(u) : u)} err={photoErr} />
            )}
            <div className="fdp-flowtab" style={{ display: tab === "flow" ? "flex" : "none" }}>
              <div className="fdp-legend">
                <span><i className="sw cur" /> 지금</span>
                <span><i className="sw pass" /> 합격·가능</span>
                <span><i className="sw fail" /> 불합격·대기</span>
                <span><i className="sw review" /> 관리자 확인</span>
                <span><i className="sw skip" /> 건너뜀</span>
              </div>
              {steps === undefined && <p className="text-muted">회차·스텝 기록을 아직 못 받았어요.</p>}
              {steps !== undefined && !detail && <p className="text-muted">이 단계는 아직 기록이 없어요.</p>}
              {err && <p className="text-danger">흐름도를 못 그렸어요: {err}</p>}
              <div ref={boxRef} className="fdp-svg" />
          {pickedStep && (
            <div className="fdp-pick">
              <div className="fdp-pick-head">
                <b>고른 칸 기록 {pickedStep.steps.length}줄</b>
                <button type="button" className="btn btn-xs btn-ghost" onClick={() => setPickedStep(null)}>
                  닫기
                </button>
              </div>
              <ul>
                {pickedStep.steps.map((x) => (
                  <li key={x.step_id}>
                    <span className="t">{hhmmss(x.t)}</span> <b>{x.node}</b>
                    {x.attempt ? ` · ${x.attempt}회차` : ""}
                    {x.tool ? ` · ${x.tool}` : ""}
                    {x.decision ? ` · ${x.decision}` : ""}
                    <div className="r">{x.reason}</div>
                  </li>
                ))}
              </ul>
            </div>
          )}
            </div>
          </div>
        </div>
        )}
      </div>
    </div>
  );
}
