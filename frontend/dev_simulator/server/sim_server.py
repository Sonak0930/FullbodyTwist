"""개발용 시뮬레이터 서버 (포트 8771): 시뮬레이터 화면 · 태블릿/외판 칸 장면 · 재생. runs 폴더를 지켜보다가 새 결과 파일을 자동으로 재생합니다.
실물 로봇 연결(/api/robot/* · /ws/robot · 펜 값)은 여기 없고 로봇 연결 서버 backend/supervisor/nodes/control/robot/robot_server.py(8770)가 맡습니다.
8770 은 로봇 주소가 아닌 요청을 이 서버로 넘기므로, 화면은 예전처럼 http://localhost:8770/index.html 로 열면 됩니다.

    python frontend/dev_simulator/server/sim_server.py                    # runs/ 를 지켜봄. 브라우저가 자동으로 열림
    python frontend/dev_simulator/server/sim_server.py --since 3600       # 최근 1시간 안에 만든 결과부터 차례로 재생
    python archive/llm_graph/llm_check/bench.py --models qwen3.5:4b --sim   # 채점하면서 바로 재생 (서버를 같이 띄움)

브라우저 탭은 열어 둔 채로 두면 됩니다. 그래프를 직접 돌리면서 rec.save("runs/xxx.json") 해도 바로 재생됩니다.
끄기: 터미널에서 Ctrl+C

시뮬레이터 파일은 frontend/dev_simulator/sim_local/ 에 있습니다 (온라인 시뮬레이터와 같은 페이지).
클라우드 시뮬레이터(claude.ai)는 보안 정책 때문에 노트북 파일을 직접 읽을 수 없어서, 자동 재생은 이 로컬 페이지에서만 됩니다.
three.js 는 인터넷(CDN)에서 받으므로 인터넷 연결은 필요합니다.
"""
from __future__ import annotations
import argparse, json, os, socket, sys, threading, time, urllib.parse, urllib.request, webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
SIM_DIR = os.path.join(os.path.dirname(HERE), "sim_local")
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../..", "backend", "supervisor", "nodes", "control", "robot"))   # 로봇 구동·연결 코드 (control 노드 안)
sys.path.insert(0, HERE)
sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../..", "backend", "supervisor", "nodes", "control", "calibration"))   # experiments (보정 실험 기록 표)


ROBOT_URL = "http://localhost:8770"     # 로봇 연결 서버 (robot_server.py)
LLM_GRAPH_API = {"/api/models", "/api/scenarios", "/api/templates", "/api/tools", "/api/user_tools", "/api/tool", "/api/graph",
                 "/api/graphs", "/api/graph_file", "/api/graph_del", "/api/run", "/api/run_stop"}   # archive/llm_graph 로 옮긴 그래프 실험 API


