"""ArmTools 를 LangGraph(LangChain) 도구로 감싸고, LLM 이 부른 호출을 전부 기록합니다.

재홍 님 그래프에서 쓰는 법:
    from llm_check.arm_tools_lc import make_arm_tools
    tools, rec = make_arm_tools()          # 시뮬레이션 팔 + 기록기 (공정 툴 버전: make_arm_tools(ProcessArmTools()))
    llm = ChatOllama(model="qwen3:8b").bind_tools(tools)
    ... ToolNode(tools) ...                # 그래프 실행
    rec.save("runs/my_run.json")           # 시뮬레이터 '궤적 JSON 열기'로 열면 팔이 움직이고 호출 목록이 보임

도구 이름·설명·인자는 arm.SPECS (공정 툴 버전: PROCESS_TOOL_SPECS) 또는 so101_control.tools.TOOL_SPECS 를 그대로 씁니다.
제어 쪽에서 TOOL_SPECS 를 고치면 여기는 손댈 필요 없습니다.
"""
from __future__ import annotations
import json, os, sys, time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../..", "backend", "supervisor", "nodes", "control", "robot"))   # 로봇 구동·연결 코드 (control 노드 안)
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # so101_control 패키지 경로

from langchain_core.tools import StructuredTool
from so101_control.tools import ArmTools, TOOL_SPECS
from so101_control.kinematics import JOINT_NAMES


class CallRecorder:
    """LLM 이 부른 도구 호출과 그때 팔이 움직인 궤적 구간을 함께 모읍니다."""

    def __init__(self, arm: ArmTools, meta: dict | None = None):
        self.arm = arm
        self.calls = []          # {"i", "name", "args", "result", "ok", "frames": [시작, 끝)}
        self.meta = meta or {}

    def call(self, name: str, args: dict) -> dict:
        log = self.arm.c.backend.log
        f0, t0 = len(log), time.perf_counter()
        r = self.arm.call(name, args)
        self.calls.append({"i": len(self.calls), "name": name, "args": args, "ok": bool(r.get("ok")),
                           "result": r, "frames": [f0, len(log)], "wall_s": round(time.perf_counter() - t0, 3)})
        return r

    def to_json(self) -> dict:
        """so101-traj-v1 그대로 + calls. 예전 시뮬레이터도 궤적은 재생됩니다."""
        frames = []
        for t, q, pen, label in self.arm.c.backend.log:
            frames.append({"t": t, "q": q, "pen": pen, "label": label})
        for c in self.calls:
            for k in range(*c["frames"]):
                frames[k]["call"] = c["i"]
                frames[k]["label"] = f'#{c["i"] + 1} {c["name"]} · {frames[k]["label"]}'
        meta = {"source": "llm_check", **self.meta}
        if hasattr(self.arm, "world"):
            meta["tool_end"] = self.arm.tool
            if getattr(self.arm, "TOOLSET", "") == "weld":
                meta["world_end"] = self.arm.surface()
                meta["held"] = self.arm.held
            else:
                meta["world_end"] = {str(k): {"rust": round(v["rust"], 3), "coat": v["coat"], "bbox": v["bbox"]} for k, v in self.arm.world.items()}
        return {"format": "so101-traj-v1", "joints": JOINT_NAMES, "units": "rad", "meta": meta,
                "calls": [{k: v for k, v in c.items()} for c in self.calls], "frames": frames}

    def save(self, path: str) -> str:
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            json.dump(self.to_json(), f, ensure_ascii=False, default=_jsonable)
        return path


def _jsonable(o):
    return o.tolist() if hasattr(o, "tolist") else float(o)


def make_arm_tools(arm: ArmTools | None = None, meta: dict | None = None):
    """TOOL_SPECS 마다 StructuredTool 하나. 도구 결과는 JSON 문자열로 LLM 에 돌려줍니다."""
    arm = arm or ArmTools()
    rec = CallRecorder(arm, meta)
    tools = []
    for spec in getattr(arm, "SPECS", TOOL_SPECS):
        name = spec["name"]

        def fn(_name=name, **kwargs):
            args = {k: v for k, v in kwargs.items() if v is not None}
            return json.dumps(rec.call(_name, args), ensure_ascii=False, default=_jsonable)

        tools.append(StructuredTool.from_function(func=fn, name=name, description=spec["description"],
                                                  args_schema=spec["input_schema"]))
    return tools, rec
