-- 표 8개. 모두 run_id 로 이어진다.
-- 시각(t, *_at)은 'YYYY-MM-DDTHH:MM:SS.fff' 문자열. 문자열 비교로 기간 조회가 된다.
-- 단계(stage)는 슈퍼바이저 단계 ID: 1_slag, 2_spatter, 3_bead, 5_primer_rust, 6_blast
--   (가짜 세계는 흐름도 범위를 채우려고 4_edge, 7_dust, 8_salt, 9_primer 도 쓴다. 0_scan = 환경인식 사진)

-- 작업 목록: 작업 1회당 1줄 (표지). 격자 칸 하나 = 작업 하나
CREATE TABLE IF NOT EXISTS runs (
    run_id            INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at        TEXT NOT NULL,
    ended_at          TEXT,            -- 확인대기·환경대기는 안 끝났으므로 NULL
    result            TEXT,            -- 진행중 / 확인대기 / 환경대기 / 통과 / 실패 / 중단 / 기록 끊김
    source            TEXT NOT NULL,   -- fake / real
    cell_id           TEXT,            -- S-c40-r03 (작업환경 시뮬레이터 칸). 이 작업이 처리한 칸
    scenario          TEXT,            -- 시험할 때만 (W01~W09)
    detector          TEXT,            -- YOLO 가중치 버전
    motion_model      TEXT,            -- 동작 모델(신경망) 버전
    conditions_passed INTEGER,         -- 합격한 단계 수
    conditions_total  INTEGER          -- 수행한 단계 수 (처리 대상이 있던 단계)
);

-- 판단 기록: 공정 노드 1번 실행당 1줄 ("무엇을, 왜")
CREATE TABLE IF NOT EXISTS steps (
    step_id        INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id         INTEGER NOT NULL REFERENCES runs(run_id),
    seq            INTEGER NOT NULL,   -- 작업 안 순번 (db.add_step 이 매김)
    t              TEXT NOT NULL,
    node           TEXT NOT NULL,      -- 칸확인 / 검출 / 작업판단 / 환경검사 / 작업 / 검사 / 관리자확인 / 종료
    stage          TEXT,               -- 단계 ID (1_slag …)
    attempt        INTEGER,            -- 1 = 첫 작업, 2 이상 = 재작업
    cell_id        TEXT,               -- S-c40-r03
    order_in_stage INTEGER,            -- 단계 안 실행 순서 (로봇에서 가까운 순). 작업판단·작업 기록에만
    tool           TEXT,               -- 치핑 해머(니들 스케일러) / 스크레이퍼 / 디스크 그라인더 / 파워 브러시 / 디스크 샌더 / 블라스트 노즐
    path_type      TEXT,               -- 점 / 선 / 면
    decision       TEXT,               -- 예 / 아니오
    reason         TEXT,               -- Q&A "왜?" 의 재료
    confidence     REAL                -- YOLO 신뢰도 평균 0~1 (OpenCV 규칙만이면 NULL)
);

-- 검사 결과: 단계 1회차 작업 뒤 검사 1번당 1줄. 합격 = left_pct ≤ pass_pct 또는 남은 결함 0
CREATE TABLE IF NOT EXISTS inspections (
    insp_id     INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id      INTEGER NOT NULL REFERENCES runs(run_id),
    t           TEXT NOT NULL,
    stage       TEXT NOT NULL,         -- 단계 ID (칸은 runs.cell_id)
    attempt     INTEGER NOT NULL,      -- 1회차, 2회차(재작업) …
    defect_type TEXT,                  -- 슬래그 / 스패터 / 비드 돌출 / 녹·도막 손상. 결함이 아닌 공정 단계는 NULL
    found_count INTEGER,               -- 그 단계에서 처음 찾은 결함 수
    left_count  INTEGER,               -- 이번 회차 뒤 남은 결함 수
    left_pct    REAL,                  -- left_count ÷ found_count × 100 (처음 결함 0 이면 NULL)
    pass_pct    REAL,                  -- 합격 기준 % (기본 10)
    passed      INTEGER NOT NULL       -- 0 / 1
);

-- 환경 측정: 슈퍼바이저가 환경 검사를 할 때마다 1줄. 기준: 습도 ≤ 85%, 기온 5~40℃, 표면 ≥ 이슬점 + 3℃
CREATE TABLE IF NOT EXISTS env_readings (
    env_id         INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id         INTEGER NOT NULL REFERENCES runs(run_id),
    t              TEXT NOT NULL,
    stage          TEXT,               -- 어느 단계 전 검사인가
    attempt        INTEGER,            -- 몇 회차 전 검사인가
    temp_c         REAL NOT NULL,      -- 기온 ℃
    humidity       REAL NOT NULL,      -- 상대습도 %
    surface_temp_c REAL,               -- 표면 온도 ℃ (센서 없으면 NULL)
    dew_point      REAL NOT NULL,      -- 계산한 이슬점 ℃
    ok             INTEGER NOT NULL,   -- 0 / 1 작업 가능 여부
    reasons        TEXT,               -- 안 되는 이유 JSON 목록 (예: ["습도 90% > 85%"])
    source         TEXT NOT NULL       -- stub(입력값) / sensor(실측)
);

