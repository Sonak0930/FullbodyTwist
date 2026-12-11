"""작업 판단 노드 (rule-based) — 보호도장 작업 흐름도 ① 표면처리 단계.

흐름도의 판단 노드를 순서대로 둔다. 각 노드는 "처리 대상 존재?"를 묻고, 있으면 작업을 만든다.
작업 후 재인식 결과로 같은 노드를 다시 판단하고(점선 복귀), 대상이 없을 때만 다음 노드로 간다.

  B1 슬래그 존재?          → 치핑·박리        치핑 해머·니들 스케일러   면형 반복
  B2 스패터 존재?          → 긁기·국소 연삭   스크레이퍼·그라인더       점형 국소
  B3 비드 정리 필요?       → 돌출부 연삭      디스크 그라인더           선형 추종
  B4 날카로운 모서리?      → 라운딩(R≥2mm)    그라인더·에지 툴          선형 추종   (인식 클래스 없음: 건너뜀)
  B5 프라이머 손상·녹?     → 국부 전처리
        용접 열영향부·번스루(용접선 근처, 띠 모양) → 파워 브러시   선형 추종
        평판부 고착 녹                              → 디스크 샌더   면형 반복
  BE→B6 블라스팅           → 조도 형성        블라스팅 노즐            면형 래스터 (환경 조건 게이트)

근거: IMO MSC.215(82) PSPC, ABS (2017) 도장 지침 — 모든 연삭은 블라스팅 전에 끝낸다.
"""
from ..schema import Task

STAGES = [   # (id, 흐름도 노드, 이름, 처리 클래스)
    ('1_slag', 'B1', '슬래그 치핑 및 박리', ['slag']),
    ('2_spatter', 'B2', '스패터 긁기 및 국소 연삭', ['spatter']),
    ('3_bead', 'B3', '용접 비드 돌출부 연삭', ['excess_weld']),
    ('4_edge', 'B4', '모서리 라운딩', []),
    ('5_primer_rust', 'B5', '손상 프라이머 및 녹 국부 전처리', ['damaged_primer', 'rust']),
    ('6_blast', 'B6', '블라스팅 · 조도 형성', []),
]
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

    def __call__(self, stage, detections):
        """해당 판단 노드에서 할 작업 목록. 빈 목록이면 '대상 없음 → 다음 노드'."""
        t = self.targets(stage, detections)
        if stage == '1_slag':        # 슬래그: 덩어리마다 면형 반복
            return [Task(0, stage, 'chip_slag', 'chipping_hammer', 'area_repeat', [d]) for d in t]
        if stage == '2_spatter':        # 스패터: 흩어진 점을 한 작업으로 묶어 점형 국소 순회
            return [Task(0, stage, 'remove_spatter', 'scraper_grinder', 'point_local', t)] if t else []
        if stage == '3_bead':        # 비드 덧살: 비드마다 선형 추종
            return [Task(0, stage, 'grind_bead', 'disc_grinder', 'line_follow', [d]) for d in t]
        if stage == '4_edge':        # 모서리: 인식 클래스가 없어 지금은 판단 불가 → 통과
            return []
        if stage == '5_primer_rust':
            welds = [_expand(d.box, HAZ_MARGIN) for d in detections if d.cls in ('excess_weld', 'slag') and self.accept(d)]
            brush, sand = [], []
            for d in t:
                near_weld = any(_overlaps(d.box, w) for w in welds)
                if d.cls == 'damaged_primer' or near_weld or _aspect(d.box) >= BAND_ASPECT:
                    brush.append(d)      # 열영향부·번스루: 좁은 띠, 비드 주변 요철 → 파워 브러시
                else:
                    sand.append(d)       # 평판부 고착 녹 → 디스크 샌더
            return ([Task(0, stage, 'brush_prep', 'power_brush', 'line_follow', [d]) for d in brush] +
                    [Task(0, stage, 'sand_rust', 'disc_sander', 'area_repeat', [d]) for d in sand])
        if stage == '6_blast':        # 블라스팅: 결함이 아니라 전체 면이 대상, 한 번 수행
            return [Task(0, stage, 'blast', 'blast_nozzle', 'area_raster', [], needs_env=True)]
        raise ValueError(stage)
