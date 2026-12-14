import { Crosshair, Eye, Pause, Play, RefreshCw, Sparkles } from "lucide-react";
import type { SceneLiveSample } from "../types";
import {
  END_EFFECTOR_CATALOG,
  TOOL_RACK_SLOTS,
  type ContactOverride,
  type DebugPattern,
} from "../three/So101Scene";

export const TOOL_DEBUG_NOTES: Record<string, string> = {
  "06_pressure_fed_stripe_brush": "넓은면 붓질 · 젖음 끝단",
  "02_disc_grinder": "접선 스파크 · 조명",
  "01_needle_scaler": "19니들 타격 · 슬래그",
  "03_power_wire_brush": "와이어 벌어짐 · 분진",
  "04_blasting_nozzle": "고압 그릿 · 강판 반발",
  "05_vacuum_air_nozzle": "스커트 굽힘 · 와류 흡입",
  "07_airless_spray_gun": "부채꼴 팬 · 미스트",
  "08_multi_inspector": "4모드 링조명 · 레이저 · 4프로브 터렛",
  pen_v41: "태블릿 펜 모사",
};

interface ToolDebugPanelProps {
  activeToolId: string;
  sample: SceneLiveSample;
  autoCycle: boolean;
  onToggleAutoCycle: () => void;
  atcAnim: boolean;
  onToggleAtcAnim: () => void;
  onSelectTool: (toolId: string) => void;
  onToolCloseup: () => void;
  followTip: boolean;
  onToggleFollowTip: () => void;
  contactOverride: ContactOverride;
  onContactOverride: (mode: ContactOverride) => void;
  debugPattern: DebugPattern;
  onDebugPattern: (pattern: DebugPattern) => void;
  speedScale: number;
  onSpeedScale: (v: number) => void;
  effectScale: number;
  onEffectScale: (v: number) => void;
  autoClear: boolean;
  onToggleAutoClear: () => void;
}

