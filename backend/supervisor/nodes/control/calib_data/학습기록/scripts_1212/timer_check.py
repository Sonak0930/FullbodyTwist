import sys, time, numpy as np
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../..", "backend", "supervisor", "nodes", "control", "robot"))   # 로봇 구동·연결 코드 (control 노드 안)
sys.path[:0] = ["llm_check", "."]
import robot_link as rl
from so101_control.backends import JointMap
b = rl.StsBackend("FAKE", "so101_pen", JointMap(), ser=rl.FakeSerial(rl.FakeArm()))
b.connect()
T, w = [], b.bus.sync_write2
b.bus.sync_write2 = lambda *a: (T.append(time.perf_counter()), w(*a))[1]
q = b.read_joints()
b.read_joints = lambda: q
b._guard = lambda: None
for n in range(300):
    b.send_joints(q, n * 0.02)
d = np.diff(T[5:]) * 1000
print(f"명령 간격 ms: 평균 {d.mean():.2f} · 표준편차 {d.std():.2f} · 5~95% {np.percentile(d,5):.1f}~{np.percentile(d,95):.1f} · 최대 {d.max():.1f}")
