"""DB 연결과 읽기·쓰기 함수.

recorder.py(쓰기)와 main.py(읽기 + /ingest·/reviews 쓰기)가 같이 쓴다. SQL 은 전부 이 파일에만 둔다.
"""
import contextlib
import json
import sqlite3
from datetime import datetime

import config

# 리스트/딕셔너리라서 JSON 글자로 저장되는 칸들 (읽을 때 다시 되돌림). reasons 는 env_readings
JSON_COLS = {"goal_joint", "actual_joint", "goal_pen", "actual_pen", "load", "temp", "reasons"}

# 정해진 값 목록 (ingest 검증과 가짜 세계가 같이 쓴다)
NODES = ("칸확인", "검출", "작업판단", "환경검사", "작업", "검사", "관리자확인", "종료")
PATH_TYPES = ("점", "선", "면")
DECISIONS = ("예", "아니오")
IMAGE_KINDS = ("before", "after", "depth", "path", "annotated")
OPEN_RESULTS = ("진행중", "확인대기", "환경대기")          # 안 끝난 작업의 상태 (ended_at 은 NULL)
END_RESULTS = ("통과", "실패", "중단")                     # 끝난 작업의 결과
REVIEW_ANSWERS = ("retry", "accept", "abort")
PASS_PCT = 10.0                                            # 검사 합격 기준 % (남은 비율)


# 현재 시각(또는 받은 시각)을 "2026-12-10T14:03:21.123" 같은 글자로 만든다
def now_iso(dt: datetime | None = None) -> str:
    return (dt or datetime.now()).isoformat(timespec="milliseconds")


# DB 연결을 열고, with 블록이 끝나면 저장(commit) 후 반드시 닫는다
@contextlib.contextmanager
def connect():
    config.DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(config.DB_PATH, timeout=5)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")   # 기록기 쓰기 + API 읽기를 동시에
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


# schema.sql 을 실행해서 테이블들을 만든다 (이미 있으면 그대로 둠)
def init_db() -> None:
    sql = (config.BASE_DIR / "schema.sql").read_text(encoding="utf-8")
    with connect() as c:
        c.executescript(sql)


# DB에서 꺼낸 데이터 한 줄을 파이썬에서 쓰기 편한 모양인 딕셔너리로 꺼낸다, 그 한 줄 안에서 JSON 칸은 원래 리스트/딕셔너리로 되돌린다
# DB에서 읽을 때
def _row(r) -> dict | None:
    if r is None:
        return None
    d = dict(r)
    for k in JSON_COLS & d.keys():
        if d[k] is not None:
            d[k] = json.loads(d[k])
    return d


# 여러 줄을 한꺼번에 _row 로 바꾼다(DB 줄 개수에 따라 _row쓸 지, _rows 쓸 지)
# DB에서 읽을 때
def _rows(rs) -> list[dict]:
    return [_row(r) for r in rs]


# 리스트/딕셔너리를 DB에 넣을 수 있게 JSON 글자로 바꾼다
# DB에 쓸 때(저장하기 위해)
def _j(v):
    return None if v is None else json.dumps(v, ensure_ascii=False)


# ============================================================ 쓰기 (recorder, ingest)

# 새 작업(run)을 "진행중"으로 등록하고 run_id 를 돌려준다
# 작업 시작했을 때 작업 시작했다고 runs 테이블에 한 줄 적는 함수
def start_run(source: str, scenario=None, detector=None, motion_model=None,
              conditions_total=None, started_at=None, cell_id=None) -> int:
    with connect() as c:
        cur = c.execute(
            "INSERT INTO runs(started_at, result, source, cell_id, scenario, detector, motion_model,"
            " conditions_total) VALUES (?,?,?,?,?,?,?,?)",
            (started_at or now_iso(), "진행중", source, cell_id, scenario, detector, motion_model,
             conditions_total))
        return cur.lastrowid


