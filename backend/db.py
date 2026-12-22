"""DB 연결과 읽기·쓰기 함수.

recorder.py(쓰기)와 main.py(읽기 + /ingest·/reviews 쓰기)가 같이 쓴다. SQL 은 전부 이 파일에만 둔다.
"""
import contextlib
import contextvars
import json
import re
import sqlite3
from datetime import datetime

import config

# 리스트/딕셔너리라서 JSON 글자로 저장되는 칸들 (읽을 때 다시 되돌림). reasons 는 env_readings, found_counts 는 steps,
#   detail 은 inspections (단계별 측정값: 조도 μm, DFT 값 등)
JSON_COLS = {"goal_joint", "actual_joint", "goal_pen", "actual_pen", "load", "temp", "volt_each", "current_each",
             "reasons", "found_counts", "detail"}

# 정해진 값 목록 (ingest 검증과 가짜 세계가 같이 쓴다)
# 단계 ID = 시뮬레이터 작업 흐름도(archive/workflow-diagram/보호도장_작업흐름.mmd, 아티팩트판) 노드 이름 + 짧은 영어
#   순서는 이 목록 순서 (앞 글자로 정렬하지 않는다). E5 재작업은 따로 단계가 아니라 E4_judge 의 2회차 이후
STAGES = (
    "B1_slag", "B2_spatter", "B3_bead", "B4_edge", "B5_primer_rust",   # ① 표면처리: 판단 + 작업
    "BE_blast_env",                                                    #   블라스팅 전 환경 확인 (게이트)
    "B6_blast", "Q1_blast_check",                                      #   블라스팅 → 청정도·조도 검사
    "C1_dust", "C2_oil_salt",                                          # ② 청소
    "D0_paint_env", "D1_coat",                                         # ③ 도장: 환경 확인(게이트) → 층별 도장
    "E1_surface", "E2_dft", "E3_defect", "E4_judge",                   # ④ 검사 → 판정 (불합격이면 E5 재작업)
)
STAGE_NAMES = {
    "A_scan": "환경인식", "B1_slag": "슬래그", "B2_spatter": "스패터", "B3_bead": "비드", "B4_edge": "모서리 라운딩",
    "B5_primer_rust": "프라이머 손상·녹", "BE_blast_env": "블라스팅 환경 확인", "B6_blast": "블라스팅",
    "Q1_blast_check": "청정도·조도 검사", "C1_dust": "연마재·분진 제거", "C2_oil_salt": "유분·염분 제거",
    "D0_paint_env": "도장 환경 확인", "D1_coat": "층별 도장", "E1_surface": "표면 상태 확인",
    "E2_dft": "도막 두께 측정", "E3_defect": "도장 결함 판별", "E4_judge": "품질 판정·재작업",
}
GATE_STAGES = ("BE_blast_env", "D0_paint_env")   # 환경 확인만 하는 단계 (로봇 작업 없음 → 예상 시간 0)
SCAN_STAGE = "A_scan"                            # 환경인식(검출) 사진의 단계 ID
# 예전 9단계 이름 → 새 이름. ingest 는 옛 이름도 받아서 바꿔 저장하고, init_db 는 옛 기록을 바꿔 둔다
LEGACY_STAGES = {"0_scan": "A_scan", "1_slag": "B1_slag", "2_spatter": "B2_spatter", "3_bead": "B3_bead",
                 "4_edge": "B4_edge", "5_primer_rust": "B5_primer_rust", "6_blast": "B6_blast",
                 "7_dust": "C1_dust", "8_salt": "C2_oil_salt", "9_primer": "D1_coat",
                 "8_contam": "C2_oil_salt", "9_coat": "D1_coat", "10_qc": "E4_judge"}   # 12-21 전 수퍼바이저 이름
# 공구 이름 = 태블릿 칸 번호 + 이름 ('T2 니들 스케일러'). 흐름도·대시보드·태블릿과 같은 이름 (backend/supervisor/contract.json
#   tool_names, R4 2026-12-21 민규 결정) + 팔이 쥐지 않는 검사 장비
def _tool_labels() -> tuple:
    c = json.loads((config.BASE_DIR / "supervisor" / "contract.json").read_text(encoding="utf-8"))["tool_names"]
    return tuple(f"T{n} {v}" for n, v in sorted(((int(k), v) for k, v in c.items() if not k.startswith("_"))))


TOOLS = _tool_labels() + ("검사 카메라", "조도 측정기", "도막 두께계")
# 12-21 전 공구 이름 → 새 이름. ingest 는 옛 이름도 받아서 바꿔 저장하고, init_db 는 옛 기록을 바꿔 둔다
LEGACY_TOOLS = {"치핑 해머(니들 스케일러)": "T2 니들 스케일러", "스크레이퍼": "T3 그라인더", "디스크 그라인더": "T3 그라인더",
                "에지 툴": "T3 그라인더", "파워 브러시": "T4 와이어 브러시", "디스크 샌더": "T3 그라인더",
                "블라스트 노즐": "T5 블라스트 노즐", "진공 흡입 노즐": "T6 진공·에어 노즐", "에어 블로": "T6 진공·에어 노즐",
                "용제 와이핑": "T1 탈지 와이퍼", "붓·롤러": "T7 스트라이프 롤러", "에어리스 스프레이": "T8 에어리스 스프레이"}
