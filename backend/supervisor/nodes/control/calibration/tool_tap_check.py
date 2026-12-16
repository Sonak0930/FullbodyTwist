"""툴 칸 누르기 시험: 도구 1~8 칸 중심을 차례로 펜으로 누르고, 태블릿이 읽은 자리가 칸 안인지 잼.

    python backend/supervisor/nodes/control/calibration/tool_tap_check.py                                   # 가짜 팔
    python backend/supervisor/nodes/control/calibration/tool_tap_check.py --backend real --port COM4        # 실물 (태블릿 tablet_weld.html 전체화면)
    python backend/supervisor/nodes/control/calibration/tool_tap_check.py --backend real --port COM4 --only 4,7 --reps 3
    python backend/supervisor/nodes/control/calibration/tool_tap_check.py --backend real --port COM4 --dots --press 2.5   # 도구 N 선택 → 점 N 찍기 (N=1~8)

칸 위치 원본: sim_local/tool_buttons.json. 높이는 저장된 보정을 믿지 않고 칸마다 위에서 1 mm 씩 내려 처음 닿는 곳을 찾은 뒤
--press 만큼 더 누름 (태블릿 높이·기울기가 바뀌어도 같은 힘으로 누름).
여유 = 읽힌 자리에서 가장 가까운 칸 경계까지 거리 (+ 면 칸 안, − 면 밖). 칸 40×42 mm 라 중심에 맞으면 여유 약 20 mm.
"""
import argparse, json, os, sys, time, urllib.request
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
sys.path[:0] = [HERE, os.path.dirname(HERE)]
import robot_link as rl                                          # noqa: E402
import register3                                                 # noqa: E402
from so101_control.controller import ArmController, Plan, PlanError   # noqa: E402
from so101_control.frames import Tablet, TOOL_SLOTS              # noqa: E402
from so101_control.backends import JointMap                      # noqa: E402
from press_check import PenReader, move                          # noqa: E402
from dot_center import LinkedBackend                              # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument("--backend", default="fake", choices=["fake", "real"])
ap.add_argument("--port")
ap.add_argument("--only", help="칸 번호 쉼표 목록 (기본 1~8 전부)")
ap.add_argument("--reps", type=int, default=1, help="칸마다 몇 번 누를지")
ap.add_argument("--press", type=float, default=1.5, help="처음 닿은 높이에서 더 누를 깊이 mm")
ap.add_argument("--start", type=float, default=15.0, help="찾기 시작 높이 (저장된 면 기준 mm)")
ap.add_argument("--no-reg", action="store_true", help="3점 맞추기(reg.json) 적용 안 함")
ap.add_argument("--no-fix", action="store_true", help="앞서 누른 칸들의 평균 밀림으로 다음 칸을 고쳐 보내지 않음")
ap.add_argument("--dots", action="store_true", help="칸을 누를 때마다 작업 영역에 점 하나 (점 N = 도구 N, y=100 에 x=75~250 25 mm 간격)")
a = ap.parse_args()
DOTS = {i: (75.0 + 25.0 * (i - 1), 100.0) for i in range(1, 9)}
LOCATE = (270.0, 60.0)      # --dots 에서 시작 전에 한 번 대어 태블릿 밀림을 재는 자리 (점·칸과 안 겹침)

slots = [s for s in TOOL_SLOTS if not a.only or s["id"] in {int(v) for v in a.only.split(",")}]
real = a.backend == "real"
tp = json.load(open("tablet_pose.json")) if real else {}
tablet = Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})
link = rl.SimLink(who="tool_tap_check").start()
if real and not link.ok:
    raise SystemExit("시뮬레이터 서버가 꺼져 있어요 (펜 값이 안 옴) → 팔을 움직이지 않음")
inner = rl.make_real_backend(a.port, "so101_pen", JointMap.load("joint_map.json")) if real else rl.FakeBackend()
pen = PenReader("http://127.0.0.1:8770") if real else PenReader(fake=inner.fake)
backend = LinkedBackend(inner, link)
backend.connect()
reg = None if a.no_reg else register3.load("reg.json" if real else "reg_fake.json")


def down():
    r = pen.read() or {}
    return r if r.get("state") == "down" and r.get("p", 0) > 0 else None


def state():
    return json.loads(urllib.request.urlopen("http://127.0.0.1:8770/api/robot/state", timeout=1).read().decode())