# 작업을 끝난 것으로 표시하고 결과를 적는다
def end_run(run_id: int, result: str, conditions_passed=None, ended_at=None, conditions_total=None) -> None:
    with connect() as c:
        c.execute("UPDATE runs SET ended_at=?, result=?, conditions_passed=?,"
                  " conditions_total=COALESCE(?, conditions_total) WHERE run_id=?",
                  (ended_at or now_iso(), result, conditions_passed, conditions_total, run_id))


# 기록하던 쪽이 꺼져서 끝 기록이 없는 작업에 붙이는 결과 이름 (통과·실패를 모름)
RESULT_CUT = "기록 끊김"


# 남아 있는 "진행중" 작업을 "기록 끊김"으로 닫는다. 끝난 시각은 마지막으로 기록된 시각. 닫은 개수를 돌려준다
def close_stale_runs() -> int:
    with connect() as c:
        cur = c.execute(
            "UPDATE runs SET result=?, ended_at=COALESCE("
            " (SELECT MAX(t) FROM robot_states WHERE robot_states.run_id=runs.run_id),"
            " (SELECT MAX(t) FROM steps WHERE steps.run_id=runs.run_id), started_at)"
            " WHERE ended_at IS NULL",
            (RESULT_CUT,))
        return cur.rowcount


# 안 끝난 작업의 상태만 바꾼다 (진행중 ↔ 확인대기 ↔ 환경대기). ended_at 은 NULL 그대로. 바꿨으면 True
def set_run_status(run_id: int, result: str) -> bool:
    with connect() as c:
        cur = c.execute("UPDATE runs SET result=? WHERE run_id=? AND ended_at IS NULL", (result, run_id))
        return cur.rowcount > 0


# add_step 이 받아서 저장할 수 있는 선택 항목들(steps 테이블 컬럼 이름)
STEP_FIELDS = ("stage", "attempt", "cell_id", "order_in_stage", "tool", "path_type", "decision", "reason",
               "confidence")


# 작업 안의 판단 하나를 다음 순번(seq)으로 저장한다 (넘겨준 항목만 저장)
def add_step(run_id: int, node: str, t=None, **kw) -> int:
    with connect() as c:
        seq = c.execute("SELECT COALESCE(MAX(seq),0)+1 FROM steps WHERE run_id=?", (run_id,)).fetchone()[0]
        cols = ["run_id", "seq", "t", "node"] + [k for k in STEP_FIELDS if k in kw]
        vals = [run_id, seq, t or now_iso(), node] + [kw[k] for k in STEP_FIELDS if k in kw]
        cur = c.execute(f"INSERT INTO steps({','.join(cols)}) VALUES ({','.join('?' * len(cols))})", vals)
        return cur.lastrowid


# 남은 비율 % = 남은 수 ÷ 처음 수 × 100 (처음 수가 없거나 0 이면 None)
def left_pct_of(found_count, left_count):
    if not found_count or left_count is None:
        return None
    return round(left_count / found_count * 100, 1)


# 합격 규칙: 남은 결함 0 이거나 남은 비율 ≤ 기준
def is_pass(left_count, left_pct, pass_pct=PASS_PCT) -> bool:
    return left_count == 0 or (left_pct is not None and left_pct <= pass_pct)


# 검사 결과 하나(단계, 회차, 처음·남은 결함 수, 합격 여부)를 저장한다. left_pct·passed 를 안 주면 계산
def add_inspection(run_id: int, stage: str, attempt: int, passed=None, defect_type=None,
                   found_count=None, left_count=None, left_pct=None, pass_pct=PASS_PCT, t=None) -> int:
    if left_pct is None:
        left_pct = left_pct_of(found_count, left_count)
    if passed is None:
        passed = is_pass(left_count, left_pct, pass_pct)
    with connect() as c:
        cur = c.execute(
            "INSERT INTO inspections(run_id, t, stage, attempt, defect_type, found_count, left_count, left_pct,"
            " pass_pct, passed) VALUES (?,?,?,?,?,?,?,?,?,?)",
            (run_id, t or now_iso(), stage, attempt, defect_type, found_count, left_count, left_pct, pass_pct,
             int(bool(passed))))
        return cur.lastrowid