-- 관리자 확인 요청: 한 단계를 최대 횟수(5회)만큼 해도 기준 미달이면 1줄. 백엔드는 답을 저장만 한다
CREATE TABLE IF NOT EXISTS reviews (
    review_id    INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id       INTEGER NOT NULL REFERENCES runs(run_id),
    cell_id      TEXT,
    stage        TEXT NOT NULL,        -- 멈춘 단계
    attempt      INTEGER NOT NULL,     -- 멈출 때까지 작업한 회차 수
    found_count  INTEGER,
    left_count   INTEGER,
    left_pct     REAL,
    pass_pct     REAL,
    reason       TEXT NOT NULL,        -- 멈춘 이유
    status       TEXT NOT NULL DEFAULT 'pending',   -- pending(답 대기) / answered(답함) / done(슈퍼바이저가 반영함)
    answer       TEXT,                 -- retry / accept / abort
    answered_by  TEXT,
    note         TEXT,
    requested_at TEXT NOT NULL,
    answered_at  TEXT
);

-- 로봇 상태: 0.1초마다 1줄. goal = 제어 코드 모드, actual = 실제 움직임 모드
CREATE TABLE IF NOT EXISTS robot_states (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id       INTEGER,              -- 작업 중이 아니면 NULL
    t            TEXT NOT NULL,
    goal_joint   TEXT,                 -- JSON [5개] rad
    actual_joint TEXT,                 -- JSON [5개] rad
    goal_pen     TEXT,                 -- JSON {"bx","by","dz"} mm
    actual_pen   TEXT,                 -- JSON {"bx","by","dz"} mm
    track_err_mm REAL,
    pen_gap_mm   REAL,
    load         TEXT,                 -- JSON [5개] %
    temp         TEXT,                 -- JSON [5개] ℃
    volt         REAL,
    current_ma   REAL,
    moving       INTEGER,
    estop        INTEGER,
    link_status  TEXT                  -- connected / offline
);

-- 사진: 1장당 1줄 (칸은 runs.cell_id). 폴더 없이 DB 에만 저장. Q&A 가 요청할 때만 꺼낸다.
CREATE TABLE IF NOT EXISTS images (
    image_id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id   INTEGER NOT NULL REFERENCES runs(run_id),
    stage    TEXT NOT NULL,            -- 어느 단계 사진인가 (0_scan = 환경인식, 1_slag …)
    kind     TEXT NOT NULL,            -- before / after / depth / path(작업 경로 그림) / annotated(검출 표시 그림)
    attempt  INTEGER,                  -- 회차
    mime     TEXT NOT NULL DEFAULT 'image/png',   -- JPG 면 image/jpeg
    data     BLOB NOT NULL,
    taken_at TEXT NOT NULL
);

-- 작업량: 단계 1회차분당 1줄. 진행률 = SUM(done_sec) / SUM(planned_sec)
--   환경인식 때 단계마다 1회차 작업량을 추정해 넣고,
--   검사에서 불합격하면 남은 양으로 다음 회차 작업량을 추정해 한 줄 더 넣는다 (전체 작업량이 늘어남)
CREATE TABLE IF NOT EXISTS workloads (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id      INTEGER NOT NULL REFERENCES runs(run_id),
    stage       TEXT NOT NULL,             -- 단계 ID
    attempt     INTEGER NOT NULL,          -- 1 = 환경인식 때 추정, 2~ = 재작업으로 추가
    planned_sec REAL NOT NULL,             -- 예상 작업 시간 (초). 작업 종류가 달라도 같은 단위로 더할 수 있게
    done_sec    REAL NOT NULL DEFAULT 0,   -- 끝낸 만큼 (그 회차 작업이 끝나면 planned_sec 와 같아짐)
    t           TEXT NOT NULL              -- 추정한 시각
);

CREATE INDEX IF NOT EXISTS idx_steps_run       ON steps(run_id, seq);
CREATE INDEX IF NOT EXISTS idx_insp_run        ON inspections(run_id, stage);
CREATE INDEX IF NOT EXISTS idx_env_run         ON env_readings(run_id, t);
CREATE INDEX IF NOT EXISTS idx_reviews_status  ON reviews(status);
CREATE INDEX IF NOT EXISTS idx_states_run_t    ON robot_states(run_id, t);
CREATE INDEX IF NOT EXISTS idx_images_run      ON images(run_id, stage, kind);
CREATE INDEX IF NOT EXISTS idx_work_run        ON workloads(run_id, stage, attempt);
