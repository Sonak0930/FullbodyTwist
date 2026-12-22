"""Q&A · 보고서 (Gemini).

POST /qa      자연어 대화. {"question": "어제 실패한 칸 있어?", "history": [앞선 대화]}
              Gemini 가 질문을 읽고 아래 TOOLS 중 필요한 조회 함수를 고르면, 백엔드가 DB 를 읽어 결과를 돌려준다.
              그걸 몇 번 주고받은 뒤 Gemini 가 답 문장을 쓴다. 조회만 하고 아무것도 바꾸지 않는다.
POST /report  보고서 버튼. {"date": "2026-12-10"} 또는 {"run_id": 7}. 기록을 글로 정리해 Gemini 가 보고서로 쓴다.

숫자와 사실은 항상 DB 함수가 만든다. Gemini 는 어떤 함수를 부를지 고르고 문장만 쓴다.
키가 없거나 Gemini 가 실패하면 used_llm=false, llm_error 에 이유. answer·report 에는 안내 문장과 지금 상태(또는 기록 정리)가 들어간다.
관리자 이름(answered_by)은 Gemini 로 보내지 않는다 (무료 등급은 보낸 내용이 Google 개선에 쓰일 수 있음).

근거 사진: 답에 쓴 기록의 작업 전후 사진을 DB(images 표)에서 찾아 응답 evidence 에 붙인다.
  모델에는 사진 바이트가 아니라 사진 목록(번호·단계·전후·회차·경로)만 간다. 화면은 evidence 의 url 로 사진을 띄운다.
  1) 모델이 photos 함수를 불렀으면 그 사진들, 2) 아니면 모델이 조회한 작업(run_detail·inspections 의 run_id, 단계)의
  전후 사진(첫 회차 전, 마지막 회차 후)을 서버가 골라 붙인다. 최대 MAX_EVIDENCE 장.
"""
from collections import Counter
from datetime import date as Date
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import AliasChoices, BaseModel, Field

import db
import llm
from routers import env, ingest, monitor, qa, sim

router = APIRouter(tags=["Q&A"])

STAGE_NAMES = db.STAGE_NAMES
DETAIL_RUNS = 5        # 작업이 이보다 많으면 판단 기록(steps)은 빼고 요약만 넣는다 (글이 너무 길어짐)
MAX_RUNS = 50          # 한 번에 넣는 작업 수 상한 (최근 것부터)
MAX_ITEMS = 60         # 목록을 돌려주는 함수가 한 번에 주는 줄 수 상한
MAX_EVIDENCE = 8       # 답 하나에 붙이는 근거 사진 수 상한
DATE = r"^\d{4}-\d{2}-\d{2}$"
WEEKDAYS = "월화수목금토일"

GLOSSARY = """용어:
- 작업(run) = 격자 칸 하나를 처리한 1회. 결과: 진행중/확인대기/환경대기/통과/실패/중단/기록 끊김
- 단계(stage) = 작업 흐름도 순서: ① 표면처리 B1_slag(슬래그) → B2_spatter(스패터) → B3_bead(비드) → B4_edge(모서리)
  → B5_primer_rust(프라이머 손상·녹) → BE_blast_env(블라스팅 환경 확인) → B6_blast(블라스팅) → Q1_blast_check(청정도·조도 검사)
  ② 청소 C1_dust(분진) → C2_oil_salt(유분·염분) ③ 도장 D0_paint_env(도장 환경 확인) → D1_coat(층별 도장)
  ④ 검사 E1_surface(표면) → E2_dft(도막 두께) → E3_defect(도장 결함) → E4_judge(판정, 2회차부터는 E5 재작업)
- 회차(attempt) = 1 은 첫 작업, 2 이상은 재작업. 한 단계 최대 5회, 그래도 미달이면 관리자 확인
- 판단 기록(step) 노드: 칸확인/검출/작업판단/환경검사/작업/검사/관리자확인/종료. '이유'가 그 판단을 한 까닭
- 검사 합격 = 남은 결함 비율(%) ≤ 기준(%) 또는 남은 결함 0
- 환경 기준: 습도 ≤ 85%, 기온 5~40℃, 표면 온도 ≥ 이슬점 + 3℃
- 관리자 답: retry(다시 작업) / accept(그대로 통과) / abort(중단)"""

