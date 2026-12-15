// 실물 실행 중 태블릿 표시 (라벨·경로)를 만드는 곳은 여기 하나다.
// 입력은 수퍼바이저 실행 폴더 그대로: paths.json(작업·strokes_mm·진행) + detections.json(box_mm).
// 좌표는 수퍼바이저가 팔과 같은 함수로 이미 화면 mm·좌현 반전까지 해서 적는다 (control.work_strokes·work_box).
// 여기서는 고르기만 하고 좌표를 바꾸지 않는다.
import type { LabelBox, PathOverlay } from "../../../shared/infrastructure/tabletSync";

type Pt = [number, number];

export interface LiveEntry {
  stage: string;
  round: number;
  /** decision 이 정한 이 작업의 대상 결함 id */
  targets?: number[];
  /** 팔이 긋는 획 (화면 mm) */
  strokes_mm?: Pt[][];
  /** 작업이 끝남 */
  done?: boolean;
  /** 끝난 획 수 (점 작업은 찍은 점 수) */
  done_points?: number;
}

export interface LiveDetection {
  id: number;
  cls: string;
  /** 화면 mm [x0, y0, x1, y1] */
  box_mm?: [number, number, number, number];
  source?: string;
}

/**
 * 지금 단계·회차에서 아직 안 끝난 작업의 대상만 라벨로, 그 작업의 남은 획만 경로로.
 * decision 이 아직 작업을 정하지 않았으면(경로 파일 없음) 아무것도 그리지 않는다.
 */
export function liveOverlay(
  entries: LiveEntry[],
  detections: LiveDetection[],
): { boxes: LabelBox[]; path: PathOverlay | null } {
  const last = entries[entries.length - 1];
  if (!last) return { boxes: [], path: null };
  const pending = entries.filter((e) => e.stage === last.stage && e.round === last.round && !e.done);
  const left = (e: LiveEntry) => (e.strokes_mm ?? []).slice(e.done_points ?? 0);
  // 점 작업에서 이미 찍은 점: 그 점이 들어 있는 상자는 끝난 것으로 본다 (선 작업은 작업이 끝나야 지움)
  const dabbed = pending.flatMap((e) => (e.strokes_mm ?? []).slice(0, e.done_points ?? 0).filter((s) => s.length === 1).map((s) => s[0]));
  const ids = new Set(pending.flatMap((e) => e.targets ?? []));
  const boxes = detections
    .filter((d) => d.box_mm && ids.has(d.id))
    .filter((d) => !dabbed.some(([x, y]) => x >= d.box_mm![0] && x <= d.box_mm![2] && y >= d.box_mm![1] && y <= d.box_mm![3]))
    .map((d) => ({ cls: d.cls, box: d.box_mm!, removed: false, source: d.source }));
  const segs = pending.flatMap(left).map((pts) => ({
    kind: pts.length === 1 ? ("point" as const) : ("line" as const),
    pts,
    done: false,
    current: true,
  }));
  return { boxes, path: { label: `${last.stage} ${last.round}회차`, segs } };
}
