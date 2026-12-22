"""비상 정지 실물 확인 (R13·R14·R15). 언제든 같은 순서로 다시 돌려서 비상 정지가 아직 잘 듣는지 본다.

    python backend/supervisor/nodes/control/calibration/estop_check.py              # 실물 (로봇 연결 서버 8770 이 COM 포트를 쥔 상태)
    python backend/supervisor/nodes/control/calibration/estop_check.py --no-dashboard   # 토크가 꺼지는 대시보드 단계 빼기
    python backend/supervisor/nodes/control/calibration/estop_check.py --backend http://localhost:8000   # DB 기록까지 확인

하는 일 (팔은 어깨만 --deg(기본 5°) 돌림)
  0) 서버 확인: 연결됨, 다른 프로그램이 포트를 안 쥠, 서버의 F4 감시가 도는 중(f4_watch)
  1) R14: 따라 움직이기를 켜고 어깨를 --deg 돌리는 도중 F4 를 누름
         윈도우: 진짜 F4 키 입력(keybd_event)을 보내 서버의 키 감시 경로 그대로 확인. --manual-f4 면 사람이 누를 때까지 기다림
         그 밖(가짜 팔): /api/robot/f4_sim
         확인: 1초 안에 estop=F4·따라가기 꺼짐, 그 뒤 1초 동안 관절이 0.5° 넘게 안 움직임(토크 유지, 안 처짐)
  2) R15: 서버 비상 정지 기록(estop_log)에 F4 가 남았는지
  3) R13: 대시보드와 같은 경로(--dashboard-url, 기본 vite 5174 → 8770)로 비상 정지 → 토크 꺼짐·기록. 팔이 내려앉으니 손으로 받칠 것
  4) 끝나면 정지 해제 후 따라 움직이기를 다시 켜서 팔을 그 자리에 잡아 둠
결과는 calib_data/estop_checks/<시각>.json 에 남고, 모두 통과면 종료 코드 0.
"""
import argparse, json, math, os, sys, time, urllib.error, urllib.request, uuid
from datetime import datetime

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))
from robot_paths import CALIB_DIR  # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument("--url", default="http://localhost:8770", help="로봇 연결 서버")
ap.add_argument("--dashboard-url", default="http://localhost:5174", help="대시보드(vite). 비상 정지를 이 주소의 /api/robot/estop 으로 보냄 (화면 버튼과 같은 길)")
ap.add_argument("--backend", default=None, help="예: http://localhost:8000 → GET /estop/events 에 F4 가 남았는지도 확인 (ROBOT_SOURCE=sim_ws 일 때)")
ap.add_argument("--deg", type=float, default=5.0, help="어깨를 돌리는 각도 (최대 8)")
ap.add_argument("--no-dashboard", action="store_true", help="토크가 꺼지는 대시보드 비상 정지 단계 빼기")
ap.add_argument("--manual-f4", action="store_true", help="키 입력을 보내지 않고 사람이 F4 를 누를 때까지 기다림")
ap.add_argument("--yes", action="store_true", help="시작 전 Enter 확인 없이 (원격 실행용. 그래도 10초 카운트다운)")
a = ap.parse_args()
deg = max(1.0, min(a.deg, 8.0))
results, ok_all = [], True