QA_SYSTEM = """너는 선박 표면처리 로봇 관제 시스템의 Q&A 도우미다. 오늘은 {today}({weekday}요일)이다.
규칙:
1. 답하기 전에 반드시 함수로 기록을 조회한다. 기억이나 추측으로 답하지 않는다.
2. 함수 결과에 없는 내용은 "기록에 없습니다"라고 한다. 숫자는 결과에 있는 그대로 쓴다.
3. "오늘", "어제", "지난주" 같은 말은 오늘 날짜 기준으로 YYYY-MM-DD 로 바꿔 조회한다.
4. "왜?"를 묻는 질문은 run_detail 로 판단 기록의 '이유'를 확인하고 답한다.
5. 한국어로 3~6문장. 근거가 된 판단 기록이 있으면 끝에 (작업 7 #12) 처럼 적는다. #숫자는 판단 기록 순번이다.
6. 로봇을 움직이거나 기록을 바꾸라는 요청에는 "Q&A 는 기록 조회만 합니다"라고 답한다.
7. 사진·전후 비교·"보여 줘"를 묻거나, 작업 결과를 근거로 답할 때는 photos 로 그 작업의 사진을 찾는다.
   사진은 화면에 자동으로 붙으니 답에는 (사진 #번호) 처럼 번호만 적는다. 사진 내용은 보지 못하므로 그림을 묘사하지 않는다.
""" + GLOSSARY

REPORT_SYSTEM = f"""너는 선박 표면처리 로봇의 작업 일지를 쓰는 담당자다.
아래 '기록'만 근거로 한국어 마크다운 보고서를 쓴다. 기록에 없는 내용은 쓰지 않고, 숫자는 기록 그대로 쓴다.
목차(## 제목) 순서: 요약(3줄 이내) / 작업 결과 / 단계별 결과 / 작업 환경 / 관리자 확인 / 특이사항·다음 할 일.
해당 기록이 없는 목차는 "기록 없음"이라고 한 줄만 쓴다.
{GLOSSARY}"""


# ------------------------------------------------------------ 기록 → 글 (/report 와 run_detail·day_summary 가 같이 씀)
PHOTO_KINDS = ("before", "annotated", "depth", "path", "after")
KIND_NAMES = {"before": "작업 전", "after": "작업 후", "annotated": "검출 표시", "depth": "깊이", "path": "작업 경로"}


def _st(stage) -> str:
    return f"{stage}({STAGE_NAMES[stage]})" if stage in STAGE_NAMES else (stage or "-")


def _hm(t) -> str:
    return t[11:19] if t else "-"


def _run_lines(r: dict, detail: bool, avg: dict) -> list[str]:
    rid = r["run_id"]
    out = [f"[작업 {rid}] 칸 {r['cell_id'] or '-'} · 시작 {r['started_at'][:19]} · 끝 {(r['ended_at'] or '-')[:19]}"
           f" · 결과 {r['result']} · 출처 {r['source']}" + (f" · 시나리오 {r['scenario']}" if r["scenario"] else "")]
    p = db.run_progress(rid, avg)
    if p:
        tp = f", 예상 시간 기준 {p['time_pct']}%" if p["time_pct"] is not None else ""
        out.append(f"  진행률: 합격 단계 {p['stages_passed']}/{p['stages_total']}, 재작업 {p['rework_count']}회{tp}")
        for s in p["stages"]:
            fc = "-" if s["found_count"] is None else f"{s['found_count']}개"
            out.append(f"  단계 {_st(s['stage'])}: 결함 {fc}, {s['attempts']}회 작업, 상태 {s['state']}")
    if detail:
        for s in db.query_steps(run_id=rid):
            bits = [f"  #{s['seq']} {_hm(s['t'])} {s['node']}"]
            if s["stage"]:
                bits.append(_st(s["stage"]) + (f" {s['attempt']}회차" if s["attempt"] else ""))
            if s["decision"]:
                bits.append(f"→ {s['decision']}")
            if s["tool"] or s["path_type"]:
                bits.append(f"(도구 {s['tool'] or '-'}, 경로 {s['path_type'] or '-'})")
            if s["found_counts"]:
                bits.append("결함 수 " + ", ".join(f"{_st(k)} {'-' if v is None else v}"
                                                for k, v in s["found_counts"].items()))
            if s["confidence"] is not None:
                bits.append(f"신뢰도 {s['confidence']:.2f}")
            if s["reason"]:
                bits.append(f"이유: {s['reason']}")
            out.append(" ".join(bits))
    for i in db.query_results(run_id=rid):
        left = "-" if i["left_pct"] is None else f"{i['left_pct']:.0f}%"
        out.append(f"  검사 {_hm(i['t'])} {_st(i['stage'])} {i['attempt']}회차: {i['defect_type'] or '공정'}"
                   f" {i['found_count']}개 중 {i['left_count']}개 남음({left}), 기준 {i['pass_percentage']}%"
                   f" → {'합격' if i['passed'] else '불합격'}")
    env = db.query_env(run_id=rid)
    if not detail and env:
        out.append(f"  환경 측정 {len(env)}번, 작업 불가 {sum(1 for e in env if not e['ok'])}번")
        env = []
    for e in env:
        sf = f" 표면 {e['surface_temp_c']}℃" if e["surface_temp_c"] is not None else ""
        why = f" ({', '.join(e['reasons'])})" if e["reasons"] else ""
        out.append(f"  환경 {_hm(e['t'])} {_st(e['stage'])} {e['attempt'] or '-'}회차 전: 기온 {e['temp_c']}℃"
                   f" 습도 {e['humidity']}% 이슬점 {e['dew_point']}℃{sf} → {'가능' if e['ok'] else '불가'}{why}")
    if detail:
        ph = db.query_images(rid, kinds=PHOTO_KINDS, last_attempt_only=False)
        if ph:
            out.append("  사진: " + ", ".join(f"#{p['image_id']} {p['stage']}" + (f" {p['attempt']}회차" if p["attempt"] else "")
                                             + f" {KIND_NAMES.get(p['kind'], p['kind'])}" for p in ph[-MAX_ITEMS:]))
    for v in db.list_reviews(status="all", run_id=rid):
        ans = f", 답 {v['answer']}" if v["answer"] else ""
        note = f", 메모 {v['note']}" if v["note"] else ""
        out.append(f"  관리자 확인 #{v['review_id']} {_st(v['stage'])} {v['attempt']}회차: 이유 {v['reason']}"
                   f", 상태 {v['status']}{ans}{note}")
    return out


