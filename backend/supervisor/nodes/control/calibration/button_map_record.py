"""버튼 지도 재기: 공구 칸마다 한 번 천천히 눌러 보고 (가운데 맞추기 + 닿을 때까지 1 mm 씩), 그때의 관절 자세를 저장.
작업 중 select_tool 은 이 자세로 탐색 없이 바로 누른다 (controller.tap_taught). 태블릿이나 칸을 옮기면 다시 잰다.

    python backend/supervisor/nodes/control/calibration/button_map_record.py                                    # 가짜 팔 (button_map_fake.json)
    python backend/supervisor/nodes/control/calibration/button_map_record.py --backend real --port COM4         # 실물 (태블릿 tablet.html 전체화면)
    python backend/supervisor/nodes/control/calibration/button_map_record.py --backend real --port COM4 --only 1,2,4,6 --clearance 20
    python backend/supervisor/nodes/control/calibration/button_map_record.py --backend real --port COM4 --verify-only   # 저장된 지도로 눌러 보기만

--clearance: 재는 동안만 손목·팔꿈치가 화면에서 떨어져야 하는 거리(mm, 기본 30 = 지금 누르기와 같음).
  칸 1·2·4·6 은 계산상 30 mm 안으로 들어가 거부됨 (실물은 닿음). 낮추면 팔이 화면 가까이 가므로 F4 를 손에 두고 한다.
  펜이 닿으면 바로 멈추므로 펜 끝은 안전하지만, 손목·팔꿈치가 화면에 스치는지는 눈으로 본다.
재고 나면 칸마다 저장한 자세로 한 번씩 다시 눌러 화면에서 그 도구가 골라지는지 확인한다 (--no-verify 로 끔).
"""
import argparse, json, os, sys, time, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)
sys.path[:0] = [HERE, os.path.dirname(HERE)]
import robot_link as rl                                                    # noqa: E402
import register3                                                           # noqa: E402
from so101_control import controller as C                                  # noqa: E402
from so101_control.controller import ArmController, PlanError, pen_contact, pen_position   # noqa: E402
from so101_control.frames import Tablet, TOOL_SLOTS                        # noqa: E402
from so101_control.backends import JointMap                                # noqa: E402
from so101_control import button_map                                       # noqa: E402
from dot_center import LinkedBackend                                       # noqa: E402

SIM = "http://127.0.0.1:8770"
ap = argparse.ArgumentParser()
ap.add_argument("--backend", default="fake", choices=["fake", "real"])
ap.add_argument("--port")
ap.add_argument("--only", help="칸 번호 쉼표 목록 (기본 1~8 전부)")
ap.add_argument("--clearance", type=float, default=C.TAP_CLEARANCE_MM, help="재는 동안 손목 여유 mm (기본 30)")
ap.add_argument("--no-reg", action="store_true", help="3점 맞추기(reg.json) 적용 안 함")
ap.add_argument("--no-verify", action="store_true", help="재고 난 뒤 저장 자세로 다시 눌러 보기 안 함")
ap.add_argument("--verify-only", action="store_true", help="재지 않고 저장된 지도로 눌러 보기만")
ap.add_argument("--screen", default="http://127.0.0.1:5174", help="태블릿 화면 서버 (선택된 도구를 읽는 곳)")
a = ap.parse_args()

real = a.backend == "real"
path = button_map.calib(button_map.FILE) if real else button_map.calib("button_map_fake.json")
slots = [s for s in TOOL_SLOTS if not a.only or s["id"] in {int(v) for v in a.only.split(",")}]
tp = json.load(open("tablet_pose.json")) if real else {}
tablet = Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})
link = rl.SimLink(who="button_map_record").start()
if real and not link.ok:
    raise SystemExit("시뮬레이터 서버가 꺼져 있어요 (펜 값이 안 옴) → 팔을 움직이지 않음")
inner = rl.make_real_backend(a.port, "so101_pen", JointMap.load("joint_map.json")) if real else rl.FakeBackend()
backend = LinkedBackend(inner, link)
backend.connect()
reg = None if a.no_reg else register3.load("reg.json" if real else "reg_fake.json")


