"""데이터 출처의 '약속'. 팀원 코드가 바뀌어도 이 약속만 지키면 나머지는 그대로다.

로봇 상태 출처(RobotSource)는 read() 로 아래 키를 가진 dict 를 돌려준다 (없는 값은 None):
    t             ISO 시각 문자열 (없으면 기록기가 지금 시각을 넣음)
    goal_joint    [5] rad   제어 코드가 가라고 한 관절 각도
    actual_joint  [5] rad   서보에서 읽은 실제 관절 각도
    goal_pen      {"bx","by","dz"} mm   목표 펜 끝 위치 (태블릿 좌표)
    actual_pen    {"bx","by","dz"} mm   실제 펜 끝 위치
    track_err_mm  목표 vs 실제 거리
    pen_gap_mm    태블릿이 읽은 접촉점 vs 계산 위치
    load, temp    [5] % / ℃
    volt, current_ma, moving, estop, link_status (connected / offline)

공정 기록 출처(ProcessSource)는 poll() 이 불릴 때마다 새 기록을 db 에 쓴다.
"""
from typing import Protocol

import db

STATE_KEYS = ("t", "goal_joint", "actual_joint", "goal_pen", "actual_pen", "track_err_mm", "pen_gap_mm",
              "load", "temp", "volt", "current_ma", "moving", "estop", "link_status")

# 모터는 ID 1~5 (관절 5개)만 기록한다. robot_link 는 그리퍼(ID 6)까지 6개를 보내므로 받는 쪽에서 앞 5개만 남긴다
N_JOINTS = 5
LIST_KEYS = ("goal_joint", "actual_joint", "load", "temp")


def trim_joints(s: dict) -> dict:
    """로봇 상태의 관절별 목록(goal/actual 관절, 부하, 온도)을 앞 5개로 자른 사본을 돌려준다."""
    s = dict(s)
    for k in LIST_KEYS:
        if isinstance(s.get(k), (list, tuple)):
            s[k] = list(s[k])[:N_JOINTS]
    return s


class RobotSource(Protocol):
    def read(self) -> dict | None: ...


class ProcessSource(Protocol):
    def poll(self) -> None: ...
    def current_run_id(self) -> int | None: ...


class IngestOnly:
    """공정 기록을 /ingest 로만 받는 경우. 기록기는 할 일이 없고, 지금 작업 번호만 DB 에서 찾는다."""
    def poll(self) -> None:
        pass

    def current_run_id(self) -> int | None:
        return db.open_run_id()