def _summary_lines(runs: list[dict]) -> list[str]:
    res = Counter(r["result"] for r in runs)
    out = [f"작업 {len(runs)}개 (run_id {runs[0]['run_id']}~{runs[-1]['run_id']}): "
           + ", ".join(f"{k} {n}" for k, n in res.most_common())]
    ins = [i for r in runs for i in db.query_results(run_id=r["run_id"])]
    by: dict = {}
    for i in ins:
        b = by.setdefault(i["stage"], [0, 0, 0])
        b[0] += 1
        b[1] += i["passed"]
        b[2] += i["attempt"] > 1
    for st in sorted(by):
        n, ok, rw = by[st]
        out.append(f"단계 {_st(st)}: 검사 {n}번, 합격 {ok}번, 재작업 검사 {rw}번")
    env = [e for r in runs for e in db.query_env(run_id=r["run_id"])]
    if env:
        bad = Counter(x.split()[0] for e in env if not e["ok"] for x in (e["reasons"] or ["이유 없음"]))   # 기온/습도/표면
        out.append(f"환경 측정 {len(env)}번 중 작업 불가 {sum(1 for e in env if not e['ok'])}번"
                   + (" (" + ", ".join(f"{k} 기준 밖 {n}번" for k, n in bad.most_common()) + ")" if bad else ""))
    rv = [v for r in runs for v in db.list_reviews(status="all", run_id=r["run_id"])]
    if rv:
        out.append(f"관리자 확인 {len(rv)}건: " + ", ".join(
            f"{k} {n}" for k, n in Counter(v["answer"] or "답 대기" for v in rv).most_common()))
    return out


def build_facts(runs: list[dict]) -> str:
    if not runs:
        return "기록 없음"
    detail = len(runs) <= DETAIL_RUNS
    avgs: dict = {}
    lines = ["# 전체 요약", *_summary_lines(runs), "", "# 작업별 기록"]
    if not detail:
        lines.append(f"(작업이 {len(runs)}개라 판단 기록은 뺐다. 자세히 보려면 run_id 를 지정)")
    for r in runs:
        if r["source"] not in avgs:
            avgs[r["source"]] = db.work_averages(r["source"])
        lines += _run_lines(r, detail, avgs[r["source"]])
    return "\n".join(lines)


