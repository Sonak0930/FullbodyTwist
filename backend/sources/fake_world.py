"""가짜 세계: 팀원 코드 없이도 기록기·API·화면을 돌려보기 위한 개발용 출처.

보호도장 작업 흐름도(환경인식 → ① 표면처리 → ② 청소 → ③ 1차 프라이머 도장)와 로봇팔을 함께 흉내낸다.
기록 모양은 슈퍼바이저 약속(김민규 제안)에 맞춘다.
  - 작업(run) 1개 = 격자 칸 1개. 단계마다 "작업판단 → (환경검사 → 작업 → 검사) 회차 반복"
  - 검사 합격 = 남은 비율(left_pct) ≤ 10% 또는 남은 결함 0. 5회 해도 미달이면 관리자 확인(확인대기)
  - 환경검사에서 습도·온도·이슬점이 안 맞으면 환경대기 → 잠시 뒤 다시 잰다
  - 로봇 상태: goal(목표)과 actual(실제)이 숨은 오차만큼 어긋난다 → 두 모드 시험 가능
  - 사진: 환경인식(0_scan) before·depth·annotated + 회차마다 path·after + 1차 도장 뒤 기록 1장

팀원 코드가 준비되면 config 의 ROBOT_SOURCE, PROCESS_SOURCE 를 바꾸면 이 파일은 안 쓰인다.
runs.source 는 'fake' 로 남으므로 실물 통계와 섞이지 않는다.
"""
import csv
import math
import random
import struct
import time
import zlib
from datetime import datetime, timedelta

import config
import db

# 가짜 팔 움직임 기준값: 속도, 누를/들 높이, 시작 위치, 붓 폭
SPEED_MM_S = 40.0                # 펜 끝 이동 속도
CONTACT_DZ = -1.5                 # 표면에 눌렀을 때 높이
LIFT_DZ = 20.0                    # 들었을 때 높이
HOME = (150.0, 100.0, 30.0)       # 태블릿 좌표 (mm): 300 x 200
BRUSH_MM = 10.0

# 흐름도의 단계 (순서대로). stage 는 슈퍼바이저 단계 ID.
#   1·2·3·5·6 은 슈퍼바이저 목록, 4_edge·7_dust·8_salt 는 흐름도 범위를 채우려고 이 파일에서 붙인 이름
#   found: 처음 찾는 결함(대상) 수 범위 / present: 이 칸에 처리 대상이 있을 확률 / whole: 칸 전체 작업
#   yolo: YOLO 로 찾는 결함이면 True (confidence 를 남김). 아니면 OpenCV 규칙이라 NULL
STAGES = [
    dict(stage="1_slag", name="슬래그", defect="슬래그", tool="치핑 해머(니들 스케일러)", path_type="면",
         unit="개", found=(4, 15), present=0.7, yolo=True),
    dict(stage="2_spatter", name="스패터", defect="스패터", tool="스크레이퍼", path_type="점",
         unit="개", found=(20, 110), present=0.7, yolo=True),
    dict(stage="3_bead", name="비드", defect="비드 돌출", tool="디스크 그라인더", path_type="선",
         unit="개", found=(2, 8), present=0.6, yolo=True),
    dict(stage="4_edge", name="모서리 라운딩", defect=None, tool="디스크 그라인더", path_type="선",
         unit="곳", found=(1, 4), present=0.5),
    dict(stage="5_primer_rust", name="녹·도막 손상", defect="녹·도막 손상", tool="파워 브러시", path_type="면",
         unit="개", found=(3, 12), present=0.5, yolo=True),
    dict(stage="6_blast", name="블라스팅", defect=None, tool="블라스트 노즐", path_type="면",
         unit="구역", found=(24, 24), present=1.0, whole=True),
    dict(stage="7_dust", name="분진 제거", defect=None, tool="진공 흡입 노즐", path_type="면",
         unit="구역", found=(6, 12), present=0.9, whole=True),
    dict(stage="8_salt", name="유분·염분 제거", defect=None, tool="용제 와이핑", path_type="점",
         unit="곳", found=(2, 6), present=0.4),
]
PAINT = "9_primer"                   # 1차 프라이머 도장 (검사 반복 없음)
MAX_ATTEMPT = 5                      # 단계 하나를 이만큼 해도 미달이면 관리자 확인 요청
STUBBORN = 0.06                      # 단계가 잘 안 지워질 확률 (→ 관리자 확인까지 감)
ENV_BAD = 0.06                       # 환경검사에서 습도가 높게 나올 확률 (→ 환경대기)
ENV_WAIT_SEC = 15.0                  # 환경대기 뒤 다시 재기까지 (데이터셋을 쓰면 '1시간 뒤'를 줄인 것)

