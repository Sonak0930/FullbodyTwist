import { useCallback, useEffect, useState } from "react";
import { BarChart3, Bot, MessageSquare, OctagonAlert, RotateCcw, Settings, ShieldAlert, Ship, Tablet } from "lucide-react";
import type { AppSettings, ProgressData, ResultsData } from "./types";
import { DEFAULT_FASTAPI_URL, DEFAULT_OLLAMA_URL, FastAPIClient, deriveWsUrl } from "./api/client";
import { getDemoProgress, getDemoResults } from "./api/mockData";
import { RobotSimView } from "./components/RobotSimView";
import { MonitoringView } from "./components/MonitoringView";
import { QaReportView } from "./components/QaReportView";
import { SettingsDrawer } from "./components/SettingsDrawer";

// control = 선박 전체를 보는 3D 관제, sim = 태블릿 위 로봇팔 모사 실험. 둘은 같은 화면(RobotSimView)의 두 보기다
type ActiveTab = "control" | "sim" | "monitoring" | "qa";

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

  const simLike = tab === "control" || tab === "sim";
  const [logoOk, setLogoOk] = useState(true);

  // 상태 표시 (DEMO/LIVE, FSM, 환경): 3D 관제·모사 실험은 오른쪽 패널, 나머지 탭은 왼쪽 사이드바
  const statusPills = (
    <>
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
          {/* 3D 관제 화면에서는 오른쪽 패널(SUPERVISOR FSM)에 같은 값이 있어서 여기엔 띄우지 않는다 */}
          {!simLike && (
            <span className={`status-pill ${emergencyStop ? "pill-danger" : "pill-fsm"}`}>
              <span className="status-dot" />
              FSM · {emergencyStop ? "Hold" : (progress?.fsm_state ?? "Idle")}
            </span>
          )}
          <span className={`status-pill ${gatePass ? "pill-ok" : "pill-danger"}`}>
            <span className="status-dot" />
            환경 {gatePass ? "PASS" : gatePass === false ? "HOLD" : "N/A"}
            {env?.humidity_rh != null && ` · ${env.humidity_rh}% · ${env.temperature_c ?? "-"}℃`}
          </span>
    </>
  );

  return (
    <div className="app-shell">
      <aside className="side-bar">
        {/* 로고: public/assets/onbi_logo.png 가 있으면 로고 그림, 없으면 글자로 */}
        <div className="brand-area">
          {logoOk ? (
            <img
              className="brand-logo"
              src="/assets/onbi_logo.png"
              alt="ONBI 선박 표면처리·도장 AI 오케스트레이션 시스템"
              onError={() => setLogoOk(false)}
            />
          ) : (
            <>
              <div className="brand-mark">
                <span className="brand-dot" />
                <span className="brand-code">ONBI</span>
              </div>
              <h1>선박 표면처리·도장 AI 오케스트레이션 시스템</h1>
            </>
          )}
        </div>

        <nav className="tab-nav">
          <button
            type="button"
            className={`tab-btn ${tab === "control" ? "active" : ""}`}
            onClick={() => setTab("control")}
          >
            <Ship size={14} /> 3D 관제
          </button>
          <button
            type="button"
            className={`tab-btn ${tab === "sim" ? "active" : ""}`}
            onClick={() => setTab("sim")}
          >
            <Bot size={14} /> 모사 실험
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

        {/* 3D 관제·모사 실험에서는 오른쪽 패널 맨 위에 놓는다 */}
        {!simLike && (
          <>
            <div className="side-section-title">상태</div>
            <div className="header-telemetry">{statusPills}</div>
          </>
        )}
        <div className="side-foot">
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
            className="mc-btn"
            onClick={() => setSettingsOpen(true)}
            title="연결 및 Qwen LLM 설정"
          >
            <Settings size={14} /> 설정
          </button>
        </div>
      </aside>

      <div className="app-body">

      {emergencyStop && (
        <div className="estop-banner" role="alert">
          <div className="estop-banner-info">
            <ShieldAlert size={15} />
            <strong>비상정지 작동 중 (E-STOP)</strong>
            <span>{estopAt}</span>
            <span>· 모든 로봇 구동·공구 출력·원격 명령 차단됨</span>
            {estopBackendMsg && <span className="estop-banner-note">({estopBackendMsg})</span>}
          </div>
          <button
            type="button"
            className="estop-reset-btn"
            onClick={resetEmergencyStop}
            title="현장 안전 확인 후 비상정지 인터록 해제"
          >
            <RotateCcw size={13} /> 안전 확인 후 해제 (RESET)
          </button>
        </div>
      )}

      <main className={`main-content ${simLike ? "main-flush" : ""}`}>
        <div style={{ display: simLike ? "block" : "none", height: "100%" }}>
          <RobotSimView
            dataSource={settings.dataSource}
            fastapiUrl={settings.fastapiUrl}
            wsUrl={settings.wsUrl}
            activeFsm={emergencyStop ? "Hold" : (progress?.fsm_state ?? "Execution")}
            emergencyStop={emergencyStop}
            view={tab === "control" ? "ship" : "rig"}
            estopSlot={simLike ? estopPod("in-panel") : null}
            statusSlot={statusPills}
          />
        </div>
        {tab === "monitoring" && (
          <MonitoringView
            dataSource={settings.dataSource}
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

      {/* 비상정지: 3D 관제 탭에서는 시뮬레이터(EXECUTION CELL) 오른쪽 아래, 다른 탭에서는 화면 오른쪽 아래 */}
      {!simLike && estopPod("")}
    </div>
  );
}

export default App;
