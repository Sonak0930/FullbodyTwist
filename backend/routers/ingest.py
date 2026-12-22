"""공정 기록 받기: POST /ingest/{kind}. 화면이 아니라 공정 프로그램(슈퍼바이저)이 부른다.

슈퍼바이저 순서: run_start → step(검출, found_counts) → 회차마다 (env, step, inspection, image)
                → 멈추면 review·run_status → run_end
로봇 상태(robot_state)는 이와 따로 robot.py 가 0.1초마다 보낸다 (실물 로봇일 때만).
시각을 빼면 받은 시각을 넣는다. 형식은 YYYY-MM-DDTHH:MM:SS.fff
"""
import base64
import binascii
import re
import sqlite3
from datetime import datetime

from fastapi import APIRouter, Body, HTTPException
from fastapi.concurrency import run_in_threadpool

import config
import db
from routers.sim import hub
from sources.base import trim_joints

router = APIRouter(tags=["공정 기록 받기 (POST)"])

# kind 마다 꼭 있어야 하는 값
REQUIRED = {
    "run_start": (),
    "step": ("run_id", "node"),
    "inspection": ("run_id", "stage", "attempt", "passed"),
    "image": ("run_id", "stage", "kind"),   # + data_base64(사진 바이트) 또는 src(git 그림 주소) 중 하나
    "run_status": ("run_id", "result"),
    "env": ("run_id", "temp_c", "humidity", "dew_point", "ok", "source"),
    "review": ("run_id", "stage", "attempt", "reason"),
    "robot_state": ("actual_joint", "link_status"),
    "run_end": ("run_id", "result"),
    # 아래는 명세서에 없는 이 백엔드의 추가분: 관리자 답 반영 완료 표시
    "review_done": ("review_id",),
}

# 값이 정해진 칸: (kind, 칸) → 허용 값. 슈퍼바이저 오타가 그대로 저장되지 않게 막는다
ALLOWED = {
    ("step", "node"): db.NODES,
    ("step", "stage"): db.STAGES,
    ("step", "tool"): db.TOOLS,
    ("step", "path_type"): db.PATH_TYPES,
    ("step", "decision"): db.DECISIONS,
    ("inspection", "stage"): db.STAGES,
    ("inspection", "defect_type"): db.DEFECT_TYPES,
    ("env", "stage"): db.STAGES,
    ("review", "stage"): db.STAGES,
    ("image", "stage"): (db.SCAN_STAGE,) + db.STAGES,
    ("image", "kind"): db.IMAGE_KINDS,
    ("run_status", "result"): db.OPEN_RESULTS,
    ("run_end", "result"): db.END_RESULTS,
    ("env", "source"): ("stub", "sensor"),
    ("robot_state", "link_status"): ("connected", "offline"),
}


# 시각 칸: 문자열 비교로 기간 조회를 하므로 형식이 하나여야 한다. 받으면 밀리초 3자리로 맞춰 저장
TIME_FIELDS = ("t", "started_at", "ended_at", "taken_at", "requested_at")
TIME_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?$")


def _bad(field: str, msg: str):
    raise HTTPException(422, [{"loc": ["body", field], "msg": msg}])


# DB 제약(CHECK·외래키)을 어긴 값은 500 이 아니라 422 로 돌려준다. 메시지에 어느 제약인지(ck_표_칸)가 나온다
def _guard(fn, *args):
    try:
        return fn(*args)
    except sqlite3.IntegrityError as e:
        msg = str(e)
        if msg.startswith("FOREIGN KEY"):
            _bad("run_id", "없는 작업(run_id)")
        _bad("body", f"DB 제약 위반: {msg}")


# 옛 이름 받아 주기: pass_pct → pass_percentage, 옛 9단계 단계 ID(1_slag …) → 새 ID(B1_slag …)
def _normalize(b: dict) -> None:
    if "pass_pct" in b and b.get("pass_percentage") is None:
        b["pass_percentage"] = b.pop("pass_pct")
    if b.get("tool") in db.LEGACY_TOOLS:                     # 옛 공구 이름 → 'T2 니들 스케일러' (R4)
        b["tool"] = db.LEGACY_TOOLS[b["tool"]]
    if b.get("stage") in db.LEGACY_STAGES:
        b["stage"] = db.LEGACY_STAGES[b["stage"]]
    fc = b.get("found_counts")
    if isinstance(fc, dict):
        b["found_counts"] = {db.LEGACY_STAGES.get(k, k): v for k, v in fc.items()}


# 검출 때 단계별 결함 수: {"B1_slag": 12, "B6_blast": null, ...}. 0 = 대상 없음, null = 개수 없는 공정
def _check_found_counts(fc) -> None:
    if not isinstance(fc, dict) or not fc:
        _bad("found_counts", '{"단계 ID": 결함 수} 모양이어야 함')
    for k, v in fc.items():
        if k not in db.STAGES:
            _bad("found_counts", f"{k!r} 는 단계 ID 가 아님 ({list(db.STAGES)} 중 하나)")
        if v is not None and (isinstance(v, bool) or not isinstance(v, int) or v < 0):
            _bad("found_counts", f"{k} 의 값은 0 이상 정수 또는 null")