# ------------------------------------------------------------ Gemini 가 부를 수 있는 조회 함수
# 설명(description)은 Gemini 가 어떤 함수를 고를지 정하는 데 쓴다. 함수를 늘리면 TOOLS 와 _RUN 에 같이 추가.
_D = {"type": "string", "description": "YYYY-MM-DD"}
_STAGE = {"type": "string", "enum": list(STAGE_NAMES)}
TOOLS = [
    {"name": "current_status",
     "description": "지금 상태: 진행 중인 작업과 칸, 지금 하는 단계·판단, 진행률, 최근 환경 측정, "
                    "답을 기다리는 관리자 확인 수, 로봇 연결 상태와 모터 온도·부하"},
    {"name": "find_runs",
     "description": "작업(칸) 목록 찾기. 날짜·기간·칸·결과로 거른다. 작업 번호(run_id)를 모를 때 먼저 부른다",
     "parameters": {"type": "object", "properties": {
         "date": _D, "date_from": _D, "date_to": _D,
         "cell_id": {"type": "string", "description": "칸 이름, 예: S-c40-r03"},
         "result": {"type": "string", "enum": list(db.OPEN_RESULTS + db.END_RESULTS) + [db.RESULT_CUT]}}}},
    {"name": "run_detail",
     "description": "작업 하나의 전체 기록: 판단 기록(무엇을 왜 했는지), 단계별 진행, 검사, 환경 측정, 관리자 확인. "
                    "'왜' 질문에 쓴다",
     "parameters": {"type": "object", "properties": {"run_id": {"type": "integer"}}, "required": ["run_id"]}},
    {"name": "day_summary",
     "description": "하루 작업 요약: 작업 수와 결과, 단계별 검사·합격·재작업 수, 환경 불가 횟수, 관리자 확인",
     "parameters": {"type": "object", "properties": {"date": _D}, "required": ["date"]}},
    {"name": "inspections",
     "description": "검사 결과 목록과 합격 수. 날짜·작업·칸·단계·합격 여부로 거른다",
     "parameters": {"type": "object", "properties": {
         "date": _D, "run_id": {"type": "integer"}, "cell_id": {"type": "string"}, "stage": _STAGE,
         "passed": {"type": "boolean"}}}},
    {"name": "env_readings",
     "description": "환경 측정(기온·습도·이슬점·표면 온도) 기록과 작업 불가 횟수·이유. 날짜·기간·작업으로 거른다",
     "parameters": {"type": "object", "properties": {
         "date": _D, "date_from": _D, "date_to": _D, "run_id": {"type": "integer"}}}},
    {"name": "photos",
     "description": "작업 하나의 사진 목록 (작업 전·작업 후 등, 단계·회차별). DB 에 저장된 사진 번호와 파일 경로를 준다. "
                    "사진·전후 비교를 묻거나 답의 근거 사진을 보여 줄 때 부른다. 부른 사진은 화면에 함께 뜬다",
     "parameters": {"type": "object", "properties": {
         "run_id": {"type": "integer"}, "stage": {"type": "string", "enum": [db.SCAN_STAGE, *STAGE_NAMES]},
         "kind": {"type": "string", "enum": list(PHOTO_KINDS)},
         "attempt": {"type": "integer", "description": "회차. 없으면 전후 비교용(첫 회차 전, 마지막 회차 후)"}},
         "required": ["run_id"]}},
    {"name": "reviews",
     "description": "관리자 확인 요청 목록 (멈춘 단계, 이유, 상태, 관리자 답)",
     "parameters": {"type": "object", "properties": {
         "status": {"type": "string", "enum": ["waiting", "answered", "done", "all"]},
         "run_id": {"type": "integer"}}}},
]


def _int(v):
    return None if v is None else int(v)


def _in_range(t: str, f, to) -> bool:
    d = t[:10]
    return (not f or d >= f) and (not to or d <= to)


def t_current_status() -> dict:
    return monitor.status()


def t_find_runs(date=None, date_from=None, date_to=None, cell_id=None, result=None) -> dict:
    runs = [r for r in db.list_runs(date=date, cell_id=cell_id)
            if _in_range(r["started_at"], date_from, date_to) and (not result or r["result"] == result)]
    items = [{"run_id": r["run_id"], "cell_id": r["cell_id"], "started_at": r["started_at"][:19],
              "ended_at": (r["ended_at"] or "")[:19] or None, "result": r["result"]} for r in runs[-MAX_ITEMS:]]
    return {"count": len(runs), "shown": len(items), "runs": items}


def t_run_detail(run_id) -> dict:
    r = db.get_run(int(run_id))
    if r is None:
        return {"error": f"작업 {run_id} 없음"}
    return {"text": "\n".join(_run_lines(r, True, db.work_averages(r["source"])))}


