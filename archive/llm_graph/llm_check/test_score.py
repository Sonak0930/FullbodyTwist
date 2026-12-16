"""채점기 자체 확인: python llm_check/test_score.py"""
import copy, json, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../..", "backend", "supervisor", "nodes", "control", "robot"))   # 로봇 구동·연결 코드 (control 노드 안)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from score import score

S = {s["id"]: s for s in json.load(open(os.path.join(os.path.dirname(__file__), "scenarios_erase.json"), encoding="utf-8"))["scenarios"]}
ok = lambda sid: copy.deepcopy([{"name": e["name"], "args": e["args"]} for e in S[sid]["expect"]])

assert all(score(s, ok(i))["pass"] for i, s in S.items()), "정답 호출은 모두 통과해야 함"
c = ok("S02"); [x["args"].pop("units", None) for x in c]
assert not score(S["S02"], c)["pass"], "px 단위 빠지면 실패"
assert not score(S["S01"], ok("S01")[1:])["pass"], "check_reachable 생략은 실패"
assert not score(S["S01"], [ok("S01")[1], ok("S01")[0], ok("S01")[2]])["pass"], "순서 바뀌면 실패"
c = ok("S04"); assert score(S["S04"], [c[2], c[3], c[0], c[1], c[4]])["pass"], "S04 는 물체 순서 바뀌어도 됨"
assert not score(S["S07"], ok("S07") + [{"name": "erase_region", "args": {"x0": 30, "y0": 150, "x1": 60, "y1": 180}}])["pass"], "저신뢰 박스 지우면 실패"
assert not score(S["S10"], [{"name": "get_status", "args": {}}])["pass"], "인사에 도구 호출하면 실패"
c = ok("S01"); c[1]["args"] = {**c[1]["args"], "x0": "41"}
assert score(S["S01"], c)["pass"], "숫자를 문자열로 줘도 tol 안이면 맞음"
c = [{"name": "home", "args": {}}] + ok("S01")
assert score(S["S01"], c)["pass"], "시작할 때 home 을 한 번 더 불러도 통과 (순서 오판정 수정)"
print("채점기 테스트 9개 통과 (공정 툴 시나리오는 bench.py --models mock mock-bad 로 확인: mock 16/16)")
