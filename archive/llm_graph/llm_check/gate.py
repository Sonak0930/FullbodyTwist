"""필수 시나리오 시험 (용접 후처리: 슬래그 → 스패터 → 비드).

그래프 코드 한 버전을 넣으면 scenarios_weld.json 의 필수(must) 시나리오를 전부 돌려서
'필수 전부 통과했나 / 몇 점 / 얼마나 걸렸나' 를 성적표(gate/성적표.html)에 한 줄로 쌓습니다.
같은 코드를 다시 넣으면 (코드 내용이 같으면) 버전 번호가 그대로고, 한 글자라도 바뀌면 v+1.

    # 1) 지금 기본 그래프(흐름도)를 가짜 LLM 으로 (몇 초)
    python llm_check/gate.py

    # 2) 시뮬레이터 '그래프 실험'에서 저장한 내 그래프를 실제 모델로, 3번씩
    python llm_check/gate.py --graph 내그래프 --models qwen3.5:9b --repeat 3

    # 3) 자동 시험: 켜 두면 시뮬레이터 코드 편집기에서 그래프를 저장할 때마다 그 그래프를 바로 시험
    python llm_check/gate.py --watch --models mock qwen3.5:9b

    # 4) 도전 시나리오(must=false)까지 전부 / 성적표만 다시 열기
    python llm_check/gate.py --graph 내그래프 --all
    python llm_check/gate.py --board

--graph 에 쓸 수 있는 것: 흐름도(기본) · my_graphs 이름(시뮬레이터에서 저장한 것) · 파일 경로(.py, build 함수) · 모듈:함수
가짜 LLM: mock = 정답대로 부르는 LLM (그래프가 정답을 막지 않는지), mock-bad = 일부러 실수하는 LLM (그래프가 실수를 막아 주는지)

결과 (so101_control/gate/):
  성적표.html      ← 브라우저로 열기. 코드 버전 × 모델마다 판정·점수·시간, 시나리오별 ✓✗와 이유, 코드 보기·바뀐 줄
  history.jsonl    ← 한 줄 = 한 번 시험 (코드 버전 × 모델)
  code/            ← 시험한 코드 원본 (버전마다)
  runs/<시험 id>/  ← 시나리오별 재생 파일 (시뮬레이터 '궤적 JSON 열기')

내 도구(llm_check/user_tools.py 의 @tool 함수)가 있으면 LLM 에게 같이 주고, 도구 코드도 그 버전의 코드로 기록합니다
(도구만 고쳐도 버전이 올라감). 빼려면 --no-user-tools. 흐름도처럼 단계마다 도구를 골라 주는 그래프는 내 도구를 LLM 에게 주지 않아요.
시뮬레이터 '그래프 실험' 튜토리얼의 '필수 시험 따라하기' 에서 버튼으로도 돌릴 수 있어요 (gate_api.py).
"""
from __future__ import annotations
import argparse, datetime, difflib, hashlib, html, importlib, importlib.util, json, os, sys, time, types, webbrowser
from types import SimpleNamespace

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
for p in (HERE, ROOT):
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../..", "backend", "supervisor", "nodes", "control", "robot"))   # 로봇 구동·연결 코드 (control 노드 안)
    if p not in sys.path:
        sys.path.insert(0, p)

import toolsets
import bench

GRAPH_DIR = os.path.join(HERE, "my_graphs")
BUILTIN_SRC = {"흐름도": ("weld_graphs", "flow"), "flow": ("weld_graphs", "flow")}


# ---------------------------------------------------------------- 그래프 읽기
def _sha(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:8]


