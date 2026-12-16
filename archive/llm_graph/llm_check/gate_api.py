"""시뮬레이터에서 부르는 API (sim_server.py 가 /api/gate/... · /api/mytool/... 을 여기로 넘김).

/api/gate/run     POST {graph | code+name, models, repeat, all}  → 필수 시험을 뒤에서 시작, {id}
/api/gate/status  GET  ?id=                                     → 진행 줄, 끝났으면 결과 요약
/api/gate/board   GET                                           → 성적표 HTML (브라우저가 새 탭으로 엶)
/api/mytool/list  GET                                           → 내 도구(user_tools.py 의 @tool 함수)마다 이름·줄·코드
/api/mytool/get   GET  ?name=                                   → 한 도구 코드
/api/mytool/save  POST {name, code}                             → 그 도구만 바꿔 저장 (name 이 없으면 맨 끝에 새로 추가)
/api/mytool/del   POST {name}                                   → 그 도구만 지움
저장·삭제 전에 예전 user_tools.py 를 llm_check/.user_tools_backup/ 에 남깁니다.
"""
from __future__ import annotations
import ast, datetime, os, shutil, sys, threading, time, uuid
from types import SimpleNamespace

HERE = os.path.dirname(os.path.abspath(__file__))
for p in (HERE, os.path.dirname(HERE)):
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../..", "backend", "supervisor", "nodes", "control", "robot"))   # 로봇 구동·연결 코드 (control 노드 안)
    if p not in sys.path:
        sys.path.insert(0, p)

import custom_tools

BACKUP = os.path.join(HERE, ".user_tools_backup")


# ------------------------------------------------------------------ 내 도구 하나씩
def _read():
    return open(custom_tools.USER_FILE, encoding="utf-8").read() if os.path.exists(custom_tools.USER_FILE) else ""


def _segments(code: str):
    """@tool 이 붙은 맨 바깥 함수마다 (이름, 시작 줄, 끝 줄) — 줄 번호는 1부터, 끝 줄 포함. 위의 주석 줄도 그 도구에 붙임"""
    tree = ast.parse(code)
    lines = code.splitlines()
    out = []
    for n in tree.body:
        if isinstance(n, ast.FunctionDef) and any(
                (isinstance(d, ast.Call) and getattr(d.func, "id", None) == "tool") or getattr(d, "id", None) == "tool" for d in n.decorator_list):
            start = min([d.lineno for d in n.decorator_list] + [n.lineno])
            while start > 1 and lines[start - 2].lstrip().startswith("#") and (not out or start - 1 > out[-1][2]):
                start -= 1                        # 바로 위 주석은 이 도구 설명
            out.append((n.name, start, n.end_lineno))
    return out


def _backup():
    if os.path.exists(custom_tools.USER_FILE):
        os.makedirs(BACKUP, exist_ok=True)
        shutil.copy(custom_tools.USER_FILE, os.path.join(BACKUP, datetime.datetime.now().strftime("user_tools_%m%d_%H%M%S.py")))


def _write(code: str):
    try:
        names = list(custom_tools.load(code))
    except custom_tools.ToolCodeError as e:
        return {"ok": False, "error": str(e), "line": e.line}
    _backup()
    with open(custom_tools.USER_FILE, "w", encoding="utf-8") as f:
        f.write(code.rstrip() + "\n")
    return {"ok": True, "names": names}


def mytool_list():
    code = _read()
    try:
        segs = _segments(code)
    except SyntaxError as e:
        return {"ok": False, "error": f"user_tools.py 문법 오류 ({e.lineno}번째 줄): {e.msg}", "tools": []}
    lines = code.splitlines()
    return {"ok": True, "path": custom_tools.USER_FILE,
            "tools": [{"name": n, "line": a, "code": "\n".join(lines[a - 1:b])} for n, a, b in segs]}


def mytool_get(name):
    t = next((t for t in mytool_list().get("tools", []) if t["name"] == name), None)
    return {"ok": True, **t} if t else {"ok": False, "error": f"{name} 도구가 없어요"}


def mytool_save(body):
    """name 도구 자리를 code 로 바꿈. name 이 비었거나 없는 도구면 맨 끝에 붙임. code 안의 함수 이름이 바뀌어도 됨"""
    name, new = (body.get("name") or "").strip(), (body.get("code") or "").strip("\n")
    if "@tool" not in new or "def " not in new:
        return {"ok": False, "error": "@tool(...) 과 def 함수가 있어야 도구가 돼요"}
    code = _read()
    lines = code.splitlines()
    try:
        seg = next((s for s in _segments(code) if s[0] == name), None) if name else None
    except SyntaxError as e:
        return {"ok": False, "error": f"user_tools.py 다른 곳에 문법 오류가 있어요 ({e.lineno}번째 줄). '+ 새 도구 만들기'에서 파일 전체를 고쳐 주세요."}
    if seg:
        full = "\n".join(lines[:seg[1] - 1] + new.splitlines() + lines[seg[2]:])
        off = seg[1] - 1
    else:
        full = code.rstrip() + "\n\n\n" + new
        off = len(code.rstrip().splitlines()) + 3 if code.strip() else 0
    r = _write(full)
    if not r["ok"] and r.get("line"):
        r["line_in_tool"] = r["line"] - off if r["line"] > off else None
    return r


