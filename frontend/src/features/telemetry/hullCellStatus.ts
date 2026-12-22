/**
 * 선체 3D 셀 상태: 색 규칙·기록 → 상태 바꾸기·예시(데모) 진행을 한곳에 모은다.
 *  - 파랑 done    : 한 번에 끝난 칸 (통과)
 *  - 노랑 repeat  : 여러 번 한 칸 (같은 칸 작업 2회 이상, 또는 재작업이 있었던 통과)
 *  - 빨강 problem : 문제가 생겼거나 안 된 칸 (실패·중단·확인대기·환경대기 등 통과가 아닌 끝)
 *  - 진행 active  : 지금 하는 칸. 파랑이 왼쪽→오른쪽으로 칠해졌다 지워지기를 되풀이하고 % 를 띄운다
 * 우선순위: 진행 > 문제 > 여러 번 > 끝남 (여러 번 했어도 마지막이 실패면 빨강)
 *
 * 2026-12-15 관제 합치기 결정(재홍): 색은 완료 vs 미완료 두 가지만 쓴다.
 *  - 완료(파랑) = done·repeat (통과로 끝남, 여러 번 했어도 통과면 완료)
 *  - (수정) 미완료 색도 없앰: 끝난 칸은 모두 완료(파랑), 진행 중만 따로
 *  - 작업 중 = active (그대로)
 */
import { useEffect, useState } from "react";
import { stageName, type BProgressRun } from "./api/backendClient";
import { DEMO_CELL, scenarioWork } from "./api/demoScenario";

export type CellState = "done" | "repeat" | "problem" | "active";

export interface CellInfo {
  state: CellState;
  /** 같은 칸을 몇 번 작업했나 */
  runs: number;
  /** 진행 칸의 진행률 0~100 (모르면 없음) */
  pct?: number;
  /** 마지막 작업 결과 */
  result?: string;
  /** 지금(또는 마지막으로) 하던 작업 이름 */
  task?: string;
  /** 통과로 끝난 횟수 · 실패·중단 등으로 끝난 횟수 · 재작업 횟수 */
  passes?: number;
  fails?: number;
  rework?: number;
  /** 마지막 실패 이유 (기록에 있을 때만) */
  lastFail?: string;
  /** 마지막 작업 번호 (LIVE) */
  runId?: number;
}

export const CELL_STYLE: Record<CellState, { color: string; label: string }> = {
  done: { color: "#2f7bff", label: "진행 완료" },
  repeat: { color: "#2f7bff", label: "진행 완료" }, // 완료와 같은 색 (완료 vs 작업 중만 나눈다)
  problem: { color: "#2f7bff", label: "진행 완료" }, // 안 씀 (모두 완료로 셈)
  active: { color: "#facc15", label: "작업 중" },
};

/** 작업 단위 이름(S-c40-r03-tl)에서 칸 이름(S-c40-r03)만 */
export const baseCellId = (id: string) => id.replace(/-(tl|tr|bl|br)$/, "");

/** 마지막으로 받은 /progress runs (관제 화면 어디서 받든 같이 쓴다). 선박 화면을 다시 열 때 바로 칠하려고 */
export const progressRunsCache: { runs: BProgressRun[] | null } = { runs: null };

