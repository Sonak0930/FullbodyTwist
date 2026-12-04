"""그래프 비교 예시: bench.py --graph 기본 안전장치=example_graphs:guarded

guarded = 기본 그래프 + '안전장치' 노드. LLM 이 지우기를 요청해도, 같은 영역을 check_reachable 로
확인해서 ok 가 나온 적이 없으면 팔에 보내지 않고 거절 메시지를 LLM 에 돌려줍니다.
LLM 이 규칙을 자주 빼먹을 때, 그래프 구조로 막으면 점수가 얼마나 달라지는지 보는 용도입니다.
재홍 님 그래프도 이 모양 (llm, tools, system_prompt) → compile 된 그래프 로 만들면 그대로 비교됩니다.
"""
from __future__ import annotations
import json
from langchain_core.messages import AIMessage, SystemMessage, ToolMessage
from langgraph.graph import StateGraph, START, END
from langgraph.prebuilt import tools_condition
from graph import State, SYSTEM_PROMPT


def _area(name, a):
    u = a.get("units", "mm")
    if name in ("erase_spot", "grind_spot"):
        cx, cy, r = float(a["cx"]), float(a["cy"]), float(a.get("r", 5))
        return (cx - r, cy - r, cx + r, cy + r, u)
    return (float(a["x0"]), float(a["y0"]), float(a["x1"]), float(a["y1"]), u)


def _inside(a, b, tol=2.0):
    return a[4] == b[4] and a[0] >= b[0] - tol and a[1] >= b[1] - tol and a[2] <= b[2] + tol and a[3] <= b[3] + tol


def guarded(llm, tools, system_prompt: str = SYSTEM_PROMPT):
    llm_t = llm.bind_tools(tools)
    by_name = {t.name: t for t in tools}

    def supervisor(state: State):
        return {"messages": [llm_t.invoke([SystemMessage(system_prompt)] + state["messages"])]}

    def guard_and_run(state: State):
        # 지금까지 확인(ok) 된 영역
        asked, checked = {}, []
        for m in state["messages"]:
            if isinstance(m, AIMessage):
                for tc in m.tool_calls or []:
                    asked[tc["id"]] = tc
            elif isinstance(m, ToolMessage) and asked.get(m.tool_call_id, {}).get("name") == "check_reachable":
                try:
                    if json.loads(m.content).get("ok"):
                        checked.append(_area("check_reachable", asked[m.tool_call_id]["args"]))
                except Exception:
                    pass
        out = []
        for tc in state["messages"][-1].tool_calls:
            name, args = tc["name"], tc.get("args") or {}
            if name in ("erase_region", "erase_spot", "grind_region", "grind_spot", "spray_region", "chip_slag", "scrape_spatter", "grind_bead"):
                try:
                    ok = any(_inside(_area(name, args), c) for c in checked)
                except (KeyError, TypeError, ValueError):
                    ok = False
                if not ok:
                    out.append(ToolMessage(json.dumps({"ok": False, "error": "안전장치: 이 영역을 check_reachable 로 먼저 확인해야 합니다. 팔은 움직이지 않았습니다."},
                                                      ensure_ascii=False), tool_call_id=tc["id"], name=name))
                    continue
            try:
                res = by_name[name].invoke(args) if name in by_name else json.dumps({"ok": False, "error": f"없는 도구: {name}"})
            except Exception as e:
                res = json.dumps({"ok": False, "error": f"인자 오류: {e}"}, ensure_ascii=False)
            out.append(ToolMessage(res, tool_call_id=tc["id"], name=name))
            if name == "check_reachable":     # 같은 턴 안에서 확인 → 지우기가 이어져도 통과되게
                try:
                    if json.loads(res).get("ok"):
                        checked.append(_area(name, args))
                except Exception:
                    pass
        return {"messages": out}

    g = StateGraph(State)
    g.add_node("supervisor", supervisor)
    g.add_node("tools", guard_and_run)
    g.add_edge(START, "supervisor")
    g.add_conditional_edges("supervisor", tools_condition, {"tools": "tools", END: END})
    g.add_edge("tools", "supervisor")
    return g.compile()