def mytool_del(body):
    name = (body.get("name") or "").strip()
    code = _read()
    seg = next((s for s in _segments(code) if s[0] == name), None)
    if not seg:
        return {"ok": False, "error": f"{name} 도구가 없어요"}
    lines = code.splitlines()
    rest = lines[:seg[1] - 1] + lines[seg[2]:]
    full = "\n".join(rest)
    while "\n\n\n\n" in full:
        full = full.replace("\n\n\n\n", "\n\n\n")
    r = _write(full)
    if r["ok"]:
        r["deleted"] = name
    return r


# ------------------------------------------------------------------ 필수 시험
JOBS: dict[str, dict] = {}
LOCK = threading.Lock()


def gate_run(body):
    import gate, playground as pg
    with LOCK:
        busy = next((j for j in JOBS.values() if not j["done"]), None)
        if busy:
            return {"ok": False, "error": "앞 시험이 아직 도는 중이에요", "id": busy["id"]}
    graph = (body.get("graph") or "").strip()
    if body.get("code") is not None:                      # 편집기 코드 → my_graphs 에 저장하고 그 이름으로 시험
        name = (body.get("name") or "").strip()
        r = pg.graph_save({"name": name, "code": body["code"], "overwrite": True})
        if not r.get("ok"):
            return r
        graph = r["name"]
    graph = graph or "흐름도"
    models = body.get("models") or ["mock"]
    args = SimpleNamespace(all=bool(body.get("all")), only=body.get("only"), repeat=max(1, int(body.get("repeat") or 1)),
                           think=body.get("think", "off"), ollama_url=pg.OLLAMA, max_steps=80, force=bool(body.get("force")))
    spec, scns, _ = gate.suite(args.all, args.only)
    jid = uuid.uuid4().hex[:8]
    job = {"id": jid, "graph": graph, "models": models, "repeat": args.repeat, "lines": [], "done": False, "recs": [], "error": None,
           "total": len(scns) * args.repeat * len(models), "step": 0, "t0": time.time()}
    JOBS[jid] = job

    def log(msg):
        job["lines"].append(msg)
        job["lines"] = job["lines"][-200:]
        s = msg.strip()
        if s[:1] == "W" and (" 통과 " in s or " 실패 " in s):
            job["step"] += 1

    def work():
        try:
            store = gate.Store(os.path.join(os.path.dirname(HERE), "gate"))
            job["recs"] = gate.run_gate(graph, models, args, store, log=log)
            gate.write_board(store)
            if not job["recs"]:
                job["note"] = "같은 코드·모델로 이미 시험한 결과가 있어서 다시 돌리지 않았어요 (성적표에 있어요)"
        except Exception as e:
            job["error"] = f"{type(e).__name__}: {e}"
        job["done"] = True
        job["elapsed"] = round(time.time() - job["t0"], 1)
    threading.Thread(target=work, daemon=True).start()
    return {"ok": True, "id": jid, "graph": graph, "total": job["total"]}


def _brief(r):
    failed = [k for k, c in r["scenarios"].items() if c["pass"] < c["n"]]
    return {k: r.get(k) for k in ("graph", "ver", "hash", "model", "repeat", "gate", "must_pass", "must_total", "score", "time_total_s", "time_avg_s", "error")} | {
        "failed": failed, "why": {k: r["scenarios"][k]["notes"][:2] for k in failed}}


def gate_status(jid):
    if not jid:                                  # id 없이 물으면 가장 최근 채점 (페이지를 새로고침해도 이어서 보이게)
        if not JOBS:
            return {"ok": True, "done": True, "id": None}
        jid = max(JOBS.values(), key=lambda j: j["t0"])["id"]
    j = JOBS.get(jid)
    if not j:
        return {"ok": False, "error": "그런 시험이 없어요"}
    return {"ok": True, "id": j["id"], "graph": j["graph"], "models": j["models"], "done": j["done"], "step": j["step"], "total": j["total"], "lines": j["lines"][-6:], "error": j["error"], "note": j.get("note"),
            "elapsed": j.get("elapsed", round(time.time() - j["t0"], 1)), "results": [_brief(r) for r in j["recs"]]}


def gate_board():
    import gate
    store = gate.Store(os.path.join(os.path.dirname(HERE), "gate"))
    path = gate.write_board(store)
    return {"ok": True, "html": open(path, encoding="utf-8").read(), "path": path}


def api(path, method, body, q):
    if path == "/api/gate/run" and method == "POST":
        return gate_run(body)
    if path == "/api/gate/status":
        return gate_status(q.get("id", ""))
    if path == "/api/gate/board":
        return gate_board()
    if path == "/api/mytool/list":
        return mytool_list()
    if path == "/api/mytool/get":
        return mytool_get(q.get("name", ""))
    if path == "/api/mytool/save" and method == "POST":
        return mytool_save(body)
    if path == "/api/mytool/del" and method == "POST":
        return mytool_del(body)
    return {"ok": False, "error": "없는 주소"}