DEFECT_TYPES = ("슬래그", "스패터", "비드 돌출", "녹·도막 손상",                 # 공정 단계(B4·B6·C1·C2 등)는 NULL
                "미도장부·오염", "도막 두께 미달", "도장 결함")
NODES = ("칸확인", "검출", "작업판단", "환경검사", "작업", "검사", "관리자확인", "종료")
PATH_TYPES = ("점", "선", "면")
DECISIONS = ("예", "아니오")
IMAGE_KINDS = ("before", "after", "depth", "path", "annotated")
IMAGE_MIMES = ("image/png", "image/jpeg", "image/webp")      # 받는 사진 형식
IMAGE_EXT = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}   # 받는 사진 형식 → 파일 확장자
OPEN_RESULTS = ("진행중", "확인대기", "환경대기")          # 안 끝난 작업의 상태 (ended_at 은 NULL)
END_RESULTS = ("통과", "실패", "중단")                     # 끝난 작업의 결과
REVIEW_ANSWERS = ("retry", "accept", "abort")
PASS_PCT = 10.0                                            # 검사 합격 기준 % (남은 비율)


# 현재 시각(또는 받은 시각)을 "2026-12-10T14:03:21.123" 같은 글자로 만든다
def now_iso(dt: datetime | None = None) -> str:
    return (dt or datetime.now()).isoformat(timespec="milliseconds")


# 이 요청이 시연 DB(DEMO)를 읽는지. main.py 의 DataSourceMiddleware 가 요청마다 켠다 (?source=demo).
#   기록기·ingest·가짜 세계처럼 요청 밖에서 쓰는 코드는 꺼진 채라서 항상 실제 DB(config.DB_PATH)를 쓴다
_use_demo: contextvars.ContextVar[bool] = contextvars.ContextVar("use_demo_db", default=False)


def use_demo(flag: bool) -> contextvars.Token:
    return _use_demo.set(flag)


def reset_demo(token: contextvars.Token) -> None:
    _use_demo.reset(token)


def is_demo() -> bool:
    return _use_demo.get()


def db_path():
    return config.DEMO_DB_PATH if _use_demo.get() else config.DB_PATH


def image_dir():
    return config.DEMO_IMAGE_DIR if _use_demo.get() else config.IMAGE_DIR


# DB 연결을 열고, with 블록이 끝나면 저장(commit) 후 반드시 닫는다
@contextlib.contextmanager
def connect():
    path = db_path()
    if _use_demo.get() and not path.exists():   # 시연 DB 가 없을 때 빈 파일을 새로 만들지 않는다
        raise FileNotFoundError(f"시연 DB 가 없어요: {path}")
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, timeout=5)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")   # 기록기 쓰기 + API 읽기를 동시에
    conn.execute("PRAGMA foreign_keys=ON")    # 없는 run_id 를 가리키는 줄은 저장 거부
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


# schema.sql 의 자리표시를 채운다: 값 목록은 위 상수들, 나머지는 칸 이름으로 만드는 CHECK 조각
#   TS:칸 시각 형식 / INT:칸 정수 / NUM:칸 숫자(정수·실수) / JOBJ:칸 JSON 객체 / JARR:칸[:개수] JSON 목록
def _sql_list(values) -> str:
    return ", ".join("'" + str(v).replace("'", "''") + "'" for v in values)


_TS_GLOB = "'[0-9][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]'"


def render_schema(sql: str) -> str:
    lists = {
        "STAGES": STAGES, "STAGES_SCAN": (SCAN_STAGE,) + STAGES, "TOOLS": TOOLS, "DEFECTS": DEFECT_TYPES,
        "NODES": NODES, "PATHS": PATH_TYPES, "DECISIONS": DECISIONS, "KINDS": IMAGE_KINDS, "MIMES": IMAGE_MIMES,
        "RUN_RESULTS": OPEN_RESULTS + END_RESULTS + (RESULT_CUT,), "OPEN_RESULTS": OPEN_RESULTS,
        "ANSWERS": REVIEW_ANSWERS,
    }
    for k, v in lists.items():
        sql = sql.replace(f"@{k}@", _sql_list(v))
    sql = re.sub(r"@TS:(\w+)@", lambda m: f"{m[1]} GLOB {_TS_GLOB}", sql)
    sql = re.sub(r"@INT:(\w+)@", lambda m: f"typeof({m[1]}) = 'integer'", sql)
    sql = re.sub(r"@NUM:(\w+)@", lambda m: f"typeof({m[1]}) IN ('integer', 'real')", sql)
    sql = re.sub(r"@JOBJ:(\w+)@", lambda m: f"(CASE WHEN json_valid({m[1]}) THEN json_type({m[1]}) = 'object' ELSE 0 END)", sql)
    sql = re.sub(r"@JARR:(\w+)(?::(\d+))?@", lambda m: (
        f"(CASE WHEN json_valid({m[1]}) THEN json_type({m[1]}) = 'array'"
        + (f" AND json_array_length({m[1]}) = {m[2]}" if m[2] else "") + " ELSE 0 END)"), sql)
    left = re.findall(r"@[A-Z_:a-z0-9]+@", sql)
    if left:
        raise ValueError(f"schema.sql 에 채우지 못한 자리표시: {sorted(set(left))}")
    return sql


