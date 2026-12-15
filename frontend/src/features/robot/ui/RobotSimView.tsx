import { HoloShipMap, type LocCardVariant } from "../../vessel/ui/HoloShipMap";
import { ProcessFlow } from "../../surface/ui/ProcessFlow";
import { LocMini } from "../../vessel/ui/LocMini";
import { JointLabels3D } from "./JointLabels3D";
import { refillWiper, setWiperParams } from "../../tooling/domain/wiperState";

/** 관절 표시: true = 3D 라벨(관절 옆 숫자, 눌러서 개별 슬라이더), false = 예전 아래 페이더 띠 */
const JOINT_LABELS_3D = true;
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Crosshair,
  ChevronDown,
  Droplet,
  Eraser,
  FastForward,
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
import type { DataSourceMode } from "../../../shared/domain/types";
import type { RobotTelemetry, SceneLiveSample } from "../domain/types";
import { FastAPIClient, createRobotWebSocket } from "../../../shared/infrastructure/apiClient";
import {
  LABEL_CLASS_META,
  QUADRANT_META,
  workCellId,
  createTabletSyncBus,
  DASHBOARD_PEER_ID,
  traceTool,
  type TabletSyncBus,
  type WorkQuadrant,
} from "../../../shared/infrastructure/tabletSync";
import type { PipelineStatus, RawTileDefect } from "../../surface/application/DefectPipeline";
import { mapDefectToTool } from "../../surface/application/DefectPipeline";
import { supervisorPathsToStages, waypointsToSegments, type SupervisorPathEntry } from "../../supervisor";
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
import { INSP_SHORT_NAMES, SHORT_TOOL_NAMES } from "../../tooling/domain/toolCatalog";
import {
  END_EFFECTOR_CATALOG,
  HOME_JOINTS,
  JOINT_META,
  So101Scene,
  type CameraPreset,
} from "../infrastructure/So101Scene";
import { ShipContextPane, type KcsInsetRegion, type KcsTileSummary } from "../../vessel/ui/ShipContextPane";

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
  const [manualMode, setManualMode] = useState(false);
  const [surfaceKey, setSurfaceKey] = useState<"headcam" | "hull" | "weld">("headcam");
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
  // 공구를 바꿀 때 거치대까지 가서 내려놓고 집어 오는 동작은 늘 켜 둔다 (예전 "ATC 교환" 켬/끔 버튼은 뺐다)
  const atcAnim = true;
  // 공구를 바꾸면 작업 자국을 지운다 (예전에는 끄고 켜는 체크가 있었다)
  const autoClear = true;
  const [followTip, setFollowTip] = useState(false);

  const [wsConnected, setWsConnected] = useState(false);
  const [wsError, setWsError] = useState("");
  const [wsFrames, setWsFrames] = useState(0);
  const [telemetry, setTelemetry] = useState<RobotTelemetry | null>(null);
  const [workDecal, setWorkDecal] = useState<{ tileId: string; dataUrl: string } | null>(null);
  const [externalTileId, setExternalTileId] = useState<string | null>(null);
  const toolByRef = useRef("시작");        // 지금 공구를 마지막으로 정한 쪽 (click·msg:출처·3D 자동·api)
  const lastStrokeToolRef = useRef("");     // 마지막으로 받은 획의 공구 id
  const [toolTrace, setToolTrace] = useState("");
  const liveRunRef = useRef(false); // 실물 실행 중: 태블릿 라벨·경로를 수퍼바이저 실행 폴더에서 읽어 보냄
  // 작업 경로 보기: 작업 중일 때 지금 단계에서 공구가 지나갈 길을 태블릿 화면에 그린다
  const [pathOn, setPathOn] = useState(true); // 기본: 켜 둠
  const [shipCtlHost, setShipCtlHost] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!pathOn) {
      syncBusRef.current?.post({ type: "path_overlay", source: "dashboard", path: null });
      return;
    }
    const push = () => {
      if (liveRunRef.current) return; // 실물 실행 중에는 followLiveRun 이 보냄
      const p = sceneRef.current?.getPathPreview() ?? null;
      syncBusRef.current?.post({ type: "path_overlay", source: "dashboard", path: p });
    };
    push();
    const id = window.setInterval(push, 500);
    return () => window.clearInterval(id);
  }, [pathOn]);
  // 라벨 표시: 켬/끔만. 종류는 고르지 않고, 지금 작업 중인 공구가 떼어 내는 결함만 보여 준다
  const [labelOn, setLabelOn] = useState(true); // 기본: 켜 둠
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
    const push = () => {
      const s = sceneRef.current;
      if (!s || liveRunRef.current) return;
      const all = s.getLabelBoxes();
      // 작업 중: 지금 단계가 처리하는 결함만. 작업 전: 고른 공구가 맡는(주 공구인) 결함만
      const tool = activeToolIdRef.current;
      const shown = detectAllRef.current
        ? [...new Set(all.map((b) => b.cls))]
        : s.getWorkingTargetClasses() ??
          Object.keys(LABEL_CLASS_META).filter((c) => mapDefectToTool(c) === tool);
      s.setLabelOverlay(shown);
      syncBusRef.current?.post({ type: "label_overlay", source: "dashboard", boxes: all.filter((b) => shown.includes(b.cls)) });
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
  const pipelineRunningRef = useRef(false);
  pipelineRunningRef.current = Boolean(pipelineStatus?.running);
  const rawDefectsByTileRef = useRef<Record<string, RawTileDefect[]>>({});
  const [pipelineSpeed, setPipelineSpeed] = useState<number>(2);
  const tabletEmbedRef = useRef<HTMLIFrameElement | null>(null);
  const wsCloseRef = useRef<(() => void) | null>(null);
  const syncBusRef = useRef<TabletSyncBus | null>(null);
  const currentTileRef = useRef<{ tileId: string; surfaceUrl?: string }>({ tileId: "P-c25-r03" });
  const lastStrokeAtRef = useRef(0);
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
      } else if (msg.type === "work_stroke") {
        if (emergencyStopRef.current) return;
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
          if (!liveRunRef.current) s?.moveToTabletPoint(msg.x1, msg.y1, false); // 실물 실행 중 3D 팔은 실물 관절을 따름
          return;
        }
        // 태블릿에서 새로 작업을 시작하면 EXECUTION CELL 시점을 공구 끝 근처로 맞추고 따라가게 한다
        const nowMs = performance.now();
        if (nowMs - lastStrokeAtRef.current > 6000) {
          setCamPreset("work");
          s?.setView("work");
          setFollowTip(true);
        }
        lastStrokeAtRef.current = nowMs;
        const strokeQ = msg.quadrant ?? quadrantRef.current;
        if (strokeQ !== "full") {
          setWorkedQuadrants((prev) => (prev[strokeQ] ? prev : { ...prev, [strokeQ]: true }));
        }
        s?.applyExternalStroke(msg.toolId, msg.x0, msg.y0, msg.x1, msg.y1, strokeQ, msg.pressure);
        if (!liveRunRef.current) s?.moveToTabletPoint(msg.x1, msg.y1, msg.contact);
      }
    });
    syncBusRef.current = bus;

    const el = mountRef.current;
    if (!el) return () => bus.close();

    const s = new So101Scene(el, {
      onStatusChange: (st) => setCadStatus(st.message),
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
        bus.post({ type: "plate_frame", source: "dashboard", tileId, quadrant, dataUrl });
      },
      onWorkSnapshot: (dataUrl, dustUrl) => {
        bus.post({
          type: "work_snapshot",
          source: "dashboard",
          tileId: currentTileRef.current.tileId,
          dataUrl,
          dustUrl,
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
    if (emergencyStop && realRunningRef.current) void robotPost("/api/robot/estop", {});   // 실물 실행 중이면 팔 토크도 끔
    if (emergencyStop) {
      setAutoplay(false);
      setManualMode(false);
    } else {
      setClickNote("비상정지 해제됨 · 작업판 클릭 또는 재실행 대기");
    }
  }, [emergencyStop]);

  useEffect(() => {
    sceneRef.current?.setFollowTip(followTip);
  }, [followTip]);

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

  useEffect(() => {
    if (!autoCycle) return;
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
  }, [autoCycle, autoClear]);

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
    const client = new FastAPIClient(fastapiUrl);
    const scenePollId = window.setInterval(async () => {
      const sc = await client.getTabletScene();
      if (!sc) return;
      if (sc.tile_id && sc.tile_id !== currentTileRef.current.tileId) {
        currentTileRef.current = { tileId: sc.tile_id, surfaceUrl: sc.surface_url };
        setExternalTileId(sc.tile_id);
        syncBusRef.current?.post({
          type: "scene_state",
          source: "dashboard",
          tileId: sc.tile_id,
          surfaceUrl: sc.surface_url,
        });
      } else if (sc.surface_url && sc.surface_url !== currentTileRef.current.surfaceUrl) {
        currentTileRef.current = { ...currentTileRef.current, surfaceUrl: sc.surface_url };
        sceneRef.current?.setSurfaceTexture(sc.surface_url);
        syncBusRef.current?.post({
          type: "scene_state",
          source: "dashboard",
          surfaceUrl: sc.surface_url,
        });
      }
      if (sc.tool_id && sc.tool_id !== activeToolIdRef.current) {
        toolByRef.current = "api";
        activeToolIdRef.current = sc.tool_id;
        setActiveToolId(sc.tool_id);
        sceneRef.current?.setActiveTool(sc.tool_id, { fast: true });
        syncBusRef.current?.post({ type: "tool_change", source: "dashboard", toolId: sc.tool_id });
      }
      if (sc.clear_trail) {
        sceneRef.current?.clearTrail();
        syncBusRef.current?.post({ type: "clear_work", source: "dashboard" });
      }
    }, 2500);
    return () => {
      window.clearInterval(scenePollId);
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
        if (frame.masking_zones.length || frame.target_zones.length || frame.planned_path.length) {
          s.setOverlayData(frame.masking_zones, frame.target_zones, frame.planned_path);
        }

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
          s.setTargetJoints(frame.joints, false);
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

  function handleSurfaceSwitch(next: "hull" | "weld") {
    setSurfaceKey(next);
    sceneRef.current?.setSurfaceTexture(
      next === "hull" ? "/assets/hull_plate.jpg" : "/assets/weld_cross.jpg"
    );
  }

  function handleApplyHeadCam(
    tileId: string,
    dataUrl: string,
    regions: KcsInsetRegion[],
    forceSwitch = false,
    isFinalRender = false,
    totalLabels?: number,
    allDefects?: RawTileDefect[]
  ) {
    if (forceSwitch) {
      setSurfaceKey("headcam");
    }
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
    const targetZones = regions.map((r) => ({
      label: r.kind,
      x0: r.bbox_mm[0],
      y0: r.bbox_mm[1],
      x1: r.bbox_mm[2],
      y1: r.bbox_mm[3],
    }));
    if (!runningSame) {
      sceneRef.current?.setSyncedSurface(dataUrl, targetZones, isNewTile, tileId);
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
  function handleQuadrantChange(next: WorkQuadrant) {
    quadrantRef.current = next;
    setQuadrant(next);
    sceneRef.current?.setQuadrant(next);
    syncBusRef.current?.post({ type: "quadrant_change", source: "dashboard", quadrant: next });
  }

  /**
   * 작업 시작: 작업 판단·경로는 수퍼바이저가 정한다 (backend/supervisor decision.py·planning.py).
   * 개발 서버가 고른 탐지 방식(--detect)으로 수퍼바이저를 이 칸 사진에 돌리고, 그 경로를 전공정으로 재생한다.
   * 칸 사진이 아닌 판(시연용 강판·용접 시편)만 웹 규칙으로 짠다.
   */
  const [supervisorBusy, setSupervisorBusy] = useState(false);
  // 실물로 실행: 켜면 수퍼바이저가 실물 SO-101 까지 움직인다 (보정 = backend/supervisor/nodes/real_arm.py).
  // 기본은 꺼짐(대시보드 화면에서만 재생)이고 새로고침하면 다시 꺼진다. 포트만 기억한다
  const [realArm, setRealArm] = useState(false);
  const [realPort, setRealPort] = useState(() =>
    (typeof localStorage !== "undefined" && localStorage.getItem("mingyu.realPort")) || "COM4"
  );
  const [realRunning, setRealRunning] = useState(false);
  const realRunningRef = useRef(false);
  realRunningRef.current = realRunning;
  function robotPost(path: string, body: unknown) {
    return fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(
      (err) => console.error(`[실물] ${path} 실패`, err)
    );
  }
  /** 실물 실행을 지켜보며 지금 단계의 결함 라벨·경로를 태블릿에 띄운다 (끝날 때까지). 돌려주는 것 = 지금까지의 경로 */
  async function followLiveRun(tile: string, run: string) {
    const url = `/supervisor-runs/${encodeURIComponent(tile)}/${encodeURIComponent(run)}`;
    const mirror = isMirroredTile(tile);
    let entries: SupervisorPathEntry[] = [];
    let error = "";
    liveRunRef.current = true;
    setManualMode(false);
    setAutoplay(false);
    handleQuadrantChange("full"); // 팔은 칸 전체 사진 기준으로 움직이므로 태블릿도 전체 보기
    // 3D 팔은 실물 관절 각도(8770)를 따라간다 → 공구 연출이 실제 자리에서 나옴
    const follow = window.setInterval(() => {
      void fetch("/api/robot/state")
        .then((r) => r.json())
        .then((st: { status?: string; last?: { q?: number[] } }) => {
          if (liveRunRef.current && st.last?.q) sceneRef.current?.setTargetJoints(st.last.q);
        })
        .catch(() => {});
    }, 100);
    try {
      for (;;) {
        const live = (await (await fetch(`${url}?live=1`)).json()) as {
          running?: boolean; error?: string; partial?: boolean;
          entries?: SupervisorPathEntry[]; detections?: { id: number; cls: string; box: number[]; source?: string }[];
        };
        if (live.entries) {
          entries = live.entries;
          const last = entries[entries.length - 1];
          const now = last ? entries.filter((e) => e.stage === last.stage && e.round === last.round) : [];
          // 끝난 것은 하나씩 지운다: 끝난 작업의 대상 전부, 점 작업 중에는 찍은 점이 들어 있는 상자
          const pending = now.filter((e) => !e.done);
          const ids = new Set(pending.flatMap((e) => e.targets ?? []));
          const dabbed = now.flatMap((e) => e.waypoints.filter((w) => w[2]).slice(0, e.done_points ?? 0));
          const hit = (b: number[]) => dabbed.some(([x, y]) => Math.abs(x - b[0]) <= b[2] / 2 + 0.005 && Math.abs(y - b[1]) <= b[3] / 2 + 0.005);
          const boxes = (live.detections ?? [])
            .filter((d) => (!now.length || ids.has(d.id)) && !hit(d.box))
            .map((d) => {
              const [cx, cy, w, h] = d.box;
              const mm: [number, number, number, number] = [(cx - w / 2) * 300, (cy - h / 2) * 200, (cx + w / 2) * 300, (cy + h / 2) * 200];
              return { cls: d.cls, box: mirror ? mirrorBoxMm(mm) : mm, removed: false, source: d.source };
            });
          syncBusRef.current?.post({ type: "label_overlay", source: "dashboard", boxes: labelOn || detectAll ? boxes : null });
          syncBusRef.current?.post({
            type: "path_overlay",
            source: "dashboard",
            path: pathOn && last
              ? { label: `${last.stage} ${last.round}회차`, segs: pending.flatMap((e) => waypointsToSegments(e.waypoints, mirror).slice(e.done_points ?? 0)).map((sg) => ({ kind: sg.kind as "point" | "line", pts: sg.points as [number, number][], done: false, current: true })) }
              : null,
          });
        }
        if (live.running === false) error = live.error ?? "";
        if (!live.running && !live.partial) break;
        await new Promise((r) => setTimeout(r, 1000));
      }
    } finally {
      window.clearInterval(follow);
      liveRunRef.current = false;
      syncBusRef.current?.post({ type: "path_overlay", source: "dashboard", path: null });
    }
    if (error) window.alert(`수퍼바이저 실행 실패 (${tile})\n${error}`);
    return entries;
  }

  async function handleStartFullPipeline() {
    if (emergencyStopRef.current || supervisorBusy) return;
    const tile = currentTileRef.current.tileId;
    const real = realArm;
    if (real) {
      if (!/^[PS]-c\d+-r\d+$/.test(tile)) {
        window.alert("실물 실행은 칸 사진(P-/S- 칸)에서만 돼요. 이 판은 '실물로 실행'을 끄고 화면에서만 보세요.");
        return;
      }
      if (!/^(COM\d{1,3}|\/dev\/tty[A-Za-z0-9]+)$/.test(realPort)) {
        window.alert(`실물 팔 포트를 확인해 주세요 (예: COM4): ${realPort}`);
        return;
      }
      if (!window.confirm(`실물 SO-101 팔이 움직입니다 (${tile}, 포트 ${realPort}).\n태블릿 전체화면·팔 주변을 확인했나요?\n멈추기: 이 화면의 정지/비상정지 또는 F4`)) return;
    }
    const begin = (override?: Parameters<So101Scene["startFullPipeline"]>[1], label?: string) => {
      setManualMode(false);
      setAutoplay(false);
      // 작업 단위 = 칸의 4분의 1 구역: 지금 보고 있는 구역 하나만 공정한다 (칸 전체를 보고 있으면 q1)
      const unit = quadrantRef.current === "full" ? "q1" : quadrantRef.current;
      handleQuadrantChange(unit);
      setWorkedQuadrants({ [unit]: true });
      sceneRef.current?.startFullPipeline(pipelineSpeed, override, label);
    };
    if (!/^[PS]-c\d+-r\d+$/.test(tile)) {
      console.info("[작업 시작] 칸 사진이 아닌 판이라 웹 규칙으로 짬", tile);
      return begin();
    }
    const mode = DETECTION_MODE[getDetectionSetting().source];
    setSupervisorBusy(true);
    try {
      if (real) {
        setRealRunning(true);
        await robotPost("/api/robot/stop_clear", {});            // 지난 정지 요청이 남아 있으면 바로 멈추므로 지움
      }
      const armQ = real ? `&arm=real&port=${encodeURIComponent(realPort)}` : "";
      const r = await fetch(`/supervisor-runs/${encodeURIComponent(tile)}?detect=${mode}${armQ}`);
      const data = (await r.json()) as { entries?: SupervisorPathEntry[]; run?: string; detector?: string; error?: string; detail?: string; live?: boolean };
      if (r.ok && data.live && data.run) data.entries = await followLiveRun(tile, data.run);
      if (!r.ok || !data.entries) {
        window.alert(`수퍼바이저 실행 실패 (${tile}, ${mode}): ${data.error ?? r.status}\n${data.detail ?? ""}`);
        return;
      }
      begin(
        (web) => {
          const { stages, unmatched } = supervisorPathsToStages(data.entries!, web, isMirroredTile(tile));
          if (unmatched.length) console.warn("[작업 시작] 웹 단계가 없는 수퍼바이저 작업", unmatched);
          return stages;
        },
        `수퍼바이저 · ${data.detector ?? mode}`
      );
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

  /** 시연용 판을 불러와 표면·결함·작업 구역을 맞춘다 (좌현 판이면 라벨 좌우 반전) */
  async function loadDemoTile(tileId: string, unit: Exclude<WorkQuadrant, "full">) {
    setManualMode(false);
    setAutoplay(false);
    setSurfaceKey("headcam");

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
      !currentTileRef.current.surfaceUrl ||
      surfaceKey !== "headcam"
    ) {
      lastSyncedTileIdRef.current = tileId;
      currentTileRef.current = { tileId, surfaceUrl: imgUrl };
      setExternalTileId(tileId);
      sceneRef.current?.setSyncedSurface(imgUrl, [], true, tileId);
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

  /** 유분 시연: 기름 라벨 4건이 있는 우현 S-c76-r07 좌상(q1) 구역.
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
                disabled={emergencyStop || (supervisorBusy && !realRunning)}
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
            </div>
      {estopSlot}
    </>
  );

  // 실물로 실행 스위치: 작업 시작·비상정지 줄 바로 아래 (기본 꺼짐 = 대시보드 화면에서만 재생)
  useEffect(() => {
    const id = window.setInterval(() => {
      const t = lastStrokeToolRef.current;
      setToolTrace(`선택: ${activeToolIdRef.current} (설정: ${toolByRef.current})${t ? ` · 마지막 획: ${t}${t !== activeToolIdRef.current ? " ⚠" : ""}` : ""}`);
    }, 500);
    return () => window.clearInterval(id);
  }, []);
  const realArmToggle = (
    <label
      className="mc-real-arm"
      style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, marginTop: 6 }}
      title="켜면 수퍼바이저가 실물 SO-101 까지 움직인다 (보정 켬). 끄면 대시보드 화면에서만 재생"
    >
      <input
        type="checkbox"
        checked={realArm}
        disabled={supervisorBusy}
        onChange={(e) => setRealArm(e.target.checked)}
      />
      실물로 실행
      <span style={{ marginLeft: 8, opacity: 0.65, fontSize: 10 }} title="공구 추적: 선택된 공구 · 설정한 쪽 · 마지막 획의 공구 (⚠ = 서로 다름). 기록은 Sim-to-Real/runs_real/tool_trace.log">{toolTrace}</span>
      {realArm && (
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
      )}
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
                          void handleStartOilDemo();
                        }}
                        title="우현 S-c76-r07 좌상 구역(기름 4건): B0 탈지 → C2 UV 유분 재검사 → E1 판정"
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
              <select
                className="mc-select"
                value={surfaceKey}
                onChange={(e) => {
                  const v = e.target.value as "headcam" | "hull" | "weld";
                  if (v === "headcam") setSurfaceKey("headcam");
                  else handleSurfaceSwitch(v);
                }}
                title="작업판에 띄울 표면 (선박동기: 선박 위치에서 고른 칸을 그대로 따라감)"
              >
                <option value="headcam">표면: 선박동기</option>
                <option value="hull">표면: 외판</option>
                <option value="weld">표면: 시편</option>
              </select>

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
                value={followTip ? "follow" : camPreset}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === "follow") {
                    setFollowTip(true);
                    return;
                  }
                  setFollowTip(false);
                  handleCameraPreset(v as CameraPreset);
                }}
                title="3D 카메라 시점"
              >
                <option value="orbit">시점: 관찰</option>
                <option value="closeup">시점: 근접</option>
                <option value="toolcloseup">시점: 초근접</option>
                <option value="follow">시점: 공구 추적</option>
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
      {/* Zone 1: Top-Left 3rd-Person Ship Context + Bottom-Left Live Tablet Surface */}
      <div className="ship-pane-wrap">
        <div className="left-stack-ship">
          <ShipContextPane
            activeToolId={activeToolId}
            activeToolName={activeToolMeta.name_ko}
            activeProcess={telemetry?.process ?? activeToolMeta.process}
            autoSyncSurface={surfaceKey === "headcam"}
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
            onTileChange={setActiveShipTile}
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
                  jointsRad={sample.jointsRad}
                  jointsDeg={sample.jointsDeg}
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
                      {pipelineStatus?.completed
                        ? "완료"
                        : pipelineStatus?.running && pipelineStatus.node
                          ? `${pipelineStatus.node} · ${pipelineStatus.overallPct}%`
                          : "대기 · 15노드"}
                    </code>
                  </div>
                  <div className="pflow-subhead">
                    <span className="pflow-defects" title="제거한 결함 / 제거할 결함">
                      {pipelineStatus?.running || pipelineStatus?.completed
                        ? `결함 ${pipelineStatus.removedCount}/${pipelineStatus.totalRemovable}`
                        : "작업 시작 전"}
                    </span>
                    {pipelineSpeedSeg}
                  </div>
                  <ProcessFlow status={pipelineStatus} />
                </section>
              </div>
          </div>
        </aside>
      )}
    </div>
  );
}
