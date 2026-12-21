/**
 * 칸 상세(더블클릭 화면) B안 데이터: 단계 × 회차 × 점검 항목.
 *  - STAGE_ITEMS        : 단계별 점검 항목 (coatingFlow.ts 흐름도 기준 글 · 백엔드 fake_world 측정값 이름과 맞춤)
 *  - demoCellAttempts   : DEMO. 칸 이름으로 정해지는 예시 (새로고침해도 같은 모양)
 *  - liveCellAttempts   : LIVE. /results · /steps · /reviews 로 만든다 (실패하면 null)
 *  - 관리자 인계 저장소 : 화면 안에서만 기억 (백엔드에 인계 API 가 아직 없음 → MISSING_BACKEND)
 * 모양은 cellAttemptTypes.ts 약속을 그대로 쓴다.
 */
import { useSyncExternalStore } from "react";
import { stageName, type BackendClient, type BInspection, type BProgressRun, type BReview, type BStep } from "./api/backendClient";
import { baseCellId, type CellInfo } from "./hullCellStatus";
import type { AttemptRec, AttemptResult, CellAttemptData, CheckItemDef, CheckResult, HandoffState, StageRec, StepRec } from "./cellAttemptTypes";

// ------------------------------------------------------------ 단계 목록 · 묶음
/** 백엔드 db.STAGES 순서 (16단계) */
const STAGE_IDS = [
  "B1_slag", "B2_spatter", "B3_bead", "B4_edge", "B5_primer_rust",
  "BE_blast_env", "B6_blast", "Q1_blast_check",
  "C1_dust", "C2_oil_salt",
  "D0_paint_env", "D1_coat",
  "E1_surface", "E2_dft", "E3_defect", "E4_judge",
] as const;

export function STAGE_GROUP(stage: string): string {
  if (stage.startsWith("C")) return "② 청소";
  if (stage.startsWith("D")) return "③ 도장";
  if (stage.startsWith("E")) return "④ 검사";
  return "① 표면처리";
}

/** 도막 두께 기준 (밸러스트 탱크 PSPC, 백엔드 NDFT_UM) */
const NDFT = 320;

// ------------------------------------------------------------ 점검 항목
/** 결함 잔류: 결함 단계 공통 항목. LIVE 에서 측정값을 못 읽으면 이 항목 하나로 보여 준다 */
const LEFT: CheckItemDef = { key: "left", label: "결함 잔류", threshold: "남은 비율 ≤ 10%" };
const ENV_ITEMS: CheckItemDef[] = [
  { key: "humidity", label: "상대습도", threshold: "≤ 85%" },
  { key: "dT", label: "이슬점 차", threshold: "ΔT ≥ 3 °C" },
  { key: "surface_temp_c", label: "표면 온도", threshold: "5 ~ 40 °C" },
];

export const STAGE_ITEMS: Record<string, CheckItemDef[]> = {
  B1_slag: [{ ...LEFT, label: "슬래그 잔류" }, { key: "base_damage", label: "모재 손상", threshold: "없음" }],
  B2_spatter: [{ ...LEFT, label: "스패터 잔류" }, { key: "grind_depth", label: "연삭 깊이", threshold: "≤ 0.5 mm" }],
  B3_bead: [{ ...LEFT, label: "비드 돌출 잔류" }, { key: "bead_height", label: "비드 높이", threshold: "≤ 1.0 mm" }],
  B4_edge: [{ key: "edge_r", label: "모서리 R", threshold: "R ≥ 2 mm" }, { ...LEFT, label: "날카로운 모서리" }],
  B5_primer_rust: [{ ...LEFT, label: "손상·녹 잔류" }, { key: "rust", label: "고착 녹", threshold: "없음 (St 3)" }],
  BE_blast_env: ENV_ITEMS,
  B6_blast: [
    { key: "coverage_pct", label: "블라스팅 면적", threshold: "≥ 90%" },
    { key: "sa", label: "청정도", threshold: "Sa 2½ 이상" },
    { key: "rust", label: "잔류 녹", threshold: "없음" },
  ],
  Q1_blast_check: [
    { key: "sa", label: "청정도", threshold: "Sa 2½ 이상" },
    { key: "roughness_um", label: "표면 조도", threshold: "30 ~ 75 µm" },
    { key: "rust", label: "잔류 녹", threshold: "없음" },
  ],
  C1_dust: [
    { key: "clean", label: "청소면 청결", threshold: "이물 없음" },
    { key: "abrasive", label: "연마재 잔류", threshold: "없음" },
    { key: "dust_grade", label: "분진 등급", threshold: "≤ 1 (ISO 8502-3)" },
  ],
  C2_oil_salt: [
    { key: "oil", label: "잔류 유분", threshold: "없음" },
    { key: "nacl", label: "염분 (NaCl)", threshold: "≤ 50 mg/m²" },
    { key: "other", label: "기타 오염", threshold: "없음" },
  ],
  D0_paint_env: ENV_ITEMS,
  D1_coat: [
    { key: "wft", label: "습막 두께", threshold: "≥ 240 µm (층당)" },
    { key: "layers", label: "도장 층 수", threshold: "스트라이프 2 · 스프레이 2" },
    { key: "sag", label: "흘러내림", threshold: "0곳" },
    { key: "holiday", label: "미도장부", threshold: "0곳" },
  ],
  E1_surface: [
    { key: "holiday", label: "미도장부", threshold: "0곳" },
    { key: "contam", label: "오염", threshold: "0곳" },
    { key: "appearance", label: "외관", threshold: "균일" },
  ],
  E2_dft: [
    { key: "dft_avg", label: "DFT 평균", threshold: `≥ ${NDFT} µm` },
    { key: "dft_min", label: "DFT 최소", threshold: `≥ ${NDFT * 0.9} µm (90%)` },
    { key: "below_ndft", label: "기준 미달 점", threshold: "≤ 10% (90/10)" },
  ],
  E3_defect: [
    { key: "pinhole", label: "핀홀", threshold: "0곳" },
    { key: "sag", label: "흘러내림", threshold: "0곳" },
    { key: "blister", label: "들뜸·기포", threshold: "0곳" },
    { key: "over", label: "과도막", threshold: "0곳" },
  ],
  E4_judge: [
    { ...LEFT, label: "미달 영역", threshold: "0곳" },
    { key: "rework_dft", label: "재작업부 DFT", threshold: `≥ ${NDFT} µm` },
  ],
};

