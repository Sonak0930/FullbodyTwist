"""신경망 보정 모델 만들기: residual_data.jsonl 전체로 model_compare.MLP 를 학습해 residual_nn.json 으로 저장.
실물에서 쓰려면:  rl_residual.py --model-file residual_nn.json  (residual.py 는 아직 릿지만 갱신)
"""
import json, sys, os
import numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path[:0] = [os.path.dirname(os.path.abspath(__file__)), os.path.dirname(os.path.dirname(os.path.abspath(__file__)))]
import model_compare as mc

d = mc.load()
z = mc.joint_z(d)
left, raw = mc.cv(lambda: mc.MLP(32, 600, 1e-2), d, z)
m = mc.MLP(32, 600, 1e-2).fit(z, d[:, 5:7], d[:, 7])
json.dump({"kind": "nn", "on": True, "n": len(d), "cv": round(left, 3), "raw": round(raw, 3), "history": [],
           "nets": [[q.tolist() for q in p] for p in m.nets]}, open("residual_nn.json", "w"))
print(f"저장: residual_nn.json · 표본 {len(d)}개 · 도형 교차검증 {left:.3f} mm (보정 없음 {raw:.3f})")
