"""가짜 세계: 팀원 코드 없이도 기록기·API·화면을 돌려보기 위한 개발용 출처.

시뮬레이터 작업 흐름도 16칸(환경인식 → ① 표면처리 B1~B5·BE·B6·Q1 → ② 청소 C1~C2 → ③ 도장 D0~D1
→ ④ 검사 E1~E4, 불합격이면 E5 재작업)과 로봇팔을 함께 흉내낸다. 기록 모양은 슈퍼바이저 약속(김민규 제안)에 맞춘다.
  - 작업(run) 1개 = 격자 칸 1개. 결함 단계는 "작업판단 → (작업 → 검사) 회차 반복"
  - 검사 합격 = 남은 비율(left_pct) ≤ 10%(pass_percentage) 또는 남은 결함 0. 5회 해도 미달이면 관리자 확인(확인대기)
  - 환경 확인은 흐름도대로 BE(블라스팅 전)·D0(도장 전) 두 곳. 가짜 온습도 센서(env_stub: 기상청 거제 그 달
    범위 안에서 비슷한 값)로 재고, 습도·이슬점이 안 맞으면 환경대기 → 잠시 뒤 다시 잰다
  - Q1(청정도·조도)이 떨어지면 B6 재블라스팅 → Q1 다시. E1~E3 측정 결과로 E4 판정, 미달이면 E5 재작업(E4 2회차~)
  - 로봇 상태: goal(목표)과 actual(실제)이 숨은 오차만큼 어긋난다 → 두 모드 시험 가능
  - 사진: 환경인식(A_scan) before·depth·annotated + 회차마다 path·after + 검사·도장 뒤 after 1장

팀원 코드가 준비되면 config 의 ROBOT_SOURCE, PROCESS_SOURCE 를 바꾸면 이 파일은 안 쓰인다.
runs.source 는 'fake' 로 남으므로 실물 통계와 섞이지 않는다.
"""
import math
import random
import struct
import time
import zlib
from datetime import datetime, timedelta

import config
import db
from sources.env_stub import EnvStub

# 가짜 팔 움직임 기준값: 속도, 누를/들 높이, 시작 위치, 붓 폭
SPEED_MM_S = 40.0                # 펜 끝 이동 속도
CONTACT_DZ = -1.5                 # 표면에 눌렀을 때 높이
LIFT_DZ = 20.0                    # 들었을 때 높이
HOME = (150.0, 100.0, 30.0)       # 태블릿 좌표 (mm): 300 x 200
BRUSH_MM = 10.0

# 흐름도의 단계 (순서대로). stage 는 db.STAGES 의 단계 ID. kind 로 흐름이 갈린다
#   defect: 대상이 있으면 작업 → 검사 회차 반복 (남은 비율로 합격)
#   gate:   환경 확인만 (BE, D0)          check: 로봇이 측정만 하고 결과 기록 (Q1, E1~E3)
#   coat:   층별 도장 (D1)                 judge: E1~E3 결과로 판정, 미달이면 E5 재작업 회차 (E4)
#   found: 처음 찾는 결함(대상) 수 범위 / present: 이 칸에 처리 대상이 있을 확률 / whole: 칸 전체 작업
#   yolo: YOLO 로 찾는 결함이면 True (confidence 를 남김). 아니면 OpenCV 규칙이라 NULL
STAGES = [
    dict(stage="B1_slag", kind="defect", name="슬래그", defect="슬래그", tool="T2 니들 스케일러",
         path_type="면", unit="개", found=(4, 15), present=0.7, yolo=True),
    dict(stage="B2_spatter", kind="defect", name="스패터", defect="스패터", tool="T3 그라인더", path_type="점",
         unit="개", found=(20, 110), present=0.7, yolo=True),
    dict(stage="B3_bead", kind="defect", name="비드", defect="비드 돌출", tool="T3 그라인더", path_type="선",
         unit="개", found=(2, 8), present=0.6, yolo=True),
    dict(stage="B4_edge", kind="defect", name="모서리 라운딩", defect=None, tool="T3 그라인더", path_type="선",
         unit="곳", found=(1, 4), present=0.5),
    dict(stage="B5_primer_rust", kind="defect", name="프라이머 손상·녹", defect="녹·도막 손상", tool="T4 와이어 브러시",
         path_type="선", unit="개", found=(3, 12), present=0.5, yolo=True),
    dict(stage="BE_blast_env", kind="gate", name="블라스팅 환경 확인", present=1.0),
    dict(stage="B6_blast", kind="defect", name="블라스팅", defect=None, tool="T5 블라스트 노즐", path_type="면",
         unit="구역", found=(24, 24), present=1.0, whole=True),
    dict(stage="Q1_blast_check", kind="check", name="청정도·조도 검사", tool="조도 측정기", path_type="점",
         points=5, present=1.0),
    dict(stage="C1_dust", kind="defect", name="연마재·분진 제거", defect=None, tool="T6 진공·에어 노즐", path_type="면",
         unit="구역", found=(6, 12), present=0.9, whole=True),
    dict(stage="C2_oil_salt", kind="defect", name="유분·염분 제거", defect=None, tool="T1 탈지 와이퍼", path_type="점",
         unit="곳", found=(2, 6), present=0.4),
    dict(stage="D0_paint_env", kind="gate", name="도장 환경 확인", present=1.0),
    dict(stage="D1_coat", kind="coat", name="층별 도장", present=1.0),
    dict(stage="E1_surface", kind="check", name="표면 상태 확인", defect="미도장부·오염", tool="검사 카메라",
         path_type="면", unit="곳", present=1.0),
    dict(stage="E2_dft", kind="check", name="도막 두께 측정", defect="도막 두께 미달", tool="도막 두께계",
         path_type="점", points=10, unit="점", present=1.0),
    dict(stage="E3_defect", kind="check", name="도장 결함 판별", defect="도장 결함", tool="검사 카메라",
         path_type="면", unit="곳", present=1.0),
    dict(stage="E4_judge", kind="judge", name="품질 판정·재작업", defect=None, tool="T7 스트라이프 롤러", path_type="점",
         unit="곳", present=1.0),
]
NDFT_UM = 320                        # 도막 두께 기준 (밸러스트 탱크 PSPC 320 μm). 90/10 규칙으로 판정
COAT_LAYERS = 2                      # 최소 스트라이프 2회 · 스프레이 2회
Q1_FAIL = 0.15                       # 청정도·조도 미달 확률 (→ 재블라스팅)
MAX_ATTEMPT = 5                      # 단계 하나를 이만큼 해도 미달이면 관리자 확인 요청
STUBBORN = 0.06                      # 단계가 잘 안 지워질 확률 (→ 관리자 확인까지 감)
IDX = {s["stage"]: i for i, s in enumerate(STAGES)}
ENV_WAIT_SEC = 15.0                  # 환경대기 뒤 다시 재기까지