const itemsOf = (stage: string): CheckItemDef[] => STAGE_ITEMS[stage] ?? [LEFT];

// ------------------------------------------------------------ 공구 · 경로 · 시간 (DEMO)
type Kind = "defect" | "gate" | "process" | "measure" | "judge";
const META: Record<string, { kind: Kind; tool?: string; tool2?: string; path?: string; min: number; what: string }> = {
  B1_slag: { kind: "defect", tool: "치핑 해머(니들 스케일러)", path: "면 · 결함 위치 반복", min: 6, what: "슬래그" },
  B2_spatter: { kind: "defect", tool: "스크레이퍼", tool2: "디스크 그라인더", path: "점 · 로봇에서 가까운 순", min: 4, what: "스패터" },
  B3_bead: { kind: "defect", tool: "디스크 그라인더", path: "선 · 용접선 추종", min: 5, what: "비드 돌출" },
  B4_edge: { kind: "defect", tool: "에지 툴", tool2: "디스크 그라인더", path: "선 · 모서리 추종", min: 4, what: "날카로운 모서리" },
  B5_primer_rust: { kind: "defect", tool: "파워 브러시", tool2: "디스크 샌더", path: "선 · 열영향부 추종", min: 5, what: "프라이머 손상·녹" },
  BE_blast_env: { kind: "gate", min: 1, what: "블라스팅 환경" },
  B6_blast: { kind: "process", tool: "블라스트 노즐", path: "면 · 래스터 (좌→우)", min: 14, what: "블라스팅" },
  Q1_blast_check: { kind: "measure", tool: "조도 측정기", path: "점 · 10점 측정", min: 3, what: "청정도·조도" },
  C1_dust: { kind: "process", tool: "진공 흡입 노즐", tool2: "에어 블로", path: "면 · 상부→하부 지그재그", min: 6, what: "연마재·분진" },
  C2_oil_salt: { kind: "process", tool: "용제 와이핑", path: "점 · 오염 영역 국소", min: 5, what: "유분·염분" },
  D0_paint_env: { kind: "gate", min: 1, what: "도장 환경" },
  D1_coat: { kind: "process", tool: "붓·롤러 → 에어리스 스프레이", path: "선 → 면 · 스트라이프 후 래스터", min: 22, what: "층별 도장" },
  E1_surface: { kind: "measure", tool: "검사 카메라", path: "면 · 전면 촬영", min: 3, what: "표면 상태" },
  E2_dft: { kind: "measure", tool: "도막 두께계", path: "점 · 10점 측정", min: 4, what: "도막 두께" },
  E3_defect: { kind: "measure", tool: "검사 카메라", path: "면 · 전면 촬영", min: 3, what: "도장 결함" },
  E4_judge: { kind: "judge", tool: "검사 카메라", tool2: "디스크 샌더", path: "점 · 미달 영역 국소", min: 4, what: "품질 판정" },
};

/** 불합격일 때 주로 걸리는 항목 (단계별 후보) */
const FAIL_KEYS: Record<string, string[]> = {
  B1_slag: ["left"], B2_spatter: ["left"], B3_bead: ["bead_height", "left"], B4_edge: ["edge_r"],
  B5_primer_rust: ["left", "rust"], BE_blast_env: ["humidity", "dT"], B6_blast: ["coverage_pct", "sa"],
  Q1_blast_check: ["roughness_um", "sa"], C1_dust: ["dust_grade", "abrasive"], C2_oil_salt: ["nacl", "oil"],
  D0_paint_env: ["humidity", "dT"], D1_coat: ["wft"], E1_surface: ["holiday", "contam"], E2_dft: ["dft_avg", "dft_min"],
  E3_defect: ["pinhole", "sag"], E4_judge: ["left"],
};

