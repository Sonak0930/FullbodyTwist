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
    volt, current_ma  전체 값 (서보 평균 V / 합계 mA)
    volt_each, current_each  [5] V / mA, 서보 ID 1~5 자리 (응답 없는 서보는 None)
    moving, estop, link_status (connected / offline)

공정 기록 출처(ProcessSource)는 poll() 이 불릴 때마다 새 기록을 db 에 쓴다.
"""
from typing import Protocol

import db

STATE_KEYS = ("t", "goal_joint", "actual_joint", "goal_pen", "actual_pen", "track_err_mm", "pen_gap_mm",
              "load", "temp", "volt", "current_ma", "volt_each", "current_each", "moving", "estop", "link_status")

# 모터는 ID 1~5 (관절 5개)만 기록한다. robot_link 는 그리퍼(ID 6)까지 6개를 보내므로 받는 쪽에서 앞 5개만 남긴다
N_JOINTS = 5
LIST_KEYS = ("goal_joint", "actual_joint", "load", "temp")


def by_id(servos: list[dict], key: str) -> list | None:
    """서보 목록 → 값 [ID1..ID5]. 빠진 서보는 None 으로 자리를 지킨다 (목록이 짧아져 뒤가 밀리지 않게).
    서보는 1→5 차례로 이어져 있어 선이 끊기면 그 뒤가 모두 None 이 된다. 서보가 하나도 없으면 None."""
    if not servos:
        return None
    m = {x.get("id"): x.get(key) for x in servos}
    return [m.get(i) for i in range(1, N_JOINTS + 1)]


def trim_joints(s: dict) -> dict:
    """로봇 상태의 관절별 목록(goal/actual 관절, 부하, 온도)을 앞 5개로 자른 사본을 돌려준다.
    volt·current_ma 가 목록(모터별 값)으로 오면 volt_each·current_each 로 옮기고 전체 값은 평균·합계로 바꾼다."""
    s = dict(s)
    for k in LIST_KEYS:
        if isinstance(s.get(k), (list, tuple)):
            s[k] = list(s[k])[:N_JOINTS]
    for k, each, total in (("volt", "volt_each", lambda v: round(sum(v) / len(v), 2)),
                           ("current_ma", "current_each", lambda v: round(sum(v), 1))):
        if isinstance(s.get(k), (list, tuple)):
            vals = (list(s[k]) + [None] * N_JOINTS)[:N_JOINTS]     # DB 는 길이 5 만 받는다
            nums = [v for v in vals if isinstance(v, (int, float))]
            s[each], s[k] = vals, (total(nums) if nums else None)
    return s


if __name__ == "__main__":   # 확인: python -m sources.base
    sv = [{"id": 1, "volt": 12.0, "current_ma": 100}, {"id": 2, "volt": 12.2, "current_ma": 50},
          {"id": 4, "volt": 11.9, "current_ma": 30}, {"id": 6, "volt": 12.0, "current_ma": 999}]
    assert by_id(sv, "volt") == [12.0, 12.2, None, 11.9, None]          # 3번 빠짐 → 자리 유지, 6번(그리퍼) 버림
    assert by_id([], "volt") is None
    s = trim_joints({"volt": by_id(sv, "volt"), "current_ma": by_id(sv, "current_ma")})
    assert s["volt_each"] == [12.0, 12.2, None, 11.9, None] and s["volt"] == 12.03
    assert s["current_each"] == [100, 50, None, 30, None] and s["current_ma"] == 180
    s = trim_joints({"volt": 12.1, "current_ma": 5.0})                  # 예전처럼 한 값이면 그대로
    assert s == {"volt": 12.1, "current_ma": 5.0}
    s = trim_joints({"volt": [None] * 5, "load": [1, 2, 3, 4, 5, 6]})  # 모두 응답 없음, 그리퍼 값 버림
    assert s["volt"] is None and s["volt_each"] == [None] * 5 and s["load"] == [1, 2, 3, 4, 5]
    print("ok")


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