// 결함 → 공구 → 공정 단계 파이프라인: 공개 입구.
// 실제 코드는 pipeline/ 아래에 수퍼바이저(backend/supervisor) 노드와 같은 이름으로 나뉘어 있다.
//   types(schema) · detection · decision · planning · execution(control) · stages(supervisor 루프)

export type { RectMm, BareSteelZoneSpec, RawTileDefect, ActiveDefect, MotionSegment, PipelineStage, PipelineStatus, StageTask } from "./pipeline/types";
export { TOOLS_FOR_DEFECT, PHYSICAL_REMOVAL, PASSES_TO_REMOVE, removalFactor, canToolRemove, maskBoxes, protectedDefectBoxes, mapDefectToTool } from "./pipeline/decision";
export { prepareActiveDefects } from "./pipeline/detection";
export { PARTIAL_REMOVAL, TOOL_BAND_R_MM, setDefectHitListener, stampRemovalMarks, eraseDefectsAlongStroke, eraseOilDefectsInstant, applyContamSample } from "./pipeline/execution";
export type { DefectHit, KnockSeg } from "./pipeline/execution";
export { buildDegreaseSegments } from "./pipeline/planning";
export { P_C25_R03_Q3_ZONE, buildFullProcessStages, buildP_c25_r03_Q3YoloStages } from "./pipeline/stages";
