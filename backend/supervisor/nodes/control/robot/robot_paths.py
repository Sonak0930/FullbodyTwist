"""로봇 구동 코드가 읽는 파일 위치를 한 곳에 모음 (작업 폴더가 어디든 같은 파일을 읽게).

    CALIB_DIR          보정 파일 폴더: sag.json · tablet_pose.json · joint_map.json · reg.json · residual*.json
                       기본 = control/calib_data (보정 도구들이 여기에 씀). 바꾸려면 환경변수 ROBOT_CALIB_DIR
    TOOL_BUTTONS_JSON  태블릿 화면의 공구 칸 위치 (frontend/dev_simulator/sim_local/tool_buttons.json)
    TABLET_CHROME      태블릿 창 크롬 프로필 (frontend/dev_simulator/.tablet_chrome)
    CALIBRATION        보정 버튼이 띄우는 스크립트 폴더 (control/calibration: calibrate · register3 · residual)
"""
import os

def _repo():
    """저장소 맨 위 = backend 와 frontend 폴더가 함께 있는 곳 (.git 이 없는 압축본에서도 찾게)"""
    d = os.path.dirname(os.path.abspath(__file__))
    while not (os.path.isdir(os.path.join(d, "backend")) and os.path.isdir(os.path.join(d, "frontend"))):
        up = os.path.dirname(d)
        if up == d:
            raise RuntimeError("저장소 맨 위(backend·frontend 폴더가 있는 곳)를 못 찾았어요")
        d = up
    return d


REPO = _repo()
DEV_SIM = os.path.join(REPO, "frontend", "dev_simulator")   # 개발 시뮬레이터 (화면 sim_local · 서버 server)
CALIB_DIR = os.environ.get("ROBOT_CALIB_DIR") or os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "calib_data")   # control/calib_data
CALIBRATION = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "calibration")   # 보정·점검 스크립트 (control/calibration)
TOOL_BUTTONS_JSON = os.path.join(DEV_SIM, "sim_local", "tool_buttons.json")
TABLET_CHROME = next((p for p in (os.path.join(DEV_SIM, ".tablet_chrome"), os.path.join(REPO, "Sim-to-Real", ".tablet_chrome")) if os.path.isdir(p)),
                     os.path.join(DEV_SIM, ".tablet_chrome"))   # 태블릿 창 크롬 프로필 (펜 위치 보정이 들어 있음)


def calib(name):
    """보정 파일 이름 → CALIB_DIR 안의 전체 경로"""
    return os.path.join(CALIB_DIR, name)