def screen_tool(last=None):
    """태블릿 화면에서 지금 선택된 도구 key. 가짜 팔은 화면이 없으니 읽힌 자리로 흉내 (last = 방금 tap 결과)"""
    if real:
        time.sleep(0.25)
        return (state().get("pen") or {}).get("tool")
    hit = [s["key"] for s in TOOL_SLOTS if last and "bx" in last and s["rect"][0] <= last["bx"] <= s["rect"][2] and s["rect"][1] <= last["by"] <= s["rect"][3]]
    return hit[0] if hit else None


def tap(ctrl, cx, cy, fix=(0.0, 0.0), floor=-8.0):
    """(cx - fix) 위에서 1 mm 씩 내려 닿는 높이를 찾고 press 만큼 더 눌러 읽은 자리. 못 닿으면 None"""
    if real and not state().get("tablet_alive"):       # 펜 신호가 없으면 닿은 줄 모르고 계속 내려가므로
        raise SystemExit("태블릿 화면 신호가 끊겼어요 → 멈춤")
    bx, by = register3.aim(reg, (cx - fix[0], cy - fix[1])) if reg else (cx - fix[0], cy - fix[1])
    up = a.start + 10
    pl = Plan(); pl.add("air", False, ctrl._joint_move(ctrl.q, ctrl.solve(bx, by, up, ctrl.q, outside=True), ctrl.t)); ctrl.execute(pl)
    move(ctrl, [(bx, by, up), (bx, by, a.start)], 20.0)
    h, first = a.start, None
    while h > floor:
        if ctrl.halted:
            raise SystemExit(f"정지: {ctrl.halted}")
        time.sleep(0.12)
        r0 = down()
        if r0:
            first = h
            break
        move(ctrl, [(bx, by, h), (bx, by, h - 1.0)], 8.0)
        h -= 1.0
    got = []
    if first is not None:
        move(ctrl, [(bx, by, h), (bx, by, h - a.press)], 5.0)
        h -= a.press
        t_end = time.monotonic() + 0.4
        while time.monotonic() < t_end:
            r = down()
            if r:
                got.append((r["bx"], r["by"], r["p"]))
            time.sleep(0.02)
    move(ctrl, [(bx, by, h), (bx, by, up)], 30.0)
    if ctrl.halted:
        raise SystemExit(f"정지: {ctrl.halted}")
    if not got:
        return {"fail": f"닿지 않음 ({floor:+.0f} mm 까지)"} if first is None else {
            "fail": f"{first:+.0f} mm 에서 닿았다가 누르는 동안 못 읽음", "first_read": [r0["bx"], r0["by"]]}
    g = np.array(got)
    return {"sent": [round(float(bx), 2), round(float(by), 2)], "first_mm": first, "bx": float(g[:, 0].mean()), "by": float(g[:, 1].mean()), "p": float(g[:, 2].mean())}


def dot(s, rep):
    """도구 s 를 고른 뒤 점 찍기. 앞 점들의 평균 밀림(처음은 위치 재기 값)으로 고쳐 보냄"""
    prev = [d for d in dots if "raw" in d]
    fix = np.mean([d["raw"] for d in prev], axis=0) if prev else np.array(loc)
    tx, ty = DOTS[s["id"]]
    try:
        r = tap(ctrl, tx, ty, fix, floor)
    except PlanError as e:
        r = {"fail": str(e)}
    d = {"id": s["id"], "rep": rep, "target": [tx, ty], "tool_after": screen_tool(), **r}
    if "bx" in r:
        e = np.array([r["bx"] - tx, r["by"] - ty])
        d.update(raw=(e + fix).tolist(), miss=float(np.linalg.norm(e)), dx=float(e[0]), dy=float(e[1]))
    dots.append(d)
    print(f"    점 {s['id']}: " + (f"찍힘 · 목표에서 ({d['dx']:+.1f}, {d['dy']:+.1f}) = {d['miss']:.1f} mm · 필압 {r['p']:.2f}" if "bx" in r else f"못 찍음 · {r['fail']}"))
    show(len(dots))


def show(n):
    link.push(calib={"t": time.time(), "grid": list(DOTS.values()), "phase": "도구 점", "n": len(slots) * a.reps, "done": n,
                     "points": [{"target": d["target"], "meas": [d["bx"], d["by"]], "miss": d["miss"]} for d in dots if "bx" in d]})
    time.sleep(0.15)                # 다음 관절 명령의 push 가 덮어쓰기 전에 보내지게


