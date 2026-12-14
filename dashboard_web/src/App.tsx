import { useCallback, useEffect, useState } from "react";
import { BarChart3, Bot, MessageSquare, OctagonAlert, RotateCcw, Settings, ShieldAlert, Tablet } from "lucide-react";
import type { AppSettings, ProgressData, ResultsData } from "./types";
import { DEFAULT_FASTAPI_URL, DEFAULT_OLLAMA_URL, FastAPIClient, deriveWsUrl } from "./api/client";
import { getDemoProgress, getDemoResults } from "./api/mockData";
import { RobotSimView } from "./components/RobotSimView";
import { MonitoringView } from "./components/MonitoringView";
import { QaReportView } from "./components/QaReportView";
import { SettingsDrawer } from "./components/SettingsDrawer";

type ActiveTab = "sim" | "monitoring" | "qa";

/** 기업형 화면(왼쪽 메뉴 + 위 핵심 지표 카드). false 로 두면 예전 위쪽 탭 화면으로 돌아간다 */
const ENTERPRISE_LAYOUT = true;
/** 왼쪽 사이드바 내비 (사용자 요청으로 끔: 메뉴는 상단 가로 바) */
const ENTERPRISE_SIDEBAR = false;

/** 헤더 FSM 상태를 한국어로 (UI/UX 검수 14번) */
const FSM_KO: Record<string, string> = {
  Idle: "대기",
  Inspection: "검사",
  Execution: "실행",
  Verification: "확인",
  Hold: "정지 유지",
  Error: "오류",
  Done: "완료",
  Complete: "완료",
};
const fsmKo = (s?: string | null) => (s ? FSM_KO[s] ?? s : "대기");