def t_day_summary(date) -> dict:
    runs = db.list_runs(date=date)[-MAX_RUNS:]
    return {"text": build_facts(runs) if runs else f"{date} 작업 기록 없음"}


def t_inspections(date=None, run_id=None, cell_id=None, stage=None, passed=None) -> dict:
    rows = db.query_results(date=date, run_id=_int(run_id), cell_id=cell_id, stage=stage, passed=passed)
    items = [{"run_id": i["run_id"], "cell_id": i["cell_id"], "t": i["t"][:19], "stage": _st(i["stage"]),
              "attempt": i["attempt"], "defect_type": i["defect_type"], "found_count": i["found_count"],
              "left_count": i["left_count"], "left_pct": i["left_pct"], "pass_percentage": i["pass_percentage"],
              "detail": i["detail"],
              "passed": bool(i["passed"])} for i in rows[-MAX_ITEMS:]]
    return {"count": len(rows), "passed": sum(i["passed"] for i in rows), "shown": len(items), "items": items}


def t_env_readings(date=None, date_from=None, date_to=None, run_id=None) -> dict:
    rows = db.query_env(date=date, date_from=date_from, date_to=date_to, run_id=_int(run_id))
    if not rows:
        return {"count": 0}
    bad = [e for e in rows if not e["ok"]]
    why = Counter(x.split()[0] for e in bad for x in (e["reasons"] or ["이유 없음"]))
    return {
        "count": len(rows), "not_ok": len(bad),
        "not_ok_by_item": {f"{k} 기준 밖": n for k, n in why.items()},          # 기온/습도/표면
        "temp_c": [min(e["temp_c"] for e in rows), max(e["temp_c"] for e in rows)],
        "humidity": [min(e["humidity"] for e in rows), max(e["humidity"] for e in rows)],
        "not_ok_samples": [{"t": e["t"][:19], "run_id": e["run_id"], "stage": e["stage"], "temp_c": e["temp_c"],
                            "humidity": e["humidity"], "dew_point": e["dew_point"], "reasons": e["reasons"]}
                           for e in bad[-20:]],
    }


def t_reviews(status="all", run_id=None) -> dict:
    rows = db.list_reviews(status=status or "all", run_id=_int(run_id))
    keep = ("review_id", "run_id", "cell_id", "stage", "attempt", "found_count", "left_count", "left_pct",
            "pass_percentage", "reason", "status", "answer", "note", "requested_at", "answered_at")   # answered_by(이름)는 뺀다
    return {"count": len(rows), "items": [{k: v[k] for k in keep} for v in rows[-MAX_ITEMS:]]}


def _photo_item(r: dict) -> dict:
    """사진 한 장: 모델과 화면에 같이 주는 모양. url 은 화면이 띄울 주소(백엔드 기준), path 는 DB 에 적힌 경로."""
    return {"image_id": r["image_id"], "run_id": r["run_id"], "stage": r["stage"],
            "stage_name": STAGE_NAMES.get(r["stage"], "환경인식" if r["stage"] == db.SCAN_STAGE else r["stage"]),
            "kind": r["kind"], "kind_name": KIND_NAMES.get(r["kind"], r["kind"]), "attempt": r["attempt"],
            "taken_at": (r["taken_at"] or "")[:19], "path": r.get("path") or r.get("src"),
            "url": r.get("src") or f"/images/{r['image_id']}"}


def find_photos(run_id: int, stage=None, kind=None, attempt=None) -> list[dict]:
    """DB 에서 사진 찾기. 회차를 안 주면 전후 비교용(첫 회차 전·마지막 회차 후, 단계마다)만."""
    kinds = (kind,) if kind else (PHOTO_KINDS if attempt is not None else ("before", "after"))
    rows = db.query_images(int(run_id), stage=stage, kinds=kinds, last_attempt_only=attempt is None and not kind)
    if attempt is not None:
        rows = [r for r in rows if r["attempt"] == int(attempt)]
    return [_photo_item(r) for r in rows]


def t_photos(run_id, stage=None, kind=None, attempt=None) -> dict:
    if db.get_run(int(run_id)) is None:
        return {"error": f"작업 {run_id} 없음"}
    items = find_photos(run_id, stage, kind, attempt)
    return {"count": len(items), "photos": [{k: v for k, v in p.items() if k != "url"} for p in items[:MAX_ITEMS]]}