# 시각 형식 검사: 2026-12-11T14:03:21.123 (밀리초는 없어도 됨, 시간대 표시는 안 됨). 맞으면 .fff 3자리로 맞춘다
def _check_times(b: dict) -> None:
    for k in TIME_FIELDS:
        v = b.get(k)
        if v is None:
            continue
        try:
            if not (isinstance(v, str) and TIME_RE.match(v)):
                raise ValueError
            b[k] = db.now_iso(datetime.fromisoformat(v))   # 13월·32일 같은 없는 날짜도 여기서 걸린다
        except ValueError:
            _bad(k, "시각은 YYYY-MM-DDTHH:MM:SS.fff 형식 (예: 2026-12-11T14:03:21.123, 시간대 표시 없이)")


def _pick(b: dict, *keys) -> dict:
    return {k: b[k] for k in keys if b.get(k) is not None}


@router.post("/ingest/{kind}")
async def ingest(kind: str, b: dict = Body(...)):
    if kind not in REQUIRED:
        raise HTTPException(404, f"kind 는 {list(REQUIRED)} 중 하나")
    _normalize(b)
    for k in REQUIRED[kind]:
        if b.get(k) is None:
            _bad(k, "필수 값")
    for (kd, k), ok in ALLOWED.items():
        if kd == kind and b.get(k) is not None and b[k] not in ok:
            _bad(k, f"{list(ok)} 중 하나")
    _check_times(b)
    if kind == "step" and b.get("found_counts") is not None:
        _check_found_counts(b["found_counts"])
    if kind == "inspection" and b.get("detail") is not None and not isinstance(b["detail"], dict):
        _bad("detail", "JSON 객체 {이름: 값} 이어야 함")

    if kind == "robot_state":           # 받는 즉시 화면으로, 그다음 저장
        s = trim_joints(b)              # 관절·부하·온도는 모터 ID 1~5 만 (그리퍼 6번째 값은 버림)
        s.setdefault("t", db.now_iso())
        if s.get("run_id") is None:
            s["run_id"] = await run_in_threadpool(db.open_run_id)
        hub.publish(s)
        await run_in_threadpool(_guard, db.add_state, s["run_id"], s)
        return {"ok": True}
    return await run_in_threadpool(_guard, _write, kind, b)


# DB 에 쓰는 부분 (동기 함수라 스레드에서 돌린다)
def _write(kind: str, b: dict) -> dict:
    if kind == "run_start":
        return {"run_id": db.start_run(source=b.get("source", "real"),
                                       **_pick(b, "scenario", "detector", "motion_model", "conditions_total",
                                               "started_at", "cell_id", "unit_id"))}
    if kind == "step":
        return {"step_id": db.add_step(b["run_id"], b["node"], t=b.get("t"), **_pick(b, *db.STEP_FIELDS))}
    if kind == "inspection":
        return {"insp_id": db.add_inspection(b["run_id"], b["stage"], b["attempt"], b["passed"],
                                             **_pick(b, "defect_type", "found_count", "left_count", "left_pct",
                                                     "pass_percentage", "t", "detail"))}
    if kind == "image":
        data, src = None, b.get("src")
        if (b.get("data_base64") is None) == (src is None):
            _bad("data_base64", "data_base64(사진 바이트)와 src(그림 주소) 중 하나만 보내야 함")
        if src is not None:
            # git 의 frontend/public 아래 실제로 있는 파일만 받는다 (예: /assets/rendered_tiles/P/P-c25-r03_tab.jpg)
            if not isinstance(src, str) or not src.startswith("/assets/") or ".." in src:
                _bad("src", "/assets/ 로 시작하는 주소여야 함")
            if not (config.BASE_DIR.parent / "frontend" / "public" / src.lstrip("/")).is_file():
                _bad("src", "frontend/public 에 없는 파일")
        else:
            try:
                data = base64.b64decode(b["data_base64"], validate=True)
            except (binascii.Error, ValueError):
                _bad("data_base64", "base64 가 아님")
        return {"image_id": db.add_image(b["run_id"], b["stage"], b["kind"], data, src=src,
                                         **_pick(b, "attempt", "mime", "taken_at"))}
    if kind == "run_status":
        if not db.set_run_status(b["run_id"], b["result"]):
            raise HTTPException(409, "없는 작업이거나 이미 끝난 작업")
        return {"ok": True}
    if kind == "env":
        return {"env_id": db.add_env(b["run_id"], b["temp_c"], b["humidity"], b["dew_point"], b["ok"], b["source"],
                                     **_pick(b, "t", "stage", "attempt", "surface_temp_c", "reasons"))}
    if kind == "review":
        return {"review_id": db.add_review(b["run_id"], b["stage"], b["attempt"], b["reason"],
                                           **_pick(b, "cell_id", "found_count", "left_count", "left_pct",
                                                   "pass_percentage", "requested_at"))}
    if kind == "run_end":
        db.end_run(b["run_id"], b["result"], b.get("conditions_passed"), b.get("ended_at"), b.get("conditions_total"))
        return {"ok": True}
    if kind == "review_done":
        if not db.finish_review(b["review_id"]):
            raise HTTPException(409, "답이 없는 요청이거나 이미 반영됨")
        return {"ok": True}
