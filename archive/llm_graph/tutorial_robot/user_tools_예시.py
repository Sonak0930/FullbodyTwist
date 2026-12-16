# 시뮬레이터 "+ 새 도구 만들기" 편집기(= llm_check/user_tools.py) 맨 아래에 붙여 넣는 예시. tool 은 로더가 넣어 줘서 import 하지 않습니다.


@tool("비드 돌출 높이에 맞춰 패스 수를 계산해 디스크 그라인더로 연삭하고 재검사한다. 과연삭(-0.2 mm 아래)이 되지 않게 패스 수를 줄인다.",
      x0="영역 왼쪽 mm", y0="영역 위쪽 mm", x1="영역 오른쪽 mm", y1="영역 아래쪽 mm", height_mm="지금 비드 돌출 높이 mm (scan_workpiece 결과)")
def grind_bead_to_spec(arm, x0: float, y0: float, x1: float, y1: float, height_mm: float):
    import math
    cut, ok, low = 0.6, 0.5, -0.2                 # 1패스 깎임, 합격 상한, 과연삭 한계 (weld_tools 와 같은 값)
    if height_mm <= ok:
        return {"ok": True, "skipped": True, "reason": f"이미 합격 높이 ({height_mm} mm)"}
    passes = math.ceil((height_mm - ok) / cut)
    while passes > 1 and height_mm - passes * cut < low:
        passes -= 1
    box = {"x0": x0, "y0": y0, "x1": x1, "y1": y1}
    arm.call("select_tool", {"tool": "disc_grinder"})
    g = arm.call("grind_bead", {**box, "passes": passes})
    if not g.get("ok"):
        return g
    r = arm.call("reinspect", box)
    return {"ok": True, "passes": passes, "pass": r.get("pass"), "detail": r.get("detail")}
