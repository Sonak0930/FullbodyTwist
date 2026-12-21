import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BarChart3, Bot, MessageSquare, OctagonAlert, RotateCcw, Settings, ShieldAlert, Ship, Tablet } from "lucide-react";
import type { AppSettings } from "./app/settings";
import { DEFAULT_FASTAPI_URL, DEFAULT_OLLAMA_URL, deriveWsUrl } from "./shared/infrastructure/apiClient";
import { describeEvent, fetchEstopLog, sendEstop } from "./shared/infrastructure/robotEstop";
import { RobotSimView } from "./features/robot";
import { ReviewInbox } from "./features/review-inbox";
import { TelemetryView, useTelemetry } from "./features/telemetry";
import { setBackendDemo } from "./features/telemetry/api/backendClient";
import { progressRunsCache } from "./features/telemetry/hullCellStatus";
import { QaReportView } from "./features/qa-report";
import { SettingsDrawer } from "./app/SettingsDrawer";
import { useMachineStatus } from "./app/useMachineStatus";

// control = 선박 전체를 보는 3D 관제, sim = 태블릿 위 로봇팔 모사 실험. 둘은 같은 화면(RobotSimView)의 두 보기다
type ActiveTab = "control" | "sim" | "monitoring" | "qa";

export function App() {
  const [tab, setTab] = useState<ActiveTab>("sim");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(() => ({
    dataSource: "fastapi",
    fastapiUrl: DEFAULT_FASTAPI_URL,
    wsUrl: deriveWsUrl(DEFAULT_FASTAPI_URL),
    autoRefresh: true,
    llmEngine: "fastapi",
    ollamaUrl: DEFAULT_OLLAMA_URL,
    ollamaModel: "qwen3:8b",
  }));

  const [emergencyStop, setEmergencyStop] = useState(false);
  const [estopAt, setEstopAt] = useState("");
  const [estopBackendMsg, setEstopBackendMsg] = useState("");

  // 빨간 띠를 누가 세웠나: dashboard = 이 화면의 버튼·ESC, robot = 팔 쪽(F4·시뮬레이터 버튼)에서 난 정지
  const [estopOrigin, setEstopOrigin] = useState<"dashboard" | "robot">("dashboard");
  const [estopRobotFail, setEstopRobotFail] = useState(false);
  const backendUrl = settings.dataSource === "fastapi" ? settings.fastapiUrl : null;

  // R13: 대시보드 비상정지는 팔이 무엇을 하든(작업·관절 따라가기·점검 스크립트·대기) 항상 로봇 서버(8770)까지 보낸다
  const triggerEmergencyStop = useCallback(() => {
    setEmergencyStop(true);
    setEstopOrigin("dashboard");
    setEstopRobotFail(false);
    setEstopAt(new Date().toLocaleTimeString("ko-KR"));
    setEstopBackendMsg("팔에 정지 신호 보내는 중...");
    void sendEstop(true, { fastapiUrl: backendUrl }).then((r) => {
      setEstopRobotFail(!r.robot);
      const logNote = r.logged === false ? " · 백엔드 기록 실패" : "";
      setEstopBackendMsg(
        r.robot
          ? `팔에 전달됨${r.done.length ? `: ${r.done.join(", ")}` : ""}${logNote}`
          : `팔에 전달 안 됨 (로봇 연결 서버 8770 응답 없음). 팔이 움직이면 F4 또는 서보 전원을 뽑으세요${logNote}`
      );
    });
  }, [backendUrl]);

  const resetEmergencyStop = useCallback(() => {
    setEmergencyStop(false);
    setEstopBackendMsg("");
    setEstopRobotFail(false);
    void sendEstop(false, { fastapiUrl: backendUrl });
  }, [backendUrl]);

  // R15: F4 처럼 팔 쪽에서 난 비상 정지도 빨간 띠로 띄운다 (로봇 서버 기록을 0.4초마다 확인). 팔은 이미 멈췄으므로 다시 보내지 않는다
  const estopSeqRef = useRef<number | null>(null);
  const emergencyStopRef = useRef(emergencyStop);
  emergencyStopRef.current = emergencyStop;
  useEffect(() => {
    let alive = true;
    let timer = 0;
    const tick = async () => {
      const log = await fetchEstopLog();
      if (!alive) return;
      timer = window.setTimeout(() => void tick(), log ? 400 : 3000); // 로봇 서버가 꺼져 있으면 3초마다만
      if (!log) return;
      const prev = estopSeqRef.current;
      estopSeqRef.current = log.seq;
      // 처음 읽을 때는 지난 기록 중 방금(15초 안) 난 것만 띄운다 (화면을 막 연 사이에 누른 F4 를 놓치지 않게)
      const fresh = log.events.filter(
        (e) =>
          e.active &&
          e.source !== "dashboard" &&
          (prev !== null ? e.seq > prev : Date.now() - Date.parse(e.t) < 15000)
      );
      const last = fresh[fresh.length - 1];
      const standing = prev === null && log.estop && !emergencyStopRef.current;
      if (!last && !standing) return;
      setEmergencyStop(true);
      setEstopOrigin("robot");
      setEstopRobotFail(false);
      setEstopAt(last ? new Date(last.t).toLocaleTimeString("ko-KR") : new Date().toLocaleTimeString("ko-KR"));
      setEstopBackendMsg(last ? `팔 쪽에서 멈춤: ${describeEvent(last)}` : `팔 쪽 비상 정지가 걸려 있음: ${log.estop_msg}`);
    };
    void tick();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        triggerEmergencyStop();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [triggerEmergencyStop]);

  // 텔레메트리(2초 주기 /progress·/results)는 features/telemetry 가 맡는다. 여기선 값만 읽는다.
  const telemetry = useTelemetry({
    dataSource: settings.dataSource,
    fastapiUrl: settings.fastapiUrl,
    autoRefresh: settings.autoRefresh,
  });
  const { progress, results } = telemetry;

  // DEMO 면 백엔드 요청이 시연 DB 를 읽는다. 자식 화면이 첫 요청을 보내기 전에 켜야 해서 렌더 중에 설정한다
  const demoMode = settings.dataSource === "demo";
  useMemo(() => {
    setBackendDemo(demoMode);
    progressRunsCache.runs = null; // 다른 DB 의 기록이 잠깐 칠해지지 않게
  }, [demoMode]);

  const demoEnv = progress?.environment;
  const machine = useMachineStatus(demoMode, settings.fastapiUrl, {
    ok: demoEnv?.gate_ok ?? null,
    humidity: demoEnv?.humidity_rh ?? null,
    temp: demoEnv?.temperature_c ?? null,
  });
  const env = machine.env;

  // 녹화 시연을 처음부터 다시 틀면 알림함도 새로 만든다 (앞 재생의 답·알림을 지움)
  const [demoRun, setDemoRun] = useState(0);
  useEffect(() => {
    const onRestart = () => setDemoRun((n) => n + 1);
    window.addEventListener("demo-restart", onRestart);
    return () => window.removeEventListener("demo-restart", onRestart);
  }, []);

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

  // 상태 표시 (DEMO/LIVE, FSM, 환경): 모든 탭의 왼쪽 사이드바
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
          <span className={`status-pill ${emergencyStop ? "pill-danger" : "pill-fsm"}`}>
            <span className="status-dot" />
            FSM · {emergencyStop ? "Hold" : machine.fsm}
          </span>
          <span className={`status-pill ${env.ok ? "pill-ok" : "pill-danger"}`}>
            <span className="status-dot" />
            환경 {env.ok ? "PASS" : env.ok === false ? "HOLD" : "N/A"}
            {env.humidity != null && ` · ${env.humidity}% · ${env.temp ?? "-"}℃`}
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
            <BarChart3 size={14} /> 관제·로그
          </button>
          <button
            type="button"
            className={`tab-btn ${tab === "qa" ? "active" : ""}`}
            onClick={() => setTab("qa")}
          >
            <MessageSquare size={14} /> QA 리포트
          </button>
          {/* 알림함 버튼이 여기에 들어간다 (review-inbox) */}
          <div id="ri-nav-slot" />
        </nav>

        <div className="side-section-title">상태</div>
        <div className="header-telemetry">{statusPills}</div>
        <div className="side-foot">
          {/* 비상정지: 모든 탭에서 사이드바 '태블릿 화면' 바로 위에 고정 */}
          {estopPod("in-side")}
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
            <strong>{estopOrigin === "robot" ? "비상정지 작동 중 (F4 · 팔 쪽)" : "비상정지 작동 중 (E-STOP)"}</strong>
            <span>{estopAt}</span>
            <span>· 모든 로봇 구동·공구 출력·원격 명령 차단됨</span>
            {estopBackendMsg && (
              <span className="estop-banner-note" style={estopRobotFail ? { fontWeight: 700, textDecoration: "underline" } : undefined}>
                ({estopBackendMsg})
              </span>
            )}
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
            estopSlot={null}
            statusSlot={null}
          />
        </div>
        {/* 로봇이 멈추고 묻는 일이라 DEMO 화면을 보고 있어도 띄운다 */}
        <ReviewInbox key={demoMode ? `demo-${demoRun}` : "live"} baseUrl={settings.fastapiUrl} demo={demoMode} />
        {tab === "monitoring" && (
          <TelemetryView
            dataSource={settings.dataSource}
            telemetry={telemetry}
            fastapiUrl={settings.fastapiUrl}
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

    </div>
  );
}

export default App;
