"""처짐 지도: 화면 위 여러 자세에서 '명령 각도 − 서보가 실제로 간 각도' 를 재서 sag.json 에 저장.
다음부터 robot_link.StsBackend 가 목표에 이만큼 미리 더해서 보냄 (파일을 지우면 꺼짐). 펜은 닿지 않게 움직임.

    python backend/supervisor/nodes/control/calibration/sag_map.py --selftest
    python backend/supervisor/nodes/control/calibration/sag_map.py --port COM4
"""
import argparse, json, os, sys, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path[:0] = [HERE, os.path.dirname(HERE)]
import calibrate as cb                                  # noqa: E402
import robot_link as rl                                 # noqa: E402


def fit(Q, D):
    """Q: 자세(n×5, rad), D: 처짐(n×5, rad) → W(5×7). 약한 ridge 로 비슷한 자세끼리의 불안정을 막음"""
    F = np.array([rl.sag_features(q) for q in Q])
    return np.linalg.solve(F.T @ F + 1e-4 * np.eye(F.shape[1]), F.T @ D).T


def selftest():
    rng = np.random.default_rng(0)
    Q = rng.uniform(-1.2, 1.2, (30, 5))
    W = rng.uniform(-0.03, 0.03, (5, 7))
    D = np.array([W @ rl.sag_features(q) for q in Q])
    got = np.array([fit(Q, D) @ rl.sag_features(q) for q in Q])
    assert np.degrees(np.abs(got - D)).max() < 0.1, "fit 실패"
    print("selftest ok")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port")
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args()
    if a.selftest:
        return selftest()
    jm = cb.JointMap.load("joint_map.json")
    tab = cb.Tablet(**{k: v for k, v in json.load(open("tablet_pose.json")).items() if k in ("tilt", "dist", "side")})
    arm = cb.Arm()
    link = rl.SimLink(who="sag_map").start()
    b = rl.make_real_backend(a.port, "so101_pen", jm)
    b.sag = None                                        # 재는 동안은 보정 없이
    b.connect()
    Q, D = [], []
    try:
        mv = cb.Mover(b, link)
        mv.go(np.array(cb.HOME, float))
        q = np.array(cb.HOME, float)
        for by in (35.0, 100.0, 165.0):
            for bx in (40.0, 95.0, 150.0, 205.0, 260.0):
                for h in (40.0, 15.0):                  # 위에서 아래로 내려와 멈춤
                    q = arm.ik(tab.work_to_robot(bx, by, h), -tab.normal, q).q
                    mv.go(q)
                    mv.settle(0.6)
                    got = np.mean([np.asarray(b.read_joints(), float)[:5] for _ in range(10)], axis=0)
                    Q.append(np.array(q[:5], float)); D.append(Q[-1] - got)
                    z = tab.robot_to_work(arm.fk_mm(got)[0])[2]
                    print(f"({bx:3.0f},{by:3.0f}) 명령 높이 {h:2.0f} → 실제 {z:5.1f} mm")
        mv.go(np.array(cb.HOME, float))
    finally:
        try:                    # 오류로 끝나도 힘을 끄기 전에 기본 자세로 (화면 위에서 끄면 팔이 펜째 떨어짐)
            mv.go(np.array(cb.HOME, float))
        except BaseException:
            pass
        b.disconnect()
        link.close()
    Q, D = np.array(Q), np.array(D)
    W = fit(Q, D)
    res = D - np.array([W @ rl.sag_features(x) for x in Q])
    print(f"처짐 각도 평균(°): {np.round(np.degrees(D.mean(0)), 2)} · 맞춘 뒤 남는 오차(°, RMS): {np.round(np.degrees(np.sqrt((res**2).mean(0))), 2)}")
    json.dump({"W": W.tolist(), "time": time.strftime("%Y-%m-%d %H:%M"), "n": len(Q)}, open("sag.json", "w"))
    print("저장: sag.json")


if __name__ == "__main__":
    main()
