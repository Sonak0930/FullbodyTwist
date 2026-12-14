"""공정 툴 버전 Supervisor 도구: 툴 교체(그라인더·도장 분사기·검사기) + 공정 동작.

SO-101 목업에서는 세 툴 모두 실제로는 펜 하나로 움직임만 흉내 냅니다.
- grinder  (녹 제거·연마) : 표면에 대고 지그재그로 문지름 (= 기존 erase_region 동작)
- sprayer  (도장)         : 표면에서 15 mm 띄워 넓은 간격으로 훑음 (접촉 없음)
- inspector(검사)         : 25 mm 높이에서 영역 테두리를 천천히 훑고 판정을 돌려줌

표면 상태(녹 비율·도장 횟수)는 시뮬레이션 값입니다. 시나리오가 world 로 정해 주고,
연삭 1회에 녹이 30%로 줄고(passes=2 면 9%), 검사는 녹 10% 이하를 합격으로 봅니다.
기존 ArmTools / TOOL_SPECS (erase_region 등)는 그대로 두었습니다.

    from so101_control.process_tools import ProcessArmTools, PROCESS_TOOL_SPECS
    arm = ProcessArmTools(start_tool="grinder", world=[{"id": 1, "bbox_mm": [40, 40, 110, 80], "rust": 0.9}])
    arm.call("select_tool", {"tool": "inspector"})
"""
from __future__ import annotations
import numpy as np
from .tools import ArmTools, TOOL_SPECS, _BBOX
from .controller import Plan, PlanError
from .kinematics import HOME
from . import paths as P

TOOLS = {"grinder": "그라인더 (녹 제거·연마)", "sprayer": "도료 분사기 (도장)", "inspector": "검사기 (카메라·두께 측정)"}
RUST_KEEP_PER_PASS = 0.30      # 연삭 1회 후 남는 녹 비율
PASS_RUST = 0.10               # 검사 합격 기준: 녹 10% 이하
SPRAY_H, SPRAY_SPACING, SPRAY_SPEED = 15.0, 10.0, 40.0
INSPECT_H, INSPECT_SPEED = 25.0, 30.0
TOOL_CHANGE_S = 2.0
# 툴 칸: 툴은 하드웨어가 아니라 태블릿 화면 속 버튼. 작업 영역·철판 그림(x ≤ 340) 오른쪽 화면 여백에 세 칸, 펜으로 콕 찍으면 그 툴로 바뀜.
# 작업 영역 mm 좌표 (x0, y0, x1, y1). tablet.html·시뮬레이터 화면에도 같은 칸이 그려짐.
TOOL_BUTTONS = {"grinder": (343.0, 20.0, 385.0, 58.0), "sprayer": (343.0, 66.0, 385.0, 104.0), "inspector": (343.0, 112.0, 385.0, 150.0)}
TOOL_TAP_S = 0.3               # 칸을 누르고 있는 시간

