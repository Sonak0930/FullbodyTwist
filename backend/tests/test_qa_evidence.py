"""Q&A 근거 사진 시험: 작업 기록·전후 사진을 DB 에 넣고, /qa 답에 그 사진(DB 경로)이 붙는지 본다.

진짜 백엔드를 빈 임시 DB 로 띄우고, Ollama 대신 가짜 Ollama(이 파일 안의 작은 HTTP 서버)를 붙인다.
가짜 Ollama 는 qwen 처럼 함수 호출(tool_calls)을 하고, 함수 결과를 받으면 그 결과를 근거로 답 문장을 쓴다.
    python backend/tests/test_qa_evidence.py
1) 모델이 photos 를 부른 질문 → 그 사진들이 evidence 로
2) 모델이 run_detail 만 부른 질문 → 서버가 그 작업의 전후 사진을 골라 evidence 로
3) 알림함 질문(review_id) → 그 단계의 전후 사진
4) evidence 의 url 로 사진 본문을 받으면 넣은 바이트와 같다
"""
import contextlib
import json
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_api import call, free_port, server   # noqa: E402  같은 방식으로 서버를 띄운다

PNG = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000"
                    "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082")


class FakeOllama(BaseHTTPRequestHandler):
    """/api/chat: 첫 차례엔 질문을 보고 함수를 고르고, 함수 결과가 오면 그걸 인용해 답한다."""
    seen: list = []

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        FakeOllama.seen.append(body)
        msgs = body["messages"]
        q = next(m["content"] for m in reversed(msgs) if m["role"] == "user")
        tool_msgs = [m for m in msgs if m["role"] == "tool"]
        if tool_msgs:
            msg = {"role": "assistant", "content": f"기록에 따르면 이렇습니다. 근거: {tool_msgs[-1]['content'][:200]}"}
        elif "[기록]" in q:                                  # 알림함 질문: 기록을 붙여 함수 없이 바로 답
            msg = {"role": "assistant", "content": "3회차 뒤에도 남은 결함이 기준보다 많습니다."}
        else:
            run_id = int(q.split("작업 ")[1].split()[0].rstrip("의번"))
            name = "photos" if "사진" in q else "run_detail"
            msg = {"role": "assistant", "content": "",
                   "tool_calls": [{"function": {"name": name, "arguments": {"run_id": run_id}}}]}
        out = json.dumps({"message": msg}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    def log_message(self, *a):
        pass


@contextlib.contextmanager
def fake_ollama():
    srv = ThreadingHTTPServer(("127.0.0.1", free_port()), FakeOllama)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        yield f"http://127.0.0.1:{srv.server_address[1]}"
    finally:
        srv.shutdown()


def fill(base) -> tuple[int, dict]:
    """슈퍼바이저가 보내는 순서대로 작업 하나: 검출 → B1 1·2회차(전·후 사진, 검사) → 관리자 확인."""
    import base64
    post = lambda kind, b: call(base, "POST", f"/ingest/{kind}", b)
    s, r = post("run_start", {"cell_id": "S-c40-r03", "source": "fake"})
    assert s == 200, r
    rid = r["run_id"]
    b64 = base64.b64encode(PNG).decode()
    ids = {}
    post("image", {"run_id": rid, "stage": "A_scan", "kind": "before", "mime": "image/png", "data_base64": b64})
    post("step", {"run_id": rid, "node": "검출", "found_counts": {"B1_slag": 4}, "reason": "슬래그 4개"})
    for a in (1, 2):
        s, r = post("image", {"run_id": rid, "stage": "B1_slag", "kind": "before", "attempt": a, "mime": "image/png", "data_base64": b64})
        assert s == 200, r
        ids[("before", a)] = r["image_id"]
        post("step", {"run_id": rid, "node": "작업", "stage": "B1_slag", "attempt": a, "tool": "치핑 해머(니들 스케일러)",
                      "path_type": "점", "reason": f"{a}회차 작업"})
        s, r = post("image", {"run_id": rid, "stage": "B1_slag", "kind": "after", "attempt": a, "mime": "image/png", "data_base64": b64})
        ids[("after", a)] = r["image_id"]
        post("inspection", {"run_id": rid, "stage": "B1_slag", "attempt": a, "passed": False, "defect_type": "슬래그",
                            "found_count": 4, "left_count": 3 - a, "left_pct": (3 - a) * 25.0, "pass_percentage": 10})
    s, r = post("review", {"run_id": rid, "stage": "B1_slag", "attempt": 2, "reason": "2회 뒤에도 기준 미달",
                           "found_count": 4, "left_count": 1, "left_pct": 25.0, "pass_percentage": 10})
    assert s == 200, r
    ids["review"] = r["review_id"]
    return rid, ids


def run(base):
    rid, ids = fill(base)

    # 1) 사진을 묻는 질문 → 모델이 photos 를 부르고, 그 사진이 evidence 로 (전후 비교: 첫 회차 전, 마지막 회차 후)
    s, r = call(base, "POST", "/qa", {"question": f"작업 {rid} 의 작업 전후 사진 보여 줘"})
    assert s == 200 and r["used_llm"], r
    assert [c["name"] for c in r["calls"]] == ["photos"], r["calls"]
    got = {(e["stage"], e["kind"], e["attempt"]): e for e in r["evidence"]}
    assert ("B1_slag", "before", 1) in got and ("B1_slag", "after", 2) in got, list(got)
    assert ("A_scan", "before", None) in got, list(got)
    e = got[("B1_slag", "after", 2)]
    assert e["image_id"] == ids[("after", 2)] and e["url"] == f"/images/{e['image_id']}"
    assert e["path"] == f"{rid}/{e['image_id']:06d}_B1_slag_after_a2.png", e["path"]      # DB 에 적힌 경로
    assert e["stage_name"] and e["kind_name"] == "작업 후"
    assert r["image_ids"] == [str(x["image_id"]) for x in r["evidence"]]
    # 모델이 받은 함수 결과에도 사진 번호·경로가 있다 (답에 "사진 #번호"로 쓸 수 있게)
    tool_msg = next(m for m in FakeOllama.seen[-1]["messages"] if m["role"] == "tool")
    assert e["path"] in tool_msg["content"], tool_msg
    assert "photos" in [t["function"]["name"] for t in FakeOllama.seen[-1]["tools"]]

    # 2) 사진을 직접 안 물어도 run_detail 로 본 작업의 전후 사진을 서버가 붙인다. run_detail 글에도 사진 줄이 있다
    s, r = call(base, "POST", "/qa", {"question": f"작업 {rid} 은 왜 확인대기야?"})
    assert s == 200 and [c["name"] for c in r["calls"]] == ["run_detail"], r
    kinds = {(e["stage"], e["kind"], e["attempt"]) for e in r["evidence"]}
    assert ("B1_slag", "before", 1) in kinds and ("B1_slag", "after", 2) in kinds, kinds
    assert ("B1_slag", "after", 1) not in kinds, kinds          # 중간 회차는 전후 비교에서 뺀다
    tool_msg = next(m for m in FakeOllama.seen[-1]["messages"] if m["role"] == "tool")
    assert f"#{ids[('after', 2)]} B1_slag 2회차 작업 후" in tool_msg["content"], tool_msg["content"]

    # 3) 알림함 질문 → 그 단계의 전후 사진
    s, r = call(base, "POST", "/qa", {"question": "왜 멈췄어?", "review_id": ids["review"]})
    assert s == 200 and r["used_llm"], r
    assert {(e["stage"], e["kind"]) for e in r["evidence"]} == {("B1_slag", "before"), ("B1_slag", "after")}, r["evidence"]

    # 4) evidence 의 url 로 사진 본문
    import urllib.request
    with urllib.request.urlopen(base + r["evidence"][0]["url"], timeout=5) as f:
        assert f.read() == PNG

    print("[qa-evidence] 통과: photos 선택, run_detail 자동 첨부, 알림함 질문, 사진 본문")


def main():
    with fake_ollama() as url:
        os.environ["OLLAMA_URL"] = url
        os.environ["LLM_PROVIDER"] = "ollama"
        with server() as base:
            run(base)


if __name__ == "__main__":
    main()
