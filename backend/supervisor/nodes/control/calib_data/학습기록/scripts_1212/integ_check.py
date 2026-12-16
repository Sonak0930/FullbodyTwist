"""가짜 시리얼: 서보가 목표에 일정하게 못 미치게 (−10칸) 만들고 적분 보정이 그 차이를 없애는지"""
import os, sys, numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../..", "backend", "supervisor", "nodes", "control", "robot"))   # 로봇 구동·연결 코드 (control 노드 안)
sys.path[:0] = ["llm_check", "."]
import robot_link as rl
from so101_control.backends import JointMap
for ki in ("0", "0.05"):
    os.environ["STS_KI"] = ki
    b = rl.StsBackend("FAKE", "so101_pen", JointMap(), ser=rl.FakeSerial(rl.FakeArm())); b.connect(); b.sag = None
    b._guard = lambda: None
    raw0 = b._raw
    def biased():
        r = raw0(); r = {i: v - 10 for i, v in r.items()}; b._last_raw = r; return r
    b._raw = biased
    q = b.read_joints()
    errs = []
    for n in range(200):
        b.send_joints(q, n * 0.02)
        errs.append(np.subtract([b._prev[1][i] for i in b.ids], [b._last_raw[i] for i in b.ids]) if b._prev else None)
    enc = b._raw(); base = b._goal(q)
    e = np.array([base[i] - enc[i] for i in b.ids])
    print(f"ki {ki}: 4초 뒤 (적분 없는 목표 − 엔코더) 칸 {e.round(1).tolist()} · 적분 {b.integ.round(1).tolist()}")
    # 빠른 이동 중에는 안 쌓임
    before = b.integ.copy(); q2 = q.copy()
    for n in range(20):
        q2 = q2 + np.radians([1.0, 0, 0, 0, 0, 0][:len(q2)]); b.send_joints(q2, (200 + n) * 0.02)
    assert np.allclose(before, b.integ), "빠른 이동 중 적분이 바뀜"
    if ki != "0":
        assert all(abs(x) <= 1 or abs(g) == 30 for x, g in zip(e, b.integ)), e   # 가짜 팔 elbow 는 원래 22칸 처짐 + 10 → 30칸 제한에 걸림
    b.disconnect()
print("ok")
