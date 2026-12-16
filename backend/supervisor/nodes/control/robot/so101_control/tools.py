"""Supervisor(LangGraph / Tool Calling) 에서 부르는 도구 함수.

사용 예 (박재홍 님 Supervisor 쪽):
    from so101_control.tools import ArmTools
    tools = ArmTools()                      # 기본: 시뮬레이션
    tools.call("erase_region", {"x0": 820, "y0": 300, "x1": 960, "y1": 380, "units": "px"})
LangGraph 에서는 TOOL_SPECS 를 그대로 tool 정의로 쓰거나, ArmTools 의 메서드를 @tool 로 감싸면 됩니다.
모든 도구는 dict 를 돌려줍니다: {"ok": bool, "error": str|None, ...}. 실패해도 예외를 던지지 않습니다.
"""
from __future__ import annotations
from .controller import ArmController

_BBOX = {
    "x0": {"type": "number"}, "y0": {"type": "number"}, "x1": {"type": "number"}, "y1": {"type": "number"},
    "units": {"type": "string", "enum": ["mm", "px"], "description": "mm = 작업 영역(300×200), px = 태블릿 화면 픽셀(1920×1080)"},
}
TOOL_SPECS = [
    {"name": "home", "description": "팔을 기본 자세로 되돌린다. 작업 시작 전과 끝난 뒤, 오류 후에 부른다.",
     "input_schema": {"type": "object", "properties": {}}},
    {"name": "move_to", "description": "펜을 든 채 작업 영역의 한 점 위로 이동한다.",
     "input_schema": {"type": "object", "properties": {"x": {"type": "number"}, "y": {"type": "number"},
                      "height_mm": {"type": "number", "description": "필름 위 높이, 기본 20"}}, "required": ["x", "y"]}},
    {"name": "erase_region", "description": "사각 영역(검출 박스)을 펜으로 지그재그 문질러 지운다.",
     "input_schema": {"type": "object", "properties": {**_BBOX,
                      "spacing": {"type": "number", "description": "줄 간격 mm, 기본 4"},
                      "speed": {"type": "number", "description": "mm/s, 기본 20"},
                      "passes": {"type": "integer", "description": "1 또는 2 (2 = 가로+세로)"}},
                      "required": ["x0", "y0", "x1", "y1"]}},
    {"name": "erase_spot", "description": "원형 얼룩을 안쪽부터 나선으로 문지른다.",
     "input_schema": {"type": "object", "properties": {"cx": {"type": "number"}, "cy": {"type": "number"}, "r": {"type": "number"},
                      "units": _BBOX["units"]}, "required": ["cx", "cy", "r"]}},
    {"name": "check_reachable", "description": "움직이지 않고 영역 전체에 펜이 닿는지 확인한다. 작업 계획 전에 부른다.",
     "input_schema": {"type": "object", "properties": {**_BBOX}, "required": ["x0", "y0", "x1", "y1"]}},
    {"name": "get_status", "description": "현재 관절 각도와 펜 위치.", "input_schema": {"type": "object", "properties": {}}},
    {"name": "stop", "description": "진행 중 동작을 멈춘다.", "input_schema": {"type": "object", "properties": {}}},
]


class ArmTools:
    def __init__(self, controller: ArmController | None = None):
        self.c = controller or ArmController()

    def _px(self, a, units):
        if units == "px":
            return self.c.tablet.screen.bbox_px_to_work(a["x0"], a["y0"], a["x1"], a["y1"])
        return a["x0"], a["y0"], a["x1"], a["y1"]

    def home(self): return self.c.home()
    def move_to(self, x, y, height_mm=None): return self.c.move_to(x, y, height_mm)
    def erase_region(self, x0, y0, x1, y1, units="mm", spacing=None, speed=None, passes=1):
        return self.c.erase_region(x0, y0, x1, y1, units, spacing, speed, passes)
    def erase_spot(self, cx, cy, r, units="mm"): return self.c.erase_spot(cx, cy, r, units)
    def check_reachable(self, x0, y0, x1, y1, units="mm"):
        return self.c.check_reachable(*self._px(dict(x0=x0, y0=y0, x1=x1, y1=y1), units))
    def get_status(self): return {"ok": True, **self.c.status()}
    def stop(self): return self.c.stop()

    def call(self, name: str, args: dict | None = None) -> dict:
        args = args or {}
        fn = getattr(self, name, None)
        if name not in {s["name"] for s in TOOL_SPECS} or fn is None:
            return {"ok": False, "error": f"없는 도구: {name}"}
        try:
            return fn(**args)
        except TypeError as e:
            return {"ok": False, "error": f"인자 오류: {e}"}
        except Exception as e:      # 하드웨어 오류 등 — Supervisor 가 '보류'로 판단할 수 있게 그대로 알림
            return {"ok": False, "error": f"{type(e).__name__}: {e}"}
