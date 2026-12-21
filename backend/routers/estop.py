"""비상 정지: 대시보드 E-STOP 을 로봇 연결 서버(8770)로 넘기고, 모든 비상 정지(대시보드·F4)를 DB 에 남긴다.

  POST /estop          {active, reason?, source?, event_id?, timestamp?}
                       active=true  → 로봇 서버 /api/robot/estop (서버가 포트를 쥐면 토크 끔, 프로그램이 쥐면 그 프로그램이 다음 명령 전에 멈춤)
                       active=false → 로봇 서버 /api/robot/estop_clear
                       로봇 서버가 꺼져 있어도 기록은 남기고 robot_delivered=false 로 알려 준다 (화면이 '팔에 전달 안 됨'을 띄움)
  GET  /estop/events   최근 비상 정지 기록 (새것부터)

main.py 머리말의 '백엔드는 로봇에 명령하지 않는다'의 예외 하나: 비상 정지는 어느 길로 와도 팔까지 가야 해서 넘겨 준다.
F4 기록은 로봇 서버 상태(/ws/robot 의 estop_last)를 sim_ws 구독이 받아 add_estop_event 로 남긴다 (event_id 로 중복 없음).
"""
import json
import urllib.error
import urllib.request
import uuid

from fastapi import APIRouter
from pydantic import BaseModel

import config
import db

router = APIRouter(tags=["비상 정지"])


class EStopIn(BaseModel):
    active: bool = True
    reason: str | None = None
    source: str | None = None
    event_id: str | None = None
    timestamp: str | None = None


def robot_post(path: str, body: dict, timeout: float = 1.5) -> tuple[bool, dict | str]:
    req = urllib.request.Request(config.SIM_SERVER_URL.rstrip("/") + path, json.dumps(body).encode(),
                                 {"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            d = json.loads(r.read().decode() or "{}")
            return bool(d.get("ok", True)), d
    except (urllib.error.URLError, OSError, ValueError) as e:
        return False, f"{type(e).__name__}: {e}"


@router.post("/estop")
def estop(body: EStopIn):
    eid = body.event_id or uuid.uuid4().hex
    src = body.source or "dashboard"
    msg = body.reason or ("대시보드 비상 정지" if body.active else "비상 정지 해제")
    path = "/api/robot/estop" if body.active else "/api/robot/estop_clear"
    delivered, robot = robot_post(path, {"id": eid, "source": src, "msg": msg if body.active else None})
    db.add_estop_event({"event_id": eid, "active": body.active, "source": src, "msg": msg,
                        "run_id": db.open_run_id(), "robot_delivered": delivered})
    return {"ok": True, "event_id": eid, "robot_delivered": delivered,
            "robot": robot if isinstance(robot, dict) else None, "robot_error": None if delivered else robot}


@router.get("/estop/events")
def estop_events(limit: int = 50, run_id: int | None = None):
    return {"items": db.list_estop_events(limit=max(1, min(limit, 500)), run_id=run_id)}
