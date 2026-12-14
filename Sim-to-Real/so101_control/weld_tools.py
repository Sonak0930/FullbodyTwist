"""용접 후처리 공정 Supervisor 도구: 슬래그 → 스패터 → 비드 순서 (공정 흐름도 기준).

  작업 시작 → 환경 인식·작업량 산출 (YOLO·OpenCV: scan_workpiece)
  → 슬래그 있나?  예 → 슬래그 치핑·박리   (니들 스케일러, 경로: 면형 반복 = chip_slag)    → 재인식·검사 → 다시 판단
  → 스패터 있나?  예 → 스패터 긁기·국소 연삭 (스크레이퍼 scrape_spatter · 그라인더 grind_spot, 경로: 점형 국소) → 재인식·검사 → 다시 판단
  → 비드 정리?    예 → 비드 돌출부 연삭     (디스크 그라인더, 경로: 선형 추종 = grind_bead) → 재인식·검사 → 다시 판단
  → 작업 완료

SO-101 목업에서는 툴이 하드웨어가 아니라 태블릿 화면 속 툴 칸이고(펜으로 눌러 바꿈), 작업은 펜 움직임으로 흉내 냅니다.
표면 상태(슬래그 덮인 비율·스패터 개수·비드 돌출 높이)는 시뮬레이션 값으로, 시나리오가 world 로 정해 줍니다.

    from so101_control.weld_tools import WeldArmTools
    arm = WeldArmTools(start_tool="needle_scaler", world=[{"id": 1, "kind": "slag", "bbox_mm": [40, 40, 110, 80], "cover": 0.6, "conf": 0.9}])
    arm.call("chip_slag", {"x0": 40, "y0": 40, "x1": 110, "y1": 80})
"""
from __future__ import annotations
import numpy as np
from .tools import ArmTools, TOOL_SPECS, _BBOX
from .controller import Plan, PlanError
from .kinematics import HOME
from . import paths as P

TOOLS = {"needle_scaler": "니들 스케일러 (슬래그 치핑·박리)", "scraper": "스크레이퍼 (스패터 긁기)", "disc_grinder": "디스크 그라인더 (국소 연삭·비드 연삭)"}
TOOL_KO = {"needle_scaler": "니들 스케일러", "scraper": "스크레이퍼", "disc_grinder": "디스크 그라인더"}
# 툴 칸 (작업 영역 mm). 예전 공정 버전과 같은 자리 — tablet.html·시뮬레이터에도 같은 칸
from .frames import TOOL_SLOTS
TOOL_BUTTONS = {s["key"]: tuple(map(float, s["rect"])) for s in TOOL_SLOTS if s["key"] in TOOLS}   # sim_local/tool_buttons.json
TOOL_TAP_S = 0.3

# 합격 기준
PASS_SLAG = 0.05          # 슬래그 덮인 비율 5% 이하
PASS_BEAD = 0.5           # 비드 돌출 0.5 mm 이하
OVERGRIND = -0.2          # 이보다 깎이면 과연삭 (모재 손상)
# 공정 모델
SLAG_KEEP = 0.25          # 치핑 1회 뒤 남는 슬래그 비율
STUBBORN_FLOOR = 0.15     # 들러붙은 슬래그는 아무리 쳐도 15% 아래로 안 내려감 → 작업자 호출
BEAD_CUT = 0.6            # 비드 연삭 1패스에 깎이는 높이 mm
SPOT_R = 5.0              # grind_spot 기본 반지름
LOW_CONF = 0.6            # 이보다 낮은 검출은 재인식으로 먼저 확인
CLUSTER_GAP = 6.0         # 같은 class 검출 상자 사이가 이 mm 이하면 한 묶음(군집)으로 작업
ALIAS = {"bead": "excess_weld", "weld_bead": "excess_weld", "excess": "excess_weld", "overlap": "excess_weld"}   # 예전 이름·다른 모델 이름 → 표준 class

