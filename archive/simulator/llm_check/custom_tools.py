"""사용자가 직접 만드는 LLM 도구 (user_tools.py).

user_tools.py 에 @tool 을 붙인 파이썬 함수를 적으면 그 함수가 LLM 도구가 됩니다.
  - 첫 인자 arm 은 공정 툴 팔(WeldArmTools, 예전 버전은 ProcessArmTools). arm.call("chip_slag", {...}) 처럼 기본 도구를 불러 조합하면 됩니다.
  - 나머지 인자가 LLM 이 채우는 도구 인자. 타입 표시(float/int/str/bool)로 JSON 타입이 정해지고, 기본값이 없으면 필수.
  - 돌려주는 값은 dict 권장 ({"ok": True, ...}). 예외가 나면 {"ok": False, "error": ...} 로 LLM 에 알려 줍니다.
시뮬레이터 '그래프 실험 → 도구 목록 → 새 도구 만들기' 에서 고치고 저장할 수 있고, bench.py 는 --user-tools 로 켭니다.
"""
from __future__ import annotations
import inspect, os, sys, traceback, types

HERE = os.path.dirname(os.path.abspath(__file__))
USER_FILE = os.path.join(HERE, "user_tools.py")
_JT = {float: "number", int: "integer", str: "string", bool: "boolean", "float": "number", "int": "integer", "str": "string", "bool": "boolean"}

EXAMPLE = '''

@tool("슬래그 영역 한 번에 처리: 니들 스케일러로 치핑하고 재검사한다. 불합격이면 최대 3번까지 반복하고, 그래도 남으면 작업자를 부른다.",
      x0="영역 왼쪽 mm", y0="영역 위쪽 mm", x1="영역 오른쪽 mm", y1="영역 아래쪽 mm", region_id="영역 id (작업자 호출용)")
def chip_until_clean(arm, x0: float, y0: float, x1: float, y1: float, region_id: int = 0):
    box = {"x0": x0, "y0": y0, "x1": x1, "y1": y1}
    arm.call("select_tool", {"tool": "needle_scaler"})
    for n in range(3):
        c = arm.call("chip_slag", {**box, "passes": 2 if n == 0 else 1})
        if not c.get("ok"):
            return c
        r = arm.call("reinspect", box)
        if r.get("pass"):
            return {"ok": True, "pass": True, "detail": r.get("detail"), "rounds": n + 1}
    arm.call("request_operator", {"reason": "슬래그 3회 치핑 후에도 불합격", "region_id": region_id})
    return {"ok": True, "pass": False, "detail": r.get("detail"), "rounds": 3, "note": "작업자에게 넘김"}
'''


class ToolCodeError(Exception):
    def __init__(self, msg, line=None):
        super().__init__(msg); self.line = line


def tool(description: str, needs: str | None = None, **param_desc):
    """@tool("설명", 인자이름="인자 설명", ...) — needs 는 이 도구가 꼭 필요로 하는 툴(needle_scaler/scraper/disc_grinder, 안내용)"""
    def deco(fn):
        fn._tool = {"description": description, "needs": needs, "param_desc": param_desc}
        return fn
    return deco


def _spec(fn):
    sig = inspect.signature(fn)
    ps = list(sig.parameters.values())
    if not ps or ps[0].name != "arm":
        raise ToolCodeError(f"{fn.__name__}: 첫 인자는 arm 이어야 해요 (def {fn.__name__}(arm, ...))", fn.__code__.co_firstlineno)
    props, req = {}, []
    for p in ps[1:]:
        t = _JT.get(p.annotation, "number" if p.annotation is inspect._empty else "string")
        props[p.name] = {"type": t}
        if fn._tool["param_desc"].get(p.name):
            props[p.name]["description"] = fn._tool["param_desc"][p.name]
        if p.default is inspect._empty:
            req.append(p.name)
    return {"name": fn.__name__, "description": fn._tool["description"],
            "input_schema": {"type": "object", "properties": props, "required": req}, "user": True, "needs": fn._tool["needs"]}


def load(code: str | None = None) -> dict:
    """user_tools.py (또는 code) 를 실행해 {이름: (함수, spec)}. 오류면 ToolCodeError(메시지, 줄)."""
    if code is None:
        code = open(USER_FILE, encoding="utf-8").read() if os.path.exists(USER_FILE) else ""
    mod = types.ModuleType("user_tools_rt"); mod.__dict__["tool"] = tool; sys.modules["user_tools_rt"] = mod
    try:
        exec(compile(code, "user_tools.py", "exec"), mod.__dict__)
    except SyntaxError as e:
        raise ToolCodeError(f"문법 오류: {e.msg}", e.lineno)
    except Exception as e:
        tb = [f for f in traceback.extract_tb(e.__traceback__) if f.filename == "user_tools.py"]
        raise ToolCodeError(f"{type(e).__name__}: {e}", tb[-1].lineno if tb else None)
    from so101_control.process_tools import PROCESS_TOOL_SPECS
    from so101_control.weld_tools import WELD_TOOL_SPECS
    base = {s["name"] for s in PROCESS_TOOL_SPECS + WELD_TOOL_SPECS}
    out = {}
    for v in list(mod.__dict__.values()):
        if callable(v) and hasattr(v, "_tool"):
            if v.__name__ in base:
                raise ToolCodeError(f"{v.__name__}: 기본 도구와 이름이 같아요. 다른 이름을 써 주세요.", v.__code__.co_firstlineno)
            out[v.__name__] = (v, _spec(v))
    return out


def make_arm(start_tool=None, world=None, user=None, toolset=None):
    """기본 공정 도구 + 내 도구를 함께 가진 팔. user=None 이면 user_tools.py 를 읽음. toolset = weld(기본) / process"""
    import toolsets
    ts = toolsets.get(toolset)
    Base, start_tool = ts["arm"], start_tool or ts["start_tool"]
    user = load() if user is None else user
    if not user:
        return Base(start_tool=start_tool, world=world)

    class UserArm(Base):
        SPECS = ts["specs"] + [s for _, s in user.values()]

        def call(self, name, args=None):
            if name not in user:
                return super().call(name, args)
            try:
                r = user[name][0](self, **(args or {}))
            except TypeError as e:
                return {"ok": False, "error": f"인자 오류: {e}"}
            except Exception as e:
                return {"ok": False, "error": f"{type(e).__name__}: {e}"}
            r = r if isinstance(r, dict) else {"ok": True, "result": r}
            if self.world:
                r.setdefault("surface", self.surface())
            return r
    return UserArm(start_tool=start_tool, world=world)
