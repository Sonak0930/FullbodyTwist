"""실험 종류별 기록: runs_real/ 에 저장된 결과 파일을 읽어 표로 만든다 (따로 적는 장부 없음 → 파일이 생기면 자동으로 올라옴).
records.html 이 /api/experiments 로 읽는다. 잔차학습 회차 표는 지금처럼 학습기록/기록.md.

새 실험은 여기를 안 고쳐도 됨: runs_real/<종류>_월일_시분.json 으로 저장하면 새 목록이 생김.
  {"title": "목록 이름", "model": "쓴 모델", "cols": [...], "rows": [[...]]} → 그 표 그대로 (model 은 열로 붙음)
  cols/rows 가 없으면 파일의 숫자·글자 값들을 한 줄로.

    python backend/supervisor/nodes/control/calibration/experiments.py            # 터미널에서 보기 + 자체 확인
"""
import glob, json, os, re
import numpy as np

import sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))
ROOT = __import__("robot_paths").CALIB_DIR      # control/calib_data (학습기록 · runs_real)


def when(path):
    m = re.search(r"_(\d\d)(\d\d)_(\d\d)(\d\d)", os.path.basename(path))
    return f"{m[1]}-{m[2]} {m[3]}:{m[4]}" if m else "-"


def f2(v):
    return "-" if v is None else f"{v:.2f}"


def rl(d):
    gens = len(d["generations"])
    base = d.get("base_model")
    kind = (base or {}).get("kind", "ridge")
    basetxt = {"none": "보정 없음", "nn": "신경망 보정"}.get(kind) or ("릿지" + (f" σ{base['sig']:.0f} λ{base['lam']:.0f} n{base['n']}" if base and base.get("sig") else ""))
    model = ("CEM 정책 탐색 (값 4개)" if gens else "학습 없음") + " + 바탕 " + basetxt
    rows = []
    for name in ("기본", "학습"):
        r = [e for e in d["episodes"] if e["tag"] == "final_" + name]
        if r and (gens or name == "기본"):                       # 세대 0 = 학습 없이 선만 확인
            m = {k: float(np.mean([e[k] for e in r])) for k in ("cost", "dev", "extra", "missing", "press", "p")}
            rows.append([name if gens else "선 확인", gens, f2(m["cost"]), f2(m["dev"]), f2(m["extra"]),
                         f"{m['missing'] * 100:.0f}%", f2(m["press"]), f2(m["p"]), model])
    return rows or [["중단", gens, "-", "-", "-", "-", "-", "-", model]]


def line(d):
    p0, p1 = np.array(d["from"]), np.array(d["to"])
    L = float(np.linalg.norm(p1 - p0))
    u = (p1 - p0) / L
    a = np.array(d["pen"], float)
    a = a[a[:, 2] > 0]
    s, e = (a[:, :2] - p0) @ u, (a[:, :2] - p0) @ np.array([-u[1], u[0]])
    e = e[(s >= 0) & (s <= L)]
    return [[f"{tuple(map(int, p0))}→{tuple(map(int, p1))}", d["press"], d["speed"], d.get("lead", 0),
             f2(float(np.sqrt(np.mean(e ** 2)))) if len(e) else "-", len(e)]]


def hover(d):
    from hover_check import analyze
    return [[h, n, f2(rest), f2(rep), d.get("missed", {}).get(str(h), 0)] for h, (n, _, rest, rep) in analyze(d["rows"]).items()]


KINDS = [  # 이미 있는 실험: (제목, 파일 무늬, 열, 파일 → 줄)
    ("강화학습 · 선 확인", "rl_*.json", ["구분", "세대", "비용", "어긋남 mm", "안 시킨", "빠짐", "필압차", "평균 필압", "모델"], rl),
    ("펜 흔들림 (정·역방향)", "wobble_*.json", ["메모", "누름", "방향 차이 mm", "반복 차이 mm"],
     lambda d: [[d.get("note") or "-", d["press"], f2(d["dir"]), f2(d["rep"])]]),
    ("펜 높이 맞추기", "height_*.json", ["위치", "처음 닿음 mm", "필압 0.2 높이 mm", "틸트"],
     lambda d: [[f"({r['at'][0]}, {r['at'][1]})", r["first"], r["at_p"], str(r.get("tilt") or "-")] for r in d["rows"]]),
    ("높이 확인 (사이 점 필압)", "heightv_*.json", ["위치", "필압"], lambda d: [[f"({x}, {y})", f2(p)] for x, y, p in d["rows"]]),
    ("호버 대 접촉", "hover_check_*.json", ["호버 높이 mm", "표본", "남는 차이 mm", "반복 차이 mm", "못 읽음"], hover),
    ("3점 맞추기", "reg_*.json", ["밀림 x mm", "밀림 y mm", "회전 °", "누름"],
     lambda d: [[f"{np.mean([m[0] for m in d['meas']]) - 150:+.1f}", f"{np.mean([m[1] for m in d['meas']]) - (50 + 60 + 155) / 3:+.1f}",
                 f"{np.degrees(d['theta']):+.2f}", d["press"]]]),
    ("직선 긋기", "line_*.json", ["선", "누름", "속도", "내려앉기", "옆 어긋남 mm", "접촉 표본"], line),
    ("캘리브레이션", "calib_*.json", ["빗나감 전 mm", "빗나감 후 mm"], lambda d: [[f2(d["miss_mm"]["before"][0]), f2(d["miss_mm"]["after"][0])]]),
    ("점 찍기", "dot_*.json", ["목표", "빗나감 mm", "필압"],
     lambda d: [[d["target"]["label"], f2(h.get("err")), f2(h.get("pressure"))] for h in d["hits"]]),
]


