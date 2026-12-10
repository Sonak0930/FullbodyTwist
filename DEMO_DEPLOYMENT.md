# 세 화면 실행 및 공유

## Windows에서 한 번에 열기

프로젝트 루트의 `start_demos.bat`를 더블클릭합니다. 각 서버가 준비된 후 브라우저에 세 탭이 열립니다. 실행 창에서 Enter를 누르면 세 서버가 종료됩니다.

| 화면 | 주소 | 실행 환경 |
| --- | --- | --- |
| brushset_test | http://127.0.0.1:8769/index.html | 정적 파일 서버 |
| pipeline | http://127.0.0.1:5055/ | `.venv_yolo`의 Flask/YOLO |
| simulator | http://127.0.0.1:8770/index.html | `.venv_sim`의 Python API, 가상 로봇 |

첫 실행 전에는 Python과 각 폴더의 의존성을 설치해야 합니다. `pipeline/README.md`, `simulator/README.md`를 참조하세요. BAT는 이미 준비된 환경을 자동으로 실행하며, Python 런타임이나 모델을 설치하지 않습니다. 로컬 가상환경은 PC의 Python 경로에 묶여 있으므로 **Google Drive에 `.venv_yolo`와 `.venv_sim`을 그대로 복사하는 방식은 이식성이 없습니다.** 받는 PC에서 가상환경을 새로 만들거나, 별도의 Windows 실행 파일 패키징이 필요합니다. 로그는 `%TEMP%\fullbodytwist-demos`에 저장됩니다. 포트 8769, 5055, 8770이 사용 중이면 실행을 중단합니다.

## 링크로 공유하려면

- `brushset_test`: HTML/JS/이미지 파일을 정적 웹 호스팅에 배포할 수 있습니다. Google Drive 공유 링크는 웹 호스팅 주소가 아닙니다.
- `pipeline`: 이미지 업로드, 라벨 저장, 모델 학습과 평가에 Python/YOLO 서버와 지속 저장소가 필요합니다. GPU 학습까지 공유할 경우 GPU 서버와 접근 제어를 별도로 설계해야 합니다.
- `simulator`: 기본 3D 화면은 정적 사이트로 분리할 여지가 있지만, 그래프 실행, 파일 저장, LLM, 로봇 API는 Python 서버가 필요합니다. 실제 로봇은 로봇이 연결된 PC에서만 제어 가능합니다.

따라서 Drive는 배포 ZIP을 전달하는 용도로 쓰고, 웹 링크가 필요하면 정적 화면과 백엔드를 각각 배포하는 구성이 적합합니다. 공개 배포 전에는 서버의 로컬 파일 접근 및 코드 실행 API를 인증과 작업 격리 없이 노출하지 않아야 합니다.
