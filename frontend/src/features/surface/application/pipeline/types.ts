// 공정 파이프라인 데이터 형식 (수퍼바이저 schema.py 에 해당). 판 좌표는 mm (300 × 200).
import type { WorkQuadrant } from "../../../../shared/domain/workCell";

export type RectMm = [number, number, number, number];

export interface BareSteelZoneSpec {
  quadrant: WorkQuadrant;
  blastClipRects: RectMm[];
  primerClipRects: RectMm[];
  protectedPaintRects: RectMm[];
}

export interface RawTileDefect {
  cls: string;
  boxMm: [number, number, number, number];
  remnant?: boolean;
  source?: string;
}

export interface ActiveDefect extends RawTileDefect {
  id: number;
  requiredTool: string;
  progress: number;
  removed: boolean;
  cleanColor: [number, number, number];
  confidence: number;
  inScope: boolean;
}

export interface MotionSegment {
  kind: "point" | "line" | "area";
  points: [number, number][];
  contact: boolean;
}

/**
 * 단계 안의 작업 하나 (수퍼바이저 Task 하나에 해당): 이 대상 결함들을 segments[segFrom, segTo) 경로로 처리한다.
 * 수퍼바이저처럼 대상마다 작업을 나눈다. 없으면 단계 전체가 작업 하나.
 */
export interface StageTask {
  targetIds: number[];
  segFrom: number;
  segTo: number;
}

export interface PipelineStage {
  idx: number;
  key: string;
  phase?: string;
  node?: string;
  shortLabel: string;
  label: string;
  toolId: string;
  motionLabel: string;
  criteria?: string;
  inspector?: string;
  fsmState?: string;
  dwellSec?: number;
  clipRects?: RectMm[];
  segments: MotionSegment[];
  /** 대상마다 나눈 작업 (수퍼바이저 Task 단위). 없으면 단계 전체가 작업 하나 */
  tasks?: StageTask[];
}

export interface PipelineStatus {
  running: boolean;
  completed: boolean;
  stageIdx: number;
  stageLabel: string;
  phase?: string;
  node?: string;
  criteria?: string;
  inspector?: string;
  toolId: string;
  motionLabel: string;
  fsmState: string;
  scenarioLabel?: string;
  yoloActive?: boolean;
  quadrant: WorkQuadrant;
  overallPct: number;
  removedCount: number;
  totalRemovable: number;
  stages: Array<{
    idx: number;
    shortLabel: string;
    node?: string;
    phase?: string;
    toolId: string;
    done: boolean;
    active: boolean;
  }>;
}
