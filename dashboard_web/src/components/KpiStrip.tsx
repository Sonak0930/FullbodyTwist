/**
 * 기업형 관제 화면 맨 위 핵심 지표 4칸. 한눈에 읽히는 큰 숫자만 둔다.
 */
export interface KpiStripProps {
  stage: string;
  toolName: string;
  running: boolean;
  paused: boolean;
  /** 작업 시작 전 시연 동작 중 */
  demoPlay?: boolean;
  estop: boolean;
  pct: number;
  stageNo: number;
  stageTotal: number;
  removed: number;
  removable: number;
  tileDefects: number | null;
  gateOk?: boolean;
  rh?: number;
  tempC?: number;
}

export function KpiStrip(p: KpiStripProps) {
  const state = p.estop ? "비상정지" : p.running ? (p.paused ? "일시정지" : "작업 중") : p.demoPlay ? "대기 · 시연 동작" : "대기";
  const stateCls = p.estop ? "bad" : p.running ? (p.paused ? "warn" : "ok") : "idle";
  const left = Math.max(0, p.removable - p.removed);
  const gate = p.gateOk == null ? "—" : p.gateOk ? "PASS" : "HOLD";
  return (
    <div className="kpi-row">
      <div className="kpi-card">
        <div className="kpi-k">현재 공정</div>
        <div className="kpi-v kpi-v-text">{p.stage}</div>
        <div className="kpi-sub">
          <span className={`kpi-state ${stateCls}`}>{state}</span>
          <span>{p.toolName}</span>
        </div>
      </div>
      <div className="kpi-card">
        <div className="kpi-k">공정 진행률</div>
        <div className="kpi-v">
          {Math.round(p.pct)}
          <small>%</small>
        </div>
        <div className="kpi-bar"><span style={{ width: `${Math.min(100, Math.max(0, p.pct))}%` }} /></div>
        <div className="kpi-sub">{p.stageTotal ? `${p.stageNo} / ${p.stageTotal} 단계` : "작업 시작 전"}</div>
      </div>
      <div className="kpi-card">
        <div className="kpi-k">결함 제거</div>
        {p.removable > 0 ? (
          <>
            <div className="kpi-v">
              {p.removed}
              <small> / {p.removable}</small>
            </div>
            <div className="kpi-sub">남은 결함 {left}건</div>
          </>
        ) : (
          <>
            <div className="kpi-v">
              {p.tileDefects ?? "—"}
              <small>건</small>
            </div>
            <div className="kpi-sub">이 칸에서 찾은 결함</div>
          </>
        )}
      </div>
      <div className="kpi-card">
        <div className="kpi-k">도장 환경</div>
        <div className={`kpi-v ${p.gateOk === false ? "kpi-bad" : ""}`}>{gate}</div>
        <div className="kpi-sub">
          {p.rh != null ? `습도 ${p.rh}%` : "습도 —"} · {p.tempC != null ? `${p.tempC}℃` : "—"}
        </div>
      </div>
    </div>
  );
}
