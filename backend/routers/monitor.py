"""관제 화면용: 지금 상태, 진행률, 검사 결과(GET) + 관리자 확인(GET·POST)."""
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

import config
import db

router = APIRouter(tags=["관제"])


@router.get("/status")
def status():
    """지금 무슨 작업 중인지 + 연결 상태 + 최근 환경 측정. 대시보드가 2초마다 부른다."""
    state = db.latest_state()
    run_id = db.open_run_id()
    step = db.latest_step(run_id) if run_id else None
    link = "no_data"
    if state:
        age = (datetime.now() - datetime.fromisoformat(state["t"])).total_seconds()
        link = "offline" if age > config.OFFLINE_SEC else (state.get("link_status") or "connected")
    return {
        "robot_source": config.ROBOT_SOURCE,
        "link_status": link,                      # no_data / offline / connected
        "run": db.get_run(run_id) if run_id else None,   # result 가 확인대기·환경대기일 수 있음
        "progress": db.run_progress(run_id) if run_id else None,   # 개수 기준 + 시간 기준 예상 (단계별 내역 포함)
        "current_step": step,
        "env": db.latest_env(run_id),             # 최근 환경 측정 (작업 중이 아니면 마지막 측정)
        "waiting_reviews": len(db.list_reviews("waiting")),
        "estop_last": next(iter(db.list_estop_events(limit=1)), None),   # 마지막 비상 정지·해제 (대시보드·F4)
        "robot": None if not state else {
            "t": state["t"], "moving": state["moving"], "estop": state["estop"],
            "track_err_mm": state["track_err_mm"], "temp": state["temp"], "load": state["load"],
        },
    }


#: 시연 DB 의 끝난 작업 진행률 (값이 더 안 바뀜). 작업이 수백 개면 /progress 한 번에 몇 초가 걸려
#  화면의 8초 제한에 걸리므로 한 번 계산한 것은 다시 쓴다. 실제 DB 는 늦게 들어온 기록이 있을 수 있어 매번 계산한다
_demo_progress_cache: dict = {}


@router.get("/progress")
def progress(date: str | None = None, run_id: int | None = None, cell_id: str | None = None):
    """작업(격자 칸)별 진행률.
    개수 기준 (명세): stages_total(할 단계 수), stages_passed(합격한 단계 수), rework_count(재작업 횟수).
    시간 기준 (덧붙임, 예상): time_pct = 끝낸 시간 ÷ (끝낸 시간 + 남은 예상 시간).
      남은 예상 시간 = 결함 수 × 지난 작업들의 결함 1개당 평균 시간.
      time_basis = found_counts(검출 때 받은 결함 수로 계산) / average(못 받아서 단계 평균으로 채움).
      지난 기록이 없으면 time_pct 는 null."""
    runs = db.list_runs(date=date, run_id=run_id, cell_id=cell_id)
    avgs: dict = {}                         # 출처(fake/real)별 평균은 한 번만 계산
    out = []
    for r in runs:
        key = (str(db.db_path()), r["run_id"], r["started_at"], r["ended_at"], r["result"]) if db.is_demo() and r["ended_at"] else None
        prog = _demo_progress_cache.get(key) if key else None
        if prog is None:
            if r["source"] not in avgs:
                avgs[r["source"]] = db.work_averages(r["source"])
            prog = db.run_progress(r["run_id"], avgs[r["source"]])
            if key:
                _demo_progress_cache[key] = prog
        out.append({
            "run_id": r["run_id"], "cell_id": r["cell_id"], "unit_id": r.get("unit_id"), "started_at": r["started_at"],
            "ended_at": r["ended_at"], "result": r["result"], "source": r["source"], **prog,
        })
    done = [o for o in out if o["ended_at"] and o["result"] != db.RESULT_CUT]   # 기록 끊김은 결과를 몰라서 통과율에서 뺀다
    return {
        "runs": out,
        "summary": {
            "runs": len(out),
            "finished": len(done),
            "passed": sum(1 for o in done if o["result"] == "통과"),
            "pass_rate": round(sum(1 for o in done if o["result"] == "통과") / len(done), 3) if done else None,
        },
    }


@router.get("/results")
def results(date: str | None = None, run_id: int | None = None, scenario: str | None = None,
            stage: str | None = None, cell_id: str | None = None, passed: bool | None = None):
    """검사 결과 목록. 예: /results?date=2026-12-10&stage=B1_slag&passed=false"""
    rows = db.query_results(date=date, run_id=run_id, scenario=scenario, stage=stage, cell_id=cell_id,
                            passed=passed)
    return {"count": len(rows), "items": rows}


# ------------------------------------------------------------ 관리자 확인 (제안: 김민규)
@router.get("/reviews")
def reviews(status: Literal["waiting", "answered", "done", "all"] = "waiting",
            run_id: int | None = None, cell_id: str | None = None):
    """관리자 확인 요청 목록. 대시보드 "확인 필요" 카드가 부른다."""
    return {"items": db.list_reviews(status=status, run_id=run_id, cell_id=cell_id)}


class ReviewAnswer(BaseModel):
    answer: Literal["retry", "accept", "abort"]   # 틀린 값이면 422
    answered_by: str | None = None
    note: str | None = None
    retry_count: int | None = Field(default=None, ge=1, le=20)   # 재작업일 때 몇 번 더 할지 (1~20)


@router.post("/reviews/{review_id}")
def answer_review(review_id: int, body: ReviewAnswer):
    """관리자 답을 저장만 한다. 슈퍼바이저가 이 답을 읽고 움직인다 (백엔드는 로봇에 명령하지 않음)."""
    if body.answer == "retry" and body.retry_count is None:
        raise HTTPException(422, "재작업(retry)은 retry_count(몇 번 더)가 필요해요")
    if body.answer != "retry" and body.retry_count is not None:
        raise HTTPException(422, "retry_count 는 재작업(retry)일 때만 보내요")
    r = db.answer_review(review_id, body.answer, body.answered_by, body.note, retry_count=body.retry_count)
    if r == "missing":
        raise HTTPException(404, "없는 review_id")
    if r == "answered":
        raise HTTPException(409, "이미 답한 요청")
    return {"ok": True}
