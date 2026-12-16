"""실물 첫 연결 진행 확인 (/api/robot/firstrun). 시뮬레이터 튜토리얼 '실물 첫 연결' 장이 1초마다 읽어 체크를 켭니다.

파일·연결 상태만 보고 판단합니다 (팔을 움직이지 않음). 기준 폴더 = sim_server 를 띄운 곳 (보통 so101_control/).
상태: done(확인됨) · fake(가짜 장치로만 됨) · warn(했지만 확인 필요) · todo(아직) · manual(사람이 눈으로 확인하는 단계)
"""
from __future__ import annotations
import glob, importlib.util, json, os, time


def _j(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


def _age(path):
    try:
        s = time.time() - os.path.getmtime(path)
    except OSError:
        return ""
    return "방금" if s < 90 else f"{int(s // 60)}분 전" if s < 3600 else f"{int(s // 3600)}시간 전" if s < 86400 else time.strftime("%m-%d", time.localtime(time.time() - s))


def _runs(runs_dir):
    out = []
    for p in sorted(glob.glob(os.path.join(runs_dir, "*.json"))):
        if p.endswith(".actual.json") or os.path.basename(p).startswith(("calib_", "press_", "camera_")):
            continue
        j = _j(p)
        if j and isinstance(j.get("meta"), dict):
            out.append((p, j["meta"]))
    return out


def status(link=None, base=None):
    base = base or (os.path.dirname(os.path.abspath(link.map_path)) if link else os.getcwd())
    runs = os.path.join(base, "runs_real")
    S = []

    def add(key, state, detail):
        S.append({"key": key, "state": state, "detail": detail})

    # 0 설치
    mods = {m: importlib.util.find_spec(m) is not None for m in ("serial", "cv2", "depthai")}     # 서보 5개라 LeRobot 은 필요 없음
    miss = [m for m, ok in mods.items() if not ok]
    add("install", "done" if not miss else "todo",
        "pyserial · opencv · depthai 설치됨" if not miss else "없음: " + ", ".join({"serial": "pyserial", "cv2": "opencv-contrib-python"}.get(m, m) for m in miss))

    st = link.state() if link else {}
    src, ids = st.get("source"), list(getattr(link, "ids", []) or [])
    # 1 서보 ID
    if src == "serial" and all(i in ids for i in (1, 2, 3, 4, 5)):
        add("ids", "done", f"{st.get('port')} 에서 ID 1~5 모두 응답" + (" (6번도 응답: 그리퍼가 있는 팔?)" if 6 in ids else ""))
    elif src == "serial":
        add("ids", "warn", f"{st.get('port')} 에서 ID {ids} 만 응답 (빠진 서보: set_servo_ids.py · 케이블 확인)")
    elif src == "fake":
        add("ids", "fake", "가짜 장치로 연결 중 (실물 아님)")
    elif st.get("status") == "external":
        add("ids", "warn", f"{st.get('external')} 가 포트를 쓰는 중이라 지금은 확인 못 함")
    else:
        add("ids", "todo", st.get("msg") or "USB 서보 어댑터 없음")
    # 2 LeRobot 캘리브레이션
    cf = getattr(link, "calib_file", None) if link else None
    add("lerobot_calib", "done" if cf else "todo", f"{os.path.basename(cf)} ({_age(cf)})" if cf else "캘리브레이션 파일 없음 (calibrate_range.py)")
    # 3 관절 방향·0점 (hw_check)
    jm_path = link.map_path if link else os.path.join(base, "joint_map.json")
    jm = _j(jm_path)
    if jm and jm.get("checked"):
        add("hw_check", "done", f"관절 5개 방향 확인 ({jm['checked']}) · sign {list((jm.get('sign') or {}).values())}")
    elif jm:
        add("hw_check", "warn", "joint_map.json 은 있지만 hw_check --nudge 로 방향을 확인한 기록이 없어요")
    else:
        add("hw_check", "todo", "joint_map.json 없음")
    # 4 자동 캘리브레이션
    cals = sorted(glob.glob(os.path.join(runs, "calib_*.json")))
    cj = _j(cals[-1]) if cals else None
    if cj:
        miss = cj.get("miss_mm") or {}
        aft = (miss.get("after") or [None])[0]
        bef = (miss.get("before") or [None])[0]
        good = aft is not None and aft <= 1.5
        state = ("fake" if cj.get("backend") == "fake" else "done" if good else "warn")
        add("calibrate", state, f"빗나감 {bef:.1f} → {aft:.1f} mm ({_age(cals[-1])}, {cj.get('backend')})" if aft is not None and bef is not None else f"보고서 {os.path.basename(cals[-1])}")
    else:
        add("calibrate", "todo", "runs_real/calib_*.json 없음")
    # 5 누르는 깊이
    tp = _j(os.path.join(base, "tablet_pose.json")) or {}
    prs = sorted(glob.glob(os.path.join(runs, "press_*.json")))
    pj = _j(prs[-1]) if prs else None
    if tp.get("press_mm") is not None:
        add("press", "fake" if pj and pj.get("backend") == "fake" else "done",
            f"{tp['press_mm']} mm" + (f" · 직선 접촉 {pj['line_contact']:.0%}" if pj and pj.get("line_contact") is not None else ""))
    else:
        add("press", "todo", "tablet_pose.json 에 press_mm 없음 (기본 1.5 mm 를 씀)")
    # 6 카메라
    cc = _j(os.path.join(runs, "camera_check.json"))
    if cc:
        add("camera", ("fake" if str(cc.get("camera", "")).startswith(("fake", "file")) else "done") if cc.get("ok") else "warn",
            (f"{cc.get('camera')} · 마커 {len(cc.get('markers', []))}개 · 1 mm = {cc.get('px_per_mm', '?')} px · 선명도 {cc.get('sharp', '?')}" if cc.get("ok") else cc.get("error", "실패"))
            + f" ({_age(os.path.join(runs, 'camera_check.json'))})")
    else:
        add("camera", "todo", "runs_real/camera_check.json 없음 (camera_check.py)")
    # 7·8 실행 기록
    rs = _runs(runs)
    hs = [(p, m) for p, m in rs if m.get("halted") and m.get("backend") in ("real", "fake")]
    hr = [x for x in hs if x[1]["backend"] == "real"]
    add("stop_test", "done" if hr else "fake" if hs else "todo",
        f"실물에서 움직이는 중 정지 {len(hr)}번 (마지막: {hr[-1][1]['halted']})" if hr else f"가짜 팔로만 {len(hs)}번 (마지막: {hs[-1][1]['halted']})" if hs else "도중에 멈춘 실행 기록 없음")
    rep = [(p, m) for p, m in rs if m.get("model") == "replay" and m.get("backend") in ("real", "fake")]
    llm = [(p, m) for p, m in rs if m.get("model") != "replay" and m.get("backend") in ("real", "fake")]
    for key, lst in (("replay", rep), ("real_run", llm)):
        real = [x for x in lst if x[1].get("backend") == "real"]
        if real:
            p, m = real[-1]
            add(key, "done", f"실물 {len(real)}번 · 마지막 {os.path.basename(p)} ({m.get('scenario')}, {_age(p)})" + (" · 도중 정지" if m.get("halted") else ""))
        elif lst:
            add(key, "fake", f"가짜 팔로만 {len(lst)}번 (마지막 {os.path.basename(lst[-1][0])})")
        else:
            add(key, "todo", "runs_real/ 에 기록 없음")
    # 9 데이터
    n_ins = n_frames = 0
    real_ins = 0
    for d in glob.glob(os.path.join(runs, "*_inspect")):
        lines = 0
        try:
            with open(os.path.join(d, "inspect.jsonl"), encoding="utf-8") as f:
                for line in f:
                    lines += 1
                    if '"camera": "fake' not in line:
                        real_ins += 1
        except OSError:
            pass
        n_ins += lines
        n_frames += len(glob.glob(os.path.join(d, "*_frame.jpg")))
    add("data", "done" if real_ins else "fake" if n_ins else "todo",
        f"카메라 재검사 기록 {n_ins}건 (실물 카메라 {real_ins}건) · 사진 {n_frames}장 · 실행 {len([x for x in rs if x[1].get('backend') == 'real'])}번 (실물)")
    return {"ok": True, "base": base, "source": src, "steps": S, "t": time.time()}


if __name__ == "__main__":
    for s in status(base=os.getcwd())["steps"]:
        print(f"{s['state']:7s} {s['key']:14s} {s['detail']}")