def load_graph(spec: str):
    """spec → (이름, build 함수, 코드 원문, 프롬프트 또는 None). 매번 새로 읽음 (watch 에서 저장할 때마다 바뀐 코드)."""
    if spec in BUILTIN_SRC or spec in bench.BUILTIN:
        mod, fn = BUILTIN_SRC.get(spec) or bench.BUILTIN[spec]
        m = importlib.import_module(mod)
        return spec, getattr(m, fn), open(m.__file__, encoding="utf-8").read(), getattr(m, "PROMPT", None)
    path = None
    if spec.endswith(".py") and os.path.exists(spec):
        path = spec
    elif os.path.exists(os.path.join(GRAPH_DIR, spec + ".py")):
        path = os.path.join(GRAPH_DIR, spec + ".py")
    if path:
        name = os.path.splitext(os.path.basename(path))[0]
        src = open(path, encoding="utf-8").read()
        modname = f"gate_graph_{name}_{_sha(src)}"
        mod = types.ModuleType(modname)
        mod.__file__ = path
        sys.modules[modname] = mod            # TypedDict 상태 타입을 LangGraph 가 찾을 수 있게
        exec(compile(src, path, "exec"), mod.__dict__)
        b = mod.__dict__.get("build")
        if not callable(b):
            raise ValueError("build(llm, tools, system_prompt) 함수가 없어요")
        return name, b, src, mod.__dict__.get("PROMPT")
    if ":" in spec:
        mod, fn = spec.split(":")
        m = importlib.import_module(mod)
        return spec, getattr(m, fn), open(m.__file__, encoding="utf-8").read(), getattr(m, "PROMPT", None)
    raise ValueError(f"그래프를 못 찾았어요: {spec} (흐름도 / my_graphs 이름 / 파일.py / 모듈:함수)")


TOOLS_MARK = "# ==== 내 도구 (llm_check/user_tools.py, 시험할 때 같이 씀) ===="


def user_tools_state(args):
    """(내 도구를 쓸지, user_tools.py 코드). --no-user-tools 거나 파일이 없거나 @tool 이 없으면 안 씀. 오류가 있으면 알리고 안 씀"""
    if getattr(args, "no_user_tools", False):
        return False, ""
    import custom_tools
    if not os.path.exists(custom_tools.USER_FILE):
        return False, ""
    code = open(custom_tools.USER_FILE, encoding="utf-8").read()
    try:
        return bool(custom_tools.load(code)), code
    except custom_tools.ToolCodeError as e:
        print(f"내 도구(user_tools.py) 오류라 빼고 시험해요: {e}")
        return False, ""


# ---------------------------------------------------------------- 기록
class Store:
    def __init__(self, out):
        self.out = out
        os.makedirs(os.path.join(out, "code"), exist_ok=True)
        self.hist_path = os.path.join(out, "history.jsonl")

    def history(self):
        if not os.path.exists(self.hist_path):
            return []
        out = []
        for line in open(self.hist_path, encoding="utf-8"):
            line = line.strip()
            if line:
                try:
                    out.append(json.loads(line))
                except json.JSONDecodeError:
                    pass
        return out

    def append(self, rec):
        with open(self.hist_path, "a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")

    def version(self, name, code):
        """같은 이름의 그래프에서 이 코드가 몇 번째 버전인지 (내용이 같으면 같은 번호)"""
        h = _sha(code)
        vers = {}
        for r in self.history():
            if r["graph"] == name:
                vers.setdefault(r["hash"], r["ver"])
        if h in vers:
            v = vers[h]
        else:
            v = max(vers.values(), default=0) + 1
        path = os.path.join(self.out, "code", f"{bench.safe(name)}_v{v}_{h}.py")
        if not os.path.exists(path):
            open(path, "w", encoding="utf-8").write(code)
        return v, h, os.path.relpath(path, self.out)


# ---------------------------------------------------------------- 시험
def suite(spec_all: bool, only=None):
    TS = toolsets.get("weld")
    spec = json.load(open(TS["file"], encoding="utf-8"))
    scns = [s for s in spec["scenarios"] if (spec_all or s.get("must")) and (not only or s["id"] in only)]
    raw = json.dumps([{k: v for k, v in s.items() if k not in ("mock", "mock_bad")} for s in scns], ensure_ascii=False, sort_keys=True)
    return spec, scns, _sha(raw)


