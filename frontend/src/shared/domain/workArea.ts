// 작업 영역 = 칸 + 구역. VESSEL LOCATOR(선박 위치), EXECUTION CELL(시뮬레이터 3D 판), 태블릿이 모두 이 한 값을 보여 준다.
// 고르는 곳은 VESSEL LOCATOR 하나이고 (칸 클릭·구역 클릭·경로 시연), 다른 화면은 이 값을 받아서 그린다.
// 어긋나는지는 workArea.e2e.mjs 가 세 화면의 data-work-area 를 비교해 확인한다.
import { workCellId, type WorkQuadrant } from "./workCell";

export interface WorkArea {
  tileId: string;
  quadrant: WorkQuadrant;
}

export const DEFAULT_WORK_AREA: WorkArea = { tileId: "P-c25-r03", quadrant: "q3" };

export function sameWorkArea(a: WorkArea | null | undefined, b: WorkArea | null | undefined): boolean {
  return Boolean(a && b && a.tileId === b.tileId && a.quadrant === b.quadrant);
}

/** 화면에 쓰는 이름: 구역이면 작업 단위(P-U051-07), 칸 전체면 칸(P-c25-r03) */
export function workAreaId(a: WorkArea): string {
  return workCellId(a.tileId, a.quadrant);
}

/** data-work-area 값 (테스트가 세 화면을 비교하는 기준). "P-c25-r03/q3" */
export function workAreaKey(a: WorkArea): string {
  return `${a.tileId}/${a.quadrant}`;
}
