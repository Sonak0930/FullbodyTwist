# 내 도구: @tool 을 붙인 함수가 LLM 도구가 됩니다. 첫 인자 arm 으로 기본 도구를 불러 조합하세요.
#   arm.call("select_tool", {"tool": "grinder"}) / arm.call("grind_region", {"x0": .., "y0": .., "x1": .., "y1": ..}) / arm.tool (지금 툴) / arm.world (표면 상태)
# 인자 타입(float/int/str/bool)과 기본값으로 LLM 에 보이는 인자 형식이 정해집니다. 저장하면 도구 목록과 다음 실행에 바로 반영돼요.
# 시뮬레이터: 그래프 실험 → 도구 목록 → 새 도구 만들기 → '예시 넣기' 로 예시를 볼 수 있어요.

@tool("녹 영역 한 번에 처리: 그라인더로 갈고 검사기로 확인한다. 불합격이면 한 번 더 갈고 다시 검사한다.",
      x0="영역 왼쪽 mm", y0="영역 위쪽 mm", x1="영역 오른쪽 mm", y1="영역 아래쪽 mm")
def derust_and_check(arm, x0: float, y0: float, x1: float, y1: float):
    box = {"x0": x0, "y0": y0, "x1": x1, "y1": y1}
    for n in range(2):
        arm.call("select_tool", {"tool": "grinder"})
        g = arm.call("grind_region", {**box, "passes": 2})
        if not g.get("ok"):
            return g
        arm.call("select_tool", {"tool": "inspector"})
        r = arm.call("inspect_region", {**box, "check": "rust"})
        if r.get("pass"):
            return {"ok": True, "verdict": r.get("verdict"), "detail": r.get("detail"), "rounds": n + 1}
    return {"ok": True, "verdict": r.get("verdict"), "detail": r.get("detail"), "rounds": 2, "note": "두 번 갈아도 불합격"}
