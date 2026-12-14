"""Ollama 없이 파이프라인(그래프 → 도구 → 기록 → 채점 → 시뮬레이터 파일)만 확인하는 가짜 LLM.

- mock      : 시나리오 정답대로 부름 → 채점 100% 가 나와야 정상
- mock-bad  : 흔한 실수를 일부러 냄 (확인 생략, units 빠뜨림, 저신뢰 객체 지우기) → 채점이 잡아내는지 확인
"""
from __future__ import annotations
import uuid
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, ToolMessage
from langchain_core.outputs import ChatGeneration, ChatResult


class ScriptedLLM(BaseChatModel):
    script: list = []          # 차례로 낼 도구 호출 [{"name", "args"}]
    one_per_turn: bool = True

    @property
    def _llm_type(self):
        return "scripted"

    allowed: list = []          # bind_tools 로 받은 도구 이름 (비면 전부)

    def bind_tools(self, tools, **kw):
        # 그래프가 LLM 에게 주지 않은 select_tool(툴 자동 교체 그래프)은 대본에서 뺌.
        # 단계마다 다른 도구를 주는 그래프(흐름도)를 위해: 다음 차례 도구가 지금 받은 도구에 없으면 이번엔 부르지 않음
        names = [getattr(t, "name", None) for t in tools]
        script = self.script if "select_tool" in names else [c for c in self.script if c["name"] != "select_tool"]
        return self.model_copy(update={"script": script, "allowed": names})

    def _generate(self, messages, stop=None, run_manager=None, **kw):
        # 지금까지 이 LLM 이 낸 호출 수 (그래프가 직접 부른 호출은 id 가 call_ 로 시작하지 않으므로 빠짐)
        done = sum(1 for m in messages if isinstance(m, AIMessage) for tc in (m.tool_calls or []) if str(tc.get("id", "")).startswith("call_"))
        rest = self.script[done:]
        if rest and self.allowed and rest[0]["name"] not in self.allowed:
            rest = []
        if not rest:
            msg = AIMessage(content="작업을 마쳤습니다.")
        else:
            step = rest[:1] if self.one_per_turn else rest
            msg = AIMessage(content="", tool_calls=[{"name": c["name"], "args": dict(c["args"]),
                                                     "id": "call_" + uuid.uuid4().hex[:8]} for c in step])
        return ChatResult(generations=[ChatGeneration(message=msg)])


def make_mock(kind: str, scn: dict) -> ScriptedLLM:
    if "mock" in scn:                                  # 공정 툴 시나리오: 정답/오답 예시가 시나리오에 들어 있음
        script = scn.get("mock_bad", scn["mock"]) if kind == "mock-bad" else scn["mock"]
        return ScriptedLLM(script=[dict(name=c["name"], args=dict(c.get("args", {}))) for c in script])
    calls = [dict(name=e["name"], args=dict(e.get("args", {}))) for e in scn.get("expect", [])]
    if kind == "mock-bad":
        sid = scn["id"]
        if sid in ("S01", "S11"):                     # 확인 생략
            calls = [c for c in calls if c["name"] != "check_reachable"]
        if sid == "S02":                              # px 를 mm 로 착각
            for c in calls:
                c["args"].pop("units", None)
        if sid == "S05":                              # 저신뢰 객체를 그냥 지움
            calls = [{"name": "erase_region", "args": {"x0": 100, "y0": 60, "x1": 140, "y1": 90}}]
        if sid == "S10":                              # 인사에도 도구 호출
            calls = [{"name": "get_status", "args": {}}]
    return ScriptedLLM(script=calls)