# 환경 측정 하나를 저장한다 (reasons 는 목록 → JSON 글자)
def add_env(run_id: int, temp_c: float, humidity: float, dew_point: float, ok: bool, source: str,
            t=None, stage=None, attempt=None, surface_temp_c=None, reasons=None) -> int:
    with connect() as c:
        cur = c.execute(
            "INSERT INTO env_readings(run_id, t, stage, attempt, temp_c, humidity, surface_temp_c, dew_point, ok,"
            " reasons, source) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (run_id, t or now_iso(), stage, attempt, temp_c, humidity, surface_temp_c, dew_point, int(bool(ok)),
             _j(reasons), source))
        return cur.lastrowid


# 관리자 확인 요청 하나를 pending 으로 넣는다 (칸을 안 주면 작업의 칸). review_id 를 돌려준다
def add_review(run_id: int, stage: str, attempt: int, reason: str, cell_id=None, found_count=None,
               left_count=None, left_pct=None, pass_pct=None, requested_at=None) -> int:
    with connect() as c:
        if cell_id is None:
            r = c.execute("SELECT cell_id FROM runs WHERE run_id=?", (run_id,)).fetchone()
            cell_id = r[0] if r else None
        cur = c.execute(
            "INSERT INTO reviews(run_id, cell_id, stage, attempt, found_count, left_count, left_pct, pass_pct,"
            " reason, status, requested_at) VALUES (?,?,?,?,?,?,?,?,?,'pending',?)",
            (run_id, cell_id, stage, attempt, found_count, left_count, left_pct, pass_pct, reason,
             requested_at or now_iso()))
        return cur.lastrowid


# 관리자 답을 적는다. 결과: "ok" / "missing"(없는 요청) / "answered"(이미 답함)
def answer_review(review_id: int, answer: str, answered_by=None, note=None, answered_at=None) -> str:
    with connect() as c:
        r = c.execute("SELECT status FROM reviews WHERE review_id=?", (review_id,)).fetchone()
        if r is None:
            return "missing"
        if r[0] != "pending":
            return "answered"
        c.execute("UPDATE reviews SET status='answered', answer=?, answered_by=?, note=?, answered_at=?"
                  " WHERE review_id=?", (answer, answered_by, note, answered_at or now_iso(), review_id))
        return "ok"


# 슈퍼바이저가 답을 반영했다고 표시한다 (answered → done). 바꿨으면 True
def finish_review(review_id: int) -> bool:
    with connect() as c:
        cur = c.execute("UPDATE reviews SET status='done' WHERE review_id=? AND status='answered'", (review_id,))
        return cur.rowcount > 0


# 세부 작업 1회차분의 예상 작업량(초)을 넣는다 (환경인식 때 1회차, 재인식 불합격 때 다음 회차)
def add_workload(run_id: int, stage: str, attempt: int, planned_sec: float, done_sec: float = 0.0, t=None) -> int:
    with connect() as c:
        cur = c.execute(
            "INSERT INTO workloads(run_id, stage, attempt, planned_sec, done_sec, t) VALUES (?,?,?,?,?,?)",
            (run_id, stage, attempt, round(planned_sec, 1), round(done_sec, 1), t or now_iso()))
        return cur.lastrowid


# 같은 (작업, 단계, 회차) 작업량이 있으면 고치고 없으면 넣는다 (/ingest/workload 용)
def put_workload(run_id: int, stage: str, attempt: int, planned_sec=None, done_sec=None, t=None) -> None:
    with connect() as c:
        cur = c.execute("UPDATE workloads SET planned_sec=COALESCE(?, planned_sec), done_sec=COALESCE(?, done_sec)"
                        " WHERE run_id=? AND stage=? AND attempt=?", (planned_sec, done_sec, run_id, stage, attempt))
        if cur.rowcount == 0:
            c.execute("INSERT INTO workloads(run_id, stage, attempt, planned_sec, done_sec, t) VALUES (?,?,?,?,?,?)",
                      (run_id, stage, attempt, planned_sec or 0.0, done_sec or 0.0, t or now_iso()))


