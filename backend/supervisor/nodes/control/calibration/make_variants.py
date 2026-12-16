"""실물 A/B 용 모델 변형 만들기 (같은 데이터): in6 = 입력 6개(위치·관절 방향만), ridge = 릿지(가우시안+관절 방향), 기본은 11입력 신경망.
RES_SIGNS=old 로 실행하면 예전 관절 방향 부호로 학습 (실행할 때도 RES_SIGNS=old 필요).

    python backend/supervisor/nodes/control/calibration/make_variants.py --data residual_p20_data.jsonl --stem residual_p20 [--only oldsigns]
"""
import argparse, json, os, sys
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path.insert(0, HERE); sys.path.insert(0, os.path.dirname(HERE))
import model_compare as mc
import residual

ap = argparse.ArgumentParser()
ap.add_argument("--data", required=True)
ap.add_argument("--stem", required=True)
ap.add_argument("--only", choices=["in6", "ridge", "oldsigns", "more"])
a = ap.parse_args()
d = mc.load(a.data)


def nn(extra, more=False):
    m = mc.MLP(32, residual.EPOCHS, 1e-2).fit(mc.joint_z(d, extra, more), d[:, 5:7], d[:, 7])
    return {"v": 3, "kind": "nn", "extra": extra, "more": more, "on": True, "n": len(d), "nets": [[q.tolist() for q in p] for p in m.nets]}


jobs = {"in6": lambda: nn(False), "ridge": lambda: {**residual.fit(d[:, :8]), "kind": "ridge", "on": True},
        "oldsigns": lambda: {**nn(True), "signs": "old"}, "more": lambda: nn(True, True)}
for k, f in jobs.items():
    if a.only and k != a.only:
        continue
    if k == "oldsigns" and os.environ.get("RES_SIGNS") != "old":
        continue
    if k != "oldsigns" and os.environ.get("RES_SIGNS") == "old":
        continue
    out = f"{a.stem}_{k}.json"
    json.dump(f(), open(out, "w", encoding="utf-8"))
    print("저장:", out, flush=True)
