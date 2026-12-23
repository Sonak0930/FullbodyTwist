import { HoloShipMap, type LocCardVariant } from "../../vessel/ui/HoloShipMap";
import { ProcessFlow } from "../../surface/ui/ProcessFlow";
import { LocMini } from "../../vessel/ui/LocMini";
import { JointLabels3D } from "./JointLabels3D";
import { refillWiper, setWiperParams } from "../../tooling/domain/wiperState";

/** 관절 표시: true = 3D 라벨(관절 옆 숫자, 눌러서 개별 슬라이더), false = 예전 아래 페이더 띠 */
const JOINT_LABELS_3D = true;
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Crosshair,
  ChevronDown,
  Droplet,
  Eraser,
  FastForward,
  Layers,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Route,
  Tags,
  Square,
  Tablet,
} from "lucide-react";
import { createPortal } from "react-dom";
import type { DataSourceMode } from "../../../shared/domain/types";
import type { RobotTelemetry, SceneLiveSample } from "../domain/types";
import { createRobotWebSocket } from "../../../shared/infrastructure/apiClient";
import {
  QUADRANT_META,
  workCellId,
  createTabletSyncBus,
  DASHBOARD_PEER_ID,
  traceTool,
  type TabletSyncBus,
  type WorkQuadrant,
} from "../../../shared/infrastructure/tabletSync";
import { screenToContentMm } from "../../../shared/domain/workCell";
import { DEFAULT_WORK_AREA, sameWorkArea, workAreaId, workAreaKey, type WorkArea } from "../../../shared/domain/workArea";
import type { PipelineStatus, RawTileDefect } from "../../surface/application/DefectPipeline";
import { liveOverlay, supervisorPathsToStages, type LiveDetection, type SupervisorPathEntry } from "../../supervisor";
import {
  fetchTileLabels,
  DETECTION_LABEL,
  DETECTION_MODE,
  fetchTruthDefects,
  DETECTION_SOURCES,
  getDetectionSetting,
  getDetectionWeights,
  setDetectionSetting,
  type DetectionSource,
  subscribeDetectionSetting,
} from "../../surface/infrastructure/tileDetections";
import { isMirroredTile, mirrorBoxMm } from "../../surface/infrastructure/retouchTile";
import { holdScenario, restartScenario, scenarioFlow, scenarioWork } from "../../telemetry/api/demoScenario";
import { INSP_SHORT_NAMES, SHORT_TOOL_NAMES } from "../../tooling/domain/toolCatalog";
import {
  END_EFFECTOR_CATALOG,
  HOME_JOINTS,
  JOINT_META,
  So101Scene,
  type CameraPreset,
} from "../infrastructure/So101Scene";
import { ShipContextPane, type KcsInsetRegion, type KcsTileSummary } from "../../vessel/ui/ShipContextPane";

/** T1→T8 순서 (공정 순서): 단계별 보기에서 한 도구씩 보여 준다 */
const WALKTHROUGH_TOOLS = [
  "09_solvent_wiper",    // T1 탈지 와이퍼
  "01_needle_scaler",    // T2 니들
  "02_disc_grinder",     // T3 그라인더
  "03_power_wire_brush", // T4 와이어붓
  "04_blasting_nozzle",  // T5 블라스트
  "05_vacuum_air_nozzle",// T6 진공·에어
  "06_pressure_fed_stripe_brush", // T7 스트라이프 롤러
  "07_airless_spray_gun", // T8 스프레이
] as const;

/** 이 대시보드 창과 그 안의 내장 태블릿끼리만 주고받는 동기화 버스 */
const createTabletSyncBusForDashboard = (onMessage: Parameters<typeof createTabletSyncBus>[1]) =>
  createTabletSyncBus("dashboard", onMessage, DASHBOARD_PEER_ID);

interface RobotSimViewProps {
  dataSource: DataSourceMode;
  fastapiUrl: string;
  wsUrl: string;
  activeFsm: string;
  emergencyStop: boolean;
  /** 비상정지 버튼: 시뮬레이터 오른쪽 아래에 놓는다 */
  estopSlot?: React.ReactNode;
  /** 오른쪽 패널 맨 위에 놓는 상태 표시 (DEMO/LIVE, 환경) */
  statusSlot?: React.ReactNode;
  /** ship = 3D 관제 탭(선박 화면만 크게), rig = 모사 실험 탭(태블릿 작업면 + 로봇팔) */
  view?: "ship" | "rig";
}