def collect_evidence(calls: list) -> list[dict]:
    """답의 근거 사진. 모델이 photos 로 고른 사진이 있으면 그것, 없으면 모델이 조회한 작업(·단계)의 전후 사진."""
    out: dict = {}

    def add(items):
        for p in items:
            if len(out) < MAX_EVIDENCE:
                out.setdefault(p["image_id"], p)

    picked = [c for c in calls if c["name"] == "photos" and c["args"].get("run_id") is not None]
    for c in picked:
        a = c["args"]
        try:
            add(find_photos(a["run_id"], a.get("stage"), a.get("kind"), a.get("attempt")))
        except (TypeError, ValueError):
            pass
    if out:
        return list(out.values())
    for c in calls:                                   # 모델이 사진을 안 골랐으면: 들여다본 작업의 전후 사진
        a = c["args"]
        if c["name"] in ("run_detail", "inspections", "env_readings", "reviews") and a.get("run_id") is not None:
            try:
                add(find_photos(a["run_id"], a.get("stage") if c["name"] == "inspections" else None))
            except (TypeError, ValueError):
                pass
    return list(out.values())


_RUN = {"current_status": t_current_status, "find_runs": t_find_runs, "run_detail": t_run_detail,
        "day_summary": t_day_summary, "inspections": t_inspections, "env_readings": t_env_readings,
        "reviews": t_reviews, "photos": t_photos}
_ARGS = {t["name"]: set(t.get("parameters", {}).get("properties", {})) for t in TOOLS}


def run_tool(name: str, args: dict) -> dict:
    if name not in _RUN:
        return {"error": f"없는 함수 {name}"}
    return _RUN[name](**{k: v for k, v in args.items() if k in _ARGS[name]})   # 모르는 인자는 버린다


def status_text() -> str:
    """키가 없을 때 대신 보여 줄 지금 상태 한 줄."""
    s = monitor.status()
    run, step, prog = s["run"], s["current_step"], s["progress"]
    out = []
    if run:
        out.append(f"작업 {run['run_id']}번 (칸 {run.get('cell_id') or '-'}) {run['result']}")
        if step:
            out.append(f"지금 {step['node']} {step.get('stage') or ''} {step.get('attempt') or ''}".rstrip()
                       + ("회차" if step.get("attempt") else ""))
        if prog:
            out.append(f"합격 단계 {prog['stages_passed']}/{prog['stages_total']}, 재작업 {prog['rework_count']}회")
    else:
        out.append("진행 중인 작업 없음")
    out.append(f"관리자 확인 대기 {s['waiting_reviews']}건")
    out.append(f"로봇 연결 {s['link_status']}")
    return " · ".join(out)


# ------------------------------------------------------------ 창구
class Turn(BaseModel):
    role: Literal["user", "assistant"]
    text: str = Field(max_length=4000, validation_alias=AliasChoices("text", "content"))   # React 대시보드는 content 로 보냄


class QaIn(BaseModel):
    question: str = Field(min_length=1, max_length=500)
    history: list[Turn] = Field(default_factory=list, max_length=20)   # 앞선 대화 (화면이 들고 있다가 보냄)
    review_id: int | None = None   # 알림함 "질문하기": 이 확인 요청에 대한 질문이면 그 요청의 기록만 붙여 짧게 답한다


class ReportIn(BaseModel):
    run_id: int | None = None
    cell_id: str | None = None
    date: str | None = Field(None, pattern=DATE)   # 없으면 가장 최근 작업이 있던 날


REVIEW_SYSTEM = """너는 선박 표면처리 로봇 관제 시스템의 도우미다. 관리자가 로봇의 '확인 요청' 하나에 대해 묻는다.
[기록]에는 '확인 요청 내용', DB 에 저장된 '이 단계의 회차별 검사 기록', '이 단계의 회차별 작업 기록'(작업판단·환경검사·작업: 공구, 경로, 순서, 이유)이 있다.
"어떻게 작업했나" 같은 질문은 작업 기록(공구·경로·대상)으로 답하고, "왜 불합격인가" 같은 질문은 검사 기록 숫자로 답한다.
규칙:
1. 질문에 직접 답한다. 근거와 기준은 DB 검사 기록의 숫자다.
2. 확인 요청에 적힌 값은 DB 기록이 아니다. 둘을 섞어 쓰지 말고, 요청 값을 "기록에 따르면"이라고 하지 않는다. [주의] 줄이 있으면 두 값이 다르다는 뜻이므로(서버가 답 끝에 따로 안내를 붙인다) 답은 DB 기록을 기준으로 한다.
3. 한국어로 3문장 이내. 작업 전체 요약, 다른 단계 이야기, 추천 조치 나열은 하지 않는다.
4. 숫자는 기록에 있는 그대로 쓴다. 기록에 없는 내용은 "기록에 없습니다"라고 한다.
5. 재작업·통과·중단을 대신 정하지 않는다. 판단에 도움이 되는 근거만 알려 준다.
6. 로봇을 움직이거나 기록을 바꾸라는 요청에는 "Q&A 는 기록 조회만 합니다"라고 답한다."""