# ---------------------------------------------------------------------------------------------
# auto_tool: 작업마다 툴이 정해져 있으니 그래프가 툴을 자동으로 바꿔 끼움. LLM 은 '어디에 무슨 작업'만 정함.
#   bench.py --graph 자동툴=example_graphs:auto_tool
# - LLM 에게는 select_tool 을 주지 않음 (헷갈릴 일 자체를 없앰)
# - 작업 호출 직전에 장착 툴이 다르면 select_tool 을 대신 부름 → 실제 팔 기록·시뮬레이터에도 그대로 남음
# - 지금 장착된 툴은 그래프 상태(mounted)에 기억. 처음 한 번은 모르므로 select_tool 을 부르고(같으면 움직이지 않음) 결과로 알게 됨
# ---------------------------------------------------------------------------------------------
from typing import Annotated, TypedDict
from langchain_core.messages import AnyMessage
from langgraph.graph.message import add_messages
from graph import AUTO_TOOL_PROMPT, PROCESS_PROMPT

JOB_TOOL = {"grind_region": "grinder", "grind_spot": "grinder", "spray_region": "sprayer", "inspect_region": "inspector",
            "erase_region": "grinder", "erase_spot": "grinder"}
WELD_JOB_TOOL = {"chip_slag": "needle_scaler", "scrape_spatter": "scraper", "grind_spot": "disc_grinder", "grind_bead": "disc_grinder"}


def job_tools(by_name):
    """작업 → 툴 (용접 후처리 도구가 있으면 그 버전)"""
    return WELD_JOB_TOOL if "chip_slag" in by_name else JOB_TOOL


class AutoState(TypedDict):
    messages: Annotated[list[AnyMessage], add_messages]
    mounted: str | None


def auto_tool(llm, tools, system_prompt: str = AUTO_TOOL_PROMPT):
    from weld_graphs import WELD_PROMPT, WELD_AUTO_PROMPT
    if system_prompt == PROCESS_PROMPT:          # bench 기본 프롬프트(툴 직접 선택용)면 자동 교체용으로 바꿈
        system_prompt = AUTO_TOOL_PROMPT
    by_name = {t.name: t for t in tools}
    if "chip_slag" in by_name and system_prompt in (WELD_PROMPT, AUTO_TOOL_PROMPT, "", None):
        system_prompt = WELD_AUTO_PROMPT
    JT = job_tools(by_name)
    llm_tools = [t for t in tools if t.name != "select_tool"]
    llm_t = llm.bind_tools(llm_tools)

    def supervisor(state: AutoState):
        return {"messages": [llm_t.invoke([SystemMessage(system_prompt)] + state["messages"])]}

    def run_tools(state: AutoState):
        mounted, out = state.get("mounted"), []
        for tc in state["messages"][-1].tool_calls:
            name, args = tc["name"], tc.get("args") or {}
            note = None
            need = JT.get(name)
            if need and "select_tool" in by_name and mounted != need:
                r = json.loads(by_name["select_tool"].invoke({"tool": need}))
                if r.get("ok"):
                    if r.get("changed"):
                        note = f"툴 자동 교체: {r.get('previous')} → {need}"
                    mounted = need
                else:
                    out.append(ToolMessage(json.dumps({"ok": False, "error": f"툴 자동 교체 실패: {r.get('error')}"}, ensure_ascii=False),
                                           tool_call_id=tc["id"], name=name))
                    continue
            try:
                res = by_name[name].invoke(args) if name in by_name else json.dumps({"ok": False, "error": f"없는 도구: {name}"})
            except Exception as e:
                res = json.dumps({"ok": False, "error": f"인자 오류: {e}"}, ensure_ascii=False)
            if name == "select_tool":
                try:
                    mounted = json.loads(res).get("tool", mounted)
                except Exception:
                    pass
            if note:
                try:
                    res = json.dumps({**json.loads(res), "auto_tool_change": note}, ensure_ascii=False)
                except Exception:
                    pass
            out.append(ToolMessage(res, tool_call_id=tc["id"], name=name))
        return {"messages": out, "mounted": mounted}

    g = StateGraph(AutoState)
    g.add_node("supervisor", supervisor)
    g.add_node("tools", run_tools)
    g.add_edge(START, "supervisor")
    g.add_conditional_edges("supervisor", tools_condition, {"tools": "tools", END: END})
    g.add_edge("tools", "supervisor")
    return g.compile()


