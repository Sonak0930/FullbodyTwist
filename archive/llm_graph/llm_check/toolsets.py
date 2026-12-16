"""도구 버전(toolset) 모음: 시나리오 파일의 "toolset" 값으로 팔·도구·프롬프트·기본 그래프를 고름.

  weld    용접 후처리 (슬래그 → 스패터 → 비드, 공정 흐름도) — 기본. scenarios_weld.json
  process 예전 표면처리 (녹 제거 → 검사 → 도장). scenarios.json
  erase   예전 펜 지우기. scenarios_erase.json
"""
from __future__ import annotations
import os

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT = "weld"
FILES = {"weld": "scenarios_weld.json", "process": "scenarios.json", "erase": "scenarios_erase.json"}


def get(name: str | None = None) -> dict:
    name = name or DEFAULT
    if name == "weld":
        from so101_control.weld_tools import WeldArmTools, WELD_TOOL_SPECS, TOOLS, TOOL_BUTTONS, JOB_TOOL
        from weld_graphs import WELD_PROMPT
        return {"name": "weld", "arm": WeldArmTools, "specs": WELD_TOOL_SPECS, "tools": TOOLS, "buttons": TOOL_BUTTONS, "job_tool": JOB_TOOL,
                "prompt": WELD_PROMPT, "start_tool": "needle_scaler", "graph": "흐름도", "file": os.path.join(HERE, FILES["weld"]),
                "no_move": {"check_reachable", "get_status", "stop", "request_operator"}}
    if name == "process":
        from so101_control.process_tools import ProcessArmTools, PROCESS_TOOL_SPECS, TOOLS, TOOL_BUTTONS
        from graph import PROCESS_PROMPT
        return {"name": "process", "arm": ProcessArmTools, "specs": PROCESS_TOOL_SPECS, "tools": TOOLS, "buttons": TOOL_BUTTONS,
                "job_tool": {"grind_region": "grinder", "grind_spot": "grinder", "spray_region": "sprayer", "inspect_region": "inspector"},
                "prompt": PROCESS_PROMPT, "start_tool": "grinder", "graph": "자동툴", "file": os.path.join(HERE, FILES["process"]),
                "no_move": {"check_reachable", "get_status", "stop"}}
    from graph import SYSTEM_PROMPT
    return {"name": "erase", "arm": None, "specs": None, "tools": {}, "buttons": {}, "job_tool": {}, "prompt": SYSTEM_PROMPT, "start_tool": None,
            "graph": "기본", "file": os.path.join(HERE, FILES["erase"]), "no_move": {"check_reachable", "get_status", "stop"}}
