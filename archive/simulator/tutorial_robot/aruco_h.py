"""카메라 프레임 → 작업 영역 mm 호모그래피 (tablet_weld.html 의 ArUco 4개 사용, M 키로 켜기)."""
import cv2, numpy as np

POS = {0: (-82, -47), 1: (352, -47), 2: (-82, 167), 3: (352, 167)}   # 마커 왼쪽 위 모서리 (작업 영역 mm)
SIZE = 30                                                             # 마커 한 변 (검은 테두리 포함, mm)
_det = cv2.aruco.ArucoDetector(cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50))


def cam_to_work_H(frame):
    gray = frame if frame.ndim == 2 else cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    corners, ids, _ = _det.detectMarkers(gray)
    src, dst = [], []
    for c, i in zip(corners, [] if ids is None else ids.ravel()):
        if int(i) in POS:
            mx, my = POS[int(i)]
            src += c.reshape(4, 2).tolist()                                   # 왼쪽 위 → 오른쪽 위 → 오른쪽 아래 → 왼쪽 아래
            dst += [(mx, my), (mx + SIZE, my), (mx + SIZE, my + SIZE), (mx, my + SIZE)]
    if len(src) < 8:
        raise RuntimeError(f"마커가 {len(src) // 4}개만 보여요 (2개 이상 필요, 4개 권장)")
    H, _ = cv2.findHomography(np.float32(src), np.float32(dst))
    return H
