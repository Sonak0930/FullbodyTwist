"""데모: python -m so101_control [--out 폴더]
시뮬레이션으로 home → 영역 지우기 → 얼룩 지우기 → home 을 돌리고
궤적 JSON (시뮬레이터 재생용) 과 펜 경로 SVG (눈으로 확인용) 를 저장합니다."""
import argparse, json, os
import numpy as np
from .controller import ArmController
from .tools import ArmTools


def pen_svg(ctrl, log, path):
    W, H, k = 300, 200, 3
    lines, prev = [], None
    for t, q, pen, label in log:
        p, _ = ctrl.arm.fk_mm(np.array(q))
        bx, by, h = ctrl.tablet.robot_to_work(p)
        if prev is not None:
            col = "#c2410c" if pen and h < 0.5 else "#94a3b8"
            lines.append(f'<line x1="{prev[0]*k:.1f}" y1="{prev[1]*k:.1f}" x2="{bx*k:.1f}" y2="{by*k:.1f}" stroke="{col}" stroke-width="{2 if pen else 0.6}"/>')
        prev = (bx, by)
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-30 -30 {W*k+60} {H*k+60}" style="background:#fff">'
           f'<rect x="0" y="0" width="{W*k}" height="{H*k}" fill="#f8fafc" stroke="#334155"/>'
           f'<text x="0" y="-10" font-size="14">작업 영역 300×200 mm (위 = 로봇 쪽). 주황 = 펜 접촉, 회색 = 공중 이동 (FK 로 다시 계산)</text>'
           + "".join(lines) + "</svg>")
    open(path, "w", encoding="utf-8").write(svg)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="demo_out")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    tools = ArmTools()
    steps = [("home", {}),
             ("check_reachable", {"x0": 0, "y0": 0, "x1": 300, "y1": 200}),
             ("erase_region", {"x0": 40, "y0": 40, "x1": 110, "y1": 80}),
             ("erase_region", {"x0": 1100, "y0": 500, "x1": 1300, "y1": 700, "units": "px", "passes": 2}),
             ("erase_spot", {"cx": 230, "cy": 150, "r": 15}),
             ("erase_region", {"x0": 280, "y0": 150, "x1": 340, "y1": 230}),   # 일부 영역 밖 → 잘라서 수행
             ("move_to", {"x": 150, "y": 100}),
             ("home", {})]
    for name, args in steps:
        r = tools.call(name, args)
        print(f"{name:16s} {json.dumps(args, ensure_ascii=False):60s} → {json.dumps(r, ensure_ascii=False)}")
    b = tools.c.backend
    b.export(os.path.join(a.out, "trajectory.json"), {"tool": tools.c.arm.tool.name, "tablet": vars(tools.c.tablet) | {"screen": None}})
    pen_svg(tools.c, b.log, os.path.join(a.out, "pen_path.svg"))
    print(f"\n프레임 {len(b.log)}개, 총 {b.t:.1f}초 → {a.out}/trajectory.json, {a.out}/pen_path.svg")


if __name__ == "__main__":
    main()
