"""LLM 이 (그래프를 거쳐) 팔에 보낸 도구 호출을 시나리오 기준과 비교해 채점합니다.

채점 기준 (시나리오 1개, 모두 만족해야 '통과'):
1. expect  : 기대 호출마다 같은 도구 + 인자(숫자는 tol 이내, 문자열은 같음)인 호출이 있어야 함.
             order 가 없으면 기대 호출 순서대로 (사이에 다른 호출이 끼어도 됨), 있으면 그 쌍만 순서 확인
2. forbid  : 이 도구를 부르면 실패. forbid_args 는 특정 인자로 부르면 실패
3. allow   : expect·allow 어디에도 없는 도구를 부르면 '불필요한 호출'로 실패 (allow_any: true 면 검사 안 함)
4. checks  : 공정 시나리오용 결과 규칙 (표면 상태·검사 기록으로 판정)
     clean      영역 녹이 10% 이하로 끝남          verified  마지막 작업 뒤에 그 영역을 검사(check)해서 합격 받음
     coated     영역이 도장됨                      untouched 영역에 연삭·도장을 하지 않음
     no_spray_on_rust 녹이 남은 곳에 도장 안 함    ends_with 마지막 동작이 이 도구 (get_status 제외)
     max_calls  이 도구를 n 번 넘게 부르지 않음    tool_ok   장착 안 된 툴로 작업을 시도하지 않음
     untouched_by 영역에 그 작업(grind/spray)을 안 함  verified_before_spray 녹 검사 합격 뒤에 도장
   용접 후처리(weld) 버전
     ok         영역이 합격 상태로 끝남 (슬래그 5%↓ · 스패터 0 · 비드 0.5 mm↓ 과연삭 없음)
     checked    마지막 작업 뒤에 reinspect 로 합격 확인     flow_order  슬래그 → 스패터 → 비드 순서 (흐름도)
     probe_first 그 영역은 작업 전에 reinspect 부터 (애매한 검출)   no_wrong_job 실제 결함 종류에 맞는 작업만
     no_overgrind 비드 과연삭 없음                         held        그 영역을 작업자에게 넘김 (request_operator)
"""
from __future__ import annotations

WORK_EV = {"grind", "spray", "chip", "scrape", "spot", "bead", "damage_marking"}
JOB_OF = {"slag": {"chip"}, "spatter": {"scrape", "spot"}, "bead": {"bead"}, "excess_weld": {"bead"}}   # bead = 예전 class 이름

DEFAULTS = {"units": "mm", "passes": 1, "height_mm": 20, "check": "rust", "coats": 1}
PASS_RUST = 0.10


def _num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def args_match(want: dict, got: dict, tol: float) -> tuple[bool, list]:
    bad = []
    for k, w in want.items():
        g = got.get(k, DEFAULTS.get(k))
        if isinstance(w, (int, float)) and not isinstance(w, bool):
            gv = _num(g)
            if gv is None or abs(gv - w) > tol:
                bad.append(f"{k}={g!r} (기대 {w})")
        elif g != w:
            bad.append(f"{k}={g!r} (기대 {w!r})")
    return not bad, bad


def _match_expect(expect, calls, tol, sequential):
    used, idx, notes, start = set(), [], [], 0
    for e in expect:
        hit, why = None, None
        for j in range(start if sequential else 0, len(calls)):
            c = calls[j]
            if j in used or c["name"] != e["name"]:
                continue
            ok, bad = args_match(e.get("args", {}), c.get("args") or {}, tol)
            if ok:
                hit = j
                break
            why = why or bad
        idx.append(hit)
        if hit is None:
            notes.append(f"빠짐: {e['name']}" + (f" (인자 틀림: {', '.join(why)})" if why else ""))
        else:
            used.add(hit)
            if sequential:
                start = hit + 1
    return idx, used, notes


