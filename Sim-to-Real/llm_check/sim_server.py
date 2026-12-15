"""노트북에서 시뮬레이터를 띄우고 runs 폴더를 지켜보다가, 새 결과 파일이 생기면 자동으로 재생합니다.

    python llm_check/sim_server.py                    # runs/ 를 지켜봄. 브라우저가 자동으로 열림
    python llm_check/sim_server.py --since 3600       # 최근 1시간 안에 만든 결과부터 차례로 재생
    python llm_check/bench.py --models qwen3.5:4b --sim   # 채점하면서 바로 재생 (서버를 같이 띄움)

브라우저 탭은 열어 둔 채로 두면 됩니다. 그래프를 직접 돌리면서 rec.save("runs/xxx.json") 해도 바로 재생됩니다.
끄기: 터미널에서 Ctrl+C

시뮬레이터 파일은 llm_check/../sim_local/ 에 있습니다 (온라인 시뮬레이터와 같은 페이지).
클라우드 시뮬레이터(claude.ai)는 보안 정책 때문에 노트북 파일을 직접 읽을 수 없어서, 자동 재생은 이 로컬 페이지에서만 됩니다.
three.js 는 인터넷(CDN)에서 받으므로 인터넷 연결은 필요합니다.
"""
from __future__ import annotations
import argparse, base64, hashlib, json, os, socket, sys, threading,time, urllib.parse, webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
SIM_DIR = os.path.join(os.path.dirname(HERE), "sim_local")
sys.path.insert(0, HERE)