/** 백엔드 기록(/progress runs) + 지금 작업 → 칸별 상태 */
export function cellsFromRuns(
  runs: BProgressRun[],
  current: { cellId: string | null; result: string | null; pct: number | null; task?: string | null } | null,
): Map<string, CellInfo> {
  const by = new Map<string, BProgressRun[]>();
  for (const r of [...runs].sort((a, b) => a.started_at.localeCompare(b.started_at))) {
    if (!r.cell_id) continue;
    const k = baseCellId(r.cell_id);
    by.set(k, [...(by.get(k) ?? []), r]);
  }
  const out = new Map<string, CellInfo>();
  for (const [k, list] of by) {
    const last = list[list.length - 1];
    let state: CellState;
    if (last.result === "진행중") state = "active";
    // 2026-12-15 재홍: 작업 중(노랑)은 지금 로봇이 하는 칸 하나뿐. 나머지 기록 있는 칸은 모두 완료(파랑)
    else state = "done";
    const pct = state === "active" ? runPct(last) : undefined;
    const failed = list.filter((r) => r.result !== "통과" && r.result !== "진행중");
    const lastFailed = failed[failed.length - 1];
    out.set(k, {
      state,
      runs: list.length,
      pct,
      result: last.result,
      task: taskOf(last),
      passes: list.filter((r) => r.result === "통과").length,
      fails: failed.length,
      rework: list.reduce((a, r) => a + (r.rework_count ?? 0), 0),
      // 백엔드 기록에는 실패 '이유' 칸이 없어 결과 이름(실패·중단·환경대기 …)과 작업 번호로 대신한다
      lastFail: lastFailed ? `${lastFailed.result} (작업 ${lastFailed.run_id}${taskOf(lastFailed) ? ` · ${taskOf(lastFailed)}` : ""})` : undefined,
      runId: last.run_id,
    });
  }
  if (current?.cellId && current.result === "진행중") {
    const k = baseCellId(current.cellId);
    const prev = out.get(k);
    out.set(k, { ...prev, state: "active", runs: prev?.runs ?? 1, pct: current.pct ?? prev?.pct, result: "진행중", task: current.task ?? prev?.task });
  }
  return out;
}

/** 작업의 진행 중 단계(없으면 마지막으로 손댄 단계) 이름 */
function taskOf(r: BProgressRun): string | undefined {
  const st = r.stages ?? [];
  const cur = st.find((x) => x.state === "진행중") ?? [...st].reverse().find((x) => x.attempts > 0);
  if (!cur) return undefined;
  return `${stageName(cur.stage)}${cur.attempts > 1 ? ` · ${cur.attempts}회차` : ""}`;
}

function runPct(r: BProgressRun): number | undefined {
  if (r.time_pct != null) return r.time_pct;
  const all = r.stages_total + (r.stages_skipped ?? 0);
  return all > 0 ? ((r.stages_passed + (r.stages_skipped ?? 0)) / all) * 100 : undefined;
}

// ------------------------------------------------------------ 예시 진행 (기록이 없을 때)
/** 좌현 c20~c43 열을 열마다 위→아래·아래→위 지그재그로 작업하는 흉내. 칸 하나에 약 12초 */
const DEMO_SIDE = "P";
const DEMO_COLS: [number, number] = [20, 43];
const DEMO_ROWS = 16;
const DEMO_SEEDED = 70; // 처음에 이미 끝나 있는 칸 수
const DEMO_STEP_MS = 300;
const DEMO_PCT_STEP = 2.5;

function demoOrder(): string[] {
  const ids: string[] = [];
  for (let c = DEMO_COLS[0]; c <= DEMO_COLS[1]; c++) {
    const rows = Array.from({ length: DEMO_ROWS }, (_, i) => i);
    if ((c - DEMO_COLS[0]) % 2 === 1) rows.reverse();
    for (const r of rows) ids.push(`${DEMO_SIDE}-c${String(c).padStart(2, "0")}-r${String(r).padStart(2, "0")}`);
  }
  return ids;
}

const DEMO_TASKS = ["표면처리 (블라스팅)", "청소 (분진 제거)", "도장 1회차", "도장 2회차", "도막 검사"];
const DEMO_REASONS = ["도막 두께 미달 (DFT 210/250 µm)", "잔류 녹 검출 (Sa 2.5 미달)", "습도 85% 초과로 중단", "핀홀 3곳 검출", "분진 잔류 (등급 3)"];
const hash = (i: number, k = 0) => Math.abs(Math.sin(i * 12.9898 + k * 78.233 + 4.1) * 43758.5453) % 1;

