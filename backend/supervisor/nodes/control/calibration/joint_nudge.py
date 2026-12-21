"""관절 방향 확인 (R17 재확인용): 관절 하나를 천천히 갔다가 되돌아오고, 그동안 각도를 8770 서버에 보내 대시보드 3D 팔도 같이 움직이게 함.
사람이 실물 팔과 대시보드 3D 팔을 나란히 보고 '같은 쪽으로 움직였는지' 확인한다 (hw_check --nudge 는 터미널 입력이 필요해서 원격으로는 이걸 씀).

    python backend/supervisor/nodes/control/calibration/joint_nudge.py --backend real --port COM4 --joint shoulder_pan
    python backend/supervisor/nodes/control/calibration/joint_nudge.py --backend real --port COM4 --joint elbow_flex --deg -5
    python backend/supervisor/nodes/control/calibration/joint_nudge.py --joint wrist_roll --deg 45            # 가짜 팔

동작: --deg 만큼 --go 초 동안 가고, --hold 초 멈추고, --go 초 동안 되돌아오고, --hold 초 멈춤. --reps 번 되풀이.
기대 결과 (2026-12-21 실물): 다섯 관절 모두 실물과 3D 가 같은 쪽 · 끝 위치 오차 0.5° 안 · 다른 관절 흔들림 1° 안.
펜이 태블릿 쪽으로 내려가는 방향이면 --deg 부호를 바꾼다 (home 에서 shoulder_lift·elbow_flex·wrist_flex 는 - 가 펜을 올림).
elbow_flex 는 쉬는 자세가 보정 범위 끝이라 + 로는 안 움직일 수 있음 (그래서 - 로).
F4 를 누르면 그 자리에서 멈춤. 끝나도 토크 유지 (robot_drive 기본, KEEP_TORQUE=0 이면 끔).
"""
import argparse, os, sys, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)
import robot_link as rl                                            # noqa: E402
from so101_control.backends import JointMap                        # noqa: E402
from so101_control.kinematics import JOINT_NAMES                   # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument("--backend", default="fake", choices=["fake", "real"])
ap.add_argument("--port")
ap.add_argument("--joint", default="shoulder_pan", choices=list(JOINT_NAMES))
ap.add_argument("--deg", type=float, default=5.0, help="움직일 각도 (부호 = 방향)")
ap.add_argument("--go", type=float, default=3.0, help="가는 데·오는 데 걸리는 초")
ap.add_argument("--hold", type=float, default=2.0, help="끝과 처음에서 멈추는 초")
ap.add_argument("--reps", type=int, default=1)
a = ap.parse_args()
if a.backend == "real" and not a.port:
    raise SystemExit("--backend real 에는 --port 가 필요해요 (예: --port COM4)")

i = list(JOINT_NAMES).index(a.joint)
link = rl.SimLink(who="joint_nudge").start()
b = rl.make_real_backend(a.port, "so101_pen", JointMap.load("joint_map.json")) if a.backend == "real" else rl.FakeBackend()
b.connect()
DT = 0.05
try:
    q = np.array(b.read_joints(), float)
    print(f"{a.joint} 시작 {np.degrees(q[i]):.2f}°", flush=True)
    b.start_clock(0.0)
    t0 = time.time()
    go, hold = max(2, int(a.go / DT)), max(1, int(a.hold / DT))
    for _ in range(a.reps):
        for seg in (np.linspace(0, a.deg, go), [a.deg] * hold, np.linspace(a.deg, 0, go), [0.0] * hold):
            for s in seg:
                if link.estop:
                    raise SystemExit(f"정지: {link.estop_msg or 'F4'}")
                w = q.copy(); w[i] += np.radians(s)
                t = time.time() - t0
                b.send_joints(w, t)
                if link.ok:
                    link.push(q=[float(v) for v in b.read_joints()[:5]], target=[float(v) for v in w[:5]], t=t)
                time.sleep(DT)
    e = np.array(b.read_joints(), float)
    other = max(abs(np.degrees(e[k] - q[k])) for k in range(5) if k != i)
    print(f"{a.joint} 끝 {np.degrees(e[i]):.2f}° (오차 {np.degrees(e[i] - q[i]):+.2f}°) · 다른 관절 최대 {other:.2f}°")
    print("실물 팔과 대시보드 3D 팔이 같은 쪽으로 움직였는지 눈으로 확인하세요. 반대면 joint_map.json 의 sign 을 뒤집습니다 (hw_check --nudge).")
finally:
    b.disconnect()
    link.close()
