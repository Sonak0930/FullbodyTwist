-- 표 7개. 모두 run_id 로 이어진다.
-- 시각(t, *_at)은 'YYYY-MM-DDTHH:MM:SS.fff' 문자열. 문자열 비교로 기간 조회가 된다.
-- 단계(stage)는 시뮬레이터 작업 흐름도의 노드 16개 (순서·이름은 db.STAGES):
--   B1_slag B2_spatter B3_bead B4_edge B5_primer_rust BE_blast_env B6_blast Q1_blast_check
--   C1_dust C2_oil_salt D0_paint_env D1_coat E1_surface E2_dft E3_defect E4_judge (E5 재작업 = E4 의 2회차~)
--   A_scan = 환경인식 사진. 예전 이름(1_slag … 9_primer)은 db.LEGACY_STAGES 로 바꿔 저장한다
-- 용어: run = 작업 1회 = 칸 하나 / stage = 작업 단계(B1_slag …) / attempt = 회차 / step = 판단 기록 한 줄
--   포함 관계: run > stage > attempt > step

-- 작업 목록: 작업 1회당 1줄 (표지). 격자 칸 하나 = 작업 하나
CREATE TABLE IF NOT EXISTS runs (
    run_id            INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at        TEXT NOT NULL,
    ended_at          TEXT,            -- 확인대기·환경대기는 안 끝났으므로 NULL
    result            TEXT NOT NULL DEFAULT '진행중',   -- 진행중 / 확인대기 / 환경대기 / 통과 / 실패 / 중단 / 기록 끊김
    source            TEXT NOT NULL,   -- fake / real
    cell_id           TEXT,            -- S-c40-r03 (작업환경 시뮬레이터 칸). 이 작업이 처리한 칸
    unit_id           TEXT,            -- P-U051-07 (대시보드 VESSEL LOCATOR 의 작업 단위 = 칸의 4분의 1 구역). 칸 전체면 cell_id 와 같음
    scenario          TEXT,            -- 시험할 때만 (W01~W09)
    detector          TEXT,            -- YOLO 가중치 버전
    motion_model      TEXT,            -- 동작 모델(신경망) 버전
    conditions_passed INTEGER,         -- 합격한 단계 수
    conditions_total  INTEGER,          -- 수행한 단계 수 (처리 대상이 있던 단계)
    -- 제약(CHECK): 규칙에 안 맞는 값은 DB 가 직접 거부한다 (자리표시 @…@ 는 db.render_schema 가 채움)
    CONSTRAINT ck_runs_started    CHECK (@TS:started_at@),
    CONSTRAINT ck_runs_ended      CHECK (ended_at IS NULL OR @TS:ended_at@),
    CONSTRAINT ck_runs_result     CHECK (result IN (@RUN_RESULTS@)),
    CONSTRAINT ck_runs_open_end   CHECK ((ended_at IS NULL) = (result IN (@OPEN_RESULTS@))),
    CONSTRAINT ck_runs_source     CHECK (source IN ('fake', 'real')),
    CONSTRAINT ck_runs_cond_pass  CHECK (conditions_passed IS NULL OR (@INT:conditions_passed@ AND conditions_passed >= 0)),
    CONSTRAINT ck_runs_cond_total CHECK (conditions_total IS NULL OR (@INT:conditions_total@ AND conditions_total >= 0)),
    CONSTRAINT ck_runs_cond_order CHECK (conditions_passed IS NULL OR conditions_total IS NULL OR conditions_passed <= conditions_total)
);