export function App() {
  const [tab, setTab] = useState<ActiveTab>("sim");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(() => ({
    dataSource: "demo",
    fastapiUrl: DEFAULT_FASTAPI_URL,
    wsUrl: deriveWsUrl(DEFAULT_FASTAPI_URL),
    autoRefresh: true,
    llmEngine: "ollama",
    ollamaUrl: DEFAULT_OLLAMA_URL,
    ollamaModel: "qwen2.5:7b",
  }));

  const [demoTick, setDemoTick] = useState(0);
  const [progress, setProgress] = useState<ProgressData | null>(() => getDemoProgress(0));
  const [results, setResults] = useState<ResultsData | null>(() => getDemoResults(0));
  const [fetchErr, setFetchErr] = useState("");
  const [emergencyStop, setEmergencyStop] = useState(false);
  const [estopAt, setEstopAt] = useState("");
  const [estopBackendMsg, setEstopBackendMsg] = useState("");
  /** 비상정지 해제 2단계: RESET → 안전 확인 체크 → 해제 */
  const [resetArmed, setResetArmed] = useState(false);
  const [resetChecked, setResetChecked] = useState(false);
  /** 3D 관제가 알려주는 현재 위치 경로 (좌현 › 블록 › 칸 › 사분면 › 공정) */
  const [locPath, setLocPath] = useState<string[]>([]);

  const triggerEmergencyStop = useCallback(() => {
    setEmergencyStop(true);
    setEstopAt(new Date().toLocaleTimeString("ko-KR"));
    if (settings.dataSource === "fastapi") {
      setEstopBackendMsg("FastAPI POST /estop 전송 중...");
      void new FastAPIClient(settings.fastapiUrl).postEmergencyStop(true).then((ok) => {
        setEstopBackendMsg(ok ? "FastAPI 비상정지 확인됨" : "로컬 하드 인터록 활성 (FastAPI 오프라인)");
      });
    } else {
      setEstopBackendMsg("로컬 3D 셀 · KCS · 태블릿 하드 인터록 활성");
    }
  }, [settings.dataSource, settings.fastapiUrl]);

  const resetEmergencyStop = useCallback(() => {
    setResetArmed(false);
    setResetChecked(false);
    setEmergencyStop(false);
    setEstopBackendMsg("");
    if (settings.dataSource === "fastapi") {
      void new FastAPIClient(settings.fastapiUrl).postEmergencyStop(false);
    }
  }, [settings.dataSource, settings.fastapiUrl]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        triggerEmergencyStop();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [triggerEmergencyStop]);

  const fetchMonitoring = useCallback(async () => {
    if (settings.dataSource === "demo") {
      setDemoTick((t) => {
        const next = t + 1;
        setProgress(getDemoProgress(next));
        setResults(getDemoResults(next));
        return next;
      });
      setFetchErr("");
      return;
    }

    const client = new FastAPIClient(settings.fastapiUrl);
    try {
      const [p, r] = await Promise.all([client.getProgress(), client.getResults()]);
      setProgress(p);
      setResults(r);
      setFetchErr("");
    } catch (err) {
      setFetchErr(
        `FastAPI(${settings.fastapiUrl}) 조회 실패: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }, [settings.dataSource, settings.fastapiUrl]);

  useEffect(() => {
    void fetchMonitoring();
    if (!settings.autoRefresh) return;
    const id = window.setInterval(() => {
      void fetchMonitoring();
    }, 2000);
    return () => window.clearInterval(id);
  }, [fetchMonitoring, settings.autoRefresh, demoTick === -1]);

  const env = progress?.environment;
  const gatePass = env?.gate_ok;

  const estopPod = (extraCls: string) => (
    <div className={`estop-floating-pod ${extraCls}`}>
    <button
      type="button"
      className={`estop-big-btn ${emergencyStop ? "latched" : ""}`}
      onClick={triggerEmergencyStop}
      aria-pressed={emergencyStop}
      title="모든 로봇 관절·펌프·툴 즉시 정지 (단축키: ESC)"
    >
      <span className="estop-cap">
        <OctagonAlert size={20} strokeWidth={2.5} />
        <span className="estop-label-ko">{emergencyStop ? "정지 유지" : "비상정지"}</span>
      </span>
      <span className="estop-sub">E-STOP · ESC</span>
    </button>
  </div>
  );

  const navItems: Array<{ id: ActiveTab; label: string; icon: React.ReactNode }> = [
    { id: "sim", label: "3D 관제", icon: <Bot size={17} /> },
    { id: "monitoring", label: "텔레메트리", icon: <BarChart3 size={17} /> },
    { id: "qa", label: "QA 리포트", icon: <MessageSquare size={17} /> },
  ];

  return (
    <div className={`app-shell ${ENTERPRISE_LAYOUT ? "ent" : ""} ${ENTERPRISE_LAYOUT && ENTERPRISE_SIDEBAR ? "ent-sidebar" : ""}`}>
      {ENTERPRISE_LAYOUT && ENTERPRISE_SIDEBAR && (
        <aside className="ent-side">
          <div className="ent-brand">
            <span className="brand-dot" />
            <span>HULL·AI</span>
          </div>
          <nav className="ent-nav">
            {navItems.map((n) => (
              <button
                key={n.id}
                type="button"
                className={`ent-nav-btn ${tab === n.id ? "active" : ""}`}
                onClick={() => setTab(n.id)}
              >
                {n.icon}
                <span>{n.label}</span>
              </button>
            ))}
          </nav>
          <div className="ent-side-foot">
            <a href="/tablet.html" target="_blank" rel="noreferrer" className="ent-nav-btn">
              <Tablet size={17} />
              <span>태블릿 화면</span>
            </a>
            <button type="button" className="ent-nav-btn" onClick={() => setSettingsOpen(true)}>
              <Settings size={17} />
              <span>설정</span>
            </button>
          </div>
        </aside>
      )}
      <div className="ent-main">
      <header className="top-bar">
        <div className="brand-area">
          <div className="brand-mark">
            <span className="brand-dot" />
            <span className="brand-code">HULL·AI</span>
          </div>
          <span className="brand-sep" />
          <h1>선박 외판 자율도장 관제</h1>
        </div>

        <nav className="tab-nav">
          <button
            type="button"
            className={`tab-btn ${tab === "sim" ? "active" : ""}`}
            onClick={() => setTab("sim")}
          >
            <Bot size={14} /> 3D 관제
          </button>
          <button
            type="button"
            className={`tab-btn ${tab === "monitoring" ? "active" : ""}`}
            onClick={() => setTab("monitoring")}
          >
            <BarChart3 size={14} /> 텔레메트리
          </button>
          <button
            type="button"
            className={`tab-btn ${tab === "qa" ? "active" : ""}`}
            onClick={() => setTab("qa")}
          >
            <MessageSquare size={14} /> QA 리포트
          </button>
        </nav>

        <div className="header-telemetry">
          <button
            type="button"
            className={`status-pill ${settings.dataSource === "demo" ? "pill-demo" : "pill-live"}`}
            onClick={() =>
              setSettings((s) => ({
                ...s,
                dataSource: s.dataSource === "demo" ? "fastapi" : "demo",
              }))
            }
            title="클릭하여 DEMO / LIVE FastAPI 모드 전환"
          >
            <span className="status-dot" />
            {settings.dataSource === "demo" ? "DEMO" : "LIVE"}
          </button>
          <span className={`status-pill ${emergencyStop ? "pill-danger" : "pill-fsm"}`}>
            <span className="status-dot" />
            {emergencyStop ? "비상정지 · 정지 유지" : `상태 · ${fsmKo(progress?.fsm_state)}`}
          </span>
          <span className={`status-pill ${gatePass ? "pill-ok" : "pill-danger"}`}>
            <span className="status-dot" />
            환경 {gatePass ? "PASS" : gatePass === false ? "HOLD" : "N/A"}
            {env?.humidity_rh != null && ` · ${env.humidity_rh}% · ${env.temperature_c ?? "-"}℃`}
          </span>
          <a
            href="/tablet.html"
            target="_blank"
            rel="noreferrer"
            className="mc-btn"
            style={{ textDecoration: "none" }}
            title="Kamvas 22 Plus 태블릿 화면 새 창으로 열기"
          >
            <Tablet size={13} /> 태블릿 화면
          </a>
          <button
            type="button"
            className="mc-btn mc-btn-icon"
            onClick={() => setSettingsOpen(true)}
            title="연결 및 Qwen LLM 설정"
          >
            <Settings size={14} />
          </button>
        </div>
      </header>

      {/* 상태 줄: 항상 같은 높이라 비상정지가 떠도 화면이 밀리지 않는다 (검수 3·11번) */}
      <div className={`sys-strip ${emergencyStop ? "estop" : ""}`} role={emergencyStop ? "alert" : undefined}>
        {emergencyStop ? (
          <>
            <div className="sys-strip-info">
              <ShieldAlert size={15} />
              <strong>비상정지 작동 중</strong>
              <span>{estopAt}</span>
              <span>· 모든 로봇 구동·공구 출력·원격 명령 차단됨</span>
              {estopBackendMsg && <span className="estop-banner-note">({estopBackendMsg})</span>}
            </div>
            {!resetArmed ? (
              <button
                type="button"
                className="estop-reset-btn"
                onClick={() => setResetArmed(true)}
                title="현장 안전 확인 후 비상정지 인터록 해제"
              >
                <RotateCcw size={13} /> 해제 (RESET)
              </button>
            ) : (
              <div className="estop-reset-confirm">
                <label>
                  <input
                    type="checkbox"
                    checked={resetChecked}
                    onChange={(e) => setResetChecked(e.target.checked)}
                  />
                  작업 반경 안에 사람이 없고 장비 상태를 확인했어요
                </label>
                <button type="button" className="estop-reset-cancel" onClick={() => { setResetArmed(false); setResetChecked(false); }}>
                  취소
                </button>
                <button
                  type="button"
                  className="estop-reset-btn"
                  disabled={!resetChecked}
                  onClick={resetEmergencyStop}
                >
                  <RotateCcw size={13} /> 인터록 해제
                </button>
              </div>
            )}
          </>
        ) : (
          <>
            <nav className="sys-path" aria-label="현재 작업 위치">
              {locPath.length ? (
                locPath.map((seg, i) => (
                  <span key={i} className={i === locPath.length - 1 ? "cur" : ""}>
                    {i > 0 && <i>›</i>}
                    {seg}
                  </span>
                ))
              ) : (
                <span>작업 위치 불러오는 중…</span>
              )}
            </nav>
            <span className="sys-ok">인터록 정상 · 비상정지 ESC</span>
          </>
        )}
      </div>

      <main className={`main-content ${tab === "sim" ? "main-flush" : ""}`}>
        <div style={{ display: tab === "sim" ? "block" : "none", height: "100%" }}>
          <RobotSimView
            dataSource={settings.dataSource}
            fastapiUrl={settings.fastapiUrl}
            wsUrl={settings.wsUrl}
            activeFsm={emergencyStop ? "Hold" : (progress?.fsm_state ?? "Execution")}
            emergencyStop={emergencyStop}
            estopSlot={null}
            onLocation={setLocPath}
            showKpi={ENTERPRISE_LAYOUT}
            env={{ gateOk: env?.gate_ok ?? undefined, rh: env?.humidity_rh ?? undefined, tempC: env?.temperature_c ?? undefined }}
          />
        </div>
        {tab === "monitoring" && (
          <MonitoringView
            dataSource={settings.dataSource}
            fastapiUrl={settings.fastapiUrl}
            progress={progress}
            results={results}
            error={fetchErr}
            onRefresh={() => void fetchMonitoring()}
            onSwitchDemo={() => setSettings((s) => ({ ...s, dataSource: "demo" }))}
          />
        )}
        {tab === "qa" && (
          <QaReportView
            dataSource={settings.dataSource}
            llmEngine={settings.llmEngine}
            fastapiUrl={settings.fastapiUrl}
            ollamaUrl={settings.ollamaUrl}
            ollamaModel={settings.ollamaModel}
            progress={progress}
            results={results}
          />
        )}
      </main>

      </div>

      <SettingsDrawer
        open={settingsOpen}
        settings={settings}
        onChange={setSettings}
        onClose={() => setSettingsOpen(false)}
      />

      {/* 비상정지: 모든 탭에서 화면 오른쪽 아래 같은 자리 (검수 3번) */}
      {estopPod("")}
    </div>
  );
}

export default App;
