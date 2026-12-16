"""카메라(OAK-D) 확인: 태블릿 ArUco 4개가 보이는지, 1 mm 가 몇 px 인지, 초점이 맞는지 보고 결과를 남깁니다.
real_run 의 카메라 재검사 전에 한 번 하세요. 시뮬레이터 튜토리얼 '실물 첫 연결'이 결과 파일을 읽어 체크합니다.

    python backend/supervisor/nodes/control/calibration/camera_check.py                     # OAK-D (pip install depthai)
    python backend/supervisor/nodes/control/calibration/camera_check.py --camera cv2:0      # 웹캠
    python backend/supervisor/nodes/control/calibration/camera_check.py --camera fake       # 카메라 없이 흐름 확인 (가짜 태블릿 그림)
    python backend/supervisor/nodes/control/calibration/camera_check.py --watch             # 2초마다 다시 찍음 (카메라 위치 맞출 때, Ctrl+C 로 끝)

결과: runs_real/camera_check.json, camera_check_frame.jpg(찍은 그대로), camera_check_top.png(작업 영역을 위에서 본 그림)
좋은 값: 마커 4개 · 1 mm ≥ 3 px (1080p 에서 태블릿이 화면을 꽉 채우면 약 3.5 px) · 선명도 ≥ 25 (대략 기준, 실물에서 다시 정함)
실물 미확인: OAK-D Lite 로 아직 찍어 보지 않았습니다.
"""
import argparse, json, os, sys, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더에서 실행
sys.path.insert(0, os.path.dirname(HERE)); sys.path.insert(0, HERE)
from so101_control.camera_inspect import make_camera, find_H, top_view   # noqa: E402


def check(cam, out):
    import cv2
    frame = cam.grab()
    r = {"ok": False, "camera": getattr(cam, "name", "camera"), "time": time.strftime("%Y-%m-%d %H:%M:%S"),
         "frame_px": [int(frame.shape[1]), int(frame.shape[0])]}
    cv2.imwrite(os.path.join(out, "camera_check_frame.jpg"), frame)
    try:
        H, found = find_H(frame)
    except RuntimeError as e:
        r["error"] = str(e)
        return r
    Hi = np.linalg.inv(H)
    c = cv2.perspectiveTransform(np.float32([[[0, 0]], [[300, 0]], [[300, 200]], [[0, 200]]]), Hi)[:, 0]
    ppm = float(min(np.linalg.norm(c[1] - c[0]), np.linalg.norm(c[2] - c[3])) / 300)
    top = top_view(frame, H, 4.0)
    cv2.imwrite(os.path.join(out, "camera_check_top.png"), top)
    sharp = float(cv2.Laplacian(cv2.cvtColor(top, cv2.COLOR_BGR2GRAY), cv2.CV_64F).var())
    r.update(markers=found, px_per_mm=round(ppm, 2), sharp=round(sharp, 1), work_corners_px=[[round(float(v), 1) for v in p] for p in c])
    probs = []
    if len(found) < 4:
        probs.append(f"마커 {len(found)}개만 보임 (4개 권장)")
    if ppm < 3:
        probs.append(f"1 mm = {ppm:.1f} px 로 작아요 (카메라를 가까이, 3 px 이상)")
    if sharp < 25:          # 대략 기준 (가짜 카메라 ≈ 37). 실물에서 다시 정해야 함
        probs.append(f"선명도 {sharp:.0f} (초점·흔들림 확인, 25 이상)")
    r["ok"] = len(found) >= 2
    r["warnings"] = probs
    return r


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--camera", default="oakd", help="oakd / cv2:0 / file:사진.jpg / fake")
    ap.add_argument("--out", default="runs_real")
    ap.add_argument("--watch", action="store_true")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    if a.camera == "fake":
        from fake_tablet import FakeTabletCamera, Wear
        from so101_control.weld_tools import WeldArmTools
        scn = next(s for s in json.load(open(os.path.join(HERE, "scenarios_weld.json"), encoding="utf-8"))["scenarios"] if s["id"] == "W06")
        cam = FakeTabletCamera(WeldArmTools(world=scn["world"]).surface(), Wear())
    else:
        try:
            cam = make_camera(a.camera)
        except Exception as e:
            r = {"ok": False, "camera": a.camera, "error": f"카메라를 못 열었어요: {type(e).__name__}: {e}", "time": time.strftime("%Y-%m-%d %H:%M:%S")}
            json.dump(r, open(os.path.join(a.out, "camera_check.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
            raise SystemExit(r["error"] + "\n  OAK-D: USB3 포트(파란색)에 꽂고 pip install depthai. 윈도우에서 장치가 안 보이면 Luxonis 드라이버(WinUSB) 확인")
    try:
        while True:
            r = check(cam, a.out)
            json.dump(r, open(os.path.join(a.out, "camera_check.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
            if r["ok"]:
                print(f"마커 {r['markers']} · 1 mm = {r['px_per_mm']} px · 선명도 {r['sharp']}" + ("" if not r["warnings"] else "  ⚠ " + " / ".join(r["warnings"])))
            else:
                print("실패: " + r.get("error", ""))
            if not a.watch:
                break
            time.sleep(2)
    except KeyboardInterrupt:
        pass
    finally:
        cam.close()
    print(f"결과: {os.path.join(a.out, 'camera_check.json')} · 위에서 본 그림: {os.path.join(a.out, 'camera_check_top.png')}")


if __name__ == "__main__":
    main()
