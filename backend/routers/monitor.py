"""관제 화면용: 지금 상태, 진행률, 검사 결과(GET) + 관리자 확인(GET·POST)."""
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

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
        "progress": db.run_progress(run_id) if run_id else None,   # 작업량 기준 진행률 (단계별 비중 포함)
        "current_step": step,
        "env": db.latest_env(run_id),             # 최근 환경 측정 (작업 중이 아니면 마지막 측정)
        "pending_reviews": len(db.list_reviews("pending")),
        "robot": None if not state else {
            "t": state["t"], "moving": state["moving"], "estop": state["estop"],
            "track_err_mm": state["track_err_mm"], "temp": state["temp"], "load": state["load"],
        },
    }


@router.get("/progress")
def progress(date: str | None = None, run_id: int | None = None, cell_id: str | None = None):
    """작업(격자 칸)별 진행률.
    progress_pct = 끝낸 작업량 ÷ 전체 작업량 (예상 작업 시간 기준). 재작업이 생기면 전체 작업량이 늘어난다.
    그 밖에 단계 수, 합격한 단계 수, 재작업 횟수."""
    runs = db.list_runs(date=date, run_id=run_id, cell_id=cell_id)
    out = []
    for r in runs:
        insp = db.query_results(run_id=r["run_id"])
        last: dict = {}
        for i in insp:                      # 단계별 마지막 검사가 최종 결과
            last[i["stage"]] = i
        prog = db.run_progress(r["run_id"])
        out.append({
            "run_id": r["run_id"], "cell_id": r["cell_id"], "started_at": r["started_at"],
            "ended_at": r["ended_at"], "result": r["result"], "source": r["source"],
            "progress_pct": prog["progress_pct"], "planned_sec": prog["planned_sec"], "done_sec": prog["done_sec"],
            "stages": prog["stages"],
            "stages_total": r["conditions_total"] or len(last),
            "stages_passed": r["conditions_passed"] if r["ended_at"] else sum(1 for i in last.values() if i["passed"]),
            "rework_count": sum(max(i["attempt"] - 1, 0) for i in last.values()),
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
    """검사 결과 목록. 예: /results?date=2026-12-10&stage=1_slag&passed=false"""
    rows = db.query_results(date=date, run_id=run_id, scenario=scenario, stage=stage, cell_id=cell_id,
                            passed=passed)
    return {"count": len(rows), "items": rows}


# ------------------------------------------------------------ 관리자 확인 (제안: 김민규)
@router.get("/reviews")
def reviews(status: Literal["pending", "answered", "done", "all"] = "pending",
            run_id: int | None = None, cell_id: str | None = None):
    """관리자 확인 요청 목록. 대시보드 "확인 필요" 카드가 부른다."""
    return {"items": db.list_reviews(status=status, run_id=run_id, cell_id=cell_id)}


class ReviewAnswer(BaseModel):
    answer: Literal["retry", "accept", "abort"]   # 틀린 값이면 422
    answered_by: str | None = None
    note: str | None = None


@router.post("/reviews/{review_id}")
def answer_review(review_id: int, body: ReviewAnswer):
    """관리자 답을 저장만 한다. 슈퍼바이저가 이 답을 읽고 움직인다 (백엔드는 로봇에 명령하지 않음)."""
    r = db.answer_review(review_id, body.answer, body.answered_by, body.note)
    if r == "missing":
        raise HTTPException(404, "없는 review_id")
    if r == "answered":
        raise HTTPException(409, "이미 답한 요청")
    return {"ok": True}
