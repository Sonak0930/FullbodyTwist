// DEMO 모드 로봇 동작 데이터: 보호/작업 영역과 경로점 (태블릿 판 mm)
import type { ZoneRect } from "../../../shared/domain/types";

// Work-area coordinates on the Kamvas 22 Plus active canvas (300 x 200 mm)
export const DEMO_MASKING_ZONES: ZoneRect[] = [
  { label: "보호영역 M1 (플랜지)", x0: 25, y0: 130, x1: 82, y1: 185 },
  { label: "보호영역 M2 (점검구)", x0: 222, y0: 18, x1: 280, y1: 72 },
];

export const DEMO_TARGET_ZONES: ZoneRect[] = [
  { label: "세로 탑재 용접선 (Butt)", x0: 132, y0: 12, x1: 174, y1: 188 },
  { label: "가로 용접선 (Seam)", x0: 162, y0: 78, x1: 288, y1: 116 },
];

export const DEMO_WAYPOINTS: [number, number][] = [
  [152, 22],
  [152, 97],
  [152, 178],
  [152, 97],
  [275, 97],
  [152, 97],
  [145, 42],
  [160, 42],
  [145, 148],
  [160, 148],
];
