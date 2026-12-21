"""설정 한 곳에 모으기.

팀원 코드가 준비되면 여기 스위치 두 개만 바꾸면 된다.
  ROBOT_SOURCE   : fake (내장 가짜 세계) | sim_server (팀원 서버를 기록기가 폴링, 개발용)
                 | sim_ws (백엔드가 팀원 서버 WebSocket /ws/robot 을 직접 구독. 모터 5개 goal/actual)
                 | ingest (다른 프로그램이 /ingest/robot_state 로 보냄)
  PROCESS_SOURCE : fake (내장 가짜 세계) | result_files (공정 결과 파일, 팀원 시험용) | ingest (슈퍼바이저가 /ingest 로 보냄)
  실물 작업은 둘 다 ingest. 그러면 기록기(recorder.py)는 할 일이 없고 FastAPI 가 받아서 저장한다.

환경변수로 바꿔도 되고, 아래 기본값을 직접 고쳐도 된다.
  Windows PowerShell 예:  $env:ROBOT_SOURCE="sim_server"
"""
import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent

# backend/.env 파일의 값을 환경변수로 읽어온다 (이미 설정된 환경변수가 있으면 그게 우선)
from dotenv import load_dotenv
load_dotenv(BASE_DIR / ".env")

# --- 저장소 ---
DB_PATH = Path(os.getenv("DB_PATH", BASE_DIR / "data" / "work.db"))
# 대시보드 DEMO 모드용 시연 DB·사진 폴더. 요청에 ?source=demo 가 붙으면 DB_PATH 대신 이쪽을 읽는다 (main.py 의 DataSourceMiddleware)
DEMO_DB_PATH = Path(os.getenv("DEMO_DB_PATH", BASE_DIR / "data" / "past_demo" / "work.db"))
DEMO_IMAGE_DIR = Path(os.getenv("DEMO_IMAGE_DIR", BASE_DIR / "data" / "past_demo" / "images"))

# --- 데이터를 어디서 받나 (스위치) ---
ROBOT_SOURCE = os.getenv("ROBOT_SOURCE", "fake")
PROCESS_SOURCE = os.getenv("PROCESS_SOURCE", "fake")

# --- 팀원 쪽 주소·경로 (참고 코드 기준, 확정 전) ---
SIM_SERVER_URL = os.getenv("SIM_SERVER_URL", "http://localhost:8770")
RESULT_DIR = Path(os.getenv("RESULT_DIR", BASE_DIR / "data" / "results"))
# 로봇이 찍은 사진 파일을 두는 폴더 (DB 에는 이 폴더 기준 경로만 적는다. data/ 는 git 에 안 올라간다)
IMAGE_DIR = Path(os.getenv("IMAGE_DIR", BASE_DIR / "data" / "images"))

# --- 온습도 (기상청 거제 294 데이터셋, tools/kma_env_dataset.py 로 만듦) ---
#   과거 날씨 달력에 쓰고, 가짜 온습도 센서(sources/env_stub.py)가 이 데이터에서 그 달의 범위를 정한다
ENV_DATASET = Path(os.getenv("ENV_DATASET", BASE_DIR / "datasets" / "kma_geoje_294_2025.csv"))
ENV_STUB_MONTH = int(os.getenv("ENV_STUB_MONTH", "0")) or None   # 가짜 센서가 흉내 낼 달 (0 = 지금 달)

# --- 주기 ---
RECORD_HZ = float(os.getenv("RECORD_HZ", "10"))   # 기록기가 로봇 상태를 저장하는 횟수/초
LIVE_HZ = float(os.getenv("LIVE_HZ", "10"))       # /ws/live 가 화면으로 보내는 최대 횟수/초
OFFLINE_SEC = float(os.getenv("OFFLINE_SEC", "1.0"))  # 이 시간 넘게 새 상태가 없으면 '끊김'

# --- 버전 표시 (runs 표에 남음) ---
DETECTOR_VERSION = os.getenv("DETECTOR_VERSION", "yolo-v3")
MOTION_MODEL_VERSION = os.getenv("MOTION_MODEL_VERSION", "nn-v2")

# --- LLM 고르기 (Q&A, 보고서에서만 사용) ---
# 기본은 이 PC 의 로컬 Ollama(qwen3:8b). Gemini 로 되돌리려면 .env 에  LLM_PROVIDER=gemini
LLM_PROVIDER = os.getenv("LLM_PROVIDER", "ollama").strip().lower()
OLLAMA_URL = os.getenv("OLLAMA_URL", "http://localhost:11434")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "qwen3:8b")
OLLAMA_TIMEOUT_SEC = float(os.getenv("OLLAMA_TIMEOUT_SEC", "180"))   # 한 번 부르는 최대 시간
OLLAMA_KEEP_ALIVE = os.getenv("OLLAMA_KEEP_ALIVE", "30m")            # 모델을 메모리에 올려 두는 시간 (다음 질문이 빨라짐)

# --- Gemini (LLM_PROVIDER=gemini 일 때만 사용) ---
# 키는 여기 적지 말고 backend/.env 파일에 넣는다:  GEMINI_API_KEY=...
# 무료 등급은 보낸 내용이 Google 제품 개선에 쓰일 수 있음 (민감한 데이터 주의)
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.8-flash")
GEMINI_THINKING = os.getenv("GEMINI_THINKING", "low")   # 생각 정도 low / high. 비우면 모델 기본값 (느림)