def run_gate(gspec, models, args, store, log=print):
    TS = toolsets.get("weld")
    spec, scns, suite_hash = suite(args.all, args.only)
    tol = spec.get("tol", 2)
    try:
        name, builder, code, prompt = load_graph(gspec)
        err = None
    except Exception as e:
        name, builder, prompt = os.path.splitext(os.path.basename(gspec))[0], None, None
        code = open(os.path.join(GRAPH_DIR, gspec + ".py"), encoding="utf-8").read() if os.path.exists(os.path.join(GRAPH_DIR, gspec + ".py")) else ""
        err = f"{type(e).__name__}: {e}"[:400]
    use_tools, tools_code = user_tools_state(args)
    if use_tools:                              # 내 도구도 LLM 에게 줌 → 도구가 바뀌어도 버전이 바뀌게 코드에 붙여 기록
        code = code.rstrip() + "\n\n\n" + TOOLS_MARK + "\n" + tools_code.rstrip() + "\n"
    ver, h, code_file = store.version(name, code)
    sp = prompt or TS["prompt"]
    done = {(r["hash"], r["model"], r["suite_hash"], r["repeat"], r.get("think")) for r in store.history() if not r.get("error")}
    recs = []
    for model in models:
        key = (h, model, suite_hash, args.repeat, args.think)
        if key in done and not args.force:
            log(f"{name} v{ver} · {model}: 같은 코드·시나리오로 이미 시험함 (다시 하려면 --force)")
            continue
        rid = datetime.datetime.now().strftime("%m%d_%H%M%S") + f"_{bench.safe(name)}_v{ver}_{bench.safe(model)}"
        rec = {"id": rid, "time": datetime.datetime.now().isoformat(timespec="seconds"), "graph": name, "ver": ver, "hash": h,
               "code_file": code_file, "model": model, "repeat": args.repeat, "think": args.think,
               "suite": "전체" if args.all else "필수", "suite_hash": suite_hash, "scenarios": {}, "error": err}
        t_all = time.perf_counter()
        if err:
            log(f"{name} v{ver}: 그래프를 불러오지 못함 → {err}")
        else:
            bargs = SimpleNamespace(toolset="weld", user_tools=use_tools, detector=None, out=os.path.join(store.out, "runs", rid),
                                    max_steps=args.max_steps, tol=tol, think=args.think, ollama_url=args.ollama_url)
            log(f"\n▶ {name} v{ver} ({h}) · {model} · 시나리오 {len(scns)}개 × {args.repeat}회")
            for s in scns:
                cell = {"pass": 0, "n": 0, "times": [], "notes": [], "files": []}
                for rep in range(1, args.repeat + 1):
                    sc, dt, path = bench.run_one(name, builder, model, s, rep, bargs, sp)
                    cell["n"] += 1
                    cell["pass"] += bool(sc["pass"])
                    cell["times"].append(round(dt, 2))
                    cell["files"].append(os.path.relpath(path, store.out).replace(os.sep, "/"))
                    for n in sc["notes"]:
                        n = n if len(n) < 300 else n[:300] + "…"
                        if n not in cell["notes"]:
                            cell["notes"].append(n)
                    log(f"  {s['id']} #{rep} {'통과' if sc['pass'] else '실패'} {dt:5.1f}s  {' / '.join(sc['notes'])[:160]}")
                rec["scenarios"][s["id"]] = cell
        rec["time_total_s"] = round(time.perf_counter() - t_all, 1)
        summarize(rec, scns)
        store.append(rec)
        recs.append(rec)
        log(f"  = {'필수 통과' if rec['gate'] else '필수 불통과'} · 필수 {rec['must_pass']}/{rec['must_total']} · 점수 {rec['score']} · 총 {rec['time_total_s']}s")
    return recs


def summarize(rec, scns):
    must = [s["id"] for s in scns if s.get("must")]
    cells = rec["scenarios"]
    full = lambda i: i in cells and cells[i]["n"] and cells[i]["pass"] == cells[i]["n"]
    rec["must_total"] = len(must)
    rec["must_pass"] = sum(bool(full(i)) for i in must)
    rec["all_total"] = len(scns)
    rec["all_pass"] = sum(bool(full(s["id"])) for s in scns)
    ratio = [cells[s["id"]]["pass"] / cells[s["id"]]["n"] for s in scns if s["id"] in cells and cells[s["id"]]["n"]]
    rec["score"] = round(100 * sum(ratio) / len(scns)) if scns and not rec.get("error") else 0
    times = [t for c in cells.values() for t in c["times"]]
    rec["time_avg_s"] = round(sum(times) / len(times), 1) if times else None
    rec["time_max_s"] = max(times) if times else None
    rec["gate"] = not rec.get("error") and rec["must_pass"] == rec["must_total"] and rec["must_total"] > 0


