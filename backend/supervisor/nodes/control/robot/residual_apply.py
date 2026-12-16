"""잔차 보정 적용 (실행할 때 쓰는 쪽): 배운 모델 파일을 읽어서, 목표 경로를 예상 오차만큼 미리 반대로 옮긴다.

팔을 움직이는 코드(backend/supervisor/nodes/real_arm.py, real_run.py …)는 이 파일만 쓰면 된다.
모델을 배우는 쪽(표본 모으기·fit·얼리스톱·기록)은 residual.py 에 있고, 이 파일의 함수를 그대로 다시 내보낸다
(예전처럼 `import residual` 해도 같은 함수).

모델 종류 (predict 가 알아듣는 것)
  v2 · ridge   오차(x, y) = f(위치) + Σ b_j·(관절 j 가 도는 방향),  f = 가우시안 묶음
  kind nn      model_compare.MLP (은닉 2층×32, 여러 개 평균). 입력 = 위치 + 관절 방향 (+ 속도·선분 안 위치·꺾임, + 손목·관절 회전량)
  kind nn_dir  방향 구간별 nn (make_dir_model.py). 구간 모델이 없으면 범용
"""
import functools, json, os, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from robot_paths import calib            # noqa: E402

CENTERS = np.array([(x, y) for x in range(0, 301, 15) for y in range(0, 201, 15)], float)
CLIP = 6.0      # 보정 한계 mm


@functools.lru_cache(maxsize=None)
def _arm():
    """컨트롤러가 쓰는 것과 같은 Arm(펜 축 포함)과 태블릿. 기본 Arm() 을 쓰면 손목 방향 부호가 컨트롤러와 달라짐"""
    from so101_control.controller import ArmController
    from so101_control.frames import Tablet
    tp = json.load(open(calib("tablet_pose.json"))) if os.path.exists(calib("tablet_pose.json")) else {}
    tab = Tablet(**{k: tp[k] for k in ("tilt", "dist", "side", "z", "pen") if k in tp})
    if os.environ.get("RES_SIGNS") == "old":            # 12-12 이전 방식 (기본 Arm, 펜 축 없음) — 실물 A/B 용
        from so101_control.kinematics import Arm
        return Arm(), tab
    return ArmController(tablet=tab).arm, tab


@functools.lru_cache(maxsize=100000)
def joint_signs(x, y, ux, uy):
    """(x, y) 에서 (ux, uy) 쪽으로 갈 때 관절 4개(손목 회전 제외)가 도는 방향 −1..1. 서 있으면 0"""
    if not (ux or uy):
        return (0.0,) * 4
    from so101_control.kinematics import HOME
    arm, tab = _arm()
    ik = lambda bx, by, q: arm.ik(tab.work_to_robot(bx, by, -2.5), -tab.normal, q).q
    q = ik(x, y, HOME)
    return tuple(float(v) for v in np.tanh((ik(x + ux, y + uy, q) - q)[:4] / 0.001))


@functools.lru_cache(maxsize=100000)
def joint_more(x, y, ux, uy):
    """추가 입력 5개: 손목 회전 각(°/90) + 관절 4개가 1 mm 갈 때 도는 양(°/mm, 그릴 경로로 미리 계산 = 예상 관절 지연의 몫). 서 있으면 각만"""
    from so101_control.kinematics import HOME
    arm, tab = _arm()
    ik = lambda bx, by, q: arm.ik(tab.work_to_robot(bx, by, -2.5), -tab.normal, q).q
    q = ik(x, y, HOME)
    rate = np.zeros(4) if not (ux or uy) else np.degrees(ik(x + ux, y + uy, q) - q)[:4]
    return (float(np.degrees(q[4]) / 90.0), *(float(v) for v in rate))


def features(pos, u, sig):
    pos, u = np.atleast_2d(pos), np.atleast_2d(u)
    g = np.exp(-((pos[:, None, :] - CENTERS[None]) ** 2).sum(-1) / (2 * sig ** 2))
    g = np.c_[g, np.full(len(pos), 3.0)]      # 마지막 = 어디서나 같은 몫 (벌점이 약해지게 크게)
    S = [joint_signs(*(round(float(v), 3) for v in (*p, *d))) for p, d in zip(pos, u)]
    return np.c_[g, 2.0 * np.array(S)]        # 2 배 = 관절 항은 벌점을 1/4 만


def turn(u, pu):
    """이전 선분 방향 pu → 지금 u 의 꺾임 (cos, sin). 처음 선분은 pu=u (직진)"""
    return float(u @ pu), float(pu[0] * u[1] - pu[1] * u[0])


