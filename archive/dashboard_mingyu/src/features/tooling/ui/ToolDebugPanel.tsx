import type { SceneLiveSample } from "../../robot/domain/types";

interface ToolDebugPanelProps {
  sample: SceneLiveSample;
}

export function ToolDebugPanel({ sample }: ToolDebugPanelProps) {
  const dbg = sample.debug ?? {
    press: sample.contact ? 1 : 0,
    bendXMm: 0,
    bendYMm: 0,
    tipSpeedMmS: 0,
    glowParticles: 0,
    matteParticles: 0,
    spinRpm: 0,
  };
  const pressPct = Math.round(Math.max(0, Math.min(1, dbg.press)) * 100);

  return (
    // 실시간 수치 4칸 (2 × 2): 패널을 짧게 쓰려고 이름을 줄였다. 자세한 이름은 마우스를 올리면 보인다
    <div className="debug-grid">
      <div className="debug-cell" title="접촉 압력 (변형률)">
        <span>압력</span>
        <strong className="mono">{pressPct}%</strong>
        <div className="debug-meter">
          <div className="debug-meter-fill" style={{ width: `${pressPct}%` }} />
        </div>
      </div>
      <div className="debug-cell" title="붓/스커트 굽힘 (X·Y)">
        <span>굽힘</span>
        <strong className="mono">
          {dbg.bendXMm.toFixed(1)} · {dbg.bendYMm.toFixed(1)} mm
        </strong>
      </div>
      <div className="debug-cell" title="팁 속도 / 회전">
        <span>속도 · 회전</span>
        <strong className="mono">
          {dbg.tipSpeedMmS} mm/s · {dbg.spinRpm} RPM
        </strong>
      </div>
      <div className="debug-cell" title="활성 입자 (스파크/분진)">
        <span>입자</span>
        <strong className="mono">
          {dbg.glowParticles} / {dbg.matteParticles}
        </strong>
      </div>
    </div>
  );
}
