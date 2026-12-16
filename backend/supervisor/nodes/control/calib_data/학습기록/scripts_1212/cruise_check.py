import json, sys, numpy as np
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../..", "backend", "supervisor", "nodes", "control", "robot"))   # 로봇 구동·연결 코드 (control 노드 안)
sys.path[:0] = ["llm_check", "."]
from so101_control.controller import ArmController
from so101_control.frames import Tablet
tp = json.load(open("tablet_pose.json")); tab = Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})
shape = [(90, 80), (190, 80), (190, 100), (90, 100), (90, 120), (190, 120)]          # ㄹ자, 360 mm
for cr in (False, True):
    c = ArmController(tablet=tab); c.cfg.cruise = cr; c.cfg.press_mm = 1.0
    seg = next(sm for lb, _, sm in c.plan_strokes([shape], speed=20).segments if lb.endswith(":stroke"))
    t = np.array([s[0] for s in seg]); P = np.array([tab.robot_to_work(c.arm.fk_mm(s[1])[0])[:2] for s in seg])
    v = np.linalg.norm(np.diff(P, axis=0), axis=1) / np.diff(t)
    corner = [float(v[max(0, np.argmin(np.linalg.norm(P - k, axis=1)) - 1)]) for k in shape[1:-1]]
    print(f"cruise={cr}: 획 {t[-1]-t[0]:.1f} s · 평균 {360/(t[-1]-t[0]):.1f} mm/s · 최고 {v.max():.1f} · 꼭짓점 통과 속도 {np.round(corner,1).tolist()}")
