"""기록기 (쓰기 담당). 실행: python recorder.py

로봇 상태를 0.1초마다 받아 robot_states 에 쓰고, 공정 기록(runs·steps·inspections·images 등)도 받아 쓴다.
개발·시험용이다. 실물 작업(스위치 둘 다 ingest)에서는 FastAPI 가 /ingest 로 받아 저장한다.
FastAPI(main.py)와는 import 로 묶이지 않는다. DB 파일로만 만난다.

  python recorder.py            실시간으로 계속 기록
  python recorder.py --fast 3   가짜 세계를 기다림 없이 3회 돌려 기록 (화면 개발용)
"""
import argparse
import time

import config
import db
from sources.base import IngestOnly


# config 스위치를 보고 로봇 상태·공정 기록을 어디서 받을지 정한다
def make_sources():
    # 둘 중 하나라도 fake 면 가짜 세계를 하나 만들어 같이 쓴다
    world = None
    if config.ROBOT_SOURCE == "fake" or config.PROCESS_SOURCE == "fake":
        from sources.fake_world import FakeWorld
        world = FakeWorld()

    # 로봇 상태 받을 곳: 가짜 세계 / 팀원 sim_server(개발용) / ingest(robot.py 가 FastAPI 로 보내니 여기선 안 받음)
    if config.ROBOT_SOURCE == "fake":
        robot = world
    elif config.ROBOT_SOURCE == "sim_server":
        from sources.sim_server import SimServerSource
        robot = SimServerSource()
    elif config.ROBOT_SOURCE in ("ingest", "sim_ws"):   # sim_ws 는 FastAPI(main.py)가 직접 구독해서 저장
        robot = None
    else:
        raise SystemExit(f"ROBOT_SOURCE 알 수 없음: {config.ROBOT_SOURCE}")

    # 공정 기록 받을 곳: 가짜 세계 / 결과 파일 / ingest(HTTP로 받으니 여기선 아무것도 안 함)
    if config.PROCESS_SOURCE == "fake":
        process = world
    elif config.PROCESS_SOURCE == "result_files":
        from sources.result_files import ResultFileSource
        process = ResultFileSource()
    elif config.PROCESS_SOURCE == "ingest":
        process = IngestOnly()
    else:
        raise SystemExit(f"PROCESS_SOURCE 알 수 없음: {config.PROCESS_SOURCE}")
    return robot, process


# 끌 때까지 0.1초마다 공정 기록을 확인하고 로봇 상태를 DB에 한 줄씩 쓴다
def run_forever() -> None:
    robot, process = make_sources()
    if robot is None and isinstance(process, IngestOnly):
        print("[recorder] 로봇·공정 둘 다 ingest → FastAPI 가 받아서 저장하므로 기록기는 할 일이 없음")
        return
    period = 1 / config.RECORD_HZ
    last_offline = 0.0
    print(f"[recorder] 시작: 로봇={config.ROBOT_SOURCE}, 공정={config.PROCESS_SOURCE}, "
          f"{config.RECORD_HZ:g}회/초 → {config.DB_PATH}")
    while True:
        t0 = time.monotonic()
        process.poll()                        # 공정 기록 먼저 (작업 시작이면 run_id 가 생김)
        if robot is None:                     # 로봇 상태는 /ingest/robot_state 로 들어옴
            time.sleep(max(0.0, period - (time.monotonic() - t0)))
            continue
        s = robot.read()
        run_id = process.current_run_id()
        if s is not None:
            db.add_state(run_id, s)
        elif t0 - last_offline >= 1.0:        # 끊김은 1초에 한 번만 남긴다
            db.add_state(run_id, {"link_status": "offline"})
            last_offline = t0
        time.sleep(max(0.0, period - (time.monotonic() - t0)))   # 0.1초 간격 맞추기


# 시작점: DB 표를 준비하고, --fast 면 가짜 기록만 빨리 쌓고 끝, 아니면 계속 기록
# recorder.py를 실행했을 때 가장 먼저 도는 시작 부분
# 어떤 방식으로 기록할지 config 스위치 보고 정하고, --fast 옵션이면 가짜 기록만 빨리 쌓고 끝, 아니면 계속 기록 
def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--fast", type=int, default=0, help="가짜 세계를 기다림 없이 N회 돌려 기록")
    # config 스위치를 보지 않고 FakeWorld를 쓰는 실행 옵션(시작 시각을 과거로 잡아서 기록이 지금 시각 근처에서 끝나게 함)
    # fake 스위치만 쓰면 데이터가 쌓일 때까지 실제 시간만큼 기다려야 해서
    # fake 스위치는 나중에 진짜 데이터가 들어오면 갈아 끼우기 위해서
    args = ap.parse_args()
    db.init_db()
    if args.fast:   # 화면 개발용: 기다리지 않고 가짜 작업 N회를 한 번에 기록
        from sources.fake_world import FakeWorld
        from datetime import datetime, timedelta
        w = FakeWorld(start=datetime.now() - timedelta(minutes=6 * args.fast))   # 작업 1회 ≈ 3~6분. 끝이 지금보다 앞서게
        w.run_fast(args.fast, on_state=db.add_state)
        print(f"[recorder] 가짜 작업 {args.fast}회 기록 완료 → {config.DB_PATH}")
        return
    # 지난번에 작업 도중 꺼졌으면 남은 "진행중" 작업을 "기록 끊김"으로 닫는다 (ingest 는 백엔드가 쓰므로 건드리지 않음)
    if config.PROCESS_SOURCE != "ingest":
        n = db.close_stale_runs()
        if n:
            print(f"[recorder] 끝 기록 없는 작업 {n}개 → '{db.RESULT_CUT}'")
    try:   # 실시간 기록, Ctrl+C 로 끈다
        run_forever()
    except KeyboardInterrupt:
        print("\n[recorder] 종료")


if __name__ == "__main__":
    main()