// ------------------------------------------------------------ 값 만들기 (DEMO)
const hashN = (i: number, k = 0) => Math.abs(Math.sin(i * 12.9898 + k * 78.233 + 4.1) * 43758.5453) % 1;
const between = (h: number, a: number, b: number) => a + (b - a) * h;
const f1 = (v: number) => v.toFixed(1);
const r0 = (v: number) => String(Math.round(v));

interface Ctx { found: number; left: number }
type Gen = (ok: boolean, h: number, c: Ctx) => Omit<CheckResult, "mark" | "reason">;
const pctOf = (found: number, left: number) => (found > 0 ? Math.round((left / found) * 1000) / 10 : 0);

const GEN: Record<string, Gen> = {
  // 합격 칸이면 남은 결함을 기준(10%) 안으로 맞춘다 (다른 항목 때문에 불합격인 회차에서 ✓ 인데 42% 로 보이지 않게)
  left: (ok, _h, c) => {
    if (c.found <= 0) return { value: "대상 없음", found: 0, left: 0 };
    const left = ok ? Math.min(c.left, Math.floor(c.found * 0.1)) : c.left;
    return { value: `${left}/${c.found} (${pctOf(c.found, left)}%)`, found: c.found, left };
  },
  base_damage: (ok) => ({ value: ok ? "없음" : "긁힘 1곳" }),
  grind_depth: (ok, h) => ({ value: `${(ok ? between(h, 0.15, 0.45) : between(h, 0.6, 0.9)).toFixed(2)} mm` }),
  bead_height: (ok, h) => ({ value: `${f1(ok ? between(h, 0.3, 0.9) : between(h, 1.2, 1.8))} mm` }),
  edge_r: (ok, h) => ({ value: `R ${f1(ok ? between(h, 2.0, 2.8) : between(h, 1.1, 1.8))} mm` }),
  rust: (ok) => ({ value: ok ? "없음" : "점녹 2곳" }),
  humidity: (ok, h) => ({ value: `${r0(ok ? between(h, 55, 80) : between(h, 86, 92))}%` }),
  dT: (ok, h) => ({ value: `${f1(ok ? between(h, 3.5, 9) : between(h, 1, 2.8))} °C` }),
  surface_temp_c: (ok, h) => ({ value: `${f1(ok ? between(h, 12, 28) : between(h, 2.5, 4.5))} °C` }),
  coverage_pct: (ok, h) => ({ value: `${f1(ok ? between(h, 92, 99.5) : between(h, 78, 88))}%` }),
  sa: (ok, h) => ({ value: ok ? (h > 0.7 ? "Sa 3" : "Sa 2½") : "Sa 2" }),
  roughness_um: (ok, h) => ({ value: `Rz ${r0(ok ? between(h, 38, 70) : between(h, 22, 28))} µm` }),
  clean: (ok) => ({ value: ok ? "이물 없음" : "이물 2곳" }),
  abrasive: (ok) => ({ value: ok ? "없음" : "그릿 잔류 (하부)" }),
  dust_grade: (ok, h) => ({ value: ok ? "등급 1" : `등급 ${h > 0.5 ? 3 : 2}` }),
  oil: (ok) => ({ value: ok ? "없음" : "물방울 시험 이상 1곳" }),
  nacl: (ok, h) => ({ value: `${r0(ok ? between(h, 12, 45) : between(h, 55, 90))} mg/m²` }),
  other: (ok) => ({ value: ok ? "없음" : "테이프 자국 1곳" }),
  wft: (ok, h) => ({ value: `${r0(ok ? between(h, 255, 320) : between(h, 190, 230))} µm` }),
  layers: (ok) => ({ value: ok ? "2층 (2 · 2)" : "1층" }),
  sag: (ok, h) => ({ value: ok ? "0곳" : `${1 + Math.round(h)}곳`, found: ok ? 0 : 1 + Math.round(h) }),
  holiday: (ok) => ({ value: ok ? "0곳" : "1곳", found: ok ? 0 : 1 }),
  contam: (ok) => ({ value: ok ? "0곳" : "1곳", found: ok ? 0 : 1 }),
  appearance: (ok) => ({ value: ok ? "균일" : "색 얼룩" }),
  dft_avg: (ok, h) => ({ value: `${r0(ok ? between(h, 340, 380) : between(h, 290, 315))} µm` }),
  dft_min: (ok, h) => ({ value: `${r0(ok ? between(h, 292, 318) : between(h, 235, 280))} µm` }),
  below_ndft: (ok, h) => ({ value: `${ok ? (h > 0.6 ? 1 : 0) : 3}/10점` }),
  pinhole: (ok, h) => ({ value: ok ? "0곳" : `${2 + Math.round(h)}곳`, found: ok ? 0 : 2 + Math.round(h) }),
  blister: (ok) => ({ value: ok ? "0곳" : "1곳", found: ok ? 0 : 1 }),
  over: (ok) => ({ value: ok ? "0곳" : "1곳", found: ok ? 0 : 1 }),
  rework_dft: (ok, h) => ({ value: `${r0(ok ? between(h, 330, 370) : between(h, 280, 310))} µm` }),
};

