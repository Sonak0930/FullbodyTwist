"""작업 영역 격자에서 컨트롤러 IK 의 위치·각도 오차 (높이 −1.0 mm = 누름)"""
import json, sys, numpy as np
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../..", "backend", "supervisor", "nodes", "control", "robot"))   # 로봇 구동·연결 코드 (control 노드 안)
sys.path[:0] = ["llm_check", "."]
from so101_control.controller import ArmController
from so101_control.frames import Tablet
from so101_control.kinematics import HOME
tp = json.load(open("tablet_pose.json"))
tab = Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})
c = ArmController(tablet=tab); arm = c.arm
for by in (10, 50, 100, 150, 170, 190):
    row, q = [], HOME
    for bx in range(0, 301, 30):
        r = arm.ik(tab.work_to_robot(bx, by, -1.0), -tab.normal, q); q = r.q
        row.append(f"{r.pos_err_mm:4.2f}/{r.ang_err_deg:3.1f}{'' if r.ok else '!'}")
    print(f"by {by:3d}: " + " ".join(row))
