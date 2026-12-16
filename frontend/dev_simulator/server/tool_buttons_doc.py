"""툴 칸 8개 위치표 → sim_local/tool_buttons.md (공유용). 칸을 옮기면 sim_local/tool_buttons.json 만 고치고 이걸 다시 실행.

    python frontend/dev_simulator/server/tool_buttons_doc.py
"""
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../..", "backend", "supervisor", "nodes", "control", "robot"))   # 로봇 구동·연결 코드 (control 노드 안)
sys.path.insert(0, os.path.dirname(HERE))
from so101_control.frames import TOOL_SLOTS, Tablet, ScreenMapper, SCREEN_PX   # noqa: E402

root = os.path.dirname(HERE)
tp = json.load(open(os.path.join(root, "tablet_pose.json"))) if os.path.exists(os.path.join(root, "tablet_pose.json")) else {}
tab = Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})
sm = ScreenMapper()
W, H = SCREEN_PX
rows = []
for s in TOOL_SLOTS:
    x0, y0, x1, y1 = s["rect"]
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    px, py = sm.work_to_px(cx, cy)
    r = tab.work_to_robot(cx, cy)
    rows.append(f"| {s['id']} | `{s['key']}` | {s['label']} | {x0}, {y0} ~ {x1}, {y1} | **{cx:.0f}, {cy:.0f}** | {px:.0f}, {py:.0f} | {W - px:.0f}, {H - py:.0f} | {r[0]:.1f}, {r[1]:.1f}, {r[2]:.1f} |")
md = f"""# 태블릿 툴 칸 8개 위치

원본: `sim_local/tool_buttons.json` (여기 고치면 태블릿 화면·시뮬레이터·`so101_control` 이 모두 따라감). 이 표는 `python frontend/dev_simulator/server/tool_buttons_doc.py` 로 다시 만듦.

- **작업 영역 mm**: 로봇 코드가 쓰는 좌표. bx = 옆(왼→오), by = 로봇에서 멀어지는 쪽. 작업 영역은 0~300 × 0~200, 칸은 그 오른쪽 바깥 여백.
- **화면 px**: Kamvas 22 (1920×1080, 0.24825 mm/px) 기준 칸 중심. 태블릿 설정이 180° 회전(`rot`)이면 오른쪽 열.
- **로봇 mm**: 지금 `tablet_pose.json` 기준 칸 중심(필름 면 높이). 태블릿을 옮기면 바뀜 → 참고용.
- 칸 크기 36 × 34 mm, 칸 사이 4 mm. 12-11 도구 8 추가 때 예전 40 × 42 칸으로는 8번째 자리(오른쪽 아래)에 팔이 안 닿아 줄이고 로봇 쪽으로 당김. 위쪽 HUD 줄(by < 0)과 겹치지 않음.

| 칸 | key | 이름 | 범위 (작업 mm) | 중심 (작업 mm) | 중심 px | 중심 px (180° 회전) | 중심 (로봇 mm) |
|---|---|---|---|---|---|---|---|
""" + "\n".join(rows) + "\n"
open(os.path.join(root, "sim_local", "tool_buttons.md"), "w", encoding="utf-8").write(md)
print(md)
