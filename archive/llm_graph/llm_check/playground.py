"""시뮬레이터 '그래프 실험' 탭의 서버 쪽.

sim_server.py 가 /api/... 요청을 여기로 넘깁니다. 브라우저에서 고친 그래프 코드를
  ① 그때그때 컴파일해서 노드·간선(Mermaid)을 돌려주고
  ② 고른 모델·시나리오로 실행해서, 실행 중에는 지금 어느 노드에 있는지, 끝나면 시뮬레이터 재생 파일을 돌려줍니다.

그래프 코드 약속 (bench.py --graph 와 같음):
    def build(llm, tools, system_prompt): ...  return graph.compile()
  - PROMPT = "..." 를 두면 그 시스템 프롬프트로 실행 (없으면 공정 버전 기본 프롬프트)
  - StateGraph, START, END, ToolNode, tools_condition, 메시지 클래스, graph.py·example_graphs.py 안의 것은 import 없이 바로 씀
"""
from __future__ import annotations
import inspect, json, os, sys, threading, time, traceback, types, urllib.request, uuid

HERE = os.path.dirname(os.path.abspath(__file__))
for p in (HERE, os.path.dirname(HERE)):
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../..", "backend", "supervisor", "nodes", "control", "robot"))   # 로봇 구동·연결 코드 (control 노드 안)
    if p not in sys.path:
        sys.path.insert(0, p)

import toolsets
TOOLSET = os.environ.get("SO101_TOOLSET", toolsets.DEFAULT)      # weld(용접 후처리, 기본) / process(예전 녹·도장)
TS = toolsets.get(TOOLSET)
SCN_FILE = TS["file"]
OUT_DIR = os.path.join(os.getcwd(), "runs_playground")
OLLAMA = os.environ.get("OLLAMA_URL", "http://localhost:11434")

PRELUDE = """from typing import Annotated, TypedDict
import json, uuid
from langchain_core.messages import AnyMessage, AIMessage, HumanMessage, SystemMessage, ToolMessage
from langgraph.graph import StateGraph, START, END
from langgraph.graph.message import add_messages
from langgraph.prebuilt import ToolNode, tools_condition
from graph import *
from example_graphs import *
from example_graphs import _area, _inside, _box, _insp_args, _area_status
from weld_graphs import *
"""


def _templates():
    import graph, example_graphs as eg
    head = ("# build(llm, tools, system_prompt) 가 compile 된 그래프를 돌려주면 됩니다.\n"
            "# 노드·간선을 고치면 오른쪽 그림이 바로 바뀌고, '실행'을 누르면 고른 모델로 돌려 3D 팔이 따라 움직여요.\n"
            "# StateGraph, START, END, ToolNode, tools_condition, 메시지 클래스, graph.py·example_graphs.py 안의 것은 import 없이 씁니다.\n"
            "# PROMPT = \"...\" 를 두면 그 시스템 프롬프트로 실행해요.\n\n")
    src = lambda f: inspect.getsource(f)
    if TOOLSET == "weld":
        import weld_graphs as wg
        return {
            "흐름도 (공정 흐름도 그대로)": head + src(wg.flow) + "\n\nbuild = flow\n",
            "자동툴 (툴 자동 교체)": head + "PROMPT = WELD_AUTO_PROMPT\n\n" + src(eg.auto_tool) + "\n\nbuild = auto_tool\n",
            "기본 (supervisor ⇄ tools)": head + "PROMPT = WELD_PROMPT   # LLM 이 select_tool 로 툴까지 직접 고름\n\n" + src(graph.build_graph) + "\n\nbuild = build_graph\n",
            "안전장치 (확인 안 된 영역 차단)": head + "PROMPT = WELD_PROMPT\n\n" + src(eg.guarded) + "\n\nbuild = guarded\n",
            "빈 예시 (노드 직접 추가)": head + EXAMPLE_CUSTOM.replace("PROMPT = AUTO_TOOL_PROMPT", "PROMPT = WELD_AUTO_PROMPT").replace("JOB_TOOL.get(", "job_tools(by_name).get("),
        }
    return {
        "검증 (자동툴 + 검증 단계)": head + src(eg.verified) + "\n\nbuild = verified\n",
        "자동툴 (툴 자동 교체)": head + src(eg.auto_tool) + "\n\nbuild = auto_tool\n",
        "기본 (supervisor ⇄ tools)": head + "PROMPT = PROCESS_PROMPT   # LLM 이 select_tool 로 툴까지 직접 고름\n\n" + src(graph.build_graph) + "\n\nbuild = build_graph\n",
        "안전장치 (확인 안 된 영역 차단)": head + "PROMPT = PROCESS_PROMPT\n\n" + src(eg.guarded) + "\n\nbuild = guarded\n",
        "빈 예시 (노드 직접 추가)": head + EXAMPLE_CUSTOM,
    }


