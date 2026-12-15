// 수퍼바이저가 짠 경로(paths.json) → 웹 전공정 단계(PipelineStage). 4단계: 수퍼바이저가 계획하고 웹은 재생만 한다.
// 경로점 (x, y, tool_on) 0~1 → 판 mm 경로 묶음. 공구를 누른 채 이어진 점들이 획 하나, 한 점만 누르면 점.
// 단계 이름·공구·칠 범위(clipRects) 같은 화면 정보는 웹이 만든 같은 단계에서 가져오고, 경로만 수퍼바이저 것으로 바꾼다.
import type { MotionSegment, PipelineStage, StageTask } from "../../surface";
import { SUPERVISOR_ACTIONS, WORK_MM, type Waypoint } from "../domain/contract";

/** 수퍼바이저 paths.json 한 줄 (supervisor.py _dump) */
export interface SupervisorPathEntry {
  task: number;
  stage: string;
  flow_id?: string;
  round: number;
  tool: string;
  action?: string;
  path_type: string;
  length?: number;
  waypoints: Waypoint[];
  /** 팔이 긋는 것과 같은 화면 그림 좌표 획 (작업 mm 300×200, 좌현 반전 적용 · control.work_strokes). 12-15 이후 실행부터 */
  strokes_mm?: [number, number][][];
  /** 이 작업의 대상 결함 id (있으면) */
  targets?: number[];
  /** 실행 중 진행: 작업이 끝남 / 점 작업에서 끝난 점 수 */
  done?: boolean;
  done_points?: number;
}

/**
 * 경로점 → 판 mm 경로 묶음.
 * mirrorX: 수퍼바이저는 원래 판 사진(좌우 반전 전) 기준으로 짠다. 좌현 칸은 웹이 판을 좌우 반전해서 보여 주므로 x를 뒤집는다.
 */
export function waypointsToSegments(wps: Waypoint[], mirrorX = false): MotionSegment[] {
  const out: MotionSegment[] = [];
  let run: [number, number][] = [];
  const flush = () => {
    if (run.length === 1) out.push({ kind: "point", points: run, contact: true });
    else if (run.length > 1) out.push({ kind: "line", points: run, contact: true });
    run = [];
  };
  for (const [x, y, on] of wps) {
    if (on) run.push([(mirrorX ? 1 - x : x) * WORK_MM[0], y * WORK_MM[1]]);
    else flush();
  }
  flush();
  return out;
}

/** 공구 → 작업 (paths.json 에 action 이 없던 예전 실행용. 수퍼바이저 작업끼리는 공구가 겹치지 않음) */
function actionOf(e: SupervisorPathEntry): string | null {
  if (e.action) return e.action;
  for (const [a, v] of Object.entries(SUPERVISOR_ACTIONS)) if (v.supervisor !== false && v.tool === e.tool) return a;
  return null;
}

/** 작업 → 웹 단계 key (웹 단계가 없는 디스크 샌더는 같은 단계인 B5 녹 처리로) */
function webStageOf(action: string): string | null {
  if (action === "sand_rust") return "b5_rust";
  return SUPERVISOR_ACTIONS[action]?.web_stage ?? null;
}

/** 수퍼바이저 작업이 맡는 웹 단계들 (이 단계들은 수퍼바이저 경로로 바뀜, 없으면 이번 실행에서 건너뛴 것) */
export const SUPERVISOR_WEB_STAGES: ReadonlySet<string> = new Set(
  Object.keys(SUPERVISOR_ACTIONS).filter((a) => SUPERVISOR_ACTIONS[a].supervisor !== false)
    .map(webStageOf).filter((k): k is string => Boolean(k))
);

/**
 * 웹 전공정 단계의 경로를 수퍼바이저 경로로 바꾼다. 회차(round)는 순서대로 이어 붙인다 (재작업도 그대로 재생).
 * 수퍼바이저에 없는 웹 단계(B4 모서리 라운딩, 검사 단계 등)는 웹 것 그대로 둔다.
 */
export function supervisorPathsToStages(entries: SupervisorPathEntry[], webStages: PipelineStage[], mirrorX = false): {
  stages: PipelineStage[];
  unmatched: SupervisorPathEntry[];
} {
  const segs = new Map<string, MotionSegment[]>();
  const tasks = new Map<string, StageTask[]>();
  const unmatched: SupervisorPathEntry[] = [];
  for (const e of entries) {
    const a = actionOf(e);
    const key = a ? webStageOf(a) : null;
    if (!key || !webStages.some((s) => s.key === key)) { unmatched.push(e); continue; }
    const list = segs.get(key) ?? [];
    const from = list.length;
    list.push(...waypointsToSegments(e.waypoints, mirrorX));
    segs.set(key, list);
    const tl = tasks.get(key) ?? [];
    tl.push({ targetIds: e.targets ?? [], segFrom: from, segTo: list.length });
    tasks.set(key, tl);
  }
  const stages = webStages.map((st): PipelineStage => {
    if (!SUPERVISOR_WEB_STAGES.has(st.key)) return st;
    return { ...st, segments: segs.get(st.key) ?? [], tasks: tasks.get(st.key) ?? [] };
  });
  return { stages, unmatched };
}