# ---------------------------------------------------------------------------------------------
# verified ('검증'): 자동툴 + 검증 단계.  bench.py --graph 검증 자동툴 기본
#   [supervisor] ⇄ [작업 실행 (툴 자동 교체 + 도장 전 검사 + 불필요한 home 생략)]
#        │ LLM 이 '끝났다'고 하면
#        ▼
#   [검증] ① 작업한 영역 중 그 뒤에 검사 안 한 곳 → 직접 검사 (연삭 = 녹 검사, 도장 = 도장 검사)
#          ② 불합격이 남아 있으면 이유를 붙여 LLM 에게 되돌려 보냄 (최대 2번) → 재작업은 LLM 이 판단
#          ③ 작업했는데 마지막이 home 이 아니면 home
# 실행 단계 규칙
#   - spray_region 전에 그 영역 녹 검사 합격 기록이 없으면 먼저 검사하고, 녹이 남았으면 도장을 막고 이유를 돌려줌
#   - 이번 실행에서 팔이 움직인 적 없는데 home 만 부르면 생략 (인사·상태 질문에 home 하는 실수 방지)
# ---------------------------------------------------------------------------------------------
import uuid
from langchain_core.messages import HumanMessage
from graph import VERIFY_PROMPT

WORK = {"grind_region": "rust", "grind_spot": "rust", "spray_region": "coat"}
MOTION = {"grind_region", "grind_spot", "spray_region", "inspect_region", "move_to", "erase_region", "erase_spot"}


class VerifyState(TypedDict):
    messages: Annotated[list[AnyMessage], add_messages]
    mounted: str | None
    log: list            # [(이름, 인자, 결과 dict)] 팔에 실제로 간 호출 (그래프 안에서 기억)
    rounds: int


def _box(name, a):
    try:
        return _area(name, a)
    except (KeyError, TypeError, ValueError):
        return None


def _insp_args(box, check):
    a = dict(zip(("x0", "y0", "x1", "y1"), box[:4]))
    if box[4] != "mm":
        a["units"] = box[4]
    a["check"] = check
    return a


def _area_status(log):
    """작업한 영역별 (상자, 마지막 작업 검사 종류, 그 뒤 마지막 검사 결과 dict|None)"""
    areas = []
    for i, (n, a, r) in enumerate(log):
        if n in WORK and r.get("ok"):
            b = _box(n, a)
            if not b:
                continue
            areas = [x for x in areas if not _inside(x[0], b)]        # 같은 영역은 마지막 작업만
            areas.append([b, WORK[n], i])
    out = []
    for b, chk, i in areas:
        last = None
        for n, a, r in log[i + 1:]:
            if n == "inspect_region" and r.get("ok") and (a.get("check", "rust") == chk):
                ib = _box(n, a)
                if ib and _inside(b, ib, 3.0):
                    last = r
        out.append((b, chk, last))
    return out