def _slot_of_tool():
    """태블릿 화면 공구 id → 칸 번호 (frontend toolCatalog.ts 의 TOOL_RACK_SLOTS)"""
    import re
    from robot_paths import REPO
    src = open(os.path.join(REPO, "frontend", "src", "features", "tooling", "domain", "toolCatalog.ts"), encoding="utf-8").read()
    return {t: int(n) for n, t in re.findall(r'slotNo: (\d+), toolId: "([^"]+)"', src) if "inspector" not in t}


SLOT_OF_TOOL = _slot_of_tool()
KEY_OF_SLOT = {s["id"]: s["key"] for s in TOOL_SLOTS}


def screen_tool():
    """태블릿 화면에서 지금 선택된 도구의 칸 key (실물만). 태블릿이 칸을 눌렀다고 보면 화면 서버(tablet-relay)에 tool_change 를 남김"""
    if not real:
        return None
    time.sleep(0.4)
    try:
        msgs = json.loads(urllib.request.urlopen(a.screen + "/tablet-relay?since=-1", timeout=1).read().decode()).get("msgs", [])
    except OSError:
        return None
    t = next((m.get("toolId") for m in reversed(msgs) if m.get("type") == "tool_change"), None)
    return KEY_OF_SLOT.get(SLOT_OF_TOOL.get(t), t)


saved, rows = {}, []
try:
    ctrl = ArmController(backend=backend, tablet=tablet)
    ctrl.interrupt = lambda: link.take_stop()
    if real:
        ctrl.contact, ctrl.hover_pos = pen_contact(SIM), pen_position(SIM)
    ctrl.home()
    if not a.verify_only:
        C.TAP_CLEARANCE_MM = a.clearance
        for s in slots:
            x0, y0, x1, y1 = s["rect"]
            center = ((x0 + x1) / 2, (y0 + y1) / 2)
            bx, by = register3.aim(reg, center) if reg else center
            t0 = time.monotonic()
            try:
                r = ctrl.tap(float(bx), float(by), s["key"], target=center, home=False)
            except PlanError as e:
                r = {"ok": False, "error": str(e)}
            if ctrl.halted:
                raise SystemExit(f"정지: {ctrl.halted}")
            if r.get("ok") and "q_press" in r:
                saved[s["key"]] = {"id": s["id"], "rect": [float(v) for v in s["rect"]], "q_lift": r["q_lift"], "q_press": r["q_press"],
                                   "contact_mm": r.get("contact_mm"), "sent": [round(float(bx), 2), round(float(by), 2)], "clearance_mm": a.clearance}
                print(f"  도구 {s['id']} ({s['key']}): 저장 · 처음 닿음 {r.get('contact_mm')} mm · 느린 누르기 {time.monotonic() - t0:.1f} s")
            else:
                print(f"  도구 {s['id']} ({s['key']}): 못 잼 · {r.get('error')}")
            rows.append({"id": s["id"], "key": s["key"], "slow_s": round(time.monotonic() - t0, 2), "ok": bool(r.get("ok")), "error": r.get("error")})
        if saved:
            print("저장:", button_map.save(saved, path, note=f"{a.backend} clearance {a.clearance}"))
        C.TAP_CLEARANCE_MM = 30.0
        ctrl.home()

    if not a.no_verify:
        ctrl.button_map = button_map.load(path)
        print(f"\n저장 자세로 눌러 보기 ({len(ctrl.button_map)}칸)")
        for s in slots:
            e = ctrl.button_map.get(s["key"])
            if not e:
                continue
            t0 = time.monotonic()
            r = ctrl.tap_taught(e, s["key"])
            if ctrl.halted:
                raise SystemExit(f"정지: {ctrl.halted}")
            now = screen_tool()
            dt = time.monotonic() - t0
            ok = r["ok"] and (not real or now == s["key"])
            print(f"  도구 {s['id']}: {'성공' if ok else '실패'} · {dt:.1f} s" + (f" · 화면 {now}" if real else "") + (f" · {r['error']}" if r.get("error") else ""))
            rows.append({"id": s["id"], "key": s["key"], "verify": ok, "taught_s": round(dt, 2), "screen": now, "error": r.get("error")})
        ctrl.home()
finally:
    backend.disconnect()
    link.close()

os.makedirs("runs_real" if real else "runs", exist_ok=True)
out = os.path.join("runs_real" if real else "runs", time.strftime("buttonmap_%m%d_%H%M%S.json"))
json.dump({"backend": a.backend, "clearance": a.clearance, "rows": rows}, open(out, "w"), ensure_ascii=False)
print("기록:", out)
