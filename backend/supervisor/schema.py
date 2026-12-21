"""노드 사이를 오가는 데이터 형식.

좌표는 모두 이미지 기준 0~1 정규화(cx, cy, w, h). 깊이가 들어오면 xyz(m)를 채운다.
"""
from __future__ import annotations

from dataclasses import dataclass, field, asdict
from typing import Optional

CLASSES = ['excess_weld', 'slag', 'spatter', 'damaged_primer', 'rust']
# 셀 라벨 모델(nodes/detection/training tiles, 7종)이 더 찾는 종류. 앞 3종(덧살·슬래그·스패터)은 CLASSES 와 같다
TILE_CLASSES = ['excess_weld', 'slag', 'spatter', 'white_rust', 'lug_mark', 'oil', 'marking']


@dataclass
class Detection:
    """객체 탐지 노드 출력 한 개."""
    id: int
    cls: str
    conf: float                 # 규칙 기반으로 찾은 박스는 0.0
    box: tuple                  # (cx, cy, w, h) 정규화
    source: str = 'model'       # 'model' | 'rule' | 'measure'(모의 측정: oil·low_dft·pinhole) | 'merge'(묶은 용접부)
    xyz: Optional[tuple] = None  # 깊이로 계산한 3D 위치(m), 카메라 좌표계


@dataclass
class Task:
    """작업 판단 노드가 정한 작업 한 건 (흐름도의 작업 노드 하나에 대응)."""
    id: int
    stage: str                  # B1_slag … B6_blast (① B1~B6) | C1_dust C2_oil_salt (② C1 C2) | D1_coat (③ D1) | E4_judge (④ E4·E5)
    action: str                 # chip_slag | remove_spatter | grind_bead | brush_prep | sand_rust | blast
                                # | vacuum_blow | solvent_wipe | water_wash | stripe_coat | spray_coat | touch_up
    tool: str                   # chipping_hammer | scraper_grinder | disc_grinder | power_brush | disc_sander | blast_nozzle
                                # | vacuum_nozzle | solvent_wiper | water_jet | stripe_brush | airless_spray | touch_up_brush
    path_type: str              # point(점) | line(선) | area(면)
    targets: list               # [Detection, ...] 이 작업이 처리할 대상 (빈 목록 = 작업 영역 전체 면)
    needs_env: bool = False     # True면 환경 조건 게이트 통과 필요
    status: str = 'pending'     # pending | blocked | done | failed
    attempts: int = 0
    note: str = ''


@dataclass
class EnvReading:
    temp_c: float
    humidity: float             # %RH
    surface_temp_c: Optional[float] = None
    source: str = 'stub'


@dataclass
class PlannedTask:
    task: Task
    waypoints: list             # [(x, y, tool_on), ...] 정규화 이미지 좌표. tool_on=False 는 공구를 띄운 이동
    length: float = 0.0         # 경로 길이(정규화 단위), 작업량 추정용


@dataclass
class RobotResult:
    task_id: int
    ok: bool
    duration_s: float
    note: str = ''
    skipped: bool = False   # 공구 칸이 없어 팔이 하지 않은 작업 (water_jet). ok 이지만 '완료'가 아니라 '건너뜀'으로 남긴다


@dataclass
class RunLog:
    run_id: str
    image: str
    tile: Optional[dict] = None                      # 작업 칸(구역) 정보. id 예: S-c40-r03
    quadrant: str = 'full'                           # 대시보드에서 고른 구역 (full / q1~q4, 판 그림 기준)
    unit_id: Optional[str] = None                    # 작업 단위 이름 = 대시보드 VESSEL LOCATOR 에 보이는 이름 (예: P-U051-07). 칸 전체면 칸 id
    env: Optional[dict] = None
    detections: list = field(default_factory=list)   # 첫 인식 결과
    stages: list = field(default_factory=list)       # 단계별 진행 요약
    tasks: list = field(default_factory=list)
    events: list = field(default_factory=list)       # 시간 순 진행 기록
    robot: Optional[dict] = None                     # 로봇 실행 요약 (팔 종류, 작업별 결과, 총 시간)

    def to_dict(self):
        return asdict(self)