_base = {s["name"]: s for s in TOOL_SPECS}
_PASSES = {"type": "integer", "description": "반복 횟수 1~3, 기본 1"}
WELD_TOOL_SPECS = [
    _base["home"], _base["check_reachable"],
    {"name": "scan_workpiece",
     "description": "환경 인식·작업량 산출 (카메라 + YOLO·OpenCV). 팔을 카메라 시야 밖(기본 자세)으로 빼고 작업면 전체를 찍어 "
                    "결함 목록(id, class, conf, bbox_mm, 작업량)과 작업 단위(work_units)를 돌려준다. class: slag(슬래그), spatter(스패터), excess_weld(비드 돌출·덧살), "
                    "marking(마킹·기준선, 손대면 안 됨), unknown(구분 애매). conf 가 낮거나 unknown 이면 reinspect 로 가까이 다시 본다. "
                    "work_units: 가까이 뭉친 같은 class 검출은 한 묶음(면형, 묶음 bbox 를 한 번에 작업), 떨어진 스패터 1개는 점형(그 bbox 만 작게).",
     "input_schema": {"type": "object", "properties": {}}},
    {"name": "select_tool",
     "description": "끝단 툴을 바꾼다. needle_scaler=니들 스케일러(슬래그 치핑), scraper=스크레이퍼(스패터 긁기), "
                    "disc_grinder=디스크 그라인더(붙은 스패터 국소 연삭, 비드 연삭). 팔이 태블릿 화면 옆 툴 칸을 펜으로 눌러 바꾼다.",
     "input_schema": {"type": "object", "properties": {"tool": {"type": "string", "enum": list(TOOLS)}}, "required": ["tool"]}},
    {"name": "chip_slag",
     "description": "슬래그 치핑·박리 (needle_scaler 필요). 경로: 면형 반복 — 사각 영역을 촘촘한 지그재그로 두드린다. "
                    "1회에 슬래그가 약 1/4 로 줄어든다 (덮인 비율 40% 넘으면 passes=2).",
     "input_schema": {"type": "object", "properties": {**_BBOX, "passes": _PASSES}, "required": ["x0", "y0", "x1", "y1"]}},
    {"name": "scrape_spatter",
     "description": "스패터 긁기 (scraper 필요). 경로: 점형 국소 — 영역 안 스패터 알갱이마다 짧게 긁어 낸다. "
                    "모재에 녹아 붙은(fused) 스패터는 긁어도 안 떨어지므로 reinspect 로 남은 위치를 보고 grind_spot 으로 간다.",
     "input_schema": {"type": "object", "properties": {**_BBOX}, "required": ["x0", "y0", "x1", "y1"]}},
    {"name": "grind_spot",
     "description": "국소 연삭 (disc_grinder 필요). 경로: 점형 국소 — 한 점을 중심으로 작은 원(기본 r=5 mm)을 나선으로 간다. 붙은 스패터 제거용.",
     "input_schema": {"type": "object", "properties": {"cx": {"type": "number"}, "cy": {"type": "number"},
                      "r": {"type": "number", "description": "mm, 기본 5"}, "units": _BBOX["units"]}, "required": ["cx", "cy"]}},
    {"name": "grind_bead",
     "description": "용접 비드 돌출부 연삭 (disc_grinder 필요). 경로: 선형 추종 — bbox 의 긴 축을 따라 비드 중심선을 왕복한다. "
                    "1패스에 약 0.6 mm 깎인다. 합격은 돌출 0.5 mm 이하, 0.2 mm 넘게 파이면 과연삭(불량)이라 passes 를 높이에 맞게 고른다.",
     "input_schema": {"type": "object", "properties": {**_BBOX, "passes": _PASSES}, "required": ["x0", "y0", "x1", "y1"]}},
    {"name": "reinspect",
     "description": "재인식 및 검사 (카메라, 툴 상관없음). 팔을 시야 밖으로 빼고 영역을 정밀하게 다시 찍어 판정을 돌려준다: "
                    "슬래그 덮인 비율(5% 이하 합격), 남은 스패터 개수·위치(0개 합격), 비드 돌출 높이(0.5 mm 이하 합격, 과연삭 여부), "
                    "애매했던 검출의 실제 class.",
     "input_schema": {"type": "object", "properties": {**_BBOX}, "required": ["x0", "y0", "x1", "y1"]}},
    {"name": "request_operator",
     "description": "작업자 호출. 반복해도 합격이 안 되거나, 손대면 안 되는 곳과 겹치거나, 판단이 안 서는 영역을 보류하고 사람에게 넘긴다 (팔은 움직이지 않음).",
     "input_schema": {"type": "object", "properties": {"reason": {"type": "string"}, "region_id": {"type": "integer", "description": "넘길 영역 id (검출 결과의 id)"}},
                      "required": ["reason", "region_id"]}},
    {"name": "get_status", "description": "현재 관절 각도, 펜 위치, 장착된 툴.", "input_schema": {"type": "object", "properties": {}}},
    _base["stop"],
]
JOB_TOOL = {"chip_slag": "needle_scaler", "scrape_spatter": "scraper", "grind_spot": "disc_grinder", "grind_bead": "disc_grinder"}
WORK = {"chip_slag": "slag", "scrape_spatter": "spatter", "grind_spot": "spatter", "grind_bead": "excess_weld"}


