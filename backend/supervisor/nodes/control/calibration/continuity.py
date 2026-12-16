"""선 연속성 지표: 목표선 길이 중 펜이 실제로 이어서 닿은 비율, 끊김 수, 가장 긴 끊김, 방향별.
펜 점(태블릿이 읽은 내림 자리)을 각 선분에 사영해, 선분 옆 LAT mm 안에 있는 점의 선분 위 위치를 모으고
이웃 점 사이가 GAP mm 넘게 비면 그만큼을 끊김으로 셈 (점 찍듯 지나간 구간). 선분 양 끝 END mm 는 뺌 (닿고 떼는 자리).

    python backend/supervisor/nodes/control/calibration/continuity.py runs_real/1213_142538_W01.json [더 많은 결과 json]
"""
import json, sys
import numpy as np

LAT, GAP, END = 2.0, 2.0, 2.0
DIRS = ["+x", "+y", "-x", "-y"]


def seg_cover(P, a, b):
    """선분 a→b 하나: (재는 길이, 끊긴 길이, 끊김 목록 [(시작 s, 길이)])"""
    a, b = np.asarray(a, float)[:2], np.asarray(b, float)[:2]
    L = float(np.linalg.norm(b - a))
    if L < 2 * END + GAP:
        return 0.0, 0.0, []
    u = (b - a) / L
    rel = P - a
    s, off = rel @ u, rel @ np.array([-u[1], u[0]])
    s = np.sort(s[(np.abs(off) <= LAT) & (s >= END) & (s <= L - END)])
    edges = np.r_[END, s, L - END]
    gaps = np.diff(edges)
    br = [(float(edges[i]), float(g)) for i, g in enumerate(gaps) if g > GAP]
    return L - 2 * END, float(sum(g for _, g in br)), br


def continuity(points, strokes):
    P = np.asarray(points, float).reshape(-1, 2)
    tot = gap = 0.0
    nb, longest, by_dir = 0, 0.0, {}
    for st in strokes:
        for a, b in zip(st[:-1], st[1:]):
            L, g, br = seg_cover(P, a, b)
            if not L:
                continue
            d = np.subtract(b[:2], a[:2])
            k = DIRS[int(np.round(np.arctan2(d[1], d[0]) / (np.pi / 2))) % 4]
            tot, gap, nb = tot + L, gap + g, nb + len(br)
            longest = max([longest] + [x for _, x in br])
            t = by_dir.setdefault(k, [0.0, 0.0, 0])
            t[0] += L; t[1] += g; t[2] += len(br)
    return {"len_mm": round(tot, 1), "cover": round(1 - gap / tot, 3) if tot else None, "breaks": nb, "longest_mm": round(longest, 1),
            "by_dir": {k: {"cover": round(1 - v[1] / v[0], 3), "breaks": v[2], "len_mm": round(v[0], 1)} for k, v in sorted(by_dir.items())}}


def selftest():
    line = [[[0, 0], [100, 0]]]
    full = [[x, 0.3] for x in np.arange(0, 100, 0.5)]
    r = continuity(full, line); assert r["cover"] == 1.0 and r["breaks"] == 0, r
    dotted = [[x, 0.0] for x in np.arange(0, 100, 5.0)]             # 5 mm 마다 점만 → 대부분 끊김
    r = continuity(dotted, line); assert r["cover"] < 0.3 and r["breaks"] >= 15, r
    hole = [p for p in full if not 40 <= p[0] <= 60]                 # 가운데 20 mm 빔
    r = continuity(hole, line); assert r["breaks"] == 1 and abs(r["longest_mm"] - 20.5) < 1, r
    far = [[x, 5.0] for x in np.arange(0, 100, 0.5)]                 # 옆으로 5 mm 떨어진 선 = 안 그린 것
    r = continuity(far, line); assert r["cover"] == 0.0, r
    print("selftest ok")


if __name__ == "__main__":
    if sys.argv[1:] == ["--selftest"]:
        selftest()
    for path in sys.argv[1:]:
        if path.startswith("--"):
            continue
        m = json.load(open(path, encoding="utf-8"))["meta"]["pen_check"]
        print(path, json.dumps(continuity(m["points"], m["strokes"]), ensure_ascii=False))
