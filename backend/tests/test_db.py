"""backend 단위 테스트: 합격 규칙·진행률 계산 (db.py) + 기록 받기 입력 정리 (routers/ingest.py).

    backend\\.venv\\Scripts\\python.exe backend\\tests\\test_db.py
DB 는 임시 파일. 실제 work.db 는 건드리지 않는다.
"""
import os
import sys
import tempfile
from pathlib import Path

TMP = tempfile.mkdtemp()
os.environ["DB_PATH"] = str(Path(TMP) / "unit.db")      # config 를 import 하기 전에
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import db                                                # noqa: E402
from fastapi import HTTPException                        # noqa: E402
from routers import ingest                               # noqa: E402


def test_pass_rule():
    assert db.left_pct_of(4, 1) == 25.0
    assert db.left_pct_of(0, 0) is None and db.left_pct_of(None, 3) is None and db.left_pct_of(5, None) is None
    assert db.is_pass(0, None)                           # 남은 결함 0 이면 비율 몰라도 합격
    assert db.is_pass(1, 10.0) and not db.is_pass(1, 10.1)   # 기준 10 % 경계
    assert not db.is_pass(3, None)                       # 비율 모르면 불합격
    assert db.is_pass(2, 20.0, pass_percentage=25)


def test_stage_order_and_spans():
    assert db._stage_order("B1_slag") < db._stage_order("E4_judge") < db._stage_order("없는단계")
    steps = [
        {"node": "작업", "stage": "B1_slag", "attempt": 1, "t": "2026-12-21T10:00:00.000"},
        {"node": "작업", "stage": "B1_slag", "attempt": 1, "t": "2026-12-21T10:00:05.000"},
        {"node": "검사", "stage": "B1_slag", "attempt": 1, "t": "2026-12-21T10:00:09.000"},
        {"node": "작업", "stage": "B1_slag", "attempt": 2, "t": "2026-12-21T10:00:20.000"},   # 진행 중
    ]
    spans = db._work_spans(steps)
    assert spans[("B1_slag", 1)] == ["2026-12-21T10:00:00.000", "2026-12-21T10:00:09.000"]   # 끝 = 마지막 작업 다음 기록
    assert spans[("B1_slag", 2)] == ["2026-12-21T10:00:20.000", None]


def test_worked_and_expect():
    insp = {("B1_slag", 1): {"found_count": 4, "left_count": 1}}
    assert db._worked("B1_slag", 1, insp, None) == 4
    assert db._worked("B1_slag", 2, insp, None) == 1     # 2회차 = 1회차 뒤 남은 수
    assert db._worked("B2_spatter", 1, {}, {"B2_spatter": 7}) == 7   # 검사 전이면 검출 개수
    avg = {"per_unit": {"B1_slag": 2.5}, "first": {"B2_spatter": 30.0}, "per_run": {}}
    assert db._expect("B1_slag", 4, avg) == 10.0
    assert db._expect("B2_spatter", None, avg) == 30.0   # 개수 모르면 1회차 평균
    assert db._expect("BE_blast_env", 5, avg) == 0.0     # 환경 확인 단계는 로봇 작업 없음
    assert db._expect("B1_slag", 0, avg) == 0.0
    assert db._expect("B3_bead", 2, avg) is None         # 평균이 없으면 모름