# 작업할 격자 칸들 (차례대로 하나씩 작업). 태블릿 한 장 = 칸 하나로 본다
# 태블릿 크기와 위치 숫자는 fake_world.py 안에만 있음
# 다른 파일(db.py, routers, recorder)은 이 숫자를 사용하지 않는 상태
CELLS = ["S-c40-r03", "S-c41-r03", "S-c40-r04", "S-c41-r04"]
TABLET = (10, 10, 290, 190)          # 전체 면 작업(블라스팅·분진·도장) 범위 (mm)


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


# ------------------------------------------------------------------ 환경 (습도·온도·이슬점)
# 이슬점 ℃ (Magnus 식)
def dew_point(t: float, rh: float) -> float:
    a, b = 17.62, 243.12
    g = math.log(rh / 100) + a * t / (b + t)
    return round(b * g / (a - g), 1)


# 작업하면 안 되는 이유 목록 (비어 있으면 작업 가능). 기준: 습도 ≤ 85%, 기온 5~40℃, 표면 ≥ 이슬점 + 3℃
def env_reasons(t: float, rh: float, surface, dp: float) -> list[str]:
    out = []
    if rh > 85:
        out.append(f"습도 {rh:g}% > 85%")
    if not 5 <= t <= 40:
        out.append(f"기온 {t:g}℃ 범위(5~40℃) 밖")
    if surface is not None and surface < dp + 3:
        out.append(f"표면 {surface:g}℃ < 이슬점 {dp:g}℃ + 3℃")
    return out