# schema.sql 을 실행해서 테이블들을 만든다 (이미 있으면 그대로 둠)
# 예전 DB 에는 나중에 생긴 열이 없거나 이름이 옛것이므로 여기서 맞춘다 (이미 맞으면 아무것도 안 함)
def init_db() -> None:
    sql = render_schema((config.BASE_DIR / "schema.sql").read_text(encoding="utf-8"))
    with connect() as c:
        c.executescript(sql)
        cols = lambda tbl: {r[1] for r in c.execute(f"PRAGMA table_info({tbl})")}
        if "found_counts" not in cols("steps"):
            c.execute("ALTER TABLE steps ADD COLUMN found_counts TEXT")
        for tbl in ("inspections", "reviews"):                 # pass_pct → pass_percentage (12/13 이름)
            if "pass_pct" in cols(tbl):
                c.execute(f"ALTER TABLE {tbl} RENAME COLUMN pass_pct TO pass_percentage")
        if "detail" not in cols("inspections"):
            c.execute("ALTER TABLE inspections ADD COLUMN detail TEXT")
        if "src" not in cols("images"):                          # 그림 주소 칸 (예전 DB 에 추가)
            c.execute("ALTER TABLE images ADD COLUMN src TEXT")
        if "data" in cols("images"):
            print("[db] 경고: 이 DB 는 사진을 DB 안에 저장하는 예전 방식이다. python tools/migrate_checks.py 로 이전하면 파일+경로 방식이 된다")
        if "unit_id" not in cols("runs"):                        # 작업 단위(구역) 칸 (예전 DB 에 추가, R2)
            c.execute("ALTER TABLE runs ADD COLUMN unit_id TEXT")
        if "retry_count" not in cols("reviews"):                 # 재작업 횟수 칸 (예전 DB 에 추가)
            c.execute("ALTER TABLE reviews ADD COLUMN retry_count INTEGER")
        for k in ("volt_each", "current_each"):                  # 모터별 전압·전류 칸 (예전 DB 에 추가)
            if k not in cols("robot_states"):
                c.execute(f"ALTER TABLE robot_states ADD COLUMN {k} TEXT")
        c.execute("UPDATE reviews SET status='waiting' WHERE status='pending'")   # 예전 DB: pending → waiting
        _migrate_stage_names(c)
        _migrate_tool_names(c)
        old_runs = c.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='runs'").fetchone()
        if old_runs and "ck_runs_result" not in old_runs[0]:
            print("[db] 경고: 이 DB 에는 CHECK 제약이 없다 (예전 DB). python tools/migrate_checks.py 로 이전하면 적용된다")