/** 칸 번호로 정해지는 결과 (새로고침해도 같은 모양) */
function demoOutcome(i: number): CellInfo {
  const h = hash(i);
  const reason = DEMO_REASONS[Math.floor(hash(i, 2) * DEMO_REASONS.length)];
  if (h < 0.1) {
    const fails = 1 + Math.floor(hash(i, 3) * 2);
    return { state: "done", runs: fails, result: "실패", task: DEMO_TASKS[1 + Math.floor(hash(i, 1) * 4)], passes: 0, fails, rework: fails - 1, lastFail: reason };
  }
  if (h < 0.27) {
    const runs = 2 + Math.floor(hash(i, 3) * 2);
    return { state: "done", runs, result: "통과", task: DEMO_TASKS[4], passes: 1, fails: runs - 1, rework: runs - 1, lastFail: reason };
  }
  return { state: "done", runs: 1, result: "통과", task: DEMO_TASKS[4], passes: 1, fails: 0, rework: 0 };
}

/** 진행률로 지금 하는 작업 이름 */
const demoTask = (pct: number) => DEMO_TASKS[Math.min(DEMO_TASKS.length - 1, Math.floor(pct / 20))];

export function useDemoHullCells(enabled: boolean): Map<string, CellInfo> {
  const [cells, setCells] = useState<Map<string, CellInfo>>(() => new Map());
  useEffect(() => {
    if (!enabled) return;
    const order = demoOrder();
    let idx = DEMO_SEEDED;
    let pct = 35;
    const build = () => {
      const m = new Map<string, CellInfo>();
      for (let i = 0; i < idx && i < order.length; i++) m.set(order[i], demoOutcome(i));
      const scene = scenarioWork();
      // 시나리오가 도는 동안은 '작업 중' 칸이 시나리오 칸 하나뿐이게, 배경 진행 칸은 띄우지 않는다
      if (scene.ended && idx < order.length) {
        // 몇몇 칸은 앞서 한 번 실패한 뒤 다시 하는 중
        const again = hash(idx, 5) < 0.35;
        m.set(order[idx], {
          state: "active",
          runs: again ? 2 : 1,
          pct,
          result: "진행중",
          task: demoTask(pct),
          passes: 0,
          fails: again ? 1 : 0,
          rework: again ? 1 : 0,
          lastFail: again ? DEMO_REASONS[Math.floor(hash(idx, 2) * DEMO_REASONS.length)] : undefined,
        });
      }
      // 시나리오 칸(DEMO_CELL)은 재생 시나리오 상태로 고정한다 (나머지 칸은 배경 예시). 스윕보다 우선
      const { result } = scene;
      const task = scene.work?.label ?? DEMO_TASKS[0];
      m.set(
        DEMO_CELL,
        result === "통과" || result === "중단"
          ? { state: "done", runs: 1, result, task, passes: result === "통과" ? 1 : 0, fails: result === "통과" ? 0 : 1, rework: 0 }
          : { state: "active", runs: 1, pct: 40, result, task, passes: 0, fails: 0, rework: 0 }
      );
      return m;
    };
    setCells(build());
    const id = window.setInterval(() => {
      pct += DEMO_PCT_STEP;
      if (pct >= 100) {
        idx = idx + 1 >= order.length ? DEMO_SEEDED : idx + 1;
        pct = 0;
      }
      setCells(build());
    }, DEMO_STEP_MS);
    return () => window.clearInterval(id);
  }, [enabled]);
  return enabled ? cells : EMPTY;
}
const EMPTY = new Map<string, CellInfo>();

// ------------------------------------------------------------ 칸 하나의 공정 목록 (칸 더블클릭 화면)
export type ProcState = CellState | "pending";

export interface ProcItem {
  key: string;
  name: string;
  state: ProcState;
  /** 이 공정 진행률 0~100 */
  pct: number;
  /** 시작 시각 (HH:MM) · 걸린 시간 (초) */
  start?: string;
  elapsedSec?: number;
  attempts: number;
  passes: number;
  fails: number;
  lastFail?: string;
  tool?: string;
  /** 공정별 자세한 값 [이름, 값] */
  params: [string, string][];
  runId?: number;
}

/** 진행 중 → 문제 → 여러 번 → 끝남 → 아직 순으로 (진행 중 공정이 맨 앞) */
const PROC_ORDER: Record<ProcState, number> = { active: 0, problem: 1, repeat: 2, done: 3, pending: 4 };
export const sortProcs = (a: ProcItem, b: ProcItem) => PROC_ORDER[a.state] - PROC_ORDER[b.state];

