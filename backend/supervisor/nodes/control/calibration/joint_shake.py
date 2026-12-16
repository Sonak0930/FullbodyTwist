"""관절(모터)별 떨림: 선을 긋는 동안 명령 각도(50 Hz)와 실제 각도(되도록 빨리)를 기록.
떨림 = (실제 − 명령) 에서 0.25 초 이동평균(느린 뒤처짐·처짐)을 뺀 나머지. 공중(15 mm 위)과 그리기(누름 2.5) 를 따로 잼.

    python backend/supervisor/nodes/control/calibration/joint_shake.py --selftest
    python backend/supervisor/nodes/control/calibration/joint_shake.py --backend real --port COM4
"""
import argparse, json, os, sys, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path[:0] = [HERE, os.path.dirname(HERE)]

LINES = [((70, 100), (230, 100)), ((150, 60), (150, 145))]
RATE = 200.0
NAMES = ["1 바닥 회전", "2 어깨", "3 팔꿈치", "4 손목 굽힘", "5 손목 회전"]


def shake(t, e):
    """시각 t (s), 오차 e (°, [표본, 관절]) → (떨림 RMS °, 주 진동 Hz). 앞뒤 0.4 초(출발·정지)는 버림"""
    g = np.arange(t[0], t[-1], 1 / RATE)
    x = np.column_stack([np.interp(g, t, e[:, j]) for j in range(e.shape[1])])
    k = int(0.25 * RATE) | 1
    pad = np.pad(x, ((k // 2, k // 2), (0, 0)), mode="edge")
    trend = np.column_stack([np.convolve(pad[:, j], np.ones(k) / k, "valid") for j in range(x.shape[1])])
    h = (x - trend)[int(0.4 * RATE):-int(0.4 * RATE)]
    spec = np.abs(np.fft.rfft(h, axis=0))
    f = np.fft.rfftfreq(len(h), 1 / RATE)
    spec[f < 2] = 0
    return np.sqrt(np.mean(h ** 2, axis=0)), f[spec.argmax(axis=0)]


def selftest():
    t = np.linspace(0, 6, 900)
    e = np.column_stack([0.3 * t + 0.2 * np.sin(2 * np.pi * 8 * t), 0.5 * t])
    rms, hz = shake(t, e)
    assert abs(rms[0] - 0.2 / np.sqrt(2)) < 0.03 and abs(hz[0] - 8) < 0.5 and rms[1] < 0.01, (rms, hz)
    print("selftest ok")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backend", default="fake", choices=["fake", "real"])
    ap.add_argument("--port")
    ap.add_argument("--air", action="store_true", help="공중에서만 (펜이 안 닿음)")
    ap.add_argument("--repeat", type=int, default=1, help="선마다 되풀이 횟수 (반복 차이 확인용)")
    ap.add_argument("--acc", type=int, help="서보 가속도 설정(레지스터 41)을 이 실행 동안만 바꿈 (연결할 때마다 40으로 돌아감)")
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args()
    if a.selftest:
        return selftest()

    import robot_link as rl
    from so101_control.controller import ArmController
    from so101_control.frames import Tablet
    from so101_control.backends import JointMap

    real = a.backend == "real"
    tp = json.load(open("tablet_pose.json"))
    tablet = Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})
    link = rl.SimLink(who="joint_shake").start()
    if real and not link.ok:
        raise SystemExit("시뮬레이터 서버가 꺼져 있어요 (비상 정지가 안 됨) → 팔을 움직이지 않음")
    b = rl.make_real_backend(a.port, "so101_pen", JointMap.load("joint_map.json")) if real else rl.FakeBackend()
    b.connect()
    if real and a.acc is not None:
        for i in b.ids:
            b.bus.write_byte(i, 41, a.acc)
    p_val = f"P{b.bus.read(1, 21, 1)[0]} D{b.bus.read(1, 22, 1)[0]} 가속도{b.bus.read(1, 41, 1)[0]}" if real else "-"      # 서보의 지금 P 값 (servo_p.py 로 바꿈)
    out, load = {}, {}
    try:
        ctrl = ArmController(backend=b, tablet=tablet)
        ctrl.interrupt = lambda: link.take_stop()

        def record(samples):
            """계획의 관절 명령을 제때 보내면서, 사이사이 실제 각도를 계속 읽음"""
            ts, err, peak = [], [], np.zeros(5)
            start, base = time.monotonic(), samples[0][0]
            for n, (t, q) in enumerate(samples):
                if link.take_stop():
                    raise SystemExit("정지 요청")
                while time.monotonic() - start < t - base:
                    time.sleep(0.0005)
                b.send_joints(q, b.t0 and time.perf_counter() - b.t0 or t) if not hasattr(b, "bus") else b.bus.sync_write2(rl.ADDR_GOAL, b._goal(q))
                nxt = samples[n + 1][0] - base if n + 1 < len(samples) else t - base
                while True:
                    now = time.monotonic() - start
                    got = np.degrees(b.read_joints()[:5])
                    if hasattr(b, "bus"):
                        b._guard()
                        peak = np.maximum(peak, [abs(rl.decode_present(b._regs[i])["load"]) for i in b.ids])
                    # 명령은 앞뒤 점 사이를 직선으로 이어서 비교 (계단 모양이 떨림으로 잡히지 않게)
                    want = np.degrees([np.interp(base + now, [s[0] for s in samples[max(0, n - 1):n + 2]], [s[1][j] for s in samples[max(0, n - 1):n + 2]]) for j in range(5)])
                    if np.abs(got - want).max() > 15:
                        raise SystemExit("명령보다 15° 넘게 뒤처짐 → 중단")
                    ts.append(now)
                    err.append(got - want)
                    if time.monotonic() - start >= nxt - 0.002:
                        break
            return np.array(ts), np.array(err), peak

        ctrl.home()
        for i, (p0, p1) in enumerate(LINES):
            for phase, press in ((("공중", -15.0),) if a.air else (("공중", -15.0), ("그리기", 2.5))):
                ctrl.cfg.press_mm, ctrl.cfg.lead_mm = press, 0.0
                plan = ctrl.plan_strokes([[p0, p1]], speed=20.0, t0=ctrl.t)
                samples = []
                for label, _, seg in plan.segments:
                    if label.endswith(":stroke"):
                        samples = seg
                    else:                                      # 선 앞뒤 동작은 평소대로
                        if label.endswith(":lift"):
                            ts, err, peak = record(samples)
                            ctrl.q, ctrl.t = samples[-1][1], samples[-1][0]
                        b.start_clock(ctrl.t)
                        for t, q in seg:
                            if link.take_stop():
                                raise SystemExit("정지 요청")
                            b.send_joints(q, t)
                            ctrl.q, ctrl.t = q, t
                rms, hz = shake(ts, err)
                mid = samples[len(samples) // 2][1]
                tip = []
                for j in range(5):                             # 이 관절이 떨림 RMS 만큼 돌면 펜 끝이 움직이는 거리
                    q2 = np.array(mid, float)
                    q2[j] += np.radians(rms[j])
                    tip.append(float(np.linalg.norm(ctrl.arm.fk_mm(q2)[0] - ctrl.arm.fk_mm(mid)[0])))
                out[(i, phase)] = (rms, hz, np.array(tip), peak, np.abs(err).mean(0))
                print(f"선 {i + 1} {phase}: 읽기 {len(ts) / ts[-1]:.0f} Hz · 떨림 ° {np.round(rms, 3).tolist()} · 펜끝 mm {np.round(tip, 2).tolist()}")
        ctrl.home()
    finally:
        b.disconnect()
        link.close()

    rows = []
    for phase in (("공중",) if a.air else ("공중", "그리기")):
        sel = [v for (i, p), v in out.items() if p == phase]
        for j, name in enumerate(NAMES):
            rows.append([phase, name, round(float(np.mean([v[0][j] for v in sel])), 3), round(float(np.mean([v[2][j] for v in sel])), 2),
                         round(float(np.median([v[1][j] for v in sel])), 1), round(float(max(v[3][j] for v in sel))), round(float(np.mean([v[4][j] for v in sel])), 2), p_val])
    print("\n구간 · 관절 · 떨림 RMS ° · 펜끝 mm · 주 진동 Hz · 최대 부하 %")
    for r in rows:
        print("  ", r)
    if real:
        path = time.strftime("runs_real/shake_%m%d_%H%M.json")
        json.dump({"title": "관절별 떨림", "cols": ["구간", "관절", "떨림 RMS °", "펜끝 mm", "주 진동 Hz", "최대 부하 %", "평균 뒤처짐 °", "서보 값"], "rows": rows},
                  open(path, "w", encoding="utf-8"), ensure_ascii=False)
        print("저장:", path)


if __name__ == "__main__":
    main()
