from typing import Annotated, TypedDict
import json, uuid
from langchain_core.messages import AnyMessage, AIMessage, HumanMessage, SystemMessage, ToolMessage
from langgraph.graph import StateGraph, START, END
from langgraph.graph.message import add_messages
from langgraph.prebuilt import ToolNode, tools_condition
from graph import *
from example_graphs import *
from weld_graphs import *
# ====
from so101_control.weld_tools import JOB_TOOL     # 작업 → 툴 (chip_slag → needle_scaler …)

PROMPT = WELD_PROMPT


class S(TypedDict):
    messages: Annotated[list[AnyMessage], add_messages]


def build(llm, tools, system_prompt):
    by_name = {t.name: t for t in tools}
    llm_t = llm.bind_tools([t for t in tools if t.name != "select_tool"])   # 툴 교체는 그래프가 함

    def supervisor(state: S):
        return {"messages": [llm_t.invoke([SystemMessage(system_prompt)] + state["messages"])]}

    def tools_node(state: S):
        out = []
        for tc in state["messages"][-1].tool_calls:
            need = JOB_TOOL.get(tc["name"])
            if need:
                by_name["select_tool"].invoke({"tool": need})
            res = by_name[tc["name"]].invoke(tc.get("args") or {}) if tc["name"] in by_name else '{"ok": false, "error": "없는 도구"}'
            out.append(ToolMessage(res, tool_call_id=tc["id"], name=tc["name"]))
        return {"messages": out}

    def finish(state: S):
        called = [tc["name"] for m in state["messages"] if isinstance(m, AIMessage) for tc in (m.tool_calls or [])]
        worked = any(n not in ("get_status", "stop", "check_reachable", "request_operator", "home") for n in called)
        if worked and "stop" not in called:      # 정지·상태 질문이면 home 도 하지 않음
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