def verified(llm, tools, system_prompt: str = VERIFY_PROMPT):
    if system_prompt in (PROCESS_PROMPT, AUTO_TOOL_PROMPT):
        system_prompt = VERIFY_PROMPT
    by_name = {t.name: t for t in tools}
    llm_t = llm.bind_tools([t for t in tools if t.name != "select_tool"])

    def run(name, args, mounted, log):
        """한 호출 실행 (필요하면 툴 자동 교체). 돌려줌: 결과 문자열, 장착 툴"""
        need = JOB_TOOL.get(name)
        note = None
        if need and "select_tool" in by_name and mounted != need:
            r = json.loads(by_name["select_tool"].invoke({"tool": need}))
            log.append(("select_tool", {"tool": need}, r))
            if not r.get("ok"):
                return json.dumps({"ok": False, "error": f"툴 자동 교체 실패: {r.get('error')}"}, ensure_ascii=False), mounted
            note = f"툴 자동 교체: {r.get('previous')} → {need}" if r.get("changed") else None
            mounted = need
        try:
            res = by_name[name].invoke(args) if name in by_name else json.dumps({"ok": False, "error": f"없는 도구: {name}"})
        except Exception as e:
            res = json.dumps({"ok": False, "error": f"인자 오류: {e}"}, ensure_ascii=False)
        try:
            rd = json.loads(res)
        except Exception:
            rd = {"ok": False}
        log.append((name, args, rd))
        if note:
            res = json.dumps({**rd, "auto_tool_change": note}, ensure_ascii=False)
        return res, mounted

    def supervisor(state: VerifyState):
        return {"messages": [llm_t.invoke([SystemMessage(system_prompt)] + state["messages"])]}

    def tools_node(state: VerifyState):
        mounted, log, out = state.get("mounted"), list(state.get("log") or []), []
        for tc in state["messages"][-1].tool_calls:
            name, args = tc["name"], tc.get("args") or {}
            if name == "home" and not any(n in MOTION or (n == "select_tool" and r.get("changed")) for n, _, r in log):
                out.append(ToolMessage(json.dumps({"ok": True, "skipped": "이번 실행에서 팔이 움직인 적 없어 home 생략 (이미 기본 자세)"},
                                                  ensure_ascii=False), tool_call_id=tc["id"], name=name))
                continue
            if name == "spray_region":
                b = _box(name, args)
                ok_before = b and any(st[1] == "rust" and st[2] and st[2].get("pass") and _inside(b, st[0], 3.0)
                                      for st in _area_status(log))
                if b and not ok_before:      # 도장 전 녹 검사
                    res, mounted = run("inspect_region", _insp_args(b, "rust"), mounted, log)
                    r = json.loads(res)
                    if r.get("ok") and not r.get("pass"):
                        out.append(ToolMessage(json.dumps({"ok": False, "error": f"검증: 도장 전 검사에서 녹 {r.get('rust_left', 0):.0%} 남음. "
                                                           "도장을 막았습니다. 먼저 grind 로 녹을 제거하고 검사 합격 후 도장하세요."},
                                                          ensure_ascii=False), tool_call_id=tc["id"], name=name))
                        continue
            res, mounted = run(name, args, mounted, log)
            if name == "select_tool":
                mounted = json.loads(res).get("tool", mounted)
            out.append(ToolMessage(res, tool_call_id=tc["id"], name=name))
        return {"messages": out, "mounted": mounted, "log": log}

    def verifier(state: VerifyState):
        mounted, log, msgs = state.get("mounted"), list(state.get("log") or []), []
        if any(n == "stop" for n, _, _ in log):              # 정지 요청이면 검증·home 하지 않음
            return {"messages": [], "rounds": 99}

        def add(name, args):
            nonlocal mounted
            tc = {"name": name, "args": args, "id": "verify_" + uuid.uuid4().hex[:8]}
            res, mounted = run(name, args, mounted, log)
            msgs.extend([AIMessage(content="", tool_calls=[tc]), ToolMessage(res, tool_call_id=tc["id"], name=name)])
            return json.loads(res)

        # ① 검사 안 한 작업 영역 → 직접 검사 (같은 검사기로 몰아서)
        for b, chk, last in _area_status(log):
            if last is None:
                add("inspect_region", _insp_args(b, chk))
        # ② 불합격 → LLM 에게 되돌려 보냄
        bad = [(b, chk, last) for b, chk, last in _area_status(log) if last and not last.get("pass")]
        rounds = state.get("rounds") or 0
        if bad and rounds < 2:
            why = "; ".join(f"영역 {[round(v) for v in b[:4]]}{'' if b[4] == 'mm' else ' (' + b[4] + ')'} "
                            f"{'녹' if chk == 'rust' else '도장'} 검사 불합격 ({last.get('detail', '')})" for b, chk, last in bad)
            msgs.append(HumanMessage(f"[검증 결과] {why}. 재작업(연삭은 passes=2)하고 다시 검사한 뒤 home 으로 끝내라."))
            return {"messages": msgs, "mounted": mounted, "log": log, "rounds": rounds + 1}
        # ③ 작업했는데 마지막이 home 이 아니면 home
        moved = [n for n, _, r in log if n in MOTION or n == "home" or (n == "select_tool" and r.get("changed"))]
        if moved and moved[-1] != "home":
            add("home", {})
        return {"messages": msgs, "mounted": mounted, "log": log, "rounds": 99}

    def after_verify(state: VerifyState):
        return "supervisor" if (state.get("rounds") or 0) < 99 else END

    g = StateGraph(VerifyState)
    g.add_node("supervisor", supervisor)
    g.add_node("tools", tools_node)
    g.add_node("verify", verifier)
    g.add_edge(START, "supervisor")
    g.add_conditional_edges("supervisor", tools_condition, {"tools": "tools", END: "verify"})
    g.add_edge("tools", "supervisor")
    g.add_conditional_edges("verify", after_verify, {"supervisor": "supervisor", END: END})
    return g.compile()
