"""로봇 연결 서버 (포트 8770): 실물 SO-101 과 화면 사이의 중계만 한다.

    python ../backend/supervisor/nodes/control/robot/robot_server.py                  # 기본 --robot auto : USB 서보 어댑터를 2초마다 찾음
    python ../backend/supervisor/nodes/control/robot/robot_server.py --robot fake     # 팔 없이 흐름 확인
    python ../backend/supervisor/nodes/control/robot/robot_server.py --robot COM5     # 포트 고정

하는 일 (RobotLink, robot_link.py)
  /api/robot/*   상태 · 펜 값(태블릿 화면이 보냄) · 정지 · 비상 정지 · 포트 넘기기 · 보정 도구 띄우기
  /ws/robot      실물 상태를 30 Hz 로 밀어 줌 (백엔드 ROBOT_SOURCE=sim_ws · 시뮬레이터 화면이 구독)
  그 밖의 주소   개발용 시뮬레이터 서버(sim_server.py, 기본 8771)로 그대로 넘김.
                 그래서 예전 주소 http://localhost:8770/index.html 도 그대로 열리고, 개발 서버가 꺼져 있어도 로봇 중계는 계속된다.

개발 서버는 코드가 바뀌면 스스로 다시 켜지지만, 이 서버는 다시 켜지지 않는다 (작업 중 로봇 연결이 끊기지 않게).
"""
from __future__ import annotations
import argparse, base64, hashlib, json, os, socket, sys, threading, time, urllib.error, urllib.parse, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from robot_paths import CALIBRATION, CALIB_DIR   # noqa: E402
sys.path.append(CALIBRATION)            # 손 보정이 부르는 calibrate (control/calibration)

ROBOT = None          # robot_link.RobotLink
DEV_URL = "http://127.0.0.1:8771"
HOP = {"connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-connection", "te", "trailer", "content-length", "content-encoding"}


class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"

    def log_message(self, *a):
        pass

    def _json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False, default=str).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        return self.rfile.read(n) if n else b""

    # --- 로봇 중계
    def _robot(self, method, raw):
        path = urllib.parse.urlsplit(self.path).path
        if ROBOT is None:
            return self._json({"status": "off", "msg": "로봇 연결 서버를 --robot off 로 띄웠어요"} if path == "/api/robot/state" else {"ok": False, "error": "로봇 연결 꺼짐"})
        try:
            body = json.loads(raw.decode("utf-8") or "{}") if method == "POST" else {}
            r = ROBOT.api(path, method, body)
        except Exception as e:
            return self._json({"ok": False, "error": f"{type(e).__name__}: {e}"}, 500)
        return self._json(r) if r is not None else self._json({"ok": False, "error": "없는 주소"}, 404)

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
        self.end_headers()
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

    # --- 그 밖의 주소는 개발 시뮬레이터로
    def _forward(self, method, raw):
        req = urllib.request.Request(DEV_URL + self.path, data=raw if method == "POST" else None, method=method,
                                     headers={k: v for k, v in self.headers.items() if k.lower() not in HOP | {"host"}})
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                code, headers, body = r.status, r.getheaders(), r.read()
        except urllib.error.HTTPError as e:
            code, headers, body = e.code, e.headers.items(), e.read()
        except OSError:
            if urllib.parse.urlsplit(self.path).path.startswith("/api/"):
                return self._json({"ok": False, "error": f"개발 시뮬레이터 서버({DEV_URL})가 꺼져 있어요. 로봇 중계(/api/robot)는 계속 동작해요."}, 502)
            msg = f"개발 시뮬레이터 서버({DEV_URL})가 꺼져 있어요. frontend/dev_simulator/server/sim_server.py 를 켜세요. 로봇 연결은 이 서버(8770)에서 계속 동작해요.".encode("utf-8")
            self.send_response(502)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(msg)))
            self.end_headers()
            return self.wfile.write(msg)
        self.send_response(code)
        for k, v in headers:
            if k.lower() not in HOP:
                self.send_header(k, v)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if method != "HEAD":
            self.wfile.write(body)

    def _route(self, method):
        path = urllib.parse.urlsplit(self.path).path
        raw = self._body() if method == "POST" else b""
        if path == "/ws/robot":
            return self._ws_robot()
        if path.startswith("/api/robot/"):
            return self._robot(method, raw)
        return self._forward(method, raw)

    def do_GET(self):
        self._route("GET")

    def do_POST(self):
        self._route("POST")

    def do_HEAD(self):
        self._route("HEAD")


def start(port=8770, robot="auto", robot_id="so101_pen", robot_map="joint_map.json", dev_port=8771):
    """로봇 연결 서버를 백그라운드 스레드로 띄움. robot: auto / fake / COM5 / off"""
    global ROBOT, DEV_URL
    os.chdir(CALIB_DIR)          # joint_map.json · tablet_pose.json · tablet_settings.json · runs_real 이 있는 보정 데이터 폴더
    DEV_URL = f"http://127.0.0.1:{dev_port}"
    if robot != "off":
        import robot_link
        ROBOT = robot_link.RobotLink(robot, robot_id, robot_map)
        print(f"실물 로봇 연결: {robot}")
    srv = ThreadingHTTPServer(("127.0.0.1", port), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:   # Windows 는 localhost → ::1 을 먼저 시도해서, 여기서 안 받으면 요청마다 2초씩 늦어짐
        v6 = type("V6", (ThreadingHTTPServer,), {"address_family": socket.AF_INET6})(("::1", port), H)
        threading.Thread(target=v6.serve_forever, daemon=True).start()
    except OSError as e:
        print(f"[주의] ::1 을 못 열었어요 (localhost 요청이 느릴 수 있음): {e}")
    print(f"로봇 연결 서버: http://localhost:{port}  (/api/robot · /ws/robot · 그 밖은 개발 시뮬레이터 {DEV_URL} 로 넘김)")
    return srv


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8770)
    ap.add_argument("--dev-port", type=int, default=8771, help="개발 시뮬레이터 서버(sim_server.py) 포트")
    ap.add_argument("--robot", default="auto", help="실물 SO-101 연결: auto(USB 자동 감지) / fake(가짜 장치) / COM5 / off")
    ap.add_argument("--robot-id", default="so101_pen", help="lerobot-calibrate 때 쓴 id (각도 0점 파일 찾기)")
    ap.add_argument("--robot-map", default="joint_map.json", help="hw_check·calibrate 가 만든 관절 방향·0점 파일")
    a = ap.parse_args()
    start(a.port, a.robot, a.robot_id, a.robot_map, a.dev_port)
    print("끄려면 Ctrl+C")
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