def residual_models(root):
    """잔차학습 회차마다 그때 쓴 모델 (학습기록/NN_*.json)"""
    rows = []
    for path in sorted(glob.glob(os.path.join(root, "학습기록", "[0-9]*.json")), reverse=True):
        m = json.load(open(path, encoding="utf-8"))["model"]
        nn = m.get("kind") == "nn"
        rows.append([when(path), int(os.path.basename(path)[:2]), "신경망 (은닉 2층×32, 3개 평균)" if nn else "릿지 회귀 (위치 RBF 15 mm 간격 + 관절 회전 방향)",
                     "-" if nn else m["sig"], "-" if nn else m["lam"], m["n"], m["cv"], "켬" if m["on"] else "끔"])
    cols = ["시각", "회차", "모델", "σ mm", "λ", "표본", "처음 보는 선 예상 오차", "보정"]
    return [{"title": "학습에 쓴 모델 (잔차학습)", "cols": cols, "rows": rows}] if rows else []


def generic(d):
    """모르는 종류의 파일 → (열, 줄들)"""
    if "cols" in d and "rows" in d:
        cols, rows = d["cols"], d["rows"]
    else:
        flat = {k: (round(v, 3) if isinstance(v, float) else v) for k, v in d.items()
                if isinstance(v, (int, float, str)) and k not in ("title", "time", "model")}
        cols, rows = list(flat) or ["내용"], [list(flat.values()) or ["파일 참고"]]
    if d.get("model"):
        cols, rows = cols + ["모델"], [list(r) + [str(d["model"])] for r in rows]
    return cols, rows


def summarize(root=ROOT):
    out, used = {}, set()

    def add(title, cols, rows):
        out.setdefault((title, tuple(cols)), {"title": title, "cols": ["시각"] + list(cols), "rows": []})["rows"].extend(rows)

    for title, pattern, cols, make in KINDS + [(None, "*.json", None, None)]:      # 마지막 = 위에 없는 모든 종류
        for path in sorted(glob.glob(os.path.join(root, "runs_real", pattern)), reverse=True):     # 최신부터
            if path in used:
                continue
            used.add(path)
            name = title or re.sub(r"(_\d+)+$", "", os.path.splitext(os.path.basename(path))[0])
            try:
                d = json.load(open(path, encoding="utf-8"))
                if d.get("backend") == "fake":
                    continue
                if make:
                    c, rows = cols, make(d)
                else:
                    name, (c, rows) = d.get("title") or name, generic(d)
                add(name, c, [[when(path)] + list(r) for r in rows])
            except Exception as e:                       # 파일 하나 때문에 표 전체가 죽지 않게
                add(name, ["내용"], [[when(path), f"못 읽음: {type(e).__name__}"]])
    return residual_models(root) + list(out.values())


if __name__ == "__main__":
    import sys, tempfile
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "robot"))   # 로봇 구동·연결 코드 (control/robot)
    os.chdir(__import__("robot_paths").CALIB_DIR)   # 보정 데이터 폴더(control/calib_data)에서 실행 (예전엔 Sim-to-Real 에서 실행하던 약속)
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    for t in summarize():
        print(f"== {t['title']} ({len(t['rows'])}줄) · {t['rows'][0][:4]}")
    assert when("runs_real/rl_1209_1057.json") == "12-09 10:57" and when("calib_1208_152610.json") == "12-08 15:26"
    assert not any("못 읽음" in str(r) for t in summarize() for r in t["rows"]), "못 읽은 파일 있음"
    with tempfile.TemporaryDirectory() as tmp:           # 처음 보는 종류가 저절로 새 목록이 되는지
        os.makedirs(os.path.join(tmp, "runs_real"))
        for name, data in (("newthing_1210_0900", {"score": 1.23456}),
                           ("angle_1210_0901", {"title": "각도", "model": "m1", "cols": ["도"], "rows": [[5]]})):
            json.dump(data, open(os.path.join(tmp, "runs_real", name + ".json"), "w"))
        got = {t["title"]: t["rows"] for t in summarize(tmp)}
        assert got == {"newthing": [["12-10 09:00", 1.235]], "각도": [["12-10 09:01", 5, "m1"]]}, got
    print("ok")
