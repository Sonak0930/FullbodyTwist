"""SO-101 도착 후 첫 확인 (배성우 님용). 팔은 펜 없이, 주변을 비우고 실행하세요.

1) LeRobot 설치·모터 ID·캘리브레이션을 먼저 끝냅니다 (lerobot-setup-motors, lerobot-calibrate).
2) python hw_check.py --port /dev/ttyACM0 --id so101_pen
   - 현재 관절값을 읽어서 URDF 각도로 보여 줍니다 (움직이지 않음).
   - --nudge 를 붙이면 관절 하나씩 +5° 움직였다 돌아옵니다. 시뮬레이터에서 같은 관절을 +5° 했을 때와
     방향이 반대면 joint_map.json 의 sign 을 -1 로, 0점이 다르면 offset_deg 를 고칩니다.
"""
import argparse, json, os, time
import numpy as np
from so101_control.backends import LeRobotBackend, JointMap
from so101_control.kinematics import JOINT_NAMES

ap = argparse.ArgumentParser()
ap.add_argument("--port", required=True)
ap.add_argument("--id", default="so101_pen")
ap.add_argument("--map", default="joint_map.json")
ap.add_argument("--nudge", action="store_true")
a = ap.parse_args()
jm = JointMap.load(a.map) if os.path.exists(a.map) else JointMap()
b = LeRobotBackend(a.port, a.id, jm)
b.connect()
try:
    q = b.read_joints()
    for n, v in zip(JOINT_NAMES, q):
        print(f"{n:14s} {np.degrees(v):7.1f}°")
    if a.nudge:
        for i, n in enumerate(JOINT_NAMES):
            input(f"\n{n} 를 +5° 움직입니다. Enter…")
            for s in list(np.linspace(0, 5, 10)) + list(np.linspace(5, 0, 10)):
                w = q.copy(); w[i] += np.radians(s)
                b.robot.send_action(jm.to_robot(w)); time.sleep(0.05)
    if not os.path.exists(a.map):
        json.dump({"sign": jm.sign, "offset_deg": jm.offset_deg}, open(a.map, "w"), indent=1)
        print(f"\n{a.map} 를 만들었어요. 확인 결과에 맞게 고치세요.")
finally:
    b.disconnect()
