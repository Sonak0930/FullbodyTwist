"""서보 5개의 P(레지스터 21)·D(22) 값을 보거나 임시로 바꿈. 잠금(55)은 풀지 않음 → 전원을 껐다 켜면 원래 값(32).

    python backend/supervisor/nodes/control/calibration/servo_p.py --port COM4          # 보기
    python backend/supervisor/nodes/control/calibration/servo_p.py --port COM4 --p 16   # 바꾸기 (되돌리기: --p 32)
    python backend/supervisor/nodes/control/calibration/servo_p.py --port COM4 --d 0    # D 바꾸기 (되돌리기: --d 32)
"""
import argparse, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path[:0] = [HERE, os.path.dirname(HERE)]
import robot_link as rl

ap = argparse.ArgumentParser()
ap.add_argument("--port", required=True)
ap.add_argument("--p", type=int, choices=range(8, 33), metavar="8..32")
ap.add_argument("--d", type=int, choices=range(0, 49), metavar="0..48")
a = ap.parse_args()
link = rl.SimLink(who="servo_p").start()
ser = None
try:
    ser = rl.open_port(a.port)
    bus = rl.StsBus(ser)
    for addr, name, want in ((21, "P", a.p), (22, "D", a.d)):
        for i in range(1, 6):
            if want is not None:
                bus.write_byte(i, addr, want)
        got = [(bus.read(i, addr, 1) or [None])[0] for i in range(1, 6)]
        print(name, "=", got)
        if want is not None and any(g != want for g in got):
            raise SystemExit("바뀌지 않은 서보가 있어요")
finally:
    if ser:
        ser.close()
    link.close()
