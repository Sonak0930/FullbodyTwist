"""3점 맞추기 적용 (실행할 때 쓰는 쪽): reg.json 의 '밀림 + 회전'으로 목표를 미리 틀어서 보냄.
재는 쪽(세 곳에 십자 긋기·fit_rigid·저장)은 backend/supervisor/nodes/control/calibration/register3.py. 거기서 이 함수들을 다시 내보냄.
register3.py 에서 옮겨 옴 (내용 그대로).
"""
import json, os
import numpy as np


def _rot(th):
    return np.array([[np.cos(th), -np.sin(th)], [np.sin(th), np.cos(th)]])


def predict(r, p):
    return _rot(r["theta"]) @ (np.asarray(p, float) - r["c"]) + r["m"]


def aim(r, target):
    """target 에 찍히게 하려면 어디로 보내야 하나"""
    return _rot(r["theta"]).T @ (np.asarray(target, float) - r["m"]) + r["c"]


def load(path):
    if not os.path.exists(path):
        return None
    r = json.load(open(path, encoding="utf-8"))
    print(f"[3점 맞추기] {path} 적용 ({r['time']}) · 태블릿·받침을 건드렸으면 register3.py 를 다시 실행하세요")
    return r
