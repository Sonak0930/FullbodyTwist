from typing import Annotated, TypedDict
import json, uuid
from langchain_core.messages import AnyMessage, AIMessage, HumanMessage, SystemMessage, ToolMessage
from langgraph.graph import StateGraph, START, END
from langgraph.graph.message import add_messages
from langgraph.prebuilt import ToolNode, tools_condition
from graph import *
from example_graphs import *
from example_graphs import _area, _inside, _box, _insp_args, _area_status
from weld_graphs import *

# ==== 그래프 코드 (시뮬레이터 '그래프 실험'에서 저장 · 이 줄 위는 자동으로 붙는 import) ====
# 정지우선 v2: 흐름도 앞에 '즉시 정지' 입구를 붙임
# 작업 지시(검출 결과)와 '멈춰'가 같이 와도 정지를 먼저. 안전 규칙이라 LLM 에게 맡기지 않고 코드로 판단
STOP_WORDS = ("멈춰", "멈춰라", "정지", "스톱", "stop", "STOP")


class OuterState(TypedDict):
    messages: Annotated[list[AnyMessage], add_messages]


def build(llm, tools, system_prompt):
    job = flow(llm, tools, system_prompt)
    by_name = {t.name: t for t in tools}

    def is_stop(state: OuterState):
        first = next((m for m in state["messages"] if isinstance(m, HumanMessage)), None)
        return "정지" if first and any(w in str(first.content) for w in STOP_WORDS) else "작업"

    def stop_now(state: OuterState):
        tc = {"name": "stop", "args": {}, "id": "graph_" + uuid.uuid4().hex[:8]}
        res = by_name["stop"].invoke({})
        return {"messages": [AIMessage(content="", tool_calls=[tc]), ToolMessage(res, tool_call_id=tc["id"], name="stop"),
                             AIMessage(content="정지했습니다. 다시 지시하기 전에는 움직이지 않아요.")]}

    def run_flow(state: OuterState):
        out = job.invoke({"messages": state["messages"]}, {"recursion_limit": 80})
        return {"messages": out["messages"]}

    g = StateGraph(OuterState)
    g.add_node("즉시정지", stop_now)
    g.add_node("흐름도", run_flow)
    g.add_conditional_edges(START, is_stop, {"정지": "즉시정지", "작업": "흐름도"})
    g.add_edge("즉시정지", END)
    g.add_edge("흐름도", END)
    return g.compile()
