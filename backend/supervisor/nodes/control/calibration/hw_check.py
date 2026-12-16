"""SO-101 도착 후 첫 확인 (배성우 님용). 팔은 펜 없이, 주변을 비우고 실행하세요.

1) 서보 ID(set_servo_ids.py)·0점·범위 캘리브레이션(calibrate_range.py)을 먼저 끝냅니다.
   (우리 팔은 서보 5개라 LeRobot 의 lerobot-setup-motors·lerobot-calibrate 는 그리퍼(6번)를 찾다가 막혀요)
2) python backend/supervisor/nodes/control/calibration/hw_check.py --port COM4
   - 현재 관절값을 읽어서 URDF 각도로 보여 줍니다 (움직이지 않음).
   - 시뮬레이터 '실물 로봇' 패널에서 3D 팔을 실물 각도로 움직이기를 켜 두면 같은 자세인지 눈으로 비교할 수 있어요.
3) python backend/supervisor/nodes/control/calibration/hw_check.py --port COM4 --nudge
   - 관절 하나씩 +5° 움직였다 돌아옵니다. 시뮬레이터 '관절' 조작에서 같은 관절을 + 쪽으로 돌렸을 때와
     같은 방향인지 물어봅니다. 반대라고 답하면 joint_map.json 의 sign 을 뒤집어 저장합니다.
   - 5개 다 답하면 joint_map.json 에 "checked"(확인한 시각)를 남깁니다. 시뮬레이터 튜토리얼이 이걸 보고 체크합니다.
   - 0점 차이(offset_deg)는 여기서 손으로 고치지 말고 다음 단계 calibrate.py 가 찾게 두세요.
시뮬레이터 서버(sim_server.py)가 켜져 있으면 포트를 자동으로 넘겨받고 끝나면 돌려줍니다.
실물 미확인: SO-101 도착 전에 작성했습니다.
"""
import argparse, json, os, sys, time
import numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
from so101_control.backends import JointMap
from so101_control.kinematics import JOINT_NAMES

ap = argparse.ArgumentParser()
ap.add_argument("--port", required=True)
ap.add_argument("--id", default="so101_pen")
ap.add_argument("--map", default="joint_map.json")
ap.add_argument("--nudge", action="store_true")
ap.add_argument("--deg", type=float, default=5.0)
ap.add_argument("--driver", default="sts", choices=["sts", "lerobot"], help="sts = 서보 5개 직접(기본) / lerobot = 6개")
ap.add_argument("--sim-url", default="http://localhost:8770")
a = ap.parse_args()
jm = JointMap.load(a.map) if os.path.exists(a.map) else JointMap()
import robot_link as rl
link = rl.SimLink(a.sim_url, who="hw_check").start()
b = rl.make_real_backend(a.port, a.id, jm, a.driver)
b.connect()
answers = {}
try:
    q = b.read_joints()
    for n, v in zip(JOINT_NAMES, q):
        print(f"{n:14s} {np.degrees(v):7.1f}°")
    if a.nudge:
        for i, n in enumerate(JOINT_NAMES):
            input(f"\n{n} 를 +{a.deg:.0f}° 움직였다 돌아옵니다. 서보 전원에 손을 두고 Enter…")
            q = b.read_joints()
            b.start_clock(0.0)
            for k, s in enumerate(list(np.linspace(0, a.deg, 10)) + list(np.linspace(a.deg, 0, 10))):
                w = q.copy(); w[i] += np.radians(s)
                b.send_joints(w, 0.05 * (k + 1))
                if link.ok:
                    link.push(q=[float(v) for v in b.read_joints()[:5]], target=[float(v) for v in w[:5]], t=0.05 * (k + 1))
            ans = input("  시뮬레이터에서 + 로 돌렸을 때와 같은 방향이었나요? [Enter/y = 같음, n = 반대, s = 건너뜀] ").strip().lower()
            if ans in ("n", "ㅜ", "반대"):
                jm.sign[n] = -jm.sign[n]
                answers[n] = "반대 → sign 뒤집음"
            elif ans in ("s", "ㄴ"):
                answers[n] = "건너뜀"
            else:
                answers[n] = "같음"
            print(f"  {n}: {answers[n]}")
    out = {"sign": jm.sign, "offset_deg": jm.offset_deg}
    old = json.load(open(a.map, encoding="utf-8")) if os.path.exists(a.map) else {}
    out = {**old, **out}
    if a.nudge and len(answers) == len(JOINT_NAMES) and "건너뜀" not in answers.values():
        out["checked"] = time.strftime("%Y-%m-%d %H:%M")
        out["checked_answers"] = answers
    if a.nudge or not os.path.exists(a.map):
        if os.path.exists(a.map):
            import shutil; shutil.copy(a.map, a.map + ".bak")
        json.dump(out, open(a.map, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        print(f"\n{a.map} 저장" + (" (방향 확인 완료)" if "checked" in out and a.nudge else ""))
        if any("뒤집" in v for v in answers.values()):
            print("방향을 바꿨으니 한 번 더 --nudge 로 확인해 보세요.")
finally:
    b.disconnect()
    if link:
        link.close()
