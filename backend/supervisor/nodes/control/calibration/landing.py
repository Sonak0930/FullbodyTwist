"""천천히 착지 (line_check --land slow): 시작점 위에 서서 실제 펜끝을 재고 → xy 를 미리 옮기고 → z 만 천천히 내리다 닿는 순간 멈춤 → 잠깐 섰다가 획.
닿기 전에만 xy 를 고치고, 닿은 뒤에는 xy 를 건드리지 않음 (닿은 채 옮기면 그게 갈고리).

펜끝 재기: 태블릿이 호버 좌표를 주면 그걸 씀(처짐·태블릿 위치까지 다 들어 있는 진짜 값), 못 주면 엔코더 FK
(명령 대비 서보가 덜 따라온 몫만 보임. 처짐 선보정 sag.json 은 일부러 넣은 값이라 오차로 치지 않음).

    python backend/supervisor/nodes/control/calibration/landing.py        # 자체 확인 (팔 없이)
"""
import os, sys, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path[:0] = [HERE, os.path.dirname(HERE)]
from so101_control.controller import Plan

DT = 0.02


def _pen(pen):
    r = pen.read()
    return r if r and "bx" in r and r.get("state") in ("hover", "down") else None


def _touching(r):
    return bool(r) and (r.get("state") == "down" or float(r.get("p", 0) or 0) > 0)


def tip_err(ctrl, backend, pen, cmd, target, n=10):
    """(실제 펜끝 − 있어야 할 자리) 와 출처. 태블릿 호버 n 번 중앙값 우선, 없으면 엔코더 FK."""
    got = []
    for _ in range(n):
        r = _pen(pen)
        if r:
            got.append((r["bx"], r["by"]))
        time.sleep(DT)
    if len(got) >= n // 2:
        return np.median(got, 0) - target, "tablet"
    from robot_link import sag_features
    enc = np.asarray(backend.read_joints(), float)
    q = np.array(ctrl.q, float)
    goal = q.copy()
    sag = getattr(backend, "sag", None)
    if sag is not None:
        goal[:5] += np.clip(sag @ sag_features(q), -np.radians(6), np.radians(6))
    est = q.copy()
    est[:5] += enc[:5] - goal[:5]                       # 서보가 덜 따라온 몫만
    p, _ = ctrl.arm.fk_mm(est)
    bx, by, _ = ctrl.tablet.robot_to_work(p)
    return np.array([bx, by]) - cmd, "encoder"


def _go(ctrl, pts3, speed, label, pen=False):
    p = Plan()
    p.add(label, pen, ctrl._line(pts3, speed, ctrl.q, ctrl.t))
    return ctrl.execute(p)


def _creep(ctrl, backend, pen, x, y, z0, z1, speed, stop_on_touch):
    """z0 → z1 을 DT 마다 한 걸음씩. stop_on_touch 면 닿는 걸음에서 멈추고 (z, 펜값) 돌려줌. 끊기면 None."""
    n = max(1, int(np.ceil(abs(z1 - z0) / (speed * DT))))
    backend.start_clock(ctrl.t)
    q = ctrl.q
    for k in range(1, n + 1):
        z = z0 + (z1 - z0) * k / n
        q = ctrl.solve(x, y, z, q)
        why = ctrl.interrupt() if ctrl.interrupt else None
        if why or ctrl.halted or ctrl.stopped:
            ctrl.halt(why or "정지 요청")
            return None
        backend.send_joints(q, ctrl.t + DT)
        ctrl.q, ctrl.t = np.asarray(q), ctrl.t + DT
        if stop_on_touch:
            r = pen.read()
            if _touching(r):
                return z, r
    return z1, (pen.read() if stop_on_touch else None)