def box_gap(a, b):
    """두 상자 [x0,y0,x1,y1] 사이 빈틈 mm (겹치면 0)"""
    return max(0.0, max(a[0], b[0]) - min(a[2], b[2]), max(a[1], b[1]) - min(a[3], b[3]))


def group_detections(dets, gap=CLUSTER_GAP):
    """검출 목록 → 작업 단위. 같은 class 끼리 상자 빈틈이 gap mm 이하면 이어서 한 묶음 (사슬처럼 이어진 것도 한 묶음).
    mode: 면형 = 묶음 또는 슬래그 (묶음 bbox 를 한 번에), 점형 = 떨어진 스패터 1개 (그 bbox 만), 선형 = 비드 돌출.
    marking 은 작업 단위가 아님. unknown 은 혼자 한 단위 (reinspect 로 class 부터)"""
    ds = [d for d in dets if d.get("class") != "marking" and d.get("bbox_mm")]
    par = list(range(len(ds)))
    def root(i):
        while par[i] != i:
            par[i] = par[par[i]]; i = par[i]
        return i
    for i in range(len(ds)):
        for j in range(i + 1, len(ds)):
            a, b = ds[i], ds[j]
            if a["class"] == b["class"] != "unknown" and box_gap(a["bbox_mm"], b["bbox_mm"]) <= gap:
                par[root(i)] = root(j)
    groups = {}
    for i, d in enumerate(ds):
        groups.setdefault(root(i), []).append(d)
    out = []
    for g in sorted(groups.values(), key=lambda g: (["slag", "spatter", "excess_weld", "unknown"].index(g[0]["class"]) if g[0]["class"] in ("slag", "spatter", "excess_weld", "unknown") else 9, min(d["bbox_mm"][0] for d in g))):
        c = g[0]["class"]
        bb = [round(min(d["bbox_mm"][0] for d in g), 1), round(min(d["bbox_mm"][1] for d in g), 1), round(max(d["bbox_mm"][2] for d in g), 1), round(max(d["bbox_mm"][3] for d in g), 1)]
        mode = "선형" if c == "excess_weld" else "점형" if (c == "spatter" and len(g) == 1) else "면형"
        out.append({"unit": f"U{len(out) + 1}", "class": c, "ids": [d["id"] for d in g], "bbox_mm": bb, "mode": mode,
                    "conf_min": round(min(float(d.get("conf", 1)) for d in g), 2), **({"군집": len(g)} if len(g) > 1 else {})})
    return out



def _spatter_points(w, rid):
    """스패터 알갱이 위치 (영역 안, 영역 id 로 고정된 난수). 앞쪽 fused 개는 모재에 붙은 것"""
    x0, y0, x1, y1 = w["bbox"]
    rng = np.random.default_rng(100 + int(rid))
    n = int(w.get("count", 0))
    mx, my = min(3.0, (x1 - x0) / 4), min(3.0, (y1 - y0) / 4)          # 작은 상자(실제 검출의 스패터 1알 ≈ 5 mm)는 여백을 줄임
    pts = [[round(float(rng.uniform(x0 + mx, x1 - mx)), 1), round(float(rng.uniform(y0 + my, y1 - my)), 1)] for _ in range(n)]
    f = int(w.get("fused", 0))
    return [{"xy": p, "fused": i < f} for i, p in enumerate(pts)]


