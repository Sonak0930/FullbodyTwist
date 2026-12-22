"""작업 판단 노드 (rule-based) — 보호도장 작업 흐름도 ① 표면처리 → ② 청소 → ③ 도장 → ④ 검사.

흐름도의 판단 노드를 순서대로 둔다. 각 노드는 "처리 대상 존재?"를 묻고, 있으면 작업을 만든다.
작업 후 재인식 결과로 같은 노드를 다시 판단하고(점선 복귀), 대상이 없을 때만 다음 노드로 간다.

  B1 슬래그 존재?          → 치핑·박리        치핑 해머·니들 스케일러   면
  B2 스패터 존재?          → 긁기·국소 연삭   스크레이퍼·그라인더       점
  B3 비드 정리 필요?       → 돌출부 연삭      디스크 그라인더           면
  B4 날카로운 모서리?      → 라운딩(R≥2mm)    그라인더·에지 툴          선   (인식 클래스 없음: 건너뜀)
  B5 프라이머 손상·녹?     → 국부 전처리
        용접 열영향부·번스루(용접선 근처, 띠 모양) → 파워 브러시   선
        평판부 고착 녹                              → 디스크 샌더   면
  BE→B6 블라스팅           → 조도 형성        블라스팅 노즐            면 (환경 조건 게이트)
     Q1 청정도·조도 충족?  → 아니면 재블라스팅                         (모의 측정)
② C1 연마재·분진 잔류?    → 진공 흡입·에어 블로  진공 노즐            면 (작업 영역 전체, 위→아래)
  C2 유분·염분 오염?      → 유분: 용제 와이핑  (오염 영역)             면
                             염분: 담수 세척   (작업 영역 전체)        면
③ D0 도장 환경 조건       → 환경 조건 게이트 (BE와 같은 기준)
  D1 남은 도장 층?        → 스트라이프 코팅   붓    용접부(비드·슬래그 자리)   선
                             스프레이 도장     에어리스 스프레이  작업 영역 전체  면
                             한 회차 = 한 층, 경화 후 다음 층 (스트라이프·스프레이 각 2회)
④ E1~E3 표면·도막 두께·결함 → E4 품질 합격?
  E5 미달 영역 재작업      → 터치업   두께 미달 칸: 면, 핀홀: 점

근거: IMO MSC.215(82) PSPC, ABS (2017) 도장 지침 — 모든 연삭은 블라스팅 전에 끝낸다.
①의 B1~B5는 탐지 결과로 판단하고, Q1·②·③·④는 작업 검사 노드의 모의 계측값(inspection.py Gauge)으로 판단한다.
"""
from ...schema import Detection, Task
from ..inspection import LIMITS

STAGES = [   # (id, 흐름도 노드, 이름, 처리 클래스)
    ('B1_slag', 'B1', '슬래그 치핑 및 박리', ['slag']),
    ('B2_spatter', 'B2', '스패터 긁기 및 국소 연삭', ['spatter']),
    ('B3_bead', 'B3', '용접 비드 돌출부 연삭', ['excess_weld', 'lug_mark', 'marking']),   # 러그·마킹: 셀 라벨 모델만 찾음
    ('B4_edge', 'B4', '모서리 라운딩', []),
    ('B5_primer_rust', 'B5', '손상 프라이머 및 녹 국부 전처리', ['damaged_primer', 'rust', 'white_rust']),   # 백청: 셀 라벨 모델
    ('B6_blast', 'B6', '블라스팅 · 조도 형성', []),
    ('C1_dust', 'C1', '연마재 및 분진 제거', []),
    ('C2_oil_salt', 'C2', '표면 오염물 제거 (유분 · 염분)', []),
    ('D1_coat', 'D1', '층별 도장 (스트라이프 → 스프레이)', []),
    ('E4_judge', 'E4', '검사 및 미달 영역 재작업', []),
]
# 모의 측정값으로 판단하는 단계 (나머지는 탐지 결과로 판단)
MEASURED = ('B6_blast', 'C1_dust', 'C2_oil_salt', 'D1_coat', 'E4_judge')
PHASE = {'B1_slag': '① 표면처리', 'B2_spatter': '① 표면처리', 'B3_bead': '① 표면처리', 'B4_edge': '① 표면처리',
         'B5_primer_rust': '① 표면처리', 'B6_blast': '① 표면처리', 'C1_dust': '② 청소', 'C2_oil_salt': '② 청소',
         'D1_coat': '③ 도장', 'E4_judge': '④ 검사'}
STAGE_NAME = {s: n for s, _, n, _ in STAGES}
FLOW_ID = {s: f for s, f, _, _ in STAGES}
STAGE_CLASSES = {s: c for s, _, _, c in STAGES}

# 용접선 근처 판정: 비드/슬래그 박스를 이만큼(긴 변 기준 비율) 넓힌 영역과 겹치면 열영향부로 본다
HAZ_MARGIN = 0.5
BAND_ASPECT = 3.0   # 긴 변/짧은 변 ≥ 이 값이면 띠 모양(번스루·열영향부)


def _expand(box, m):
    cx, cy, w, h = box
    pad = max(w, h) * m
    return (cx, cy, w + 2 * pad, h + 2 * pad)


def _overlaps(a, b):
    return abs(a[0] - b[0]) * 2 < a[2] + b[2] and abs(a[1] - b[1]) * 2 < a[3] + b[3]


def _aspect(box):
    w, h = box[2], box[3]
    return max(w, h) / max(min(w, h), 1e-6)