def xz(speed, s, rem, c, sn):
    """추가 입력 5개: 속도(÷20) · 선분 시작에서 거리(÷30, 최대 2) · 끝까지 거리 · 꺾임 cos·sin"""
    return np.array([speed / 20.0, min(s, 60.0) / 30.0, min(rem, 60.0) / 30.0, c, sn])


def dir_key(u, bins=4):
    """진행 방향 u → 구간 이름 (4구간: +x +y -x -y, 8구간: d0..d7 (45° 마다, d0 = +x)). 점 작업(u ≈ 0) = '점'"""
    if np.hypot(*u[:2]) < 0.5:
        return "점"
    k = int(np.round(np.arctan2(u[1], u[0]) / (2 * np.pi / bins))) % bins
    return ["+x", "+y", "-x", "-y"][k] if bins == 4 else f"d{k}"


def predict(model, pos, u=(0.0, 0.0), ctx=None):
    """위치 pos 를 방향 u 로 지날 때의 예상 오차 (mm). 모델이 없거나 꺼져 있으면 0"""
    if model and model.get("kind") == "nn_dir" and model.get("on"):  # 방향 구간별 신경망 (make_dir_model.py): 구간 모델이 없으면 범용
        k = dir_key(u, model["bins"])
        if model.get("motion") and k != "점":                      # 방향 + 동작 종류 (꺾인 곳 근처 / 곧음)
            c = ctx or (20.0, 30.0, 30.0, 1.0, 0.0)
            k += "·꺾임" if (c[3] < np.cos(np.radians(30)) and c[1] < 10) else "·곧음"
        return predict(model["parts"].get(k) or model["general"], pos, u, ctx)
    if model and model.get("kind") == "nn" and model.get("on"):      # 신경망 (model_compare.py 의 MLP, nn_apply.py 가 만듦)
        z = np.r_[np.asarray(pos, float) / 30.0, joint_signs(*(round(float(v), 3) for v in (*pos, *u)))]
        if model.get("extra"):                                       # 속도·선분 안 위치·꺾임 (v3 신경망 11개 입력)
            z = np.r_[z, xz(*(ctx or (20.0, 30.0, 30.0, 1.0, 0.0)))]
        if model.get("more"):                                        # 손목 회전 각 + 관절 회전량/mm (실험: make_variants --only more)
            z = np.r_[z, joint_more(*(round(float(v), 3) for v in (*pos, *u)))]
        out = []
        for p in model["nets"]:
            a = np.tanh(np.tanh(z @ np.array(p[0]) + np.array(p[1])) @ np.array(p[2]) + np.array(p[3]))
            out.append(a @ np.array(p[4]) + np.array(p[5]))
        return np.clip(np.mean(out, axis=0), -CLIP, CLIP)
    if not model or not model.get("on") or model.get("v") != 2:      # v2 = 관절 방향 모델
        return np.zeros(2)
    return np.clip(features(pos, u, model["sig"]) @ np.asarray(model["w"]), -CLIP, CLIP)[0]


def segments(pts):
    for a, b in zip(pts[:-1], pts[1:]):
        a, b = np.asarray(a, float), np.asarray(b, float)
        L = float(np.linalg.norm(b - a))
        if L > 1e-9:                     # 같은 점이 연달아 있으면 건너뜀 (grind_bead 2패스의 되돌아 꺾는 점)
            yield a, b, L, (b - a) / L


def command_path(pts, model, reg=None, step=3.0, speed=20.0):
    """목표 꺾은선 → 팔에 보낼 꺾은선 (예상 오차만큼 반대로, 3점 맞추기 적용)"""
    import register_apply as register3
    out = []
    prev = None
    for a, b, L, u in segments(pts):
        tn = turn(u, u if prev is None else prev)
        prev = u
        for s in np.linspace(0, L, max(2, int(L / step) + 1)):
            p = a + u * s
            c = p - predict(model, p, u, (speed, float(s), float(L - s), *tn))
            out.append(tuple(register3.aim(reg, c) if reg else c))
    return out


def correct_stroke(pts, model, reg, speed=20.0):
    """목표 획 → 팔에 보낼 획 (학습 때와 같은 보정). 점 하나 = 점 작업, 높이(h)가 붙은 점은 손대지 않음"""
    if any(len(p) > 2 for p in pts):
        return pts
    if len(pts) > 1 and not any(True for _ in segments(pts)):
        pts = pts[:1]                    # 모든 점이 같음 → 점 하나로
    if len(pts) == 1:
        import register_apply as register3
        c = np.asarray(pts[0], float) - predict(model, pts[0], (0.0, 0.0), (0.0, 0.0, 0.0, 1.0, 0.0))
        return [tuple(register3.aim(reg, c) if reg else c)]
    return command_path(pts, model, reg, speed=speed)


def load(path):
    return json.load(open(path, encoding="utf-8")) if os.path.exists(path) else None