export function ToolDebugPanel({
  activeToolId,
  sample,
  autoCycle,
  onToggleAutoCycle,
  atcAnim,
  onToggleAtcAnim,
  onSelectTool,
  onToolCloseup,
  followTip,
  onToggleFollowTip,
  contactOverride,
  onContactOverride,
  debugPattern,
  onDebugPattern,
  speedScale,
  onSpeedScale,
  effectScale,
  onEffectScale,
  autoClear,
  onToggleAutoClear,
}: ToolDebugPanelProps) {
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
    <div className="debug-panel">
      <div className="debug-actions">
        <button
          type="button"
          className={`mc-btn ${autoCycle ? "active debug-pulse" : ""}`}
          onClick={onToggleAutoCycle}
          title="7초 간격으로 8종 공구·만능검사기 자동 순회 시연"
        >
          {autoCycle ? <Pause size={12} /> : <Play size={12} />}
          8종 순회
        </button>
        <button
          type="button"
          className={`mc-btn ${atcAnim ? "active" : ""}`}
          onClick={onToggleAtcAnim}
          title="공구 변경 시 우측 8구 ATC 거치대 왕복 교체"
        >
          <RefreshCw size={12} /> ATC 교환
        </button>
        <button type="button" className="mc-btn" onClick={onToolCloseup}>
          <Eye size={12} /> 초근접
        </button>
        <button
          type="button"
          className={`mc-btn ${followTip ? "active" : ""}`}
          onClick={onToggleFollowTip}
        >
          <Crosshair size={12} /> 추적
        </button>
      </div>

      <div className="debug-section">
        <div className="debug-section-title">
          <Sparkles size={12} /> 공구별 디버그 전환
        </div>
        <div className="debug-tool-grid">
          {END_EFFECTOR_CATALOG.map((tool) => {
            const active = tool.id === activeToolId;
            const slotMeta = TOOL_RACK_SLOTS.find((s) => s.toolId === tool.id);
            const tierCls =
              tool.tier === "1·비접촉"
                ? "tier-noncontact"
                : tool.tier === "2·접촉"
                  ? "tier-contact"
                  : tool.tier === "검사·계측"
                    ? "tier-inspect"
                    : "tier-sim";
            return (
              <button
                key={tool.id}
                type="button"
                className={`debug-tool-card ${active ? "active" : ""}`}
                onClick={() => onSelectTool(tool.id)}
              >
                <div className="debug-tool-head">
                  <span className={`tier-dot ${tierCls}`} />
                  <strong>{tool.name_ko}</strong>
                  {slotMeta && <span className="debug-slot-tag">#{slotMeta.slotNo}</span>}
                </div>
                <div className="debug-tool-cue">{TOOL_DEBUG_NOTES[tool.id] ?? tool.process}</div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="debug-section">
        <div className="debug-control-row">
          <span>접촉 테스트</span>
          <div className="seg-group">
            {(
              [
                ["auto", "자동"],
                ["force_on", "강제 접촉"],
                ["lift", "들어올림"],
              ] as Array<[ContactOverride, string]>
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                className={`seg-btn ${contactOverride === mode ? "active" : ""}`}
                onClick={() => onContactOverride(mode)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="debug-control-row">
          <span>테스트 패턴</span>
          <div className="seg-group">
            {(
              [
                ["auto", "맞춤"],
                ["stroke_lr", "왕복"],
                ["circle", "원형"],
                ["hover_press", "제자리"],
              ] as Array<[DebugPattern, string]>
            ).map(([pat, label]) => (
              <button
                key={pat}
                type="button"
                className={`seg-btn ${debugPattern === pat ? "active" : ""}`}
                onClick={() => onDebugPattern(pat)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <label className="debug-slider-row">
          <div className="debug-slider-head">
            <span>이동 배속</span>
            <strong className="mono">{speedScale.toFixed(1)}x</strong>
          </div>
          <input
            type="range"
            min={0.2}
            max={2.5}
            step={0.1}
            value={speedScale}
            onChange={(e) => onSpeedScale(Number(e.target.value))}
          />
        </label>

        <label className="debug-slider-row">
          <div className="debug-slider-head">
            <span>효과·굽힘 강도</span>
            <strong className="mono">{effectScale.toFixed(1)}x</strong>
          </div>
          <input
            type="range"
            min={0.5}
            max={2.0}
            step={0.1}
            value={effectScale}
            onChange={(e) => onEffectScale(Number(e.target.value))}
          />
        </label>

        <label className="debug-check">
          <input type="checkbox" checked={autoClear} onChange={onToggleAutoClear} />
          <span>공구 전환 시 궤적 자동 초기화</span>
        </label>
      </div>

      <div className="debug-telemetry">
        <div className="debug-section-title">실시간 물리 텔레메트리</div>
        {sample.atcState && <div className="mc-atc-banner">{sample.atcState}</div>}
        <div className="debug-meter-row">
          <div className="debug-slider-head">
            <span>접촉 압력(변형률)</span>
            <strong className="mono">{pressPct}%</strong>
          </div>
          <div className="debug-meter">
            <div className="debug-meter-fill" style={{ width: `${pressPct}%` }} />
          </div>
        </div>
        <div className="kv-row">
          <span>붓/스커트 굽힘 (X·Y)</span>
          <strong className="mono">
            {dbg.bendXMm.toFixed(1)} · {dbg.bendYMm.toFixed(1)} mm
          </strong>
        </div>
        <div className="kv-row">
          <span>팁 속도 / 회전</span>
          <strong className="mono">
            {dbg.tipSpeedMmS} mm/s · {dbg.spinRpm} RPM
          </strong>
        </div>
        <div className="kv-row">
          <span>활성 입자 (스파크/분진)</span>
          <strong className="mono">
            {dbg.glowParticles} / {dbg.matteParticles}
          </strong>
        </div>
      </div>
    </div>
  );
}
