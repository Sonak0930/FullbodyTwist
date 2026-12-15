"""팀원 sim_server 에서 로봇 상태를 받아오는 출처 (GET /api/robot/state 폴링, 기록기 recorder.py 용).
   실시간 구독(WebSocket /ws/robot)은 sources/sim_ws.py, 응답 모양 바꾸기(_normalize)는 둘이 같이 쓴다.

※ 참고 코드(sim_server.py 의 RobotLink.state()) 기준으로 짰다. 확정 전이라
   필드 이름이 바뀌면 이 파일의 _normalize() 만 고치면 된다.

참고 코드 기준 응답 모양 (GET /api/robot/state):
    {"status": "connected", "estop": false,
     "last": {"ts": ..., "q": [5 rad], "target": [5 rad] | null,
              "servos": [{"id", "name", "load", "volt", "temp", "moving", "current_ma", ...}],
              "tip": {"bx","by","dz"}, "track_err_mm": 1.2},
     "pen_gap_mm": 0.8, "tablet_mode": {"run": ..., "scenario": ...}}
"""
from datetime import datetime

import requests

import config
from sources.base import trim_joints


class SimServerSource:
    def __init__(self, url: str = config.SIM_SERVER_URL):
        self.url = url.rstrip("/") + "/api/robot/state"
        self.session = requests.Session()

    def read(self) -> dict | None:
        try:
            r = self.session.get(self.url, timeout=0.3)
            r.raise_for_status()
            return self._normalize(r.json())
        except Exception:
            return None   # 서버가 꺼져 있거나 응답 없음 → 기록기가 '끊김'으로 처리

    @staticmethod
    def _normalize(s: dict) -> dict:
        last = s.get("last") or {}
        servos = sorted((x for x in last.get("servos") or [] if x.get("id", 0) <= 5), key=lambda x: x["id"])
        ts = last.get("ts")
        return trim_joints({
            "t": datetime.fromtimestamp(ts).isoformat(timespec="milliseconds") if ts else None,
            "goal_joint": last.get("target"),          # 팔을 움직이는 프로그램이 보낼 때만 있음
            "actual_joint": last.get("q"),
            "goal_pen": None,                         # sim_server 는 안 줌. 실물은 robot.py 가 채워 보낸다
            "actual_pen": last.get("tip"),
            "track_err_mm": last.get("track_err_mm"),
            "pen_gap_mm": s.get("pen_gap_mm"),
            "load": [x.get("load") for x in servos] or None,
            "temp": [x.get("temp") for x in servos] or None,
            "volt": round(sum(x.get("volt", 0) for x in servos) / len(servos), 2) if servos else None,
            "current_ma": round(sum(x.get("current_ma", 0) for x in servos), 1) if servos else None,
            "moving": int(any(x.get("moving") for x in servos)) if servos else None,
            "estop": int(bool(s.get("estop"))),
            # external = 수퍼바이저 등이 포트를 잡고 팔을 움직이며 상태를 보내 주는 중 (끊김이 아님)
            "link_status": "connected" if last and s.get("status") in ("connected", "external") else "offline",
        })