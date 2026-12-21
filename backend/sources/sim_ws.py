"""팀원 sim_server(robot_link)의 WebSocket /ws/robot 을 백엔드가 직접 구독해서 모터 상태를 받는다.

ROBOT_SOURCE=sim_ws 일 때 main.py 가 서버를 켜면서 이 작업을 백그라운드로 돌린다 (기록기 recorder.py 는 필요 없음).
  sim_server  ─ /ws/robot (30 Hz, RobotLink.state() 전체) ─▶  여기
     ├─ 받는 즉시 hub.publish() → /ws/live 화면으로 (저장 기다리지 않음)
     └─ RECORD_HZ(기본 10)회/초로 줄여서 robot_states 에 저장 (지금 진행중인 작업의 run_id 를 붙임)

받는 모양은 GET /api/robot/state 와 같으므로 sim_server.SimServerSource._normalize() 를 같이 쓴다.
  goal_joint = last.target (제어 코드가 가라고 한 관절 5개), actual_joint = last.q (서보에서 읽은 관절 5개)
  servos 는 ID 1~6(그리퍼 포함)이 오는데 1~5 만 쓴다.
끊기면 '끊김'(link_status=offline)을 한 줄 남기고 계속 다시 붙는다. 팀원 코드는 고치지 않는다.
"""
import asyncio
import json
import time

from fastapi.concurrency import run_in_threadpool
from websockets.asyncio.client import connect
from websockets.exceptions import WebSocketException

import config
import db
from sources.sim_server import SimServerSource


def ws_url(http_url: str = config.SIM_SERVER_URL) -> str:
    """http://localhost:8770 → ws://localhost:8770/ws/robot"""
    base = http_url.rstrip("/")
    if base.startswith("https://"):
        base = "wss://" + base[len("https://"):]
    elif base.startswith("http://"):
        base = "ws://" + base[len("http://"):]
    return base + "/ws/robot"


class SimWsSubscriber:
    def __init__(self, url: str | None = None, record_hz: float = config.RECORD_HZ, publish=None):
        self.url = url or ws_url()
        self.period = 1 / record_hz
        self.publish = publish            # hub.publish (routers.sim). 없으면 저장만
        self.last_save = 0.0
        self.is_offline = False
        self.last_warn = -1e9
        self.run_id = None
        self.run_checked = 0.0
        self.received = 0                 # 받은 프레임 수 (상태 확인용)
        self.saved = 0                    # 저장한 줄 수
        self.estop_seen = None            # 마지막으로 기록한 비상 정지 (로봇 서버 estop_last.id)

    # 지금 진행중인 작업 번호. 매 프레임 DB 를 보지 않도록 1초에 한 번만 확인한다
    async def _current_run(self, now: float):
        if now - self.run_checked >= 1.0:
            self.run_id = await run_in_threadpool(db.open_run_id)
            self.run_checked = now
        return self.run_id

    # 프레임 하나 처리: 화면으로 바로 보내고, 저장은 RECORD_HZ 로 솎는다
    async def handle(self, raw: str | bytes) -> None:
        try:
            msg = json.loads(raw)
        except ValueError:
            return
        if not isinstance(msg, dict) or msg.get("status") == "off":
            return
        ev = msg.get("estop_last")
        if isinstance(ev, dict) and ev.get("id") and ev["id"] != self.estop_seen:
            self.estop_seen = ev["id"]      # F4·대시보드 비상 정지를 기록 (대시보드 것은 POST /estop 이 이미 남겼으면 무시됨)
            await run_in_threadpool(db.add_estop_event, {
                "event_id": ev["id"], "t": ev.get("t"), "active": ev.get("active", True), "source": ev.get("source"),
                "who": ev.get("who"), "msg": ev.get("msg"), "run_id": await self._current_run(time.monotonic())})
        s = SimServerSource._normalize(msg)
        now = time.monotonic()
        s["run_id"] = await self._current_run(now)
        s["t"] = s.get("t") or db.now_iso()
        self.received += 1
        self.is_offline = False
        if self.publish:
            self.publish(s)
        if now - self.last_save >= self.period:
            self.last_save = now
            await run_in_threadpool(db.add_state, s["run_id"], s)
            self.saved += 1

    # 끊김은 끊어질 때 한 번만 남긴다 (서버가 꺼져 있는 동안 같은 줄이 계속 쌓이지 않게. /status 는 마지막 시각이 오래되면 알아서 offline)
    async def offline(self) -> None:
        if not self.is_offline:
            self.is_offline = True
            run_id = await self._current_run(time.monotonic())
            await run_in_threadpool(db.add_state, run_id, {"link_status": "offline"})

    async def run_forever(self) -> None:
        print(f"[sim_ws] 로봇 상태 구독: {self.url}")
        while True:
            try:
                async with connect(self.url, open_timeout=3, max_size=2 ** 22) as ws:
                    print("[sim_ws] 연결됨")
                    async for raw in ws:
                        await self.handle(raw)
            except asyncio.CancelledError:
                raise
            except (OSError, WebSocketException, asyncio.TimeoutError) as e:
                if time.monotonic() - self.last_warn >= 30:      # 안내는 30초에 한 번만
                    self.last_warn = time.monotonic()
                    print(f"[sim_ws] 연결 안 됨 ({type(e).__name__}) → 1초 뒤 다시 시도")
            await self.offline()
            await asyncio.sleep(1.0)
