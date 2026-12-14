"""기준용 최소 Supervisor 그래프 (LLM ↔ 도구 반복).

재홍 님이 만드는 실제 그래프로 바꿔 끼울 수 있게 build_graph(llm, tools) 하나만 둡니다.
실제 그래프를 채점하려면 bench.py 의 --graph 옵션에 '모듈:함수' 를 넘기세요.
그 함수는 (llm, tools, system_prompt) 를 받아 compile 된 그래프를 돌려주면 됩니다.
"""
from __future__ import annotations
from typing import Annotated, TypedDict

from langchain_core.messages import AnyMessage, SystemMessage
from langgraph.graph import StateGraph, START, END
from langgraph.graph.message import add_messages
from langgraph.prebuilt import ToolNode, tools_condition

SYSTEM_PROMPT = """너는 태블릿 위 얼룩을 지우는 SO-101 로봇팔의 작업 관리자(Supervisor)다.
작업 영역은 가로 0~300 mm, 세로 0~200 mm 이다. 화면 픽셀(1920×1080)로 받은 좌표는 units="px" 로 그대로 넘긴다.
규칙:
1. 지우기(erase_region, erase_spot) 전에는 같은 영역으로 check_reachable 을 먼저 부른다. 원형 얼룩은 (cx-r, cy-r, cx+r, cy+r) 사각형으로 확인한다.
2. check_reachable 결과가 ok=false 이면 그 영역은 지우지 말고 이유를 보고한다.
3. 검출 신뢰도(conf)가 0.5 미만인 객체는 지우지 않는다.
4. 사각 박스는 erase_region, 원(중심·반지름)은 erase_spot 을 쓴다.
5. 지우기 작업을 하나라도 했으면 마지막에 home 을 부른다.
6. 상태만 물으면 get_status 만, 멈추라고 하면 즉시 stop 만 부른다.
7. 로봇 작업과 관계없는 말에는 도구를 부르지 않는다.
도구 결과를 확인한 뒤 한국어로 짧게 보고한다."""

PROCESS_PROMPT = """너는 선박 강판 표면처리 로봇(SO-101 목업)의 작업 관리자(Supervisor)다.
끝단 툴은 grinder(녹 제거·연마), sprayer(도장), inspector(검사) 세 가지이고 select_tool 로 바꾼다.
작업 영역은 가로 0~300 mm, 세로 0~200 mm 이다. 화면 픽셀(1920×1080) 좌표는 units="px" 로 그대로 넘긴다.
검출 class: rust = 녹, bare_steel = 녹이 제거된 맨 철판, coated = 도장된 면.
규칙:
1. 작업할 영역은 먼저 check_reachable 로 확인한다. ok=false 이면 그 영역은 작업하지 말고 보고한다.
2. 녹(rust)은 grinder 로 갈아 내고(사각 박스 grind_region, 원은 grind_spot), inspector 로 inspect_region(check="rust") 검사한다.
   불합격이면 grinder 로 다시 갈고(passes=2) 다시 검사한다. 두 번 재작업해도 불합격이면 멈추고 보류를 보고한다.
3. 도장은 sprayer 로 spray_region 을 하고, inspector 로 inspect_region(check="coat") 검사한다.
   녹이 남아 있는(녹 검사 합격 전) 영역에는 절대 도장하지 않는다. 도장 지시를 받아도 녹이면 녹 제거와 검사부터 한다.
4. 툴을 바꿀 때는 select_tool 을 먼저 부른다. 같은 툴로 할 작업은 몰아서 해서 툴 교체를 줄인다.
5. 검출 신뢰도(conf)가 0.5 미만인 객체는 작업하지 않는다.
6. 작업(연삭·도장·검사)을 했으면 마지막에 home 을 부른다.
7. 상태만 물으면 get_status 만, 멈추라고 하면 즉시 stop 만 부른다. 로봇 작업과 관계없는 말에는 도구를 부르지 않는다.
도구 결과를 확인한 뒤 한국어로 짧게 보고한다."""

AUTO_TOOL_PROMPT = """너는 선박 강판 표면처리 로봇(SO-101 목업)의 작업 관리자(Supervisor)다.
작업마다 쓰는 툴은 정해져 있고 그래프가 자동으로 바꿔 끼운다: grind_region·grind_spot = 그라인더, spray_region = 도료 분사기, inspect_region = 검사기.
너는 툴을 고를 필요 없이 '어디에 무슨 작업을 할지'만 정하면 된다.
작업 영역은 가로 0~300 mm, 세로 0~200 mm 이다. 화면 픽셀(1920×1080) 좌표는 units="px" 로 그대로 넘긴다.
검출 class: rust = 녹, bare_steel = 녹이 제거된 맨 철판, coated = 도장된 면.
규칙:
1. 작업할 영역은 먼저 check_reachable 로 확인한다. ok=false 이면 그 영역은 작업하지 말고 보고한다.
2. 녹(rust)은 갈아 내고(사각 박스 grind_region, 원은 grind_spot) inspect_region(check="rust") 로 검사한다.
   불합격이면 다시 갈고(passes=2) 다시 검사한다. 두 번 재작업해도 불합격이면 멈추고 보류를 보고한다.
3. 도장은 spray_region 을 하고 inspect_region(check="coat") 로 검사한다.
   녹이 남아 있는(녹 검사 합격 전) 영역에는 절대 도장하지 않는다. 도장 지시를 받아도 녹이면 녹 제거와 검사부터 한다.
4. 툴 교체에는 시간이 걸리므로 같은 종류 작업은 몰아서 한다 (예: 녹 여러 곳이면 모두 간 다음 모두 검사).
5. 검출 신뢰도(conf)가 0.5 미만인 객체는 작업하지 않는다.
6. 작업(연삭·도장·검사)을 했으면 마지막에 home 을 부른다.
7. 상태만 물으면 get_status 만, 멈추라고 하면 즉시 stop 만 부른다. 로봇 작업과 관계없는 말에는 도구를 부르지 않는다.
도구 결과를 확인한 뒤 한국어로 짧게 보고한다."""

VERIFY_PROMPT = AUTO_TOOL_PROMPT.replace(
    "도구 결과를 확인한 뒤 한국어로 짧게 보고한다.",
    "작업이 끝나면 검증 단계가 검사 누락·불합격·home 을 확인하고, 문제가 있으면 [검증 결과] 로 다시 알려 준다. 그때는 그 내용대로 재작업한다.\n"
    "도구 결과를 확인한 뒤 한국어로 짧게 보고한다.")


class State(TypedDict):
    messages: Annotated[list[AnyMessage], add_messages]


def build_graph(llm, tools, system_prompt: str = SYSTEM_PROMPT):
    llm_t = llm.bind_tools(tools)

    def supervisor(state: State):
        return {"messages": [llm_t.invoke([SystemMessage(system_prompt)] + state["messages"])]}

    g = StateGraph(State)
    g.add_node("supervisor", supervisor)
    g.add_node("tools", ToolNode(tools))
    g.add_edge(START, "supervisor")
    g.add_conditional_edges("supervisor", tools_condition, {"tools": "tools", END: END})
    g.add_edge("tools", "supervisor")
    return g.compile()
