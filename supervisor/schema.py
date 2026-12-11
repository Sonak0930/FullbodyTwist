"""노드 사이를 오가는 데이터 형식.

좌표는 모두 이미지 기준 0~1 정규화(cx, cy, w, h). 깊이가 들어오면 xyz(m)를 채운다.
"""
from __future__ import annotations

from dataclasses import dataclass, field, asdict
from typing import Optional

CLASSES = ['excess_weld', 'slag', 'spatter', 'damaged_primer', 'rust']


@dataclass
class Detection:
    """객체 탐지 노드 출력 한 개."""
    id: int
    cls: str
    conf: float                 # 규칙 기반으로 찾은 박스는 0.0
    box: tuple                  # (cx, cy, w, h) 정규화
    source: str = 'model'       # 'model' | 'rule'
    xyz: Optional[tuple] = None  # 깊이로 계산한 3D 위치(m), 카메라 좌표계


@dataclass
class Task:
    """작업 판단 노드가 정한 작업 한 건 (흐름도의 작업 노드 하나에 대응)."""
    id: int
    stage: str                  # 1_slag | 2_spatter | 3_bead | 4_edge | 5_primer_rust | 6_blast (흐름도 B1~B6)
    action: str                 # chip_slag | remove_spatter | grind_bead | round_edge | brush_prep | sand_rust | blast
    tool: str                   # chipping_hammer | scraper_grinder | disc_grinder | power_brush | disc_sander | blast_nozzle
    path_type: str              # area_repeat(면형 반복) | point_local(점형 국소) | line_follow(선형 추종) | area_raster(면형 래스터)
    targets: list               # [Detection, ...] 이 작업이 처리할 결함들 (블라스팅은 빈 목록 = 전체 면)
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


@dataclass
class RunLog:
    run_id: str
    image: str
    tile: Optional[dict] = None                      # 작업 칸(구역) 정보. id 예: S-c40-r03
    env: Optional[dict] = None
    detections: list = field(default_factory=list)   # 첫 인식 결과
    stages: list = field(default_factory=list)       # 단계별 진행 요약
    tasks: list = field(default_factory=list)
    events: list = field(default_factory=list)       # 시간 순 진행 기록
    robot: Optional[dict] = None                     # 로봇 실행 요약 (팔 종류, 작업별 결과, 총 시간)

    def to_dict(self):
        return asdict(self)