# 공구 이름을 'T2 니들 스케일러' 로 바꾼다 (R4). steps 표의 CHECK 에 옛 공구 목록이 박혀 있으면 표를 새 스키마로 다시 만들어 옮긴다
# (CHECK 는 표를 만들 때만 정해져서). steps 를 가리키는 표는 없어서 steps 만 바꿔치기하면 된다
def _migrate_tool_names(c) -> None:
    sql = (c.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='steps'").fetchone() or [""])[0]
    if "ck_steps_tool" in sql and f"'{TOOLS[0]}'" not in sql:
        new = re.search(r"CREATE TABLE IF NOT EXISTS steps \(.*?\n\);",
                        render_schema((config.BASE_DIR / "schema.sql").read_text(encoding="utf-8")), re.S)[0]
        cols = [r[1] for r in c.execute("PRAGMA table_info(steps)")]
        case = "CASE tool " + " ".join(f"WHEN '{o}' THEN '{n}'" for o, n in LEGACY_TOOLS.items()) + " ELSE tool END"
        sel = ", ".join(case if col == "tool" else col for col in cols)
        c.execute("ALTER TABLE steps RENAME TO steps_old_tools")
        c.execute(new)
        c.execute(f"INSERT INTO steps ({', '.join(cols)}) SELECT {sel} FROM steps_old_tools")
        c.execute("DROP TABLE steps_old_tools")
        c.execute("CREATE INDEX IF NOT EXISTS idx_steps_run ON steps(run_id, seq)")
        print("[db] 공구 이름을 'T2 니들 스케일러' 형식으로 바꿨다 (steps 표 다시 만듦)")
    else:
        for o, n in LEGACY_TOOLS.items():
            c.execute("UPDATE steps SET tool=? WHERE tool=?", (n, o))


# 옛 9단계 이름(1_slag …)으로 남은 기록을 새 이름(B1_slag …)으로 바꾼다. 검출 기록의 found_counts 키도
def _migrate_stage_names(c) -> None:
    for tbl in ("steps", "inspections", "env_readings", "reviews", "images"):
        for old, new in LEGACY_STAGES.items():
            c.execute(f"UPDATE {tbl} SET stage=? WHERE stage=?", (new, old))
    rows = c.execute("SELECT step_id, found_counts FROM steps WHERE found_counts IS NOT NULL").fetchall()
    for step_id, fc in rows:
        d = json.loads(fc)
        if isinstance(d, dict) and any(k in LEGACY_STAGES for k in d):
            d = {LEGACY_STAGES.get(k, k): v for k, v in d.items()}
            c.execute("UPDATE steps SET found_counts=? WHERE step_id=?", (_j(d), step_id))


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
              conditions_total=None, started_at=None, cell_id=None, unit_id=None) -> int:
    with connect() as c:
        cur = c.execute(
            "INSERT INTO runs(started_at, result, source, cell_id, unit_id, scenario, detector, motion_model,"
            " conditions_total) VALUES (?,?,?,?,?,?,?,?,?)",
            (started_at or now_iso(), "진행중", source, cell_id, unit_id or cell_id, scenario, detector, motion_model,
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
# 확인대기·환경대기는 끝난 게 아니라 기다리는 중이므로 닫지 않는다 (재시작 뒤에도 관리자 답·환경 회복을 기다림)
def close_stale_runs() -> int:
    with connect() as c:
        cur = c.execute(
            "UPDATE runs SET result=?, ended_at=COALESCE("
            " (SELECT MAX(t) FROM robot_states WHERE robot_states.run_id=runs.run_id),"
            " (SELECT MAX(t) FROM steps WHERE steps.run_id=runs.run_id), started_at)"
            " WHERE ended_at IS NULL AND result=?",
            (RESULT_CUT, "진행중"))
        return cur.rowcount


# 안 끝난 작업의 상태만 바꾼다 (진행중 ↔ 확인대기 ↔ 환경대기). ended_at 은 NULL 그대로. 바꿨으면 True
def set_run_status(run_id: int, result: str) -> bool:
    with connect() as c:
        cur = c.execute("UPDATE runs SET result=? WHERE run_id=? AND ended_at IS NULL", (result, run_id))
        return cur.rowcount > 0


# add_step 이 받아서 저장할 수 있는 선택 항목들(steps 테이블 컬럼 이름)
STEP_FIELDS = ("stage", "attempt", "cell_id", "order_in_stage", "tool", "path_type", "decision", "reason",
               "confidence", "found_counts")


# 작업 안의 판단 하나를 다음 순번(seq)으로 저장한다 (넘겨준 항목만 저장)
def add_step(run_id: int, node: str, t=None, **kw) -> int:
    with connect() as c:
        seq = c.execute("SELECT COALESCE(MAX(seq),0)+1 FROM steps WHERE run_id=?", (run_id,)).fetchone()[0]
        cols = ["run_id", "seq", "t", "node"] + [k for k in STEP_FIELDS if k in kw]
        vals = [run_id, seq, t or now_iso(), node] + [_j(kw[k]) if k in JSON_COLS else kw[k]
                                                      for k in STEP_FIELDS if k in kw]
        cur = c.execute(f"INSERT INTO steps({','.join(cols)}) VALUES ({','.join('?' * len(cols))})", vals)
        return cur.lastrowid


# 남은 비율 % = 남은 수 ÷ 처음 수 × 100 (처음 수가 없거나 0 이면 None)
def left_pct_of(found_count, left_count):
    if not found_count or left_count is None:
        return None
    return round(left_count / found_count * 100, 1)


# 합격 규칙: 남은 결함 0 이거나 남은 비율 ≤ 기준
def is_pass(left_count, left_pct, pass_percentage=PASS_PCT) -> bool:
    return left_count == 0 or (left_pct is not None and left_pct <= pass_percentage)


# 검사 결과 하나(단계, 회차, 처음·남은 결함 수, 합격 여부)를 저장한다. left_pct·passed 를 안 주면 계산
def add_inspection(run_id: int, stage: str, attempt: int, passed=None, defect_type=None,
                   found_count=None, left_count=None, left_pct=None, pass_percentage=PASS_PCT, t=None,
                   detail=None) -> int:
    if left_pct is None:
        left_pct = left_pct_of(found_count, left_count)
    if passed is None:
        passed = is_pass(left_count, left_pct, pass_percentage)
    with connect() as c:
        cur = c.execute(
            "INSERT INTO inspections(run_id, t, stage, attempt, defect_type, found_count, left_count, left_pct,"
            " pass_percentage, passed, detail) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (run_id, t or now_iso(), stage, attempt, defect_type, found_count, left_count, left_pct, pass_percentage,
             int(bool(passed)), _j(detail)))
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
               left_count=None, left_pct=None, pass_percentage=None, requested_at=None) -> int:
    with connect() as c:
        if cell_id is None:
            r = c.execute("SELECT cell_id FROM runs WHERE run_id=?", (run_id,)).fetchone()
            cell_id = r[0] if r else None
        cur = c.execute(
            "INSERT INTO reviews(run_id, cell_id, stage, attempt, found_count, left_count, left_pct, pass_percentage,"
            " reason, status, requested_at) VALUES (?,?,?,?,?,?,?,?,?,'waiting',?)",
            (run_id, cell_id, stage, attempt, found_count, left_count, left_pct, pass_percentage, reason,
             requested_at or now_iso()))
        return cur.lastrowid