def review_context(review_id: int) -> tuple[str, str | None] | None:
    """확인 요청 하나와, 그 칸·그 단계의 회차별 검사 기록을 글로 만든다. (글, 요청과 DB 가 다를 때의 안내 문장).
    없는 요청이면 None."""
    rv = db.get_review(review_id)
    if rv is None:
        return None
    run = db.get_run(rv["run_id"]) or {}
    lines = [f"확인 요청 {review_id}번: 작업 {rv['run_id']}, 칸 {rv.get('cell_id') or run.get('cell_id') or '-'}, "
             f"단계 {_st(rv['stage'])}, {rv['attempt']}회 작업 뒤 멈춤",
             f"멈춘 이유: {rv.get('reason') or '-'}"]
    if rv.get("found_count") is not None or rv.get("left_count") is not None:
        pct = f" ({rv['left_pct']:.1f}%)" if rv.get("left_pct") is not None else ""
        lines.append(f"확인 요청에 적힌 값: 처음 {rv.get('found_count', '-')} → 남음 {rv.get('left_count', '-')}{pct}, "
                     f"합격 기준 {rv.get('pass_percentage', '-')}% 이하")
    rows = sorted(db.query_results(run_id=rv["run_id"], stage=rv["stage"]), key=lambda r: r["attempt"])
    lines.append("DB 에 저장된 이 단계의 회차별 검사 기록:" if rows else "DB 에 저장된 이 단계의 검사 기록: 없음")
    for r in rows:
        pct = f"{r['left_pct']:.1f}%" if r.get("left_pct") is not None else "-"
        lines.append(f"- {r['attempt']}회차: 처음 {r.get('found_count', '-')} → 남음 {r.get('left_count', '-')} ({pct}), "
                     f"기준 {r.get('pass_percentage', '-')}% 이하 → {'합격' if r['passed'] else '불합격'}")
    # 이 단계의 회차별 작업 기록 ("어떻게 작업했나"의 근거)
    steps = [x for x in db.query_steps(run_id=rv["run_id"], stage=rv["stage"]) if x["node"] in ("작업판단", "환경검사", "작업", "관리자확인")]
    lines.append("DB 에 저장된 이 단계의 회차별 작업 기록:" if steps else "DB 에 저장된 이 단계의 작업 기록: 없음")
    for x in steps[-40:]:
        bits = [f"- {x['attempt'] or 1}회차 {x['node']}"]
        if x.get("tool"):
            bits.append(f"공구 {x['tool']}")
        if x.get("path_type"):
            bits.append(f"경로 {x['path_type']}")
        if x.get("order_in_stage"):
            bits.append(f"{x['order_in_stage']}번째")
        if x.get("decision"):
            bits.append(f"판단 {x['decision']}")
        if x.get("reason"):
            bits.append(f"내용: {x['reason']}")
        lines.append(", ".join(bits))
    notice = _review_mismatch(rv, rows)
    if notice:
        lines.append(f"[주의] {notice}")
    return "\n".join(lines), notice


def _review_mismatch(rv: dict, rows: list[dict]) -> str | None:
    """확인 요청에 적힌 값과 DB 검사 기록(같은 회차)이 다르면 그 내용을 한 문장으로 돌려준다 (같으면 None)."""
    a = rv["attempt"]
    mine = next((r for r in rows if r["attempt"] == a), None)
    if mine is None:
        have = ", ".join(f"{r['attempt']}회차" for r in rows) or "없음"
        return f"요청은 {a}회 작업 뒤 멈췄다고 하지만 DB 에는 {a}회차 검사 기록이 없습니다 (있는 회차: {have})."
    diffs = []
    if rv.get("found_count") is not None and mine.get("found_count") is not None and rv["found_count"] != mine["found_count"]:
        diffs.append(f"처음 {rv['found_count']} ↔ {mine['found_count']}")
    if rv.get("left_count") is not None and mine.get("left_count") is not None and rv["left_count"] != mine["left_count"]:
        diffs.append(f"남음 {rv['left_count']} ↔ {mine['left_count']}")
    if (rv.get("left_pct") is not None and mine.get("left_pct") is not None
            and abs(rv["left_pct"] - mine["left_pct"]) > 0.1):
        diffs.append(f"남은 비율 {rv['left_pct']:.1f}% ↔ {mine['left_pct']:.1f}%")
    if not diffs:
        return None
    return f"요청에 적힌 값과 DB {a}회차 기록이 다릅니다 (요청 ↔ DB): " + ", ".join(diffs) + "."


