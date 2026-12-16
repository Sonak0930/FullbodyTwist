r"""SO-101 (서보 5개) 0점·범위 캘리브레이션. pyserial 만 있으면 됨. LeRobot 의 lerobot-calibrate 와 같은 방식.

    python backend/supervisor/nodes/control/calibration/calibrate_range.py COM4

1) 토크를 끕니다 (팔이 힘없이 처짐 → 손으로 받치고 시작하세요).
2) 팔을 '각 관절 움직임 범위의 가운데' 자세로 손으로 맞추고 Enter → 그 자세가 0° 가 됩니다.
3) 각 관절(손목 회전 빼고)을 끝에서 끝까지 천천히 손으로 움직이면 최소·최대를 기록. 다 했으면 Enter.
4) 서보에 0점(Homing_Offset)·범위를 저장하고, 시뮬레이터가 읽는 캘리브레이션 파일을 씁니다:
     %USERPROFILE%\.cache\huggingface\lerobot\calibration\robots\so101_follower\so101_pen.json
팔에 힘을 주지 않으므로(토크 끔) 전원이 약해도 상관없습니다.
"""
import json, os, sys, time
import serial

try:
    import msvcrt
except ImportError:
    msvcrt = None

BAUD = 1_000_000
NAMES = ["shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll"]
KOR = ["어깨 회전", "어깨 들기", "팔꿈치", "손목 굽힘", "손목 회전"]
IDS = [1, 2, 3, 4, 5]
FULL_TURN = {"wrist_roll"}
A_MIN, A_MAX, A_OFS, A_TORQUE, A_LOCK, A_POS = 9, 11, 31, 40, 55, 56
ROBOT_ID = "so101_pen"


def chk(b):
    return (~sum(b)) & 0xFF


def packet(sid, inst, params=()):
    body = [sid, len(params) + 2, inst, *params]
    return bytes([0xFF, 0xFF, *body, chk(body)])


class Bus:
    def __init__(self, port):
        self.ser = serial.Serial(port, BAUD, timeout=0.001, write_timeout=0.1)

    def rx(self, timeout=0.03):
        end, buf = time.monotonic() + timeout, b""
        while time.monotonic() < end:
            buf += self.ser.read(max(1, self.ser.in_waiting or 1))
            i = buf.find(bytes([0xFF, 0xFF]))
            if i < 0 or len(buf) < i + 4:
                continue
            ln = buf[i + 3]
            if len(buf) < i + 4 + ln:
                continue
            pkt = buf[i + 2:i + 4 + ln]
            if chk(pkt[:-1]) != pkt[-1]:
                buf = buf[i + 2:]
                continue
            return pkt[0], pkt[2], bytes(pkt[3:-1])
        return None

    def ping(self, sid):
        self.ser.reset_input_buffer()
        self.ser.write(packet(sid, 0x01))
        r = self.rx(0.015)
        return bool(r and r[0] == sid)

    def read(self, sid, addr, n):
        for _ in range(3):
            self.ser.reset_input_buffer()
            self.ser.write(packet(sid, 0x02, (addr, n)))
            r = self.rx()
            if r and r[0] == sid and len(r[2]) == n:
                return r[2]
        raise IOError(f"ID {sid} 읽기 실패")

    def write(self, sid, addr, data):
        for _ in range(3):
            self.ser.reset_input_buffer()
            self.ser.write(packet(sid, 0x03, (addr, *data)))
            r = self.rx(0.05)
            if r and r[0] == sid:
                return
        raise IOError(f"ID {sid} 쓰기 실패 (주소 {addr})")

    def write1(self, sid, addr, v):
        self.write(sid, addr, [v & 0xFF])

    def write2(self, sid, addr, v):
        self.write(sid, addr, [v & 0xFF, (v >> 8) & 0xFF])

    def pos(self, sid):
        d = self.read(sid, A_POS, 2)
        return d[0] | d[1] << 8


def enc_sm(v, bit=11):            # Feetech 부호-크기 방식
    return (abs(v) & ((1 << bit) - 1)) | ((1 << bit) if v < 0 else 0)


def key_pressed():
    if msvcrt and msvcrt.kbhit():
        msvcrt.getwch()
        return True
    return False


