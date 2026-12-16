"""떨림 측정: 화면 위 15 mm 에서 가까운 줄·먼 줄을 옆으로 긋고 멈추며, 서보 각도로 계산한 펜 끝 높이가 얼마나 흔들리는지 잼.
펜은 닿지 않게 움직임. 그런데도 태블릿이 접촉을 읽으면 '서보는 모르는 처짐·휨'.

    python backend/supervisor/nodes/control/calibration/shake_check.py                          # 가짜 팔
    python backend/supervisor/nodes/control/calibration/shake_check.py --backend real --port COM4
"""
import argparse, json, os, sys, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path[:0] = [HERE, os.path.dirname(HERE)]
import calibrate as cb                                  # noqa: E402
import robot_link as rl                                 # noqa: E402
from press_check import PenReader                       # noqa: E402
from so101_control.controller import ease              # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument("--backend", default="fake", choices=["fake", "real"])
ap.add_argument("--port")
ap.add_argument("--height", type=float, default=15.0)
ap.add_argument("--speed", type=float, default=40.0, help="옆으로 가는 속도 mm/s")
ap.add_argument("--ease", type=float, default=0.3, help="가감속 시간 s (0.001 = 거의 일정 속도)")
a = ap.parse_args()

jm = cb.JointMap.load("joint_map.json")
tab = cb.Tablet(**{k: v for k, v in json.load(open("tablet_pose.json")).items() if k in ("tilt", "dist", "side")})
arm = cb.Arm()
link = rl.SimLink(who="shake_check").start()
b = rl.make_real_backend(a.port, "so101_pen", jm) if a.backend == "real" else rl.FakeBackend(joint_map=jm)
pen = PenReader("http://127.0.0.1:8770") if a.backend == "real" else PenReader(fake=b.fake)
b.connect()


def height_now():
    return tab.robot_to_work(arm.fk_mm(np.asarray(b.read_joints(), float))[0])[2]


def touching():
    r = pen.read()
    return bool(r and r.get("state") == "down")


try:
    mv = cb.Mover(b, link)
    mv.go(np.array(cb.HOME, float))
    for label, by in (("가까운 줄", 35.0), ("먼 줄", 165.0)):
        q = arm.ik(tab.work_to_robot(60, by, a.height), -tab.normal, np.array(cb.HOME, float)).q
        mv.go(q)
        z, touch = [], 0
        _, dist = ease(180.0, a.speed, 50, a.ease)
        for k, d in enumerate(dist, 1):                 # 옆으로 직선 이동 (50 Hz)
            link.check()
            q = arm.ik(tab.work_to_robot(60 + d, by, a.height), -tab.normal, q).q
            mv.t += mv.dt
            b.send_joints(q, mv.t)
            if k % 3 == 0:
                z.append(height_now())
                touch += touching()
        hold, t_end = [], time.monotonic() + 3.0
        while time.monotonic() < t_end:                 # 멈춰 있기
            hold.append(height_now())
            touch += touching()
            time.sleep(0.02)
        mv.settle(0.1)
        load = max((abs(s.get("load", 0)) for s in b.extras()), default=0) if hasattr(b, "extras") else 0
        print(f"{label} (y={by:.0f}): 이동 중 높이 {min(z):+.1f} ~ {max(z):+.1f} mm (명령 {a.height:+.0f}) · "
              f"정지 중 흔들림 폭 {max(hold) - min(hold):.2f} mm, 평균 {np.mean(hold):+.1f} mm · 접촉 {touch}회 · 부하 최대 {load:.0f}%")
    mv.go(np.array(cb.HOME, float))
finally:
    b.disconnect()
    link.close()
