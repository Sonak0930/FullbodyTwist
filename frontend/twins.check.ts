// frontend 단위 + "쌍둥이 규칙" 검사: 웹(TS)과 수퍼바이저(Python)에 똑같이 들어 있어야 하는 규칙을 같은 입력으로 돌려 비교한다.
// 한쪽만 고치면 여기서 걸린다 (예: 50d45e4f 이음부 띠 틈 BEAD_GAP 은 웹만 고쳐져 경로가 4점 달랐다).
//   node twins.check.ts      (frontend 폴더에서. cv2·numpy 가 있는 python 필요: check.ps1 이 고른다)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { insetRect, rectRaster, type RectMm } from "./src/features/surface/domain/JointBands.ts";
import {
  hullQuadrant, plateToTabletMm, tabletToPlateMm, workCellId, SCREEN_AREA_MM, type WorkQuadrant,
} from "./src/shared/domain/workCell.ts";
import { toUnit } from "./src/features/vessel/domain/workPath.ts";

// ---- TS 혼자 지키는 규칙 ----
const QS: WorkQuadrant[] = ["full", "q1", "q2", "q3", "q4"];
for (const q of QS) {                                   // 태블릿 mm ↔ 판 mm 는 서로 역함수
  const [px, py] = tabletToPlateMm(123, 45, q);
  const [bx, by] = plateToTabletMm(px, py, q);
  assert.ok(Math.abs(bx - 123) < 1e-9 && Math.abs(by - 45) < 1e-9, q);
  assert.equal(hullQuadrant("P-c25-r03", hullQuadrant("P-c25-r03", q)), q);   // 좌현 반전은 두 번 하면 제자리
  assert.equal(hullQuadrant("S-c25-r03", q), q);        // 우현은 반전 없음
}
assert.equal(workCellId("P-c25-r03", "full"), "P-c25-r03");
assert.equal(workCellId("S-c25-r03", "q4"), "S-U051-07");
assert.equal(workCellId("P-c25-r03", "q1"), "P-U051-06");   // 좌현 q1(그림 왼쪽 위) = 선체 기준 오른쪽 반
for (const side of ["P", "S"]) {                         // 단위 이름: 화면(workCell) = 경로 계획(workPath)
  for (const q of ["q1", "q2", "q3", "q4"] as const) {
    const tile = { id: `${side}-c25-r03`, side, row: 3, col: 25 };
    // 화면 구역 q(그림 기준) → 선체 기준 구역으로 바꿔 경로 계획에 넣으면 같은 이름이어야 한다
    assert.equal(workCellId(tile.id, q), toUnit(tile, hullQuadrant(tile.id, q) as typeof q).id, `${side} ${q}`);
  }
}

// ---- 웹 = 수퍼바이저 ----
const RECTS: RectMm[] = [[0, 132, 300, 192], [0, 0, 34, 200], [264, 0, 300, 24], [10, 10, 12, 50], [100, 50, 103, 52]];
const CASES = [[6, 0, 0], [12, 0, 0], [10, 0.5, 30], [10, 0, 30]] as const;   // [간격 mm, 엇갈림, 최소 길이]
// 작업 단위 이름: 대시보드(VESSEL LOCATOR·시뮬레이터·태블릿)가 보여 주는 이름 = 수퍼바이저가 기록(DB runs.unit_id·result.json)에 남기는 이름 (R2)
const CELLS = ["P-c25-r03", "S-c25-r03", "P-c00-r00", "S-c76-r07", "P-c81-r15", "S-c03-r11", "bad-id"];
const CELL_QS: WorkQuadrant[] = ["full", "q1", "q2", "q3", "q4"];
const ts = {
  unitIds: CELLS.flatMap((c) => CELL_QS.map((q) => workCellId(c, q))),
  raster: RECTS.flatMap((r) => CASES.map(([p, off, min]) => rectRaster(r, p, { offsetFrac: off, minLenMm: min }))),
  inset: RECTS.map((r) => insetRect(r, RECTS)),
  area: [SCREEN_AREA_MM.x, SCREEN_AREA_MM.y, SCREEN_AREA_MM.w, SCREEN_AREA_MM.h],
  beadGap: Number(/const BEAD_GAP = (\d+)/.exec(readFileSync("src/features/surface/domain/JointBands.ts", "utf-8"))![1]),
};
const PY = `
import json, sys
from backend.supervisor.nodes import joints as J
from backend.supervisor.nodes.control import AREA, work_cell_id
R, C = json.loads(sys.argv[1]), json.loads(sys.argv[2])
CELLS, QS = json.loads(sys.argv[3]), json.loads(sys.argv[4])
others = [tuple(o) for o in R]
print(json.dumps({
  "unitIds": [work_cell_id(c, q) for c in CELLS for q in QS],
  "raster": [[[list(p), list(q)] for p, q in J.rect_raster(tuple(r), p, off, mn)] for r in R for p, off, mn in C],
  "inset": [list(J.inset_rect(o, others)) for o in others],
  "area": list(AREA), "beadGap": J.BEAD_GAP}))`;
const py = JSON.parse(execFileSync(process.env.SUP_PY || "python", ["-c", PY, JSON.stringify(RECTS), JSON.stringify(CASES), JSON.stringify(CELLS), JSON.stringify(CELL_QS)],
  { cwd: "..", encoding: "utf-8", env: { ...process.env, PYTHONIOENCODING: "utf-8" } }));
const near = (a: unknown, b: unknown): boolean => Array.isArray(a) && Array.isArray(b)
  ? a.length === b.length && a.every((x, i) => near(x, b[i]))
  : typeof a === "string" || typeof b === "string" ? a === b : Math.abs(Number(a) - Number(b)) < 1e-9;
for (const k of Object.keys(ts) as (keyof typeof ts)[]) {
  assert.ok(near(ts[k], py[k]), `웹 ≠ 수퍼바이저: ${k}\n  웹 ${JSON.stringify(ts[k]).slice(0, 300)}\n  수퍼바이저 ${JSON.stringify(py[k]).slice(0, 300)}`);
}
console.log("frontend 단위·쌍둥이 규칙 통과 (작업 단위 이름·래스터·안쪽 사각형·화면 자리·비드 틈)");
