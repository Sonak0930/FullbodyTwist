import assert from "node:assert/strict";
import { decideTool } from "./relayTool.ts";
const cur = { toolId: "02_disc_grinder" };
assert.deepEqual(decideTool(cur, { source: "dashboard", toolId: "06_x" }, false), { accepted: true, tool: { toolId: "06_x", insp: undefined } }); // 평소엔 대시보드 선택도 따름
assert.deepEqual(decideTool(cur, { source: "dashboard", toolId: "06_x" }, true), { accepted: false, tool: cur });    // 실물 실행 중 대시보드(3D 자동 교체 등)는 거부
assert.deepEqual(decideTool(cur, { source: "tablet", toolId: "04_b" }, true), { accepted: true, tool: { toolId: "04_b", insp: undefined } }); // 팔이 펜으로 누른 칸은 따름
assert.deepEqual(decideTool(null, { source: "tablet" }, false), { accepted: false, tool: null });
console.log("relayTool ok");