def _handler(runs_dir):
    runs_dir = os.path.abspath(runs_dir)
    started = time.time()

    class H(SimpleHTTPRequestHandler):
        def __init__(self, *a, **kw):
            super().__init__(*a, directory=SIM_DIR, **kw)

        def log_message(self, *a):        # 터미널을 조용하게
            pass

        def end_headers(self):
            self.send_header("Cache-Control", "no-store")
            super().end_headers()

        def guess_type(self, path):
            return "application/wasm" if str(path).endswith(".wasm") else super().guess_type(path)

        def translate_path(self, path):
            p = urllib.parse.unquote(urllib.parse.urlsplit(path).path)
            if p.startswith("/runs/"):
                rel = os.path.normpath(p[len("/runs/"):]).lstrip(os.sep)
                full = os.path.join(runs_dir, rel)
                return full if os.path.abspath(full).startswith(runs_dir) else runs_dir
            if p.startswith("/records/"):                      # 학습기록 폴더 (records.html 이 읽음)
                base = os.path.join(__import__("robot_paths").CALIB_DIR, "학습기록")      # control/calib_data/학습기록
                full = os.path.abspath(os.path.join(base, p[len("/records/"):].lstrip("/")))
                return full if full.startswith(base + os.sep) else base
            return super().translate_path(path)

        def _json(self, obj, code=200):
            body = json.dumps(obj, ensure_ascii=False, default=str).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _api(self, method):
            """태블릿·외판 칸 장면(tablet_scene.py), 실험 기록, 예상↔실제 경로, 서버 정보.
            LangGraph 그래프 실험·필수 시험 API(/api/graph · /api/run · /api/gate …)는 archive/llm_graph 로 옮김"""
            import tablet_scene as ts
            u = urllib.parse.urlsplit(self.path)
            q = dict(urllib.parse.parse_qsl(u.query))
            body = {}
            if method == "POST":
                n = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(n).decode("utf-8") or "{}")
            try:
                if u.path == "/api/experiments":                 # 실험 종류별 기록 (records.html)
                    import experiments
                    return self._json(experiments.summarize())
                if u.path.startswith("/api/robot/"):      # 로봇 연결은 robot_server.py(8770). 이 서버를 직접 열었을 때만 여기 옴
                    return self._json({"status": "off", "msg": f"로봇 연결은 {ROBOT_URL} 에서 해요. 화면을 그 주소로 여세요."} if u.path == "/api/robot/state"
                                      else {"ok": False, "error": f"로봇 연결은 {ROBOT_URL} (robot_server.py)"}, 200 if u.path == "/api/robot/state" else 404)
                if u.path == "/api/server/info":            # 화면이 서버 버전·자동 다시 켜기 여부를 확인
                    return self._json({"ok": True, "version": SERVER_VERSION, "pid": os.getpid(), "auto_reload": bool(os.environ.get("SO101_SIM_CHILD")),
                                       "busy": _busy(), "restart_pending": RESTART["want"]})
                if u.path == "/api/server/restart" and method == "POST":
                    if not os.environ.get("SO101_SIM_CHILD"):
                        return self._json({"ok": False, "error": "자동 다시 켜기 없이 띄운 서버예요. 터미널에서 Ctrl+C 후 다시 켜 주세요."})
                    RESTART["want"] = True
                    return self._json({"ok": True, "busy": _busy()})
                if u.path == "/api/actual" and method == "POST":
                    import actual_path
                    return self._json(actual_path.api(body))
                if u.path == "/api/tablet_state":
                    return self._json(ts.tablet_state(body if method == "POST" else None, q))
                if u.path == "/api/tablet_scene" and method == "POST":
                    return self._json(ts.tablet_scene_save(body))
                if u.path == "/api/hull_tile" and method == "POST":
                    return self._json(ts.hull_tile(body))
                if u.path == "/api/hull_state":
                    return self._json(ts.hull_state())
                if u.path == "/api/tablet_scene_del" and method == "POST":
                    return self._json(ts.tablet_scene_delete(body))
                if u.path in LLM_GRAPH_API or u.path.startswith(("/api/gate/", "/api/mytool/")):
                    return self._json({"ok": False, "error": "LangGraph 그래프 실험·필수 시험은 쓰지 않아서 archive/llm_graph 로 옮겼어요"}, 410)
            except Exception as e:
                return self._json({"ok": False, "error": f"{type(e).__name__}: {e}"}, 500)
            return self._json({"ok": False, "error": "없는 주소"}, 404)

        def do_POST(self):
            if urllib.parse.urlsplit(self.path).path.startswith("/api/"):
                return self._api("POST")
            self.send_error(405)

        def do_GET(self):
            if urllib.parse.urlsplit(self.path).path == "/ws/robot":   # 로봇 상태는 robot_server.py(8770)
                return self.send_error(404, "robot_server.py (8770) 에서 구독하세요")
            if urllib.parse.urlsplit(self.path).path.startswith("/api/"):
                return self._api("GET")
            if urllib.parse.urlsplit(self.path).path == "/runs/index.json":
                files = []
                for root, _, fs in os.walk(runs_dir):
                    for f in fs:
                        if f.endswith(".json") and f != "index.json":
                            full = os.path.join(root, f)
                            files.append({"path": "runs/" + os.path.relpath(full, runs_dir).replace(os.sep, "/"),
                                          "mtime": os.path.getmtime(full)})
                files.sort(key=lambda x: x["mtime"])
                body = json.dumps({"now": time.time(), "started": started, "files": files}, ensure_ascii=False).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            super().do_GET()

    return H


def _robot_server_up():
    try:
        urllib.request.urlopen(ROBOT_URL + "/api/robot/state", timeout=0.5).read()
        return True
    except Exception:
        return False