# ---------------------------------------------------------------- 성적표
def write_board(store, watching=False):
    spec, scns, _ = suite(True)
    hist = store.history()
    meta = [{k: s.get(k) for k in ("id", "title", "must", "group", "why")} for s in scns]
    codes, diffs = {}, {}
    prev_by_graph = {}
    for r in sorted(hist, key=lambda r: (r["graph"], r["ver"])):
        key = f"{r['graph']}@{r['ver']}"
        if key in codes:
            continue
        p = os.path.join(store.out, r["code_file"])
        src = open(p, encoding="utf-8").read() if os.path.exists(p) else ""
        codes[key] = src
        prev = prev_by_graph.get(r["graph"])
        if prev is not None:
            d = list(difflib.unified_diff(codes[prev].splitlines(), src.splitlines(), f"v{prev.split('@')[1]}", f"v{r['ver']}", n=2, lineterm=""))
            diffs[key] = "\n".join(d[:400])
        prev_by_graph[r["graph"]] = key
    data = {"made": datetime.datetime.now().isoformat(timespec="seconds"), "scenarios": meta, "runs": hist, "codes": codes, "diffs": diffs,
            "watching": watching}
    tpl = open(os.path.join(HERE, "gate_board.html"), encoding="utf-8").read()
    out = os.path.join(store.out, "성적표.html")
    blob = json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
    open(out, "w", encoding="utf-8").write(tpl.replace("/*__DATA__*/null", blob))
    return out


# ---------------------------------------------------------------- 자동 시험 (my_graphs 지켜보기)
def watch(args, store):
    seen = {}
    def snap():
        out = {}
        if os.path.isdir(GRAPH_DIR):
            for f in os.listdir(GRAPH_DIR):
                if f.endswith(".py") and not f.startswith("_"):
                    try:
                        out[f[:-3]] = _sha(open(os.path.join(GRAPH_DIR, f), encoding="utf-8").read())
                    except OSError:
                        pass
        return out
    seen = snap()
    queue = list(args.graph or [])           # 켜자마자 시험할 것 (--graph 를 같이 주면)
    print(f"자동 시험 대기 중: {GRAPH_DIR} 에 그래프가 저장되면 바로 시험해요. 모델 {', '.join(args.models)}. 끄기 Ctrl+C")
    board = write_board(store, watching=True)
    if not args.no_browser:
        webbrowser.open("file:///" + os.path.abspath(board).replace(os.sep, "/"))
    try:
        while True:
            now = snap()
            for name, h in now.items():
                if seen.get(name) != h:
                    print(f"\n저장됨: {name} ({h})")
                    queue.append(name)
            seen = now
            while queue:
                g = queue.pop(0)
                time.sleep(0.5)               # 저장이 끝나기를 잠깐 기다림
                run_gate(g, args.models, args, store)
                write_board(store, watching=True)
                print(f"성적표 갱신: {board}")
            time.sleep(2)
    except KeyboardInterrupt:
        write_board(store)


def main():
    ap = argparse.ArgumentParser(description="필수 시나리오 시험 + 성적표")
    ap.add_argument("--graph", nargs="+", help="흐름도(기본) / my_graphs 이름 / 파일.py / 모듈:함수 (여러 개 가능)")
    ap.add_argument("--models", nargs="+", default=["mock"], help="mock / mock-bad / qwen3.5:4b / qwen3.5:9b …")
    ap.add_argument("--repeat", type=int, default=1, help="시나리오마다 반복 (실제 모델은 3 권장, 반복 전부 통과해야 ✓)")
    ap.add_argument("--all", action="store_true", help="도전 시나리오(must=false)까지 전부")
    ap.add_argument("--only", nargs="*", help="일부 시나리오만 (예: W01 W06)")
    ap.add_argument("--watch", action="store_true", help="my_graphs 에 저장될 때마다 자동 시험")
    ap.add_argument("--board", action="store_true", help="시험 없이 성적표만 다시 만들고 열기")
    ap.add_argument("--force", action="store_true", help="같은 코드·모델로 이미 시험했어도 다시")
    ap.add_argument("--out", default=os.path.join(ROOT, "gate"))
    ap.add_argument("--think", choices=["default", "on", "off"], default="off")
    ap.add_argument("--ollama-url", default="http://localhost:11434")
    ap.add_argument("--max-steps", type=int, default=80)
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("--no-user-tools", action="store_true", help="내 도구(user_tools.py)를 빼고 시험 (기본은 @tool 이 있으면 같이 줌)")
    args = ap.parse_args()
    store = Store(args.out)
    if args.watch:
        return watch(args, store)
    if not args.board:
        for g in args.graph or ["흐름도"]:
            run_gate(g, args.models, args, store)
    board = write_board(store)
    print(f"\n성적표: {board}")
    if not args.no_browser:
        webbrowser.open("file:///" + os.path.abspath(board).replace(os.sep, "/"))


if __name__ == "__main__":
    main()