export function RobotSimView({
  dataSource,
  fastapiUrl,
  wsUrl,
  emergencyStop,
  estopSlot,
  statusSlot,
  view = "rig",
}: RobotSimViewProps) {
  const emergencyStopRef = useRef(emergencyStop);
  emergencyStopRef.current = emergencyStop;
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<So101Scene | null>(null);

  const [, setCadStatus] = useState("SO-101 CAD 로딩...");
  const [sample, setSample] = useState<SceneLiveSample>({
    jointsRad: HOME_JOINTS,
    jointsDeg: HOME_JOINTS.map((r) => Math.round(((r * 180) / Math.PI) * 10) / 10),
    tipMm: [150, 100, 19],
    ikErrMm: 0,
    contact: false,
  });
  const [, setClickNote] = useState<string>("작업판 클릭으로 IK 이동");
  // 테스트 중: 시연 재생은 자동으로 시작하지 않음 ('시연 재생' 버튼으로 켬)
  const [autoplay, setAutoplay] = useState(false);
  // 단계별 보기: T1→T8 도구를 한 개씩 순차 표시 (작업면 클로즈업)
  const [walkthroughMode, setWalkthroughMode] = useState(false);
  const [walkthroughStep, setWalkthroughStep] = useState(0); // 0–7 → T1–T8
  const [manualMode, setManualMode] = useState(false);
  // 작업판 표면은 늘 VESSEL LOCATOR 에서 고른 칸이다. 예전 "표면: 외판/시편" 시험 표면은 선박 위치와 다른 판을 보여 줘서 뺐다 (2026-12-21)
  const lastSyncedTileIdRef = useRef("");
  const [camPreset, setCamPreset] = useState<CameraPreset>("orbit");
  const [demoMenuOpen, setDemoMenuOpen] = useState(false);
  // 경로대로 작업 시연: 선박 화면(kcs_sim/station_path.js)이 스테이션 경로를 따라 칸을 차례로 작업한다
  const [stationDemoOn, setStationDemoOn] = useState(false);
  useEffect(() => {
    const onMsg = (ev: MessageEvent) => { if (ev.data?.type === "kcs:stationDemo") setStationDemoOn(Boolean(ev.data.running)); };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);
  const [demoMenuPos, setDemoMenuPos] = useState({ left: 0, top: 0 });
  const [activeToolId, setActiveToolId] = useState("06_pressure_fed_stripe_brush");
  const activeToolIdRef = useRef(activeToolId);
  // 모사 실험 탭 안에서의 배치 (dual = 태블릿 + 로봇팔, micro = 로봇팔만 크게). 3D 관제 탭은 항상 선박 화면
  const [rigLayout, setViewportLayout] = useState<"dual" | "ship" | "micro">("dual");
  const viewportLayout = view === "ship" ? "ship" : rigLayout === "ship" ? "dual" : rigLayout;
  // 오른쪽 패널은 늘 열어 둔다 (작업 시작·비상정지·설정이 모두 거기 있어서 접기 버튼을 뺐다)
  const inspectorOpen = true;
  const [activeShipTile, setActiveShipTile] = useState<KcsTileSummary | null>(null);
  // 작업 영역(칸 + 구역)의 기준은 VESSEL LOCATOR 하나다. 3D 판(simArea)은 그 값을 따라가고, 다르면 화면에 경고가 뜬다
  const [simArea, setSimArea] = useState<WorkArea>(DEFAULT_WORK_AREA);
  const [areaMismatch, setAreaMismatch] = useState(false);
  const [estopDropped, setEstopDropped] = useState(0);
  const [catchups, setCatchups] = useState(0); // 태블릿 작업층을 받아 따라잡은 횟수 (R37, 시험용 표시) // 비상정지 상태라 버린 태블릿 획 수 (정지가 남아 있으면 판 그림에 흔적이 안 남는 것을 바로 보이게)
  useEffect(() => { if (!emergencyStop) setEstopDropped(0); }, [emergencyStop]);
  // 공구를 바꿀 때 거치대까지 가서 내려놓고 집어 오는 동작은 늘 켜 둔다 (예전 "ATC 교환" 켬/끔 버튼은 뺐다)
  const atcAnim = true;
  // 공구를 바꾸면 작업 자국을 지운다 (예전에는 끄고 켜는 체크가 있었다)
  const autoClear = true;

  const [wsConnected, setWsConnected] = useState(false);
  const [wsError, setWsError] = useState("");
  const [wsFrames, setWsFrames] = useState(0);
  const [telemetry, setTelemetry] = useState<RobotTelemetry | null>(null);
  const [workDecal, setWorkDecal] = useState<{ tileId: string; dataUrl: string } | null>(null);
  const [externalTileId, setExternalTileId] = useState<string | null>(null);
  const toolByRef = useRef("시작");        // 지금 공구를 마지막으로 정한 쪽 (click·msg:출처·3D 자동·api)
  const lastStrokeToolRef = useRef("");     // 마지막으로 받은 획의 공구 id
  const [toolTrace, setToolTrace] = useState("");
  const strokesAppliedRef = useRef<Record<string, number>>({}); // 태블릿 창별로 판에 칠해 넣은 마지막 획 번호 (work_snapshot 에 같이 보냄, R34)
  const liveRunRef = useRef(false); // 실물 실행 중: 태블릿 라벨·경로를 수퍼바이저 실행 폴더에서 읽어 보냄
  // 실물 팔 관절을 마지막으로 받은 때 (ms). 실물 팔이 붙어 있으면 3D 팔 자세는 실물 관절 하나만 따른다 (R33)
  const realArmSeenAtRef = useRef(0);
  /** 3D 팔이 실물 팔을 따라가는 중인가: 실물 실행 중이거나 1.5초 안에 실물 관절을 받음 */
  const followingRealArm = () => liveRunRef.current || Date.now() - realArmSeenAtRef.current < 1500;
  // 작업 경로 보기: 작업 중일 때 지금 단계에서 공구가 지나갈 길을 태블릿 화면에 그린다
  const [pathOn, setPathOn] = useState(true); // 기본: 켜 둠
  const pathOnRef = useRef(pathOn); // 실물 실행(followLiveRun)은 시작할 때 값이 아니라 지금 버튼 상태를 읽는다
  pathOnRef.current = pathOn;
  const [shipCtlHost, setShipCtlHost] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!pathOn) {
      syncBusRef.current?.post({ type: "path_overlay", source: "dashboard", path: null });
      return;
    }
    // 바뀔 때만 보낸다: 중계(/tablet-relay)는 모든 대시보드 창이 같이 써서, 쉬는 창이 계속 null 을 보내면 실행 중인 창의 그림을 지워 깜빡였다
    let sent: string | undefined;
    const push = () => {
      if (liveRunRef.current) { sent = undefined; return; } // 실물 실행 중에는 followLiveRun 이 보냄
      const p = sceneRef.current?.getPathPreview() ?? null;
      const key = JSON.stringify(p);
      if (key === sent) return;
      sent = key;
      syncBusRef.current?.post({ type: "path_overlay", source: "dashboard", path: p });
    };
    push();
    const id = window.setInterval(push, 500);
    return () => window.clearInterval(id);
  }, [pathOn]);
  // 라벨 표시: 켬/끔만. 종류는 고르지 않고, decision 이 정한 지금 작업의 대상만 보여 준다
  const [labelOn, setLabelOn] = useState(true); // 기본: 켜 둠
  const labelOnRef = useRef(labelOn);
  labelOnRef.current = labelOn;
  // 탐지 방식: 정답 / YOLO (기본) / YOLO (파인튜닝). 두 YOLO 는 수퍼바이저 객체 탐지 노드(DetectionNode)로 돈다
  const [detection, setDetection] = useState(getDetectionSetting());
  const [detectionWeights, setDetectionWeights] = useState<{ base: string | null; finetune: string | null }>({ base: null, finetune: null });
  useEffect(() => {
    void getDetectionWeights().then(setDetectionWeights);
    return subscribeDetectionSetting((s) => {
      setDetection(s);
      delete rawDefectsByTileRef.current[currentTileRef.current.tileId]; // 좌하 시연이 예전 결과를 쓰지 않게
    });
  }, []);
  // 탐지 버튼: 작업 시작 전에만. 누르면 공구와 상관없이 칸의 모든 결함 라벨을 보여 준다 (작업을 시작하면 꺼짐)
  const [detectAll, setDetectAll] = useState(false);
  const detectAllRef = useRef(detectAll);
  detectAllRef.current = detectAll;
  useEffect(() => {
    if (!labelOn && !detectAll) {
      sceneRef.current?.setLabelOverlay(null);
      syncBusRef.current?.post({ type: "label_overlay", source: "dashboard", boxes: null });
      return;
    }
    let sent: string | undefined; // 경로와 같은 이유로 바뀔 때만 보낸다
    const push = () => {
      const s = sceneRef.current;
      if (liveRunRef.current) sent = undefined;
      if (!s || liveRunRef.current) return;
      // 지금 할 작업의 대상은 decision 이 정한다 (실물 실행: followLiveRun 이 paths.json targets 로 그림).
      // 작업 전에는 아직 정해진 대상이 없으므로 그리지 않는다. 고른 공구로 결함 종류를 추측하던 규칙은 뺐다 (2026-12-15).
      // 탐지 버튼: 탐지 결과 전부. 시연 재생 중: 그 단계의 대상 (getWorkingTargetClasses, 재생 중이 아니면 null)
      const all = s.getLabelBoxes();
      const shown = detectAllRef.current ? [...new Set(all.map((b) => b.cls))] : s.getWorkingTargetClasses();
      s.setLabelOverlay(shown); // 대시보드 3D 판
      // 태블릿: 판 그림에는 라벨이 없으므로 여기서 보낸다 (태블릿 라벨은 이 메시지와 followLiveRun 둘만 보냄)
      const boxes = shown ? all.filter((b) => shown.includes(b.cls)) : null;
      const key = JSON.stringify(boxes);
      if (key === sent) return;
      sent = key;
      syncBusRef.current?.post({ type: "label_overlay", source: "dashboard", boxes });
    };
    push();
    // 작업으로 지워진 라벨(✓)·판 바뀜·단계(공구) 바뀜을 따라가도록 주기적으로 다시 보낸다
    const id = window.setInterval(push, 800);
    return () => window.clearInterval(id);
  }, [labelOn, detectAll]);
  const [timeHour, setTimeHour] = useState(10);
  const timeHourRef = useRef(timeHour);
  timeHourRef.current = timeHour;
  const shipSideRef = useRef<"P" | "S">("P");
  shipSideRef.current = activeShipTile?.side ?? "P";
  const [quadrant, setQuadrant] = useState<WorkQuadrant>("q3");
  const quadrantRef = useRef<WorkQuadrant>(quadrant);
  quadrantRef.current = quadrant;
  const [workedQuadrants, setWorkedQuadrants] = useState<Record<string, boolean>>({});
  const [pipelineStatus, setPipelineStatus] = useState<PipelineStatus | null>(null);
  useEffect(() => {
    if (pipelineStatus?.running) setDetectAll(false); // 작업이 시작되면 탐지 표시는 끈다 (그때부터는 단계별 라벨)
  }, [pipelineStatus?.running]);
  // 작업 위치 카드: 기본 F(3D 배 전체, 3D 관제와 같은 선체·외판 그림). 다른 안 비교용: localStorage "mingyu.locCard" = a~e
  const [locVariant] = useState<LocCardVariant>(() => {
    const v = typeof localStorage !== "undefined" ? localStorage.getItem("mingyu.locCard") : null;
    return v && "abcde".includes(v) && v.length === 1 ? (v as LocCardVariant) : "f";
  });
  // 자동 시연: 켜져 있는 동안 7초마다 공구를 차례로 바꿔 끼운다 (예전 "공구 순회 시연"을 합쳤다).
  // 수동·홈·전공정·비상정지로 자동 시연이 꺼지면 공구 바꾸기도 같이 멈춘다
  const demoRunning = autoplay && !manualMode && !emergencyStop && !pipelineStatus?.running;
  const autoCycle = demoRunning;
  const demoRunningRef = useRef(demoRunning);
  demoRunningRef.current = demoRunning;
  const pipelineRunningRef = useRef(false);
  pipelineRunningRef.current = Boolean(pipelineStatus?.running);
  const rawDefectsByTileRef = useRef<Record<string, RawTileDefect[]>>({});
  const [pipelineSpeed, setPipelineSpeed] = useState<number>(2);
  const tabletEmbedRef = useRef<HTMLIFrameElement | null>(null);
  const wsCloseRef = useRef<(() => void) | null>(null);
  const syncBusRef = useRef<TabletSyncBus | null>(null);
  const currentTileRef = useRef<{ tileId: string; surfaceUrl?: string }>({ tileId: "P-c25-r03" });
  const manualModeRef = useRef(manualMode);
  manualModeRef.current = manualMode;
  const dataSourceRef = useRef(dataSource);
  dataSourceRef.current = dataSource;
  const fastapiUrlRef = useRef(fastapiUrl);
  fastapiUrlRef.current = fastapiUrl;
  const wsUrlRef = useRef(wsUrl);
  wsUrlRef.current = wsUrl;

  useEffect(() => {
    const bus = createTabletSyncBusForDashboard((msg) => {
      const s = sceneRef.current;
      if (msg.type === "state_request") {
        s?.requestPlateFrame(); // 새로 붙은 태블릿도 3D 판 그림을 바로 받게
        bus.post({
          type: "scene_state",
          source: "dashboard",
          tileId: currentTileRef.current.tileId,
          surfaceUrl: currentTileRef.current.surfaceUrl,
          quadrant: quadrantRef.current,
          timeHour: timeHourRef.current,
          shipSide: shipSideRef.current,
          toolId: activeToolIdRef.current,
          wsUrl: wsUrlRef.current,
          fastapiUrl: fastapiUrlRef.current,
          dataSource: dataSourceRef.current,
        });
      } else if (msg.type === "tool_change") {
        if (emergencyStopRef.current) return;
        if (msg.insp) {
          // 검사 장비 지정: 이미 검사기를 달고 있으면 장비만 바꿔 끼우고, 아니면 검사기를 달 때 그 장비를 집는다
          s?.selectInspInstrument(msg.insp);
          if (activeToolIdRef.current === msg.toolId) return;
        }
        toolByRef.current = `msg:${msg.source}`;
        traceTool("dashboard", `공구 ${activeToolIdRef.current} → ${msg.toolId} (msg:${msg.source})`);
        activeToolIdRef.current = msg.toolId;
        setActiveToolId(msg.toolId);
        s?.setActiveTool(msg.toolId, { fast: true });
        // 한 태블릿(Kamvas)에서 바꾼 공구를 다른 태블릿(대시보드 안)에도: 태블릿끼리는 서로의 메시지를 받지 않는다
        if (msg.source === "tablet") bus.post({ type: "tool_change", source: "dashboard", toolId: msg.toolId, insp: msg.insp });
      } else if (msg.type === "quadrant_change") {
        quadrantRef.current = msg.quadrant;
        setQuadrant(msg.quadrant);
        s?.setQuadrant(msg.quadrant);
      } else if (msg.type === "clear_work") {
        s?.clearTrail();
        setWorkedQuadrants({});
      } else if (msg.type === "scene_state" && msg.tileId) {
        currentTileRef.current = { tileId: msg.tileId, surfaceUrl: msg.surfaceUrl };
        setExternalTileId(msg.tileId);
      } else if (msg.type === "tablet_work") {
        // 이 대시보드가 모르던 태블릿의 작업층 (새로 열렸거나 멈췄던 대시보드가 따라잡음, R37). 처음 온 태블릿 것 하나만 쓴다
        if (msg.tileId !== currentTileRef.current.tileId || emergencyStopRef.current) return;
        if (Object.keys(strokesAppliedRef.current).length) return;
        strokesAppliedRef.current[msg.tabletId] = msg.seq;
        s?.adoptWorkLayer(msg.dataUrl, msg.tileId);
        setCatchups((n) => n + 1);
      } else if (msg.type === "work_stroke") {
        if (emergencyStopRef.current) {
          if (msg.contact) setEstopDropped((n) => n + 1);
          return;
        }
        setAutoplay(false);
        setManualMode(false);
        lastStrokeToolRef.current = msg.toolId;
        if (msg.toolId !== activeToolIdRef.current) {
          traceTool("dashboard", `획 공구 ${msg.toolId} ≠ 선택 ${activeToolIdRef.current} (선택한 쪽: ${toolByRef.current}) → 획에 맞춤`);
          toolByRef.current = `stroke:${msg.source}`;
          activeToolIdRef.current = msg.toolId;
          setActiveToolId(msg.toolId);
          s?.setActiveTool(msg.toolId, { immediate: true });
        }
        if (!msg.contact) {
          // 펜을 뗌: 깎지 않고 공구만 판에서 든다
          // 실물 팔이 붙어 있으면 3D 팔은 실물 관절만 따른다. 펜 획으로도 움직이면 두 자세가 번갈아 들어가 움찔거린다 (R33)
          if (!followingRealArm()) s?.moveToTabletPoint(msg.x1, msg.y1, false);
          return;
        }
        const strokeQ = msg.quadrant ?? quadrantRef.current;
        if (strokeQ !== "full") {
          setWorkedQuadrants((prev) => (prev[strokeQ] ? prev : { ...prev, [strokeQ]: true }));
        }
        s?.applyExternalStroke(msg.toolId, msg.x0, msg.y0, msg.x1, msg.y1, strokeQ, msg.pressure);
        if (msg.tabletId && msg.seq) strokesAppliedRef.current[msg.tabletId] = Math.max(strokesAppliedRef.current[msg.tabletId] ?? 0, msg.seq);
        if (!liveRunRef.current && !followingRealArm()) s?.moveToTabletPoint(msg.x1, msg.y1, msg.contact);
      }
    });
    syncBusRef.current = bus;
    // 다시 보이면 태블릿 작업을 따라잡는다 (가려진 동안 그리기가 멈춰 3D 판이 작업 전 판으로 남았다, R37)
    const onVisible = () => { if (document.visibilityState === "visible") requestTabletWork(); };
    document.addEventListener("visibilitychange", onVisible);
    const firstAsk = window.setTimeout(requestTabletWork, 2500); // 새로 열린 대시보드: 판이 준비된 뒤 한 번

    const el = mountRef.current;
    if (!el) return () => { bus.close(); document.removeEventListener("visibilitychange", onVisible); window.clearTimeout(firstAsk); };

    const s = new So101Scene(el, {
      onStatusChange: (st) => setCadStatus(st.message),
      // 3D 판의 작업 영역. 판이 스스로 구역을 정하면(작업 시작 때 전체 → 첫 구역 등) 그 구역을 기준으로 올려 선박 위치·태블릿도 같이 옮긴다
      onWorkAreaChange: (tileId, q) => {
        setSimArea((prev) => (prev.tileId === tileId && prev.quadrant === q ? prev : { tileId, quadrant: q }));
        if (q !== quadrantRef.current) quadChangeRef.current(q);
      },
      // 값이 그대로면 화면 전체를 다시 그리지 않는다 (1초에 12번 온다)
      onSample: (live) => setSample((prev) => (JSON.stringify(prev) === JSON.stringify(live) ? prev : live)),
      onSurfaceClick: (bx, by, err) => {
        setAutoplay(false);
        setManualMode(false);
        setClickNote(`클릭 이동 (${bx}, ${by}) mm · IK ${err} mm`);
      },
      onWorkStroke: (stroke) => {
        const strokeQ = stroke.quadrant ?? quadrantRef.current;
        if (strokeQ !== "full") {
          setWorkedQuadrants((prev) => (prev[strokeQ] ? prev : { ...prev, [strokeQ]: true }));
        }
        bus.post({
          type: "work_stroke",
          source: "dashboard",
          ...stroke,
        });
      },
      onDefectChips: (chips) => {
        bus.post({ type: "defect_chips", source: "dashboard", chips });
      },
      onWorkComposite: (dataUrl, tileId) => {
        if (tileId === currentTileRef.current.tileId) {
          setWorkDecal({ tileId, dataUrl });
        }
      },
      onPlateFrame: (dataUrl, tileId, quadrant) => {
        bus.post({ type: "plate_frame", source: "dashboard", tileId, quadrant, dataUrl, live: liveRunRef.current });
      },
      onWorkSnapshot: (dataUrl, dustUrl) => {
        bus.post({
          type: "work_snapshot",
          source: "dashboard",
          tileId: currentTileRef.current.tileId,
          dataUrl,
          dustUrl,
          applied: { ...strokesAppliedRef.current },
        });
      },
      onPipelineStatus: (st) => {
        setPipelineStatus(st);
        if (st.running || st.completed) {
          setClickNote(`${st.stageLabel} · 동작 [${st.motionLabel}]`);
        }
      },
      onToolAutoChange: (tid) => {
        toolByRef.current = "3D 자동";
        traceTool("dashboard", `공구 ${activeToolIdRef.current} → ${tid} (3D 자동)`);
        activeToolIdRef.current = tid;
        setActiveToolId(tid);
        bus.post({ type: "tool_change", source: "dashboard", toolId: tid });
      },
    });
    sceneRef.current = s;
    s.setActiveTool(activeToolIdRef.current, { immediate: true });
    return () => {
      bus.close();
      document.removeEventListener("visibilitychange", onVisible);
      window.clearTimeout(firstAsk);
      syncBusRef.current = null;
      s.dispose();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => {
    sceneRef.current?.setDemoAutoplay(dataSource === "demo" && autoplay && !manualMode && !emergencyStop);
  }, [dataSource, autoplay, manualMode, emergencyStop]);

  useEffect(() => {
    sceneRef.current?.setEmergencyStop(emergencyStop);
    syncBusRef.current?.post({ type: "estop", source: "dashboard", active: emergencyStop });
    // 실물 팔로 보내는 비상 정지·해제는 App.tsx(sendEstop)가 항상 한다. 실물 실행 중이면 수퍼바이저가 펜을 들고 기본 자세로 간 뒤 힘을 푼다
    if (emergencyStop) {
      setAutoplay(false);
      setManualMode(false);
    } else {
      setClickNote("비상정지 해제됨 · 작업판 클릭 또는 재실행 대기");
    }
  }, [emergencyStop]);

  useEffect(() => {
    sceneRef.current?.setAtcExchangeEnabled(atcAnim);
  }, [atcAnim]);

  useEffect(() => {
    const side = activeShipTile?.side ?? "P";
    sceneRef.current?.setTimeOfDay(timeHour, side);
    syncBusRef.current?.post({
      type: "time_change",
      source: "dashboard",
      timeHour,
      shipSide: side,
    });
  }, [timeHour, activeShipTile?.side]);

  // 단계별 보기: walkthroughStep이 바뀌면 공구 전환 + 카메라 클로즈업
  useEffect(() => {
    if (!walkthroughMode) return;
    const toolId = WALKTHROUGH_TOOLS[walkthroughStep];
    if (!toolId) return;
    activeToolIdRef.current = toolId;
    setActiveToolId(toolId);
    sceneRef.current?.setActiveTool(toolId);
    sceneRef.current?.setView("closeup");
    setCamPreset("closeup");
    syncBusRef.current?.post({ type: "tool_change", source: "dashboard", toolId });
    if (autoClear) {
      sceneRef.current?.clearTrail();
      setWorkedQuadrants({});
      syncBusRef.current?.post({ type: "clear_work", source: "dashboard" });
    }
  }, [walkthroughMode, walkthroughStep]);

  useEffect(() => {
    if (!autoCycle) return;
    if (walkthroughMode) {
      // 단계별 보기 자동 진행: 12초마다 다음 단계 (탈지 외 25% 느리므로 간격 늘림)
      const id = window.setInterval(() => {
        setWalkthroughStep((prev) => {
          if (prev >= WALKTHROUGH_TOOLS.length - 1) {
            // 마지막 단계(T8) 뒤 처음(T1)으로 돌아감
            return 0;
          }
          return prev + 1;
        });
      }, 12000);
      return () => window.clearInterval(id);
    }
    // 기존 자동 순회 (단계별 보기가 아닌 일반 시연)
    const tools = END_EFFECTOR_CATALOG.slice(1);
    const id = window.setInterval(() => {
      setActiveToolId((prev) => {
        const curIdx = tools.findIndex((t) => t.id === prev);
        const next = tools[(curIdx + 1) % tools.length].id;
        activeToolIdRef.current = next;
        sceneRef.current?.setActiveTool(next);
        syncBusRef.current?.post({ type: "tool_change", source: "dashboard", toolId: next });
        if (autoClear) {
          sceneRef.current?.clearTrail();
          setWorkedQuadrants({});
          syncBusRef.current?.post({ type: "clear_work", source: "dashboard" });
        }
        return next;
      });
    }, 7000);
    return () => window.clearInterval(id);
  }, [autoCycle, autoClear, walkthroughMode]);

  useEffect(() => {
    syncBusRef.current?.post({
      type: "scene_state",
      source: "dashboard",
      dataSource,
      fastapiUrl,
      wsUrl,
      tileId: currentTileRef.current.tileId,
      toolId: activeToolIdRef.current,
    });
    if (dataSource !== "fastapi") {
      wsCloseRef.current?.();
      wsCloseRef.current = null;
      setWsConnected(false);
      setWsError("");
      return;
    }
    connectWs();
    // 예전엔 여기서 백엔드 /tablet_scene 을 2.5초마다 물어 판·공구를 바꿨다. 백엔드에 그 주소가 없어 404만 쌓였고,
    // 답이 오면 VESSEL LOCATOR 를 거치지 않고 판을 바꾸는 두 번째 기준이 되므로 뺐다 (R25, 작업영역 기준은 VESSEL LOCATOR 하나)
    return () => {
      wsCloseRef.current?.();
      wsCloseRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataSource, fastapiUrl, wsUrl]);

  function connectWs() {
    wsCloseRef.current?.();
    setWsError("");
    wsCloseRef.current = createRobotWebSocket(
      wsUrl,
      (frame) => {
        setTelemetry(frame);
        setWsFrames((n) => n + 1);
        const s = sceneRef.current;
        if (!s) return;

        if (frame.tile_id && frame.tile_id !== currentTileRef.current.tileId) {
          currentTileRef.current = { tileId: frame.tile_id, surfaceUrl: frame.surface_url };
          setExternalTileId(frame.tile_id);
          syncBusRef.current?.post({
            type: "scene_state",
            source: "dashboard",
            tileId: frame.tile_id,
            surfaceUrl: frame.surface_url,
          });
        } else if (frame.surface_url && frame.surface_url !== currentTileRef.current.surfaceUrl) {
          currentTileRef.current = { ...currentTileRef.current, surfaceUrl: frame.surface_url };
          s.setSurfaceTexture(frame.surface_url);
          syncBusRef.current?.post({
            type: "scene_state",
            source: "dashboard",
            surfaceUrl: frame.surface_url,
          });
        }

        if (frame.clear_trail) {
          s.clearTrail();
          syncBusRef.current?.post({ type: "clear_work", source: "dashboard" });
        }

        if (manualModeRef.current || emergencyStopRef.current) return;
        if (frame.planned_path.length) s.setDemoPath(frame.planned_path);

        const isFrameContact = frame.contact || frame.z <= 22;
        const hitTool = frame.tool_id ?? (isFrameContact ? s.detectToolSlotAt(frame.x, frame.y) : null);
        if (hitTool && hitTool !== activeToolIdRef.current) {
          toolByRef.current = "api(칸 좌표)";
          activeToolIdRef.current = hitTool;
          setActiveToolId(hitTool);
          s.setActiveTool(hitTool, { fast: true });
          syncBusRef.current?.post({ type: "tool_change", source: "dashboard", toolId: hitTool });
        }

        if (s.isAtcExchanging()) {
          const inWorkArea = frame.x >= 0 && frame.x <= 300 && frame.y >= 0 && frame.y <= 200;
          if (inWorkArea && isFrameContact) {
            s.finishAtcExchangeNow();
          } else {
            return;
          }
        }

        const hasJoints = frame.joints.some((v, idx) => Math.abs(v - HOME_JOINTS[idx]) > 1e-4);
        if (hasJoints) {
          s.noteRealArm();
          realArmSeenAtRef.current = Date.now();
          // 실물은 펜, 3D는 지금 고른 공구 → 공구 끝을 펜 끝 자리에 맞춘다 (공구마다 길이가 다름)
          s.followRealJoints(frame.joints);
        } else {
          s.moveToTabletPoint(frame.x, frame.y, isFrameContact);
        }
      },
      (st) => {
        setWsConnected(st.connected);
        if (st.error) setWsError(st.error);
      }
    );
  }

  function disconnectWs() {
    wsCloseRef.current?.();
    wsCloseRef.current = null;
    setWsConnected(false);
  }

  /** 실제 결함(칸 정답 라벨)을 장면에 넣는다: 공구 제거·칠 아래 돌기는 이것으로 (판단·경로는 고른 탐지 결과로) */
  function pushTruthDefects(tileId: string) {
    void fetchTruthDefects(tileId).then((t) => sceneRef.current?.setTruthDefects(t, tileId));
  }

  function handleCameraPreset(preset: CameraPreset) {
    setCamPreset(preset);
    sceneRef.current?.setView(preset);
  }

  function handleApplyHeadCam(
    tileId: string,
    dataUrl: string,
    regions: KcsInsetRegion[],
    _forceSwitch = false,
    isFinalRender = false,
    totalLabels?: number,
    allDefects?: RawTileDefect[]
  ) {
    if (allDefects) {
      rawDefectsByTileRef.current[tileId] = allDefects;
    }
    const runningSame = pipelineRunningRef.current && tileId === currentTileRef.current.tileId;
    const isNewTile = tileId !== lastSyncedTileIdRef.current;
    lastSyncedTileIdRef.current = tileId;
    currentTileRef.current = {
      tileId,
      surfaceUrl: isFinalRender ? dataUrl : undefined,
    };
    if (!runningSame) {
      sceneRef.current?.setSyncedSurface(dataUrl, isNewTile, tileId);
    }
    if (allDefects) {
      sceneRef.current?.setTileDefects(allDefects, tileId);
      pushTruthDefects(tileId);
    }
    if (isNewTile && !runningSame) {
      setWorkDecal(null);
      setWorkedQuadrants({});
      setPipelineStatus(null);
    }
    const workSnapshotUrl =
      isNewTile && !runningSame ? (sceneRef.current?.getWorkLayerDataUrl() ?? undefined) : undefined;
    syncBusRef.current?.post({
      type: "scene_state",
      source: "dashboard",
      tileId,
      surfaceUrl: dataUrl,
      workSnapshotUrl,
      quadrant: quadrantRef.current,
    });
    setClickNote(
      isFinalRender
        ? `${workCellId(tileId, quadrantRef.current)} 최종 렌더 적용 (결함 ${totalLabels ?? regions.length}건)`
        : `${workCellId(tileId, quadrantRef.current)} 선박 화면 1:1 동기화 (결함 ${regions.length}곳)`
    );
  }

  // 경로 시연이 작업 단위(칸의 1/4)를 옮기면 태블릿·카드도 같은 단위로
  const quadChangeRef = useRef<(q: WorkQuadrant) => void>(() => {});
  quadChangeRef.current = (q) => handleQuadrantChange(q);
  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      const q = ev.data?.type === "kcs:quadrant" ? ev.data.quadrant : null;
      if (q === "q1" || q === "q2" || q === "q3" || q === "q4") quadChangeRef.current(q);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);
  // 선박 위치(기준)와 3D 판의 작업 영역이 잠깐(칸 사진을 읽는 동안) 넘게 다르면 경고를 띄운다
  const locatorTileId = activeShipTile?.id ?? null;
  useEffect(() => {
    if (!locatorTileId || sameWorkArea({ tileId: locatorTileId, quadrant }, simArea)) {
      setAreaMismatch(false);
      return;
    }
    const id = window.setTimeout(() => setAreaMismatch(true), 3000);
    return () => window.clearTimeout(id);
  }, [locatorTileId, quadrant, simArea]);

  function handleQuadrantChange(next: WorkQuadrant) {
    quadrantRef.current = next;
    setQuadrant(next);
    sceneRef.current?.setQuadrant(next);
    syncBusRef.current?.post({ type: "quadrant_change", source: "dashboard", quadrant: next });
  }

  /**
   * 작업 시작: 작업 판단·경로는 수퍼바이저가 정한다 (backend/supervisor decision.py·planning.py).
   * 고른 탐지 방식(--detect)으로 수퍼바이저가 이 칸 사진을 보고 실물 팔을 움직인다. 대시보드는 지켜보기만 한다
   * (3D 팔 = 실물 팔 상태, 라벨·경로 = 실행 폴더). 끝난 뒤 3D 로 다시 재생하지 않는다.
   */
  const [supervisorBusy, setSupervisorBusy] = useState(false);
  // 작업 시작은 항상 실물 SO-101 (보정 = backend/supervisor/nodes/control/real_arm.py). 포트만 기억한다
  const [realPort, setRealPort] = useState(() =>
    (typeof localStorage !== "undefined" && localStorage.getItem("mingyu.realPort")) || "COM4"
  );
  const [realRunning, setRealRunning] = useState(false);
  const [realJoints, setRealJoints] = useState<number[] | null>(null); // 실물 실행 중 실제 관절 각도(rad): 3D 팔은 공구 끝에 맞춰 자세가 조금 다르므로 숫자는 실제 값을 보인다
  const realRunningRef = useRef(false);
  // 실물 작업이 끝까지 못 가고 멈춘 이유: 가운데 팝업으로 알린다
  const [stopNotice, setStopNotice] = useState<{ tile: string; stage: string; title: string; reason: string; todo: string } | null>(null);
  realRunningRef.current = realRunning;
  function robotPost(path: string, body: unknown) {
    return fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(
      (err) => console.error(`[실물] ${path} 실패`, err)
    );
  }
  /** 실물 실행을 지켜보며 지금 단계의 결함 라벨·경로를 태블릿에 띄운다 (끝날 때까지). 돌려주는 것 = 지금까지의 경로 */
  /** 끝난 실물 실행이 중간에 멈춘 것이면 팝업을 띄우고 true */
  async function noticeIfStopped(tile: string, run: string): Promise<boolean> {
    try {
      const r = await fetch(`/supervisor-runs/${encodeURIComponent(tile)}/${encodeURIComponent(run)}`);
      const d = (await r.json()) as { stages?: { name?: string; stage: string; result: string }[]; reason?: string | null };
      const st = d.stages?.find((s) => s.result === "stopped" || s.result === "blocked");
      if (!st) return false;
      const env = st.result === "blocked";
      setStopNotice({
        tile,
        stage: st.name ?? st.stage,
        title: env ? "환경 조건이 맞지 않아 멈췄어요" : "작업이 멈췄어요",
        reason: d.reason ?? (env ? "습도·온도 기준 미달" : "정지 요청"),
        todo: env
          ? "습도와 온도를 맞춘 뒤 '작업 시작'을 다시 눌러 주세요."
          : "펜이 태블릿에 닿아 있지 않은지, 팔 주변이 안전한지 본 뒤 '작업 시작'을 다시 눌러 주세요. 저절로 이어지지 않고 처음 단계부터 다시 합니다.",
      });
      return true;
    } catch {
      return false;
    }
  }

  // 실물 팔 따라 그리기 (R17): 대시보드에서 시작한 실행이 아니어도(점검 스크립트·관절 따라가기·다른 프로그램)
  // 실물 팔이 움직이면 3D 팔이 그 관절 각을 따라간다. 실물이 가만히 있으면 손대지 않아 화면 조작·시연과 다투지 않는다.
  // 자동 시연이 켜져 있어도 실물 팔이 움직이기 시작하면 시연을 끄고 실물을 따른다 (명령줄로 시작한 실행은 '작업 시작'을 거치지 않음).
  useEffect(() => {
    let last: number[] | null = null;
    let lastTool = "";
    let alive = true;
    let busy = false; // 앞 요청이 안 끝났으면 건너뛴다 (느린 응답이 쌓이면 브라우저 연결 6개를 다 차지해 다른 요청이 밀림, R34)
    const timer = window.setInterval(() => {
      if (liveRunRef.current || busy) return; // 실물 실행 중에는 followLiveRun 이 공구 끝까지 맞춘다
      busy = true;
      void fetch("/api/robot/state")
        .then((r) => (r.ok ? r.json() : null))
        .then((st: { status?: string; last?: { q?: number[] } } | null) => {
          // 점검 스크립트·수퍼바이저가 포트를 쓰는 동안은 status 가 "external" 이고 각도는 그 프로그램이 push 한 값이다
          const q = st?.status === "connected" || st?.status === "external" ? st.last?.q : undefined;
          if (!alive || !q || q.length < 5 || liveRunRef.current) return;
          if (!demoRunningRef.current) { // 시연 중에는 3D 공구가 자국을 찍어야 하므로 실물 추적 표시를 하지 않는다
            sceneRef.current?.noteRealArm(); // 실물 팔을 따라가는 동안 3D 공구는 자기 자국을 안 찍음 (R38)
            realArmSeenAtRef.current = Date.now();
          }
          // 팔이 가만히 있어도 3D 공구가 바뀌면 공구 끝을 다시 펜 끝에 맞춘다 (공구마다 길이가 다름)
          const tool = sceneRef.current?.mountedTool ?? "";
          const jointMoved = !last || q.some((v, i) => Math.abs(v - last![i]) > 0.002);
          // 처음 읽은 값, 또는 팔은 가만히 있고 공구만 바뀐 경우: 아래 `if (first) return;` 으로 자동 시연을 끄지 않는다
          const first = !last || !jointMoved;
          const moved = jointMoved || tool !== lastTool;
          last = q;
          lastTool = tool;
          if (!moved) return;
          if (demoRunningRef.current) {
            if (first) return; // 처음 읽은 값만으로는 시연을 끄지 않는다 (실물이 가만히 있을 수 있음)
            setAutoplay(false);
          }
          setRealJoints(q);
          sceneRef.current?.followRealJoints(q); // 3D 공구 끝을 실물 펜 끝에 맞춤 (R22)
        })
        .catch(() => {})
        .finally(() => { busy = false; });
    }, 100);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  /** 태블릿 작업 따라잡기를 묻는다 (R37): 나를 아는 태블릿은 못 칠한 획을 다시 보내고, 모르는 태블릿은 작업층 전체를 보낸다 */
  function requestTabletWork() {
    syncBusRef.current?.post({ type: "work_request", source: "dashboard", tileId: currentTileRef.current.tileId, applied: { ...strokesAppliedRef.current } });
  }

  async function followLiveRun(tile: string, run: string) {
    const url = `/supervisor-runs/${encodeURIComponent(tile)}/${encodeURIComponent(run)}`;
    let entries: SupervisorPathEntry[] = [];
    let error = "";
    liveRunRef.current = true;
    sceneRef.current?.setLabelOverlay(null); // 실행 중 라벨은 수퍼바이저 탐지로 태블릿이 그린다 (3D 판 그림의 시뮬 라벨과 겹치지 않게)
    setManualMode(false);
    setAutoplay(false);
    // 구역은 그대로 둔다: 수퍼바이저가 지금 구역(--quadrant)으로 탐지하고 팔도 그 구역을 화면 전체로 늘려 긋는다.
    // (예전에는 여기서 칸 전체로 바꿔 선박 위치·시뮬레이터·태블릿이 팔이 작업하는 구역과 달라졌다, R3)
    // 3D 팔은 실물 펜 끝(8770)이 있는 자리에 공구 끝을 맞춘다 → 공구 연출이 실제 자리에서 나옴
    let followBusy = false; // 앞 요청이 안 끝났으면 건너뛴다 (R34)
    const follow = window.setInterval(() => {
      if (followBusy) return;
      followBusy = true;
      void fetch("/api/robot/state")
        .then((r) => r.json())
        .then((st: { last?: { q?: number[]; tip?: { bx: number; by: number; dz: number } }; pen?: { state?: string } }) => {
          const { q, tip } = st.last ?? {};
          if (!liveRunRef.current || !q) return;
          realArmSeenAtRef.current = Date.now();
          setRealJoints(q);
          sceneRef.current?.noteRealArm();
          if (!tip) return sceneRef.current?.followRealJoints(q);
          const [x, y] = screenToContentMm(tip.bx, tip.by);
          sceneRef.current?.followRealTip(x, y, tip.dz, st.pen?.state === "down" && tip.dz < 5, q);
        })
        .catch(() => {})
        .finally(() => { followBusy = false; });
    }, 100);
    try {
      for (;;) {
        const live = (await (await fetch(`${url}?live=1`)).json()) as {
          running?: boolean; error?: string; partial?: boolean;
          entries?: SupervisorPathEntry[]; detections?: LiveDetection[];
        };
        if (live.entries) {
          entries = live.entries;
          // 라벨·경로는 liveOverlay 하나가 만든다 (decision 대상만, 좌표는 수퍼바이저가 적은 화면 mm 그대로)
          const o = liveOverlay(live.entries, live.detections ?? []);
          syncBusRef.current?.post({ type: "label_overlay", source: "dashboard", boxes: labelOnRef.current || detectAllRef.current ? o.boxes : null });
          syncBusRef.current?.post({ type: "path_overlay", source: "dashboard", path: pathOnRef.current ? o.path : null });
        }
        if (live.running === false) error = live.error ?? "";
        if (!live.running && !live.partial) break;
        await new Promise((r) => setTimeout(r, 1000));
      }
    } finally {
      window.clearInterval(follow);
      liveRunRef.current = false;
      requestTabletWork(); // 실행 중 못 받은 태블릿 획이 있으면 따라잡는다 (R37)
      setRealJoints(null);
      syncBusRef.current?.post({ type: "path_overlay", source: "dashboard", path: null });
    }
    if (error) window.alert(`수퍼바이저 실행 실패 (${tile})\n${error}`);
    return entries;
  }

  async function handleStartFullPipeline(demo?: number) {
    if (emergencyStopRef.current || supervisorBusy) return;
    const tile = currentTileRef.current.tileId;
    // 작업 시작 = 항상 실물 (팔 없는 화면 재생은 2026-12-15 에 뺌). 3D 팔은 실물 팔의 상태를 따라간다
    if (!/^[PS]-c\d+-r\d+$/.test(tile)) {
      window.alert("작업 시작은 칸 사진(P-/S- 칸)에서만 돼요 (수퍼바이저가 실물 팔로 실행).");
      return;
    }
    if (!/^(COM\d{1,3}|\/dev\/tty[A-Za-z0-9]+)$/.test(realPort)) {
      window.alert(`실물 팔 포트를 확인해 주세요 (예: COM4): ${realPort}`);
      return;
    }
    if (!window.confirm(`실물 SO-101 팔이 움직입니다 (${tile}, 포트 ${realPort}).\n태블릿 전체화면·팔 주변을 확인했나요?\n멈추기: 이 화면의 정지/비상정지 또는 F4 (펜을 들고 기본 자세로 돌아간 뒤 힘이 풀려요. 돌아가는 중 F4를 또 누르면 그 자리에 섭니다)\n팔에 손이 끼는 등 위급하면 전원 플러그를 뽑으세요.`)) return;
    const mode = DETECTION_MODE[getDetectionSetting().source];
    setSupervisorBusy(true);
    try {
      setRealRunning(true);
      await robotPost("/api/robot/stop_clear", {});            // 지난 정지 요청이 남아 있으면 바로 멈추므로 지움
      // 구역: 태블릿이 지금 보여 주는 구역(2×)과 같은 기준으로 팔이 긋도록 같이 보낸다
      const r = await fetch(`/supervisor-runs/${encodeURIComponent(tile)}?detect=${mode}&arm=real&port=${encodeURIComponent(realPort)}&quadrant=${quadrantRef.current}${demo ? `&demo=${demo}` : ""}`);
      const data = (await r.json()) as { run?: string; error?: string; detail?: string; live?: boolean };
      if (!r.ok || !data.live || !data.run) {
        window.alert(`수퍼바이저 실행 실패 (${tile}, ${mode}): ${data.error ?? r.status}\n${data.detail ?? ""}`);
        return;
      }
      await followLiveRun(tile, data.run);
      await noticeIfStopped(tile, data.run);
    } catch (err) {
      window.alert(`수퍼바이저에 연결하지 못했어요 (개발 서버 필요): ${String(err)}`);
    } finally {
      setSupervisorBusy(false);
      setRealRunning(false);
    }
  }

  /** 수퍼바이저가 이 칸에서 짠 경로(가장 최근 실행)를 받아 전공정으로 재생한다 (4단계) */
  async function handleStartSupervisorPlayback() {
    if (emergencyStopRef.current) return;
    const tile = currentTileRef.current.tileId;
    try {
      const list = (await (await fetch(`/supervisor-runs/${encodeURIComponent(tile)}`)).json()) as { runs?: string[]; error?: string };
      const run = list.runs?.[0];
      if (!run) {
        window.alert(`${tile} 칸의 수퍼바이저 실행 기록이 없어요.\n저장소 루트에서: python -m backend.supervisor.run <판 사진> 로 먼저 돌려 주세요.`);
        return;
      }
      const data = (await (await fetch(`/supervisor-runs/${encodeURIComponent(tile)}/${encodeURIComponent(run)}`)).json()) as {
        entries: SupervisorPathEntry[];
      };
      setManualMode(false);
      setAutoplay(false);
      const unit = quadrantRef.current === "full" ? "q1" : quadrantRef.current;
      handleQuadrantChange(unit);
      setWorkedQuadrants({ [unit]: true });
      sceneRef.current?.startFullPipeline(
        pipelineSpeed,
        (web) => {
          const { stages, unmatched } = supervisorPathsToStages(data.entries, web, isMirroredTile(tile));
          if (unmatched.length) console.warn("[수퍼바이저 재생] 웹 단계가 없는 작업", unmatched);
          return stages;
        },
        `수퍼바이저 경로 · ${run}`
      );
    } catch (err) {
      window.alert(`수퍼바이저 경로를 읽지 못했어요: ${String(err)}`);
    }
  }

  // 작업 한 건의 3D 동작을 보여 주는 최대 시간. 결함이 많으면 몇 분씩 걸려 다른 화면이 멈춘 것처럼 보였다
  const WORK_SHOW_MS = 12000;

  // 녹화용 시연: 실물 팔 없이, 녹화 시나리오의 '작업' 기록마다 같은 단계의 3D 동작을 재생한다
  const [replay, setReplay] = useState(false);
  const speedRef = useRef(pipelineSpeed);
  speedRef.current = pipelineSpeed;

  async function handleStartReplay() {
    if (emergencyStopRef.current) return;
    handleStopFullPipeline();
    await loadDemoTile("P-c25-r03", "q3");
    restartScenario();
    setReplay(true);
  }

  useEffect(() => {
    if (!replay) return;
    if (emergencyStop) {
      setReplay(false);
      return;
    }
    let playing = 0; // 지금 보여 주는 작업 기록 번호 (0 = 없음)
    let played = 0;
    let started = false;
    let since = 0;
    const timer = window.setInterval(() => {
      const scene = sceneRef.current;
      if (!scene) return;
      if (playing) {
        const running = scene.isPipelineRunning();
        started ||= running;
        // 동작이 끝났거나 보여 줄 시간이 지나면 시계를 다시 돌린다 (창이 가려져 3D 가 멈춰도 기록은 이어진다)
        if ((started && !running) || Date.now() - since > WORK_SHOW_MS) {
          if (running) scene.stopFullPipeline();
          playing = 0;
          holdScenario(false);
        }
        return;
      }
      const { work, ended } = scenarioWork();
      if (work && work.id !== played) {
        played = playing = work.id;
        started = false;
        since = Date.now();
        holdScenario(true);
        scene.startFullPipeline(speedRef.current, (web) => web.filter((s) => s.key === work.key), `녹화 재생 · ${work.label}`);
        return;
      }
      if (ended) setReplay(false);
    }, 300);
    return () => {
      window.clearInterval(timer);
      holdScenario(false);
    };
  }, [replay, emergencyStop]);

  // DEMO 는 화면을 열면 바로 녹화를 재생한다: 3D 관제·모사 실험·관제·로그·알림함이 처음부터 같은 시점을 본다
  const startReplayRef = useRef(handleStartReplay);
  startReplayRef.current = handleStartReplay;
  useEffect(() => {
    if (dataSource !== "demo") {
      setReplay(false);
      return;
    }
    const id = window.setTimeout(() => void startReplayRef.current(), 1500); // 3D 장면이 뜰 시간
    return () => window.clearTimeout(id);
  }, [dataSource]);

  // 3D 관제(선박 화면)에도 지금 작업 대상을 적는다
  const [sceneNote, setSceneNote] = useState("");
  const [flow, setFlow] = useState<ReturnType<typeof scenarioFlow> | null>(null);
  useEffect(() => {
    if (dataSource !== "demo") {
      setSceneNote("");
      setFlow(null);
      return;
    }
    const id = window.setInterval(() => {
      const { work, result } = scenarioWork();
      const state = result === "확인대기" ? "관리자 확인 대기" : result === "진행중" ? "작업 중" : result;
      setSceneNote(`P-c25-r03 · ${work?.label ?? "검출 중"} · ${state}`);
      const next = scenarioFlow();
      setFlow((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    }, 500);
    return () => window.clearInterval(id);
  }, [dataSource]);

  /** 시연용 판을 불러와 표면·결함·작업 구역을 맞춘다 (좌현 판이면 라벨 좌우 반전) */
  async function loadDemoTile(tileId: string, unit: Exclude<WorkQuadrant, "full">) {
    setManualMode(false);
    setAutoplay(false);

    const side = tileId.charAt(0);
    const imgUrl = `/assets/rendered_tiles/${side}/${tileId}_tab.jpg`;
    let defects = rawDefectsByTileRef.current[tileId];
    if (!defects || !defects.length) {
      try {
        // 탐지 방식(정답 라벨 / 객체 탐지 노드)에 따라 읽는다
        const meta = await fetchTileLabels(`/assets/rendered_tiles/${side}/${tileId}_labels.json`);
        if (meta) {
          const tw = meta.tile_mm?.[0] || 2970;
          const th = meta.tile_mm?.[1] || 2100;
          const sx = 300 / tw;
          const sy = 200 / th;
          defects = [];
          for (const lbl of meta.labels ?? []) {
            const b = lbl.box_mm;
            if (!b || b.length < 4) continue;
            const raw: [number, number, number, number] = [b[0] * sx, b[1] * sy, b[2] * sx, b[3] * sy];
            const bb = isMirroredTile(tileId) ? mirrorBoxMm(raw) : raw; // 좌현 판은 좌우 반전
            defects.push({
              cls: String(lbl.cls ?? "defect"),
              boxMm: [
                Math.round(bb[0] * 10) / 10,
                Math.round(bb[1] * 10) / 10,
                Math.round(bb[2] * 10) / 10,
                Math.round(bb[3] * 10) / 10,
              ],
              remnant: lbl.remnant,
              source: lbl.source,
            });
          }
          rawDefectsByTileRef.current[tileId] = defects;
        }
      } catch {
        defects = [];
      }
    }

    if (
      currentTileRef.current.tileId !== tileId ||
      !currentTileRef.current.surfaceUrl
    ) {
      lastSyncedTileIdRef.current = tileId;
      currentTileRef.current = { tileId, surfaceUrl: imgUrl };
      setExternalTileId(tileId);
      sceneRef.current?.setSyncedSurface(imgUrl, true, tileId);
    }
    if (defects?.length) {
      sceneRef.current?.setTileDefects(defects, tileId);
      pushTruthDefects(tileId);
    }

    handleQuadrantChange(unit);
    setWorkedQuadrants({ [unit]: true });
    syncBusRef.current?.post({
      type: "scene_state",
      source: "dashboard",
      tileId,
      surfaceUrl: imgUrl,
      quadrant: unit,
    });
  }

  async function handleStartQ3YoloScenario() {
    if (emergencyStopRef.current) return;
    await loadDemoTile("P-c25-r03", "q3");
    sceneRef.current?.startQ3YoloScenario(pipelineSpeed);
  }

  /** 유분 시연: 유분 라벨 4건이 있는 우현 S-c76-r07 좌상(q1) 구역.
   *  B0 탈지(와이퍼) → C2 CAM-2(UV) 유분 재검사 → E1 판정까지 보인다. */
  const OIL_DEMO = { tileId: "S-c76-r07", unit: "q1" as const };
  async function handleStartOilDemo() {
    if (emergencyStopRef.current) return;
    if (pipelineStatus?.running) handleStopFullPipeline();
    await loadDemoTile(OIL_DEMO.tileId, OIL_DEMO.unit);
    sceneRef.current?.startFullPipeline(
      pipelineSpeed,
      undefined,
      `${workCellId(OIL_DEMO.tileId, OIL_DEMO.unit)} 유분 탈지 시연`,
    );
  }

  useEffect(() => {
    if (!pipelineStatus?.running || emergencyStop) {
      sceneRef.current?.setWorkPaused(false);
    }
  }, [pipelineStatus?.running, emergencyStop]);

  function handleStopFullPipeline() {
    sceneRef.current?.stopFullPipeline();
  }

  function handleToolSelect(toolId: string) {
    if (emergencyStopRef.current) return;
    toolByRef.current = "click";
    traceTool("dashboard", `공구 ${activeToolIdRef.current} → ${toolId} (click)`);
    activeToolIdRef.current = toolId;
    setActiveToolId(toolId);
    sceneRef.current?.setActiveTool(toolId);
    syncBusRef.current?.post({ type: "tool_change", source: "dashboard", toolId });
    if (autoClear) {
      sceneRef.current?.clearTrail();
      setWorkedQuadrants({});
      syncBusRef.current?.post({ type: "clear_work", source: "dashboard" });
    }
  }

  const getJointPoints = useCallback(() => sceneRef.current?.jointScreenPoints(), []);

  function handleJointSlider(idx: number, radVal: number) {
    if (emergencyStopRef.current) return;
    setManualMode(true);
    setAutoplay(false);
    const next = sample.jointsRad.slice();
    next[idx] = radVal;
    sceneRef.current?.setTargetJoints(next, true);
  }

  const activeToolMeta =
    END_EFFECTOR_CATALOG.find((t) => t.id === activeToolId) ?? END_EFFECTOR_CATALOG[0];

  // 작업 시작·정지 + 비상정지: 오른쪽 패널 맨 위
  const runControls = (
    <>
            {/* 버튼 하나로 작업 시작 ↔ 정지. 일시정지·재개는 뺐다 (멈추면 처음부터 다시 시작) */}
            <div className="mc-run-ctl in-panel">
              <button
                type="button"
                className={`mc-run-btn ${pipelineStatus?.running ? "running" : ""}`}
                disabled={emergencyStop || replay || (supervisorBusy && !realRunning)}
                title={
                  realRunning
                    ? "실물 팔 정지 (지금 동작을 그 자리에서 멈춤, 토크는 유지)"
                    : pipelineStatus?.running
                    ? "작업 정지 (칠한 자국은 남김, 다시 시작하면 처음부터)"
                    : `전공정 작업 시작: 수퍼바이저가 ${DETECTION_LABEL[detection.source]}로 판단하고 경로를 짠다`
                }
                onClick={() => {
                  if (realRunning) {
                    void robotPost("/api/robot/stop", { why: "대시보드에서 정지" });
                    return;
                  }
                  sceneRef.current?.setWorkPaused(false);
                  if (pipelineStatus?.running) handleStopFullPipeline();
                  else handleStartFullPipeline();
                }}
              >
                {pipelineStatus?.running ? <Square size={14} /> : <Play size={16} />}
                {realRunning ? "실물 작업 중 · 정지" : pipelineStatus?.running ? "정지" : supervisorBusy ? "수퍼바이저 판단 중…" : "작업 시작"}
              </button>
              {!realRunning && !supervisorBusy && (replay || !pipelineStatus?.running) && (
                <button
                  type="button"
                  className="mc-run-btn"
                  disabled={emergencyStop}
                  title="녹화해 둔 시나리오와 작업 동작을 처음부터 재생 (실물 팔은 움직이지 않음)"
                  onClick={() => {
                    sceneRef.current?.setWorkPaused(false);
                    if (!replay) return void handleStartReplay();
                    setReplay(false);
                    handleStopFullPipeline();
                  }}
                >
                  {replay ? <Square size={14} /> : <Play size={16} />}
                  {replay ? "재생 끝내기" : "녹화용 시연"}
                </button>
              )}
            </div>
      {estopSlot}
    </>
  );
  // 유분 시연처럼 따로 돌리는 동작이 있으면 그 상태를 보인다
  const shownFlow = replay || !pipelineStatus?.running ? flow : null;
  const shipNote =
    view === "ship" && sceneNote ? (
      <div
        role="status"
        style={{ position: "fixed", left: "50%", bottom: 24, transform: "translateX(-50%)", zIndex: 40, padding: "0.5rem 0.9rem", borderRadius: 8, background: "var(--panel-alt)", border: "1px solid #facc15", color: "var(--text)", fontWeight: 700 }}
      >
        {/* 배 화면의 칸 이름(P-U…)은 작업 구역 표기라 함께 적는다 */}
        {sceneNote} (3D 표기 {workCellId(activeShipTile?.id ?? "P-c25-r03", quadrant)})
      </div>
    ) : null;

  // 실물 팔 포트·공구 추적 줄: 작업 시작·비상정지 줄 바로 아래
  useEffect(() => {
    const id = window.setInterval(() => {
      const t = lastStrokeToolRef.current;
      setToolTrace(`선택: ${activeToolIdRef.current} (설정: ${toolByRef.current})${t ? `\n마지막 획: ${t}${t !== activeToolIdRef.current ? " ⚠" : ""}` : ""}`);
    }, 500);
    return () => window.clearInterval(id);
  }, []);
  const realArmToggle = (
    <label
      className="mc-real-arm"
      style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, fontSize: 12, marginTop: 6 }}
      title="작업 시작은 수퍼바이저가 실물 SO-101 을 움직인다. 이 칸은 팔 포트"
    >
      <span style={{ whiteSpace: "nowrap" }}>실물 팔 포트</span>
      <input
        type="text"
        value={realPort}
        disabled={supervisorBusy}
        size={7}
        aria-label="실물 팔 포트"
        onChange={(e) => {
          setRealPort(e.target.value.trim());
          localStorage.setItem("mingyu.realPort", e.target.value.trim());
        }}
      />
      <span style={{ flexBasis: "100%", whiteSpace: "pre-line", wordBreak: "keep-all", lineHeight: 1.5, opacity: 0.65, fontSize: 10 }} title="공구 추적: 선택된 공구 · 설정한 쪽 · 마지막 획의 공구 (⚠ = 서로 다름). 기록은 control/calib_data/runs_real/tool_trace.log">{toolTrace}</span>
    </label>
  );

  // 전공정 배속 (1×/2×/4×): 예전 단계 막대 카드는 지우고 공정 흐름 카드 머리줄로 옮김 (2026-12-14)
  const pipelineSpeedSeg = (
    <div className="mc-seg pflow-speed" title="전공정 배속">
      {[1, 2, 4].map((spd) => (
        <button
          key={spd}
          type="button"
          className={`mc-seg-btn ${pipelineSpeed === spd ? "active" : ""}`}
          onClick={() => {
            setPipelineSpeed(spd);
            sceneRef.current?.setPipelineSpeed(spd);
          }}
        >
          {spd}×
        </button>
      ))}
    </div>
  );

  // 로봇 상태 줄: 이동/접촉/교체 + 공구 끝 위치(mm) + IK 오차
  const robotStatusLine = (
            <div className="mc-micro-telemetry">
              <span className="mc-status-inline">
                <span
                  className={`status-dot ${
                    sample.atcState ? "dot-warn" : sample.contact ? "dot-ok" : "dot-muted"
                  }`}
                />
                {emergencyStop ? "정지" : sample.atcState ? sample.atcState : sample.contact ? "접촉" : "이동"}
              </span>
              <code className="mc-mono-dim">
                {sample.tipMm[0].toFixed(1)} · {sample.tipMm[1].toFixed(1)} ·{" "}
                {sample.tipMm[2].toFixed(1)} mm (IK {sample.ikErrMm.toFixed(1)})
              </code>
            </div>
  );

  // 사용 중 공구 카드
  const activeToolCard = (() => {
              const tool = END_EFFECTOR_CATALOG.find((t) => t.id === activeToolId);
              const rev = activeToolId === "08_multi_inspector" ? sample.revolver : undefined;
              const wip = activeToolId === "09_solvent_wiper" ? sample.wiper : undefined;
              return (
                <div className="mc-active-tool" title={tool ? `${tool.name_ko} — ${tool.process}` : undefined}>
                  <span className="mc-active-tool-k">사용 중 공구</span>
                  {/* 검사 장비는 태블릿 왼쪽 칸(CAM-2·3, INS-2~5)에 하나씩 따로 꽂혀 있다: T 번호 없이 장비 이름만 */}
                  <strong>
                    {rev
                      ? `${rev.activeSlot} ${INSP_SHORT_NAMES[rev.activeSlot]}`
                      : `${tool ? (SHORT_TOOL_NAMES[tool.id] ?? tool.name_ko) : "펜"}`}
                  </strong>
                  {rev ? (
                    <span className="mc-active-tool-sub">
                      검사 장비
                      {rev.rotating ? ` · ${rev.targetSlot}(으)로 교체 중` : ""}
                    </span>
                  ) : wip ? (
                    <>
                      {/* 탈지 와이퍼: 천·용제 잔량, 새 천이 닿는 비율, 누르는 힘 상한 */}
                      <span className="mc-active-tool-sub">
                        천 {(wip.clothMm / 1000).toFixed(2)} / {(wip.clothTotalMm / 1000).toFixed(1)} m · 용제 {wip.solventMl.toFixed(0)} mL
                      </span>
                      <span className="mc-active-tool-sub">
                        새 천 {Math.round(wip.fresh * 100)} % · 힘 상한 {wip.forceLimitN} N
                      </span>
                      {wip.clothMm <= 0 ? <span className="mc-active-tool-sub warn">천 소진: 닦이지 않고 번짐</span> : null}
                      {wip.clothMm > 0 && wip.solventMl <= 0 ? <span className="mc-active-tool-sub warn">용제 소진: 마른 천</span> : null}
                      <div className="mc-insp-pick">
                        <button type="button" className="mc-insp-btn" title="누르는 힘 상한 1 N 낮춤" onClick={() => setWiperParams({ forceLimitN: wip.forceLimitN - 1 })}>
                          힘 −
                        </button>
                        <button type="button" className="mc-insp-btn" title="누르는 힘 상한 1 N 높임" onClick={() => setWiperParams({ forceLimitN: wip.forceLimitN + 1 })}>
                          힘 +
                        </button>
                        <button type="button" className="mc-insp-btn" title="새 천 롤·용제로 교체" onClick={() => refillWiper()}>
                          보충
                        </button>
                      </div>
                    </>
                  ) : tool ? (
                    <span className="mc-active-tool-sub">{tool.tier}</span>
                  ) : null}
                </div>
              );
            })();



  // 화면·시연 설정: TABLET SURFACE 머리줄 (제목 오른쪽)
  const viewControls = (
    <>
              {dataSource === "demo" ? (
                <div className="mc-menu" onMouseLeave={() => setDemoMenuOpen(false)}>
                  <button
                    type="button"
                    className={`mc-btn ${demoRunning ? "active" : ""}`}
                    disabled={emergencyStop}
                    onClick={(e) => {
                      // 머리줄이 넘치는 내용을 잘라 내므로, 메뉴는 화면 기준 위치로 띄운다
                      const r = e.currentTarget.getBoundingClientRect();
                      setDemoMenuPos({ left: r.left, top: r.bottom });
                      setDemoMenuOpen((o) => !o);
                    }}
                    title="시연 메뉴 (전공정은 오른쪽 아래 '작업 시작')"
                  >
                    <Play size={12} /> 시연 <ChevronDown size={11} />
                  </button>
                  {demoMenuOpen && (
                    <div className="mc-menu-list" style={{ left: demoMenuPos.left, top: demoMenuPos.top }}>
                      <button
                        type="button"
                        className="mc-menu-item"
                        onClick={() => {
                          setDemoMenuOpen(false);
                          if (pipelineStatus?.running) handleStopFullPipeline();
                          setManualMode(false);
                          setAutoplay(!demoRunning);
                        }}
                        title="공구를 7초마다 차례로 바꿔 끼우며 시연"
                      >
                        {demoRunning ? <Pause size={12} /> : <Play size={12} />}
                        {demoRunning ? "자동 시연 멈춤" : "자동 시연 (공구 순회)"}
                      </button>
                      <button
                        type="button"
                        className="mc-menu-item"
                        onClick={() => {
                          setDemoMenuOpen(false);
                          if (pipelineStatus?.running) handleStopFullPipeline();
                          setManualMode(false);
                          if (walkthroughMode) {
                            // 이미 단계별 보기 중이면 끈다
                            setWalkthroughMode(false);
                            setAutoplay(false);
                          } else {
                            setWalkthroughMode(true);
                            setWalkthroughStep(0);
                            setAutoplay(true);
                          }
                        }}
                        title="T1→T8 도구를 한 개씩 순서대로 보여 줍니다 (작업면 클로즈업)"
                      >
                        <Layers size={12} /> {walkthroughMode ? "단계별 보기 멈춤" : "단계별 보기 (T1→T8)"}
                      </button>
                      <button
                        type="button"
                        className="mc-menu-item"
                        onClick={() => {
                          setDemoMenuOpen(false);
                          void handleStartOilDemo();
                        }}
                        title="우현 S-c76-r07 좌상 구역(유분 4건): B0 탈지 → C2 UV 유분 재검사 → E1 판정"
                      >
                        <Droplet size={12} /> 유분 탈지 시연 ({workCellId(OIL_DEMO.tileId, OIL_DEMO.unit)})
                      </button>
                      <button
                        type="button"
                        className="mc-menu-item"
                        onClick={() => {
                          setDemoMenuOpen(false);
                          void handleStartQ3YoloScenario();
                        }}
                        title="P-c25-r03 좌하판(Q3) YOLO 완벽 인지 → 회색 나철영역 전용 전공정 시연"
                      >
                        <Crosshair size={12} /> 좌하 YOLO 시연
                      </button>
                      <button
                        type="button"
                        className="mc-menu-item"
                        onClick={() => {
                          setDemoMenuOpen(false);
                          void handleStartSupervisorPlayback();
                        }}
                        title="backend/supervisor 가 이 칸에서 짠 경로(가장 최근 실행)를 그대로 재생"
                      >
                        <Play size={12} /> 수퍼바이저 경로 재생
                      </button>
                      <button
                        type="button"
                        className="mc-menu-item"
                        onClick={() => {
                          setDemoMenuOpen(false);
                          const fr = document.querySelector<HTMLIFrameElement>("iframe.kcs-iframe");
                          fr?.contentWindow?.postMessage({ type: "parent:stationDemo", on: !stationDemoOn }, "*");
                        }}
                        title="스테이션(칸 4열) 경로를 따라 블라스팅 → 세척 → 검사 → 국부 보수 → 도장을 작업 단위마다 차례로 시연"
                      >
                        {stationDemoOn ? <Pause size={12} /> : <Play size={12} />}
                        {stationDemoOn ? "경로 시연 멈춤" : "경로대로 작업 시연"}
                      </button>
                      <button
                        type="button"
                        className="mc-menu-item"
                        onClick={() => {
                          setDemoMenuOpen(false);
                          setManualMode(false);
                          setAutoplay(false);
                          // 지금 작업 구역(칸의 4분의 1)만 끝까지
                          const unit = quadrantRef.current === "full" ? "q1" : quadrantRef.current;
                          handleQuadrantChange(unit);
                          setWorkedQuadrants((prev) => ({ ...prev, [unit]: true }));
                          sceneRef.current?.fastForwardPipelineToEnd();
                        }}
                        title="전공정 완료 후 최종 작업 결과물 즉시 확인"
                      >
                        <FastForward size={12} /> 최종 결과 바로 보기
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  className={`mc-btn ${wsConnected ? "mc-btn-danger" : "active"}`}
                  onClick={wsConnected ? disconnectWs : connectWs}
                >
                  <Radio size={12} />
                  {wsConnected ? `WS 해제 (${wsFrames})` : "WS 연결"}
                </button>
              )}
              {/* 단계별 보기 스텝 표시 + 이전/다음 버튼 */}
              {walkthroughMode && (
                <div style={{ display: "inline-flex", alignItems: "center", gap: "2px", marginLeft: 4 }}>
                  <button
                    type="button"
                    className="mc-btn"
                    disabled={walkthroughStep === 0}
                    onClick={() => setWalkthroughStep((s) => Math.max(0, s - 1))}
                    title="이전 도구"
                    style={{ padding: "2px 4px", minWidth: 0 }}
                  >
                    <ChevronLeft size={12} />
                  </button>
                  <span
                    style={{
                      fontSize: 11,
                      whiteSpace: "nowrap",
                      fontWeight: 600,
                      padding: "0 4px",
                      color: "var(--mc-fg, #e2e8f0)",
                    }}
                    title={END_EFFECTOR_CATALOG.find((t) => t.id === WALKTHROUGH_TOOLS[walkthroughStep])?.process ?? ""}
                  >
                    STEP {walkthroughStep + 1}/8 · {SHORT_TOOL_NAMES[WALKTHROUGH_TOOLS[walkthroughStep]] ?? ""}
                  </span>
                  <button
                    type="button"
                    className="mc-btn"
                    disabled={walkthroughStep >= WALKTHROUGH_TOOLS.length - 1}
                    onClick={() => setWalkthroughStep((s) => Math.min(WALKTHROUGH_TOOLS.length - 1, s + 1))}
                    title="다음 도구"
                    style={{ padding: "2px 4px", minWidth: 0 }}
                  >
                    <ChevronRight size={12} />
                  </button>
                  <button
                    type="button"
                    className={`mc-btn ${autoplay ? "active" : ""}`}
                    onClick={() => setAutoplay((a) => !a)}
                    title={autoplay ? "자동 진행 멈춤 (수동 조작)" : "자동 진행 (12초 간격)"}
                    style={{ padding: "2px 6px", minWidth: 0, marginLeft: 2 }}
                  >
                    {autoplay ? <Pause size={11} /> : <Play size={11} />}
                  </button>
                </div>
              )}
              <button
                type="button"
                className="mc-btn"
                onClick={() => {
                  sceneRef.current?.clearTrail();
                  setWorkedQuadrants({});
                  setPipelineStatus(null);
                  syncBusRef.current?.post({ type: "clear_work", source: "dashboard" });
                }}
                disabled={Boolean(pipelineStatus?.running)}
                title={pipelineStatus?.running ? "작업 중에는 지울 수 없음 (먼저 ■ 정지)" : "칠한 자국·작업 기록 지우기"}
              >
                <Eraser size={12} /> 초기화
              </button>

              <select
                className="mc-select"
                value={camPreset}
                onChange={(e) => handleCameraPreset(e.target.value as CameraPreset)}
                title="3D 카메라 시점"
              >
                <option value="orbit">시점: 관찰</option>
                <option value="closeup">시점: 근접</option>
                <option value="toolcloseup">시점: 초근접</option>
              </select>
              <select
                className="mc-select"
                value={detection.source}
                onChange={(e) => setDetectionSetting({ source: e.target.value as DetectionSource })}
                title={
                  "칸 결함을 어디서 가져올지\n" +
                  "정답: 칸을 렌더할 때 적은 라벨\n" +
                  `YOLO (기본): 다운받은 YOLO-World에 결함 7종 이름만 알려 줌 (${detectionWeights.base ?? "가중치 없음"})\n` +
                  `YOLO (파인튜닝): 같은 YOLO-World를 셀 라벨로 학습 (${detectionWeights.finetune ?? "아직 학습 안 함"})\n` +
                  "두 YOLO는 수퍼바이저 객체 탐지 노드(DetectionNode)로 돌고, 처음 칸은 몇 초 걸림"
                }
              >
                {DETECTION_SOURCES.map((src) => (
                  <option
                    key={src}
                    value={src}
                    disabled={(src === "yolo_base" && !detectionWeights.base) || (src === "yolo_finetune" && !detectionWeights.finetune)}
                  >
                    {DETECTION_LABEL[src]}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={`mc-btn ${detectAll ? "active" : ""}`}
                disabled={!!pipelineStatus?.running}
                onClick={() => setDetectAll((v) => !v)}
                title={
                  pipelineStatus?.running
                    ? "탐지는 작업 시작 전에만 쓸 수 있어요"
                    : `칸의 모든 결함 라벨 표시 (지금 탐지 방식: ${DETECTION_LABEL[detection.source].replace("탐지: ", "")})`
                }
              >
                <Crosshair size={11} /> 탐지
              </button>
              <button
                type="button"
                className={`mc-btn ${labelOn ? "active" : ""}`}
                onClick={() => setLabelOn((v) => !v)}
                title="결함 라벨(바운딩 박스) 표시 켜기/끄기"
              >
                <Tags size={11} /> 라벨
              </button>
              <button
                type="button"
                className={`mc-btn ${pathOn ? "active" : ""}`}
                onClick={() => setPathOn((v) => !v)}
                title="작업 경로 보기: 작업 중일 때 지금 단계에서 공구가 지나갈 길"
              >
                <Route size={11} /> 경로
              </button>
    </>
  );

  return (
    <div
      className={`mc-workspace layout-${viewportLayout} ${
        inspectorOpen ? "with-inspector" : "no-inspector"
      }`}
    >
      {stopNotice && createPortal(
        <div className="ri-backdrop">
          <div className="ri-modal" role="alertdialog" aria-label={stopNotice.title}>
            <strong className="ri-modal-title">{stopNotice.title}</strong>
            <div>{stopNotice.tile} · {stopNotice.stage}</div>
            <div className="ri-item overdue">{stopNotice.reason}</div>
            <div className="ri-muted">{stopNotice.todo}</div>
            <div className="ri-actions">
              <button type="button" className="btn btn-xs btn-primary" autoFocus onClick={() => setStopNotice(null)}>확인</button>
            </div>
          </div>
        </div>,
        document.body
      )}
      {/* Zone 1: Top-Left 3rd-Person Ship Context + Bottom-Left Live Tablet Surface */}
      <div className="ship-pane-wrap">
        <div className="left-stack-ship">
          <ShipContextPane
            activeToolId={activeToolId}
            activeToolName={activeToolMeta.name_ko}
            activeProcess={telemetry?.process ?? activeToolMeta.process}
            autoSyncSurface
            workDecal={workDecal}
            externalTileId={externalTileId}
            quadrant={quadrant}
            workedQuadrants={workedQuadrants}
            onQuadrantChange={handleQuadrantChange}
            timeHour={timeHour}
            onTimeHourChange={setTimeHour}
            emergencyStop={emergencyStop}
            microSync={{
              tipMm: sample.tipMm,
              contact: sample.contact,
              jointsRad: sample.jointsRad,
              atcState: sample.atcState,
              toolYaw: sample.toolYaw,
            }}
            expanded={viewportLayout === "ship"}
            controlsHost={shipCtlHost}
            onTileChange={(t) => {
              setActiveShipTile(t);
              // 선박 위치에서 직접 고른 칸이 기준. 바깥(태블릿·시연)에서 정했던 칸이 남아 있으면 선박 위치를 그 칸으로 되돌려 버렸다
              setExternalTileId(t.id);
            }}
            onApplyHeadCam={handleApplyHeadCam}
          />
        </div>

        <div className="mc-pane left-stack-tablet">
          <div className="mc-pane-head">
            <div className="mc-head-left">
              <span className="mc-eyebrow">
                <Tablet size={12} /> TABLET SURFACE
              </span>
              {/* 시연·표면·초기화·시점·라벨·경로: 제목 바로 오른쪽 */}
              <div className="mc-tablet-head-ctl">{viewControls}</div>
            </div>
            <div className="mc-head-right">
            </div>
          </div>
          <div className="mc-pane-body">
            <iframe
              ref={tabletEmbedRef}
              src={`/tablet.html?embed=1&peer=${DASHBOARD_PEER_ID}`}
              className="tablet-embed-iframe"
              title="실시간 작업 태블릿 화면"
            />
          </div>
        </div>
      </div>

      {/* Zone 2: Primary Close-Up SO-101 + ATC Execution Cell */}
      <div className="micro-pane-wrap">
        <div className="mc-pane">
          <div className="mc-pane-head mc-pane-head-nowrap">
            <div className="mc-head-left">
              <span className="mc-eyebrow">
                <Crosshair size={12} /> EXECUTION CELL
              </span>
              <code className="mc-work-area" data-work-area={workAreaKey(simArea)} data-tool={activeToolId} data-tablet-catchup={catchups} title="3D 판이 보여 주는 작업 영역 (VESSEL LOCATOR와 같아야 함)">
                {workAreaId(simArea)}
              </code>
              {emergencyStop && estopDropped > 0 && (
                <span className="mc-err-tag" data-estop-dropped={estopDropped} title="비상정지가 걸려 있어 태블릿 획을 3D 판에 칠하지 않음. 정지를 풀면 다시 칠함">
                  비상정지 중: 태블릿 획 {estopDropped}개 버림
                </span>
              )}
              {areaMismatch && (
                <span className="mc-err-tag" data-work-area-mismatch="1">
                  선박 위치({workCellId(activeShipTile?.id ?? "", quadrant)})와 작업영역 다름
                </span>
              )}
              {wsError && <span className="mc-err-tag">{wsError}</span>}
            </div>

            <div className="mc-head-right">
              <button
                type="button"
                className="mc-btn mc-btn-icon"
                onClick={() =>
                  setViewportLayout((v) => (v === "micro" ? "dual" : "micro"))
                }
                title={viewportLayout === "micro" ? "듀얼 뷰로 복원" : "실행 셀 전체 확대"}
              >
                {viewportLayout === "micro" ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
              </button>

            </div>
          </div>


          <div className="mc-pane-body">
            <div ref={mountRef} className="three-canvas-host" />
            {/* 사용 중 공구: 3D 화면 왼쪽 위 */}
            <div className="mc-exec-tool-tl">{activeToolCard}</div>
            {/* 상태: 이동/접촉/정지 · 공구 끝 좌표 (IK 오차), 3D 화면 오른쪽 위 */}
            <div className="mc-exec-state-tr">{robotStatusLine}</div>
            {JOINT_LABELS_3D && (
              <>
                <JointLabels3D
                  getPoints={getJointPoints}
                  jointsRad={realJoints ? [...realJoints.slice(0, 5), sample.jointsRad[5]] : sample.jointsRad}
                  jointsDeg={realJoints ? [...realJoints.slice(0, 5).map((r) => Math.round((r * 1800) / Math.PI) / 10), sample.jointsDeg[5]] : sample.jointsDeg}
                  disabled={emergencyStop}
                  onJoint={handleJointSlider}
                />
              </>
            )}
          </div>

          {/* SO-101 6축 관절: 믹서 페이더처럼 세로 슬라이더 6개를 한 줄로 */}
          {!JOINT_LABELS_3D && (
          <div className="mc-joint-strip" title="SO-101 6축 관절 (슬라이더를 움직이면 수동 조작)">
            <div className="mc-joint-strip-head">
              <span className="mc-dock-label">관절</span>
              <button
                type="button"
                className={`mc-btn ${manualMode ? "active" : ""}`}
                disabled={emergencyStop}
                onClick={() => setManualMode((m) => !m)}
              >
                {manualMode ? "수동 ON" : "수동"}
              </button>
              <button
                type="button"
                className="mc-btn"
                disabled={emergencyStop}
                onClick={() => {
                  setManualMode(false);
                  setAutoplay(false);
                  sceneRef.current?.resetHome();
                }}
              >
                <RotateCcw size={11} /> 홈
              </button>
            </div>
            <div className="mc-faders">
              {JOINT_META.map((meta, idx) => {
                const rad = sample.jointsRad[idx] ?? 0;
                const deg = sample.jointsDeg[idx] ?? 0;
                return (
                  <label key={meta.key} className="mc-fader" title={meta.label}>
                    <code>{deg > 0 ? `+${deg}` : deg}°</code>
                    <input
                      type="range"
                      min={meta.min}
                      max={meta.max}
                      step={0.01}
                      value={rad}
                      disabled={emergencyStop}
                      aria-label={meta.label}
                      onChange={(e) => handleJointSlider(idx, Number(e.target.value))}
                    />
                    <span>J{idx + 1}</span>
                  </label>
                );
              })}
            </div>
          </div>

          )}
          {/* 공구 고르기는 태블릿 옆 T1~T8 칸에서 한다. 실행 셀만 크게 볼 때는 그 칸이 안 보이므로 이 줄을 띄운다 */}
          {viewportLayout === "micro" && (
          <div className="mc-tool-dock" title="ATC 퀵체인지 공구 전환 (오른쪽 거치대에서 자동 교체)">
            <span className="mc-dock-label">ATC</span>
            <div className="mc-dock-items">
              {/* 검사기는 태블릿 왼쪽 장비 버튼(또는 '사용 중 공구' 카드)에서 고르므로 여기엔 두지 않는다 */}
              {END_EFFECTOR_CATALOG.filter((tool) => tool.id !== "08_multi_inspector").map((tool) => {
                const active = tool.id === activeToolId;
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
                    className={`mc-dock-btn ${active ? "active" : ""}`}
                    disabled={emergencyStop}
                    onClick={() => handleToolSelect(tool.id)}
                    title={`${tool.name_ko} (${tool.tier}) — ${tool.process}`}
                  >
                    <span className={`tier-dot ${tierCls}`} />
                    {SHORT_TOOL_NAMES[tool.id] ?? tool.name_ko}
                  </button>
                );
              })}
            </div>
          </div>
          )}
        </div>
      </div>

      {/* Zone 3: Collapsible Right Inspector Rail */}
      {inspectorOpen && (
        <aside className="mc-inspector">
          <div className="mc-inspector-body">
              <div className="mc-inspector-stack">
                {/* 첫 줄: DEMO/LIVE · 환경. 관제 상태(대기/실행…)는 작업 버튼·공정 막대와 겹쳐 뺐다 */}
                {shipNote}
                {statusSlot && <div className="mc-status-row">{statusSlot}</div>}
                {/* 현재 선박 작업 위치: 셀 번호 + 구역 (tl/tr/bl/br) */}
                <section className={`mc-loc-card compact loc-v-${locVariant}`}>
                  {locVariant === "a" && (
                    <div className="mc-section-head">
                      <span>작업 위치</span>
                      <code title={QUADRANT_META[quadrant].label}>
                        {workCellId(activeShipTile?.id ?? "P-c25-r03", quadrant)}
                      </code>
                    </div>
                  )}
                  {locVariant === "d" || locVariant === "e" ? (
                    <LocMini
                      variant={locVariant}
                      tileId={activeShipTile?.id ?? "P-c25-r03"}
                      quadrant={quadrant}
                      cellLabel={workCellId(activeShipTile?.id ?? "P-c25-r03", quadrant)}
                    />
                  ) : (
                  <HoloShipMap
                    tileId={activeShipTile?.id ?? "P-c25-r03"}
                    quadrant={quadrant}
                    variant={locVariant}
                    cellLabel={workCellId(activeShipTile?.id ?? "P-c25-r03", quadrant)}
                  />
                  )}
                  {/* 선박 위치 화면의 칸 고르기·구역·시점·보기·시각 (ShipContextPane이 여기에 그린다) */}
                  <div ref={setShipCtlHost} />
                </section>
                <section className="mc-ctl-card">
                  <div className="mc-ctl-run">{runControls}</div>
                  {realArmToggle}
                </section>
                {/* 공정 흐름: 흐름도 기준 15개 노드 (B1~E4·E5). 작업 시작 전에도 노드는 보인다 */}
                <section className="pflow-card">
                  <div className="mc-section-head">
                    <span>공정 흐름</span>
                    <code>
                      {shownFlow
                        ? shownFlow.header
                        : pipelineStatus?.completed
                        ? "완료"
                        : pipelineStatus?.running && pipelineStatus.node
                          ? `${pipelineStatus.node} · ${pipelineStatus.overallPct}%`
                          : "대기 · 15노드"}
                    </code>
                  </div>
                  <div className="pflow-subhead">
                    <span className="pflow-defects" title="제거한 결함 / 제거할 결함">
                      {shownFlow
                        ? shownFlow.sub
                        : pipelineStatus?.running || pipelineStatus?.completed
                        ? `결함 ${pipelineStatus.removedCount}/${pipelineStatus.totalRemovable}`
                        : "작업 시작 전"}
                    </span>
                    {pipelineSpeedSeg}
                  </div>
                  <ProcessFlow status={pipelineStatus} override={shownFlow?.nodes} />
                </section>
              </div>
          </div>
        </aside>
      )}
    </div>
  );
}