def faded(path, delta, fade_mm):
    """획 앞쪽 fade_mm 에 걸쳐 착지 보정 delta 를 0 으로 (코사인으로 부드럽게). 급히 빼면 그게 또 갈고리."""
    path = np.asarray(path, float)
    s = np.r_[0.0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
    w = 0.5 + 0.5 * np.cos(np.pi * np.clip(s / fade_mm, 0, 1)) if fade_mm > 0 else (s == 0).astype(float)
    return path + np.outer(w, delta)


def land_and_stroke(ctrl, backend, pen, path, target, speed, hover=10.0, land_speed=1.5, press=0.5,
                    dwell=0.5, floor=-4.0, limit=8.0, fade=15.0, tries=2):
    """path = 팔에 보낼 꺾은선(보정 들어간), target = 태블릿에 찍혀야 할 시작점. 기록(dict) 돌려줌. 끊기면 ok=False."""
    c = ctrl.cfg
    log = {"hover_mm": hover, "land_speed": land_speed, "press_mm": press, "dwell_s": dwell, "floor_mm": floor, "fade_mm": fade, "ok": False}
    x0, y0 = path[0]
    target = np.asarray(target, float)
    p = Plan()
    p.add("land:travel", False, ctrl._joint_move(ctrl.q, ctrl.solve(x0, y0, c.lift_mm, ctrl.q), ctrl.t))
    if not ctrl.execute(p) or not _go(ctrl, [(x0, y0, c.lift_mm), (x0, y0, hover)], c.descend_speed, "land:descend"):
        return log
    delta, log["steps"] = np.zeros(2), []
    for k in range(tries + 1):                       # 재고 → 고치고, 최대 tries 번
        time.sleep(dwell)
        cmd = np.array([x0, y0]) + delta
        err, src = tip_err(ctrl, backend, pen, cmd, target)
        log["steps"].append({"cmd": cmd.round(2).tolist(), "err": err.round(2).tolist(), "src": src})
        if k == tries or np.linalg.norm(err) < 0.3:
            break
        new = np.clip(delta - err, -limit, limit)
        if not _go(ctrl, [(*cmd, hover), (*(np.array([x0, y0]) + new), hover)], c.approach_speed, "land:shift"):
            return log
        delta = new
    log["delta"] = delta.round(2).tolist()
    lx, ly = np.array([x0, y0]) + delta
    hit = _creep(ctrl, backend, pen, lx, ly, hover, floor, land_speed, True)
    if hit is None:
        return log
    z_c, r = hit
    log["contact"] = {"z": round(float(z_c), 2), "p": r and r.get("p"), "bx": r and r.get("bx"), "by": r and r.get("by")}
    if not _touching(r):                             # 바닥까지 내려도 안 닿음 → 들고 끝
        log["error"] = f"바닥 {floor} mm 까지 내려도 안 닿음"
        _go(ctrl, [(lx, ly, z_c), (lx, ly, c.lift_mm)], c.approach_speed * 2, "land:abort")
        return log
    z_d = max(z_c - press, floor)
    if _creep(ctrl, backend, pen, lx, ly, z_c, z_d, land_speed, False) is None:
        return log
    time.sleep(dwell)
    err, src = tip_err(ctrl, backend, pen, np.array([lx, ly]), target)
    log["settled"] = {"z": round(float(z_d), 2), "err": err.round(2).tolist(), "src": src}     # 기록만, 닿은 채 옮기지 않음
    pts = [(x, y, z_d) for x, y in faded(path, delta, fade)]                    # 획 내내 높이 = 닿은 높이 − press
    if not _go(ctrl, pts, speed, "land:stroke", True):
        return log
    xe, ye = pts[-1][:2]
    log["ok"] = _go(ctrl, [(xe, ye, z_d), (xe, ye, c.lift_mm)], c.approach_speed * 2, "land:lift")
    return log


if __name__ == "__main__":
    path = [(0.0, 0.0), (10.0, 0.0), (20.0, 0.0), (40.0, 0.0)]
    out = faded(path, np.array([2.0, -3.0]), 15.0)
    assert np.allclose(out[0], (2, -3)) and np.allclose(out[2:], path[2:]), out     # 처음엔 다, 15 mm 넘으면 0
    assert abs(out[1][1] - 0) > 0 and abs(out[1][1]) < 3                             # 그 사이엔 부드럽게
    assert _touching({"state": "down", "p": 0}) and _touching({"state": "hover", "p": 0.1}) and not _touching({"state": "hover", "p": 0})
    print("landing selftest ok")