def start(runs_dir="runs", port=8771, since=0, open_browser=True):
    """서버를 백그라운드 스레드로 띄우고 주소를 돌려줍니다. 로봇 연결은 robot_server.py(8770)"""
    if not os.path.exists(os.path.join(SIM_DIR, "index.html")):
        raise SystemExit(f"시뮬레이터 파일이 없어요: {SIM_DIR}")
    os.makedirs(runs_dir, exist_ok=True)
    srv = ThreadingHTTPServer(("127.0.0.1", port), _handler(runs_dir))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    # Windows 는 localhost → ::1 을 먼저 시도해서, 여기서 안 받으면 요청마다 2초씩 늦어짐
    try:
        v6 = type("V6", (ThreadingHTTPServer,), {"address_family": socket.AF_INET6})(("::1", port), srv.RequestHandlerClass)
        threading.Thread(target=v6.serve_forever, daemon=True).start()
    except OSError as e:
        print(f"[주의] ::1 을 못 열었어요 (localhost 요청이 느릴 수 있음): {e}")
    q = f"/index.html?watch=runs/index.json&since={int(since)}"
    url = (ROBOT_URL + q) if _robot_server_up() else f"http://localhost:{port}{q}"      # 로봇 연결 서버를 거치면 실물 패널도 동작
    print(f"시뮬레이터: {url}  (runs 폴더: {os.path.abspath(runs_dir)})")
    if not url.startswith(ROBOT_URL):
        print(f"[알림] 로봇 연결 서버({ROBOT_URL})가 꺼져 있어 실물 패널은 안 돼요. 실물을 쓰려면 backend/supervisor/nodes/control/robot/robot_server.py 를 켜세요.")
    if open_browser:
        webbrowser.open(url)
    return srv, url


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--runs", default="runs")
    ap.add_argument("--port", type=int, default=8771)
    ap.add_argument("--since", type=float, default=0, help="이 초 만큼 이전에 만든 결과부터 재생 (0 = 지금부터 새로 생기는 것만)")
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("--robot", "--robot-id", "--robot-map", dest="robot_old", help="(옮김) 실물 연결은 robot_server.py 의 같은 옵션으로")
    a = ap.parse_args()
    if a.robot_old:
        print("[알림] --robot 옵션은 로봇 연결 서버로 옮겼어요: python backend/supervisor/nodes/control/robot/robot_server.py --robot ...")
    start(a.runs, a.port, a.since, not a.no_browser)
    print("새 결과 파일을 기다리는 중… 끄려면 Ctrl+C")
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass


# ---- 자동 다시 켜기: python frontend/dev_simulator/server/sim_server.py 는 감독 프로세스로 돌고, 실제 서버(자식)를 띄움.
# server/*.py · so101_control/*.py 가 바뀌면(채점·그래프 실행 중이면 끝난 뒤) 자식이 코드 3 으로 끝나고 감독이 새로 띄움.
# 그래서 파일을 새로 받거나 고쳐도 Ctrl+C 후 다시 켤 필요가 없어요. 끄기는 Ctrl+C 한 번. 끄고 싶으면 --no-reload.
SERVER_VERSION = "2026-12-04.2"
RELOAD_CODE = 3
RESTART = {"want": False}
WATCH_DIRS = [HERE, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), "backend", "supervisor", "nodes", "control", "robot", "so101_control")]   # 다시 켜져도 로봇 연결(8770)은 끊기지 않음


def _code_stamp():
    out = {}
    for d in WATCH_DIRS:
        try:
            names = os.listdir(d)
        except OSError:
            continue
        for f in names:
            if f.endswith(".py") and f != "user_tools.py":       # 내 도구는 매번 새로 읽으므로 다시 켤 필요 없음
                try:
                    out[os.path.join(d, f)] = os.path.getmtime(os.path.join(d, f))
                except OSError:
                    pass
    return out


def _busy():
    return None          # 예전: 그래프 실행·필수 시험 채점 중이면 다시 켜기를 미룸 (그 기능은 archive/llm_graph)


def _reloader():
    base, told = _code_stamp(), False
    while True:
        time.sleep(1.5)
        now = _code_stamp()
        changed = sorted(os.path.basename(k) for k in set(now) | set(base) if now.get(k) != base.get(k))
        if not changed and not RESTART["want"]:
            continue
        why = ", ".join(changed) if changed else "화면에서 다시 켜기"
        b = _busy()
        if b:
            if not told:
                print(f"\n바뀐 코드: {why}. {b}이 끝나면 서버를 다시 켤게요.")
                told = True
            continue
        print(f"\n서버를 다시 켭니다 ({why})…")
        os._exit(RELOAD_CODE)


def _supervise():
    import subprocess
    env = dict(os.environ, SO101_SIM_CHILD="1")
    first = True
    while True:
        args = [sys.executable, os.path.abspath(__file__)] + sys.argv[1:]
        if not first and "--no-browser" not in args:
            args.append("--no-browser")                   # 다시 켤 때는 브라우저 탭을 새로 열지 않음 (열린 탭은 그대로 이어짐)
        try:
            code = subprocess.call(args, env=env)
        except KeyboardInterrupt:
            return
        if code != RELOAD_CODE:
            return
        first = False
        time.sleep(0.5)
        print("서버를 다시 켰어요. 열어 둔 시뮬레이터 탭은 그대로 쓰면 돼요.")


if __name__ == "__main__":
    if "--no-reload" in sys.argv:
        sys.argv.remove("--no-reload")
        main()
    elif os.environ.get("SO101_SIM_CHILD"):
        threading.Thread(target=_reloader, daemon=True).start()
        main()
    else:
        _supervise()