-- 판단 기록: 공정 노드 1번 실행당 1줄 ("무엇을, 왜")
CREATE TABLE IF NOT EXISTS steps (
    step_id        INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id         INTEGER NOT NULL REFERENCES runs(run_id),
    seq            INTEGER NOT NULL,   -- 작업 안 순번 (db.add_step 이 매김)
    t              TEXT NOT NULL,
    node           TEXT NOT NULL,      -- 칸확인 / 검출 / 작업판단 / 환경검사 / 작업 / 검사 / 관리자확인 / 종료
    stage          TEXT,               -- 단계 ID (B1_slag …)
    attempt        INTEGER,            -- 1 = 첫 작업, 2 이상 = 재작업
    cell_id        TEXT,               -- S-c40-r03
    order_in_stage INTEGER,            -- 단계 안 실행 순서 (로봇에서 가까운 순). 작업판단·작업 기록에만
    tool           TEXT,               -- 공구 이름 (목록은 db.TOOLS)
    path_type      TEXT,               -- 점 / 선 / 면
    decision       TEXT,               -- 예 / 아니오
    reason         TEXT,               -- Q&A "왜?" 의 재료
    confidence     REAL,               -- YOLO 신뢰도 평균 0~1 (OpenCV 규칙만이면 NULL)
    found_counts   TEXT,                -- 검출 기록에만. JSON {단계: 결함 수}. 0 = 대상 없음, null = 개수 없는 공정(B6_blast 등)
    -- 제약(CHECK): 규칙에 안 맞는 값은 DB 가 직접 거부한다 (자리표시 @…@ 는 db.render_schema 가 채움)
    CONSTRAINT ck_steps_t         CHECK (@TS:t@),
    CONSTRAINT ck_steps_seq       CHECK (@INT:seq@ AND seq >= 1),
    CONSTRAINT ck_steps_node      CHECK (node IN (@NODES@)),
    CONSTRAINT ck_steps_stage     CHECK (stage IS NULL OR stage IN (@STAGES@)),
    CONSTRAINT ck_steps_attempt   CHECK (attempt IS NULL OR (@INT:attempt@ AND attempt >= 1)),
    CONSTRAINT ck_steps_order     CHECK (order_in_stage IS NULL OR (@INT:order_in_stage@ AND order_in_stage >= 1)),
    CONSTRAINT ck_steps_tool      CHECK (tool IS NULL OR tool IN (@TOOLS@)),
    CONSTRAINT ck_steps_path      CHECK (path_type IS NULL OR path_type IN (@PATHS@)),
    CONSTRAINT ck_steps_decision  CHECK (decision IS NULL OR decision IN (@DECISIONS@)),
    CONSTRAINT ck_steps_conf      CHECK (confidence IS NULL OR (@NUM:confidence@ AND confidence >= 0 AND confidence <= 1)),
    CONSTRAINT ck_steps_counts    CHECK (found_counts IS NULL OR @JOBJ:found_counts@)
);