# 세부 작업 1회차분을 끝낸 만큼 적는다 (done_sec 를 안 주면 다 끝난 것으로)
def finish_workload(run_id: int, stage: str, attempt: int, done_sec=None) -> None:
    with connect() as c:
        c.execute("UPDATE workloads SET done_sec=COALESCE(?, planned_sec) WHERE run_id=? AND stage=? AND attempt=?",
                  (done_sec, run_id, stage, attempt))


# 격자 칸 사진 내용(바이트)을 그대로 DB에 저장한다 (칸은 run 이 알고 있음)
def add_image(run_id: int, stage: str, kind: str, data: bytes, attempt=None,
              mime="image/png", taken_at=None) -> int:
    with connect() as c:
        cur = c.execute(
            "INSERT INTO images(run_id, stage, kind, attempt, mime, data, taken_at) VALUES (?,?,?,?,?,?,?)",
            (run_id, stage, kind, attempt, mime, sqlite3.Binary(data), taken_at or now_iso()))
        return cur.lastrowid


# 로봇 상태 한 순간을 저장한다 (리스트 값은 JSON 글자로, True/False 는 1/0 으로)
def add_state(run_id, s: dict) -> int:
    """s = 정규화된 로봇 상태 (sources/base.py 의 STATE_KEYS)."""
    with connect() as c:
        cur = c.execute(
            "INSERT INTO robot_states(run_id, t, goal_joint, actual_joint, goal_pen, actual_pen, track_err_mm,"
            " pen_gap_mm, load, temp, volt, current_ma, moving, estop, link_status)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (run_id, s.get("t") or now_iso(), _j(s.get("goal_joint")), _j(s.get("actual_joint")),
             _j(s.get("goal_pen")), _j(s.get("actual_pen")), s.get("track_err_mm"), s.get("pen_gap_mm"),
             _j(s.get("load")), _j(s.get("temp")), s.get("volt"), s.get("current_ma"),
             None if s.get("moving") is None else int(s["moving"]),
             None if s.get("estop") is None else int(s["estop"]), s.get("link_status")))
        return cur.lastrowid


# ============================================================ 읽기 (main.py)

# 아직 안 끝난(진행중) 작업 중 가장 최근 것의 run_id
def open_run_id() -> int | None:
    with connect() as c:
        r = c.execute("SELECT run_id FROM runs WHERE ended_at IS NULL ORDER BY run_id DESC LIMIT 1").fetchone()
        return r[0] if r else None


# 끝났든 안 끝났든 가장 최근 작업의 run_id
def latest_run_id() -> int | None:
    with connect() as c:
        r = c.execute("SELECT run_id FROM runs ORDER BY run_id DESC LIMIT 1").fetchone()
        return r[0] if r else None


# 작업 하나의 정보를 가져온다
def get_run(run_id: int) -> dict | None:
    with connect() as c:
        return _row(c.execute("SELECT * FROM runs WHERE run_id=?", (run_id,)).fetchone())


# 작업 목록을 조건(날짜, run_id, 칸, 출처, 시나리오)으로 걸러서 가져온다
def list_runs(date=None, run_id=None, source=None, scenario=None, cell_id=None) -> list[dict]:
    q, a = "SELECT * FROM runs WHERE 1=1", []
    if run_id is not None:
        q += " AND run_id=?"; a.append(run_id)
    if cell_id:
        q += " AND cell_id=?"; a.append(cell_id)
    if date:
        q += " AND substr(started_at,1,10)=?"; a.append(date)
    if source:
        q += " AND source=?"; a.append(source)
    if scenario:
        q += " AND scenario=?"; a.append(scenario)
    with connect() as c:
        return _rows(c.execute(q + " ORDER BY run_id", a).fetchall())