# 관리자 답을 적는다. 결과: "ok" / "missing"(없는 요청) / "answered"(이미 답함)
def answer_review(review_id: int, answer: str, answered_by=None, note=None, answered_at=None, retry_count=None) -> str:
    with connect() as c:
        r = c.execute("SELECT status FROM reviews WHERE review_id=?", (review_id,)).fetchone()
        if r is None:
            return "missing"
        if r[0] != "waiting":
            return "answered"
        c.execute("UPDATE reviews SET status='answered', answer=?, answered_by=?, note=?, retry_count=?, answered_at=?"
                  " WHERE review_id=?", (answer, answered_by, note, retry_count, answered_at or now_iso(), review_id))
        return "ok"


# 슈퍼바이저가 답을 반영했다고 표시한다 (answered → done). 바꿨으면 True
def finish_review(review_id: int) -> bool:
    with connect() as c:
        cur = c.execute("UPDATE reviews SET status='done' WHERE review_id=? AND status='answered'", (review_id,))
        return cur.rowcount > 0


# 사진 파일 경로 (IMAGE_DIR 기준): {run_id}/{image_id 6자리}_{단계}_{종류}[_a회차].{확장자}
def _image_rel(run_id: int, image_id: int, stage: str, kind: str, attempt, mime: str) -> str:
    a = f"_a{attempt}" if attempt else ""
    return f"{run_id}/{image_id:06d}_{stage}_{kind}{a}.{IMAGE_EXT.get(mime, 'bin')}"


# 파일 쓰기: 임시 파일에 다 쓴 뒤 이름을 바꿔서, 쓰다 끊겨도 반쪽짜리 사진이 남지 않게 한다
def _write_image(rel: str, data: bytes) -> None:
    p = image_dir() / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_name(p.name + ".tmp")
    tmp.write_bytes(data)
    tmp.replace(p)


# 격자 칸 사진을 저장한다 (칸은 run 이 알고 있음). 사진은 DB 에 넣지 않고 주소만 적는다.
#   data = 사진 바이트 → 파일로 저장하고(IMAGE_DIR) 표에는 경로·크기만
#   src  = git 에 있는 그림 주소 (/assets/…) → 표에는 주소만
def add_image(run_id: int, stage: str, kind: str, data: bytes | None = None, attempt=None,
              mime=None, taken_at=None, src: str | None = None) -> int:
    if mime is None:
        low = (src or "").lower()
        mime = "image/jpeg" if low.endswith((".jpg", ".jpeg")) else "image/webp" if low.endswith(".webp") else "image/png"
    t = taken_at or now_iso()
    with connect() as c:
        if src is not None:
            return c.execute(
                "INSERT INTO images(run_id, stage, kind, attempt, mime, src, taken_at) VALUES (?,?,?,?,?,?,?)",
                (run_id, stage, kind, attempt, mime, src, t)).lastrowid
        cur = c.execute(     # 번호를 알아야 파일 이름을 정하므로 임시 경로로 넣고 곧바로 고친다 (파일 쓰기가 실패하면 표에도 안 남는다)
            "INSERT INTO images(run_id, stage, kind, attempt, mime, path, size, taken_at) VALUES (?,?,?,?,?,?,?,?)",
            (run_id, stage, kind, attempt, mime, "_", len(data or b""), t))
        image_id = cur.lastrowid
        rel = _image_rel(run_id, image_id, stage, kind, attempt, mime)
        _write_image(rel, data or b"")
        c.execute("UPDATE images SET path=? WHERE image_id=?", (rel, image_id))
        return image_id


# 표의 경로 → 실제 파일 위치 (IMAGE_DIR 밖으로 나가는 경로는 거부)
def image_file(row: dict):
    base = image_dir().resolve()
    p = (base / row["path"]).resolve()
    return p if base in p.parents else None


# 로봇 상태 한 순간을 저장한다 (리스트 값은 JSON 글자로, True/False 는 1/0 으로)
def add_state(run_id, s: dict) -> int:
    """s = 정규화된 로봇 상태 (sources/base.py 의 STATE_KEYS)."""
    with connect() as c:
        cur = c.execute(
            "INSERT INTO robot_states(run_id, t, goal_joint, actual_joint, goal_pen, actual_pen, track_err_mm,"
            " pen_gap_mm, load, temp, volt, current_ma, volt_each, current_each, moving, estop, link_status)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (run_id, s.get("t") or now_iso(), _j(s.get("goal_joint")), _j(s.get("actual_joint")),
             _j(s.get("goal_pen")), _j(s.get("actual_pen")), s.get("track_err_mm"), s.get("pen_gap_mm"),
             _j(s.get("load")), _j(s.get("temp")), s.get("volt"), s.get("current_ma"),
             _j(s.get("volt_each")), _j(s.get("current_each")),
             None if s.get("moving") is None else int(s["moving"]),
             None if s.get("estop") is None else int(s["estop"]), s.get("link_status")))
        return cur.lastrowid


