// 실행: node src/features/supervisor/application/liveOverlay.check.ts   (Node 24 가 타입을 지우고 바로 돈다)
import assert from "node:assert/strict";
import { liveOverlay, type LiveDetection, type LiveEntry } from "./liveOverlay.ts";

const dets: LiveDetection[] = [
  { id: 1, cls: "slag", box_mm: [0, 0, 10, 10] },
  { id: 2, cls: "slag", box_mm: [20, 0, 30, 10] },
  { id: 3, cls: "lug_mark", box_mm: [50, 50, 60, 60] },   // 다른 단계 대상: 안 나와야 함
  { id: 4, cls: "spatter", box_mm: [70, 0, 72, 2] },
];

// decision 이 아직 작업을 안 정함 → 아무것도 없음
assert.deepEqual(liveOverlay([], dets), { boxes: [], path: null });

// B1: 작업 2개. 첫 작업 3획 중 1획 끝남
const b1: LiveEntry[] = [
  { stage: "B1_slag", round: 1, targets: [1], done_points: 1, strokes_mm: [[[0, 1], [10, 1]], [[0, 5], [10, 5]], [[0, 9], [10, 9]]] },
  { stage: "B1_slag", round: 1, targets: [2], strokes_mm: [[[20, 5], [30, 5]]] },
];
let o = liveOverlay(b1, dets);
assert.deepEqual(o.boxes.map((b) => b.cls + b.box[0]), ["slag0", "slag20"]);   // 대상만, 좌표는 그대로
assert.equal(o.path!.segs.length, 3);                                           // 남은 획 2 + 1
assert.deepEqual(o.path!.segs[0].pts, [[0, 5], [10, 5]]);

// 첫 작업이 끝나면 그 상자와 경로가 빠짐
b1[0].done = true;
o = liveOverlay(b1, dets);
assert.deepEqual(o.boxes.map((b) => b.box[0]), [20]);
assert.equal(o.path!.segs.length, 1);

// 다음 단계로 넘어가면 앞 단계 것은 하나도 안 남음. 점 작업은 찍은 점이 든 상자부터 지움
const b2: LiveEntry[] = [...b1, { stage: "B2_spatter", round: 1, targets: [4, 2], done_points: 1, strokes_mm: [[[71, 1]], [[25, 5]]] }];
o = liveOverlay(b2, dets);
assert.deepEqual(o.boxes.map((b) => b.box[0]), [20]);   // 4번(찍음) 빠지고 2번만
assert.deepEqual(o.path!.segs.map((s) => s.pts), [[[25, 5]]]);
assert.equal(o.path!.label, "B2_spatter 1회차");

console.log("liveOverlay OK");