def main():
    if len(sys.argv) < 2:
        print("사용법: python backend/supervisor/nodes/control/calibration/calibrate_range.py COM4")
        return
    bus = Bus(sys.argv[1])
    missing = [i for i in IDS if not bus.ping(i)]
    if missing:
        print(f"ID {missing} 가 대답하지 않아요. 연결을 확인하세요.")
        return

    input("팔을 손으로 받쳐 주세요. Enter 를 누르면 토크를 끕니다(팔이 처져요)…")
    for i in IDS:
        bus.write1(i, A_TORQUE, 0)
        bus.write1(i, A_LOCK, 0)                      # EEPROM 잠금 해제
        bus.write2(i, A_OFS, 0)                       # 기존 보정 지우기
        bus.write2(i, A_MIN, 0)
        bus.write2(i, A_MAX, 4095)
    time.sleep(0.1)

    input("\n[1단계] 각 관절을 움직임 범위의 '가운데'에 두세요\n"
          "  (팔을 앞으로 세운 L자 비슷한 자세, 손목 회전은 펜이 똑바른 자세). 맞췄으면 Enter…")
    homing = {}
    for i, n in zip(IDS, NAMES):
        p = bus.pos(i)
        homing[n] = p - 2047
        bus.write2(i, A_OFS, enc_sm(homing[n]))
    time.sleep(0.1)
    for i, n in zip(IDS, NAMES):
        print(f"  {n:14s} 0점 오프셋 {homing[n]:+5d}  → 지금 위치 {bus.pos(i)} (2047 근처면 정상)")

    print("\n[2단계] 손목 회전을 뺀 4개 관절을 하나씩 끝에서 끝까지 천천히 움직이세요.")
    print("  억지로 밀지 말고 걸리는 곳까지만. 다 했으면 아무 키나 누르세요.\n")
    lo = {n: 4095 for n in NAMES}
    hi = {n: 0 for n in NAMES}
    if not msvcrt:
        print("  (이 컴퓨터에선 Ctrl+C 로 끝내세요)")
    try:
        while True:
            line = []
            for i, n in zip(IDS, NAMES):
                p = bus.pos(i)
                lo[n], hi[n] = min(lo[n], p), max(hi[n], p)
                if n not in FULL_TURN:
                    line.append(f"{n[:8]} {lo[n]:4d}~{hi[n]:4d}")
            print("\r  " + " | ".join(line), end="", flush=True)
            if key_pressed():
                break
            time.sleep(0.03)
    except KeyboardInterrupt:
        pass
    print()

    calib = {}
    for i, n in zip(IDS, NAMES):
        rmin, rmax = (0, 4095) if n in FULL_TURN else (lo[n], hi[n])
        if n not in FULL_TURN and rmax - rmin < 300:
            print(f"  ⚠ {n} 범위가 너무 좁아요 ({rmin}~{rmax}). 다시 실행해서 그 관절을 끝까지 움직여 주세요.")
            return
        bus.write2(i, A_MIN, rmin)
        bus.write2(i, A_MAX, rmax)
        bus.write1(i, A_LOCK, 1)                       # 저장
        calib[n] = {"id": i, "drive_mode": 0, "homing_offset": homing[n], "range_min": rmin, "range_max": rmax}

    d = os.path.join(os.path.expanduser("~"), ".cache", "huggingface", "lerobot", "calibration", "robots", "so101_follower")
    os.makedirs(d, exist_ok=True)
    path = os.path.join(d, f"{ROBOT_ID}.json")
    json.dump(calib, open(path, "w", encoding="utf-8"), indent=4)
    json.dump(calib, open(f"{ROBOT_ID}_calibration.json", "w", encoding="utf-8"), indent=4)
    print("\n결과:")
    for n in NAMES:
        c = calib[n]
        print(f"  {n:14s} 오프셋 {c['homing_offset']:+5d}  범위 {c['range_min']:4d} ~ {c['range_max']:4d}")
    print(f"\n저장: {path}\n토크는 꺼진 채로 둡니다. 이제 시뮬레이터 서버를 --robot COM4 로 켜서 팔을 손으로 움직여 보세요.")
    bus.ser.close()


if __name__ == "__main__":
    main()
