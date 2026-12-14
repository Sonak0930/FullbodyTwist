import json, sys, time, numpy as np
sys.path[:0] = ["llm_check", "."]
import residual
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
    residual._arm = __import__("functools").lru_cache(None)(arm)
    residual.joint_signs.cache_clear()
    t = time.time(); m = residual.fit_best(data(n)); res[label] = m
    print(label, {k: m.get(k) for k in ("kind", "extra", "cv", "raw", "ridge_cv", "n", "on")}, f"{time.time()-t:.0f}s", flush=True)
# 방향 부호가 옛 Arm 과 얼마나 다른지
d = np.asarray(data(len(lines)), float)[::10]
S = {}
for k, arm in (("old", old_arm), ("new", new_arm)):
    residual._arm = __import__("functools").lru_cache(None)(arm); residual.joint_signs.cache_clear()
    S[k] = np.array([residual.joint_signs(*(round(float(v), 3) for v in r[1:5])) for r in d])
print("부호 불일치 비율 (pan, lift, elbow, wflex):", (np.sign(S["old"]) != np.sign(S["new"])).mean(0).round(2))
m = res["new_arm_all"]; m["history"] = old["history"]
json.dump(m, open(sys.argv[1], "w", encoding="utf-8"))
