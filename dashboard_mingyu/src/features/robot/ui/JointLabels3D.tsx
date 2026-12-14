import { useEffect, useRef, useState } from "react";
import { JOINT_META } from "../infrastructure/So101Scene";

/**
 * EXECUTION CELL 안 SO-101 관절 옆에 각도 숫자를 띄운다 (아래 페이더 띠 대신).
 * 숫자를 누르면 그 관절 하나만 슬라이더가 열려 수동으로 돌릴 수 있다.
 * 되돌리기: RobotSimView의 JOINT_LABELS_3D 를 false 로 두면 예전 페이더 띠가 나온다.
 */
interface Props {
  getPoints: () => Array<{ x: number; y: number } | null> | undefined;
  jointsRad: number[];
  jointsDeg: number[];
  disabled: boolean;
  onJoint: (idx: number, rad: number) => void;
  /** 모터 온도(℃)·부하(%) — LIVE 모드에서 백엔드 /ws/robot 이 보낼 때만 */
  motor?: { temp?: number[]; load?: number[] };
}

// 라벨이 팔 선과 겹치지 않게 관절마다 옆으로 비켜 놓는다 (px)
const OFFSETS: Array<[number, number]> = [
  [18, 10], [-18, -12], [18, -12], [-18, -10], [18, 8], [-18, 10],
];

export function JointLabels3D({ getPoints, jointsRad, jointsDeg, disabled, onJoint, motor }: Props) {
  const refs = useRef<Array<HTMLDivElement | null>>([]);
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const pts = getPoints();
      refs.current.forEach((el, i) => {
        if (!el) return;
        const p = pts?.[i];
        if (!p) { el.style.display = "none"; return; }
        el.style.display = "";
        const [ox, oy] = OFFSETS[i];
        el.style.transform = `translate(${Math.round(p.x + ox)}px, ${Math.round(p.y + oy)}px) translate(${ox < 0 ? "-100%" : "0"}, -50%)`;
      });
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [getPoints]);

  useEffect(() => {
    if (disabled) setOpen(null);
  }, [disabled]);

  return (
    <div className="jl3d" onPointerDown={(e) => e.stopPropagation()}>
      {JOINT_META.map((meta, i) => {
        const deg = jointsDeg[i] ?? 0;
        const isOpen = open === i;
        const temp = motor?.temp?.[i];
        const load = motor?.load?.[i];
        const hasMotor = temp !== undefined || load !== undefined;
        return (
          <div key={meta.key} ref={(el) => { refs.current[i] = el; }} className={`jl3d-tag ${isOpen ? "open" : ""}`}>
            <button
              type="button"
              className="jl3d-chip"
              title={`${meta.label}${hasMotor ? ` · 온도 ${temp ?? "-"}℃ · 부하 ${load ?? "-"}%` : ""} — 눌러서 이 관절만 조작`}
              disabled={disabled}
              onClick={() => setOpen(isOpen ? null : i)}
            >
              <b>J{i + 1}</b>
              {deg > 0 ? `+${deg.toFixed(0)}` : deg.toFixed(0)}°
              {hasMotor && (
                <small className="jl3d-motor">
                  {temp ?? "-"}℃ {load ?? "-"}%
                </small>
              )}
            </button>
            {isOpen && (
              <input
                type="range"
                className="jl3d-slider"
                min={meta.min}
                max={meta.max}
                step={0.01}
                value={jointsRad[i] ?? 0}
                aria-label={meta.label}
                onChange={(e) => onJoint(i, Number(e.target.value))}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