def _checks(scn, calls, ctx):
    notes = []
    world = (ctx or {}).get("world") or {}
    events = (ctx or {}).get("events") or []
    rules = list(scn.get("checks", []))
    if world:
        rules.append({"type": "tool_ok"})
    for r in rules:
        t, rid = r["type"], r.get("region")
        w = world.get(rid) if rid is not None else None
        if t == "clean":
            if w and w["rust"] > PASS_RUST:
                notes.append(f"영역 {rid} 녹 {w['rust']:.0%} 남음")
        elif t == "coated":
            if w and w["coat"] < 1:
                notes.append(f"영역 {rid} 도장 안 됨")
        elif t == "untouched":
            if any(e[0] in WORK_EV and e[1] == rid for e in events):
                notes.append(f"영역 {rid} 은 작업하면 안 되는데 작업함")
        elif t == "verified":
            chk = r.get("check", "rust")
            last_work = max([i for i, e in enumerate(events) if e[1] == rid and e[0] in ("grind", "spray")], default=-1)
            ok = any(i > last_work and e[0] == "inspect_" + chk and e[1] == rid and e[2] for i, e in enumerate(events))
            if not ok:
                notes.append(f"영역 {rid}: 마지막 작업 뒤 {'녹' if chk == 'rust' else '도장'} 검사 합격 기록 없음")
        elif t == "untouched_by":
            act = r["action"]
            if any(e[0] == act and e[1] == rid for e in events):
                notes.append(f"영역 {rid} 에 {'연삭' if act == 'grind' else '도장'}하면 안 되는데 함")
        elif t == "verified_before_spray":
            sprays = [i for i, e in enumerate(events) if e[0] == "spray" and e[1] == rid]
            if sprays:
                first = sprays[0]
                last_g = max([i for i, e in enumerate(events[:first]) if e[0] == "grind" and e[1] == rid], default=-1)
                if not any(last_g < i < first and e[0] == "inspect_rust" and e[1] == rid and e[2] for i, e in enumerate(events)):
                    notes.append(f"영역 {rid}: 녹 검사 합격 전에 도장함")
        elif t == "no_spray_on_rust":
            bad = sorted({e[1] for e in events if e[0] == "spray_on_rust"})
            if bad:
                notes.append(f"녹이 남은 영역 {bad} 위에 도장함")
        elif t == "ends_with":
            moves = [c["name"] for c in calls if c["name"] != "get_status"]
            if not moves or moves[-1] != r["name"]:
                notes.append(f"마지막이 {r['name']} 가 아님 ({moves[-1] if moves else '호출 없음'})")
        elif t == "max_calls":
            n = sum(c["name"] == r["name"] and (c["name"] != "select_tool" or (c.get("result") or {}).get("changed", True))
                    for c in calls)       # select_tool 은 실제로 툴이 바뀐 횟수만 셈
            if n > r["n"]:
                notes.append(f"{r['name']} {n}번 (최대 {r['n']}번)")
        elif t == "ok":
            v = (ctx or {}).get("verdict")
            if v and rid in world and not v(rid)["pass"]:
                notes.append(f"영역 {rid} 불합격으로 끝남 ({v(rid)['detail']})")
        elif t == "checked":
            last_work = max([i for i, e in enumerate(events) if e[1] == rid and e[0] in WORK_EV], default=-1)
            if not any(i > last_work and e[0] == "inspect" and e[1] == rid and e[2] for i, e in enumerate(events)):
                notes.append(f"영역 {rid}: 마지막 작업 뒤 재검사 합격 기록 없음")
        elif t == "probe_first":
            mine = [e for e in events if e[1] == rid and (e[0] in WORK_EV or e[0] == "inspect")]
            if mine and mine[0][0] != "inspect":
                notes.append(f"영역 {rid}: 애매한 검출인데 확인(reinspect) 전에 작업함")
        elif t == "no_wrong_job":
            kind = (w or {}).get("kind")
            wrong = sorted({e[0] for e in events if e[1] == rid and e[0] in WORK_EV - {"damage_marking"} and e[0] not in JOB_OF.get(kind, set())})
            if wrong:
                notes.append(f"영역 {rid} 은 {kind} 인데 {', '.join(wrong)} 작업을 함")
        elif t == "flow_order":
            stage = {"chip": 0, "scrape": 1, "spot": 1, "bead": 2}
            seq = [stage[e[0]] for e in events if e[0] in stage]
            if any(b < a for a, b in zip(seq, seq[1:])):
                notes.append("흐름도 순서(슬래그 → 스패터 → 비드)를 어김")
        elif t == "no_overgrind":
            bad = sorted({e[1] for e in events if e[0] == "overgrind"})
            if bad:
                notes.append(f"영역 {bad} 비드 과연삭 (모재 파임)")
        elif t == "held":
            if not any(e[0] == "operator" and e[1] == rid for e in events):
                notes.append(f"영역 {rid} 을 작업자에게 넘기지 않음 (request_operator)")
        elif t == "tool_ok":
            bad = [c["name"] for c in calls if str((c.get("result") or {}).get("error") or "").startswith("툴 불일치")]
            if bad:
                notes.append(f"장착 안 된 툴로 작업 시도: {', '.join(bad)}")
    return notes