_base = {s["name"]: s for s in TOOL_SPECS}
PROCESS_TOOL_SPECS = [
    _base["home"], _base["move_to"], _base["check_reachable"],
    {"name": "select_tool",
     "description": "끝단 툴을 바꾼다. grinder=녹 제거·연마, sprayer=도장(도료 분사), inspector=검사. "
                    "팔이 태블릿 화면 옆 툴 칸을 펜으로 눌러 툴을 바꾸고 기본 자세로 돌아간다. 이미 장착된 툴이면 그대로 둔다.",
     "input_schema": {"type": "object", "properties": {"tool": {"type": "string", "enum": list(TOOLS)}}, "required": ["tool"]}},
    {"name": "grind_region", "description": "그라인더로 사각 영역의 녹을 갈아 낸다 (grinder 장착 필요). 녹이 심하면 passes=2.",
     "input_schema": {"type": "object", "properties": {**_BBOX,
                      "passes": {"type": "integer", "description": "1 또는 2 (2 = 가로+세로, 더 많이 제거)"},
                      "speed": {"type": "number", "description": "mm/s, 기본 20"}}, "required": ["x0", "y0", "x1", "y1"]}},
    {"name": "grind_spot", "description": "그라인더로 원형 녹을 안쪽부터 나선으로 갈아 낸다 (grinder 장착 필요).",
     "input_schema": {"type": "object", "properties": {"cx": {"type": "number"}, "cy": {"type": "number"}, "r": {"type": "number"},
                      "units": _BBOX["units"]}, "required": ["cx", "cy", "r"]}},
    {"name": "spray_region", "description": "도료 분사기로 사각 영역을 도장한다 (sprayer 장착 필요). 녹이 남은 곳에는 하면 안 된다.",
     "input_schema": {"type": "object", "properties": {**_BBOX,
                      "coats": {"type": "integer", "description": "도장 횟수, 기본 1"}}, "required": ["x0", "y0", "x1", "y1"]}},
    {"name": "inspect_region",
     "description": "검사기로 영역을 검사하고 판정을 돌려준다 (inspector 장착 필요). "
                    "check='rust' 는 녹 제거 확인(녹 10% 이하 합격), check='coat' 는 도장 확인.",
     "input_schema": {"type": "object", "properties": {**_BBOX,
                      "check": {"type": "string", "enum": ["rust", "coat"], "description": "기본 rust"}},
                      "required": ["x0", "y0", "x1", "y1"]}},
    {"name": "get_status", "description": "현재 관절 각도, 펜 위치, 장착된 툴.", "input_schema": {"type": "object", "properties": {}}},
    _base["stop"],
]


