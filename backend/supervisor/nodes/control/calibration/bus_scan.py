"""서보가 대답을 안 할 때 쓰는 진단 (읽기 전용, 팔은 움직이지 않음).

    python backend/supervisor/nodes/control/calibration/bus_scan.py            # USB 직렬 포트를 모두 찾아서 검사
    python backend/supervisor/nodes/control/calibration/bus_scan.py COM4       # 포트 지정
    python backend/supervisor/nodes/control/calibration/bus_scan.py COM4 --quick   # 1,000,000 baud 만

하는 일: 포트마다 여러 baud 로 ID 0~253 에 PING 을 보내고, 대답한 서보의 전압·온도·위치를 보여 줍니다.
결과로 원인을 좁힙니다:
  - 포트가 아예 없음        → USB 케이블/드라이버(CH343) 문제
  - 포트는 있는데 아무도 대답 안 함 → 서보 전원(12V 어댑터) 꺼짐, 어댑터 점퍼 위치, 버스 케이블
  - 전부 ID 1 하나만 대답    → 새 서보라 ID 설정 전 (한 번에 하나씩 연결해서 ID 를 바꿔야 함)
  - 1~6 이 다 대답          → 정상. 다음은 캘리브레이션.
"""
import argparse, os, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.dirname(HERE))

import serial
from serial.tools import list_ports
from robot_link import StsBus, _packet, INST_PING

BAUDS = [1_000_000, 500_000, 250_000, 128_000, 115_200, 57_600, 38_400]


def ports():
    out = []
    for p in list_ports.comports():
        if p.device.upper() in ("COM1", "COM2") and not p.vid:
            continue                                  # 메인보드 내장 직렬 포트
        out.append(p)
    return out


def scan(dev, baud):
    try:
        ser = serial.Serial(dev, baud, timeout=0.001, write_timeout=0.1)
    except Exception as e:
        print(f"  {dev} 를 열 수 없음: {e}")
        print("  → 다른 프로그램(시뮬레이터 서버, LeRobot, 다른 터미널)이 포트를 쥐고 있으면 닫고 다시 해 주세요.")
        return None
    bus = StsBus(ser)
    found = []
    t = 0.012 if baud >= 250_000 else 0.03
    for sid in range(0, 254):
        ser.reset_input_buffer()
        ser.write(_packet(sid, INST_PING))
        r = bus._rx(t)
        if r and r[0] == sid:
            found.append(sid)
    info = {}
    for sid in found:
        d = bus.read(sid, 56, 8)          # 위치2 속도2 부하2 전압1 온도1
        if d:
            info[sid] = dict(pos=d[0] | d[1] << 8, volt=d[6] / 10, temp=d[7])
    ser.close()
    return found, info


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("port", nargs="?")
    ap.add_argument("--quick", action="store_true")
    a = ap.parse_args()

    if a.port:
        devs = [a.port]
    else:
        ps = ports()
        print("찾은 USB 직렬 포트:")
        for p in ps:
            print(f"  {p.device}  {p.description}  VID={p.vid and hex(p.vid)}")
        if not ps:
            print("  (없음) → 서보 어댑터 USB 가 이 PC 에 안 꽂혔거나 CH343 드라이버가 없어요.")
            return
        devs = [p.device for p in ps]

    for dev in devs:
        print(f"\n== {dev} ==")
        any_found = False
        for baud in (BAUDS[:1] if a.quick else BAUDS):
            r = scan(dev, baud)
            if r is None:
                break
            found, info = r
            if not found:
                print(f"  {baud:>9,} baud: 대답 없음")
                continue
            any_found = True
            print(f"  {baud:>9,} baud: ID {found} 대답")
            for sid, v in info.items():
                print(f"      ID {sid:3d}: 전압 {v['volt']:.1f} V  온도 {v['temp']} °C  위치 {v['pos']}")
        if not any_found:
            print("  → 아무 서보도 대답 안 함. 확인할 것: 서보 전원(12V/5V 어댑터) 켜짐?"
                  " 어댑터 점퍼가 B(USB) 쪽? 어댑터↔첫 서보 3핀 케이블 꽂힘?")


if __name__ == "__main__":
    main()