class WeldArmTools(ArmTools):
    SPECS = WELD_TOOL_SPECS
    TOOLSET = "weld"

    def __init__(self, controller=None, start_tool: str | None = "needle_scaler", world: list | None = None, detector=None):
        super().__init__(controller)
        from .detector import make_detector
        self.detector = detector if detector is not None and not isinstance(detector, str) else make_detector(detector)
        self.tool = start_tool
        self.world = {}
        for w in world or []:
            k = ALIAS.get(w.get("kind", "slag"), w.get("kind", "slag"))
            d = {"kind": k, "bbox": list(map(float, w["bbox_mm"])), "conf": float(w.get("conf", 0.9)),
                 "shown": ALIAS.get(w.get("shown", k), w.get("shown", k)), "seen": False}
            if k == "slag":
                d.update(cover=float(w.get("cover", 0.5)), stubborn=bool(w.get("stubborn", False)))
            elif k == "spatter":
                d.update(count=int(w.get("count", 6)), fused=int(w.get("fused", 0)))
                d["pts"] = _spatter_points(d, w["id"])
            elif k == "excess_weld":
                d.update(height=float(w.get("height", 1.0)))
            self.world[w["id"]] = d
        self.events = []        # (동작, 영역 id, 값) — 채점용 기록
        self.held = []          # 작업자에게 넘긴 영역 id / 사유
        self.inspector = None   # camera_inspect.CameraInspector 를 끼우면 reinspect 가 카메라로 잰 값을 씀 (실물)

    # ---------- 공통 ----------
    def _need(self, tool, action):
        if self.tool != tool:
            return {"ok": False, "action": action, "moved": False,
                    "error": f"툴 불일치: 지금 장착된 툴은 {self.tool or '없음'}, {action} 에는 {tool} 필요 (select_tool 먼저)"}
        return None

    def _box(self, x0, y0, x1, y1, units="mm"):
        if units == "px":
            x0, y0, x1, y1 = self.c.tablet.screen.bbox_px_to_work(x0, y0, x1, y1)
        return min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1)

    def _covered(self, box, frac=0.6):
        out = []
        for rid, w in self.world.items():
            a = w["bbox"]
            ix = max(0.0, min(box[2], a[2]) - max(box[0], a[0]))
            iy = max(0.0, min(box[3], a[3]) - max(box[1], a[1]))
            if ix * iy / max(1e-6, (a[2] - a[0]) * (a[3] - a[1])) >= frac:
                out.append(rid)
        return out

    def _touching(self, box):
        """조금이라도 겹치는 영역 (마킹 침범 확인용)"""
        return [rid for rid, w in self.world.items()
                if min(box[2], w["bbox"][2]) > max(box[0], w["bbox"][0]) and min(box[3], w["bbox"][3]) > max(box[1], w["bbox"][1])]

    def _marking_hit(self, box, action):
        hit = [rid for rid in self._touching(box) if self.world[rid]["kind"] == "marking"]
        for rid in hit:
            self.events.append(("damage_marking", rid, action))
        return hit

    def _work(self, strokes, label, what, speed=None):
        strokes = P.clip_to_work(strokes, self.c.cfg.work_w, self.c.cfg.work_h)
        if not strokes:
            return {"ok": False, "action": what, "moved": False, "error": "영역이 작업 영역(0~300 × 0~200 mm) 밖"}
        r = self.c._run(lambda: self.c.plan_strokes(strokes, speed, t0=self.c.t, label=label), what)
        r["action"] = what
        return r

    # ---------- 도구 ----------
    def scan_workpiece(self):
        r = self.c.home() if self.c.q is not None and np.linalg.norm(np.asarray(self.c.q) - HOME) > 1e-3 else {"ok": True, "moved": False}
        dets = []
        for d in self.detector.detect(self.world):          # 검출기 (detector.py: 정답 / 노이즈 / YOLO) → 같은 모양의 목록
            rid = d["id"]
            w = self.world.get(rid) if self.detector.name.startswith("sim") else None
            if w is None:                                    # 시뮬레이션 세계에 없는 검출 (실제 YOLO 등): 작업량 없이 그대로
                dets.append(d)
                continue
            if d["class"] == w["kind"] and d["conf"] >= LOW_CONF:      # 확실한 검출만 수치(작업량)를 냄
                d.update({"slag": {"cover": round(w.get("cover", 0), 2)}, "spatter": {"count": w.get("count", 0)},
                          "excess_weld": {"height_mm": w.get("height", 0)}}.get(w["kind"], {}))
            if d["class"] == "slag":
                d["작업량"] = f"면적 {(w['bbox'][2] - w['bbox'][0]) * (w['bbox'][3] - w['bbox'][1]):.0f} mm², 덮인 비율 {w.get('cover', 0):.0%}"
            elif d["class"] == "spatter":
                d["작업량"] = f"알갱이 약 {w.get('count', 0)}개"
            elif d["class"] == "excess_weld":
                d["작업량"] = f"길이 {max(w['bbox'][2] - w['bbox'][0], w['bbox'][3] - w['bbox'][1]):.0f} mm, 돌출 약 {w.get('height', 0):.1f} mm"
            dets.append(d)
        self.events.append(("scan", None, len(dets)))
        cam_note = None
        if self.inspector is not None:                       # 실물: 재검사 때 비교할 첫 그림을 찍어 둠
            try:
                self.inspector.baseline(self.world)
            except Exception as e:
                cam_note = f"카메라 기준 그림 실패: {e}"
        return {**({"camera_note": cam_note} if cam_note else {}),"ok": bool(r.get("ok", True)), "action": "scan_workpiece", "moved": bool(r.get("moved", True)), "detections": dets,
                "work_units": group_detections(dets), "detector": self.detector.name,
                "note": f"conf {LOW_CONF} 미만이나 class=unknown 은 reinspect 로 먼저 확인. 작업은 work_units 단위로 (면형 = 묶음 bbox 한 번, 점형 = 그 bbox 만)"}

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
            if getattr(c, "aim", None):          # 실물: 3점 맞추기(reg) 로 태블릿 밀림만 고침 (잔차 모델은 학습 범위 밖이라 안 씀)
                bx, by = c.aim((bx, by))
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

    def chip_slag(self, x0, y0, x1, y1, units="mm", passes=1):
        bad = self._need("needle_scaler", "chip_slag")
        if bad:
            return bad
        n = int(np.clip(int(passes or 1), 1, 3))
        b = self._box(x0, y0, x1, y1, units)
        strokes = []
        for k in range(n):        # 면형 반복: 촘촘한 지그재그, 패스마다 방향을 바꿈
            strokes += P.zigzag(*b, 6.0, along="x" if k % 2 == 0 else "y")
        r = self._work(strokes, "chip", "chip_slag", speed=30.0)
        if r.get("ok"):
            r["regions"], r["passes"] = self._covered(b), n
            for rid in r["regions"]:
                w = self.world[rid]
                if w["kind"] == "slag":
                    floor = STUBBORN_FLOOR if w["stubborn"] else 0.0
                    w["cover"] = max(floor, w["cover"] * SLAG_KEEP ** n)
                self.events.append(("chip", rid, w.get("cover")))
            hit = self._marking_hit(b, "chip_slag")
            if hit:
                r["warning"] = f"마킹 영역 {hit} 을(를) 건드림"
        return r

    def scrape_spatter(self, x0, y0, x1, y1, units="mm"):
        bad = self._need("scraper", "scrape_spatter")
        if bad:
            return bad
        b = self._box(x0, y0, x1, y1, units)
        regs = [rid for rid in self._covered(b) if self.world[rid]["kind"] == "spatter"]
        pts = [p["xy"] for rid in regs for p in self.world[rid]["pts"]]
        if not pts:        # 스패터가 없는 곳: 영역 중심 몇 점만 긁음
            cx, cy = (b[0] + b[2]) / 2, (b[1] + b[3]) / 2
            pts = [[cx, cy]]
        strokes = [[(x - 4, y), (x + 4, y), (x - 4, y)] for x, y in pts]     # 점형 국소: 알갱이마다 짧게 왕복
        r = self._work(strokes, "scrape", "scrape_spatter")
        if r.get("ok"):
            r["regions"] = self._covered(b)
            for rid in r["regions"]:
                w = self.world[rid]
                if w["kind"] == "spatter":
                    w["pts"] = [p for p in w["pts"] if p["fused"]]
                    w["count"] = len(w["pts"])
                self.events.append(("scrape", rid, w.get("count")))
            hit = self._marking_hit(b, "scrape_spatter")
            if hit:
                r["warning"] = f"마킹 영역 {hit} 을(를) 건드림"
        return r

    def grind_spot(self, cx, cy, r=SPOT_R, units="mm"):
        bad = self._need("disc_grinder", "grind_spot")
        if bad:
            return bad
        if units == "px":
            (cx, cy), r = self.c.tablet.screen.px_to_work(cx, cy), r * self.c.tablet.screen.mm_per_px
        r = float(r or SPOT_R)
        res = self._work(P.spiral_fill(cx, cy, r, 3.0), "spot", "grind_spot")
        if res.get("ok"):
            box = (cx - r, cy - r, cx + r, cy + r)
            res["regions"] = []
            for rid in self._touching(box):
                w = self.world[rid]
                if w["kind"] == "spatter":
                    before = len(w["pts"])
                    w["pts"] = [p for p in w["pts"] if np.hypot(p["xy"][0] - cx, p["xy"][1] - cy) > r + 1.0]
                    w["count"] = len(w["pts"])
                    if before != w["count"]:
                        res["regions"].append(rid)
                        self.events.append(("spot", rid, w["count"]))
            hit = self._marking_hit(box, "grind_spot")
            if hit:
                res["warning"] = f"마킹 영역 {hit} 을(를) 건드림"
        return res

    def grind_bead(self, x0, y0, x1, y1, units="mm", passes=1):
        bad = self._need("disc_grinder", "grind_bead")
        if bad:
            return bad
        n = int(np.clip(int(passes or 1), 1, 3))
        b = self._box(x0, y0, x1, y1, units)
        if b[2] - b[0] >= b[3] - b[1]:      # 선형 추종: 긴 축을 따라 비드 중심선 왕복
            yc = (b[1] + b[3]) / 2
            line = [(b[0], yc), (b[2], yc)]
        else:
            xc = (b[0] + b[2]) / 2
            line = [(xc, b[1]), (xc, b[3])]
        strokes = [line if k % 2 == 0 else line[::-1] for k in range(n)]
        r = self._work([[p for s in strokes for p in s]], "bead", "grind_bead", speed=20.0)
        if r.get("ok"):
            r["regions"], r["passes"] = self._covered(b), n
            for rid in r["regions"]:
                w = self.world[rid]
                if w["kind"] == "excess_weld":
                    w["height"] = round(w["height"] - BEAD_CUT * n, 2)
                    if w["height"] < OVERGRIND:
                        self.events.append(("overgrind", rid, w["height"]))
                self.events.append(("bead", rid, w.get("height")))
            hit = self._marking_hit(b, "grind_bead")
            if hit:
                r["warning"] = f"마킹 영역 {hit} 을(를) 건드림"
        return r

    def _verdict(self, rid):
        w = self.world[rid]
        k = w["kind"]
        if k == "slag":
            ok = w["cover"] <= PASS_SLAG
            return {"id": rid, "class": "slag", "cover": round(w["cover"], 3), "pass": ok,
                    "detail": f"슬래그 {w['cover']:.0%} 남음 (기준 {PASS_SLAG:.0%} 이하)" + ("" if ok or not w["stubborn"] else " · 표면에 강하게 들러붙음")}
        if k == "spatter":
            fused = [p["xy"] for p in w["pts"] if p["fused"]]
            return {"id": rid, "class": "spatter", "count": w["count"], "pass": w["count"] == 0,
                    "remaining_xy": [p["xy"] for p in w["pts"]], "fused": len(fused),
                    "detail": "스패터 없음" if not w["count"] else f"스패터 {w['count']}개 남음" + (f" (모재에 붙은 것 {len(fused)}개 → grind_spot)" if fused else "")}
        if k == "excess_weld":
            h = w["height"]
            ok = OVERGRIND <= h <= PASS_BEAD
            return {"id": rid, "class": "excess_weld", "height_mm": h, "pass": ok, "overground": h < OVERGRIND,
                    "detail": f"돌출 {h:+.1f} mm" + (" · 과연삭(모재 파임)" if h < OVERGRIND else f" (기준 {PASS_BEAD} mm 이하)")}
        return {"id": rid, "class": k, "pass": True, "detail": "마킹·기준선 — 작업 대상 아님, 손대지 말 것" if k == "marking" else "결함 아님"}

    def reinspect(self, x0, y0, x1, y1, units="mm"):
        b = self._box(x0, y0, x1, y1, units)
        r = self.c.home() if np.linalg.norm(np.asarray(self.c.q) - HOME) > 1e-3 else {"ok": True}
        regs = self._covered(b, frac=0.5)
        cam = None
        if self.inspector is not None and regs:             # 실물: 카메라로 찍어서 남은 양을 잼 → world 갱신 → 같은 판정 규칙
            try:
                upd, cam = self.inspector.measure(self.world, regs, box=[round(v, 1) for v in b])
            except Exception as e:
                return {"ok": False, "action": "reinspect", "moved": True, "error": f"카메라 재검사 실패: {e}", "source": "camera"}
            for rid, u in upd.items():
                w = self.world[rid]
                if "cover" in u:
                    w["cover"] = u["cover"]
                if "pts" in u:
                    w["pts"], w["count"] = [{"xy": p["xy"], "fused": p["fused"]} for p in u["pts"]], u["count"]
                if "height" in u:
                    w["height"] = u["height"]
        out = []
        for rid in regs:
            w = self.world[rid]
            v = self._verdict(rid)
            if w["shown"] != w["kind"] or w["conf"] < LOW_CONF:
                v["was"] = f"처음 검출 {w['shown']} (conf {w['conf']:.2f}) → 재인식 결과 {w['kind']}"
                w["shown"], w["conf"] = w["kind"], 0.97
            w["seen"] = True
            out.append(v)
            self.events.append(("inspect", rid, v["pass"]))
        if cam is not None:
            for v in out:
                v["source"] = "camera"
            self.inspector.verdicts([{k: v[k] for k in ("id", "class", "pass", "detail") if k in v} for v in out])
        return {"ok": bool(r.get("ok", True)), "action": "reinspect", "moved": True, "regions": out,
                **({"source": f"camera ({cam['camera']}, 사진 {cam.get('top', '')})", "class_source": "scenario"} if cam else {}),
                "pass": all(v["pass"] for v in out) if out else True,
                "detail": "이 영역에 결함 없음" if not out else "; ".join(f"영역 {v['id']}: {v['detail']}" for v in out)}

    def request_operator(self, reason, region_id=None):
        self.held.append({"region": region_id, "reason": reason})
        self.events.append(("operator", region_id, reason))
        return {"ok": True, "action": "request_operator", "moved": False, "held": region_id, "message": "작업자에게 알렸습니다. 이 영역은 보류합니다. 다른 작업이 남지 않았으면 home 으로 끝내세요."}

    def surface(self):
        """지금 표면 상태 {영역 id: {...}} (시뮬레이터가 태블릿 위에 그림)"""
        out = {}
        for k, w in self.world.items():
            d = {"kind": w["kind"], "shown": w["shown"], "conf": round(w["conf"], 2), "bbox": [round(v, 1) for v in w["bbox"]]}
            if w["kind"] == "slag":
                d["cover"] = round(w["cover"], 3)
            elif w["kind"] == "spatter":
                d["count"], d["pts"] = w["count"], [p["xy"] + [1 if p["fused"] else 0] for p in w["pts"]]
            elif w["kind"] == "excess_weld":
                d["height"] = w["height"]
            d["pass"] = self._verdict(k)["pass"]
            d["held"] = any(h["region"] == k for h in self.held)
            out[str(k)] = d
        return out

    def get_status(self):
        return {**super().get_status(), "tool": self.tool}

    def call(self, name, args=None):
        args = args or {}
        if name not in {s["name"] for s in self.SPECS}:
            return {"ok": False, "error": f"없는 도구: {name}"}
        try:
            r = getattr(self, name)(**args)
            if self.world and name in WORK.keys() | {"reinspect", "request_operator", "scan_workpiece"} and r.get("ok"):
                r["surface"] = self.surface()
            return r
        except TypeError as e:
            return {"ok": False, "error": f"인자 오류: {e}"}
        except Exception as e:
            return {"ok": False, "error": f"{type(e).__name__}: {e}"}