# 작업할 격자 칸들 (차례대로 하나씩 작업). 태블릿 한 장 = 칸 하나로 본다
# 태블릿 크기와 위치 숫자는 fake_world.py 안에만 있음
# 다른 파일(db.py, routers, recorder)은 이 숫자를 사용하지 않는 상태
CELLS = ["S-c40-r03", "S-c41-r03", "S-c40-r04", "S-c41-r04"]
TABLET = (10, 10, 290, 190)          # 전체 면 작업(블라스팅·분진·도장·검사 촬영) 범위 (mm)


# ------------------------------------------------------------------ 그림 (PNG, 외부 라이브러리 없이)
# 흑백 픽셀을 PNG 파일 바이트로 만든다
def _png_gray(w: int, h: int, px: bytearray) -> bytes:
    raw = b"".join(b"\x00" + bytes(px[y * w:(y + 1) * w]) for y in range(h))

    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 0, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


# 결함 사진 흉내: 결함이 심할수록 검은 점이 많다. boxes 를 주면 검출 상자 테두리도 그린다 (annotated)
def defect_image(rng: random.Random, density: float, boxes=(), w=96, h=64) -> bytes:
    px = bytearray([205] * (w * h))
    for _ in range(int(max(density, 0) * 600)):
        x, y = rng.randrange(w), rng.randrange(h)
        for dx in (0, 1):
            for dy in (0, 1):
                if x + dx < w and y + dy < h:
                    px[(y + dy) * w + x + dx] = 60
    for x0, y0, x1, y1 in boxes:          # 태블릿 mm → 픽셀
        a, b = int(x0 * w / 300), int(y0 * h / 200)
        c, d = min(w - 1, int(x1 * w / 300)), min(h - 1, int(y1 * h / 200))
        for x in range(a, c + 1):
            px[b * w + x] = px[d * w + x] = 0
        for y in range(b, d + 1):
            px[y * w + a] = px[y * w + c] = 0
    return _png_gray(w, h, px)