# 실제 날씨 데이터셋(csv)을 읽는다. 파일이 없으면 빈 목록 → 무작위 값으로 환경검사
def load_env_dataset(path) -> list[dict]:
    try:
        with open(path, encoding="utf-8-sig") as f:
            return [dict(at=r["t"], t_c=float(r["temp_c"]), rh=float(r["humidity"]), dp=float(r["dew_point"]),
                         surface=float(r["surface_temp_c"]) if r["surface_temp_c"] else None)
                    for r in csv.DictReader(f)]
    except FileNotFoundError:
        return []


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
        self.passed = 0                       # 이번 작업에서 합격(또는 관리자 통과 처리)한 단계 수
        self.todo: dict = {}                  # 이번 칸에서 처리할 단계들 (stage ID → 상태)
        self.stage_i = 0                      # STAGES 중 다음에 판단할 순번
        self.conf = None                      # 이번 칸 YOLO 신뢰도 평균
        self.paint: list = []
        self.env_wait = False                 # 환경대기 중인지
        self.env_rows = load_env_dataset(config.ENV_DATASET)   # 기상청 실제 날씨 (작업 시간 1시간 간격)
        self.env_i = 0                        # 지금 쓰는 날씨 줄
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
        self.passed, self.stage_i, self.env_wait, self.review = 0, 0, False, None
        self.conf = round(r.uniform(0.82, 0.97), 2)
        if self.env_rows:                     # 이 칸 작업은 데이터셋의 아무 시각 하나에서 시작
            self.env_i = r.randrange(len(self.env_rows))
        self.todo = {}
        for s in STAGES:
            if r.random() < s["present"]:
                found = r.randint(*s["found"])
                boxes = [TABLET] if s.get("whole") else [self._random_box() for _ in range(r.randint(1, 3))]
                st = dict(s, found=found, left=found, boxes=boxes, stubborn=r.random() < STUBBORN, paths={})
                st["paths"][1] = self._paths(st, found)
                self.todo[s["stage"]] = st
        self.paint = self._paint_paths()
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

    # 경로를 따라가는 데 걸리는 예상 시간(초) + 검사 대기
    @staticmethod
    def _dur(pts: list[tuple]) -> float:
        return sum(math.dist(a, b) for a, b in zip(pts, pts[1:])) / SPEED_MM_S + 0.8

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

    # 1차 프라이머 도장의 두 작업(스트라이프 코팅, 스프레이 도장)과 각 펜 경로
    def _paint_paths(self) -> list[tuple]:
        works = (("스트라이프 코팅", "붓·롤러", "선", "모서리·용접부 선행 도장"),
                 ("스프레이 도장", "에어리스 스프레이", "면", "프라이머 전면 도장"))
        return [(work, tool, pt, why, self._path(pt, TABLET, 0, wide=True)) for work, tool, pt, why in works]

    # ---------- 흐름 ----------
    # 칸확인: 작업 시작을 runs 표에 기록
    def _start(self) -> None:
        self.run_id = db.start_run(source="fake", cell_id=self.cell, detector=config.DETECTOR_VERSION,
                                   motion_model=config.MOTION_MODEL_VERSION, conditions_total=len(self.todo),
                                   started_at=db.now_iso(self.clock))
        self._step("칸확인", reason=f"{self.cell} 작업 시작")

    # 검출(환경인식): 칸 전체 사진 3장(before·depth·annotated) → 결함 수 → 단계별 1회차 작업량 추정
    def _detect(self) -> None:
        defects = [st for st in self.todo.values() if st["defect"]]
        dens = min(1.0, 0.15 * len(defects))
        boxes = [b for st in defects for b in st["boxes"]]
        self._image("0_scan", "before", 1, defect_image(self.rng, dens))
        self._image("0_scan", "depth", 1, depth_image())
        self._image("0_scan", "annotated", 1, defect_image(self.rng, dens, boxes))
        estimate = [(sid, sum(self._dur(p) for _, p in st["paths"][1])) for sid, st in self.todo.items()]
        estimate.append((PAINT, sum(self._dur(pts) for *_, pts in self.paint)))
        found = ", ".join(f"{st['name']} {st['found']}{st['unit']}" for st in self.todo.values()) or "대상 없음"
        self._step("검출", confidence=self.conf,
                   reason=f"{found} · 작업량 " + " / ".join(f"{sid} {sec:.0f}초" for sid, sec in estimate))
        for sid, sec in estimate:
            db.add_workload(self.run_id, sid, 1, sec, t=db.now_iso(self.clock))

    # 작업판단: 다음 단계로. 대상이 없으면 "아니오"로 넘어가고, 있으면 1회차를 시작한다. 다 끝나면 도장
    def _next_stage(self) -> None:
        while self.stage_i < len(STAGES):
            s = STAGES[self.stage_i]
            self.stage_i += 1
            st = self.todo.get(s["stage"])
            if st is None:
                self._step("작업판단", stage=s["stage"], decision="아니오", reason=f"{s['name']} 대상 없음 → 다음 단계")
                continue
            self._step("작업판단", stage=st["stage"], attempt=1, tool=st["tool"], path_type=st["path_type"],
                       decision="예", confidence=self.conf if st.get("yolo") else None,
                       reason=f"{st['name']} {st['found']}{st['unit']} 검출 → {st['path_type']} 작업 "
                              f"(대상 {len(st['paths'][1])}곳, 가까운 순)")
            self._front(self._attempt(st, 1))
            return
        self._front(self._paint_actions())

    # 한 회차의 할 일: 환경검사 → 대상마다 작업(가까운 순) → 경로 그림 → 검사
    def _attempt(self, st: dict, att: int) -> list:
        sid = st["stage"]
        here = (self.goal[0], self.goal[1])
        todo = sorted(st["paths"][att], key=lambda bp: math.dist(here, ((bp[0][0] + bp[0][2]) / 2,
                                                                         (bp[0][1] + bp[0][3]) / 2)))
        acts = [("call", lambda: self._env_check(sid, att))]
        for k, (_, pts) in enumerate(todo, start=1):
            acts.append(("call", lambda k=k: self._step(
                "작업", stage=sid, attempt=att, order_in_stage=k, tool=st["tool"], path_type=st["path_type"],
                decision="예", reason=f"{st['name']} {k}번째 대상 · {att}회차")))
            acts += [("move", wp) for wp in pts]
        all_pts = [wp for _, pts in todo for wp in pts]
        acts += [("call", lambda: self._image(sid, "path", att, path_image(all_pts))),
                 ("wait", 0.8),
                 ("call", lambda: db.finish_workload(self.run_id, sid, att)),   # 이 회차 작업량 완료
                 ("call", lambda: self._inspect(st, att))]
        return acts

    # 환경검사: 기온·습도·표면 온도를 재서 저장. 안 되면 환경대기 → 잠시 뒤 다시 잰다
    #   데이터셋이 있으면 기상청 거제 실제 날씨(같은 칸 작업 중엔 같은 시각, 대기 뒤엔 다음 시각), 없으면 무작위
    def _env_check(self, sid: str, att: int) -> None:
        r = self.rng
        if self.env_rows:
            w = self.env_rows[self.env_i % len(self.env_rows)]
            t_c, rh, dp, surface, src = w["t_c"], w["rh"], w["dp"], w["surface"], f" (기상청 거제 {w['at'][:13]}시)"
        else:
            t_c = round(r.uniform(12, 28), 1)
            rh = round(r.uniform(86, 93) if r.random() < ENV_BAD else r.uniform(40, 75), 1)
            surface = round(t_c + r.uniform(0.0, 2.0), 1)
            dp, src = dew_point(t_c, rh), ""
        reasons = env_reasons(t_c, rh, surface, dp)
        ok = not reasons
        db.add_env(self.run_id, t_c, rh, dp, ok, "stub", t=db.now_iso(self.clock), stage=sid, attempt=att,
                   surface_temp_c=surface, reasons=reasons or None)
        surf = f"{surface:g}℃" if surface is not None else "-"
        self._step("환경검사", stage=sid, attempt=att, decision="예" if ok else "아니오",
                   reason=(f"기온 {t_c:g}℃ · 습도 {rh:g}% · 표면 {surf} · 이슬점 {dp:g}℃ → 작업 가능{src}" if ok
                           else " / ".join(reasons) + f" → 환경대기{src}"))
        if ok and self.env_wait:
            db.set_run_status(self.run_id, "진행중")
            self.env_wait = False
        elif not ok:
            db.set_run_status(self.run_id, "환경대기")
            self.env_wait = True
            self.env_i += 1                   # 기다렸다가 다음 시각 날씨로 다시 잰다
            self._front([("wait", ENV_WAIT_SEC), ("call", lambda: self._env_check(sid, att))])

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
                          left_count=left, left_pct=pct, pass_pct=db.PASS_PCT, t=db.now_iso(self.clock))
        then = ("합격 → 다음 단계" if passed else
                f"재작업 ({att + 1}회차)" if att < MAX_ATTEMPT else "관리자 확인 요청")
        self._step("검사", stage=st["stage"], attempt=att, decision="예" if passed else "아니오",
                   reason=f"{st['name']} {st['found']}{st['unit']} 중 {left}{st['unit']} 남음 {pct:g}% "
                          f"{'≤' if passed else '>'} 기준 {db.PASS_PCT:g}% → {then}")
        if passed:
            self.passed += 1
            self._front([("call", self._next_stage)])
        elif att >= MAX_ATTEMPT:
            self._request_review(st, att, pct)
        else:
            self._front(self._rework(st, att + 1))

    # 재작업 회차: 남은 양으로 경로를 다시 정하고, 그만큼 작업량을 더한다 (전체 작업량이 늘어남)
    def _rework(self, st: dict, att: int) -> list:
        st["paths"][att] = self._paths(st, st["left"])
        db.add_workload(self.run_id, st["stage"], att, sum(self._dur(p) for _, p in st["paths"][att]),
                        t=db.now_iso(self.clock))
        return self._attempt(st, att)

    # 관리자 확인 요청: reviews 에 1줄, 작업 상태 확인대기. 답이 올 때까지 팔은 멈춰 있다
    def _request_review(self, st: dict, att: int, pct: float) -> None:
        reason = f"{att}회 작업 후에도 남은 비율 {pct:g}% > 기준 {db.PASS_PCT:g}%"
        rid = db.add_review(self.run_id, st["stage"], att, reason, cell_id=self.cell, found_count=st["found"],
                            left_count=st["left"], left_pct=pct, pass_pct=db.PASS_PCT,
                            requested_at=db.now_iso(self.clock))
        db.set_run_status(self.run_id, "확인대기")
        self._step("관리자확인", stage=st["stage"], attempt=att, reason=f"{reason} → 관리자 확인 요청 ({rid}번)")
        self.review = dict(id=rid, at=self.t_sim, st=st, att=att)
        self._front([("until", self._review_answered), ("call", self._apply_answer)])

    # 답이 왔는지 확인. 정한 시간이 지나도 없으면 가짜 세계가 스스로 답한다 (시험용)
    def _review_answered(self) -> bool:
        rv = db.get_review(self.review["id"])
        if rv["status"] != "pending":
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
            self.passed += 1
            self._front([("call", self._next_stage)])
        else:
            self._front(self._rework(st, att + 1))

    # 1차 프라이머 도장: 환경검사 → 스트라이프 코팅(선) → 스프레이 도장(면) → 기록 사진 1장 → 종료
    def _paint_actions(self) -> list:
        acts = [("call", lambda: self._env_check(PAINT, 1))]
        for k, (work, tool, pt, why, pts) in enumerate(self.paint, start=1):
            acts.append(("call", lambda k=k, work=work, tool=tool, pt=pt, why=why: self._step(
                "작업", stage=PAINT, attempt=1, order_in_stage=k, tool=tool, path_type=pt, decision="예",
                reason=f"{work}: {why}")))
            acts += [("move", wp) for wp in pts]
        acts += [("wait", 1.0),
                 ("call", lambda: db.finish_workload(self.run_id, PAINT, 1)),
                 ("call", lambda: self._image(PAINT, "after", 1, defect_image(self.rng, 0))),
                 ("move", HOME),
                 ("call", lambda: self._finish("통과"))]
        return acts

    # 종료: 합격한 단계 수로 runs 표를 마감하고, 다음 작업까지 쉰다
    def _finish(self, result: str) -> None:
        why = {"통과": f"단계 {self.passed}개 통과 · 1차 프라이머 도장 완료",
               "중단": "관리자 abort → 이 칸 작업 종료"}.get(result, result)
        self._step("종료", reason=why)
        db.end_run(self.run_id, result, self.passed, db.now_iso(self.clock))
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