EXAMPLE_CUSTOM = '''PROMPT = AUTO_TOOL_PROMPT


class S(TypedDict):
    messages: Annotated[list[AnyMessage], add_messages]


def build(llm, tools, system_prompt):
    by_name = {t.name: t for t in tools}
    llm_t = llm.bind_tools([t for t in tools if t.name != "select_tool"])

    def supervisor(state: S):
        return {"messages": [llm_t.invoke([SystemMessage(system_prompt)] + state["messages"])]}

    def tools_node(state: S):            # 작업 호출 앞에 툴을 자동으로 바꿔 끼우는 간단한 버전
        out = []
        for tc in state["messages"][-1].tool_calls:
            need = JOB_TOOL.get(tc["name"])
            if need:
                by_name["select_tool"].invoke({"tool": need})
            res = by_name[tc["name"]].invoke(tc.get("args") or {}) if tc["name"] in by_name else '{"ok": false}'
            out.append(ToolMessage(res, tool_call_id=tc["id"], name=tc["name"]))
        return {"messages": out}

    def finish(state: S):                # 끝나면 항상 home (새 노드 예시)
        by_name["home"].invoke({})
        return {}

    g = StateGraph(S)
    g.add_node("supervisor", supervisor)
    g.add_node("tools", tools_node)
    g.add_node("finish", finish)
    g.add_edge(START, "supervisor")
    g.add_conditional_edges("supervisor", tools_condition, {"tools": "tools", END: "finish"})
    g.add_edge("tools", "supervisor")
    g.add_edge("finish", END)
    return g.compile()
'''


def _scenarios():
    d = json.load(open(SCN_FILE, encoding="utf-8"))
    if TOOLSET == "weld":                 # 태블릿에서 사람이 그려 넣은 장면 (T01…) 도 시나리오로
        d["scenarios"] = d["scenarios"] + _tablet_scenes()
    return d


# ---- 실제 태블릿 화면 (sim_local/tablet_weld.html): 시뮬레이터가 지금 시나리오·표면을 알려 주면 태블릿이 받아 그림 ----
TABLET = {"ver": 0, "scenario": None, "title": "", "surface": None, "tool": None, "t": 0}
SCENE_FILE = os.path.join(HERE, "scenarios_tablet.json")
SCENE_DEF = {"slag": {"cover": 0.5}, "spatter": {"count": 6, "fused": 1}, "excess_weld": {"height": 1.2}, "marking": {}}


def _tablet_scenes():
    try:
        return json.load(open(SCENE_FILE, encoding="utf-8"))
    except Exception:
        return []


def _surface_of(scn):
    import custom_tools
    arm = custom_tools.make_arm(start_tool=scn.get("start_tool"), world=scn.get("world"), user={}, toolset=TOOLSET)
    return arm.surface() if hasattr(arm, "surface") else None


def _photo_of(scn):
    """시나리오 사진 (sim_local 기준 경로, 예: scenes/weld_cross.jpg). 태블릿이 작업 영역 배경으로 깔아 줌"""
    p = (scn or {}).get("photo")
    return p.get("file") if isinstance(p, dict) else p


def tablet_state(body=None, q=None) -> dict:
    """POST(시뮬레이터): {scenario, surface?, tool?} 저장 · GET(태블릿): 지금 상태, ?scenario=W01 이면 그 시나리오의 처음 표면"""
    scns = _scenarios()["scenarios"]
    if body is not None:
        sid = body.get("scenario")
        scn = next((x for x in scns if x["id"] == sid), None)
        surf = body.get("surface") or (_surface_of(scn) if scn else None)
        TABLET.update(ver=TABLET["ver"] + 1, scenario=sid, title=scn["title"] if scn else "", surface=surf, photo=_photo_of(scn),
                      tool=body.get("tool") or TABLET["tool"], t=time.time())
        if sid and sid == HULL["sid"]:
            HULL["result"] = _hull_result()          # 외판 칸 결과는 그 장면일 때 계산해 둠 (다른 장면으로 바뀌어도 남음)
        return {"ok": True, "ver": TABLET["ver"]}
    sid = (q or {}).get("scenario")
    if sid:
        scn = next((x for x in scns if x["id"] == sid), None)
        if not scn:
            return {"ok": False, "error": f"없는 시나리오: {sid}"}
        return {"ok": True, "ver": -1, "scenario": sid, "title": scn["title"], "surface": _surface_of(scn), "tool": scn.get("start_tool"), "photo": _photo_of(scn)}
    return {"ok": True, **TABLET}


