"""작업 검사 노드 (Inspection · YOLO · Rule-based): 작업이 끝나면 같은 판단 노드의 기준을 다시 본다 (흐름도 점선 복귀).

두 가지 검사를 한다.
  ① B1~B5   재인식: 작업 후 영상을 다시 탐지해 같은 단계의 대상이 남았는지 본다 (InspectionNode)
  Q1·②·③·④ 계측: 청정도·조도·분진·염분·유분·도막 두께·도장 결함 (Gauge, 모의 측정)
남은 대상이 없거나 기준을 맞추면 합격 → 다음 판단 노드. 아니면 같은 노드에서 재작업.

── 계측 (Gauge) ──

탐지 모델로는 청정도·조도·분진·염분·유분·도막 두께·도장 결함을 잴 수 없다. 이 연구는 실측하지 않으므로
(흐름도 설명 (5)절) 측정값을 상태로 들고 있다가, 작업을 하면 그 효과만큼 값을 바꾼다.
실제 계측 장비를 붙일 때는 check()가 읽는 값만 센서 값으로 바꾸면 된다.

  항목            기준 (LIMITS)                         작업 효과 (모의)
  청정도 sa       Sa 2.5 이상                           블라스팅 1회 → sa_after (blast_fail회까지는 Sa 2.0)
  조도 rough_um   30–75 μm                              블라스팅 → rough
  분진 dust       분진량 등급 ≤ 1                       블라스팅 → dust_after_blast, 진공·에어 블로 1회 → −vacuum_step
  염분 salt       NaCl ≤ 50 mg/m²                       담수 세척 1회 → × wash_factor
  유분 oil        없음                                  용제 와이핑 → 닦은 영역 제거
  도막 두께 dft   90/10 규칙: 90% 이상 ≥ NDFT,          스프레이 1층 → 측정점마다 N(spray_dft, dft_sd)
                  전부 ≥ 0.9 × NDFT (NDFT 320 μm)       터치업 → 그 측정점 + spray_dft
  도장 층         스트라이프 2회 · 스프레이 2회         한 회차 = 스트라이프 + 스프레이 한 층
  도장 결함       핀홀 등 없음                          스프레이 마지막 층 뒤 pinholes개 생김, 터치업 → 제거

값은 기본값(DEFAULTS) ← 칸 정보의 measure 항목(있으면) ← 실행 옵션(--measure k=v) 순으로 덮어쓴다.
"""
import math
import random

from ...schema import Detection

LIMITS = dict(sa_min=2.5, rough_min=30.0, rough_max=75.0, dust_max=1, salt_max=50.0,
              ndft=320.0, dft_pct=90.0, dft_floor=0.9, coats=2)

DEFAULTS = dict(
    salt=80.0,             # 처음 염분 mg/m² (기준 50 초과 → 세척 1회)
    wash_factor=0.4,       # 담수 세척 1회 뒤 남는 비율
    oil=0,                 # 유분 오염 영역 개수 (위치는 seed로 정함)
    dust_after_blast=3,    # 블라스팅 직후 분진량 등급
    vacuum_step=2,         # 진공·에어 블로 1회에 줄어드는 등급
    blast_fail=0,          # 처음 몇 번의 블라스팅이 청정도 미달인지 (재블라스팅 흉내)
    sa_after=2.5,          # 블라스팅 뒤 청정도
    rough=55.0,            # 블라스팅 뒤 조도 μm
    spray_dft=170.0,       # 스프레이 1층 두께 평균 μm
    dft_sd=30.0,           # 층 두께 표준편차 μm
    grid_x=6, grid_y=4,    # 도막 두께 측정점 격자 (작업 영역을 고르게 나눈 칸의 가운데)
    pinholes=2,            # 마지막 층 뒤 생기는 핀홀 수
    cure_h=8.0,            # 층간 경화 시간 h (기록만, 실제로 기다리지 않음)
    seed=0,
)


def _det(i, cls, box):
    return Detection(i, cls, 1.0, tuple(round(v, 4) for v in box), source='measure')


