/**
 * 외판 작업 경로: 레일 정지 스테이션 + 공정별 연속 (2026-12-12 결정).
 * - 스테이션(칸 열 STATION_COLS개 ≈ 12 m)은 공정을 묶어 처리하는 구역. 선미 → 선수 순서. 붐 선회축이 생기면 대차를 스테이션마다 한 번만 세운다.
 * - 스테이션 안에서는 넓게 덮는 공정(블라스팅 → 세척 → 검사 → 도장)을 구역 전체에 한 공정씩 연속으로 한다.
 *   칸 순서는 열마다 세로 지그재그(갑판 쪽부터). 붐 선회축이 생기면 가로 지그재그(ROW_ZIGZAG)로 바꾼다.
 * - 국부 보수(스패터·결함)는 검사 뒤에 결함 칸만 칸별로 한다.
 * - 선저(bottom) 칸은 로봇 범위 밖이라 뺀다.
 * public/kcs_sim/kcs_bridge.js 의 stationOrder / nextWorkCells 와 같은 규칙.
 * 롤백: bessa\_backup_station_path_20261212\workPath.ts (블록 × 현측, 열마다 높이 지그재그)
 */
export interface PathTile { id: string; side: string; row: number; col: number; block?: string; reach?: string }

/** 스테이션 하나의 폭(칸 열 수). 칸 한 열 ≈ 2.97 m → 4열 ≈ 12 m. 로봇 붐의 정밀 작업 범위가 정해지면 바꾼다. */
export const STATION_COLS = 4;
/** 스테이션 안 공정 순서. local = 결함 칸만 칸별 */
export const STATION_PROCESSES: { name: string; local?: boolean }[] = [
  { name: "블라스팅" },
  { name: "세척" },
  { name: "검사" },
  { name: "국부 보수", local: true },
  { name: "도장" },
];

export const stationIndex = (col: number) => Math.floor(col / STATION_COLS);

export interface StationInfo<T> {
  side: string;
  index: number;          // 0부터 (선미 쪽)
  count: number;          // 이 현측 스테이션 수
  colFrom: number;
  colTo: number;
  cells: T[];             // 작업 순서 (열마다 세로 지그재그)
  pos: number;            // 지금 칸이 cells 안에서 몇 번째인지 (-1: 범위 밖)
}

export function stationOrder<T extends PathTile>(tiles: T[], side: string, index: number): T[] {
  const mine = tiles.filter((t) => t.side === side && t.reach !== "bottom" && stationIndex(t.col) === index);
  // 지금 로봇 붐은 좌우로 돌지 못해(선회축 없음) 칸 열이 바뀌면 레일 대차가 움직인다.
  // 그래서 스테이션 안에서도 열 단위로 세로 지그재그: 대차 이동은 스테이션당 열 수 - 1번(3 m씩)뿐.
  // 붐 선회축이 생기면 ROW_ZIGZAG = true 로 바꿔 대차를 스테이션 가운데에 고정한다.
  const ROW_ZIGZAG = false;
  const keyA = ROW_ZIGZAG ? "row" : "col", keyB = ROW_ZIGZAG ? "col" : "row";
  const lines = [...new Set(mine.map((t) => t[keyA]))].sort((a, b) => a - b);
  const out: T[] = [];
  lines.forEach((v, i) => {
    out.push(...mine.filter((t) => t[keyA] === v).sort((a, b) => (i % 2 === 0 ? a[keyB] - b[keyB] : b[keyB] - a[keyB])));
  });
  return out;
}

export function stationOf<T extends PathTile>(tiles: T[], cur: T | undefined): StationInfo<T> | null {
  if (!cur) return null;
  const index = stationIndex(cur.col);
  const cells = stationOrder(tiles, cur.side, index);
  const maxCol = Math.max(...tiles.filter((t) => t.side === cur.side).map((t) => t.col));
  return {
    side: cur.side,
    index,
    count: stationIndex(maxCol) + 1,
    colFrom: index * STATION_COLS,
    colTo: Math.min(maxCol, index * STATION_COLS + STATION_COLS - 1),
    cells,
    pos: cells.findIndex((t) => t.id === cur.id),
  };
}

/** 지금 칸 다음에 같은 공정으로 갈 칸들 (스테이션 끝에서 멈춤: 그다음은 같은 스테이션 첫 칸에서 다음 공정) */
export function nextWorkCells<T extends PathTile>(tiles: T[], curId: string, n = 5): T[] {
  const cur = tiles.find((t) => t.id === curId);
  const st = stationOf(tiles, cur);
  if (!st || st.pos < 0) return [];
  return st.cells.slice(st.pos + 1, st.pos + 1 + n);
}

// ---------- 작업 단위 (칸의 1/4 구역, 1.49 × 1.05 m) 기준 경로 (2026-12-14) ----------
// 단위 격자: 단위 열 ucol = col*2 + (오른쪽 반이면 1), 단위 줄 urow = row*2 + (아래 반이면 1). 현측당 164 × 32.
// 스테이션은 그대로 칸 4열 = 단위 8열(약 12 m). 붐 선회축이 없어 단위 열이 바뀔 때마다 레일 대차가 1.49 m 움직인다.
export type UnitQuadrant = "q1" | "q2" | "q3" | "q4";
export interface WorkUnit<T> { tile: T; q: UnitQuadrant; ucol: number; urow: number; id: string }
/** 작업 단위 이름. 형식은 한곳(여기)에서만 정한다: P-U050-07 = 현측-단위 열(3자리)-단위 줄(2자리) */
export const unitId = (side: string, ucol: number, urow: number) => `${side}-U${String(ucol).padStart(3, "0")}-${String(urow).padStart(2, "0")}`;
export function toUnit<T extends PathTile>(tile: T, q: UnitQuadrant): WorkUnit<T> {
  const du = q === "q2" || q === "q4" ? 1 : 0, dv = q === "q3" || q === "q4" ? 1 : 0;
  const ucol = tile.col * 2 + du, urow = tile.row * 2 + dv;
  return { tile, q, ucol, urow, id: unitId(tile.side, ucol, urow) };
}
export function unitStationOrder<T extends PathTile>(tiles: T[], side: string, index: number): WorkUnit<T>[] {
  const units: WorkUnit<T>[] = [];
  for (const t of tiles) if (t.side === side && t.reach !== "bottom" && stationIndex(t.col) === index)
    for (const q of ["q1", "q2", "q3", "q4"] as UnitQuadrant[]) units.push(toUnit(t, q));
  const cols = [...new Set(units.map((u) => u.ucol))].sort((a, b) => a - b);
  const out: WorkUnit<T>[] = [];
  cols.forEach((c, i) => out.push(...units.filter((u) => u.ucol === c).sort((a, b) => (i % 2 === 0 ? a.urow - b.urow : b.urow - a.urow))));
  return out;
}
/** 지금 단위 다음에 갈 단위들 (같은 스테이션 안, 끝에서 멈춤) */
export function nextWorkUnits<T extends PathTile>(tiles: T[], tileId: string, q: string, n = 5): WorkUnit<T>[] {
  const cur = tiles.find((t) => t.id === tileId);
  if (!cur) return [];
  const qq = (["q1", "q2", "q3", "q4"].includes(q) ? q : "q1") as UnitQuadrant;
  const order = unitStationOrder(tiles, cur.side, stationIndex(cur.col));
  const i = order.findIndex((u) => u.tile.id === tileId && u.q === qq);
  return i < 0 ? [] : order.slice(i + 1, i + 1 + n);
}