def tablet_scene_save(body: dict) -> dict:
    """태블릿에서 그린 영역들 → 새 시나리오 (검출기가 없어도 사람이 '검출 결과'를 만들어 시험)"""
    from so101_control.detector import SimDetector
    regs = [{**r, "kind": "excess_weld" if r.get("kind") == "bead" else r.get("kind")} for r in body.get("regions") or []]   # 예전 이름 bead
    regs = [r for r in regs if r.get("kind") in SCENE_DEF and len(r.get("bbox_mm") or []) == 4]
    if not regs:
        return {"ok": False, "error": "영역이 없어요. 슬래그·스패터·비드·마킹 중 하나를 골라 상자를 그려 주세요."}
    world = []
    for i, r in enumerate(regs, 1):
        x0, y0, x1, y1 = r["bbox_mm"]
        w = {"id": i, "kind": r["kind"], "bbox_mm": [round(min(x0, x1), 1), round(min(y0, y1), 1), round(max(x0, x1), 1), round(max(y0, y1), 1)],
             "conf": float(r.get("conf", 0.9))}
        for k, v in SCENE_DEF[r["kind"]].items():
            w[k] = type(v)(r.get(k, v))
        world.append(w)
    scenes = _tablet_scenes()
    used = {x["id"] for x in scenes}
    sid = next(f"T{n:02d}" for n in range(1, 1000) if f"T{n:02d}" not in used)
    import custom_tools
    arm = custom_tools.make_arm(world=world, user={}, toolset=TOOLSET)
    dets = SimDetector().detect(arm.world)
    work = [w["id"] for w in world if w["kind"] != "marking"]
    checks = [{"type": "ok", "region": i} for i in work] + [{"type": "checked", "region": i} for i in work]
    checks += [{"type": "untouched", "region": w["id"]} for w in world if w["kind"] == "marking"]
    checks += [{"type": "flow_order"}, {"type": "no_overgrind"}, {"type": "ends_with", "name": "home"}]
    name = (body.get("name") or "").strip()[:40] or f"태블릿에서 그린 장면 ({len(work)}곳)"
    photo = body.get("photo_name")
    data = body.get("photo_data") or ""                       # 외판 칸(hull-tile-v1)의 헤드 카메라 사진: data:image/...;base64,
    if data.startswith("data:image/") and "," in data:
        import base64, re
        ext = "png" if data.startswith("data:image/png") else "jpg"
        fn = re.sub(r"[^A-Za-z0-9_-]", "_", os.path.splitext(photo or sid)[0])[:60] + "." + ext
        d = os.path.join(HERE, "..", "sim_local", "scenes")
        os.makedirs(d, exist_ok=True)
        open(os.path.join(d, fn), "wb").write(base64.b64decode(data.split(",", 1)[1]))
        photo = "scenes/" + fn
    scn = {"id": sid, "title": name, "start_tool": body.get("start_tool") or "needle_scaler", "world": world,
           "input": "검출 결과: " + json.dumps(dets, ensure_ascii=False) + "\n용접부 후처리 공정을 진행해 줘.",
           "expect": [], "forbid": ["stop"], "allow_any": True, "checks": checks, "source": "hull" if body.get("hull") else "tablet", "photo": photo}
    if body.get("hull"):
        scn["hull"] = body["hull"]
    scenes.append(scn)
    json.dump(scenes, open(SCENE_FILE, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    return {"ok": True, "id": sid, "title": name, "n": len(world)}


HULL = {"ver": 0, "tile": None, "sid": None, "t": 0, "result": None}   # 작업 환경 시뮬레이터(/hull/)가 지금 보낸 외판 칸


def hull_tile(body: dict) -> dict:
    """작업 환경 시뮬레이터 → hull-tile-v1 을 받아 시나리오(T..)로 만들고 태블릿·SO-101 시뮬레이터의 지금 장면으로 바꿈. 같은 칸을 다시 보내면 예전 장면은 지움"""
    if not body or body.get("format") != "hull-tile-v1" or not isinstance(body.get("regions"), list):
        return {"ok": False, "error": "hull-tile-v1 형식이 아니에요"}
    tile = (body.get("tile") or {}).get("id") or "tile"
    for x in _tablet_scenes():
        if (x.get("hull") or {}).get("id") == tile:
            tablet_scene_delete({"id": x["id"]})
    r = tablet_scene_save({"regions": body["regions"], "name": (body.get("name") or "외판 " + tile)[:40],
                           "photo_name": body.get("photo_name") or f"hull_{tile}.jpg", "photo_data": body.get("photo"), "hull": body.get("tile") or {"id": tile}})
    if not r.get("ok"):
        return r
    HULL.update(ver=HULL["ver"] + 1, tile=tile, sid=r["id"], t=time.time(), result=None)
    tablet_state({"scenario": r["id"]})
    return {**r, "tile": tile, "ver": HULL["ver"]}


HULL_TOOL = {"slag": "needle_scaler", "spatter": "scraper", "excess_weld": "disc_grinder"}


def hull_state(body=None, q=None) -> dict:
    """지금 외판 칸과 그 칸의 마지막 결과(hull-result-v1). 작업 환경 시뮬레이터가 2초마다 읽어 칸 색을 바꿈"""
    return {"ok": True, **HULL}


def _hull_result():
    if HULL["sid"] and TABLET.get("scenario") == HULL["sid"] and TABLET.get("surface"):
        res = [{"id": f"R{i}", "kind": "bead" if d.get("kind") == "excess_weld" else d.get("kind"), "bbox_mm": d.get("bbox"),
                "pass": bool(d.get("pass")), "held": bool(d.get("held")), "tool": HULL_TOOL.get(d.get("kind")), "passes": d.get("passes")}
               for i, d in TABLET["surface"].items() if d.get("kind") != "marking"]
        return {"format": "hull-result-v1", "tile": HULL["tile"], "finished": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(TABLET.get("t") or time.time())), "results": res}
    return None


def tablet_scene_delete(body: dict) -> dict:
    scenes = [x for x in _tablet_scenes() if x["id"] != body.get("id")]
    json.dump(scenes, open(SCENE_FILE, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    return {"ok": True}


def _load(code: str):
    """코드를 실행해 (build, prompt) 를 돌려줌. 오류는 사용자 코드 줄 번호와 함께 ValueError 로."""
    mod = types.ModuleType("pg_graph")         # TypedDict 상태의 타입 힌트를 LangGraph 가 찾을 수 있게 모듈로 등록
    sys.modules["pg_graph"] = mod
    ns = mod.__dict__
    exec(compile(PRELUDE, "<prelude>", "exec"), ns)
    try:
        exec(compile(code, "<graph>", "exec"), ns)
    except SyntaxError as e:
        raise ValueError(json.dumps({"error": f"문법 오류: {e.msg}", "line": e.lineno}, ensure_ascii=False))
    except Exception as e:
        raise ValueError(json.dumps({"error": f"{type(e).__name__}: {e}", "line": _user_line(e)}, ensure_ascii=False))
    build = ns.get("build")
    if not callable(build):
        raise ValueError(json.dumps({"error": "build(llm, tools, system_prompt) 함수가 없어요. 마지막에 build = ... 로 이어 주세요.", "line": None},
                                    ensure_ascii=False))
    return build, ns.get("PROMPT") or TS["prompt"]


def _user_line(e):
    for fr in reversed(traceback.extract_tb(e.__traceback__)):
        if fr.filename == "<graph>":
            return fr.lineno
    return None


def _tools(scn, meta=None, detector=None):
    from arm_tools_lc import make_arm_tools
    import custom_tools
    try:
        user = custom_tools.load()          # 내 도구 (user_tools.py). 고장 나 있으면 기본 도구만
    except custom_tools.ToolCodeError:
        user = {}
    arm = custom_tools.make_arm(start_tool=scn.get("start_tool", TS["start_tool"]), world=scn.get("world"), user=user, toolset=TOOLSET)
    if detector and hasattr(arm, "detector"):          # 그래프 실험 탭의 '검출기' 칸 (YOLO 없이 시험: 정답 / 정답+노이즈)
        from so101_control.detector import make_detector
        arm.detector = make_detector(detector)
    tools, rec = make_arm_tools(arm, meta=meta)
    return arm, tools, rec


def _node_lines(g) -> dict:
    """노드 이름 → 그 노드 함수가 그래프 코드에서 정의된 줄. 그림에서 노드를 누르면 편집기가 그 줄로 감."""
    out = {}
    for n, spec in (getattr(getattr(g, "builder", None), "nodes", None) or {}).items():
        try:
            r = spec.runnable
            f = getattr(r, "func", None) or getattr(r, "afunc", None) or r
            while hasattr(f, "func") and not hasattr(f, "__code__"):     # functools.partial 등
                f = f.func
            co = getattr(inspect.unwrap(f), "__code__", None)
            if co and co.co_filename == "<graph>":
                out[n] = co.co_firstlineno
        except Exception:
            pass
    return out


def compile_graph(code: str) -> dict:
    """코드 → 노드·간선. LLM 은 가짜(mock)로 넣고 compile 만 함."""
    from mock_llm import make_mock
    try:
        build, _ = _load(code)
        scn = _scenarios()["scenarios"][0]
        _, tools, _ = _tools(scn)
        try:
            g = build(make_mock("mock", scn), tools, "")
        except Exception as e:
            return {"ok": False, "error": f"build 실행 중 오류 · {type(e).__name__}: {e}", "line": _user_line(e)}
        if not hasattr(g, "get_graph"):
            return {"ok": False, "error": "build 가 compile 된 그래프를 돌려주지 않았어요 (return g.compile())", "line": None}
        dg = g.get_graph()
        nodes = [n for n in dg.nodes]
        edges = [{"from": e.source, "to": e.target, "cond": bool(e.conditional), "label": e.data if isinstance(e.data, str) else None}
                 for e in dg.edges]
        return {"ok": True, "mermaid": dg.draw_mermaid(), "nodes": nodes, "edges": edges, "lines": _node_lines(g)}
    except ValueError as e:
        return {"ok": False, **json.loads(str(e))}
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}", "line": _user_line(e)}


def models() -> dict:
    names = []
    try:
        with urllib.request.urlopen(OLLAMA + "/api/tags", timeout=3) as r:
            names = sorted(m["name"] for m in json.load(r).get("models", []))
        err = None
    except Exception as e:
        err = f"Ollama 에 연결되지 않아요 ({OLLAMA}): {e}"
    return {"models": names + ["mock", "mock-bad"], "error": err}


def scenarios() -> dict:
    from score import describe
    return {"scenarios": [{"id": s["id"], "title": s["title"], "input": s["input"], "world": s.get("world") or [],
                           "start_tool": s.get("start_tool"), "rules": describe(s), "forbid": s.get("forbid") or [], "photo": _photo_of(s)}
                          for s in _scenarios()["scenarios"]]}


TOOL_NEEDS = TS["job_tool"]
NO_MOVE = TS["no_move"]


def tool_specs() -> dict:
    """LLM 에게 주는 파이썬 도구 목록 (so101_control/weld_tools.py WELD_TOOL_SPECS 를 그대로 읽음)"""
    PROCESS_TOOL_SPECS, TOOLS = TS["specs"], TS["tools"]
    import custom_tools
    try:
        user, uerr = custom_tools.load(), None
    except custom_tools.ToolCodeError as e:
        user, uerr = {}, {"error": str(e), "line": e.line}
    out = []
    for s in PROCESS_TOOL_SPECS + [sp for _, sp in user.values()]:
        sch = s.get("input_schema", {})
        req = set(sch.get("required", []))
        params = [{"name": k, "type": v.get("type", ""), "enum": v.get("enum"), "desc": v.get("description", ""), "required": k in req}
                  for k, v in sch.get("properties", {}).items()]
        out.append({"name": s["name"], "description": s["description"], "params": params, "user": bool(s.get("user")),
                    "needs": s.get("needs") or TOOL_NEEDS.get(s["name"]), "moves": s["name"] not in NO_MOVE})
    return {"tools": out, "tool_names": TOOLS, "user_error": uerr,
            "source": ("so101_control/weld_tools.py · WELD_TOOL_SPECS" if TOOLSET == "weld" else "so101_control/process_tools.py · PROCESS_TOOL_SPECS") + " + llm_check/user_tools.py",
            "toolset": TOOLSET}


def user_tools_get() -> dict:
    import custom_tools
    code = open(custom_tools.USER_FILE, encoding="utf-8").read() if os.path.exists(custom_tools.USER_FILE) else ""
    return {"code": code, "example": custom_tools.EXAMPLE.strip(), "path": custom_tools.USER_FILE}


def user_tools_save(body: dict) -> dict:
    """내 도구 코드를 확인(실행해서 @tool 함수 읽기)한 뒤 user_tools.py 에 저장"""
    import custom_tools
    code = body.get("code", "")
    try:
        user = custom_tools.load(code)
    except custom_tools.ToolCodeError as e:
        return {"ok": False, "error": str(e), "line": e.line}
    with open(custom_tools.USER_FILE, "w", encoding="utf-8") as f:
        f.write(code)
    return {"ok": True, "names": list(user), "path": custom_tools.USER_FILE}


def tool_run(body: dict) -> dict:
    """도구 하나를 바로 실행 (시나리오 표면 + 지금 장착 툴에서 시작). 결과는 재생 파일 형식."""
    try:
        from score import describe
        spec = _scenarios()
        scn = next((s for s in spec["scenarios"] if s["id"] == body.get("scenario")), spec["scenarios"][0])
        scn = {**scn, "start_tool": body.get("tool") or scn.get("start_tool")}
        meta = {"graph": "도구 직접 실행", "model": "-", "scenario": scn["id"], "title": scn["title"], "toolset": TOOLSET,
                "start_tool": scn["start_tool"], "world_start": scn.get("world"), "input": f'{body.get("name")}({json.dumps(body.get("args") or {}, ensure_ascii=False)})'}
        arm, tools, rec = _tools(scn, meta, body.get("detector"))
        r = rec.call(body.get("name", ""), body.get("args") or {})
        return {"ok": True, "result": json.loads(json.dumps(rec.to_json(), ensure_ascii=False, default=str)), "call": json.loads(json.dumps(r, default=str))}
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}


def templates() -> dict:
    return {"templates": _templates()}


# ---- 내 그래프 저장·불러오기: llm_check/my_graphs/이름.py ----
# 저장 파일 = PRELUDE(import 들) + 표시 줄 + 편집기 코드. 그래서 bench.py 에서 바로 import 됨:
#   python llm_check/bench.py --graph 이름                 (my_graphs/이름.py 의 build)
#   python llm_check/bench.py --graph 별명=my_graphs.이름:build
GRAPH_DIR = os.path.join(HERE, "my_graphs")
GRAPH_MARK = "# ==== 그래프 코드 (시뮬레이터 '그래프 실험'에서 저장 · 이 줄 위는 자동으로 붙는 import) ===="


def _graph_path(name: str):
    import re
    name = (name or "").strip()
    if not re.fullmatch(r"[^\W\d]\w{0,40}", name):
        raise ValueError("이름은 글자로 시작하고 글자·숫자·_ 만 쓸 수 있어요 (띄어쓰기·- 안 됨, 40자까지). 예: 내그래프, retry_v2")
    return name, os.path.join(GRAPH_DIR, name + ".py")


def graphs_list() -> dict:
    os.makedirs(GRAPH_DIR, exist_ok=True)
    out = [{"name": f[:-3], "mtime": os.path.getmtime(os.path.join(GRAPH_DIR, f))} for f in os.listdir(GRAPH_DIR)
           if f.endswith(".py") and not f.startswith("_")]
    return {"graphs": sorted(out, key=lambda g: -g["mtime"]), "dir": GRAPH_DIR}


def graph_get(name: str) -> dict:
    try:
        name, path = _graph_path(name)
    except ValueError as e:
        return {"ok": False, "error": str(e)}
    if not os.path.exists(path):
        return {"ok": False, "error": f"{name} 그래프가 없어요."}
    txt = open(path, encoding="utf-8").read()
    code = txt.split(GRAPH_MARK, 1)[1].lstrip("\n") if GRAPH_MARK in txt else txt
    return {"ok": True, "name": name, "code": code, "path": path}


def graph_save(body: dict) -> dict:
    try:
        name, path = _graph_path(body.get("name"))
    except ValueError as e:
        return {"ok": False, "error": str(e)}
    if os.path.exists(path) and not body.get("overwrite"):
        return {"ok": False, "exists": True, "error": f"{name} 이(가) 이미 있어요."}
    code = body.get("code", "")
    chk = compile_graph(code)                       # 깨진 코드도 저장은 하되, 알려 줌
    os.makedirs(GRAPH_DIR, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(PRELUDE.rstrip() + "\n\n" + GRAPH_MARK + "\n" + code.rstrip() + "\n")
    return {"ok": True, "name": name, "path": path, "compiles": bool(chk.get("ok")), "compile_error": None if chk.get("ok") else chk.get("error"),
            "bench": f"python llm_check/bench.py --graph {name}"}


def graph_delete(body: dict) -> dict:
    try:
        name, path = _graph_path(body.get("name"))
    except ValueError as e:
        return {"ok": False, "error": str(e)}
    if os.path.exists(path):
        os.remove(path)
    return {"ok": True, "name": name}


# ---- 실행 (백그라운드 스레드, 브라우저는 /api/run?id= 로 진행 상황을 봄) ----
RUNS: dict[str, dict] = {}
STALE_S = 180          # 이보다 오래 돈 실행은 새 실행이 오면 버림
LOCK = threading.Lock()


def start_run(body: dict) -> dict:
    for oid, r in RUNS.items():
        if r["state"] != "running":
            continue
        age = time.time() - r["t0"]
        if body.get("force") or age > STALE_S:      # 오래 걸리는(모델 응답 대기 등) 앞 실행은 버리고 새로 시작
            r.update(state="error", error=f"새 실행이 시작돼서 중단했어요 ({age:.0f}초 실행 중이었음)", current=None)
            continue
        return {"ok": False, "busy": oid, "elapsed": round(age, 1), "model": r.get("model"),
                "error": f"앞 실행({r.get('model')} · {age:.0f}초째)이 아직 돌고 있어요. 그 진행을 이어서 보여 줘요. 다시 누르면 앞 실행을 멈추고 새로 시작해요."}
    rid = uuid.uuid4().hex[:10]
    RUNS[rid] = {"state": "running", "visits": [], "current": None, "state_view": None, "n_calls": 0, "t0": time.time(), "rec": None,
                 "model": body.get("model") or "mock"}
    threading.Thread(target=_run, args=(rid, body), daemon=True).start()
    return {"ok": True, "id": rid}


def stop_run(body: dict) -> dict:
    """정지 버튼: 그 실행(id 없으면 돌고 있는 실행 전부)을 멈춤. 스레드는 다음 노드 경계에서 끝나고 결과는 저장하지 않음."""
    rid = (body or {}).get("id")
    stopped = []
    for oid, r in RUNS.items():
        if r["state"] == "running" and (not rid or oid == rid):
            r.update(state="stopped", error=f"정지 버튼으로 멈췄어요 ({time.time() - r['t0']:.0f}초 실행 중이었음)", current=None)
            stopped.append(oid)
    return {"ok": True, "stopped": stopped}


def run_status(rid: str) -> dict:
    r = RUNS.get(rid)
    if not r:
        return {"ok": False, "error": "없는 실행"}
    out = {k: v for k, v in r.items() if k != "rec"}
    calls = r["rec"].calls if r.get("rec") else []
    out["n_calls"] = len(calls)
    out["calls"] = [_call_view(c) for c in list(calls)]       # 시나리오 카드·태블릿 표면을 실행 중에도 갱신
    out["elapsed"] = round(time.time() - r["t0"], 1)
    return {"ok": True, **out}


def _call_view(c):
    r = c.get("result") or {}
    v = {"name": c.get("name"), "args": c.get("args") or {}, "ok": bool(c.get("ok"))}
    for k in ("surface", "tool", "verdict", "pass", "error", "warning", "changed", "detail", "auto_tool_change"):
        if k in r:
            v[k] = r[k]
    return v


def _state_view(chunk):
    """그래프 상태를 브라우저에 보여 줄 만큼만 줄임 (messages 는 종류·내용 앞부분·도구 호출 이름)"""
    if not isinstance(chunk, dict):
        return {"value": str(chunk)[:500]}
    out = {}
    for k, v in chunk.items():
        if k == "messages":
            out[k] = [{"type": type(m).__name__.replace("Message", ""),
                       **({"content": str(m.content)[:160]} if getattr(m, "content", "") else {}),
                       **({"tool_calls": [tc["name"] for tc in m.tool_calls]} if getattr(m, "tool_calls", None) else {}),
                       **({"name": m.name} if type(m).__name__ == "ToolMessage" and getattr(m, "name", None) else {})} for m in v]
        else:
            try:
                txt = json.dumps(v, ensure_ascii=False, default=str)
                out[k] = v if len(txt) <= 1500 else txt[:1500] + " …"
            except Exception:
                out[k] = str(v)[:1500]
    return out


def _run(rid, body):
    st = RUNS[rid]
    try:
        from langchain_core.messages import AIMessage, HumanMessage
        from bench import make_llm, requested_calls, safe
        from score import score, describe
        spec = _scenarios()
        scn = next(s for s in spec["scenarios"] if s["id"] == body.get("scenario"))
        text = body.get("input") or scn["input"]
        model = body.get("model") or "mock"
        build, prompt = _load(body.get("code", ""))
        meta = {"graph": body.get("graph_name") or "실험", "model": model, "scenario": scn["id"], "title": scn["title"],
                "input": text, "repeat": 1, "toolset": TOOLSET, "start_tool": scn.get("start_tool"),
                "world_start": scn.get("world"), "rules": describe(scn), "playground": True,
                "edited_input": text != scn["input"]}
        meta["detector"] = body.get("detector") or "sim"
        arm, tools, rec = _tools(scn, meta, body.get("detector"))
        st["rec"] = rec
        args = types.SimpleNamespace(think=body.get("think", "off"), ollama_url=OLLAMA)
        llm = make_llm(model, scn, args)
        graph = build(llm, tools, prompt)
        msgs, err, t0, n0 = [], None, time.perf_counter(), 0
        try:
            for mode, chunk in graph.stream({"messages": [HumanMessage(text)]}, {"recursion_limit": int(body.get("max_steps", 80))},
                                            stream_mode=["tasks", "values"]):
                if st["state"] != "running":       # 새 실행 때문에 버려짐 → 더 진행하지 않음
                    return
                if mode == "tasks":                # 노드 시작 → 지금 실행 중, 끝 → 지나간 노드
                    name = chunk.get("name", "")
                    if name.startswith("__"):
                        continue
                    if "result" in chunk or "error" in chunk:
                        st["visits"].append(name)
                        st["current"] = None
                        for c in rec.calls[n0:]:       # 이 노드가 부른 팔 도구 → 재생할 때 그래프에서 이 노드를 켬
                            c.setdefault("node", name)
                    else:
                        st["current"] = name
                        n0 = len(rec.calls)
                elif mode == "values":
                    msgs = chunk.get("messages", msgs) if isinstance(chunk, dict) else msgs
                    st["state_view"] = _state_view(chunk)
        except Exception as e:
            err = f"{type(e).__name__}: {e}"[:300]
        dt = time.perf_counter() - t0
        requested = requested_calls(msgs)
        calls = [{"name": c["name"], "args": c["args"], "result": c["result"]} for c in rec.calls]
        sc = score(scn, calls, spec.get("tol", 2), {"world": arm.world, "events": arm.events, "verdict": getattr(arm, "_verdict", None)})
        bad = [c for c in requested if c.get("invalid")]
        if bad:
            sc["notes"].append(f"형식이 틀린 호출 {len(bad)}개")
        if err:
            sc["pass"] = False
            sc["notes"].append("실행 오류: " + err)
        if meta["edited_input"]:
            sc["notes"].append("지시문을 고쳐서 돌린 결과라 채점은 참고용")
        final = next((m.content for m in reversed(msgs) if isinstance(m, AIMessage) and m.content), "")
        rec.meta.update({"requested": requested, "score": sc, "latency_s": round(dt, 2), "final": final,
                         "expect": scn.get("expect"), "visits": st["visits"]})
        path = os.path.join(OUT_DIR, f"{time.strftime('%Y%m%d_%H%M%S')}__{safe(model)}__{scn['id']}.json")
        if st["state"] != "running":
            return
        rec.save(path)
        st.update(current=None, state="done", result=json.load(open(path, encoding="utf-8")), path=path)
    except ValueError as e:
        if st["state"] != "running":
            return
        try:
            st.update(state="error", **json.loads(str(e)))
        except Exception:
            st.update(state="error", error=str(e))
    except Exception as e:
        if st["state"] != "running":
            return
        st.update(state="error", error=f"{type(e).__name__}: {e}", line=_user_line(e))
