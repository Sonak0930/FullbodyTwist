import json, sys, time, numpy as np
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../..", "backend", "supervisor", "nodes", "control", "robot"))   # 로봇 구동·연결 코드 (control 노드 안)
sys.path[:0] = ["llm_check", "."]
import residual
import residual_apply   # _arm 은 여기 있음: joint_signs 가 이 모듈의 _arm 을 부르므로 바꿔 끼울 때도 여기를
from so101_control.kinematics import Arm
from so101_control.frames import Tablet
new_arm = residual._arm.__wrapped__
def old_arm():
    return Arm(), new_arm()[1]
old = json.load(open("residual.json", encoding="utf-8"))
lines = [json.loads(l) for l in open("residual_data.jsonl", encoding="utf-8")]
data = lambda n: residual.augment([r for rows in lines[:n] for r in rows])
H = len(old["history"])
res = {}
for label, arm, n in (("old_arm_20", old_arm, H), ("new_arm_20", new_arm, H), ("new_arm_all", new_arm, len(lines))):
    residual_apply._arm = __import__("functools").lru_cache(None)(arm)
    residual.joint_signs.cache_clear()
    t = time.time(); m = residual.fit_best(data(n)); res[label] = m
    print(label, {k: m.get(k) for k in ("kind", "extra", "cv", "raw", "ridge_cv", "n", "on")}, f"{time.time()-t:.0f}s", flush=True)
# 방향 부호가 옛 Arm 과 얼마나 다른지
d = np.asarray(data(len(lines)), float)[::10]
S = {}
for k, arm in (("old", old_arm), ("new", new_arm)):
    residual_apply._arm = __import__("functools").lru_cache(None)(arm); residual.joint_signs.cache_clear()
    S[k] = np.array([residual.joint_signs(*(round(float(v), 3) for v in r[1:5])) for r in d])
print("부호 불일치 비율 (pan, lift, elbow, wflex):", (np.sign(S["old"]) != np.sign(S["new"])).mean(0).round(2))
m = res["new_arm_all"]; m["history"] = old["history"]
json.dump(m, open(sys.argv[1], "w", encoding="utf-8"))
