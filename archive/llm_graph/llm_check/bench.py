"""로컬 LLM 도구 호출 채점기. 그래프 여러 개 × 모델 여러 개를 한 번에 돌려 점수를 나란히 비교합니다.

    # 1) Ollama 없이 파이프라인 확인
    python llm_check/bench.py --models mock mock-bad

    # 2) 실제 모델 비교 (노트북에 Ollama 설치 + ollama pull 해 둔 모델)
    python llm_check/bench.py --models qwen3.5:4b qwen3.5:9b qwen3:8b --repeat 3

    # 3) 재홍 님 그래프 여러 개 비교 (이름=모듈:함수, 함수는 (llm, tools, system_prompt) → compile 된 그래프)
    python llm_check/bench.py --models qwen3.5:4b --graph 기본 단순=my_graphs:simple FSM=my_graphs:fsm

    # 4) 채점하면서 시뮬레이터에서 바로 보기 (브라우저가 열리고 결과가 나오는 대로 팔이 움직임)
    python llm_check/bench.py --models qwen3.5:4b --sim

결과: runs/report.md, runs/results.csv     ← 그래프·모델별 점수(통과 수/전체), 시나리오별 ✓✗, 실패 이유
      runs/<그래프>__<모델>/<시나리오>_<반복>.json  ← 시뮬레이터에서 재생되는 파일
"""
from __future__ import annotations
import argparse, csv, importlib, json, os, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../..", "backend", "supervisor", "nodes", "control", "robot"))   # 로봇 구동·연결 코드 (control 노드 안)
sys.path.insert(0, os.getcwd())
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)

from langchain_core.messages import AIMessage, HumanMessage
from arm_tools_lc import make_arm_tools
from graph import build_graph, SYSTEM_PROMPT, PROCESS_PROMPT
import toolsets
from score import score, describe
from mock_llm import make_mock


def make_llm(model: str, scn: dict, args):
    if model.startswith("mock"):
        return make_mock(model, scn)
    from langchain_ollama import ChatOllama
    kw = dict(model=model, temperature=0, base_url=args.ollama_url, num_ctx=8192)
    if args.think != "default":
        kw["reasoning"] = args.think == "on"
    return ChatOllama(**kw)


BUILTIN = {"기본": ("graph", "build_graph"), "basic": ("graph", "build_graph"),
           "자동툴": ("example_graphs", "auto_tool"), "auto": ("example_graphs", "auto_tool"),
           "안전장치": ("example_graphs", "guarded"), "guarded": ("example_graphs", "guarded"),
           "검증": ("example_graphs", "verified"), "verify": ("example_graphs", "verified"),
           "흐름도": ("weld_graphs", "flow"), "flow": ("weld_graphs", "flow")}


def load_graphs(specs, default="기본"):
    """'기본' / '자동툴' / '안전장치' → 들어 있는 그래프, '이름=모듈:함수' 또는 '모듈:함수' → 그 함수"""
    out = {}
    for s in specs or [default]:
        name, _, target = s.rpartition("=") if "=" in s else ("", "", s)
        if target in BUILTIN:
            mod, fn = BUILTIN[target]
            out[name or target] = getattr(importlib.import_module(mod), fn)
            continue
        if ":" not in target and os.path.exists(os.path.join(HERE, "my_graphs", target + ".py")):
            target = f"my_graphs.{target}:build"          # 시뮬레이터에서 저장한 내 그래프: --graph 이름
        mod, fn = target.split(":")
        m = importlib.import_module(mod)
        b = getattr(m, fn)
        if getattr(m, "PROMPT", None):                   # 그래프 파일에 PROMPT 가 있으면 그 프롬프트로 (--prompt 를 주면 그게 우선)
            b._prompt = m.PROMPT
        out[name or (target.split(".")[-1].split(":")[0] if target.startswith("my_graphs.") else target.replace(":", "."))] = b
    return out


def requested_calls(messages):
    out = []
    for m in messages:
        if isinstance(m, AIMessage):
            for tc in m.tool_calls or []:
                out.append({"name": tc["name"], "args": tc.get("args") or {}})
            for tc in getattr(m, "invalid_tool_calls", None) or []:
                out.append({"name": tc.get("name") or "?", "args": {}, "invalid": tc.get("error") or tc.get("args")})
    return out


def safe(s):
    return "".join(c if c.isalnum() or c in "-_." else "_" for c in s)