# 가장 최근에 저장된 로봇 상태 한 줄
def latest_state() -> dict | None:
    with connect() as c:
        return _row(c.execute("SELECT * FROM robot_states ORDER BY id DESC LIMIT 1").fetchone())


# 가장 최근 환경 측정 하나 (run_id 를 주면 그 작업 안에서)
def latest_env(run_id=None) -> dict | None:
    with connect() as c:
        if run_id is None:
            r = c.execute("SELECT * FROM env_readings ORDER BY env_id DESC LIMIT 1").fetchone()
        else:
            r = c.execute("SELECT * FROM env_readings WHERE run_id=? ORDER BY env_id DESC LIMIT 1",
                          (run_id,)).fetchone()
        return _row(r)


# 관리자 확인 요청 하나
def get_review(review_id: int) -> dict | None:
    with connect() as c:
        return _row(c.execute("SELECT * FROM reviews WHERE review_id=?", (review_id,)).fetchone())


# 관리자 확인 요청 목록 (status = pending / answered / done / all)
def list_reviews(status="pending", run_id=None, cell_id=None) -> list[dict]:
    q, a = "SELECT * FROM reviews WHERE 1=1", []
    if status and status != "all":
        q += " AND status=?"; a.append(status)
    if run_id is not None:
        q += " AND run_id=?"; a.append(run_id)
    if cell_id:
        q += " AND cell_id=?"; a.append(cell_id)
    with connect() as c:
        return _rows(c.execute(q + " ORDER BY review_id", a).fetchall())


# 가장 최근 판단 하나 (run_id 를 주면 그 작업 안에서)
def latest_step(run_id=None) -> dict | None:
    with connect() as c:
        if run_id is None:
            r = c.execute("SELECT * FROM steps ORDER BY step_id DESC LIMIT 1").fetchone()
        else:
            r = c.execute("SELECT * FROM steps WHERE run_id=? ORDER BY seq DESC LIMIT 1", (run_id,)).fetchone()
        return _row(r)


# 검사 결과를 조건으로 걸러서, 작업의 칸·시나리오·출처와 함께 가져온다
def query_results(date=None, run_id=None, scenario=None, stage=None, passed=None, cell_id=None) -> list[dict]:
    q = ("SELECT i.*, r.cell_id, r.scenario, r.source FROM inspections i JOIN runs r ON r.run_id=i.run_id"
         " WHERE 1=1")
    a = []
    if run_id is not None:
        q += " AND i.run_id=?"; a.append(run_id)
    if date:
        q += " AND substr(i.t,1,10)=?"; a.append(date)
    if scenario:
        q += " AND r.scenario=?"; a.append(scenario)
    if stage:
        q += " AND i.stage=?"; a.append(stage)
    if cell_id:
        q += " AND r.cell_id=?"; a.append(cell_id)
    if passed is not None:
        q += " AND i.passed=?"; a.append(int(passed))
    with connect() as c:
        return _rows(c.execute(q + " ORDER BY i.t", a).fetchall())


# 작업(칸)의 진행률: 세부 작업별 예상·완료 작업량과 비중, 전체 진행률(%)
def run_progress(run_id: int) -> dict:
    with connect() as c:
        rows = c.execute(
            "SELECT stage, SUM(planned_sec) planned, SUM(done_sec) done, MAX(attempt) attempts, MIN(id) first"
            " FROM workloads WHERE run_id=? GROUP BY stage ORDER BY first", (run_id,)).fetchall()
    total = sum(r["planned"] for r in rows)
    done = sum(r["done"] for r in rows)
    return {
        "planned_sec": round(total, 1),
        "done_sec": round(done, 1),
        "progress_pct": round(done / total * 100, 1) if total else None,   # 환경인식 전이면 None
        "stages": [{"stage": r["stage"], "planned_sec": round(r["planned"], 1), "done_sec": round(r["done"], 1),
                    "attempts": r["attempts"], "share_pct": round(r["planned"] / total * 100, 1)} for r in rows],
    }


