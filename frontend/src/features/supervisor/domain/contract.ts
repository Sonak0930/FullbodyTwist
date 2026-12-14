// 수퍼바이저(backend/supervisor)와 같이 쓰는 계약.
// 이름 대응표는 backend/supervisor/contract.json 한 파일이 기준이고, 여기서는 그 파일을 그대로 읽는다.
// 형식(Task, PlannedTask)은 backend/supervisor/schema.py 를 옮긴 것.
import contractJson from "../../../../../backend/supervisor/contract.json";

export type PathType = "point" | "line" | "area";

/** schema.Detection: box 는 (cx, cy, w, h) 0~1 정규화 */
export interface SupervisorDetection {
  id: number;
  cls: string;
  conf: number;
  box: [number, number, number, number];
  source: string;
  xyz: [number, number, number] | null;
}

/** schema.Task */
export interface SupervisorTask {
  id: number;
  stage: string;
  action: string;
  tool: string;
  path_type: PathType;
  targets: SupervisorDetection[];
  needs_env: boolean;
  status: "pending" | "blocked" | "done" | "failed";
  attempts: number;
  note: string;
}

/** 경로점 (x, y, tool_on): 0~1 정규화, tool_on=false 는 공구를 든 이동 */
export type Waypoint = [number, number, boolean];

/** schema.PlannedTask */
export interface SupervisorPlannedTask {
  task: SupervisorTask;
  waypoints: Waypoint[];
  length: number;
}

interface StageEntry { flow: string; web: string[]; supervisor?: boolean }
interface ActionEntry { tool: string; path_type: PathType; web_stage: string | null; supervisor?: boolean; classes?: string[] }
interface ClassEntry { ko: string; supervisor: boolean | string; stage: string | null; web_tool: string | null }

/** '_about' 설명 키를 뺀 표 */
function items<T>(table: Record<string, unknown>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(table)) if (!k.startsWith("_")) out[k] = v as T;
  return out;
}

export const CONTRACT_VERSION: number = contractJson.version;
export const WORK_MM = contractJson.coords.work_mm as [number, number];
export const SUPERVISOR_TOOLS = items<string | null>(contractJson.tools);
export const SUPERVISOR_STAGES = items<StageEntry>(contractJson.stages);
export const SUPERVISOR_ACTIONS = items<ActionEntry>(contractJson.actions);
export const SUPERVISOR_CLASSES = items<ClassEntry>(contractJson.classes);

/** 웹 단계 key → 수퍼바이저 단계 id (없으면 null) */
export function supervisorStageOf(webStageKey: string): string | null {
  for (const [sid, s] of Object.entries(SUPERVISOR_STAGES)) if (s.web.includes(webStageKey)) return sid;
  return null;
}

/** 웹 단계 key → 수퍼바이저 작업(action). 환경·검사만 하는 단계(be_env, d0_env, e1~e3)는 작업이 없어 null */
export function supervisorActionOf(webStageKey: string): string | null {
  for (const [a, v] of Object.entries(SUPERVISOR_ACTIONS)) if (v.web_stage === webStageKey) return a;
  return null;
}

/** 수퍼바이저 단계 id → 그 단계가 처리하는 결함 종류 */
export function classesOfStage(stageId: string): string[] {
  return Object.entries(SUPERVISOR_CLASSES).filter(([, c]) => c.stage === stageId).map(([k]) => k);
}