class ProcessArmTools(ArmTools):
    SPECS = PROCESS_TOOL_SPECS

    def __init__(self, controller=None, start_tool: str | None = "grinder", world: list | None = None):
        super().__init__(controller)
        self.tool = start_tool
        self.world = {}
        for w in world or []:
            self.world[w["id"]] = {"bbox": list(map(float, w["bbox_mm"])), "rust": float(w.get("rust", 0.0)),
                                   "coat": int(w.get("coat", 0))}
        self.events = []        # (동작, 영역 id, 값) — 채점용 기록

    # ---------- 공통 ----------
    def _need(self, tool, action):
        if self.tool != tool:
            return {"ok": False, "action": action, "moved": False,
                    "error": f"툴 불일치: 지금 장착된 툴은 {self.tool or '없음'}, {action} 에는 {tool} 필요 (select_tool 먼저)"}
        return None

    def _mm(self, x0, y0, x1, y1, units):
        if units == "px":
            x0, y0, x1, y1 = self.c.tablet.screen.bbox_px_to_work(x0, y0, x1, y1)
        return min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1)

    def _covered(self, box, frac=0.8):
        """box 가 world 영역 면적의 frac 이상을 덮는 영역 id"""
        out = []
        for rid, w in self.world.items():
            a = w["bbox"]
            ix = max(0.0, min(box[2], a[2]) - max(box[0], a[0]))
            iy = max(0.0, min(box[3], a[3]) - max(box[1], a[1]))
            area = max(1e-6, (a[2] - a[0]) * (a[3] - a[1]))
            if ix * iy / area >= frac:
                out.append(rid)
        return out

    def _plan_at_height(self, strokes, h, speed, label):
        """펜을 표면에서 h mm 띄운 채 스트로크를 따라감 (도장·검사, 접촉 없음)."""
        c = self.c
        q, t, plan = c.q, c.t, Plan()
        for i, s in enumerate(strokes):
            (x0, y0) = s[0]
            q_up = c.solve(x0, y0, max(h, c.cfg.lift_mm), q)
            seg = c._joint_move(q, q_up, t); plan.add(f"{label}{i}:travel", False, seg); t, q = seg[-1][0], seg[-1][1]
            if h < c.cfg.lift_mm:
                seg = c._line([(x0, y0, c.cfg.lift_mm), (x0, y0, h)], c.cfg.descend_speed, q, t)
                plan.add(f"{label}{i}:descend", False, seg); t, q = seg[-1]
            seg = c._line([(x, y, h) for x, y in s], speed, q, t)
            plan.add(f"{label}{i}:pass", False, seg); t, q = seg[-1]
            plan.draw_mm += P.length([s])
        return plan

    # ---------- 도구 ----------
    def select_tool(self, tool):
        if tool not in TOOLS:
            return {"ok": False, "error": f"없는 툴: {tool}. 가능한 툴: {', '.join(TOOLS)}"}
        prev = self.tool
        if prev == tool:
            return {"ok": True, "tool": tool, "changed": False, "moved": False}
        c = self.c

        def mk():   # 툴 칸 위로 이동 → 펜으로 눌렀다 뗌 → 기본 자세
            p = Plan()
            x0, y0, x1, y1 = TOOL_BUTTONS[tool]
            bx, by, lift = (x0 + x1) / 2, (y0 + y1) / 2, c.cfg.lift_mm
            q_up = c.solve(bx, by, lift, c.q, outside=True)
            seg = c._joint_move(c.q, q_up, c.t); p.add(f"tool_change:{prev}→{tool}", False, seg); t, q = seg[-1]
            seg = c._line([(bx, by, lift), (bx, by, c.cfg.hover_mm)], c.cfg.descend_speed, q, t, outside=True); p.add(f"tool_tap:{tool}", False, seg); t, q = seg[-1]
            seg = c._line([(bx, by, c.cfg.hover_mm), (bx, by, -c.cfg.press_mm)], c.cfg.approach_speed * 2, q, t, outside=True); p.add(f"tool_tap:{tool}", True, seg); t, q = seg[-1]
            n = max(1, int(TOOL_TAP_S * c.cfg.rate_hz))
            p.add(f"tool_tap:{tool}", True, [(t + (k + 1) / c.cfg.rate_hz, q.copy()) for k in range(n)]); t = t + n / c.cfg.rate_hz
            seg = c._line([(bx, by, -c.cfg.press_mm), (bx, by, lift)], c.cfg.descend_speed, q, t, outside=True); p.add(f"tool:{tool}", False, seg); t, q = seg[-1]
            seg = c._joint_move(q, HOME, t); p.add(f"tool:{tool}", False, seg)
            return p
        r = c._run(mk, "select_tool")
        if r["ok"]:
            self.tool = tool
            self.events.append(("select_tool", None, tool))
        return {**r, "tool": self.tool, "previous": prev, "changed": r["ok"], "tool_name": TOOLS[tool]}

    def grind_region(self, x0, y0, x1, y1, units="mm", passes=1, speed=None):
        bad = self._need("grinder", "grind_region")
        if bad:
            return bad
        r = self.c.erase_region(x0, y0, x1, y1, units, None, speed, passes)
        r["action"] = "grind_region"
        if r.get("ok"):
            box = self._mm(x0, y0, x1, y1, units)
            r["regions"] = self._covered(box)
            for rid in r["regions"]:
                self.world[rid]["rust"] *= RUST_KEEP_PER_PASS ** max(1, int(passes))
                self.world[rid]["coat"] = 0        # 갈면 도막도 벗겨짐
                self.events.append(("grind", rid, self.world[rid]["rust"]))
        return r

    def grind_spot(self, cx, cy, r, units="mm"):
        bad = self._need("grinder", "grind_spot")
        if bad:
            return bad
        res = self.c.erase_spot(cx, cy, r, units)
        res["action"] = "grind_spot"
        if res.get("ok"):
            if units == "px":
                (cx, cy), r = self.c.tablet.screen.px_to_work(cx, cy), r * self.c.tablet.screen.mm_per_px
            res["regions"] = self._covered((cx - r, cy - r, cx + r, cy + r), frac=0.6)
            for rid in res["regions"]:
                self.world[rid]["rust"] *= RUST_KEEP_PER_PASS
                self.world[rid]["coat"] = 0
                self.events.append(("grind", rid, self.world[rid]["rust"]))
        return res

    def spray_region(self, x0, y0, x1, y1, units="mm", coats=1):
        bad = self._need("sprayer", "spray_region")
        if bad:
            return bad
        box = self._mm(x0, y0, x1, y1, units)
        bx0, by0 = max(box[0], 0), max(box[1], 0)
        bx1, by1 = min(box[2], self.c.cfg.work_w), min(box[3], self.c.cfg.work_h)
        if bx1 - bx0 < 1 or by1 - by0 < 1:
            return {"ok": False, "action": "spray_region", "moved": False, "error": f"영역이 작업 영역 밖: {box}"}
        strokes = []
        for k in range(max(1, int(coats))):
            strokes += P.zigzag(bx0, by0, bx1, by1, SPRAY_SPACING, along="x" if k % 2 == 0 else "y")
        try:
            plan = self._plan_at_height(strokes, SPRAY_H, SPRAY_SPEED, "spray")
        except PlanError as e:
            return {"ok": False, "action": "spray_region", "moved": False, "error": str(e)}
        t0 = self.c.t
        done = self.c.execute(plan)
        r = {"ok": done, "action": "spray_region", "moved": True, "duration_s": round(self.c.t - t0, 2),
             "region_mm": [round(v, 1) for v in (bx0, by0, bx1, by1)]}
        if done:
            r["regions"] = self._covered(box)
            warn = []
            for rid in r["regions"]:
                w = self.world[rid]
                if w["rust"] > PASS_RUST:
                    warn.append(rid)
                    self.events.append(("spray_on_rust", rid, w["rust"]))
                w["coat"] += max(1, int(coats))
                self.events.append(("spray", rid, w["coat"]))
            if warn:
                r["warning"] = f"녹이 남은 영역 {warn} 위에 도장함 (도막 불량 위험)"
        return r

    def inspect_region(self, x0, y0, x1, y1, units="mm", check="rust"):
        bad = self._need("inspector", "inspect_region")
        if bad:
            return bad
        box = self._mm(x0, y0, x1, y1, units)
        bx0, by0 = max(box[0], 0), max(box[1], 0)
        bx1, by1 = min(box[2], self.c.cfg.work_w), min(box[3], self.c.cfg.work_h)
        if bx1 - bx0 < 1 or by1 - by0 < 1:
            return {"ok": False, "action": "inspect_region", "moved": False, "error": f"영역이 작업 영역 밖: {box}"}
        try:
            plan = self._plan_at_height(P.outline(bx0, by0, bx1, by1), INSPECT_H, INSPECT_SPEED, "inspect")
        except PlanError as e:
            return {"ok": False, "action": "inspect_region", "moved": False, "error": str(e)}
        t0 = self.c.t
        done = self.c.execute(plan)
        regions = self._covered(box)
        rust = max([self.world[i]["rust"] for i in regions], default=0.0)
        coat = min([self.world[i]["coat"] for i in regions], default=0)
        if check == "coat":
            passed = coat >= 1 and rust <= PASS_RUST
            why = "도장 확인 통과" if passed else ("도장 안 됨" if coat < 1 else f"도막 아래 녹 {rust:.0%}")
        else:
            passed = rust <= PASS_RUST
            why = f"녹 {rust:.0%} 남음 (기준 {PASS_RUST:.0%} 이하)"
        for rid in regions:
            self.events.append(("inspect_" + check, rid, passed))
        return {"ok": done, "action": "inspect_region", "moved": True, "duration_s": round(self.c.t - t0, 2),
                "check": check, "pass": passed, "verdict": "합격" if passed else "불합격 · 재작업 필요",
                "rust_left": round(rust, 3), "coats": coat, "detail": why, "regions": regions}

    def surface(self):
        """지금 표면 상태 {영역 id: {rust, coat}} (시뮬레이터가 태블릿 위에 그림)"""
        return {str(k): {"rust": round(w["rust"], 3), "coat": w["coat"]} for k, w in self.world.items()}

    def get_status(self):
        return {**super().get_status(), "tool": self.tool}

    def call(self, name, args=None):
        args = args or {}
        if name not in {s["name"] for s in self.SPECS}:
            return {"ok": False, "error": f"없는 도구: {name}"}
        try:
            r = getattr(self, name)(**args)
            if self.world and name in ("grind_region", "grind_spot", "spray_region", "inspect_region") and r.get("ok"):
                r["surface"] = self.surface()
            return r
        except TypeError as e:
            return {"ok": False, "error": f"인자 오류: {e}"}
        except Exception as e:
            return {"ok": False, "error": f"{type(e).__name__}: {e}"}
