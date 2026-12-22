"""버튼 지도: 공구 칸마다 실물로 한 번 눌러 본 관절 자세 (calib_data/button_map.json).

calibration/button_map_record.py 가 칸마다 느린 누르기(닿을 때까지 1 mm 씩)를 한 번 하고, 그때의 자세를 저장한다.
    q_lift  = 누른 자리 바로 위 이동 높이(lift_mm) 자세
    q_press = 처음 닿은 높이 + TAP_EXTRA_MM 자세
작업 중 select_tool 은 이 자세로 바로 누른다 (ArmController.tap_taught). 칸 위치(rect)가 저장 때와 다르면 그 칸은 쓰지 않는다.
태블릿을 옮기면 다시 재야 한다 (누른 뒤 펜이 안 읽히면 그 칸은 느린 누르기로 돌아간다).
"""
from __future__ import annotations
import json, os, time
from robot_paths import calib

FILE = "button_map.json"


def load(path=None, slots=None):
    """{칸 key: {q_lift, q_press, rect, ...}}. 파일이 없거나 칸이 옮겨졌으면 그 칸은 빠짐"""
    path = path or calib(FILE)
    if not os.path.exists(path):
        return {}
    data = json.load(open(path, encoding="utf-8")).get("buttons", {})
    if slots is None:
        from .frames import TOOL_SLOTS as slots
    rect = {s["key"]: [float(v) for v in s["rect"]] for s in slots}
    return {k: v for k, v in data.items() if k in rect and [float(x) for x in v.get("rect", [])] == rect[k]
            and len(v.get("q_lift", [])) == 5 and len(v.get("q_press", [])) == 5}


def save(buttons, path=None, note=""):
    path = path or calib(FILE)
    old = json.load(open(path, encoding="utf-8")).get("buttons", {}) if os.path.exists(path) else {}
    old.update(buttons)                     # --only 로 몇 칸만 다시 재도 나머지는 그대로
    json.dump({"about": __doc__.strip().splitlines()[0], "time": time.strftime("%Y-%m-%d %H:%M:%S"), "note": note, "buttons": old},
              open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    return path