@router.post("/qa")
def qa(body: QaIn):
    """작업 기록에 대해 자연어로 묻고 답한다. 조회만 하고 로봇에는 아무것도 보내지 않는다."""
    if body.review_id is not None:        # 알림함 질문: 그 요청의 기록만 붙여 조회 없이 한 번에 답한다
        found = review_context(body.review_id)
        ctx, notice = found if found else (None, None)
        if ctx is None:
            return {"question": body.question, "answer": f"{body.review_id}번 확인 요청을 찾지 못했어요.", "used_llm": False,
                    "llm_error": "없는 review_id", "calls": [], "status_text": None}
        prev = "\n".join(f"{'관리자' if t.role == 'user' else '도우미'}: {t.text}" for t in body.history[-6:])
        prompt = f"[기록]\n{ctx}\n\n" + (f"[앞선 대화]\n{prev}\n\n" if prev else "") + f"질문: {body.question}"
        answer = llm.ask(REVIEW_SYSTEM, prompt)
        if answer is not None and notice:      # 다른 점은 모델에 맡기지 않고 서버가 직접 덧붙인다
            answer += f"\n\n⚠ {notice}"
        st = None if answer is not None else status_text()
        rv = db.get_review(body.review_id)
        ev = find_photos(rv["run_id"], rv["stage"], attempt=None)[:MAX_EVIDENCE]
        return {"question": body.question,
                "answer": answer if answer is not None else f"AI 모델({llm.provider_name()})을 못 불러서 답을 만들 수 없어요 ({llm.last_error}). 지금 상태: {st}",
                "used_llm": answer is not None, "llm_error": llm.last_error, "calls": [], "status_text": st,
                "evidence": ev, "image_ids": [str(p["image_id"]) for p in ev]}
    today = Date.today()
    system = QA_SYSTEM.format(today=today.isoformat(), weekday=WEEKDAYS[today.weekday()])
    contents = [{"role": "model" if t.role == "assistant" else "user", "parts": [{"text": t.text}]}
                for t in body.history[-10:]]
    contents.append({"role": "user", "parts": [{"text": body.question}]})
    answer, calls = llm.ask_tools(system, contents, TOOLS, run_tool)
    st = None if answer is not None else status_text()
    ev = collect_evidence(calls) if answer is not None else []
    return {"question": body.question,
            "answer": answer if answer is not None else f"AI 모델({llm.provider_name()})을 못 불러서 답을 만들 수 없어요 ({llm.last_error}). 지금 상태: {st}",
            "used_llm": answer is not None, "llm_error": llm.last_error, "calls": calls, "status_text": st,
            "evidence": ev, "image_ids": [str(p["image_id"]) for p in ev]}


@router.post("/report")
def report(body: ReportIn):
    """하루(또는 칸·작업) 작업 보고서. 마크다운 글."""
    date = body.date
    if body.run_id is None and not body.cell_id and not date:
        rid = db.latest_run_id()
        date = db.get_run(rid)["started_at"][:10] if rid else None
    if body.run_id is not None:
        runs = db.list_runs(run_id=body.run_id)
    else:
        runs = db.list_runs(date=date, cell_id=body.cell_id) if (date or body.cell_id) else []
    runs = runs[-MAX_RUNS:]
    if not runs:
        raise HTTPException(404, "조건에 맞는 작업 기록이 없음")
    facts = build_facts(runs)
    title = f"{date} 작업 보고서" if date and body.run_id is None else f"작업 {runs[0]['run_id']} 보고서"
    text = llm.ask(REPORT_SYSTEM, f"제목: {title}\n\n기록:\n{facts}", temperature=0.3)
    report = text if text is not None else f"# {title}\n\n(AI 모델을 못 불러서 기록만 정리했어요: {llm.last_error})\n\n{facts}"
    return {"title": title, "report": report, "used_llm": text is not None, "llm_error": llm.last_error,
            "run_ids": [r["run_id"] for r in runs], "facts": facts}