# 비상 정지(또는 해제) 한 번을 남긴다. 같은 event_id 가 이미 있으면 그대로 두고 False. robot_delivered 는 나중에 채울 수 있음
def add_estop_event(e: dict) -> bool:
    t = e.get("t") or now_iso()
    if len(t) > 23:
        t = t[:23]
    elif len(t) == 19:
        t += ".000"
    rd = e.get("robot_delivered")
    with connect() as c:
        cur = c.execute(
            "INSERT OR IGNORE INTO estop_events(event_id, t, active, source, who, msg, run_id, robot_delivered)"
            " VALUES (?,?,?,?,?,?,?,?)",
            (str(e["event_id"]), t, int(bool(e.get("active", True))), e.get("source") or "unknown", e.get("who"),
             e.get("msg"), e.get("run_id"), None if rd is None else int(bool(rd))))
        if cur.rowcount == 0 and rd is not None:
            c.execute("UPDATE estop_events SET robot_delivered=? WHERE event_id=? AND robot_delivered IS NULL",
                      (int(bool(rd)), str(e["event_id"])))
        return cur.rowcount > 0


def list_estop_events(limit: int = 50, run_id: int | None = None) -> list[dict]:
    q, a = "SELECT * FROM estop_events", []
    if run_id is not None:
        q += " WHERE run_id=?"; a.append(run_id)
    with connect() as c:
        return _rows(c.execute(q + " ORDER BY t DESC, rowid DESC LIMIT ?", a + [limit]).fetchall())


# ============================================================ 읽기 (main.py)

# 지금 작업: 가장 최근 작업이 아직 안 끝났으면 그 run_id. 팔은 하나라 더 새 작업이 시작됐으면 옛 대기 작업
# (예: 환경대기로 멈춘 2차)은 지금 작업이 아니다. 예전엔 끝난 새 작업을 건너뛰고 옛 대기 작업을 골라
# 관제 '지금 작업'과 로봇 상태 기록이 그 옛 작업에 붙었다 (외판 실물 7차, R43)
def open_run_id() -> int | None:
    with connect() as c:
        r = c.execute("SELECT run_id, ended_at FROM runs ORDER BY run_id DESC LIMIT 1").fetchone()
        return r[0] if r and r[1] is None else None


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


# 환경 측정 기록 (날짜 또는 기간으로). 작업의 칸 번호도 같이
def query_env(date=None, date_from=None, date_to=None, run_id=None) -> list[dict]:
    q = "SELECT e.*, r.cell_id FROM env_readings e JOIN runs r ON r.run_id=e.run_id WHERE 1=1"
    a: list = []
    if date:
        q += " AND substr(e.t,1,10)=?"; a.append(date)
    if date_from:
        q += " AND substr(e.t,1,10)>=?"; a.append(date_from)
    if date_to:
        q += " AND substr(e.t,1,10)<=?"; a.append(date_to)
    if run_id is not None:
        q += " AND e.run_id=?"; a.append(run_id)
    with connect() as c:
        return _rows(c.execute(q + " ORDER BY e.t", a).fetchall())


# 환경 측정이 있는 달 목록 (YYYY-MM)
def env_months() -> list[str]:
    with connect() as c:
        return [r[0] for r in c.execute("SELECT DISTINCT substr(t,1,7) FROM env_readings ORDER BY 1")]


# 관리자 확인 요청 하나
def get_review(review_id: int) -> dict | None:
    with connect() as c:
        return _row(c.execute("SELECT * FROM reviews WHERE review_id=?", (review_id,)).fetchone())


# 관리자 확인 요청 목록 (status = waiting / answered / done / all)
def list_reviews(status="waiting", run_id=None, cell_id=None) -> list[dict]:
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


# ------------------------------------------------------------ 진행률
# 개수 기준 (명세): stages_total · stages_passed · rework_count
# 시간 기준 (덧붙임, 예상값): 지난 작업들에서 잰 "결함 1개당 평균 작업 시간" × 결함 수
#   방법 A: 검출 기록의 found_counts 로 아직 시작 안 한 단계의 결함 수까지 안다
#   방법 B: found_counts 가 없으면 아직 시작 안 한 단계는 그 단계의 평균 소요 시간으로 채운다
#   지난 기록이 없어 평균을 못 내면 time_pct 는 None (개수 기준만 보여 준다)

# 두 시각 사이 초
def _sec(a: str, b: str) -> float:
    return (datetime.fromisoformat(b) - datetime.fromisoformat(a)).total_seconds()


# 단계 순서 = STAGES 목록 순서 (모르는 이름은 맨 뒤)
def _stage_order(stage: str):
    return (STAGES.index(stage) if stage in STAGES else len(STAGES), stage)


