# 내 그래프

시뮬레이터 '그래프 실험' 탭의 **저장** 버튼이 그래프 코드를 여기에 `이름.py` 로 남깁니다 (편집기 코드 앞에 import 가 자동으로 붙음).
**내 그래프 불러오기…** 목록에서 고르면 다시 편집기로 불러옵니다.

벤치로 돌리기:

    python llm_check/bench.py --models qwen3.5:9b --graph 이름
    python llm_check/bench.py --models qwen3.5:9b --graph 자동툴 비교용=my_graphs.이름:build

파일 안에 `PROMPT = "..."` 가 있으면 그 시스템 프롬프트로 돌립니다 (`--prompt` 를 주면 그게 우선).