rows, dots, loc, floor = [], [], (0.0, 0.0), -8.0
try:
    ctrl = ArmController(backend=backend, tablet=tablet)
    ctrl.interrupt = lambda: link.take_stop()
    ctrl.home()
    centers = [[(s["rect"][0] + s["rect"][2]) / 2, (s["rect"][1] + s["rect"][3]) / 2] for s in slots]
    if a.dots:
        show(0)
        r = tap(ctrl, *LOCATE)
        if "bx" not in r:
            raise SystemExit(f"위치 재기 실패: {r['fail']}")
        loc, floor = (r["bx"] - LOCATE[0], r["by"] - LOCATE[1]), max(-8.0, r["first_mm"] - 6.0)
        print(f"  위치 재기: 밀림 ({loc[0]:+.1f}, {loc[1]:+.1f}) mm · 처음 닿음 {r['first_mm']:+.0f} mm")
    else:
        link.push(calib={"t": time.time(), "grid": centers, "phase": "툴 칸 누르기", "n": len(slots) * a.reps, "done": 0})
    for rep in range(a.reps):
        for s, (cx, cy) in zip(slots, centers):
            prev = [r for r in rows if r["read"] is not None]
            fix = (0.0, 0.0) if a.no_fix else loc if not prev else (float(np.mean([r["raw_dx"] for r in prev])), float(np.mean([r["raw_dy"] for r in prev])))
            try:
                before = screen_tool() if a.dots else None
                r = tap(ctrl, cx, cy, fix, floor)
            except PlanError as e:                 # 고쳐 보낸 자리가 팔 닿는 범위 밖 → 이 칸만 기록하고 다음 칸
                rows.append({"id": s["id"], "rep": rep, "hit": False, "read": None, "error": str(e)})
                print(f"  도구 {s['id']}: 팔이 못 감 ({e})")
                continue   # 태블릿 밀림은 칸마다 거의 같음 (12-10 실측 표준편차 1~2 mm) → 앞 칸들 평균으로 고침
            x0, y0, x1, y1 = s["rect"]
            sel = {}
            if a.dots:
                show(len(dots))
                now = screen_tool(r)
                sel = {"tool_before": before, "tool_after": now, "selected": now == s["key"]}
                print(f"  도구 {s['id']} 화면 선택: {'성공' if sel['selected'] else '실패'} ({before} → {now})")
            if "fail" in r:
                rows.append({"id": s["id"], "rep": rep, "hit": False, "read": None, "error": r["fail"], "first_read": r.get("first_read"), "fix": list(fix), **sel})
                print(f"  도구 {s['id']}: 접촉 못 읽음 · {r['fail']}")
                if a.dots:
                    dot(s, rep)
                continue
            m = min(r["bx"] - x0, x1 - r["bx"], r["by"] - y0, y1 - r["by"])
            row = {"id": s["id"], "rep": rep, "hit": m >= 0, "margin_mm": round(float(m), 1),
                   "dx": round(r["bx"] - cx, 1), "dy": round(r["by"] - cy, 1), "fix": [round(fix[0], 1), round(fix[1], 1)],
                   "raw_dx": r["bx"] - cx + fix[0], "raw_dy": r["by"] - cy + fix[1], "read": True, **r, **sel}
            rows.append(row)
            print(f"  도구 {s['id']}: {'칸 안' if m >= 0 else '칸 밖!'} · 중심에서 ({row['dx']:+.1f}, {row['dy']:+.1f}) mm · 여유 {m:+.1f} mm"
                  f" · 처음 닿음 {r['first_mm']:+.0f} mm · 필압 {r['p']:.2f} · 고쳐 보냄 ({fix[0]:+.1f}, {fix[1]:+.1f})")
            if a.dots:
                dot(s, rep)
    ctrl.home()
finally:
    backend.disconnect()
    link.close()

ok = [r for r in rows if r["hit"]]
print(f"\n칸 안 {len(ok)}/{len(rows)} · 최소 여유 {min((r['margin_mm'] for r in ok), default=float('nan')):.1f} mm"
      + (f" · 평균 밀림 ({np.mean([r['dx'] for r in ok]):+.1f}, {np.mean([r['dy'] for r in ok]):+.1f}) mm" if ok else ""))
if dots:
    m = [d["miss"] for d in dots if "bx" in d]
    print(f"화면에서 선택됨 {sum(bool(r.get('selected')) for r in rows)}/{len(rows)} · 점 찍힘 {len(m)}/{len(dots)}" + (f" · 점 오차 평균 {np.mean(m):.1f} 최대 {max(m):.1f} mm" if m else ""))
os.makedirs("runs_real" if real else "runs", exist_ok=True)
out = os.path.join("runs_real" if real else "runs", time.strftime("tooltap_%m%d_%H%M%S.json"))
json.dump({"backend": a.backend, "press": a.press, "reg": not a.no_reg, "rows": rows, "dots": dots, "locate": list(loc)}, open(out, "w"), ensure_ascii=False)
print("저장:", out)