def call(base, path, body=None, timeout=3.0):
    req = urllib.request.Request(base.rstrip("/") + path, None if body is None else json.dumps(body).encode(),
                                 {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode() or "{}")


def st():
    return call(a.url, "/api/robot/state")


def check(name, ok, detail):
    global ok_all
    ok_all = ok_all and bool(ok)
    results.append({"check": name, "ok": bool(ok), "detail": detail})
    print(f"  [{'통과' if ok else '실패'}] {name}: {detail}", flush=True)
    return ok


def countdown(msg, sec):
    print(f"\n{msg}", flush=True)
    for i in range(sec, 0, -1):
        print(f"  {i}…", end="\r", flush=True)
        time.sleep(1)
    print(" " * 10, end="\r")


def press_f4():
    if a.manual_f4:
        print("  >>> 지금 F4 를 누르세요 (10초 안)", flush=True)
        return "manual"
    if os.name == "nt":
        import ctypes
        kb = ctypes.windll.user32.keybd_event
        kb(0x73, 0, 0, 0); time.sleep(0.08); kb(0x73, 0, 2, 0)        # VK_F4 누름 → 뗌
        return "key"
    call(a.url, "/api/robot/f4_sim", {})
    return "f4_sim"


def hold():
    """정지 해제 후 따라 움직이기 켜기 = 지금 자리에 토크로 잡아 둠"""
    try:
        call(a.url, "/api/robot/estop_clear", {"source": "estop_check"})
        r = call(a.url, "/api/robot/follow", {"on": True}, timeout=5)
        print(f"  팔 잡아 둠: follow {r}", flush=True)
    except Exception as e:
        print(f"  [주의] 팔을 다시 잡지 못함: {e}. F4 를 손에 두고 대시보드에서 따라 움직이기를 켜세요", flush=True)


# ---- 0) 서버 확인
try:
    s0, log0 = st(), call(a.url, "/api/robot/estop_log")
except (urllib.error.URLError, OSError, ValueError) as e:
    sys.exit(f"로봇 연결 서버({a.url})에 연결 못 함 / 비상 정지 기록 주소 없음(예전 코드?): {e}")
print(f"서버: {s0.get('status')} · {s0.get('port')} · estop={s0.get('estop')} · follow={s0.get('follow')} · 포트 쥔 프로그램={s0.get('external')}")
if not check("서버 연결", s0.get("status") == "connected" and not s0.get("external"), f"status={s0.get('status')} external={s0.get('external')}"):
    sys.exit(1)
if "f4_watch" in log0:
    check("서버 F4 감시", log0["f4_watch"] or s0.get("port") == "FAKE", "f4_watch=%s (윈도우에서 로봇 연결 서버를 켜야 True)" % log0["f4_watch"])
else:
    print("  (서버가 f4_watch 를 안 알려 줌: PR 52 이전 코드. 아래 F4 단계로 직접 확인)")
if not a.yes:
    input(f"\n어깨를 {deg:.0f}° 돌리다가 F4 로 세우고{'' if a.no_dashboard else ', 마지막에 토크를 끕니다(팔을 받쳐 주세요)'}. F4 를 손에 두고 Enter… ")

try:
    # ---- 1) R14: 따라가기 중 F4
    if s0.get("estop"):
        call(a.url, "/api/robot/estop_clear", {"source": "estop_check"})
    r = call(a.url, "/api/robot/follow", {"on": True}, timeout=5)
    if not check("따라 움직이기 켜기", r.get("ok"), r):
        raise SystemExit
    time.sleep(0.5)
    q0 = st()["last"]["q"]
    tgt = list(q0); tgt[0] += math.radians(deg)
    countdown(f"[R14] {10 if a.yes else 3}초 뒤 어깨를 {deg:.0f}° 돌리고 도중에 F4", 10 if a.yes else 3)
    seq0 = call(a.url, "/api/robot/estop_log")["seq"]
    check("목표 보냄", call(a.url, "/api/robot/goal", {"q": tgt}).get("ok"), f"shoulder_pan +{deg:.1f}°")
    time.sleep(0.35)
    how = press_f4()
    t0, s1 = time.monotonic(), None
    while time.monotonic() - t0 < (10 if how == "manual" else 1.0):
        s1 = st()
        if s1.get("estop") and not s1.get("follow"):
            break
        time.sleep(0.03)
    dt = time.monotonic() - t0
    check("F4 로 비상 정지", s1.get("estop") and str(s1.get("estop_msg", "")).startswith("F4"),
          f"{how}, {dt:.2f}s, estop_msg={s1.get('estop_msg')!r}")
    check("따라 움직이기 멈춤", not s1.get("follow"), s1.get("follow_msg"))
    time.sleep(0.3)
    qa = st()["last"]["q"]; time.sleep(1.0); qb = st()["last"]["q"]
    drift = max(abs(math.degrees(x - y)) for x, y in zip(qa, qb))
    moved = math.degrees(qb[0] - q0[0])
    check("그 자리에 섬 (1초 동안 0.5° 미만, 안 처짐)", drift < 0.5, f"최대 변화 {drift:.2f}°, 어깨 {moved:.2f}° / 목표 {deg:.1f}°")
    check("목표 앞에서 멈춤", moved < deg - 0.05, f"{moved:.2f}° < {deg:.1f}°")

    # ---- 2) R15: 기록
    lg = call(a.url, "/api/robot/estop_log")
    new = [e for e in lg["events"] if e["seq"] > seq0]
    f4 = next((e for e in new if e["source"] == "F4"), None)
    check("서버 기록에 F4", f4 is not None, f4 or new)
    if a.backend and f4:
        time.sleep(1.0)
        try:
            ids = [e["event_id"] for e in call(a.backend, "/estop/events?limit=20")["items"]]
            check("DB 기록에 F4", f4["id"] in ids, f"{a.backend}/estop/events")
        except Exception as e:
            check("DB 기록에 F4", False, f"{type(e).__name__}: {e}")
    hold()

    # ---- 3) R13: 대시보드 경로로 비상 정지
    if not a.no_dashboard:
        time.sleep(1.0)
        countdown("[R13] 대시보드 비상 정지를 보냅니다. 토크가 꺼져 팔이 내려앉아요. 팔을 받쳐 주세요", 10)
        eid = "estop_check-" + uuid.uuid4().hex[:8]
        try:
            r = call(a.dashboard_url, "/api/robot/estop", {"id": eid, "source": "dashboard"})
            via = a.dashboard_url
        except (urllib.error.URLError, OSError) as e:
            print(f"  대시보드({a.dashboard_url})가 꺼져 있어 서버로 바로 보냄: {e}")
            r = call(a.url, "/api/robot/estop", {"id": eid, "source": "dashboard"})
            via = a.url
        t0 = time.monotonic()
        s2 = st()
        while (s2.get("follow") or not s2.get("estop")) and time.monotonic() - t0 < 1.0:   # 따라가기는 서버 루프가 다음 번(≤20 ms)에 끔
            time.sleep(0.03); s2 = st()
        check("대시보드 비상 정지가 팔까지", r.get("ok") and s2.get("estop") and not s2.get("follow"), f"{via}: done={r.get('done')}")
        check("토크 끔", any("토크 끔" in d for d in r.get("done", [])), r.get("done"))
        lg = call(a.url, "/api/robot/estop_log")
        check("서버 기록에 대시보드 정지", any(e["id"] == eid for e in lg["events"]), eid)
        countdown("토크를 다시 켜서 지금 자리에 잡아 둡니다. 계속 받쳐 주세요", 5)
        hold()
except SystemExit:
    hold()
except Exception as e:
    check("진행", False, f"{type(e).__name__}: {e}")
    hold()

out = os.path.join(CALIB_DIR, "estop_checks")
os.makedirs(out, exist_ok=True)
path = os.path.join(out, datetime.now().strftime("%Y%m%d_%H%M%S") + ".json")
json.dump({"t": datetime.now().isoformat(timespec="seconds"), "url": a.url, "deg": deg, "ok": ok_all, "results": results},
          open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=1, default=str)
print(f"\n{'모두 통과' if ok_all else '실패 있음'} · 결과 {path}")
sys.exit(0 if ok_all else 1)
