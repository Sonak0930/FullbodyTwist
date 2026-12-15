"""LLM 호출 (Q&A·보고서에서만 쓴다). 기본은 로컬 Ollama(qwen3:8b), LLM_PROVIDER=gemini 로 Gemini 를 쓸 수도 있다.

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
    """지금 쓰는 모델을 부를 수 있는 상태인가 (Gemini 는 키가 있어야 함, Ollama 는 항상 시도)."""
    return True if config.LLM_PROVIDER == "ollama" else bool(config.GEMINI_API_KEY)


def provider_name() -> str:
    return f"Ollama {config.OLLAMA_MODEL}" if config.LLM_PROVIDER == "ollama" else f"Gemini {config.GEMINI_MODEL}"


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


def _gemini_ask(system: str, prompt: str, temperature: float = 0.2) -> str | None:
    """system = 역할·규칙, prompt = 질문 + 기록. 답 문장 또는 None."""
    global last_error
    last_error = None
    if not config.GEMINI_API_KEY:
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


def _gemini_ask_tools(system: str, contents: list, tools: list, run_tool, max_rounds: int = 6,
                      temperature: float = 0.2) -> tuple[str | None, list]:
    """함수 호출 대화 (Gemini).
    contents : [{"role": "user" 또는 "model", "parts": [{"text": "..."}]}, ...]  앞선 대화 + 이번 질문
    tools    : [{"name", "description", "parameters"(없어도 됨)}, ...]  Gemini 에 알려 줄 함수 목록
    run_tool : run_tool(name, args) -> dict.  백엔드가 실제로 DB 를 읽는 함수
    돌려주는 값: (답 문장 또는 None, 부른 함수 목록 [{"name", "args"}])"""
    global last_error
    last_error = None
    calls: list = []
    if not config.GEMINI_API_KEY:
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



# ------------------------------------------------------------ 로컬 Ollama (기본)
def _ollama_chat(messages: list, tools: list | None, temperature: float) -> dict | None:
    """Ollama /api/chat 한 번 부르기. 모델의 message 또는 None."""
    global last_error
    body = {"model": config.OLLAMA_MODEL, "messages": messages, "stream": False,
            "think": False,                       # qwen3 의 '생각' 단계를 끈다 (훨씬 빠름)
            "keep_alive": config.OLLAMA_KEEP_ALIVE,
            "options": {"temperature": temperature}}
    if tools:
        body["tools"] = [{"type": "function", "function": {
            "name": t["name"], "description": t.get("description", ""),
            "parameters": t.get("parameters") or {"type": "object", "properties": {}}}} for t in tools]
    try:
        r = requests.post(config.OLLAMA_URL.rstrip("/") + "/api/chat", json=body, timeout=config.OLLAMA_TIMEOUT_SEC)
        if r.status_code != 200:
            last_error = f"Ollama HTTP {r.status_code}: {r.text[:300]}"
            return None
        return r.json().get("message") or {}
    except requests.ConnectionError:
        last_error = f"Ollama 에 연결 못 함 ({config.OLLAMA_URL}). Ollama 가 켜져 있나요?"
    except Exception as e:
        last_error = f"{type(e).__name__}: {e}"
    return None


def _to_ollama_messages(system: str, contents: list) -> list:
    """Gemini 식 대화(contents) → Ollama 식 messages."""
    msgs = [{"role": "system", "content": system}]
    for c in contents:
        text = "".join(p.get("text", "") for p in c.get("parts", []))
        msgs.append({"role": "assistant" if c.get("role") == "model" else "user", "content": text})
    return msgs


def _ollama_ask(system: str, prompt: str, temperature: float = 0.2) -> str | None:
    msg = _ollama_chat([{"role": "system", "content": system}, {"role": "user", "content": prompt}], None, temperature)
    if msg is None:
        return None
    text = (msg.get("content") or "").strip()
    if not text:
        last_error_set("빈 답")
    return text or None


def last_error_set(text: str):
    global last_error
    last_error = text


def _ollama_ask_tools(system: str, contents: list, tools: list, run_tool, max_rounds: int = 6,
                      temperature: float = 0.2) -> tuple[str | None, list]:
    calls: list = []
    msgs = _to_ollama_messages(system, contents)
    for _ in range(max_rounds):
        msg = _ollama_chat(msgs, tools, temperature)
        if msg is None:
            return None, calls
        tcs = msg.get("tool_calls") or []
        if not tcs:
            text = (msg.get("content") or "").strip()
            if not text:
                last_error_set("빈 답")
            return text or None, calls
        msgs.append({"role": "assistant", "content": msg.get("content") or "", "tool_calls": tcs})
        for tc in tcs:
            fn = tc.get("function") or {}
            name, args = fn.get("name", ""), fn.get("arguments") or {}
            if isinstance(args, str):
                try:
                    import json
                    args = json.loads(args)
                except ValueError:
                    args = {}
            calls.append({"name": name, "args": args})
            try:
                result = run_tool(name, args)
            except Exception as e:
                result = {"error": f"{type(e).__name__}: {e}"}
            import json as _json
            msgs.append({"role": "tool", "tool_name": name, "content": _json.dumps(result, ensure_ascii=False, default=str)})
    last_error_set(f"함수 호출이 {max_rounds}번을 넘어 멈춤")
    return None, calls


# ------------------------------------------------------------ 바깥에서 부르는 입구 (LLM_PROVIDER 로 고른다)
def ask(system: str, prompt: str, temperature: float = 0.2) -> str | None:
    global last_error
    last_error = None
    return _ollama_ask(system, prompt, temperature) if config.LLM_PROVIDER == "ollama" else _gemini_ask(system, prompt, temperature)


def ask_tools(system: str, contents: list, tools: list, run_tool, max_rounds: int = 6,
              temperature: float = 0.2) -> tuple[str | None, list]:
    global last_error
    last_error = None
    if config.LLM_PROVIDER == "ollama":
        return _ollama_ask_tools(system, contents, tools, run_tool, max_rounds, temperature)
    return _gemini_ask_tools(system, contents, tools, run_tool, max_rounds, temperature)


if __name__ == "__main__":
    import sys
    q = " ".join(sys.argv[1:]) or "한 문장으로 자기소개 해줘."
    print(f"[llm] {provider_name()}, 사용 가능 {enabled()}")
    print(ask("한국어로 짧게 답한다.", q) or f"실패: {last_error}")