// 공유 커널: 작업 칸(셀) id와 4분할 사분면, 태블릿 화면 mm ↔ 판 mm 변환
// 칸 하나(2.97 m × 2.1 m)를 태블릿 한 화면(300×200 mm)에 1× 또는 사분면 2×로 띄운다.

export type WorkQuadrant = "full" | "q1" | "q2" | "q3" | "q4";

export const QUADRANT_META: Record<
  WorkQuadrant,
  { ox: number; oy: number; w: number; h: number; scale: number; label: string; suffix: string }
> = {
  full: { ox: 0, oy: 0, w: 300, h: 200, scale: 1, label: "전체 (1×)", suffix: "" },
  q1: { ox: 0, oy: 0, w: 150, h: 100, scale: 2, label: "1 좌상 (2×)", suffix: "tl" },
  q2: { ox: 150, oy: 0, w: 150, h: 100, scale: 2, label: "2 우상 (2×)", suffix: "tr" },
  q3: { ox: 0, oy: 100, w: 150, h: 100, scale: 2, label: "3 좌하 (2×)", suffix: "bl" },
  q4: { ox: 150, oy: 100, w: 150, h: 100, scale: 2, label: "4 우하 (2×)", suffix: "br" },
};

/**
 * 작업 위치 이름: 셀 번호 + 구역 (예: P-c25-r03-bl).
 * tl/tr/bl/br = 위왼쪽/위오른쪽/아래왼쪽/아래오른쪽 4분의 1 구역 (2배 확대). 셀 전체를 볼 때는 셀 번호만
 */
export function workCellId(tileId: string, q: WorkQuadrant): string {
  const sfx = QUADRANT_META[q].suffix;
  return sfx ? `${tileId}-${sfx}` : tileId;
}

export function tabletToPlateMm(bxMm: number, byMm: number, q: WorkQuadrant): [number, number] {
  const m = QUADRANT_META[q];
  return [m.ox + (bxMm / 300) * m.w, m.oy + (byMm / 200) * m.h];
}

export function plateToTabletMm(pxMm: number, pyMm: number, q: WorkQuadrant): [number, number] {
  const m = QUADRANT_META[q];
  return [((pxMm - m.ox) / m.w) * 300, ((pyMm - m.oy) / m.h) * 200];
}