# 작업 하나의 단계·회차별 작업 구간: {(stage, attempt): [시작, 끝 또는 None(진행 중)]}
#   시작 = 그 회차 첫 "작업" 기록, 끝 = 그 회차 마지막 "작업" 기록 바로 다음 기록 (보통 "검사")
#   환경대기·관리자 확인으로 기다린 시간은 구간 밖이라 빠진다
def _work_spans(steps: list[dict]) -> dict:
    spans, last_i = {}, {}
    for i, s in enumerate(steps):                     # seq 순서
        if s["node"] == "작업" and s["stage"] and s["attempt"]:
            k = (s["stage"], s["attempt"])
            spans.setdefault(k, [s["t"], None])
            last_i[k] = i
    for k, i in last_i.items():
        if i + 1 < len(steps):
            spans[k][1] = steps[i + 1]["t"]
    return spans


# 그 회차에 손댄 결함 수: 1회차 = 처음 찾은 수, 2회차~ = 직전 회차 검사 뒤 남은 수 (모르면 None)
def _worked(stage: str, attempt: int, insp: dict, found_counts: dict | None):
    if attempt == 1:
        i = insp.get((stage, 1))
        n = i["found_count"] if i else None
        return n if n is not None or not found_counts else found_counts.get(stage)
    i = insp.get((stage, attempt - 1))
    return i["left_count"] if i else None


# 검출 기록의 found_counts (없으면 None = 방법 B)
def _found_counts(steps: list[dict]) -> dict | None:
    return next((s["found_counts"] for s in reversed(steps)
                 if s["node"] == "검출" and s.get("found_counts") is not None), None)


_avg_cache: dict = {}


# 같은 출처(fake/real)의 끝난 회차들로 단계별 평균을 낸다
#   per_unit: 결함 1개당 초 / first: 그 단계 1회차 평균 초 / per_run: 작업 1회당 그 단계 1회차 평균 초 (단계가 없던 작업 포함)
def work_averages(source: str) -> dict:
    with connect() as c:
        key = (source, c.execute("SELECT MAX(step_id) FROM steps").fetchone()[0],
               c.execute("SELECT MAX(insp_id) FROM inspections").fetchone()[0])
        if key in _avg_cache:
            return _avg_cache[key]
        steps = _rows(c.execute(
            "SELECT s.run_id, s.seq, s.t, s.node, s.stage, s.attempt, s.found_counts FROM steps s"
            " JOIN runs r ON r.run_id=s.run_id WHERE r.source=? ORDER BY s.run_id, s.seq", (source,)).fetchall())
        insp_rows = _rows(c.execute(
            "SELECT i.run_id, i.stage, i.attempt, i.found_count, i.left_count FROM inspections i"
            " JOIN runs r ON r.run_id=i.run_id WHERE r.source=?", (source,)).fetchall())
    insp: dict = {}
    for i in insp_rows:
        insp.setdefault(i["run_id"], {})[(i["stage"], i["attempt"])] = i
    by_run: dict = {}
    for s in steps:
        by_run.setdefault(s["run_id"], []).append(s)
    secs, units, firsts, runs = {}, {}, {}, set()
    for run_id, ss in by_run.items():
        fc = _found_counts(ss)
        for (st, a), (t0, t1) in _work_spans(ss).items():
            if t1 is None:
                continue
            d = _sec(t0, t1)
            runs.add(run_id)
            n = _worked(st, a, insp.get(run_id, {}), fc)
            if n:
                secs[st] = secs.get(st, 0.0) + d
                units[st] = units.get(st, 0) + n
            if a == 1:
                firsts.setdefault(st, []).append(d)
    out = {
        "per_unit": {st: secs[st] / units[st] for st in units},
        "first": {st: sum(v) / len(v) for st, v in firsts.items()},
        "per_run": {st: sum(v) / len(runs) for st, v in firsts.items()},
    }
    _avg_cache.clear()
    _avg_cache[key] = out
    return out


# 결함 n개를 처리하는 예상 시간. 개수를 모르거나 1개당 평균이 없으면 그 단계 1회차 평균 (그것도 없으면 None)
#   환경 확인 단계(BE·D0)는 로봇 작업이 없어 0
def _expect(stage: str, n, avg: dict):
    if n == 0 or stage in GATE_STAGES:
        return 0.0
    if n is not None and stage in avg["per_unit"]:
        return n * avg["per_unit"][stage]
    return avg["first"].get(stage)