class Gauge:
    """모의 계측기: 측정값을 상태로 들고 작업 효과를 반영한다. 실측 장비를 붙이면 check()가 읽는 값만 바꾼다."""
    def __init__(self, **cfg):
        self.base = {**DEFAULTS, **cfg}
        self.reset()

    def reset(self, tile=None):
        """칸마다 새로 시작. 칸 정보에 measure 항목이 있으면 그 값을 쓴다."""
        c = {**self.base, **((tile or {}).get('measure') or {})}
        self.c, self.rng = c, random.Random(c['seed'])
        gx, gy = int(c['grid_x']), int(c['grid_y'])
        self.grid = [((i + 0.5) / gx, (j + 0.5) / gy) for j in range(gy) for i in range(gx)]
        self.cells = [(1 / gx, 1 / gy)] * len(self.grid)
        self.zone = None
        self.s = dict(blasts=0, sa=None, rough_um=None, dust=0, salt=float(c['salt']),
                      oil=[_det(i, 'oil', (self.rng.uniform(0.2, 0.8), self.rng.uniform(0.2, 0.8), 0.15, 0.15))
                           for i in range(int(c['oil']))],
                      coats=0, dft=[0.0] * len(self.grid), defects=[])

    def set_zone(self, rects_mm, work_mm=(300.0, 200.0)):
        """도막 두께 측정점과 핀홀 자리를 도장 범위(회색 프라이머 사각형, 작업 영역 mm) 안으로 옮긴다.
        같은 개수(grid_x × grid_y)를 사각형 넓이에 비례해 나누고, 사각형마다 긴 축을 따라 고르게 놓는다.
        (2026-12-21: 판 전체 격자라 칠하지 않은 남색·빨강 도막 위 측정점이 '두께 부족'으로 잡혀 터치업이 도막 위에 칠해졌음)"""
        W, H = work_mm
        rects = [r for r in rects_mm if r[2] - r[0] > 1 and r[3] - r[1] > 1]
        if not rects:
            return
        n = int(self.c['grid_x']) * int(self.c['grid_y'])
        area = [(r[2] - r[0]) * (r[3] - r[1]) for r in rects]
        grid, cells = [], []
        for r, a in zip(rects, area):
            k = max(1, round(n * a / sum(area)))
            w, h = r[2] - r[0], r[3] - r[1]
            rows = 2 if min(w, h) >= 24 and k >= 4 else 1
            cols = int(math.ceil(k / rows))
            nx, ny = (cols, rows) if w >= h else (rows, cols)
            for j in range(ny):
                for i in range(nx):
                    grid.append(((r[0] + (i + 0.5) * w / nx) / W, (r[1] + (j + 0.5) * h / ny) / H))
                    cells.append((w / nx / W, h / ny / H))
        self.grid, self.cells = grid, cells
        self.zone = [(r[0] / W, r[1] / H, r[2] / W, r[3] / H) for r in rects]
        if not self.s['coats']:
            self.s['dft'] = [0.0] * len(grid)

    def _zone_point(self):
        """도장 범위 안의 아무 점 (정규화). 범위를 모르면 판 전체."""
        if not self.zone:
            return self.rng.uniform(0.05, 0.95), self.rng.uniform(0.05, 0.95)
        x0, y0, x1, y1 = self.rng.choices(self.zone, weights=[(z[2] - z[0]) * (z[3] - z[1]) for z in self.zone])[0]
        return self.rng.uniform(x0, x1), self.rng.uniform(y0, y1)

    @property
    def state(self):
        return self.s

    # ---- 작업 효과 (모의) -------------------------------------------------
    def apply(self, plans):
        s, c = self.s, self.c
        for p in plans:
            a = p.task.action
            if a == 'blast':
                s['blasts'] += 1
                s['sa'] = 2.0 if s['blasts'] <= c['blast_fail'] else c['sa_after']
                s['rough_um'] = c['rough']
                s['dust'] = max(s['dust'], c['dust_after_blast'])
            elif a == 'vacuum_blow':
                s['dust'] = max(0, s['dust'] - c['vacuum_step'])
            elif a == 'water_wash':
                s['salt'] = round(s['salt'] * c['wash_factor'], 1)
            elif a == 'solvent_wipe':
                done = {d.id for d in p.task.targets}
                s['oil'] = [d for d in s['oil'] if d.id not in done]
            elif a == 'spray_coat':
                s['coats'] += 1
                s['dft'] = [round(v + max(0.0, self.rng.gauss(c['spray_dft'], c['dft_sd'])), 1) for v in s['dft']]
                if s['coats'] == LIMITS['coats']:
                    s['defects'] = [_det(i, 'pinhole', (*self._zone_point(), 0.01, 0.01))
                                    for i in range(int(c['pinholes']))]
            elif a == 'touch_up':
                for d in p.task.targets:
                    if d.cls == 'low_dft':
                        s['dft'][d.id] = round(s['dft'][d.id] + c['spray_dft'], 1)
                    elif d.cls == 'pinhole':
                        s['defects'] = [x for x in s['defects'] if x.id != d.id]

    # ---- 판정 (흐름도 판단 노드) ------------------------------------------
    def low_dft(self):
        """90/10 규칙을 못 맞추는 측정점 (재작업 대상). 두께가 낮은 순으로 하한 미달 전부 + 90% 채울 만큼."""
        L, dft = LIMITS, self.s['dft']
        order = sorted(range(len(dft)), key=lambda i: dft[i])
        under = [i for i in order if dft[i] < L['ndft']]
        allow = int(len(dft) * (100 - L['dft_pct']) / 100)           # NDFT 미만이어도 되는 개수 (10%)
        must = [i for i in under if dft[i] < L['dft_floor'] * L['ndft']] + under[:max(0, len(under) - allow)]
        pts = sorted(set(must))
        return [_det(i, 'low_dft', (*self.grid[i], self.cells[i][0] * 0.6, self.cells[i][1] * 0.6)) for i in pts]

    def check(self, stage):
        """(합격?, 측정 기록). 측정 기록에 판정 이유가 들어간다."""
        s, L = self.s, LIMITS
        r = []
        if stage == 'B6_blast':                       # Q1 청정도 · 조도
            if s['sa'] is None:
                r.append('블라스팅 전')
            elif s['sa'] < L['sa_min']:
                r.append(f"청정도 Sa {s['sa']} < {L['sa_min']}")
            if s['rough_um'] is not None and not L['rough_min'] <= s['rough_um'] <= L['rough_max']:
                r.append(f"조도 {s['rough_um']} μm 범위 밖 ({L['rough_min']:.0f}–{L['rough_max']:.0f})")
            m = dict(sa=s['sa'], rough_um=s['rough_um'], blasts=s['blasts'])
        elif stage == 'C1_dust':                      # C1 분진
            if s['dust'] > L['dust_max']:
                r.append(f"분진량 등급 {s['dust']} > {L['dust_max']}")
            m = dict(dust=s['dust'])
        elif stage == 'C2_oil_salt':                    # C2 유분 · 염분
            if s['oil']:
                r.append(f"유분 {len(s['oil'])}곳")
            if s['salt'] > L['salt_max']:
                r.append(f"염분 {s['salt']} > {L['salt_max']:.0f} mg/m²")
            m = dict(salt_mg_m2=s['salt'], oil=len(s['oil']))
        elif stage == 'D1_coat':                      # D1 남은 도장 층
            if s['coats'] < L['coats']:
                r.append(f"남은 층 {L['coats'] - s['coats']} (스트라이프·스프레이 각 {L['coats']}회)")
            m = dict(coats=s['coats'], required=L['coats'], cure_h=self.c['cure_h'])
        elif stage == 'E4_judge':                       # E1 → E2 → E3 → E4
            dft, low = s['dft'], self.low_dft()
            n = len(dft)
            ok_pct = round(100 * sum(v >= L['ndft'] for v in dft) / n, 1)
            holidays = sum(v < 0.5 * L['ndft'] for v in dft)
            if holidays or s['oil'] or s['dust'] > L['dust_max']:
                r.append(f"E1 표면: 미도장부 {holidays}곳, 유분 {len(s['oil'])}곳, 분진 {s['dust']}")
            if low:
                r.append(f"E2 도막 두께: NDFT 이상 {ok_pct}% (기준 {L['dft_pct']:.0f}%), 최소 {min(dft)} μm (하한 {L['dft_floor'] * L['ndft']:.0f})")
            if s['defects']:
                r.append(f"E3 도장 결함: 핀홀 {len(s['defects'])}곳")
            m = dict(dft_points=n, dft_min=min(dft), dft_mean=round(sum(dft) / n, 1), ndft_ok_pct=ok_pct,
                     low_points=[d.id for d in low], pinholes=len(s['defects']))
        else:
            raise ValueError(stage)
        return not r, dict(m, reasons=r)


class InspectionNode:
    """작업 검사 노드. 재인식은 __call__, 계측은 self.gauge."""
    def __init__(self, detector, decision, gauge=None):
        self.detector, self.decision = detector, decision
        self.gauge = gauge or Gauge()

    def __call__(self, stage, after_img):
        """① B1~B5 재인식 검사: (합격?, 남은 대상, 새 탐지 결과)."""
        dets = self.detector(after_img)
        if stage == 'B4_edge':
            return True, [], dets
        left = self.decision.targets(stage, dets)
        return not left, left, dets
