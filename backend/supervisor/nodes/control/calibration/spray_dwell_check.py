"""스프레이 머묾 확인 (R16 재확인용): 펜을 작업판 한 점에 대고 몇 초 머문 뒤 옆으로 끌고 들어 올림.
태블릿에서 T8 스프레이를 골라 둔 상태로 돌리고 (예: tablet.html?tool=07_airless_spray_gun), 머무는 동안 태블릿 화면을 본다.

    python backend/supervisor/nodes/control/calibration/spray_dwell_check.py --backend real --port COM4
    python backend/supervisor/nodes/control/calibration/spray_dwell_check.py --backend real --port COM4 --at 150,100 --dwell 4 --drag 40
    python backend/supervisor/nodes/control/calibration/spray_dwell_check.py                                   # 가짜 팔 (흐름만)

기대 결과 (2026-12-21 실물): 머문 자리의 회색 프라이머가 시간이 갈수록 짙어짐 (0.5 s 옅음 → 3.8 s 확실히 짙음),
끈 쪽으로도 이어서 칠해짐. 분무 폭(40 cm, 2배 화면)이 넓어 한 자리에 머물면 용접부 띠 밖 흰 도장까지 덮는 점은 알고 볼 것.
DOWN/DRAG/UP 시각(epoch s)을 찍으니 화면 캡처와 맞춰 볼 수 있음. 누름 깊이는 tablet_pose.json press_mm (없으면 2.0).
F4 를 누르면 그 자리에서 멈춤. 끝나도 토크 유지 (robot_drive 기본).
"""
import argparse, json, os, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)
sys.path[:0] = [HERE, os.path.dirname(HERE)]
import robot_link as rl                                            # noqa: E402
from so101_control.controller import ArmController, Plan           # noqa: E402
from so101_control.frames import Tablet                            # noqa: E402
from so101_control.backends import JointMap                        # noqa: E402
from press_check import move                                       # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument("--backend", default="fake", choices=["fake", "real"])
ap.add_argument("--port")
ap.add_argument("--at", default="150,100", help="머물 자리 (작업 영역 mm)")
ap.add_argument("--dwell", type=float, default=4.0, help="머무는 초")
ap.add_argument("--drag", type=float, default=40.0, help="머문 뒤 +x 로 끄는 길이 mm (0 = 안 끎)")
a = ap.parse_args()
real = a.backend == "real"
if real and not a.port:
    raise SystemExit("--backend real 에는 --port 가 필요해요 (예: --port COM4)")

x, y = (float(v) for v in a.at.split(","))
tp = json.load(open("tablet_pose.json")) if real and os.path.exists("tablet_pose.json") else {}
link = rl.SimLink(who="spray_dwell_check").start()
b = rl.make_real_backend(a.port, "so101_pen", JointMap.load("joint_map.json")) if real else rl.FakeBackend()
b.connect()
try:
    ctrl = ArmController(backend=b, tablet=Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp}))
    ctrl.interrupt = lambda: link.take_stop()
    d = float(tp.get("press_mm", 2.0))
    ctrl.home()
    q_air = ctrl.solve(x, y, ctrl.cfg.lift_mm, ctrl.q)
    pl = Plan(); pl.add("air", False, ctrl._joint_move(ctrl.q, q_air, ctrl.t)); ctrl.execute(pl)
    move(ctrl, [(x, y, ctrl.cfg.lift_mm), (x, y, -d)], 8.0)
    print("DOWN", time.time(), flush=True)
    end = time.time() + a.dwell
    while time.time() < end:
        if ctrl.halted or link.estop:
            raise SystemExit(f"정지: {ctrl.halted or link.estop_msg}")
        time.sleep(0.05)
    x1 = x + a.drag
    if a.drag > 0:
        print("DRAG", time.time(), flush=True)
        move(ctrl, [(x, y, -d), (x1, y, -d)], 20.0)
    print("UP", time.time(), flush=True)
    move(ctrl, [(x1, y, -d), (x1, y, ctrl.cfg.lift_mm)], 15.0)
    ctrl.home()
    if ctrl.halted:
        print("정지:", ctrl.halted)
finally:
    b.disconnect()
    link.close()