ROBOT = None      # robot_link.RobotLink (--robot 가 off 가 아니면)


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
                base = os.path.join(os.path.dirname(HERE), "학습기록")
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
            """'그래프 실험' 탭: 모델 목록, 그래프 코드 → 노드·간선, 실행 (playground.py)"""
            import playground as pg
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
                if u.path.startswith("/api/robot/"):
                    if ROBOT is None:
                        return self._json({"status": "off", "msg": "서버를 --robot off 로 띄웠어요"} if u.path == "/api/robot/state" else {"ok": False, "error": "로봇 연결 꺼짐"})
                    r = ROBOT.api(u.path, method, body)
                    return self._json(r) if r is not None else self._json({"ok": False, "error": "없는 주소"}, 404)
                if u.path == "/api/server/info":            # 화면이 서버 버전·자동 다시 켜기 여부를 확인
                    return self._json({"ok": True, "version": SERVER_VERSION, "pid": os.getpid(), "auto_reload": bool(os.environ.get("SO101_SIM_CHILD")),
                                       "busy": _busy(), "restart_pending": RESTART["want"]})
                if u.path == "/api/server/restart" and method == "POST":
                    if not os.environ.get("SO101_SIM_CHILD"):
                        return self._json({"ok": False, "error": "자동 다시 켜기 없이 띄운 서버예요. 터미널에서 Ctrl+C 후 다시 켜 주세요."})
                    RESTART["want"] = True
                    return self._json({"ok": True, "busy": _busy()})
                if u.path.startswith("/api/gate/") or u.path.startswith("/api/mytool/"):     # 필수 시험 · 내 도구 하나씩 고치기/지우기 (gate_api.py)
                    import gate_api
                    return self._json(gate_api.api(u.path, method, body, q))
                if u.path == "/api/models":
                    return self._json(pg.models())
                if u.path == "/api/scenarios":
                    return self._json(pg.scenarios())
                if u.path == "/api/templates":
                    return self._json(pg.templates())
                if u.path == "/api/tools":
                    return self._json(pg.tool_specs())
                if u.path == "/api/user_tools" and method == "POST":
                    return self._json(pg.user_tools_save(body))
                if u.path == "/api/user_tools":
                    return self._json(pg.user_tools_get())
                if u.path == "/api/tool" and method == "POST":
                    return self._json(pg.tool_run(body))
                if u.path == "/api/graph" and method == "POST":
                    return self._json(pg.compile_graph(body.get("code", "")))
                if u.path == "/api/graphs":
                    return self._json(pg.graphs_list())
                if u.path == "/api/graph_file" and method == "POST":
                    return self._json(pg.graph_save(body))
                if u.path == "/api/graph_file":
                    return self._json(pg.graph_get(q.get("name", "")))
                if u.path == "/api/graph_del" and method == "POST":
                    return self._json(pg.graph_delete(body))
                if u.path == "/api/actual" and method == "POST":
                    import actual_path
                    return self._json(actual_path.api(body))
                if u.path == "/api/tablet_state":
                    return self._json(pg.tablet_state(body if method == "POST" else None, q))
                if u.path == "/api/tablet_scene" and method == "POST":
                    return self._json(pg.tablet_scene_save(body))
                if u.path == "/api/hull_tile" and method == "POST":
                    return self._json(pg.hull_tile(body))
                if u.path == "/api/hull_state":
                    return self._json(pg.hull_state())
                if u.path == "/api/tablet_scene_del" and method == "POST":
                    return self._json(pg.tablet_scene_delete(body))
                if u.path == "/api/run_stop" and method == "POST":
                    return self._json(pg.stop_run(body))
                if u.path == "/api/run" and method == "POST":
                    return self._json(pg.start_run(body))
                if u.path == "/api/run":
                    return self._json(pg.run_status(q.get("id", "")))
            except Exception as e:
                return self._json({"ok": False, "error": f"{type(e).__name__}: {e}"}, 500)
            return self._json({"ok": False, "error": "없는 주소"}, 404)

        def do_POST(self):
            if urllib.parse.urlsplit(self.path).path.startswith("/api/"):
                return self._api("POST")
            self.send_error(405)

        def _ws_robot(self):
            """WebSocket /ws/robot : 실물 상태를 30 Hz 로 밀어 줌 (표준 라이브러리만, 서버→브라우저 텍스트 프레임)"""
            key = self.headers.get("Sec-WebSocket-Key")
            if ROBOT is None or not key:
                return self.send_error(404)
            acc = base64.b64encode(hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode()
            self.protocol_version = "HTTP/1.1"            # WebSocket 규격: 101 응답은 1.1 이어야 함 (1.0 이면 백엔드 sim_ws 가 거절)
            self.send_response_only(101)
            self.send_header("Upgrade", "websocket")
            self.send_header("Connection", "Upgrade")
            self.send_header("Sec-WebSocket-Accept", acc)
            SimpleHTTPRequestHandler.end_headers(self)
            self.close_connection = True
            last = -1
            try:
                while True:
                    st = ROBOT.state()
                    if st["seq"] != last or int(time.time() * 2) % 2 == 0:
                        last = st["seq"]
                        data = json.dumps(st, ensure_ascii=False, default=float).encode("utf-8")
                        n = len(data)
                        head = bytes([0x81, n]) if n < 126 else bytes([0x81, 126]) + n.to_bytes(2, "big") if n < 65536 else bytes([0x81, 127]) + n.to_bytes(8, "big")
                        self.wfile.write(head + data)
                        self.wfile.flush()
                    time.sleep(1 / 30)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
                pass

        def do_GET(self):
            if urllib.parse.urlsplit(self.path).path == "/ws/robot":
                return self._ws_robot()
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


def start(runs_dir="runs", port=8770, since=0, open_browser=True, robot="off", robot_id="so101_pen", robot_map="joint_map.json"):
    """서버를 백그라운드 스레드로 띄우고 주소를 돌려줍니다. robot: off / auto / fake / COM5 (robot_link.py)"""
    global ROBOT
    if not os.path.exists(os.path.join(SIM_DIR, "index.html")):
        raise SystemExit(f"시뮬레이터 파일이 없어요: {SIM_DIR}")
    if robot != "off":
        import robot_link
        ROBOT = robot_link.RobotLink(robot, robot_id, robot_map)
        print(f"실물 로봇 연결: {robot} (시뮬레이터 오른쪽 위 '실물 로봇' 칩)")
    os.makedirs(runs_dir, exist_ok=True)
    srv = ThreadingHTTPServer(("127.0.0.1", port), _handler(runs_dir))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    # Windows 는 localhost → ::1 을 먼저 시도해서, 여기서 안 받으면 요청마다 2초씩 늦어짐
    try:
        v6 = type("V6", (ThreadingHTTPServer,), {"address_family": socket.AF_INET6})(("::1", port), srv.RequestHandlerClass)
        threading.Thread(target=v6.serve_forever, daemon=True).start()
    except OSError as e:
        print(f"[주의] ::1 을 못 열었어요 (localhost 요청이 느릴 수 있음): {e}")
    url = f"http://localhost:{port}/index.html?watch=runs/index.json&since={int(since)}"
    print(f"시뮬레이터: {url}  (runs 폴더: {os.path.abspath(runs_dir)})")
    if open_browser:
        webbrowser.open(url)
    return srv, url


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--runs", default="runs")
    ap.add_argument("--port", type=int, default=8770)
    ap.add_argument("--since", type=float, default=0, help="이 초 만큼 이전에 만든 결과부터 재생 (0 = 지금부터 새로 생기는 것만)")
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("--robot", default="auto", help="실물 SO-101 연결: auto(USB 자동 감지) / fake(가짜 장치) / COM5 / off")
    ap.add_argument("--robot-id", default="so101_pen", help="lerobot-calibrate 때 쓴 id (각도 0점 파일 찾기)")
    ap.add_argument("--robot-map", default="joint_map.json", help="hw_check·calibrate 가 만든 관절 방향·0점 파일")
    a = ap.parse_args()
    start(a.runs, a.port, a.since, not a.no_browser, a.robot, a.robot_id, a.robot_map)
    print("새 결과 파일을 기다리는 중… 끄려면 Ctrl+C")
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass


# ---- 자동 다시 켜기: python llm_check/sim_server.py 는 감독 프로세스로 돌고, 실제 서버(자식)를 띄움.
# llm_check/*.py · so101_control/*.py 가 바뀌면(채점·그래프 실행 중이면 끝난 뒤) 자식이 코드 3 으로 끝나고 감독이 새로 띄움.
# 그래서 파일을 새로 받거나 고쳐도 Ctrl+C 후 다시 켤 필요가 없어요. 끄기는 Ctrl+C 한 번. 끄고 싶으면 --no-reload.
SERVER_VERSION = "2026-12-04.2"
RELOAD_CODE = 3
RESTART = {"want": False}
WATCH_DIRS = [HERE, os.path.join(os.path.dirname(HERE), "so101_control")]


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
    m = sys.modules.get("playground")
    if m and any(r.get("state") == "running" for r in getattr(m, "RUNS", {}).values()):
        return "그래프 실행"
    g = sys.modules.get("gate_api")
    if g and any(not j.get("done") for j in getattr(g, "JOBS", {}).values()):
        return "필수 시험 채점"
    return None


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
        if ROBOT is not None:
            try:
                ROBOT.close()
            except Exception:
                pass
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