# 깊이 사진 흉내: 왼쪽에서 오른쪽으로 밝아지는 그림
def depth_image(w=96, h=64) -> bytes:
    return _png_gray(w, h, bytearray((40 + (x * 180) // w) for y in range(h) for x in range(w)))


# 작업 경로 그림: 펜이 표면에 닿은 구간을 검은 선으로
def path_image(pts: list[tuple], w=96, h=64) -> bytes:
    px = bytearray([235] * (w * h))
    for (x0, y0, z0), (x1, y1, z1) in zip(pts, pts[1:]):
        if z0 > 0 or z1 > 0:
            continue
        n = max(1, int(math.dist((x0, y0), (x1, y1)) / 2))
        for i in range(n + 1):
            x = int((x0 + (x1 - x0) * i / n) * w / 300)
            y = int((y0 + (y1 - y0) * i / n) * h / 200)
            if 0 <= x < w and 0 <= y < h:
                px[y * w + x] = 30
    return _png_gray(w, h, px)



# ------------------------------------------------------------------ 가짜 팔 (IK 흉내)
# 펜 끝 좌표 → 관절 각도 5개 (그럴듯한 가짜 계산)
def pseudo_ik(x: float, y: float, z: float) -> list[float]:
    """진짜 IK 가 아니다. 좌표에 따라 그럴듯하게 바뀌는 관절 5개 (rad) 를 만든다."""
    dx, dy = x - 150.0, y + 120.0          # 팔 베이스가 태블릿 아래쪽 가운데에 있다고 가정
    r = math.hypot(dx, dy)
    base = math.atan2(dx, dy)
    shoulder = 0.35 + (r - 120) / 400
    elbow = 1.30 - (r - 120) / 300 - z / 200
    wrist = 1.57 - (shoulder + elbow)
    return [round(v, 4) for v in (base, shoulder, elbow, wrist, 0.0)]


# 로봇 상태와 공정 기록을 둘 다 주는 가짜 세계 (base.py 약속을 지킴)
class FakeWorld:
    """RobotSource 이자 ProcessSource. 기록기가 poll() 과 read() 를 번갈아 부른다."""

    # 시작 상태: 팔 위치, 숨은 오차, 모터 온도, 할 일 목록
    #   auto_answer_sec: 관리자 확인 요청에 이 시간(초) 안에 답이 없으면 가짜 세계가 스스로 답한다 (None = 계속 기다림)
    def __init__(self, seed: int | None = None, idle_sec: float = 5.0, start: datetime | None = None,
                 auto_answer_sec: float | None = 120.0):
        self.rng = random.Random(seed)
        self.clock = start or datetime.now()
        self.idle_sec = idle_sec
        self.auto_answer_sec = auto_answer_sec
        self.goal = list(HOME)
        self.actual = list(HOME)
        self.joint_bias = [self.rng.uniform(-0.02, 0.02) for _ in range(5)]   # 숨은 0점 오차
        self.pen_bias = (self.rng.uniform(0.5, 1.2), self.rng.uniform(-1.0, -0.4))
        self.temp = [29.0, 31.0, 30.5, 28.5, 27.5]
        self.run_id: int | None = None
        self.cell: str | None = None          # 지금 작업 중인 격자 칸
        self.passed: set = set()              # 이번 작업에서 합격(또는 관리자 통과 처리)한 단계들
        self.todo: dict = {}                  # 이번 칸에서 처리할 단계들 (stage ID → 상태)
        self.stage_i = 0                      # STAGES 중 다음에 판단할 순번
        self.conf = None                      # 이번 칸 YOLO 신뢰도 평균
        self.last_env: dict | None = None     # 직전 환경 측정값 (BE·D0 검사 결과에 남김)
        self.env_wait = False                 # 환경대기 중인지
        self.env = EnvStub(seed=seed)         # 가짜 온습도 센서 (기상청 거제 그 달 범위 안에서 비슷한 값)
        self.review: dict | None = None       # 답을 기다리는 관리자 확인 요청
        self.actions: list = []
        self.moving = False
        self.t_sim = 0.0
        self.next_run_at = 1.0
        self.runs_done = 0
        self._mono = None

    # ---------- 출처 약속 ----------
    # 지금 작업 번호를 알려준다
    def current_run_id(self):
        return self.run_id

    # recorder가 부를 때마다 흐른 실제 시간만큼 세계를 진행시킨다
    def poll(self) -> None:
        now = time.monotonic()
        dt = 0.0 if self._mono is None else now - self._mono
        self._mono = now
        self.tick(min(dt, 0.5))

    # 지금 로봇 상태를 돌려준다
    def read(self) -> dict:
        return self.state()

    # ---------- 시간 진행 ----------
    # dt초만큼 시간을 흘려 할 일 목록을 실행하고, 팔 위치·온도를 갱신한다
    #   할 일 종류: call(함수 실행) / wait(초) / move(펜 끝 목표점) / until(조건이 참이 될 때까지 멈춤)
    def tick(self, dt: float) -> None:
        self.t_sim += dt
        self.clock += timedelta(seconds=dt)
        if not self.actions and self.run_id is None and self.t_sim >= self.next_run_at:
            self._plan_run()
        budget, self.moving = dt, False
        while self.actions:
            kind, arg = self.actions[0]
            if kind == "call":
                self.actions.pop(0)
                arg()
                continue
            if kind == "until":
                if arg():
                    self.actions.pop(0)
                    continue
                break
            if budget <= 0:
                break
            if kind == "wait":
                if arg <= budget:
                    budget -= arg
                    self.actions.pop(0)
                else:
                    self.actions[0] = ("wait", arg - budget)
                    budget = 0
            elif kind == "move":
                self.moving = True
                d = [arg[i] - self.goal[i] for i in range(3)]
                dist = math.sqrt(sum(v * v for v in d))
                step = SPEED_MM_S * budget
                if dist <= step:
                    self.goal = list(arg)
                    budget -= dist / SPEED_MM_S
                    self.actions.pop(0)
                else:
                    self.goal = [self.goal[i] + d[i] * step / dist for i in range(3)]
                    budget = 0
        # 실제 팔은 목표를 살짝 늦게, 살짝 비껴서 따라간다
        k = min(1.0, dt * 8)
        target = [self.goal[0] + self.pen_bias[0], self.goal[1] + self.pen_bias[1], self.goal[2]]
        for i in range(3):
            self.actual[i] += (target[i] - self.actual[i]) * k + self.rng.gauss(0, 0.05)
        heat = 0.6 if self.moving else 0.0
        self.temp = [t + dt * (heat * (1 + j * 0.3) - (t - 28) * 0.01) for j, t in enumerate(self.temp)]

    # 지금 상태를 base.py 약속 모양(dict)으로 만든다
    def state(self) -> dict:
        contact = self.goal[2] <= 0
        load = [round(v, 1) for v in (2.0, 18 + (12 if contact else 0), 14 + (8 if contact else 0),
                                       6.0, 1.0)] if self.moving else [1.0, 8.0, 6.0, 2.0, 0.5]
        aj = pseudo_ik(*self.actual)
        return {
            "t": db.now_iso(self.clock),
            "goal_joint": pseudo_ik(*self.goal),
            "actual_joint": [round(aj[i] + self.joint_bias[i] + self.rng.gauss(0, 0.002), 4) for i in range(5)],
            "goal_pen": {"bx": round(self.goal[0], 2), "by": round(self.goal[1], 2), "dz": round(self.goal[2], 2)},
            "actual_pen": {"bx": round(self.actual[0], 2), "by": round(self.actual[1], 2),
                           "dz": round(self.actual[2], 2)},
            "track_err_mm": round(math.hypot(self.actual[0] - self.goal[0], self.actual[1] - self.goal[1]), 2),
            "pen_gap_mm": round(abs(self.rng.gauss(0.6, 0.2)), 2) if contact else None,
            "load": load,
            "temp": [round(t, 1) for t in self.temp],
            "volt": 12.1,
            "current_ma": round(sum(load) * 6.5, 1),
            "moving": int(self.moving),
            "estop": 0,
            "link_status": "connected",
        }

    # ---------- 작업 1회 계획 ----------
    # 작업 1회 시작: 칸 하나를 골라 처리할 단계와 결함 수, 1회차 경로를 정한다. 나머지는 진행하면서 정한다
    def _plan_run(self) -> None:
        r = self.rng
        self.cell = CELLS[self.runs_done % len(CELLS)]
        self.passed, self.stage_i, self.env_wait, self.review = set(), 0, False, None
        self.conf = round(r.uniform(0.82, 0.97), 2)
        self.todo = {}
        for s in STAGES:
            if r.random() >= s["present"]:
                continue
            st = dict(s, att=0, paths={})
            if s["kind"] == "defect":
                found = r.randint(*s["found"])
                boxes = [TABLET] if s.get("whole") else [self._random_box() for _ in range(r.randint(1, 3))]
                st.update(found=found, left=found, boxes=boxes, stubborn=r.random() < STUBBORN)
                st["paths"][1] = self._paths(st, found)
            self.todo[s["stage"]] = st
        self.actions += [("call", self._start), ("wait", 1.0), ("call", self._detect), ("call", self._next_stage)]

    # 지금 하던 일 바로 앞에 새 할 일들을 끼워 넣는다 (진행하면서 정해지는 흐름용)
    def _front(self, acts: list) -> None:
        self.actions[0:0] = acts

    # 단계 하나의 이번 회차 경로들: [(작업 대상 상자, 펜 경로)]. 남은 양이 줄면 상자 수도 줄인다
    def _paths(self, st: dict, amount: int) -> list[tuple]:
        boxes = st["boxes"]
        n = max(1, math.ceil(len(boxes) * amount / st["found"]))
        per = min(6, math.ceil(amount / n))                  # 점 작업: 상자 하나에 찍을 점 수 (최대 6)
        return [(b, self._path(st["path_type"], b, per, wide=st.get("whole", False))) for b in boxes[:n]]

    # 칸(태블릿) 안에서 국소 작업 구역 하나를 무작위로 정한다
    def _random_box(self) -> tuple:
        r = self.rng
        x0, y0 = r.uniform(20, 180), r.uniform(20, 120)
        return (round(x0), round(y0), round(x0 + r.uniform(40, 100)), round(y0 + r.uniform(20, 60)))

    # 경로 모양(점/선/면)에 따라 펜이 지나갈 점들을 만든다. wide = 칸 전체 면이라 간격을 넓게
    def _path(self, path_type: str, box: tuple, points: int, wide: bool = False) -> list[tuple]:
        x0, y0, x1, y1 = box
        pts = []
        if path_type == "면":                         # 지그재그 (ㄹ자)
            pitch = 25.0 if wide else BRUSH_MM
            y, left = y0, True
            pts.append((x0, y0, LIFT_DZ))
            while y <= y1:
                a, b = (x0, x1) if left else (x1, x0)
                pts += [(a, y, CONTACT_DZ), (b, y, CONTACT_DZ)]
                y += pitch
                left = not left
        elif path_type == "선":                       # 한 줄
            ym = (y0 + y1) / 2
            pts += [(x0, ym, LIFT_DZ), (x0, ym, CONTACT_DZ), (x1, ym, CONTACT_DZ)]
        else:                                         # 점 여러 개
            for _ in range(max(points, 1)):
                x, y = self.rng.uniform(x0, x1), self.rng.uniform(y0, y1)
                pts += [(x, y, LIFT_DZ / 2), (x, y, CONTACT_DZ), (x, y, LIFT_DZ / 2)]
        last = pts[-1]
        pts.append((last[0], last[1], LIFT_DZ))
        return pts

    # ---------- 흐름 ----------
    # 칸확인: 작업 시작을 runs 표에 기록
    def _start(self) -> None:
        self.run_id = db.start_run(source="fake", cell_id=self.cell, detector=config.DETECTOR_VERSION,
                                   motion_model=config.MOTION_MODEL_VERSION, conditions_total=len(self.todo),
                                   started_at=db.now_iso(self.clock))
        self._step("칸확인", reason=f"{self.cell} 작업 시작")

    # 검출(환경인식): 칸 전체 사진 3장(before·depth·annotated) → 단계별 결함 수(found_counts, 대상 없으면 0)
    #   결함이 아닌 단계(환경 확인·검사·도장·판정)는 null = 개수 없는 공정 → 진행률은 그 단계 평균 시간으로
    def _detect(self) -> None:
        defects = [st for st in self.todo.values() if st["kind"] == "defect" and st["defect"]]
        dens = min(1.0, 0.15 * len(defects))
        boxes = [b for st in defects for b in st["boxes"]]
        self._image(db.SCAN_STAGE, "before", 1, defect_image(self.rng, dens))
        self._image(db.SCAN_STAGE, "depth", 1, depth_image())
        self._image(db.SCAN_STAGE, "annotated", 1, defect_image(self.rng, dens, boxes))
        work = [st for st in self.todo.values() if st["kind"] == "defect"]
        found = ", ".join(f"{st['name']} {st['found']}{st['unit']}" for st in work) or "대상 없음"
        counts = {s["stage"]: ((self.todo[s["stage"]]["found"] if s["stage"] in self.todo else 0)
                               if s["kind"] == "defect" else None) for s in STAGES}
        self._step("검출", confidence=self.conf, reason=found, found_counts=counts)

    # 작업판단: 다음 단계로. 대상이 없으면 "아니오"로 넘어가고, 있으면 kind 에 맞는 흐름을 시작한다. 다 끝나면 종료
    def _next_stage(self) -> None:
        while self.stage_i < len(STAGES):
            s = STAGES[self.stage_i]
            self.stage_i += 1
            st = self.todo.get(s["stage"])
            if st is None:
                self._step("작업판단", stage=s["stage"], decision="아니오", reason=f"{s['name']} 대상 없음 → 다음 단계")
                continue
            kind = st["kind"]
            if kind == "defect":
                self._step("작업판단", stage=st["stage"], attempt=1, tool=st["tool"], path_type=st["path_type"],
                           decision="예", confidence=self.conf if st.get("yolo") else None,
                           reason=f"{st['name']} {st['found']}{st['unit']} 검출 → {st['path_type']} 작업 "
                                  f"(대상 {len(st['paths'][1])}곳, 가까운 순)")
                self._front(self._attempt(st, 1))
            elif kind == "gate":
                self._step("작업판단", stage=st["stage"], attempt=1, decision="예",
                           reason=f"{st['name']}: 습도 ≤ 85% · 강판 ≥ 이슬점 + 3℃ 확인")
                self._front([("call", lambda st=st: self._env_check(st["stage"], 1, then=lambda: self._gate_ok(st)))])
            elif kind == "check":
                if st["att"] == 0:
                    self._step("작업판단", stage=st["stage"], attempt=1, tool=st["tool"], path_type=st["path_type"],
                               decision="예", reason=f"{st['name']} 시작")
                self._front(self._check(st, st["att"] + 1))
            elif kind == "coat":
                self._step("작업판단", stage=st["stage"], attempt=1, decision="예",
                           reason=f"남은 도장 층 {COAT_LAYERS}층 (스트라이프 {COAT_LAYERS}회 · 스프레이 {COAT_LAYERS}회)")
                self._front(self._coat_actions(st))
            else:                                             # judge (E4)
                self._front([("call", lambda st=st: self._judge(st))])
            return
        self._front([("move", HOME), ("call", lambda: self._finish("통과"))])

    # 단계 하나 합격 처리 후 다음 단계로
    def _stage_ok(self, st: dict) -> None:
        self.passed.add(st["stage"])
        self._front([("call", self._next_stage)])

    # 한 회차의 할 일: 환경검사 → 대상마다 작업(가까운 순) → 경로 그림 → 검사
    def _attempt(self, st: dict, att: int) -> list:
        sid = st["stage"]
        here = (self.goal[0], self.goal[1])
        todo = sorted(st["paths"][att], key=lambda bp: math.dist(here, ((bp[0][0] + bp[0][2]) / 2,
                                                                         (bp[0][1] + bp[0][3]) / 2)))
        st["att"] = att
        acts = []
        for k, (_, pts) in enumerate(todo, start=1):
            acts.append(("call", lambda k=k: self._step(
                "작업", stage=sid, attempt=att, order_in_stage=k, tool=st.get("rework_tool", st["tool"]),
                path_type=st["path_type"], decision="예",
                reason=f"{st['name']} {k}번째 대상 · {att}회차" + (" (E5 재작업: 국소 연마 → 터치업)"
                                                                 if st["kind"] == "judge" else ""))))
            acts += [("move", wp) for wp in pts]
        all_pts = [wp for _, pts in todo for wp in pts]
        acts += [("call", lambda: self._image(sid, "path", att, path_image(all_pts))),
                 ("wait", 0.8),
                 ("call", lambda: self._inspect(st, att))]
        return acts

    # 환경검사: 가짜 온습도 센서 값을 읽어 저장. 안 되면 환경대기 → 잠시 뒤 다시 잰다 (값은 직전과 비슷하게 이어짐)
    #   되면 then() 을 부른다
    def _env_check(self, sid: str, att: int, then) -> None:
        v = self.env.read()
        t_c, rh, dp, surface, ok, reasons = (v["temp_c"], v["humidity"], v["dew_point"], v["surface_temp_c"],
                                             v["ok"], v["reasons"])
        db.add_env(self.run_id, t_c, rh, dp, ok, "stub", t=db.now_iso(self.clock), stage=sid, attempt=att,
                   surface_temp_c=surface, reasons=reasons)
        self._step("환경검사", stage=sid, attempt=att, decision="예" if ok else "아니오",
                   reason=(f"기온 {t_c:g}℃ · 습도 {rh:g}% · 표면 {surface:g}℃ · 이슬점 {dp:g}℃ → 작업 가능" if ok
                           else " / ".join(reasons) + " → 환경대기"))
        self.last_env = v
        if ok:
            if self.env_wait:
                db.set_run_status(self.run_id, "진행중")
                self.env_wait = False
            then()
        else:
            db.set_run_status(self.run_id, "환경대기")
            self.env_wait = True
            self._front([("wait", ENV_WAIT_SEC), ("call", lambda: self._env_check(sid, att, then))])

    # 환경 확인 단계(BE·D0) 합격: 검사 결과 1줄 (측정값은 detail) → 다음 단계
    def _gate_ok(self, st: dict) -> None:
        v = self.last_env
        db.add_inspection(self.run_id, st["stage"], 1, True, t=db.now_iso(self.clock),
                          detail={"humidity": v["humidity"], "surface_temp_c": v["surface_temp_c"],
                                  "dew_point": v["dew_point"]})
        self._step("검사", stage=st["stage"], attempt=1, decision="예", reason=f"{st['name']} 통과 → 다음 단계")
        self._stage_ok(st)

    # 측정 단계(Q1·E1~E3)의 한 회차: 측정 이동 → 측정값 → 검사 결과
    def _check(self, st: dict, att: int) -> list:
        st["att"] = att
        pts = self._path(st["path_type"], TABLET, st.get("points", 5), wide=True)
        return [("call", lambda: self._step("작업", stage=st["stage"], attempt=att, order_in_stage=1, tool=st["tool"],
                                            path_type=st["path_type"], decision="예",
                                            reason=f"{st['name']} 측정 · {att}회차")),
                *[("move", wp) for wp in pts],
                ("wait", 0.5),
                ("call", lambda: self._check_result(st, att))]

    # 측정 결과를 만들어 기록. Q1 은 미달이면 재블라스팅, E1~E3 은 결과만 남기고 E4 에서 판정
    def _check_result(self, st: dict, att: int) -> None:
        r, sid = self.rng, st["stage"]
        if sid == "Q1_blast_check":
            bad = r.random() < Q1_FAIL and att < MAX_ATTEMPT
            sa = "Sa 2" if bad and r.random() < 0.5 else r.choice(["Sa 2½", "Sa 2½", "Sa 3"])
            rough = round(r.uniform(22, 29) if bad and sa != "Sa 2" else r.uniform(35, 70), 1)
            passed = sa != "Sa 2" and 30 <= rough <= 75
            detail, found = {"sa": sa, "roughness_um": rough}, None
            why = f"청정도 {sa} · 조도 {rough:g} μm (기준 Sa 2½ 이상 · 30–75 μm)"
        elif sid == "E2_dft":
            dft = [round(r.gauss(NDFT_UM * 1.12, 28)) for _ in range(st["points"])]
            low = sum(1 for x in dft if x < NDFT_UM)
            passed = low <= len(dft) * 0.1 and min(dft) >= NDFT_UM * 0.9      # 90/10 규칙
            found = 0 if passed else low
            detail = {"dft_um": dft, "ndft_um": NDFT_UM, "below_ndft": low}
            why = f"DFT {len(dft)}점 중 {low}점 < {NDFT_UM} μm, 최소 {min(dft)} μm (90/10 규칙)"
        else:                                                    # E1 표면, E3 결함
            found = r.choices((0, 1, 2), weights=(0.75, 0.17, 0.08))[0]
            passed = found == 0
            kinds = ("미도장부", "오염") if sid == "E1_surface" else ("핀홀", "흘러내림", "들뜸", "과도막")
            detail = {"found": [r.choice(kinds) for _ in range(found)]}
            why = f"{st['name']}: {', '.join(detail['found']) or '이상 없음'}"
        st["found"] = found or 0
        self._image(sid, "after", att, defect_image(r, 0.1 * (found or 0)))
        db.add_inspection(self.run_id, sid, att, passed, defect_type=st.get("defect") if found else None,
                          found_count=found, left_count=found, t=db.now_iso(self.clock), detail=detail)
        if sid == "Q1_blast_check" and not passed:
            self._step("검사", stage=sid, attempt=att, decision="아니오", reason=f"{why} → 재블라스팅")
            self._reblast()
            return
        self._step("검사", stage=sid, attempt=att, decision="예" if passed else "아니오",
                   reason=why + (" → 다음 단계" if passed else " → E4 판정으로 넘김"))
        if passed:
            self.passed.add(sid)
        self._front([("call", self._next_stage)])

    # Q1 미달: B6 블라스팅을 한 회차 더 (칸 전체) → 합격하면 Q1 을 다시 잰다
    def _reblast(self) -> None:
        b6 = self.todo["B6_blast"]
        b6.update(left=b6["found"], stubborn=False)
        self.stage_i = IDX["Q1_blast_check"]                   # B6 합격 뒤 _next_stage 가 Q1 로 돌아온다
        self._front(self._rework(b6, b6["att"] + 1))

    # 층별 도장 (D1): 층마다 스트라이프 코팅(선) → 스프레이 도장(면) → 경화 대기. 검사 결과 1줄 → 다음 단계
    def _coat_actions(self, st: dict) -> list:
        works = (("스트라이프 코팅", "T7 스트라이프 롤러", "선", "모서리·용접부·스캘럽·슬롯 선행 도장"),
                 ("스프레이 도장", "T8 에어리스 스프레이", "면", "전면 도장"))
        acts, k = [], 0
        for layer in range(1, COAT_LAYERS + 1):
            for work, tool, pt, why in works:
                k += 1
                acts.append(("call", lambda k=k, work=work, tool=tool, pt=pt, why=why, layer=layer: self._step(
                    "작업", stage=st["stage"], attempt=1, order_in_stage=k, tool=tool, path_type=pt, decision="예",
                    reason=f"{layer}층 {work}: {why}")))
                acts += [("move", wp) for wp in self._path(pt, TABLET, 0, wide=True)]
            acts.append(("wait", 2.0))                              # 경화 후 다음 층
        acts += [("call", lambda: self._image(st["stage"], "after", 1, defect_image(self.rng, 0))),
                 ("call", lambda: self._coat_done(st))]
        return acts

    def _coat_done(self, st: dict) -> None:
        db.add_inspection(self.run_id, st["stage"], 1, True, t=db.now_iso(self.clock),
                          detail={"layers": COAT_LAYERS, "stripe": COAT_LAYERS, "spray": COAT_LAYERS})
        self._step("검사", stage=st["stage"], attempt=1, decision="예",
                   reason=f"{COAT_LAYERS}층 도장 완료 (남은 층 없음) → 검사로")
        self._stage_ok(st)

    # 품질 판정 (E4): E1~E3 에서 찾은 미달 수로 1회차 판정. 미달이면 E5 재작업 = E4 2회차부터 작업 → 검사
    def _judge(self, st: dict) -> None:
        found = sum(self.todo[s]["found"] for s in ("E1_surface", "E2_dft", "E3_defect") if s in self.todo)
        self._step("작업판단", stage=st["stage"], attempt=1, decision="예",
                   reason=f"E1~E3 미달 {found}곳 → 품질 판정")
        st.update(att=1, found=found, left=found, stubborn=False, boxes=[self._random_box() for _ in range(max(found, 1))],
                  rework_tool="T3 그라인더")
        pct = db.left_pct_of(found, found)
        passed = found == 0
        db.add_inspection(self.run_id, st["stage"], 1, passed, found_count=found, left_count=found, left_pct=pct,
                          t=db.now_iso(self.clock), defect_type=None)
        self._step("검사", stage=st["stage"], attempt=1, decision="예" if passed else "아니오",
                   reason="품질 판정 합격 → 작업 완료" if passed else f"미달 {found}곳 → E5 재작업 (2회차)")
        if passed:
            self._stage_ok(st)
        else:
            self._front(self._rework(st, 2))

    # 검사: 남은 결함 수 → 사진(after) → 검사 결과 → 합격이면 다음 단계, 아니면 재작업 또는 관리자 확인
    def _inspect(self, st: dict, att: int) -> None:
        r = self.rng
        prev = st["left"]
        left = math.ceil(prev * r.uniform(0.5, 0.9)) if st["stubborn"] else math.floor(prev * r.uniform(0, 0.3))
        st["left"] = left
        pct = db.left_pct_of(st["found"], left)
        passed = db.is_pass(left, pct)
        self._image(st["stage"], "after", att, defect_image(r, left / st["found"]))
        db.add_inspection(self.run_id, st["stage"], att, passed, defect_type=st["defect"], found_count=st["found"],
                          left_count=left, left_pct=pct, pass_percentage=db.PASS_PCT, t=db.now_iso(self.clock),
                          detail={"coverage_pct": round(100 - pct, 1)} if st.get("whole") else None)
        then = ("합격 → 다음 단계" if passed else
                f"재작업 ({att + 1}회차)" if att < MAX_ATTEMPT else "관리자 확인 요청")
        self._step("검사", stage=st["stage"], attempt=att, decision="예" if passed else "아니오",
                   reason=f"{st['name']} {st['found']}{st['unit']} 중 {left}{st['unit']} 남음 {pct:g}% "
                          f"{'≤' if passed else '>'} 기준 {db.PASS_PCT:g}% → {then}")
        if passed:
            self._stage_ok(st)
        elif att >= MAX_ATTEMPT:
            self._request_review(st, att, pct)
        else:
            self._front(self._rework(st, att + 1))

    # 재작업 회차: 남은 양으로 경로를 다시 정한다
    def _rework(self, st: dict, att: int) -> list:
        st["paths"][att] = self._paths(st, st["left"])
        return self._attempt(st, att)

    # 관리자 확인 요청: reviews 에 1줄, 작업 상태 확인대기. 답이 올 때까지 팔은 멈춰 있다
    def _request_review(self, st: dict, att: int, pct: float) -> None:
        reason = f"{att}회 작업 후에도 남은 비율 {pct:g}% > 기준 {db.PASS_PCT:g}%"
        rid = db.add_review(self.run_id, st["stage"], att, reason, cell_id=self.cell, found_count=st["found"],
                            left_count=st["left"], left_pct=pct, pass_percentage=db.PASS_PCT,
                            requested_at=db.now_iso(self.clock))
        db.set_run_status(self.run_id, "확인대기")
        self._step("관리자확인", stage=st["stage"], attempt=att, reason=f"{reason} → 관리자 확인 요청 ({rid}번)")
        self.review = dict(id=rid, at=self.t_sim, st=st, att=att)
        self._front([("until", self._review_answered), ("call", self._apply_answer)])

    # 답이 왔는지 확인. 정한 시간이 지나도 없으면 가짜 세계가 스스로 답한다 (시험용)
    def _review_answered(self) -> bool:
        rv = db.get_review(self.review["id"])
        if rv["status"] != "waiting":
            return True
        if self.auto_answer_sec is not None and self.t_sim - self.review["at"] >= self.auto_answer_sec:
            ans = self.rng.choices(db.REVIEW_ANSWERS, weights=(0.4, 0.4, 0.2))[0]
            db.answer_review(self.review["id"], ans, "가짜 세계(자동)", "시험용 자동 답", db.now_iso(self.clock))
            return True
        return False

    # 관리자 답 반영: retry = 한 회차 더 / accept = 통과 처리 후 다음 단계 / abort = 이 칸 작업 중단
    def _apply_answer(self) -> None:
        rv = db.get_review(self.review["id"])
        st, att = self.review["st"], self.review["att"]
        self.review = None
        db.finish_review(rv["review_id"])
        then = {"retry": f"재작업 ({att + 1}회차)", "accept": "남은 결함 두고 통과 → 다음 단계",
                "abort": "이 칸 작업 종료"}[rv["answer"]]
        self._step("관리자확인", stage=st["stage"], attempt=att,
                   reason=f"관리자 답 {rv['answer']} ({rv['answered_by'] or '-'}) → {then}")
        if rv["answer"] == "abort":
            self._front([("move", HOME), ("call", lambda: self._finish("중단"))])
            return
        db.set_run_status(self.run_id, "진행중")
        if rv["answer"] == "accept":
            self._stage_ok(st)
        else:
            self._front(self._rework(st, att + 1))

    # 종료: 합격한 단계 수로 runs 표를 마감하고, 다음 작업까지 쉰다
    def _finish(self, result: str) -> None:
        why = {"통과": f"단계 {len(self.passed)}/{len(self.todo)}개 합격 · 품질 판정 합격 → 작업 완료",
               "중단": "관리자 abort → 이 칸 작업 종료"}.get(result, result)
        self._step("종료", reason=why)
        db.end_run(self.run_id, result, len(self.passed), db.now_iso(self.clock))
        self.run_id, self.todo = None, {}
        self.runs_done += 1
        self.next_run_at = self.t_sim + self.idle_sec

    # ---------- 기록 쓰기 ----------
    # 판단 하나를 steps 표에 기록 (칸 번호는 자동으로)
    def _step(self, node: str, **kw) -> None:
        kw.setdefault("cell_id", self.cell)
        db.add_step(self.run_id, node, t=db.now_iso(self.clock), **kw)

    # 사진 한 장을 images 표에 저장
    def _image(self, stage: str, kind: str, attempt: int, data: bytes) -> None:
        db.add_image(self.run_id, stage, kind, data, attempt=attempt, taken_at=db.now_iso(self.clock))

    # ---------- 빠르게 돌리기 (개발·테스트용) ----------
    # --fast용: 실제 시간을 기다리지 않고 작업 N회를 끝까지 돌린다 (관리자 확인은 20초 뒤 자동 답)
    def run_fast(self, n_runs: int, on_state=None, dt: float = 0.1) -> None:
        """실제 시간을 기다리지 않고 작업 n_runs 회를 끝까지 돌린다. 기록 순서·간격은 실시간과 같다."""
        if self.auto_answer_sec is None or self.auto_answer_sec > 20:
            self.auto_answer_sec = 20.0
        target = self.runs_done + n_runs
        while self.runs_done < target:
            self.tick(dt)
            if on_state:
                on_state(self.run_id, self.state())
