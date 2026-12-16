# 대시보드 화면 (index.html + app.js)

이 폴더는 화면 파일입니다. **index.html을 더블클릭해서 열면 동작하지 않습니다.**
라벨 저장·학습·평가는 `backend/supervisor/nodes/detection/training/app.py` 서버가 하므로 서버를 먼저 실행해야 합니다.

## 실행 방법

1. 저장소 루트(`FullbodyTwist`)에서 서버 실행

   ```powershell
   .venv_yolo\Scripts\python.exe backend\supervisor\nodes\detection\training\app.py
   ```

2. 브라우저에서 http://127.0.0.1:5055/ 열기
3. 끝낼 때는 서버를 실행한 터미널에서 Ctrl+C

## 필요한 것

- `.venv_yolo` (Python 3.12, CUDA torch, ultralytics, flask). git에 없으므로 다른 PC에서는 직접 설치
- `backend/supervisor/nodes/detection/training/core/` 폴더, `app.js` (화면이 같이 사용)

## 사용 순서

1. **데이터**: 폴더를 가져오거나 새 버전 만들기 (방식: 박스 / 영역(세그멘테이션)) → 자동 라벨
2. **검수**: 라벨 수정 후 승인 (승인된 이미지만 학습에 사용)
   - 박스: 드래그로 그리기, 모서리로 크기 조절
   - 영역: V 선택, P 다각형, R 사각형, 점 드래그/더블클릭/우클릭
   - 공통: 1~5 클래스, Del 삭제, S 저장, A 승인+다음, ←→ 이동
3. **학습**: 버전·에폭·해상도 선택 후 시작
4. **결과**: 지표와 오검출/미검출 확인 → 문제 이미지를 고쳐 다시 학습

자세한 내용은 `../README.md` 참고.