def run_one(gname, builder, model, scn, rep, args, system_prompt):
    ts = toolsets.get(args.toolset)
    if ts["arm"] and args.user_tools:      # 내 도구(user_tools.py)도 LLM 에게 줌
        import custom_tools
        arm = custom_tools.make_arm(start_tool=scn.get("start_tool", ts["start_tool"]), world=scn.get("world"), toolset=args.toolset)
        if getattr(args, "detector", None) and hasattr(arm, "detector"):
            from so101_control.detector import make_detector
            arm.detector = make_detector(args.detector)
    else:
        arm = ts["arm"](start_tool=scn.get("start_tool", ts["start_tool"]), world=scn.get("world")) if ts["arm"] else None
    tools, rec = make_arm_tools(arm, meta={"graph": gname, "model": model, "scenario": scn["id"], "title": scn["title"],
                                      "input": scn["input"], "repeat": rep,
                                           "toolset": args.toolset, "start_tool": scn.get("start_tool"), "world_start": scn.get("world"),
                                           "rules": describe(scn)})
    t0, err, msgs = time.perf_counter(), None, []
    try:
        graph = builder(make_llm(model, scn, args), tools, system_prompt)
        st = graph.invoke({"messages": [HumanMessage(scn["input"])]}, {"recursion_limit": args.max_steps})
        msgs = st.get("messages", [])
    except Exception as e:                       # 반복 한도 초과, 서버 오류, 그래프 오류 등
        err = f"{type(e).__name__}: {e}"[:300]
    dt = time.perf_counter() - t0
    requested = requested_calls(msgs)
    # 채점은 '실제로 팔(ArmTools)까지 간 호출' 기준. 그래프가 막은 호출, 형식이 틀려 실행 안 된 호출은 빠짐
    calls = [{"name": c["name"], "args": c["args"], "result": c["result"]} for c in rec.calls]
    ctx = {"world": arm.world, "events": arm.events, "verdict": getattr(arm, "_verdict", None)} if arm else None
    sc = score(scn, calls, args.tol, ctx)
    bad = [c for c in requested if c.get("invalid")]
    if bad:
        sc["notes"].append(f"형식이 틀린 호출 {len(bad)}개")
    if err:
        sc["pass"] = False
        sc["notes"].append("실행 오류: " + err)
    final = next((m.content for m in reversed(msgs) if isinstance(m, AIMessage) and m.content), "")
    rec.meta.update({"requested": requested, "score": sc, "latency_s": round(dt, 2), "final": final, "expect": scn.get("expect")})
    path = os.path.join(args.out, f"{safe(gname)}__{safe(model)}", f"{scn['id']}_{rep}.json")
    rec.save(path)
    return sc, dt, path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", nargs="+", default=["mock"])
    ap.add_argument("--graph", nargs="+", help="비교할 그래프들. 흐름도(용접 후처리 기본) / 자동툴 / 기본 / 안전장치 / 검증(녹·도장 버전) / '이름=모듈:함수' / my_graphs 이름")
    ap.add_argument("--scenarios", help="시나리오 파일 (기본: --toolset 에 맞는 파일. weld = scenarios_weld.json, process = scenarios.json, erase = scenarios_erase.json)")
    ap.add_argument("--user-tools", action="store_true", help="llm_check/user_tools.py 의 내 도구도 LLM 에게 줌 (process 버전)")
    ap.add_argument("--detector", help="용접 공정 검출기: sim(정답, 기본) / sim_noisy(정답+노이즈) / yolo:best.pt / 모듈:함수 (so101_control/detector.py)")
    ap.add_argument("--toolset", choices=["weld", "process", "erase"], help="weld = 용접 후처리(슬래그·스패터·비드, 기본), process = 예전 녹 제거·도장, erase = 예전 펜 지우기")
    ap.add_argument("--only", nargs="*", help="시나리오 id 일부만 (예: S01 S04)")
    ap.add_argument("--repeat", type=int, default=1, help="같은 시나리오 반복 횟수 (temperature 0 이어도 흔들릴 수 있음)")
    ap.add_argument("--out", default="runs")
    ap.add_argument("--prompt", help="시스템 프롬프트 파일 (없으면 graph.SYSTEM_PROMPT)")
    ap.add_argument("--think", choices=["default", "on", "off"], default="off", help="qwen 류 생각 모드")
    ap.add_argument("--ollama-url", default="http://localhost:11434")
    ap.add_argument("--max-steps", type=int, default=80)   # 그래프 노드 수 한도 (검출이 많으면 단계를 여러 번 돎)
    ap.add_argument("--tol", type=float, default=None)
    ap.add_argument("--sim", action="store_true", help="시뮬레이터를 띄우고 결과가 나오는 대로 자동 재생")
    ap.add_argument("--port", type=int, default=8771, help="개발 시뮬레이터 포트 (로봇 연결 서버 8770 과 따로)")
    args = ap.parse_args()

    if not args.scenarios:
        args.scenarios = toolsets.get(args.toolset)["file"]
    spec = json.load(open(args.scenarios, encoding="utf-8"))
    args.toolset = args.toolset or spec.get("toolset", "erase")
    TS = toolsets.get(args.toolset)
    args.tol = args.tol if args.tol is not None else spec.get("tol", 2)
    scns = [s for s in spec["scenarios"] if not args.only or s["id"] in args.only]
    graphs = load_graphs(args.graph, default=TS["graph"])   # 용접 = 흐름도, 녹·도장 = 자동툴, 펜 지우기 = 기본
    system_prompt = open(args.prompt, encoding="utf-8").read() if args.prompt else TS["prompt"]
    os.makedirs(args.out, exist_ok=True)
    if args.sim:
        import sim_server
        sim_server.start(args.out, args.port)
        time.sleep(2)

    rows = []
    for gname, builder in graphs.items():
        for model in args.models:
            for scn in scns:
                for rep in range(1, args.repeat + 1):
                    sp = system_prompt if args.prompt else getattr(builder, "_prompt", None) or system_prompt
                    sc, dt, path = run_one(gname, builder, model, scn, rep, args, sp)
                    rows.append({"graph": gname, "model": model, "scenario": scn["id"], "title": scn["title"], "repeat": rep,
                                 "pass": sc["pass"], "matched": sc["matched"], "expected": sc["expected"],
                                 "n_calls": sc["n_calls"], "latency_s": round(dt, 2), "notes": " / ".join(sc["notes"]),
                                 "file": os.path.relpath(path, args.out)})
                    print(f"{gname:10s} {model:14s} {scn['id']} #{rep} {'통과' if sc['pass'] else '실패'}  {dt:6.1f}s  {' / '.join(sc['notes'])}")

    with open(os.path.join(args.out, "results.csv"), "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader(); w.writerows(rows)
    print("\n" + write_report(rows, scns, args))
    if args.sim:
        print("\n시뮬레이터에서 남은 결과를 재생하는 중이에요. 다 봤으면 Ctrl+C 로 끄세요.")
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            pass


def write_report(rows, scns, args):
    combos = list(dict.fromkeys((r["graph"], r["model"]) for r in rows))
    summary = []
    for g, m in combos:
        rs = [r for r in rows if r["graph"] == g and r["model"] == m]
        p, e = sum(r["pass"] for r in rs), sum(r["expected"] for r in rs) or 1
        lat = [r["latency_s"] for r in rs]
        summary.append((p / len(rs), g, m, p, len(rs), 100 * sum(r["matched"] for r in rs) / e, sum(lat) / len(lat), max(lat)))
    summary.sort(key=lambda x: (-x[0], x[6]))

    L = ["# 로컬 LLM 도구 호출 채점 결과", "",
         f"도구 버전 {args.toolset}, 시나리오 {len(scns)}개 × 반복 {args.repeat}회, 생각 모드 {args.think}. 점수 = 통과한 시나리오 수 / 전체 (높은 순)", "",
         "| 순위 | 그래프 | 모델 | 점수 | 통과율 | 기대 호출 맞춤 | 평균 지연(s) | 최대 지연(s) |",
         "|---|---|---|---|---|---|---|---|"]
    for i, (_, g, m, p, n, hit, avg, mx) in enumerate(summary, 1):
        L.append(f"| {i} | {g} | {m} | **{p}/{n}** | {100*p/n:.0f}% | {hit:.0f}% | {avg:.1f} | {mx:.1f} |")
    head = L[:]

    L += ["", "## 시나리오별 (통과 횟수 / 반복)", "",
          "| 그래프 · 모델 | " + " | ".join(s["id"] for s in scns) + " |", "|---|" + "---|" * len(scns)]
    for _, g, m, *_ in summary:
        cells = []
        for s in scns:
            rs = [r for r in rows if r["graph"] == g and r["model"] == m and r["scenario"] == s["id"]]
            p = sum(r["pass"] for r in rs)
            cells.append(("✓" if p == len(rs) else "✗" if p == 0 else "△") + (f" {p}/{len(rs)}" if args.repeat > 1 else ""))
        L.append(f"| {g} · {m} | " + " | ".join(cells) + " |")
    L += ["", " ".join(f"{s['id']} {s['title']}" for s in scns).replace(") ", ")  "), "",
          "## 실패한 경우", "", "| 그래프 · 모델 | 시나리오 | 이유 | 시뮬레이터 파일 |", "|---|---|---|---|"]
    for r in rows:
        if not r["pass"]:
            L.append(f"| {r['graph']} · {r['model']} | {r['scenario']} {r['title']} | {r['notes']} | {r['file']} |")
    open(os.path.join(args.out, "report.md"), "w", encoding="utf-8").write("\n".join(L) + "\n")
    return "\n".join(head)


if __name__ == "__main__":
    main()