def test_run_progress():
    """검출 4개 → 1회차 10초 작업 → 1개 남아 불합격 → 재작업 1개분(2.5초) 남음 = 시간 기준 80 %"""
    db.init_db()
    rid = db.start_run("real", cell_id="P-c25-r03", started_at="2026-12-21T10:00:00.000")
    t = lambda s: f"2026-12-21T10:00:{s:02d}.000"
    db.add_step(rid, "검출", t=t(0), found_counts={"B1_slag": 4, "B2_spatter": 0})
    db.add_step(rid, "작업판단", t=t(1), stage="B1_slag", decision="예")
    db.add_step(rid, "작업", t=t(2), stage="B1_slag", attempt=1)
    db.add_step(rid, "검사", t=t(12), stage="B1_slag", attempt=1)
    db.add_inspection(rid, "B1_slag", 1, found_count=4, left_count=1, t=t(12))
    p = db.run_progress(rid)
    assert (p["stages_total"], p["stages_passed"], p["stages_skipped"], p["rework_count"]) == (1, 0, 1, 0), p
    st = p["stages"][0]
    assert (st["stage"], st["state"], st["done_sec"], st["total_sec"]) == ("B1_slag", "재작업 남음", 10.0, 12.5), st
    assert p["time_pct"] == 80.0 and p["time_basis"] == "found_counts", p

    # 2회차에 다 없애고 통과로 끝나면 100 %, 재작업 1회
    db.add_step(rid, "작업", t=t(20), stage="B1_slag", attempt=2)
    db.add_step(rid, "검사", t=t(23), stage="B1_slag", attempt=2)
    db.add_inspection(rid, "B1_slag", 2, found_count=1, left_count=0, t=t(23))
    db.end_run(rid, "통과", ended_at=t(24))
    p = db.run_progress(rid)
    assert (p["stages_passed"], p["rework_count"], p["time_pct"]) == (1, 1, 100.0), p


def test_ingest_normalize():
    b = {"pass_pct": 15, "stage": "1_slag", "found_counts": {"6_blast": None, "B1_slag": 3}}
    ingest._normalize(b)                                 # 옛 이름 → 새 이름
    assert b == {"pass_percentage": 15, "stage": "B1_slag", "found_counts": {"B6_blast": None, "B1_slag": 3}}, b
    b = {"t": "2026-12-21T10:00:00"}
    ingest._check_times(b)
    assert b["t"] == "2026-12-21T10:00:00.000"           # 밀리초 3자리로 맞춤
    for bad_t in ("2026-13-01T00:00:00", "2026-12-21 10:00:00", "2026-12-21T10:00:00+09:00"):
        try:
            ingest._check_times({"t": bad_t})
            raise AssertionError(f"통과하면 안 됨: {bad_t}")
        except HTTPException as e:
            assert e.status_code == 422
    for bad_fc in ({}, {"없는단계": 1}, {"B1_slag": -1}, {"B1_slag": True}, {"B1_slag": 1.5}):
        try:
            ingest._check_found_counts(bad_fc)
            raise AssertionError(f"통과하면 안 됨: {bad_fc}")
        except HTTPException as e:
            assert e.status_code == 422


def test_f4_event_from_robot_server_recorded_once():
    """R15: 로봇 서버 상태(/ws/robot)의 estop_last(F4)를 sim_ws 구독이 한 번만 DB 에 남긴다"""
    import asyncio
    from sources.sim_ws import SimWsSubscriber
    db.init_db()
    sub = SimWsSubscriber(url="ws://unused", publish=None)
    ev = {"seq": 1, "id": "f4-1", "t": "2026-12-21T09:00:01.234", "active": True, "source": "F4", "who": "supervisor", "msg": "F4 긴급 중단"}
    frame = '{"status": "external", "estop": false, "estop_last": %s, "last": null}' % __import__("json").dumps(ev)
    for _ in range(3):
        asyncio.run(sub.handle(frame))
    rows = [e for e in db.list_estop_events() if e["event_id"] == "f4-1"]
    assert len(rows) == 1 and rows[0]["source"] == "F4" and rows[0]["who"] == "supervisor" and rows[0]["t"] == ev["t"], rows


def test_open_run_is_latest_only():
    """환경대기로 멈춘 옛 작업 뒤에 새 작업이 시작·끝나면 '지금 작업'은 없음 (옛 작업을 고르지 않음, R43)"""
    db.init_db()
    old = db.start_run("real", cell_id="P-c25-r03")
    db.set_run_status(old, "환경대기")
    assert db.open_run_id() == old
    new = db.start_run("real", cell_id="P-c25-r03")
    assert db.open_run_id() == new
    db.end_run(new, "통과")
    assert db.open_run_id() is None


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
    print("backend 단위 통과")