class DecisionNode:
    def __init__(self, min_conf=0.25, use_rule_boxes=True):
        self.min_conf, self.use_rule_boxes = min_conf, use_rule_boxes

    def accept(self, d):
        if d.source == 'rule':
            return self.use_rule_boxes
        return d.conf >= self.min_conf

    def targets(self, stage, detections):
        cls = STAGE_CLASSES[stage]
        return [d for d in detections if d.cls in cls and self.accept(d)]

    def __call__(self, stage, detections, measure=None):
        """해당 판단 노드에서 할 작업 목록. 빈 목록이면 '대상 없음 → 다음 노드'.
        MEASURED 단계는 measure(inspection.Gauge)의 측정값으로 판단한다. detections는 처음 인식 결과."""
        if stage in MEASURED:
            return self.measured(stage, detections, measure)
        t = self.targets(stage, detections)
        if stage == 'B1_slag':        # 슬래그: 덩어리마다 면
            return [Task(0, stage, 'chip_slag', 'chipping_hammer', 'area', [d]) for d in t]
        if stage == 'B2_spatter':        # 스패터: 흩어진 점을 한 작업으로 묶어 점 순회
            return [Task(0, stage, 'remove_spatter', 'scraper_grinder', 'point', t)] if t else []
        if stage == 'B3_bead':        # 비드 덧살: 비드마다 면 (솟은 부분 전체를 ㄹ자로 갈아 냄)
            return [Task(0, stage, 'grind_bead', 'disc_grinder', 'area', [d]) for d in t]
        if stage == 'B4_edge':        # 모서리: 인식 클래스가 없어 지금은 판단 불가 → 통과
            return []
        if stage == 'B5_primer_rust':
            welds = [_expand(d.box, HAZ_MARGIN) for d in detections if d.cls in ('excess_weld', 'slag') and self.accept(d)]
            brush, sand = [], []
            for d in t:
                near_weld = any(_overlaps(d.box, w) for w in welds)
                if d.cls in ('damaged_primer', 'white_rust') or near_weld or _aspect(d.box) >= BAND_ASPECT:
                    brush.append(d)      # 열영향부·번스루: 좁은 띠, 비드 주변 요철 → 파워 브러시
                else:
                    sand.append(d)       # 평판부 고착 녹 → 디스크 샌더
            return ([Task(0, stage, 'brush_prep', 'power_brush', 'line', [d]) for d in brush] +
                    [Task(0, stage, 'sand_rust', 'disc_sander', 'area', [d]) for d in sand])
        raise ValueError(stage)

    def measured(self, stage, detections, m):
        ok, info = m.check(stage)
        if stage == 'B6_blast':        # B6 블라스팅 (첫 회는 무조건) → Q1 미달이면 재블라스팅. 대상 = 작업 영역 전체
            return [] if ok and m.state['blasts'] else [Task(0, stage, 'blast', 'blast_nozzle', 'area', [], needs_env=True)]
        if ok:
            return []
        s = m.state
        if stage == 'C1_dust':         # C1 분진: 위에서 아래로 전체 면 (면 경로의 줄이 위부터 쌓임)
            return [Task(0, stage, 'vacuum_blow', 'vacuum_nozzle', 'area', [])]
        if stage == 'C2_oil_salt':       # C2 유분은 오염 영역만, 염분은 전체 세척 후 진공 재흡입
            out = [Task(0, stage, 'solvent_wipe', 'solvent_wiper', 'area', [d]) for d in s['oil']]
            if s['salt'] > LIMITS['salt_max']:
                out.append(Task(0, stage, 'water_wash', 'water_jet', 'area', []))
            return out
        if stage == 'D1_coat':         # D1 한 층 = 스트라이프(용접부) → 스프레이(전체). D0 환경 게이트
            # 스트라이프는 용접선(이음부 띠 가운데)을 따라 한 줄. 예전처럼 슬래그·덧살 상자마다 그으면 상자가 작아
            # 선 길이가 0에 가까워 점만 찍혔음 (2026-12-21 실물). 경로는 planning 이 이음부에서 만든다
            return [Task(0, stage, 'stripe_coat', 'stripe_brush', 'line', [], needs_env=True),
                    Task(0, stage, 'spray_coat', 'airless_spray', 'area', [], needs_env=True)]
        if stage == 'E4_judge':          # E5 미달 영역: 두께 미달 칸은 면, 핀홀은 점 (국소 연마 → 터치업)
            low, pins = m.low_dft(), list(s['defects'])
            return ([Task(0, stage, 'touch_up', 'touch_up_brush', 'area', [d]) for d in low] +
                    ([Task(0, stage, 'touch_up', 'touch_up_brush', 'point', pins)] if pins else []))
        raise ValueError(stage)


def _merge(dets):
    """겹치는 용접부 박스(비드·슬래그)를 하나로 묶는다: 같은 용접선 위 여러 박스 → 스트라이프 한 줄."""
    boxes = [[d.box[0] - d.box[2] / 2, d.box[1] - d.box[3] / 2, d.box[0] + d.box[2] / 2, d.box[1] + d.box[3] / 2] for d in dets]
    merged = True
    while merged:
        merged = False
        for i in range(len(boxes)):
            for j in range(i + 1, len(boxes)):
                a, b = boxes[i], boxes[j]
                if a[0] <= b[2] and b[0] <= a[2] and a[1] <= b[3] and b[1] <= a[3]:
                    boxes[i] = [min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])]
                    del boxes[j]
                    merged = True
                    break
            if merged:
                break
    return [Detection(i, 'weld', 1.0, ((x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0), source='merge')
            for i, (x0, y0, x1, y1) in enumerate(boxes)]
