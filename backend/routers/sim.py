"""시뮬레이터용: 과거 재생(GET), 판단 기록(GET), 실시간 스트리밍(WebSocket).

mode = goal   → 제어 코드가 가라고 한 자세 (goal_joint, goal_pen)
mode = actual → 서보가 실제로 있던 자세 (actual_joint, actual_pen)
mode = both   → 둘 다 (비교 화면용)

실시간 경로 두 가지:
  실물 로봇  robot.py → POST /ingest/robot_state → hub.publish() → /ws/live 로 즉시 (저장 기다리지 않음)
  개발용     기록기(fake·sim_server)가 DB 에 쓴 최신 줄 → /ws/live 가 0.1초마다 확인해서 보냄
"""
import asyncio
import time
from typing import Literal

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool

import config
import db

router = APIRouter(tags=["시뮬레이션 (GET · WS)"])

Mode = Literal["goal", "actual", "both"]


# 받은 로봇 상태를 열려 있는 /ws/live 연결 모두에 바로 넘겨주는 중계소
class LiveHub:
    def __init__(self):
        self.queues: set[asyncio.Queue] = set()
        self.last_push = 0.0              # 마지막으로 받은 시각 (이게 최근이면 DB 확인은 쉰다)

    # 연결마다 가장 최신 상태 1개만 들고 있게 넣는다 (밀리면 옛것을 버림)
    def publish(self, s: dict) -> None:
        self.last_push = time.monotonic()
        for q in list(self.queues):
            if q.full():
                q.get_nowait()
            q.put_nowait(s)

    # 최근 2초 안에 /ingest/robot_state 로 받은 적이 있는지
    def active(self) -> bool:
        return time.monotonic() - self.last_push < 2.0


hub = LiveHub()


def frame(s: dict, mode: str) -> dict:
    """로봇 상태 한 줄 → 화면에 보낼 한 프레임."""
    f = {"t": s.get("t"), "run_id": s.get("run_id"), "moving": s.get("moving"), "estop": s.get("estop"),
         "track_err_mm": s.get("track_err_mm"), "pen_gap_mm": s.get("pen_gap_mm"), "mode": mode}
    if mode in ("goal", "both"):
        f["goal_joint"], f["goal_pen"] = s.get("goal_joint"), s.get("goal_pen")
    if mode in ("actual", "both"):
        f["actual_joint"], f["actual_pen"] = s.get("actual_joint"), s.get("actual_pen")
    if mode != "both":   # 단일 모드면 화면이 쓰기 쉽게 이름을 통일
        f["joint"], f["pen"] = s.get(f"{mode}_joint"), s.get(f"{mode}_pen")
    return f


@router.get("/robot/history")
def robot_history(run_id: int | None = None, t_from: str | None = None, t_to: str | None = None,
                  mode: Mode = "actual", include_motor: bool = False):
    """지난 작업 재생용. 한 번에 받아서 화면이 돌린다.
    include_motor=true 면 부하·온도도 같이 (관제 모터 그래프용)."""
    rows = db.query_history(run_id=run_id, t_from=t_from, t_to=t_to)
    frames = []
    for s in rows:
        f = frame(s, mode)
        if include_motor:
            f.update(load=s["load"], temp=s["temp"], volt=s["volt"], current_ma=s["current_ma"],
                     volt_each=s.get("volt_each"), current_each=s.get("current_each"))
        frames.append(f)
    return {"run_id": run_id, "mode": mode, "count": len(frames), "frames": frames}


@router.get("/steps")
def steps(run_id: int | None = None, cell_id: str | None = None, stage: str | None = None):
    """판단 기록: 무엇을, 어떤 순서로, 왜. stage(B1_slag …)로 단계 하나만 볼 수 있다."""
    rows = db.query_steps(run_id=run_id, cell_id=cell_id, stage=stage)
    return {"count": len(rows), "items": rows}


@router.websocket("/ws/live")
async def live(ws: WebSocket, mode: Mode = "actual"):
    """연결을 열어두면 새 로봇 상태가 생길 때마다 보내준다.
    화면에서 모드를 바꾸려면 {"mode": "goal"} 을 보내면 된다."""
    await ws.accept()
    q: asyncio.Queue = asyncio.Queue(maxsize=1)
    hub.queues.add(q)
    last_id = None
    period = 1 / config.LIVE_HZ
    try:
        while True:
            try:   # 화면이 보낸 모드 변경이 있으면 반영 (기다리지 않음)
                msg = await asyncio.wait_for(ws.receive_json(), timeout=0.001)
                if msg.get("mode") in ("goal", "actual", "both"):
                    mode = msg["mode"]
            except asyncio.TimeoutError:
                pass
            try:   # 실물: /ingest/robot_state 로 들어온 상태를 받는 즉시 보냄
                s = await asyncio.wait_for(q.get(), timeout=period)
                await ws.send_json(frame(s, mode))
                continue
            except asyncio.TimeoutError:
                pass
            if hub.active():
                continue
            # 개발용: 기록기가 DB 에 쓴 최신 줄
            s = await run_in_threadpool(db.latest_state)
            if s and s["id"] != last_id:
                last_id = s["id"]
                await ws.send_json(frame(s, mode))
    except WebSocketDisconnect:
        pass
    finally:
        hub.queues.discard(q)
