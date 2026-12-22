"""FastAPI 앱 (조회 창구 + 기록 받는 창구). 실행: uvicorn main:app --reload --port 8000

화면에는 DB 를 읽어서 주기만 한다. 로봇에 명령하지 않는다.
DB 에 쓰는 곳: 공정 프로그램이 보내는 /ingest/{kind}, 관리자 답 POST /reviews/{id} (저장만), 비상 정지 기록 POST /estop.
따라가기 같은 명령은 화면이 로봇 쪽으로 직접 보낸다. 비상 정지만은 예외로 POST /estop 이 로봇 서버(8770)에도 넘긴다
(화면도 직접 보내므로 둘 중 하나만 닿아도 멈춤).
Q&A(/qa, /report)는 DB 를 읽어 Gemini 로 답·보고서를 만든다 (조회만).
"""
import asyncio
from contextlib import asynccontextmanager, suppress
from urllib.parse import parse_qs

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

import config
import db
from routers import env, estop, images, ingest, monitor, qa, sim


@asynccontextmanager
async def lifespan(app: FastAPI):
    db.init_db()          # 서버가 켜질 때 표가 없으면 만든다
    if config.DEMO_DB_PATH.exists():   # 시연 DB 도 같은 표 모양으로 맞춘다 (옛 DB 에 빠진 열 추가). 없으면 건너뜀
        tok = db.use_demo(True)
        try:
            db.init_db()
            monitor.progress(date=None, run_id=None, cell_id=None)   # 첫 화면이 기다리지 않게 미리 계산해 둔다
        finally:
            db.reset_demo(tok)
    task = None
    if config.ROBOT_SOURCE == "sim_ws":   # 팀원 sim_server 의 /ws/robot 을 구독해서 모터 상태를 받는다
        from sources.sim_ws import SimWsSubscriber
        task = asyncio.create_task(SimWsSubscriber(publish=sim.hub.publish).run_forever())
    yield
    if task:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task


app = FastAPI(title="선박 표면처리 로봇 · 백엔드", version="0.2.0", lifespan=lifespan)


class DataSourceMiddleware:
    """요청에 ?source=demo 가 있으면 이 요청은 시연 DB(config.DEMO_DB_PATH)를 읽고 쓴다. 없으면 실제 DB.

    대시보드 DEMO 모드가 붙여 보낸다. 사진 <img src> 도 헤더를 못 붙이므로 쿼리로 구분한다.
    ASGI 로 직접 써서(BaseHTTPMiddleware 아님) 스레드풀에서 도는 동기 라우터에도 값이 그대로 전달된다.
    """

    def __init__(self, inner):
        self.inner = inner

    async def __call__(self, scope, receive, send):
        if scope["type"] not in ("http", "websocket"):
            return await self.inner(scope, receive, send)
        demo = parse_qs(scope.get("query_string", b"").decode()).get("source", [""])[0] == "demo"
        token = db.use_demo(demo)
        try:
            await self.inner(scope, receive, send)
        finally:
            db.reset_demo(token)

# 화면(Streamlit) 안에 넣은 JS(시뮬레이션 탭 등)가 브라우저에서 직접 부를 때를 위해 허용
# (Streamlit 의 Python 코드가 requests 로 부르는 건 CORS 와 상관없음)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
app.add_middleware(DataSourceMiddleware)

app.include_router(monitor.router)   # 관제: GET /status /progress /results /reviews, POST /reviews/{id}
app.include_router(env.router)       # 관제: GET /env/calendar /env/day (작업 환경 달력)
app.include_router(sim.router)       # 시뮬: GET /robot/history /steps, WS /ws/live
app.include_router(ingest.router)    # 공정 기록 받기: POST /ingest/{kind}
app.include_router(images.router)   # 사진: GET /images?run_id=&stage= , GET /images/{id}
app.include_router(estop.router)     # 비상 정지: POST /estop (로봇 서버로 넘김 + 기록), GET /estop/events
app.include_router(qa.router)        # Q&A: POST /qa (자연어 질문), POST /report (보고서). Gemini 사용, 조회만