/** LIVE: /progress 의 이 칸 작업 기록 → 단계별 공정 */
export function procsFromRuns(cellId: string, runs: BProgressRun[]): ProcItem[] {
  const mine = runs.filter((r) => r.cell_id && baseCellId(r.cell_id) === cellId).sort((a, b) => a.started_at.localeCompare(b.started_at));
  const items: ProcItem[] = [];
  for (const r of mine) {
    for (const st of r.stages ?? []) {
      const failed = r.result !== "통과" && r.result !== "진행중" && st.state !== "끝남" && st.attempts > 0;
      const state: ProcState =
        st.state === "진행중" ? "active" : failed ? "problem" : st.state === "끝남" ? (st.attempts > 1 ? "repeat" : "done") : "pending";
      const pct = st.state === "끝남" ? 100 : st.total_sec ? Math.min(100, (st.done_sec / st.total_sec) * 100) : 0;
      items.push({
        key: `${r.run_id}-${st.stage}`,
        name: stageName(st.stage),
        state,
        pct,
        start: r.started_at.slice(11, 16),
        elapsedSec: st.done_sec,
        attempts: st.attempts,
        passes: st.state === "끝남" ? 1 : 0,
        fails: Math.max(0, st.attempts - (st.state === "끝남" ? 1 : 0)),
        // 백엔드 기록에는 실패 이유 칸이 없어 작업 결과 이름과 작업 번호로 대신한다
        lastFail: failed ? `${r.result} (작업 ${r.run_id})` : undefined,
        params: [
          ["단계 코드", st.stage],
          ["찾은 결함 수", st.found_count != null ? `${st.found_count}개` : "-"],
          ["예상 시간", st.total_sec ? `${Math.round(st.total_sec / 60)}분` : "-"],
          ["작업 결과", r.result],
        ],
        runId: r.run_id,
      });
    }
  }
  return items.filter((p) => p.state !== "pending").sort(sortProcs);
}

/** DEMO: 칸 상태에 맞춘 공정 5개 (표면처리 → 청소 → 도장 1·2회차 → 검사) */
const DEMO_PROCS: { name: string; tool: string; min: number; params: (h: number) => [string, string][] }[] = [
  { name: DEMO_TASKS[0], tool: "T5 블라스트 노즐", min: 14, params: (h) => [["연마재", "가넷 #30"], ["노즐 압력", `${(6.5 + h).toFixed(1)} bar`], ["표면 조도", `Rz ${Math.round(60 + h * 20)} µm`], ["청정도", "Sa 2.5"]] },
  { name: DEMO_TASKS[1], tool: "T6 진공·에어 노즐", min: 6, params: (h) => [["분진 등급", `${1 + Math.round(h)} (ISO 8502-3)`], ["염분", `${Math.round(18 + h * 20)} mg/m²`], ["표면 온도", `${(14 + h * 6).toFixed(1)} °C`]] },
  { name: DEMO_TASKS[2], tool: "T8 에어리스 스프레이", min: 11, params: (h) => [["도료", "에폭시 프라이머"], ["습도", `${Math.round(62 + h * 20)}%`], ["습막 두께", `${Math.round(180 + h * 40)} µm`], ["희석률", `${(5 + h * 5).toFixed(0)}%`]] },
  { name: DEMO_TASKS[3], tool: "T8 에어리스 스프레이", min: 11, params: (h) => [["도료", "에폭시 탑코트"], ["습도", `${Math.round(60 + h * 20)}%`], ["건조 도막(DFT)", `${Math.round(230 + h * 50)} µm`], ["도막 간격", "6시간"]] },
  { name: DEMO_TASKS[4], tool: "만능검사 (DFT · 카메라)", min: 5, params: (h) => [["측정점", "10점"], ["DFT 평균", `${Math.round(240 + h * 30)} µm`], ["핀홀", `${Math.round(h * 3)}곳`], ["판정 기준", "DFT ≥ 250 µm, 핀홀 0"]] },
];

