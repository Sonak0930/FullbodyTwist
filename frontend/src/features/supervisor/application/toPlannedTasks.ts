// 웹 전공정 단계(PipelineStage) → 수퍼바이저 PlannedTask 형식.
// 웹 경로를 바꾸지 않고 모양만 옮긴다: 판 mm 점 → 0~1 정규화 경로점, 단계 key → 수퍼바이저 단계·작업·공구 이름.
// 단계에 대상별 작업(stage.tasks)이 있으면 작업마다 PlannedTask 하나 (수퍼바이저처럼 대상마다),
// 없으면 단계 전체가 PlannedTask 하나 (판 전체 작업·스패터 묶음 등).
import type { ActiveDefect, MotionSegment, PipelineStage } from "../../surface";
import {
  SUPERVISOR_ACTIONS,
  WORK_MM,
  classesOfStage,
  supervisorActionOf,
  supervisorStageOf,
  type PathType,
  type SupervisorDetection,
  type SupervisorPlannedTask,
  type Waypoint,
} from "../domain/contract";

const r5 = (v: number) => Math.round(v * 1e5) / 1e5;

/** 판 mm 점 → 정규화 경로점 */
function wp(x: number, y: number, on: boolean): Waypoint {
  return [r5(x / WORK_MM[0]), r5(y / WORK_MM[1]), on];
}

/** 웹 경로 묶음 하나 → 경로점. 점은 들고-누르고-들기, 선·면은 첫 점까지 들고 와서 누른 채 끝까지, 끝에서 들기 */
export function segmentToWaypoints(sg: MotionSegment): Waypoint[] {
  if (!sg.points.length) return [];
  const on = sg.contact;
  if (sg.kind === "point") {
    return sg.points.flatMap(([x, y]) => [wp(x, y, false), wp(x, y, on), wp(x, y, false)]);
  }
  const [fx, fy] = sg.points[0];
  const [lx, ly] = sg.points[sg.points.length - 1];
  return [wp(fx, fy, false), ...sg.points.map(([x, y]) => wp(x, y, on)), wp(lx, ly, false)];
}

/** 판 mm 결함 → schema.Detection (box 는 cx, cy, w, h 정규화) */
export function defectToDetection(d: ActiveDefect): SupervisorDetection {
  const [x0, y0, x1, y1] = d.boxMm;
  return {
    id: d.id,
    cls: d.cls,
    conf: r5(d.confidence ?? 0),
    box: [r5((x0 + x1) / 2 / WORK_MM[0]), r5((y0 + y1) / 2 / WORK_MM[1]), r5((x1 - x0) / WORK_MM[0]), r5((y1 - y0) / WORK_MM[1])],
    source: d.source ?? "model",
    xyz: null,
  };
}

/** 공구를 누른 채 이동한 길이 (정규화 단위, planning.py _length 와 같음) */
function strokeLength(w: Waypoint[]): number {
  let s = 0;
  for (let i = 1; i < w.length; i++) if (w[i - 1][2] && w[i][2]) s += Math.hypot(w[i][0] - w[i - 1][0], w[i][1] - w[i - 1][1]);
  return Math.round(s * 1e4) / 1e4;
}

/** 경로 묶음들의 모양: 하나로 같으면 그 모양, 섞였거나 없으면 작업 기본 모양 */
function shapeOf(segs: MotionSegment[], fallback: PathType): PathType {
  const kinds = new Set(segs.map((s) => s.kind));
  return kinds.size === 1 ? ([...kinds][0] as PathType) : fallback;
}

/**
 * 웹 단계들 → 수퍼바이저 PlannedTask 목록. 작업이 없는 단계(환경 확인·검사만)는 뺀다.
 * targets = 그 작업(없으면 단계)이 처리하는 종류의 결함 중 작업 범위 안이고 아직 남은 것 (대상 없이 판 전체를 하는 단계는 빈 목록).
 */
export function stagesToPlannedTasks(stages: PipelineStage[], defects: ActiveDefect[]): SupervisorPlannedTask[] {
  const out: SupervisorPlannedTask[] = [];
  for (const st of stages) {
    const action = supervisorActionOf(st.key);
    const stage = supervisorStageOf(st.key);
    if (!action || !stage) continue;
    const a = SUPERVISOR_ACTIONS[action];
    const classes = new Set(a.classes ?? classesOfStage(stage)); // 작업에 대상 종류가 있으면 그것 (B0 탈지 = 기름)
    const stageTargets = defects.filter((d) => d.inScope && !d.removed && classes.has(d.cls));
    const byId = new Map(defects.map((d) => [d.id, d]));
    const parts = st.tasks?.length
      ? st.tasks.map((t) => ({
          segs: st.segments.slice(t.segFrom, t.segTo),
          targets: t.targetIds.map((id) => byId.get(id)).filter((d): d is ActiveDefect => Boolean(d)),
        }))
      : [{ segs: st.segments, targets: stageTargets }];
    for (const part of parts) {
      const waypoints = part.segs.flatMap(segmentToWaypoints);
      out.push({
        task: {
          id: out.length + 1,
          stage,
          action,
          tool: a.tool,
          path_type: shapeOf(part.segs, a.path_type),
          targets: part.targets.map(defectToDetection),
          needs_env: ["blast", "stripe_coat", "spray_coat"].includes(action),
          status: "pending",
          attempts: 0,
          note: `web ${st.key} · ${st.toolId}`,
        },
        waypoints,
        length: strokeLength(waypoints),
      });
    }
  }
  return out;
}
