"""비상 정지 경로 (R13·R14·R15): 가짜 팔로 로봇 연결 서버(8770 역할)를 띄워 확인. 실물 팔·키보드 없이 돈다.

    python backend/supervisor/nodes/control/tests/test_estop.py
  - 대시보드 비상 정지가 팔이 무엇을 하든 서버에 닿고, 같은 event_id 는 한 번만 기록됨
  - F4: 관절 따라 움직이기 중에 누르면 그 자리에 섬 (토크 유지, 목표 따라가기 끝), 비상 정지로 기록됨
  - F4: 다른 프로그램이 포트를 쥐고 있으면 서버는 손대지 않음 (그 프로그램이 멈추고 estop_note 로 알림)
  - SimLink.report_f4 → 서버 기록에 남음 (누가 멈췄는지 포함)
"""
import json, os, socket, sys, tempfile, time, urllib.request

TMP = tempfile.mkdtemp(prefix="estop_test_")
os.environ["ROBOT_CALIB_DIR"] = TMP          # 기록 파일(estop_log.jsonl)을 저장소 밖에 쓰게
os.environ["ROBOT_F4"] = "0"                 # 진짜 키보드 감시 스레드는 띄우지 않음 (_f4_poll 로 직접 누름)
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "robot"))
sys.path.insert(0, os.path.dirname(HERE))

import numpy as np                            # noqa: E402
import robot_link as rl                       # noqa: E402
import robot_server                           # noqa: E402


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def wait(cond, sec=3.0):
    end = time.monotonic() + sec
    while time.monotonic() < end:
        if cond():
            return True
        time.sleep(0.02)
    return False


def fake_link():
    link = rl.RobotLink("fake")
    assert wait(lambda: link.status == "connected" and link.last), link.msg
    return link


def test_dashboard_estop_logged_once():
    link = fake_link()
    r = link.do_estop({"id": "abc", "source": "dashboard"})
    assert r["ok"] and link.estop and "토크 끔" in " ".join(r["done"]), r
    link.do_estop({"id": "abc", "source": "dashboard"})                       # 백엔드를 거쳐 같은 정지가 한 번 더 옴
    log = link.estop_log_get()
    assert log["estop"] and [e["id"] for e in log["events"]] == ["abc"], log
    assert link.state()["estop_last"]["source"] == "dashboard"
    link.clear_estop({"id": "abc-clear", "source": "dashboard"})
    log = link.estop_log_get()
    assert not log["estop"] and log["events"][-1]["active"] is False


def test_f4_freezes_follow_in_place():
    link = fake_link()
    assert link.follow_set({"on": True})["ok"]
    q0 = np.array(link.last["q"])
    tgt = (q0 + np.radians([25, 0, 0, 0, 0])).tolist()                       # 어깨를 25° 돌리는 중
    assert link.goal_set({"q": tgt})["ok"]
    assert wait(lambda: abs(link.last["q"][0] - q0[0]) > np.radians(3)), "따라 움직이지 않음"
    e = link._f4_poll(True)
    assert e and e["source"] == "F4" and link.estop, e
    assert wait(lambda: not link.follow), "F4 뒤에도 따라 움직이기가 켜져 있음"
    assert link.fake.torque, "F4 는 토크를 끄지 않고 그 자리에 세워야 함"
    time.sleep(0.15)
    q1 = np.array(link.last["q"])
    time.sleep(0.6)
    q2 = np.array(link.last["q"])
    assert np.degrees(np.abs(q2 - q1)).max() < 0.5, f"멈춘 뒤에도 움직임 {np.degrees(q2 - q1)}"
    assert abs(q2[0] - tgt[0]) > np.radians(3), "목표까지 가 버림 (멈추지 않음)"
    assert not link.goal_set({"q": tgt})["ok"]                                 # 이후 목표는 거부
    assert link.follow_set({"on": True})["ok"] is False                       # 해제 전에는 다시 켜지지 않음
    assert link._f4_poll(True) is None                                         # 누르고 있는 동안 다시 기록 안 함
    link._f4_poll(False)
    assert link._f4_poll(True) is None and len(link.estop_log) == 1            # 이미 멈춘 상태
    assert "F4" in link.follow_msg


def test_f4_left_to_program_holding_port():
    link = fake_link()
    link.release("supervisor")
    assert link._f4_poll(True) is None and not link.estop                      # 서버 estop 을 세우면 복귀(park)가 끊김
    r = link.estop_note({"who": "supervisor", "msg": "F4 긴급 중단", "source": "F4"})
    assert r["event"]["who"] == "supervisor" and not link.estop
    assert link.state()["estop_last"]["source"] == "F4"
    lines = open(os.path.join(TMP, "estop_log.jsonl"), encoding="utf-8").read().splitlines()
    assert any(json.loads(x)["who"] == "supervisor" for x in lines)


def test_simlink_reports_f4_over_http():
    port = free_port()
    srv = robot_server.start(port=port, robot="fake", dev_port=free_port())
    try:
        url = f"http://127.0.0.1:{port}"
        assert wait(lambda: robot_server.ROBOT.status == "connected")
        link = rl.SimLink(url, who="line_check").start()
        assert link.ok and robot_server.ROBOT.released_by == "line_check"
        link.report_f4()
        assert wait(lambda: any(e["who"] == "line_check" for e in robot_server.ROBOT.estop_log)), robot_server.ROBOT.estop_log
        with urllib.request.urlopen(url + "/api/robot/estop_log", timeout=2) as r:
            d = json.loads(r.read())
        assert d["events"][-1]["source"] == "F4" and d["estop"] is False, d
        # 대시보드 정지는 포트를 쥔 프로그램에 다음 push 응답으로 전달됨
        req = urllib.request.Request(url + "/api/robot/estop", json.dumps({"id": "d1", "source": "dashboard"}).encode(),
                                     {"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=2) as r:
            assert json.loads(r.read())["ok"]
        link.push(q=None)
        assert wait(lambda: link.estop), "대시보드 정지가 프로그램에 안 닿음"
        link.close()
        assert wait(lambda: robot_server.ROBOT.released_by is None)
        call = lambda path: json.loads(urllib.request.urlopen(urllib.request.Request(
            url + path, b"{}", {"Content-Type": "application/json"}), timeout=2).read())
        call("/api/robot/estop_clear")
        r = call("/api/robot/f4_sim")                     # estop_check.py 가 키보드 없는 가짜 팔에서 쓰는 F4
        assert r["event"]["source"] == "F4" and robot_server.ROBOT.estop, r
        with urllib.request.urlopen(url + "/api/robot/estop_log", timeout=2) as resp:
            assert json.loads(resp.read())["f4_watch"] is False      # 키 감시 스레드는 윈도우에서만
    finally:
        srv.shutdown()


if __name__ == "__main__":
    for k, f in list(globals().items()):
        if k.startswith("test_"):
            f(); print("ok", k)