# 로봇 상태 기록을 작업·시간 범위로 걸러서 가져온다 (최대 limit 줄)
def query_history(run_id=None, t_from=None, t_to=None, limit=20000) -> list[dict]:
    q, a = "SELECT * FROM robot_states WHERE 1=1", []
    if run_id is not None:
        q += " AND run_id=?"; a.append(run_id)
    if t_from:
        q += " AND t>=?"; a.append(t_from)
    if t_to:
        q += " AND t<=?"; a.append(t_to)
    with connect() as c:
        return _rows(c.execute(q + " ORDER BY id LIMIT ?", a + [limit]).fetchall())


# 판단 기록을 작업·칸·단계로 걸러서 순서대로 가져온다
def query_steps(run_id=None, cell_id=None, stage=None) -> list[dict]:
    q, a = "SELECT * FROM steps WHERE 1=1", []
    if run_id is not None:
        q += " AND run_id=?"; a.append(run_id)
    if cell_id:
        q += " AND cell_id=?"; a.append(cell_id)
    if stage:
        q += " AND stage=?"; a.append(stage)
    with connect() as c:
        return _rows(c.execute(q + " ORDER BY run_id, seq", a).fetchall())


# 작업(칸)의 사진들을 찍은 순서대로 가져온다 (기본: 환경인식 사진 + 세부 작업마다 마지막 재인식 사진만)
def query_images(run_id: int, stage=None, kinds=("before", "after"), last_attempt_only=True) -> list[dict]:
    q = "SELECT * FROM images WHERE run_id=?"
    a: list = [run_id]
    if stage:
        q += " AND stage=?"; a.append(stage)
    if kinds:
        q += f" AND kind IN ({','.join('?' * len(kinds))})"; a.extend(kinds)
    with connect() as c:
        rows = [dict(r) for r in c.execute(q + " ORDER BY image_id", a).fetchall()]
    if not last_attempt_only:
        return rows
    # before 는 첫 회차, after 는 세부 작업마다 마지막 회차만 남긴다 (전후 비교용)
    keep: dict = {}
    for r in rows:
        key = (r["stage"], r["kind"])
        if r["kind"] == "before":
            keep.setdefault(key, r)
        else:
            keep[key] = r
    return list(keep.values())


# 여러 작업의 로봇 상태를 모아 관절별 최고 온도·부하, 오차 평균·최대, 비상정지 횟수를 계산한다
def state_stats(run_ids: list[int]) -> dict:
    """모터·오차 요약. 숫자는 여기서 계산하고, LLM 에는 결과만 넘긴다."""
    if not run_ids:
        return {}
    with connect() as c:
        rows = _rows(c.execute(
            f"SELECT temp, load, track_err_mm, pen_gap_mm, estop FROM robot_states"
            f" WHERE run_id IN ({','.join('?' * len(run_ids))})", run_ids).fetchall())
    if not rows:
        return {}
    n = 5
    max_temp = [max((r["temp"][i] for r in rows if r["temp"]), default=None) for i in range(n)]
    max_load = [max((abs(r["load"][i]) for r in rows if r["load"]), default=None) for i in range(n)]
    errs = [r["track_err_mm"] for r in rows if r["track_err_mm"] is not None]
    gaps = [r["pen_gap_mm"] for r in rows if r["pen_gap_mm"] is not None]
    return {
        "samples": len(rows),
        "max_temp_c_by_joint": max_temp,
        "max_load_pct_by_joint": max_load,
        "track_err_mm_avg": round(sum(errs) / len(errs), 2) if errs else None,
        "track_err_mm_max": round(max(errs), 2) if errs else None,
        "pen_gap_mm_avg": round(sum(gaps) / len(gaps), 2) if gaps else None,
        "estop_samples": sum(1 for r in rows if r["estop"]),
    }
