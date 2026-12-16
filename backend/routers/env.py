"""작업 환경 달력: 날짜마다 작업 환경이 가능했는지.

source = dataset  → 과거 날씨: 기상청 거제(294) 데이터셋 csv (작업 시간 1시간 간격)
source = readings → 작업 이력: 환경검사 기록(env_readings). 가짜 세계면 날짜는 돌린 날, 값은 데이터셋에서 고른 날씨

하루 상태: ok(전부 가능) / partial(일부 불가) / bad(전부 불가)
"""
import csv
import json
from collections import Counter
from typing import Literal

from fastapi import APIRouter

import config
import db

router = APIRouter(tags=["관제 (GET)"])

Source = Literal["dataset", "readings"]
_cache: dict = {"mtime": None, "rows": []}


# 데이터셋 csv 를 읽는다 (파일이 바뀌었을 때만 다시 읽음). 없으면 빈 목록
def _dataset() -> list[dict]:
    p = config.ENV_DATASET
    if not p.exists():
        return []
    m = p.stat().st_mtime
    if _cache["mtime"] != m:
        with open(p, encoding="utf-8-sig") as f:
            _cache["rows"] = [{
                "t": r["t"], "temp_c": float(r["temp_c"]), "humidity": float(r["humidity"]),
                "dew_point": float(r["dew_point"]),
                "surface_temp_c": float(r["surface_temp_c"]) if r["surface_temp_c"] else None,
                "ok": int(r["ok"]), "reasons": json.loads(r["reasons"]) if r["reasons"] else None,
            } for r in csv.DictReader(f)]
        _cache["mtime"] = m
    return _cache["rows"]


def _rows(source: str, month: str | None = None, date: str | None = None) -> list[dict]:
    if source == "dataset":
        rows = _dataset()
        if month:
            rows = [r for r in rows if r["t"].startswith(month)]
        if date:
            rows = [r for r in rows if r["t"].startswith(date)]
        return rows
    if date:
        return db.query_env(date=date)
    if month:
        return db.query_env(date_from=f"{month}-01", date_to=f"{month}-31")
    return db.query_env()


@router.get("/env/calendar")
def env_calendar(source: Source = "dataset", month: str | None = None):
    """한 달(YYYY-MM)의 날짜별 작업 환경. month 를 안 주면 기록이 있는 마지막 달.
    days[]: date, total(측정 수), bad(불가 수), status(ok/partial/bad), reasons(이유 종류별 횟수)"""
    months = (sorted({r["t"][:7] for r in _dataset()}) if source == "dataset" else db.env_months())
    month = month or (months[-1] if months else None)
    days: dict = {}
    for r in _rows(source, month=month) if month else []:
        d = days.setdefault(r["t"][:10], {"date": r["t"][:10], "total": 0, "bad": 0, "reasons": Counter()})
        d["total"] += 1
        if not r["ok"]:
            d["bad"] += 1
            for why in r["reasons"] or []:
                d["reasons"][why.split()[0]] += 1          # "습도 90% > 85%" → 습도
    out = []
    for d in sorted(days.values(), key=lambda x: x["date"]):
        d["status"] = "ok" if d["bad"] == 0 else "bad" if d["bad"] == d["total"] else "partial"
        d["reasons"] = dict(d["reasons"])
        out.append(d)
    return {"source": source, "month": month, "months": months, "days": out}


@router.get("/env/readings")
def env_readings(run_id: int):
    """작업 하나(run_id)의 환경검사 기록 전부 (단계·회차별). 흐름도 화면의 회차 상세가 부른다. 조회만."""
    return {"run_id": run_id, "items": db.query_env(run_id=run_id)}


@router.get("/env/day")
def env_day(date: str, source: Source = "dataset"):
    """하루(YYYY-MM-DD)의 측정 하나하나. readings 면 작업(run_id)·칸·단계도 같이."""
    return {"source": source, "date": date, "items": _rows(source, date=date)}
