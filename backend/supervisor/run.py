"""실행: 저장소 루트에서
    python -m backend.supervisor.run <이미지> [--backend http://localhost:8010] [--tile S-c40-r03] [--depth 깊이.png] [--detect labels|base|finetune] [--arm sim] [--humidity 90] [--fail 0,3] [--conf 0.25]
                             [--measure salt=120,oil=1,blast_fail=1,pinholes=0]
"""
import argparse
from datetime import datetime
from pathlib import Path

from .supervisor import Supervisor, DEFAULT_TILES
from .nodes.detection import DetectionNode
from .nodes.decision import DecisionNode
from .nodes.gate import GateNode, DeviceSensor, StubSensor
from .nodes.control import ControlNode, StubArm, SO101Arm, TabletMirror, is_mirrored
from .nodes.control.node import QUADRANTS, quadrant_region
from .nodes.inspection import Gauge, DEFAULTS as MEASURE_DEFAULTS
from .backend_link import BackendLink


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('image')
    ap.add_argument('--tile', help='작업 칸 ID (예: S-c40-r03). 없으면 옆의 hull_<ID>.json 또는 파일 이름에서 찾음')
    ap.add_argument('--tiles', default=str(DEFAULT_TILES), help='칸 목록 JSON (기본 KCS kcs_tiles.json)')
    ap.add_argument('--no-tiles', action='store_true', help='칸 목록 확인 끄기 (ID만 사용)')
    ap.add_argument('--depth', help='깊이 지도 파일 (16비트 PNG, mm). 없으면 칸 목록의 3D 정보로 시뮬레이션 깊이를 만듦')
    ap.add_argument('--no-sim-depth', action='store_true', help='시뮬레이션 깊이 끄기 (깊이 없이 실행)')
    ap.add_argument('--detect', choices=['labels', 'base', 'finetune'], default='finetune',
                    help='탐지 방식 (대시보드 탐지 선택과 같음). labels: 정답 라벨 / base: YOLO (기본, 다운받은 YOLO-World) / '
                         'finetune: YOLO (파인튜닝, 셀 라벨로 학습한 최신). 기본 finetune')
    ap.add_argument('--weights', help='가중치 직접 지정 (주면 --detect 무시). 예: nodes/detection/weights/roboflow_v3.pt')
    ap.add_argument('--conf', type=float, default=0.25)
    ap.add_argument('--no-rules', action='store_true', help='규칙 기반(spatter 블랍·색 분할) 박스 끄기')
    # 환경: 기본은 현장 장치 온습도 센서(device/env_sensor, 지금은 기상청 거제 작년 이날·이 시각 날씨). --temp/--humidity 를 주면 그 값으로 고정
    ap.add_argument('--temp', type=float, default=None)
    ap.add_argument('--humidity', type=float, default=None)
    ap.add_argument('--env-at', default=None, help='센서 기준 시각 고정 (예 2026-12-14T13). 없으면 지금 시각')
    ap.add_argument('--arm', choices=['stub', 'sim', 'real'], default='stub',
                    help='stub: 기록만 / sim: 가상 SO-101 / real: 실물 SO-101 (--port 필요)')
    ap.add_argument('--port', help='실물 SO-101 포트 (예: COM5)')
    ap.add_argument('--quadrant', choices=list(QUADRANTS), default='full',
                    help='태블릿이 보여 주는 작업 구역 (q1~q4 = 칸의 4분의 1을 2배로). 그 구역의 대상만 작업하고 팔도 그 구역 기준으로 긋는다')
    ap.add_argument('--residual', default='residual_p20.json',
                    help='실물 획 보정 잔차 모델 (control/calib_data 폴더). none = 3점 맞추기·잔차 보정 끔 (real_run.py 와 같음)')
    ap.add_argument('--arm-speed', type=float, help='공구를 누른 채 긋는 속도 mm/s (기본 so101_control 값 20)')
    ap.add_argument('--fast', action='store_true',
                    help='공구별 빠른 설정 (nodes/control/node.py FAST_TOOLS): 블라스트·진공·스프레이 40 mm/s 등속, 획 사이 낮게 뜸 등. 기본 꺼짐')
    ap.add_argument('--tablet', nargs='?', const='http://localhost:8770',
                    help='stub/sim 팔의 공구 선택·획을 태블릿 화면에 보여 줌 (시뮬레이터 서버 주소, 생략하면 http://localhost:8770)')
    ap.add_argument('--tablet-speed', type=float, default=100.0, help='태블릿 화면에 긋는 속도 mm/s')
    ap.add_argument('--fail', default='', help='로봇이 실패한 것으로 흉내낼 작업 id, 쉼표 구분')
    ap.add_argument('--demo', type=int, help='녹화용 짧은 시연: 단계마다 작업 1개씩, 모두 N개 하고 끝 (예: 3)')
    ap.add_argument('--max-attempts', type=int, default=5, help='한 단계 최대 작업 횟수, 넘으면 일시 중단 후 관리자 확인 요청')
    ap.add_argument('--pass-pct', type=float, default=10.0, help='남은 결함 비율(%%)이 이 값 이하면 done')
    ap.add_argument('--measure', default='', help='모의 측정 초기값 덮어쓰기 k=v 쉼표 구분. 키: ' + ', '.join(MEASURE_DEFAULTS))
    ap.add_argument('--backend', help='노드 기록을 보낼 백엔드 주소 (예: http://localhost:8010). 없으면 안 보냄')
    ap.add_argument('--wait-review', action='store_true', help='관리자 확인 요청을 낸 뒤 대시보드 답을 기다렸다가 이어서 진행 (--backend 필요)')
    ap.add_argument('--no-backend-images', action='store_true', help='백엔드에 사진은 보내지 않기')
    ap.add_argument('--render', action='store_true',
                    help='작업 후 영상을 대시보드 공구 렌더러(SurfaceWorkRenderer)로 그림. frontend 개발 서버 필요')
    ap.add_argument('--render-url', default=None, help='렌더 페이지 주소 (기본 http://localhost:5174/render.html)')
    ap.add_argument('--render-show', action='store_true', help='헤드리스로 띄우지 않고 출력된 주소를 직접 브라우저로 염')
    a = ap.parse_args()

    # 탐지기를 팔 연결보다 먼저 만든다: 가중치가 없어 여기서 멈추면 8770 포트를 넘겨받기 전이라 돌려줄 필요가 없다
    # (2026-12-21: 팔을 먼저 잡고 탐지기에서 오류가 나 8770이 external=supervisor 로 남았음)
    detector = DetectionNode(a.detect, weights=a.weights, conf=min(a.conf, 0.2), rules=not a.no_rules)
    fail = [int(x) for x in a.fail.split(',') if x.strip()]
    arm = StubArm(fail_ids=fail) if a.arm == 'stub' else SO101Arm(a.arm, port=a.port, speed=a.arm_speed, residual=a.residual)
    mirror = is_mirrored(a.tile or Path(a.image).stem)
    if a.arm != 'stub':
        arm.mirror, arm.quadrant = mirror, a.quadrant
        arm.fast = a.fast
    if a.tablet:
        if a.arm == 'real':
            raise SystemExit('--tablet 은 stub/sim 전용이에요. 실물 팔은 펜이 화면에 닿는 대로 pen_hid.py 가 보냅니다')
        arm = TabletMirror(arm, a.tablet, a.tablet_speed)
    render = None
    if a.render:
        from .render_bridge import DashboardRender, DEFAULT_PAGE
        render = DashboardRender(a.render_url or DEFAULT_PAGE, show=a.render_show)
    detector.region = quadrant_region(a.quadrant, mirror)
    sv = Supervisor(
        capture_after=render,
        detector=detector,
        decision=DecisionNode(min_conf=a.conf),
        gate=GateNode(
            StubSensor(22.0 if a.temp is None else a.temp, 55.0 if a.humidity is None else a.humidity)
            if a.temp is not None or a.humidity is not None
            else DeviceSensor(datetime.fromisoformat(a.env_at) if a.env_at else None)),
        control=ControlNode(arm),
        max_attempts=a.max_attempts,
        pass_pct=a.pass_pct,
        tiles=None if a.no_tiles else a.tiles,
        sim_depth=not a.no_sim_depth,
        gauge=Gauge(**_kv(a.measure)),
        wait_review=a.wait_review,
        demo=a.demo,
        quadrant=a.quadrant,
        backend=BackendLink(a.backend, send_images=not a.no_backend_images,
                            source='real' if a.arm == 'real' else 'fake') if a.backend else None,
    )
    try:
        depth = None
        if a.depth:
            import cv2, numpy as np
            depth = cv2.imdecode(np.fromfile(a.depth, np.uint8), cv2.IMREAD_UNCHANGED).astype(np.float32)
        run, out = sv.run(a.image, depth=depth, tile_id=a.tile)
    except BaseException:
        sv.bk.finish('stopped', [])                          # 오류·Ctrl+C: DB 에 '진행중'으로 남지 않게 '중단'으로 닫음
        raise
    finally:
        if hasattr(arm, 'close'):
            arm.close()
        if render:
            render.close()
    print(f'\n결과: {out}')


def _kv(text):
    out = {}
    for item in filter(None, (x.strip() for x in text.split(','))):
        k, v = item.split('=', 1)
        if k not in MEASURE_DEFAULTS:
            raise SystemExit(f'--measure: 모르는 키 {k} (가능: {", ".join(MEASURE_DEFAULTS)})')
        out[k] = type(MEASURE_DEFAULTS[k])(float(v)) if not isinstance(MEASURE_DEFAULTS[k], str) else v
    return out


if __name__ == '__main__':
    main()
