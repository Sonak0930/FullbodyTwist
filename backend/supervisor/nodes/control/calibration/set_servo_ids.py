"""SO-101 (서보 5개, 그리퍼 없음) 서보 ID 설정. pyserial 만 있으면 됨.

    python backend/supervisor/nodes/control/calibration/set_servo_ids.py COM4

서보를 한 번에 하나만 어댑터에 연결하고, 화면이 시키는 대로 Enter 를 누르면
그 서보의 ID 를 바꿔서 서보 안(EEPROM)에 저장합니다. 팔은 움직이지 않습니다(토크 안 켬).
보드레이트는 1,000,000 그대로 둡니다.

  ID 1 shoulder_pan   (어깨 회전, 맨 아래)
  ID 2 shoulder_lift  (어깨 들기)
  ID 3 elbow_flex     (팔꿈치)
  ID 4 wrist_flex     (손목 굽힘)
  ID 5 wrist_roll     (손목 회전, 맨 끝)
"""
import sys, time
import serial

BAUD = 1_000_000
ADDR_ID, ADDR_LOCK, ADDR_TORQUE = 5, 55, 40
JOINTS = [(5, "wrist_roll (손목 회전, 맨 끝)"), (4, "wrist_flex (손목 굽힘)"),
          (3, "elbow_flex (팔꿈치)"), (2, "shoulder_lift (어깨 들기)"),
          (1, "shoulder_pan (어깨 회전, 맨 아래)")]


def chk(b):
    return (~sum(b)) & 0xFF


def packet(sid, inst, params=()):
    body = [sid, len(params) + 2, inst, *params]
    return bytes([0xFF, 0xFF, *body, chk(body)])


def rx(ser, timeout=0.02):
    end, buf = time.monotonic() + timeout, b""
    while time.monotonic() < end:
        buf += ser.read(max(1, ser.in_waiting or 1))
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


def ping(ser, sid):
    ser.reset_input_buffer()
    ser.write(packet(sid, 0x01))
    r = rx(ser, 0.012)
    return bool(r and r[0] == sid)


def write(ser, sid, addr, val):
    ser.reset_input_buffer()
    ser.write(packet(sid, 0x03, (addr, val & 0xFF)))
    r = rx(ser, 0.05)
    return bool(r and r[0] == sid and r[1] == 0)


def scan(ser):
    return [s for s in range(0, 254) if ping(ser, s)]


def main():
    if len(sys.argv) < 2:
        print("사용법: python backend/supervisor/nodes/control/calibration/set_servo_ids.py COM4")
        return
    ser = serial.Serial(sys.argv[1], BAUD, timeout=0.001, write_timeout=0.1)
    print("서보 ID 설정 (5개). 각 단계에서: 12V 전원 뽑기 → 그 서보 하나만 어댑터에 연결 → 전원 꽂기 → Enter")
    for new_id, name in JOINTS:
        while True:
            input(f"\n[{name}] 서보 하나만 연결했으면 Enter (끝내려면 Ctrl+C)…")
            found = scan(ser)
            if len(found) != 1:
                print(f"  대답한 ID: {found or '없음'} → 서보가 정확히 하나만 연결돼 있어야 해요. 전원·케이블 확인 후 다시.")
                continue
            old = found[0]
            if old == new_id:
                print(f"  이미 ID {new_id} 예요. 다음으로.")
                break
            write(ser, old, ADDR_TORQUE, 0)
            ok = write(ser, old, ADDR_LOCK, 0)                  # EEPROM 잠금 풀기
            ok = write(ser, old, ADDR_ID, new_id) and ok
            time.sleep(0.05)
            ok = write(ser, new_id, ADDR_LOCK, 1) and ok         # 다시 잠금 (저장)
            time.sleep(0.05)
            if ping(ser, new_id) and not ping(ser, old):
                print(f"  ID {old} → {new_id} 완료")
                break
            print(f"  실패한 것 같아요 (응답 ok={ok}). 다시 해 볼게요.")
    print("\n5개 모두 완료. 이제 원래대로 모두 연결하고 bus_scan_standalone.py COM4 --quick 로 ID [1,2,3,4,5] 확인하세요.")
    ser.close()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\n중단했어요.")
