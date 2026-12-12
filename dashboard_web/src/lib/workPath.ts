/**
 * 다음 작업 경로: 선체 칸을 구역(블록 × 현측) 단위로 묶어 자동 순서를 매긴다.
 * - 레일 방향(칸 열 col)으로는 한 방향으로만 나아간다 (대차 왕복 없음).
 * - 열 안에서는 높이를 지그재그: 짝수 번째 열은 위→아래, 홀수 번째 열은 아래→위.
 * - 선저(bottom) 칸은 로봇 범위 밖이라 뺀다.
 * - 블록이 끝나면 레일 방향 다음 블록으로 이어 간다.
 * public/kcs_sim/kcs_bridge.js 의 nextWorkCells 와 같은 규칙.
 */
export interface PathTile { id: string; side: string; row: number; col: number; block?: string; reach?: string }

function blockOrder<T extends PathTile>(tiles: T[], side: string, block: string | undefined): T[] {
  const mine = tiles.filter((t) => t.side === side && t.block === block && t.reach !== "bottom");
  const cols = [...new Set(mine.map((t) => t.col))].sort((a, b) => a - b);
  const out: T[] = [];
  cols.forEach((c, i) => {
    const rows = mine.filter((t) => t.col === c).sort((a, b) => (i % 2 === 0 ? a.row - b.row : b.row - a.row));
    out.push(...rows);
  });
  return out;
}

export function nextWorkCells<T extends PathTile>(tiles: T[], curId: string, n = 5): T[] {
  const cur = tiles.find((t) => t.id === curId);
  if (!cur) return [];
  const out: T[] = [];
  let order = blockOrder(tiles, cur.side, cur.block);
  let i = order.findIndex((t) => t.id === curId);
  let guard = 0;
  while (out.length < n && guard++ < 6) {
    out.push(...order.slice(i + 1, i + 1 + (n - out.length)));
    if (out.length >= n || !order.length) break;
    const maxCol = Math.max(...order.map((t) => t.col));
    const nb = tiles.find((t) => t.side === cur.side && t.col === maxCol + 1 && t.row === cur.row);
    if (!nb) break;
    order = blockOrder(tiles, nb.side, nb.block);
    i = -1;
  }
  return out;
}
