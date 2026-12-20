"""backend 통합 테스트: 진짜 서버를 빈 임시 DB 로 띄우고, 슈퍼바이저가 보내는 순서대로 보낸 뒤 화면 API 로 읽어 본다.

    backend\\.venv\\Scripts\\python.exe backend\\tests\\test_api.py
새 패키지 없음 (uvicorn + 표준 라이브러리 urllib). 실패하면 assert 로 멈추고 서버 로그 끝을 보여 준다.
"""
import contextlib
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def call(base, method, path, body=None):
    req = urllib.request.Request(base + urllib.parse.quote(path, safe="/?=&"), method=method,
                                 data=None if body is None else json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"null")


def run(base):
    post = lambda kind, b: call(base, "POST", f"/ingest/{kind}", b)

    # 1) 빈 DB: 작업 없음
    code, st = call(base, "GET", "/status")
    assert code == 200 and st["run"] is None and st["link_status"] == "no_data", st

    # 2) 슈퍼바이저 한 바퀴: run_start → step → inspection → review → 관리자 답 → run_end
    code, r = post("run_start", {"source": "real", "cell_id": "P-c25-r03"})
    assert code == 200, r
    rid = r["run_id"]
    assert post("step", {"run_id": rid, "node": "검출", "stage": "B1_slag"})[0] == 200
    assert post("inspection", {"run_id": rid, "stage": "B1_slag", "attempt": 1, "passed": False})[0] == 200
    code, rv = post("review", {"run_id": rid, "stage": "B1_slag", "attempt": 1, "reason": "남은 결함"})
    assert code == 200, rv
    assert post("run_status", {"run_id": rid, "result": "확인대기"})[0] == 200

    code, st = call(base, "GET", "/status")
    assert st["run"]["run_id"] == rid and st["run"]["result"] == "확인대기" and st["waiting_reviews"] == 1, st

    # 관리자 답: retry 는 retry_count 필수, 두 번 답하면 409
    assert call(base, "POST", f"/reviews/{rv['review_id']}", {"answer": "retry"})[0] == 422
    assert call(base, "POST", f"/reviews/{rv['review_id']}", {"answer": "accept"})[0] == 200
    assert call(base, "POST", f"/reviews/{rv['review_id']}", {"answer": "accept"})[0] == 409

    code, res = call(base, "GET", f"/results?run_id={rid}")
    assert code == 200 and res["count"] == 1 and res["items"][0]["stage"] == "B1_slag", res

    # 3) 팔이 움직이는 동안 상태가 '끊김'이 아니어야 함 (f5151ef3 회귀)
    assert post("robot_state", {"run_id": rid, "actual_joint": [0, 0, 0, 0, 0], "link_status": "connected",
                                "moving": True})[0] == 200
    code, st = call(base, "GET", "/status")
    assert st["link_status"] == "connected" and st["robot"]["moving"], st

    assert post("run_end", {"run_id": rid, "result": "통과"})[0] == 200
    code, pr = call(base, "GET", f"/progress?run_id={rid}")
    assert pr["runs"][0]["result"] == "통과" and pr["summary"]["passed"] == 1, pr

    # 4) 틀린 값은 저장하지 않고 422 / 404
    assert post("step", {"run_id": rid, "node": "없는노드"})[0] == 422          # 허용 값 밖
    assert post("inspection", {"run_id": rid, "stage": "B1_slag"})[0] == 422     # 필수 값 빠짐
    assert post("step", {"run_id": 99999, "node": "검출"})[0] == 422             # 없는 run_id (외래키)
    assert post("없는종류", {})[0] == 404
    assert post("step", {"run_id": rid, "node": "검출", "t": "어제"})[0] == 422   # 시각 형식


@contextlib.contextmanager
def server():
    """빈 임시 DB 로 진짜 backend 를 띄우고 주소를 준다. 실패하면 서버 로그 끝을 보여 준다.
    backend 의 파이썬(.venv)으로 띄우므로 이 파일을 다른 파이썬(cv2 있는 것)에서 불러 써도 된다."""
    py = BACKEND / ".venv" / "Scripts" / "python.exe"
    port = free_port()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        env = {**os.environ, "DB_PATH": str(Path(tmp) / "test.db"), "IMAGE_DIR": str(Path(tmp) / "images"),
               "ROBOT_SOURCE": "ingest", "PROCESS_SOURCE": "ingest", "PYTHONIOENCODING": "utf-8"}
        log = open(Path(tmp) / "server.log", "w+", encoding="utf-8")
        srv = subprocess.Popen([str(py if py.exists() else sys.executable), "-m", "uvicorn", "main:app", "--port", str(port)],
                               cwd=BACKEND, env=env, stdout=log, stderr=subprocess.STDOUT)
        base = f"http://127.0.0.1:{port}"
        try:
            for _ in range(100):                       # 서버가 뜰 때까지 최대 10초
                try:
                    call(base, "GET", "/status")
                    break
                except OSError:
                    if srv.poll() is not None:
                        break
                    time.sleep(0.1)
            yield base
        except BaseException:
            log.seek(0)
            print("--- 서버 로그 끝 ---\n" + log.read()[-3000:], file=sys.stderr)
            raise
        finally:
            # 윈도우 .venv 의 python.exe 는 진짜 파이썬을 자식으로 띄우는 런처라 terminate 로는 자식(서버)이 남는다 → 트리째 끔
            if os.name == "nt":
                subprocess.run(["taskkill", "/pid", str(srv.pid), "/T", "/F"], capture_output=True)
            else:
                srv.terminate()
            srv.wait(10)
            log.close()


def main():
    with server() as base:
        run(base)
    print("backend API 통과")


if __name__ == "__main__":
    main()