# 작업(칸) 하나의 진행률: 개수 기준(명세) + 시간 기준 예상(덧붙임)과 단계별 내역
#   avg 를 주면 그 평균을 쓴다 (/progress 가 여러 작업을 볼 때 한 번만 계산하려고)
def run_progress(run_id: int, avg: dict | None = None) -> dict | None:
    run = get_run(run_id)
    if run is None:
        return None
    steps = query_steps(run_id=run_id)
    insp_list = query_results(run_id=run_id)
    insp = {(i["stage"], i["attempt"]): i for i in insp_list}
    last: dict = {}
    for i in insp_list:                                  # 시각 순이라 단계별 마지막 검사가 남는다
        last[i["stage"]] = i
    fc = _found_counts(steps)
    decided = {s["stage"] for s in steps if s["node"] == "작업판단" and s["stage"]}
    skipped = {s["stage"] for s in steps if s["node"] == "작업판단" and s["decision"] == "아니오" and s["stage"]}
    planned = None if fc is None else [st for st, n in fc.items() if n != 0 and st not in skipped]
    ended = run["ended_at"] is not None

    # 개수 기준 (명세). 작업 중 분모: found_counts 가 있으면 할 단계 수, 없으면 지금까지 검사한 단계 수
    if ended:
        total = run["conditions_total"] or (len(planned) if planned is not None else len(last))
    else:
        total = len(planned) if planned is not None else (run["conditions_total"] or len(last))
    if ended and run["conditions_passed"] is not None:
        passed = run["conditions_passed"]
    else:
        passed = sum(1 for i in last.values() if i["passed"])
    rework = sum(max(i["attempt"] - 1, 0) for i in last.values())

    # 시간 기준 (예상)
    avg = avg if avg is not None else work_averages(run["source"])
    spans = _work_spans(steps)
    now = max((s["t"] for s in steps), default=run["started_at"])
    if not ended:
        with connect() as c:
            t = c.execute("SELECT MAX(t) FROM robot_states WHERE run_id=?", (run_id,)).fetchone()[0]
        now = max(now, t or now)
    reviews = {(r["stage"], r["attempt"]): r for r in list_reviews("all", run_id=run_id)}
    looking = not ended or run["result"] != "통과"       # 남은 일을 셀지 (통과로 끝났으면 남은 일 없음)
    future = [st for st in STAGES if st not in decided] if fc is None and looking else []
    stages = sorted(set(planned or []) | {k[0] for k in spans} | (decided - skipped) | set(future), key=_stage_order)

    rows, done_sum, total_sum, unknown = [], 0.0, 0.0, False
    for st in stages:
        atts = sorted(a for s, a in spans if s == st)
        done = tot = 0.0
        state = "끝남"
        for a in atts:
            t0, t1 = spans[(st, a)]
            if t1 is not None:
                x = _sec(t0, t1)
                done, tot = done + x, tot + x
            else:                                        # 진행 중인 회차: 지금까지 걸린 시간, 예상보다 길면 그만큼
                x = max(0.0, _sec(t0, now))
                e = _expect(st, _worked(st, a, insp, fc), avg)
                unknown |= e is None
                done, tot = done + x, tot + max(x, e or 0.0)
                state = "진행중"
        if not atts and st in last:                      # 로봇 작업 없이 검사·환경 확인만 하는 단계 (게이트 등)
            state = "끝남" if last[st]["passed"] else "진행중"
        elif looking and not atts:                       # 아직 시작 안 한 단계
            if st in skipped:
                continue
            if fc is not None or st in decided:          # 방법 A (개수) / 할 단계로 정해졌는데 개수를 모름
                e = _expect(st, fc.get(st) if fc else None, avg)
            else:                                        # 방법 B: 할지 말지도 모름 → 작업 1회당 평균
                e = 0.0 if st in GATE_STAGES else avg["per_run"].get(st)
            unknown |= e is None
            tot += e or 0.0
            state = "남음"
        elif looking and state == "끝남":                 # 마지막 회차가 불합격이면 재작업 1회차분을 더한다
            i = insp.get((st, atts[-1]))
            rv = reviews.get((st, atts[-1]))
            if i and not i["passed"] and (rv is None or rv["answer"] == "retry"):
                e = _expect(st, i["left_count"], avg)
                unknown |= e is None
                tot += e or 0.0
                state = "재작업 남음"
        n = fc.get(st) if fc else None
        rows.append({"stage": st, "found_count": insp[(st, 1)]["found_count"] if (st, 1) in insp else n,
                     "attempts": len(atts), "done_sec": round(done, 1), "total_sec": round(tot, 1), "state": state})
        done_sum, total_sum = done_sum + done, total_sum + tot

    time_ok = not unknown and total_sum > 0
    # 이번 작업에서 "할 필요 없어서" 건너뛴 단계 수 (결함 0개, 또는 작업판단이 아니오). 화면이 합격+건너뜀 으로 진행률을 보여 줄 때 쓴다
    skipped_n = len([st for st in fc if st not in planned]) if (fc is not None and planned is not None) else len(skipped)
    return {
        "stages_skipped": skipped_n,                     # 건너뛴 단계 수 (stages_total 에는 안 들어 있음)
        "stages_total": total,                           # 할 단계 수
        "stages_passed": passed,                         # 합격한 단계 수
        "rework_count": rework,                          # 재작업 횟수
        "time_pct": round(min(done_sum / total_sum * 100, 100.0), 1) if time_ok else None,
        "time_basis": "found_counts" if fc is not None else "average",   # 방법 A / 방법 B
        "done_sec": round(done_sum, 1),
        "total_sec": round(total_sum, 1) if time_ok else None,
        "stages": rows,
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