// ------------------------------------------------------------ 시각
const hms = (sec: number) => {
  const s = Math.max(0, Math.floor(sec)) % 86400;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`;
};
const hm = (sec: number) => hms(sec).slice(0, 5);

// ------------------------------------------------------------ DEMO
/** 회차 하나 계획: 통과/불합격/진행중, 걸리는 항목, 결함 수 */
interface Plan { res: AttemptResult; failKey?: string; found: number; left: number; pct?: number }

function demoAttempt(stage: string, a: number, p: Plan, startSec: number, seed: number, prevLeft: number): { rec: AttemptRec; dur: number } {
  const m = META[stage];
  const h = (k: number) => hashN(seed, k * 7 + a * 131 + STAGE_IDS.indexOf(stage as (typeof STAGE_IDS)[number]) * 17);
  const noDefect = m.kind === "defect" && p.found === 0;
  const durMin = noDefect ? 1 : m.min * (a > 1 ? 0.6 : 1) * between(h(1), 0.85, 1.25);
  const dur = Math.round(durMin * 60);
  const running = p.res === "진행중";
  const tool = noDefect || m.kind === "gate" ? undefined : a > 1 && m.tool2 ? m.tool2 : m.tool;
  const ok = p.res === "통과";
  const items = itemsOf(stage);

  // 점검 항목
  const checks: Record<string, CheckResult> = {};
  let failReason: string | undefined;
  for (const it of items) {
    if (running) { checks[it.key] = { mark: "none" }; continue; }
    const itOk = ok || it.key !== p.failKey;
    const g = GEN[it.key]?.(itOk, h(20 + it.key.length), { found: p.found, left: p.left }) ?? {};
    const c: CheckResult = { mark: itOk ? "pass" : "fail", ...g };
    if (!itOk) {
      c.reason = `${it.label} ${g.value ?? ""} — 기준 ${it.threshold} 미달`;
      failReason = c.reason;
    }
    checks[it.key] = c;
  }

  // 판단 기록
  const nodes: Omit<StepRec, "t">[] = [];
  const insp: Omit<StepRec, "t"> = ok
    ? { node: "검사", decision: "예", reason: `${m.what} 기준 충족 → 다음 단계` }
    : { node: "검사", decision: "아니오", reason: `${failReason ?? "기준 미달"} → 재작업 (${a + 1}회차)` };
  if (m.kind === "defect") {
    if (noDefect) {
      nodes.push({ node: "검출", decision: "아니오", reason: `${m.what} 대상 없음` }, { node: "작업판단", decision: "아니오", reason: "작업 생략 → 다음 단계" });
    } else {
      if (a === 1) nodes.push({ node: "검출", decision: "예", reason: `${m.what} ${p.found}곳 검출` });
      nodes.push({ node: "작업판단", decision: "예", reason: a === 1 ? `${tool} · ${m.path}` : `재작업 ${a}회차 · 남은 ${prevLeft}곳` });
      nodes.push({ node: "작업", decision: "예", reason: `${a === 1 ? p.found : prevLeft}곳 작업` });
      if (!running) nodes.push(insp);
    }
  } else if (m.kind === "gate") {
    const v = (k: string) => checks[k]?.value ?? "-";
    nodes.push(ok
      ? { node: "환경검사", decision: "예", reason: `RH ${v("humidity")} · ΔT ${v("dT")} 조건 충족` }
      : { node: "환경검사", decision: "아니오", reason: `${failReason ?? "조건 미달"} → 제습·가열 대기` });
    if (ok) nodes.push({ node: "검사", decision: "예", reason: `${m.what} 통과 → 다음 단계` });
  } else if (m.kind === "process") {
    if (stage.startsWith("C") && a === 1) nodes.push({ node: "검출", decision: "예", reason: `${m.what} 잔류 → 제거 필요` });
    nodes.push({ node: "작업판단", decision: "예", reason: a === 1 ? `${tool} · ${m.path}` : `재작업 ${a}회차` });
    nodes.push({ node: "작업", decision: "예", reason: stage === "D1_coat" ? "1층 스트라이프 → 스프레이, 2층 스트라이프 → 스프레이" : `${m.what} 작업` });
    if (!running) nodes.push(insp);
  } else if (m.kind === "measure") {
    nodes.push({ node: "작업", decision: "예", reason: `${m.what} 측정 · ${a}회차` });
    if (!running) nodes.push(insp);
  } else {
    nodes.push(a === 1
      ? { node: "작업판단", decision: "예", reason: `E1~E3 미달 ${p.found}곳 → 품질 판정` }
      : { node: "작업", decision: "예", reason: `E5 재작업: 국소 연마 → 터치업 (${prevLeft}곳)` });
    if (!running) nodes.push(ok ? { node: "검사", decision: "예", reason: "품질 판정 합격 → 작업 완료" } : insp);
  }
  const span = running ? dur * ((p.pct ?? 0) / 100) : dur;
  const steps: StepRec[] = nodes.map((n, i) => ({ ...n, t: hms(startSec + (nodes.length > 1 ? (span * i) / (nodes.length - 1) : 0)) }));

  return {
    rec: {
      attempt: a,
      result: p.res,
      start: hm(startSec),
      end: running ? undefined : hm(startSec + dur),
      pct: running ? Math.round(p.pct ?? 0) : 100,
      tool,
      path: noDefect || m.kind === "gate" ? undefined : m.path,
      steps,
      checks,
    },
    dur: running ? span : dur,
  };
}

/** 칸 상태(done/repeat/problem/active)에 맞춘 16단계 예시. 칸 이름으로 정해진다 */
export function demoCellAttempts(cellId: string, info: CellInfo | undefined): CellAttemptData {
  let seed = 0;
  for (const ch of cellId) seed = (seed * 31 + ch.charCodeAt(0)) % 9973;
  const h = (k: number) => hashN(seed, k);
  const state = info?.state;
  const n = STAGE_IDS.length;

  // 진행 중 칸: 진행률로 지금 단계와 그 단계 안 진행률
  const pos = state === "active" ? Math.min(n - 0.001, ((info?.pct ?? 0) / 100) * n) : n;
  const cur = state === "active" ? Math.floor(pos) : -1;
  const curPct = state === "active" ? (pos - cur) * 100 : 0;

  // 여러 번 · 문제 칸: 걸린 단계
  const repCand = ["B1_slag", "B2_spatter", "B5_primer_rust", "BE_blast_env", "Q1_blast_check", "C1_dust", "C2_oil_salt", "D0_paint_env", "E4_judge"];
  const probCand = ["B1_slag", "B2_spatter", "B3_bead", "B5_primer_rust", "Q1_blast_check", "C1_dust", "C2_oil_salt", "D0_paint_env", "E4_judge"];
  const repeatStages = new Set<string>();
  if (state === "repeat") {
    const k = Math.min(2, Math.max(1, (info?.runs ?? 2) - 1));
    for (let i = 0; repeatStages.size < k && i < 10; i++) repeatStages.add(repCand[Math.floor(h(40 + i) * repCand.length)]);
  }
  const probStage = state === "problem" ? probCand[Math.floor(h(3) * probCand.length)] : undefined;
  const probIdx = probStage ? STAGE_IDS.indexOf(probStage as (typeof STAGE_IDS)[number]) : -1;

  let clock = (7 * 60 + 30 + Math.floor(h(2) * 90)) * 60;
  const stages: StageRec[] = STAGE_IDS.map((stage, i) => {
    const m = META[stage];
    const fk = FAIL_KEYS[stage] ?? [itemsOf(stage)[0].key];
    const failKey = fk[Math.floor(h(60 + i) * fk.length)];
    const base: StageRec = { stage, name: stageName(stage), group: STAGE_GROUP(stage), state: "pending", items: itemsOf(stage), attempts: [] };
    const later = !info || (state === "active" && i > cur) || (state === "problem" && i > probIdx);
    if (later) return base;

    // 결함 단계: 결함이 있나 (실패·진행할 단계는 반드시 있음)
    const mustWork = repeatStages.has(stage) || i === probIdx || i === cur;
    let found = 0;
    if (m.kind === "defect") found = mustWork || h(80 + i) < 0.55 ? 3 + Math.floor(h(90 + i) * 6) : 0;
    if (m.kind === "judge") found = mustWork ? 1 + Math.floor(h(95) * 3) : 0;

    // 회차 계획
    const plans: Plan[] = [];
    const pass: Plan = { res: "통과", found, left: 0 };
    const failLeft = (prev: number) => Math.max(1, Math.ceil(prev * between(h(100 + i + prev), 0.35, 0.7)));
    if (i === probIdx) {
      const k = 2 + Math.floor(h(4) * 2);
      let left = found;
      for (let a = 0; a < k; a++) { left = m.kind === "judge" ? left : failLeft(left); plans.push({ res: "불합격", failKey, found, left }); }
    } else if (i === cur) {
      if ((info?.fails ?? 0) > 0) plans.push({ res: "불합격", failKey, found, left: failLeft(found) });
      plans.push({ res: "진행중", found, left: found, pct: curPct });
    } else if (repeatStages.has(stage)) {
      plans.push({ res: "불합격", failKey, found, left: m.kind === "judge" ? found : failLeft(found) }, pass);
    } else {
      plans.push(pass);
    }

    const attempts: AttemptRec[] = [];
    let prevLeft = found;
    plans.forEach((p, a) => {
      const { rec, dur } = demoAttempt(stage, a + 1, p, clock, seed, prevLeft);
      attempts.push(rec);
      clock += dur + 30 + Math.floor(h(110 + i + a) * 60);
      prevLeft = p.left;
    });
    // 마지막 단계 합격이면 종료 기록
    const last = attempts[attempts.length - 1];
    if (stage === "E4_judge" && last?.result === "통과") last.steps.push({ node: "종료", t: hms(clock), decision: "예", reason: "작업 완료" });

    const st: StageRec["state"] =
      i === cur ? "active" : i === probIdx ? "problem" : attempts.length > 1 ? "repeat" : "done";
    return { ...base, state: st, attempts };
  });
  return { cellId, stages };
}

// ------------------------------------------------------------ LIVE
/** /results 줄: 백엔드는 detail(JSON 측정값)도 같이 준다 */
type LInsp = BInspection & { detail?: Record<string, unknown> | null };
type LStep = BStep & { path_type?: string | null };
type LReview = BReview & { status?: string; answer?: string | null; note?: string | null; requested_at?: string; answered_at?: string | null };

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const mk = (ok: boolean, value: string, extra: Partial<CheckResult> = {}): CheckResult => ({ mark: ok ? "pass" : "fail", value, ...extra });
const countIn = (list: unknown, word: string) => (Array.isArray(list) ? list.filter((x) => x === word).length : 0);

/** detail JSON → 항목별 결과 (아는 이름만. 모르면 빈 객체) */
function checksFromDetail(stage: string, d: Record<string, unknown>): Record<string, CheckResult> {
  const out: Record<string, CheckResult> = {};
  const hum = num(d.humidity), ts = num(d.surface_temp_c), dew = num(d.dew_point);
  if (hum !== undefined) out.humidity = mk(hum <= 85, `${f1(hum)}%`);
  if (ts !== undefined) out.surface_temp_c = mk(ts >= 5 && ts <= 40, `${f1(ts)} °C`);
  if (ts !== undefined && dew !== undefined) out.dT = mk(ts - dew >= 3, `${f1(ts - dew)} °C`);
  if (typeof d.sa === "string") out.sa = mk(!/^Sa\s*(1|2)$/.test(d.sa.trim()), d.sa);
  const rough = num(d.roughness_um);
  if (rough !== undefined) out.roughness_um = mk(rough >= 30 && rough <= 75, `Rz ${rough} µm`);
  const cov = num(d.coverage_pct);
  if (cov !== undefined) out.coverage_pct = mk(cov >= 90, `${f1(cov)}%`);
  const layers = num(d.layers);
  if (layers !== undefined) out.layers = mk(layers >= 2, `${layers}층${num(d.stripe) !== undefined ? ` (${d.stripe} · ${d.spray ?? "-"})` : ""}`);
  if (Array.isArray(d.dft_um) && d.dft_um.length) {
    const xs = d.dft_um.filter((x): x is number => typeof x === "number");
    const nd = num(d.ndft_um) ?? NDFT;
    if (xs.length) {
      const avg = xs.reduce((s, x) => s + x, 0) / xs.length, mn = Math.min(...xs);
      const low = num(d.below_ndft) ?? xs.filter((x) => x < nd).length;
      out.dft_avg = mk(avg >= nd, `${r0(avg)} µm`);
      out.dft_min = mk(mn >= nd * 0.9, `${mn} µm`);
      out.below_ndft = mk(low <= xs.length * 0.1, `${low}/${xs.length}점`);
    }
  }
  if (Array.isArray(d.found)) {
    const map: Record<string, string> = { 미도장부: "holiday", 오염: "contam", 핀홀: "pinhole", 흘러내림: "sag", 들뜸: "blister", 과도막: "over" };
    for (const [word, key] of Object.entries(map)) {
      if (!itemsOf(stage).some((it) => it.key === key)) continue;
      const c = countIn(d.found, word);
      out[key] = mk(c === 0, `${c}곳`, { found: c });
    }
  }
  // 그 밖에 항목 이름과 똑같은 값 (슈퍼바이저 measure 등)
  for (const it of itemsOf(stage)) {
    if (out[it.key] || !(it.key in d)) continue;
    const v = d[it.key];
    if (typeof v === "number" || typeof v === "string") out[it.key] = { mark: "none", value: String(v) };
    else if (typeof v === "boolean") out[it.key] = mk(v, v ? "합격" : "불합격");
  }
  return out;
}

const leftCheck = (i: LInsp): CheckResult => ({
  mark: i.passed ? "pass" : "fail",
  value: i.found_count != null ? `${i.left_count ?? "-"}/${i.found_count}${i.left_pct != null ? ` (${i.left_pct}%)` : ""}` : i.passed ? "합격" : "불합격",
  found: i.found_count ?? undefined,
  left: i.left_count ?? undefined,
});

/** 이 칸의 최근 작업(run) 하나를 백엔드 기록으로. 실패하면 null */
export async function liveCellAttempts(client: Pick<BackendClient, "get">, cellId: string, runs: BProgressRun[]): Promise<CellAttemptData | null> {
  try {
    const cell = baseCellId(cellId);
    const mine = runs.filter((r) => r.cell_id && baseCellId(r.cell_id) === cell).sort((a, b) => a.started_at.localeCompare(b.started_at));
    const run = mine[mine.length - 1];
    if (!run) return null;
    const rid = run.run_id;
    const [ri, rs, rr] = await Promise.allSettled([
      client.get<{ items: LInsp[] }>("/results", { run_id: rid }),
      client.get<{ items: LStep[] }>("/steps", { run_id: rid }),
      client.get<{ items: LReview[] }>("/reviews", { status: "all", run_id: rid }),
    ]);
    if (ri.status === "rejected" && rs.status === "rejected") return null;
    const insps = ri.status === "fulfilled" ? ri.value.items ?? [] : [];
    const steps = rs.status === "fulfilled" ? rs.value.items ?? [] : [];
    const reviews = (rr.status === "fulfilled" ? rr.value.items ?? [] : []).filter((r) => r.run_id === rid);

    const runOpen = run.result === "진행중" || run.result === "환경대기";
    const prog = new Map((run.stages ?? []).map((s) => [s.stage, s]));
    const ids = [...STAGE_IDS, ...[...prog.keys()].filter((s) => !(STAGE_IDS as readonly string[]).includes(s))];

    const stages: StageRec[] = ids.map((stage) => {
      const p = prog.get(stage);
      const si = insps.filter((i) => i.stage === stage);
      const ss = steps.filter((s) => s.stage === stage);
      const waiting = reviews.find((r) => r.stage === stage && (r.status ?? "waiting") === "waiting");
      const nAtt = Math.max(p?.attempts ?? 0, ...si.map((i) => i.attempt), ...ss.map((s) => s.attempt ?? 1), 0);

      // 단계 상태
      let state: StageRec["state"];
      // 판단이 전부 "아니오"이고 작업·검사 기록이 없으면 건너뜀 (완료로 세지 않는다)
      const judged = ss.filter((s) => s.node === "작업판단");
      const onlySkipped = !p && si.length === 0 && judged.length > 0 && judged.every((s) => s.decision === "아니오");
      if (onlySkipped) state = "skip";
      else if (!p) state = ss.length || si.length || run.result === "통과" ? (nAtt > 1 ? "repeat" : "done") : "pending";
      else if (p.state === "끝남") state = nAtt > 1 ? "repeat" : "done";
      else if (p.state === "남음") state = "pending";
      else if (waiting || !runOpen) state = "problem";
      else state = "active";
      if (state === "skip") return { stage, name: stageName(stage), group: STAGE_GROUP(stage), state, items: itemsOf(stage), attempts: [] };
      if (state === "pending" && nAtt === 0) return { stage, name: stageName(stage), group: STAGE_GROUP(stage), state, items: itemsOf(stage), attempts: [] };

      // 회차
      const attempts: AttemptRec[] = [];
      for (let a = 1; a <= nAtt; a++) {
        const ins = si.filter((i) => i.attempt === a).pop();
        const st = ss.filter((s) => (s.attempt ?? 1) === a);
        let result: AttemptResult;
        if (ins) result = ins.passed ? "통과" : "불합격";
        else if (a === nAtt && state === "active") result = "진행중";
        else if (state === "done" || state === "repeat") result = "통과";
        else result = "대기";
        const times = [...st.map((s) => s.t), ...(ins ? [ins.t] : [])].sort();
        const checks: Record<string, CheckResult> = ins?.detail && typeof ins.detail === "object" ? checksFromDetail(stage, ins.detail) : {};
        const failStep = st.filter((s) => s.node === "검사" && s.decision === "아니오").pop();
        // 측정값을 못 읽었거나 결함 수가 있으면 결함 잔류 칸
        if (ins && (ins.found_count != null || Object.keys(checks).length === 0)) checks.left = leftCheck(ins);
        // 측정값 칸에 합격 여부가 없으면 검사 결과를 따른다
        for (const c of Object.values(checks)) if (c.mark === "none" && ins) c.mark = ins.passed ? "pass" : "fail";
        if (result === "불합격") {
          const why = failStep?.reason ?? waiting?.reason ?? "기준 미달";
          for (const c of Object.values(checks)) if (c.mark === "fail") c.reason = why;
        }
        const tStep = st.find((s) => s.tool);
        const pStep = st.find((s) => s.path_type);
        const pct = result === "진행중"
          ? Math.round(p?.total_sec ? Math.min(99, (p.done_sec / p.total_sec) * 100) : 0)
          : result === "대기" ? 0 : 100;
        attempts.push({
          attempt: a,
          result,
          start: times[0]?.slice(11, 16) ?? run.started_at.slice(11, 16),
          end: result === "진행중" || !times.length ? undefined : times[times.length - 1].slice(11, 16),
          pct,
          tool: tStep?.tool ?? undefined,
          path: pStep?.path_type ? `${pStep.path_type}형 경로` : undefined,
          steps: st.map((s) => ({ node: s.node, t: s.t.slice(11, 19), decision: s.decision ?? undefined, reason: s.reason ?? undefined })),
          checks,
        });
      }

      // 항목: 아는 항목 중 값이 하나라도 있는 것 + 결함 잔류. 하나도 없으면 결함 잔류만
      const seen = new Set(attempts.flatMap((a) => Object.keys(a.checks)));
      let items = itemsOf(stage).filter((it) => seen.has(it.key));
      if (seen.has("left") && !items.some((it) => it.key === "left")) items = [...items, LEFT];
      if (!items.length) items = [itemsOf(stage).find((it) => it.key === "left") ?? LEFT];

      // 인계: 기다리는 확인 요청 → requested, 답한 요청 → 재개 / 수동 처리
      const rv = waiting ?? reviews.filter((r) => r.stage === stage).pop();
      const handoff: HandoffState | undefined = rv
        ? {
            status: (rv.status ?? "waiting") === "waiting" ? "requested" : rv.answer === "retry" ? "resumed" : "manual_done",
            note: rv.note || rv.reason || "",
            at: (rv.answered_at ?? rv.requested_at ?? "").slice(11, 16),
          }
        : undefined;
      return { stage, name: stageName(stage), group: STAGE_GROUP(stage), state, items, attempts, handoff };
    });
    return { cellId: cell, runId: rid, stages };
  } catch {
    return null;
  }
}

// ------------------------------------------------------------ 관리자 인계 저장소 (화면 안에서만)
const EMPTY_H: Record<string, HandoffState> = {};
let store: Record<string, Record<string, HandoffState>> = {};
let version = 0;
const listeners = new Set<() => void>();
const nowHm = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

function emit() {
  version++;
  for (const l of listeners) l();
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** 사람이 관리자에게 인계 요청 */
export function requestHandoff(cellId: string, stage: string, note: string): void {
  const k = baseCellId(cellId);
  store = { ...store, [k]: { ...(store[k] ?? {}), [stage]: { status: "requested", note, at: nowHm() } } };
  emit();
}

/** 인계 상태 바꾸기 (수동 처리 끝 / 로봇 재개). 요청이 없던 단계면 새로 만든다 */
export function setHandoffStatus(cellId: string, stage: string, status: HandoffState["status"]): void {
  const k = baseCellId(cellId);
  const prev = store[k]?.[stage];
  store = { ...store, [k]: { ...(store[k] ?? {}), [stage]: { status, note: prev?.note ?? "", at: nowHm() } } };
  emit();
}

export function getHandoffs(cellId: string): Record<string, HandoffState> {
  return store[baseCellId(cellId)] ?? EMPTY_H;
}

/** 이 칸의 인계 상태 (바뀌면 다시 그림) */
export function useHandoffs(cellId: string): Record<string, HandoffState> {
  const get = () => getHandoffs(cellId);
  return useSyncExternalStore(subscribe, get, get);
}

/** 인계가 바뀔 때마다 1씩 오르는 수 (3D 선체 표시 갱신용) */
export function useHandoffVersion(): number {
  const get = () => version;
  return useSyncExternalStore(subscribe, get, get);
}

/** 관리자 답을 기다리는 인계가 있는 칸인가 (includeDone: 끝난·재개한 인계도 포함) */
export function cellHasHandoff(cellId: string, includeDone = false): boolean {
  return Object.values(getHandoffs(cellId)).some((h) => includeDone || h.status === "requested");
}

/** 저장소 인계를 단계에 덮어쓴다 (저장소가 백엔드 기록보다 우선) */
export function applyHandoffs(data: CellAttemptData, h: Record<string, HandoffState>): CellAttemptData {
  if (!Object.keys(h).length) return data;
  return { ...data, stages: data.stages.map((s) => (h[s.stage] ? { ...s, handoff: h[s.stage] } : s)) };
}

// ------------------------------------------------------------ 백엔드에 없는 것
/** LIVE 로 다 보이려면 백엔드에 더 있어야 하는 것 */
export const MISSING_BACKEND: string[] = [
  "GET /images?run_id&stage&attempt&kind (작업 전/후 사진 목록) + GET /images/{id} (사진 파일) — images 표는 있지만 읽는 API 가 없음",
  "POST /runs/{run_id}/handoff {stage, note} (사람이 먼저 관리자 인계 요청. 지금 reviews 는 슈퍼바이저가 5회 뒤에만 만든다)",
  "POST /runs/{run_id}/handoff/{stage}/done {note} (관리자가 손으로 처리 끝)",
  "POST /runs/{run_id}/handoff/{stage}/resume (로봇 작업 재개)",
  "inspections.detail 에 항목별 측정값 (C1 분진 등급·연마재, C2 NaCl mg/m²·유분, D1 습막 두께, B2~B4 연삭 깊이·비드 높이·모서리 R 등) — 지금은 Q1·E1~E3·BE·D0·D1 일부만",
  "steps 에 회차 경로 설명 (점/선/면 말고 순서: 예 '상부→하부 지그재그')",
  "GET /reviews 응답 타입에 status·answer·note·requested_at 를 프런트 BReview 에도 반영",
];