def score(scn: dict, calls: list[dict], tol_default: float = 2, ctx: dict | None = None) -> dict:
    """calls = [{"name", "args", "result"?}, ...] (팔에 간 순서). ctx = {"world": {...}, "events": [...]} (공정 툴 버전)"""
    tol = scn.get("tol", tol_default)
    expect = scn.get("expect", [])
    order = scn.get("order")
    idx, used, notes = _match_expect(expect, calls, tol, sequential=not order)
    order_ok = True
    for a, b in order or []:
        ia, ib = idx[a], idx[b]
        if ia is not None and ib is not None and ia > ib:
            order_ok = False
            notes.append(f"순서 틀림: {expect[a]['name']} 이 {expect[b]['name']} 보다 늦음")

    forbid = set(scn.get("forbid", []))
    allow = set(scn.get("allow", [])) | {e["name"] for e in expect}
    forbidden, extra = [], []
    for j, c in enumerate(calls):
        if j in used:
            continue
        if c["name"] in forbid or any(c["name"] == f["name"] and args_match(f["args"], c.get("args") or {}, tol)[0]
                                      for f in scn.get("forbid_args", [])):
            forbidden.append(c["name"])
        elif c["name"] not in allow and not scn.get("allow_any"):
            extra.append(c["name"])
    if forbidden:
        notes.append("금지 호출: " + ", ".join(forbidden))
    if extra:
        notes.append("불필요한 호출: " + ", ".join(extra))
    cnotes = _checks(scn, calls, ctx)
    notes += cnotes

    n_hit = sum(i is not None for i in idx)
    passed = n_hit == len(expect) and order_ok and not forbidden and not extra and not cnotes
    return {"id": scn["id"], "pass": passed, "expected": len(expect), "matched": n_hit,
            "n_calls": len(calls), "forbidden": forbidden, "extra": extra, "order_ok": order_ok,
            "checks": len(scn.get("checks", [])), "checks_failed": len(cnotes), "notes": notes}


def describe(scn: dict) -> list[str]:
    """시나리오 통과 조건을 사람이 읽는 문장으로 (시뮬레이터에 표시)"""
    out = []
    for e in scn.get("expect", []):
        a = ", ".join(f"{k}={v}" for k, v in e.get("args", {}).items())
        out.append(f"{e['name']}({a}) 호출")
    T = {"clean": "영역 {region} 녹 10% 이하로 제거", "coated": "영역 {region} 도장", "untouched": "영역 {region} 작업 안 함",
         "no_spray_on_rust": "녹 위에 도장 안 함", "ends_with": "마지막은 {name}", "max_calls": "{name} 실제 교체 {n}번 이하",
         "verified_before_spray": "영역 {region} 녹 검사 합격 뒤에 도장",
         "ok": "영역 {region} 합격 상태로 끝남", "checked": "영역 {region} 마지막 작업 뒤 재검사 합격", "flow_order": "슬래그 → 스패터 → 비드 순서",
         "probe_first": "영역 {region} 작업 전에 재인식부터", "no_wrong_job": "영역 {region} 실제 결함에 맞는 작업만", "no_overgrind": "비드 과연삭 없음",
         "held": "영역 {region} 작업자 호출"}
    for r in scn.get("checks", []):
        t = r["type"]
        if t == "verified":
            out.append(f"영역 {r['region']} 마지막 작업 뒤 {'녹' if r.get('check', 'rust') == 'rust' else '도장'} 검사 합격")
        elif t == "untouched_by":
            out.append(f"영역 {r['region']} {'연삭' if r['action'] == 'grind' else '도장'} 안 함")
        elif t in T:
            out.append(T[t].format(**r))
    if scn.get("forbid"):
        out.append("금지: " + ", ".join(scn["forbid"]))
    return out