export function demoProcs(cellId: string, info: CellInfo | undefined): ProcItem[] {
  if (!info) return [];
  let seed = 0;
  for (const ch of cellId) seed = (seed * 31 + ch.charCodeAt(0)) % 9973;
  const h = (k: number) => hash(seed, k);
  // 진행 중 칸: 진행률로 지금 공정을 정한다
  const cur = info.state === "active" ? Math.min(4, Math.floor((info.pct ?? 0) / 20)) : -1;
  // 여러 번·문제 칸: 어느 공정에서 다시 했는지/멈췄는지
  const hitIdx = 1 + Math.floor(h(1) * 4);
  let clock = 8 * 60 + Math.floor(h(2) * 60);
  const items: ProcItem[] = [];
  DEMO_PROCS.forEach((d, i) => {
    let state: ProcState = "done";
    let pct = 100, fails = 0, passes = 1, lastFail: string | undefined;
    if (info.state === "active") {
      if (i > cur) return; // 아직 안 한 공정은 빼고
      if (i === cur) {
        state = "active";
        pct = ((info.pct ?? 0) % 20) * 5;
        passes = 0;
        if ((info.fails ?? 0) > 0) { fails = info.fails ?? 0; lastFail = info.lastFail; }
      }
    } else if (info.state === "problem") {
      if (i > hitIdx) return;
      if (i === hitIdx) { state = "problem"; pct = Math.round(40 + h(3) * 50); passes = 0; fails = info.fails ?? 1; lastFail = info.lastFail; }
    } else if (info.state === "repeat" && i === hitIdx) {
      state = "repeat";
      fails = info.fails ?? 1;
      lastFail = info.lastFail;
    }
    const mins = d.min * (1 + fails) + Math.round(h(10 + i) * 4);
    const startMin = clock;
    clock += mins;
    items.push({
      key: `${cellId}-${i}`,
      name: d.name,
      state,
      pct,
      start: `${String(Math.floor(startMin / 60) % 24).padStart(2, "0")}:${String(startMin % 60).padStart(2, "0")}`,
      elapsedSec: (state === "active" ? Math.round((mins * pct) / 100) : mins) * 60,
      attempts: fails + (state === "active" ? 1 : passes),
      passes,
      fails,
      lastFail,
      tool: d.tool,
      params: d.params(h(20 + i)),
    });
  });
  return items.sort(sortProcs);
}

// ------------------------------------------------------------ 선체 전체 진행 비율 (진행 막대)
export type HullRatioKey = CellState | "untouched";

export interface HullRatios {
  /** 전체 칸 수 (totalCells 와 손댄 칸 수 중 큰 값) */
  total: number;
  /** 상태별 칸 수 · 전체 대비 % (0~100) */
  counts: Record<HullRatioKey, number>;
  pct: Record<HullRatioKey, number>;
  /** 손댄 칸 (done+repeat+problem+active) */
  touched: number;
  touchedPct: number;
  /** 끝난 칸 (done+repeat) */
  finished: number;
  finishedPct: number;
}

/** 칸 상태 → 선체 전체 대비 상태별 칸 수와 % (아직 = 전체 - 손댄 칸) */
export function hullRatios(cells: Map<string, CellInfo>, totalCells: number): HullRatios {
  const counts: Record<HullRatioKey, number> = { done: 0, repeat: 0, problem: 0, active: 0, untouched: 0 };
  for (const c of cells.values()) counts[c.state]++;
  const touched = counts.done + counts.repeat + counts.problem + counts.active;
  const total = Math.max(totalCells, touched);
  counts.untouched = total - touched;
  const p = (n: number) => (total > 0 ? (n / total) * 100 : 0);
  const pct = {} as Record<HullRatioKey, number>;
  for (const k of Object.keys(counts) as HullRatioKey[]) pct[k] = p(counts[k]);
  const finished = counts.done + counts.repeat;
  return { total, counts, pct, touched, touchedPct: p(touched), finished, finishedPct: p(finished) };
}