-- 검사 결과: 단계 1회차 작업 뒤 검사 1번당 1줄. 합격 = left_pct ≤ pass_percentage 또는 남은 결함 0
--   (Q1·E2 처럼 다른 기준으로 재는 검사는 슈퍼바이저가 passed 를 정하고 측정값은 detail 에)
CREATE TABLE IF NOT EXISTS inspections (
    insp_id     INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id      INTEGER NOT NULL REFERENCES runs(run_id),
    t           TEXT NOT NULL,
    stage       TEXT NOT NULL,         -- 단계 ID (칸은 runs.cell_id)
    attempt     INTEGER NOT NULL,      -- 1회차, 2회차(재작업) …
    defect_type TEXT,                  -- 결함 종류 (db.DEFECT_TYPES). 결함이 아닌 공정 단계는 NULL
    found_count INTEGER,               -- 그 단계에서 처음 찾은 결함 수
    left_count  INTEGER,               -- 이번 회차 뒤 남은 결함 수
    left_pct    REAL,                  -- left_count ÷ found_count × 100 (처음 결함 0 이면 NULL)
    pass_percentage REAL,              -- 합격 기준: 남은 비율 % 이하 (기본 10)
    passed      INTEGER NOT NULL,      -- 0 / 1
    detail      TEXT,                   -- JSON 측정값 (예: Q1 {"sa": "Sa 2½", "roughness_um": 52}, E2 {"dft_um": [...]})
    -- 제약(CHECK): 규칙에 안 맞는 값은 DB 가 직접 거부한다 (자리표시 @…@ 는 db.render_schema 가 채움)
    CONSTRAINT ck_insp_t        CHECK (@TS:t@),
    CONSTRAINT ck_insp_stage    CHECK (stage IN (@STAGES@)),
    CONSTRAINT ck_insp_attempt  CHECK (@INT:attempt@ AND attempt >= 1),
    CONSTRAINT ck_insp_defect   CHECK (defect_type IS NULL OR defect_type IN (@DEFECTS@)),
    CONSTRAINT ck_insp_found    CHECK (found_count IS NULL OR (@INT:found_count@ AND found_count >= 0)),
    CONSTRAINT ck_insp_left     CHECK (left_count IS NULL OR (@INT:left_count@ AND left_count >= 0)),
    CONSTRAINT ck_insp_leftpct  CHECK (left_pct IS NULL OR (@NUM:left_pct@ AND left_pct >= 0)),
    CONSTRAINT ck_insp_pass_percentage  CHECK (pass_percentage IS NULL OR (@NUM:pass_percentage@ AND pass_percentage >= 0 AND pass_percentage <= 100)),
    CONSTRAINT ck_insp_passed   CHECK (passed IN (0, 1)),
    CONSTRAINT ck_insp_detail   CHECK (detail IS NULL OR @JOBJ:detail@)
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
    source         TEXT NOT NULL,       -- stub(입력값) / sensor(실측)
    -- 제약(CHECK): 규칙에 안 맞는 값은 DB 가 직접 거부한다 (자리표시 @…@ 는 db.render_schema 가 채움)
    CONSTRAINT ck_env_t         CHECK (@TS:t@),
    CONSTRAINT ck_env_stage     CHECK (stage IS NULL OR stage IN (@STAGES@)),
    CONSTRAINT ck_env_attempt   CHECK (attempt IS NULL OR (@INT:attempt@ AND attempt >= 1)),
    CONSTRAINT ck_env_temp      CHECK (@NUM:temp_c@),
    CONSTRAINT ck_env_humidity  CHECK (@NUM:humidity@ AND humidity >= 0 AND humidity <= 100),
    CONSTRAINT ck_env_surface   CHECK (surface_temp_c IS NULL OR @NUM:surface_temp_c@),
    CONSTRAINT ck_env_dew       CHECK (@NUM:dew_point@),
    CONSTRAINT ck_env_ok        CHECK (ok IN (0, 1)),
    CONSTRAINT ck_env_reasons   CHECK (reasons IS NULL OR @JARR:reasons@),
    CONSTRAINT ck_env_source    CHECK (source IN ('stub', 'sensor'))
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
    pass_percentage REAL,
    reason       TEXT NOT NULL,        -- 멈춘 이유
    status       TEXT NOT NULL DEFAULT 'waiting',   -- waiting(답 대기) / answered(답함) / done(슈퍼바이저가 반영함)
    answer       TEXT,                 -- retry / accept / abort
    answered_by  TEXT,
    note         TEXT,
    retry_count  INTEGER,              -- 재작업(retry)일 때 몇 번 더 할지 (그 외엔 NULL)
    requested_at TEXT NOT NULL,
    answered_at  TEXT,
    -- 제약(CHECK): 규칙에 안 맞는 값은 DB 가 직접 거부한다 (자리표시 @…@ 는 db.render_schema 가 채움)
    CONSTRAINT ck_rev_stage     CHECK (stage IN (@STAGES@)),
    CONSTRAINT ck_rev_attempt   CHECK (@INT:attempt@ AND attempt >= 1),
    CONSTRAINT ck_rev_found     CHECK (found_count IS NULL OR (@INT:found_count@ AND found_count >= 0)),
    CONSTRAINT ck_rev_left      CHECK (left_count IS NULL OR (@INT:left_count@ AND left_count >= 0)),
    CONSTRAINT ck_rev_leftpct   CHECK (left_pct IS NULL OR (@NUM:left_pct@ AND left_pct >= 0)),
    CONSTRAINT ck_rev_pass_percentage   CHECK (pass_percentage IS NULL OR (@NUM:pass_percentage@ AND pass_percentage >= 0 AND pass_percentage <= 100)),
    CONSTRAINT ck_rev_reason    CHECK (reason <> ''),
    CONSTRAINT ck_rev_status    CHECK (status IN ('waiting', 'answered', 'done')),
    CONSTRAINT ck_rev_answer    CHECK (answer IS NULL OR answer IN (@ANSWERS@)),
    CONSTRAINT ck_rev_waiting   CHECK ((status = 'waiting') = (answer IS NULL)),
    CONSTRAINT ck_rev_waiting_t CHECK ((status = 'waiting') = (answered_at IS NULL)),
    CONSTRAINT ck_rev_req_t     CHECK (@TS:requested_at@),
    CONSTRAINT ck_rev_ans_t     CHECK (answered_at IS NULL OR @TS:answered_at@)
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
    volt         REAL,                 -- 전체 값: 서보 평균 V
    current_ma   REAL,                 -- 전체 값: 서보 합계 mA
    volt_each    TEXT,                 -- JSON [5개] V, 서보 ID 1~5 자리. 응답 없는 서보는 null
    current_each TEXT,                 -- JSON [5개] mA, 위와 같음
    moving       INTEGER,
    estop        INTEGER,
    link_status  TEXT,                  -- connected / offline
    -- 제약(CHECK): 규칙에 안 맞는 값은 DB 가 직접 거부한다 (자리표시 @…@ 는 db.render_schema 가 채움)
    CONSTRAINT ck_state_t       CHECK (@TS:t@),
    CONSTRAINT ck_state_goalj   CHECK (goal_joint IS NULL OR @JARR:goal_joint:5@),
    CONSTRAINT ck_state_actj    CHECK (actual_joint IS NULL OR @JARR:actual_joint:5@),
    CONSTRAINT ck_state_goalp   CHECK (goal_pen IS NULL OR @JOBJ:goal_pen@),
    CONSTRAINT ck_state_actp    CHECK (actual_pen IS NULL OR @JOBJ:actual_pen@),
    CONSTRAINT ck_state_load    CHECK (load IS NULL OR @JARR:load:5@),
    CONSTRAINT ck_state_temp    CHECK (temp IS NULL OR @JARR:temp:5@),
    CONSTRAINT ck_state_volte   CHECK (volt_each IS NULL OR @JARR:volt_each:5@),
    CONSTRAINT ck_state_cure    CHECK (current_each IS NULL OR @JARR:current_each:5@),
    CONSTRAINT ck_state_moving  CHECK (moving IS NULL OR moving IN (0, 1)),
    CONSTRAINT ck_state_estop   CHECK (estop IS NULL OR estop IN (0, 1)),
    CONSTRAINT ck_state_link    CHECK (link_status IS NULL OR link_status IN ('connected', 'offline'))
);

