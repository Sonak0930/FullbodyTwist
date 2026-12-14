"""Gemini 호출 (Q&A·보고서에서만 쓴다).

ask()       : 질문 + 기록 글을 주면 문장 하나를 돌려준다 (보고서용).
ask_tools() : 함수 호출(function calling). Gemini 가 질문을 읽고 "이 함수를 이 값으로 불러 달라"고 하면
              백엔드가 DB 를 읽어 결과를 돌려주고, 그걸 몇 번 주고받은 뒤 Gemini 가 답 문장을 쓴다 (Q&A 용).
숫자와 사실은 항상 백엔드 함수가 DB 에서 만든다. Gemini 는 어떤 함수를 부를지 고르고 문장만 쓴다.
사진은 보내지 않는다. 무료 등급은 보낸 내용이 Google 제품 개선에 쓰일 수 있기 때문.

키(GEMINI_API_KEY)가 없거나 호출이 실패하면 None 을 돌려주고 last_error 에 이유를 남긴다.
SDK 없이 REST 로 부른다 (requirements 의 requests 만 사용).

  python llm.py "안녕"      키·모델이 맞는지 한 번 불러 보기
"""
import time

import requests

import config

URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
TIMEOUT_SEC = 60
RETRY_WAIT_SEC = (2, 5)   # 서버가 바쁨(503)·내부 오류(500)면 이만큼 쉬고 다시 (2번까지)

last_error: str | None = None   # 마지막 실패 이유 (응답의 llm_error 로 보여 준다)


def enabled() -> bool:
    return bool(config.GEMINI_API_KEY)


def _generate(body: dict) -> dict | None:
    """Gemini 한 번 부르기. 모델의 답(content: {"role": "model", "parts": [...]}) 또는 None."""
    global last_error
    try:
        for wait in (*RETRY_WAIT_SEC, None):
            r = requests.post(URL.format(model=config.GEMINI_MODEL), json=body, timeout=TIMEOUT_SEC,
                              headers={"x-goog-api-key": config.GEMINI_API_KEY})
            if r.status_code not in (500, 503) or wait is None:
                break
            time.sleep(wait)
        if r.status_code != 200:
            last_error = f"HTTP {r.status_code}: {r.text[:300]}"
            return None
        cands = r.json().get("candidates") or []
        if not cands or "content" not in cands[0]:
            last_error = f"답 없음 (finishReason={cands[0].get('finishReason') if cands else '-'})"
            return None
        content = cands[0]["content"]
        content.setdefault("role", "model")
        content.setdefault("parts", [])
        return content
    except Exception as e:   # 네트워크 끊김, 시간 초과, 응답 모양이 다름
        last_error = f"{type(e).__name__}: {e}"
        return None

def _gen_config(temperature: float) -> dict:
    """생성 설정. GEMINI_THINKING(low/high)을 주면 생각(thinking) 정도를 정한다. low 가 더 빠르다."""
    g = {"temperature": temperature}
    if config.GEMINI_THINKING:
        g["thinkingConfig"] = {"thinkingLevel": config.GEMINI_THINKING}
    return g

def _text(content: dict) -> str:
    return "".join(p.get("text", "") for p in content["parts"] if not p.get("thought")).strip()


def ask(system: str, prompt: str, temperature: float = 0.2) -> str | None:
    """system = 역할·규칙, prompt = 질문 + 기록. 답 문장 또는 None."""
    global last_error
    last_error = None
    if not enabled():
        last_error = "GEMINI_API_KEY 없음"
        return None
    content = _generate({
        "systemInstruction": {"parts": [{"text": system}]},
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": _gen_config(temperature),
    })
    if content is None:
        return None
    text = _text(content)
    if not text:
        last_error = "빈 답"
    return text or None


def ask_tools(system: str, contents: list, tools: list, run_tool, max_rounds: int = 6,
              temperature: float = 0.2) -> tuple[str | None, list]:
    """함수 호출 대화.
    contents : [{"role": "user" 또는 "model", "parts": [{"text": "..."}]}, ...]  앞선 대화 + 이번 질문
    tools    : [{"name", "description", "parameters"(없어도 됨)}, ...]  Gemini 에 알려 줄 함수 목록
    run_tool : run_tool(name, args) -> dict.  백엔드가 실제로 DB 를 읽는 함수
    돌려주는 값: (답 문장 또는 None, 부른 함수 목록 [{"name", "args"}])"""
    global last_error
    last_error = None
    calls: list = []
    if not enabled():
        last_error = "GEMINI_API_KEY 없음"
        return None, calls
    contents = list(contents)
    for _ in range(max_rounds):
        content = _generate({
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": contents,
            "tools": [{"functionDeclarations": tools}],
            "generationConfig": _gen_config(temperature),
        })
        if content is None:
            return None, calls
        fcs = [p["functionCall"] for p in content["parts"] if "functionCall" in p]
        if not fcs:                                   # 함수 호출 없이 글만 왔으면 그게 답
            text = _text(content)
            if not text:
                last_error = "빈 답"
            return text or None, calls
        contents.append(content)                      # 모델 차례를 그대로 돌려줘야 한다 (thoughtSignature 포함)
        answers = []
        for fc in fcs:                                # 한 번에 여러 함수를 부를 수도 있다
            name, args = fc.get("name", ""), fc.get("args") or {}
            calls.append({"name": name, "args": args})
            try:
                result = run_tool(name, args)
            except Exception as e:                    # 함수가 실패해도 대화는 이어 간다 (Gemini 가 이유를 보고 다시 시도)
                result = {"error": f"{type(e).__name__}: {e}"}
            fr = {"name": name, "response": result}
            if "id" in fc:
                fr["id"] = fc["id"]
            answers.append({"functionResponse": fr})
        contents.append({"role": "user", "parts": answers})
    last_error = f"함수 호출이 {max_rounds}번을 넘어 멈춤"
    return None, calls


if __name__ == "__main__":
    import sys
    q = " ".join(sys.argv[1:]) or "한 문장으로 자기소개 해줘."
    print(f"[llm] 모델 {config.GEMINI_MODEL}, 키 {'있음' if enabled() else '없음'}")
    print(ask("한국어로 짧게 답한다.", q) or f"실패: {last_error}")