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
 * 구역(q1~q4)은 대시보드·태블릿에서 판 그림 기준(밖에서 본 모습)이다. 좌현(P) 판은 좌우 반전해서 보여 주므로
 * (retouchTile isMirroredTile), 선체 곡면 기준(u 증가 = 선수 쪽: 3D·경로 계획·단위 이름)으로 바꾸면 좌우가 바뀐다.
 * 서로 역함수라 양쪽 변환에 같이 쓴다. kcs_sim/kcs_bridge.js hullQ와 같은 규칙 (2026-12-15).
 */
export function hullQuadrant(tileId: string | null | undefined, q: WorkQuadrant): WorkQuadrant {
  if (!tileId || !/^P-c\d+-r\d+$/.test(tileId)) return q;
  return ({ full: "full", q1: "q2", q2: "q1", q3: "q4", q4: "q3" } as const)[q];
}

/**
 * 작업 단위 이름 (2026-12-14 결정): P-U050-07 = 현측 - 단위 열(000~163, 선미→선수) - 단위 줄(00~31, 갑판→선저).
 * 작업 단위 = 칸(2.97 × 2.1 m)의 4분의 1 구역(1.49 × 1.05 m). 단위 열 = 칸 열 × 2 + (오른쪽 반 1),
 * 단위 줄 = 칸 줄 × 2 + (아래 반 1). 칸 전체(full)를 볼 때는 칸 번호(P-c25-r03) 그대로.
 * 경로 계획(src/features/vessel/domain/workPath.ts unitId)과 같은 규칙.
 */
export function workCellId(tileId: string, q: WorkQuadrant): string {
  const m = /^([PS])-c(\d+)-r(\d+)$/.exec(tileId);
  if (q === "full" || !m) return tileId;
  q = hullQuadrant(tileId, q); // 단위 열은 선체 기준(선미→선수)
  const ucol = Number(m[2]) * 2 + (q === "q2" || q === "q4" ? 1 : 0);
  const urow = Number(m[3]) * 2 + (q === "q3" || q === "q4" ? 1 : 0);
  return `${m[1]}-U${String(ucol).padStart(3, "0")}-${String(urow).padStart(2, "0")}`;
}
/** 작업 단위 이름 옆에 보조로 쓰는 칸 위치 (예: c25-r03 좌하) */
export function workCellHint(tileId: string, q: WorkQuadrant): string {
  const name: Record<WorkQuadrant, string> = { full: "", q1: "좌상", q2: "우상", q3: "좌하", q4: "우하" };
  return `${tileId.replace(/^[PS]-/, "")}${name[q] ? " " + name[q] : ""}`;
}

/** 화면에 그림이 놓이는 자리 (펜·로봇 작업 좌표 mm). 팔이 구석까지 닿게 300×200 의 85%, 위 맞춤·좌우 가운데.
 *  backend/supervisor/nodes/control/node.py AREA 와 같아야 함 */
export const SCREEN_AREA_MM = { x: 22.5, y: 0, w: 255, h: 170 };

/** 펜·로봇 좌표 → 그림 좌표 (300×200) */
export function screenToContentMm(x: number, y: number): [number, number] {
  const a = SCREEN_AREA_MM;
  return [((x - a.x) * 300) / a.w, ((y - a.y) * 200) / a.h];
}

export function tabletToPlateMm(bxMm: number, byMm: number, q: WorkQuadrant): [number, number] {
  const m = QUADRANT_META[q];
  return [m.ox + (bxMm / 300) * m.w, m.oy + (byMm / 200) * m.h];
}

export function plateToTabletMm(pxMm: number, pyMm: number, q: WorkQuadrant): [number, number] {
  const m = QUADRANT_META[q];
  return [((pxMm - m.ox) / m.w) * 300, ((pyMm - m.oy) / m.h) * 200];
}