-- 사진: 1장당 1줄 (칸은 runs.cell_id). 사진 자체는 DB 에 넣지 않고 주소만 적는다. 두 방식 중 하나:
--   path = 로봇이 찍은 사진. 서버가 파일로 저장하고(config.IMAGE_DIR) 그 폴더 기준 경로만 적는다. 예: 93/000012_B1_slag_after_a2.png
--   src  = git 에 올라간 그림 주소 (예: /assets/rendered_tiles/P/P-c25-r03_tab.jpg, frontend/public 기준)
CREATE TABLE IF NOT EXISTS images (
    image_id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id   INTEGER NOT NULL REFERENCES runs(run_id),
    stage    TEXT NOT NULL,            -- 어느 단계 사진인가 (A_scan = 환경인식, B1_slag …)
    kind     TEXT NOT NULL,            -- before / after / depth / path(작업 경로 그림) / annotated(검출 표시 그림)
    attempt  INTEGER,                  -- 회차
    mime     TEXT NOT NULL DEFAULT 'image/png',   -- JPG 면 image/jpeg
    path     TEXT,                     -- 사진 파일 경로 (config.IMAGE_DIR 기준). src 를 쓰면 비워 둠
    size     INTEGER,                  -- 파일 크기 (바이트). path 일 때만
    src      TEXT,                     -- git 에 있는 그림 주소 (/assets/… 로 시작). path 를 쓰면 비워 둠
    taken_at TEXT NOT NULL,
    -- 제약(CHECK): 규칙에 안 맞는 값은 DB 가 직접 거부한다 (자리표시 @…@ 는 db.render_schema 가 채움)
    CONSTRAINT ck_img_stage     CHECK (stage IN (@STAGES_SCAN@)),
    CONSTRAINT ck_img_kind      CHECK (kind IN (@KINDS@)),
    CONSTRAINT ck_img_attempt   CHECK (attempt IS NULL OR (@INT:attempt@ AND attempt >= 1)),
    CONSTRAINT ck_img_mime      CHECK (mime IN (@MIMES@)),
    CONSTRAINT ck_img_size      CHECK (size IS NULL OR (@INT:size@ AND size >= 0)),
    CONSTRAINT ck_img_taken     CHECK (@TS:taken_at@),
    CONSTRAINT ck_img_body      CHECK ((path IS NOT NULL) + (src IS NOT NULL) = 1),   -- 경로나 주소 중 정확히 하나
    CONSTRAINT ck_img_path      CHECK (path IS NULL OR (length(path) > 0 AND path NOT LIKE '/%' AND path NOT LIKE '%..%' AND path NOT LIKE '%\%')),
    CONSTRAINT ck_img_src       CHECK (src IS NULL OR (src LIKE '/assets/%' AND src NOT LIKE '%..%'))
);

-- 비상 정지 기록: 대시보드 E-STOP·F4·해제 1번에 1줄. event_id 가 같으면 한 번만 (대시보드가 직접·로봇 서버 거쳐 두 번 올 수 있음)
CREATE TABLE IF NOT EXISTS estop_events (
    event_id TEXT PRIMARY KEY,
    t        TEXT NOT NULL,
    active   INTEGER NOT NULL,         -- 1 = 정지, 0 = 해제
    source   TEXT NOT NULL,            -- dashboard / F4 / …
    who      TEXT,                     -- 팔을 움직이던 프로그램 (supervisor, line_check …). 없으면 로봇 서버
    msg      TEXT,
    run_id   INTEGER,                  -- 그때 진행중이던 작업 (없으면 NULL)
    robot_delivered INTEGER,           -- 대시보드 정지가 로봇 서버에 닿았는지 (1/0, 모르면 NULL)
    CONSTRAINT ck_estop_t      CHECK (@TS:t@),
    CONSTRAINT ck_estop_active CHECK (active IN (0, 1))
);

CREATE INDEX IF NOT EXISTS idx_estop_t         ON estop_events(t);
CREATE INDEX IF NOT EXISTS idx_steps_run       ON steps(run_id, seq);
CREATE INDEX IF NOT EXISTS idx_insp_run        ON inspections(run_id, stage);
CREATE INDEX IF NOT EXISTS idx_env_run         ON env_readings(run_id, t);
CREATE INDEX IF NOT EXISTS idx_reviews_status  ON reviews(status);
CREATE INDEX IF NOT EXISTS idx_states_run_t    ON robot_states(run_id, t);
CREATE INDEX IF NOT EXISTS idx_images_run      ON images(run_id, stage, kind);