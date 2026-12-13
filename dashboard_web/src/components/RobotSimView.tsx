import { HoloShipMap } from "./HoloShipMap";
import { WorkLocationCard } from "./WorkLocationCard";
/** 작업 위치 카드: false = 2D 전개도 카드(검수 후), true = 예전 3D 홀로 카드 (롤백) */
const HOLO_3D_CARD = false;
import { ProcessFlow } from "./ProcessFlow";

/** 오른쪽 패널 공정 플로우차트 (롤백: false) */
const PROCESS_FLOW_PANEL = true;
/** 작업 시작 전 흐름도에 보일 기본 공정 목록 */
const IDLE_FLOW_STAGES = buildFullProcessStages([]).map((st) => ({
  shortLabel: st.shortLabel,
  toolId: st.toolId,
  inspector: st.inspector,
  done: false,
  active: false,
}));
import { JointLabels3D } from "./JointLabels3D";
import { KpiStrip } from "./KpiStrip";

/** 관절 표시: true = 3D 라벨(관절 옆 숫자, 눌러서 개별 슬라이더), false = 예전 아래 페이더 띠 */
const JOINT_LABELS_3D = true;
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Crosshair,
  Eraser,
  ExternalLink,
  FastForward,
  FlaskConical,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Play,
  Radio,
  RotateCcw,
  RotateCw,
  Sliders,
  Square,
  Tablet,
} from "lucide-react";
import type { DataSourceMode, RobotTelemetry, SceneLiveSample } from "../types";
import { FastAPIClient, createRobotWebSocket } from "../api/client";
import { FSM_STATES } from "../api/mockData";
import {
  QUADRANT_META,
  createTabletSyncBus,
  type TabletSyncBus,
  type WorkQuadrant,
} from "../utils/tabletSync";
import type { PipelineStatus, RawTileDefect } from "../three/DefectPipeline";
import { buildFullProcessStages } from "../three/DefectPipeline";
import { SHORT_TOOL_NAMES, TOOL_RACK_SLOTS } from "../three/toolCatalog";
import {
  END_EFFECTOR_CATALOG,
  HOME_JOINTS,
  JOINT_META,
  So101Scene,
  type CameraPreset,
  type ContactOverride,
  type DebugPattern,
} from "../three/So101Scene";
import { ShipContextPane, type KcsInsetRegion, type KcsTileSummary } from "./ShipContextPane";
import { ToolDebugPanel } from "./ToolDebugPanel";

interface RobotSimViewProps {
  dataSource: DataSourceMode;
  fastapiUrl: string;
  wsUrl: string;
  activeFsm: string;
  emergencyStop: boolean;
  /** 비상정지 버튼: 시뮬레이터 오른쪽 아래에 놓는다 */
  estopSlot?: React.ReactNode;
  /** 기업형 화면: 맨 위 핵심 지표 4칸을 보인다 */
  showKpi?: boolean;
  env?: { gateOk?: boolean; rh?: number; tempC?: number };
  /** 현재 위치 경로 (좌현 › 블록 › 칸 › 사분면 › 공정): 상단 상태 줄에 보인다 */
  onLocation?: (path: string[]) => void;
}

/**
 * 공구별 접촉력·이송속도 목표 범위 (SO-101 모형 셀 기준 임시값, 검수 12번).
 * 실제 장비 값은 팀원 API가 붙으면 telemetry.pressure / velocity 로 바뀐다.
 */
const TOOL_TARGETS: Record<string, { f: [number, number]; v: [number, number]; nomF: number; nomV: number }> = {
  "01_needle_scaler": { f: [0.7, 1.1], v: [10, 25], nomF: 0.9, nomV: 18 },
  "02_disc_grinder": { f: [0.9, 1.5], v: [8, 20], nomF: 1.2, nomV: 14 },
  "03_power_wire_brush": { f: [0.5, 1.0], v: [20, 40], nomF: 0.75, nomV: 30 },
  "04_blasting_nozzle": { f: [0, 0], v: [40, 80], nomF: 0, nomV: 60 },
  "05_vacuum_air_nozzle": { f: [0, 0], v: [60, 100], nomF: 0, nomV: 80 },
  "06_pressure_fed_stripe_brush": { f: [0.2, 0.6], v: [15, 35], nomF: 0.4, nomV: 25 },
  "07_airless_spray_gun": { f: [0, 0], v: [80, 160], nomF: 0, nomV: 120 },
  "08_multi_inspector": { f: [0, 0.3], v: [30, 60], nomF: 0.15, nomV: 45 },
  pen_v41: { f: [0.3, 0.9], v: [20, 60], nomF: 0.6, nomV: 42.5 },
};

const FSM_COLORS: Record<string, string> = {
  Idle: "#64748b",
  Perception: "#0ea5e9",
  Planning: "#6366f1",
  Execution: "#10b981",
  Inspection: "#f59e0b",
  Rework: "#f97316",
  Completed: "#22c55e",
  Hold: "#ef4444",
};

export function RobotSimView({
  dataSource,
  fastapiUrl,
  wsUrl,
  activeFsm,
  emergencyStop,
  estopSlot,
  showKpi = false,
  env,
  onLocation,
}: RobotSimViewProps) {
  /** 위험 조작 확인: 작업 중단 / 작업 초기화 (검수 6번) */
  const [confirmAct, setConfirmAct] = useState<null | "stop" | "clear">(null);
  const emergencyStopRef = useRef(emergencyStop);
  emergencyStopRef.current = emergencyStop;
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<So101Scene | null>(null);

  const [cadStatus, setCadStatus] = useState("SO-101 CAD 로딩...");
  const [sample, setSample] = useState<SceneLiveSample>({
    jointsRad: HOME_JOINTS,
    jointsDeg: HOME_JOINTS.map((r) => Math.round(((r * 180) / Math.PI) * 10) / 10),
    tipMm: [150, 100, 19],
    ikErrMm: 0,
    contact: false,
  });
  const [clickNote, setClickNote] = useState<string>("작업판 클릭으로 IK 이동");
  const [autoplay, setAutoplay] = useState(true);
  const [manualMode, setManualMode] = useState(false);
  const [workPaused, setWorkPaused] = useState(false);
  const [tileDefectCount, setTileDefectCount] = useState<number | null>(null);
  const [surfaceKey, setSurfaceKey] = useState<"headcam" | "hull" | "weld">("headcam");
  const lastSyncedTileIdRef = useRef("");
  const [camPreset, setCamPreset] = useState<CameraPreset>("orbit");
  const [activeToolId, setActiveToolId] = useState("06_pressure_fed_stripe_brush");
  const activeToolIdRef = useRef(activeToolId);
  const [viewportLayout, setViewportLayout] = useState<"dual" | "ship" | "micro">("dual");
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [activeShipTile, setActiveShipTile] = useState<KcsTileSummary | null>(null);
  const [atcAnim, setAtcAnim] = useState(true);
  const [sideTab, setSideTab] = useState<"fsm" | "debug">("fsm");
  const [autoCycle, setAutoCycle] = useState(false);
  const [autoClear, setAutoClear] = useState(true);
  const [followTip, setFollowTip] = useState(false);
  const [debugPattern, setDebugPattern] = useState<DebugPattern>("auto");
  const [contactOverride, setContactOverride] = useState<ContactOverride>("auto");
  const [speedScale, setSpeedScale] = useState(1.0);
  const [effectScale, setEffectScale] = useState(1.0);

  const [wsConnected, setWsConnected] = useState(false);
  const [wsError, setWsError] = useState("");
  const [wsFrames, setWsFrames] = useState(0);
  const [telemetry, setTelemetry] = useState<RobotTelemetry | null>(null);
  const [workDecal, setWorkDecal] = useState<{ tileId: string; dataUrl: string } | null>(null);
  const [externalTileId, setExternalTileId] = useState<string | null>(null);
  const [embedRot180, setEmbedRot180] = useState(false);
  const [timeHour, setTimeHour] = useState(10);
  const timeHourRef = useRef(timeHour);
  timeHourRef.current = timeHour;
  const shipSideRef = useRef<"P" | "S">("P");
  shipSideRef.current = activeShipTile?.side ?? "P";
  const [quadrant, setQuadrant] = useState<WorkQuadrant>("q1");
  const quadrantRef = useRef<WorkQuadrant>(quadrant);
  quadrantRef.current = quadrant;
  const [workedQuadrants, setWorkedQuadrants] = useState<Record<string, boolean>>({});
  const [pipelineStatus, setPipelineStatus] = useState<PipelineStatus | null>(null);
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
    const bus = createTabletSyncBus("dashboard", (msg) => {
      const s = sceneRef.current;
      if (msg.type === "state_request") {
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
        if (msg.toolId !== activeToolIdRef.current) {
          activeToolIdRef.current = msg.toolId;
          setActiveToolId(msg.toolId);
          s?.setActiveTool(msg.toolId, { immediate: true });
        }
        const strokeQ = msg.quadrant ?? quadrantRef.current;
        if (strokeQ !== "full") {
          setWorkedQuadrants((prev) => (prev[strokeQ] ? prev : { ...prev, [strokeQ]: true }));
        }
        s?.applyExternalStroke(msg.toolId, msg.x0, msg.y0, msg.x1, msg.y1, strokeQ);
        s?.moveToTabletPoint(msg.x1, msg.y1, msg.contact);
      }
    });
    syncBusRef.current = bus;

    const el = mountRef.current;
    if (!el) return () => bus.close();

    const s = new So101Scene(el, {
      onStatusChange: (st) => setCadStatus(st.message),
      onSample: (live) => setSample(live),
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
      onWorkComposite: (dataUrl, tileId) => {
        if (tileId === currentTileRef.current.tileId) {
          setWorkDecal({ tileId, dataUrl });
        }
      },
      onWorkSnapshot: (dataUrl) => {
        bus.post({
          type: "work_snapshot",
          source: "dashboard",
          tileId: currentTileRef.current.tileId,
          dataUrl,
        });
      },
      onPipelineStatus: (st) => {
        setPipelineStatus(st);
        if (st.running || st.completed) {
          setClickNote(`${st.stageLabel} · 동작 [${st.motionLabel}]`);
        }
      },
      onToolAutoChange: (tid) => {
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
    if (emergencyStop) {
      setAutoplay(false);
      setAutoCycle(false);
      setManualMode(false);
      setClickNote("비상정지(E-STOP) 작동 — 모든 로봇 구동 차단됨");
    } else {
      setClickNote("비상정지 해제됨 · 작업판 클릭 또는 재실행 대기");
    }
  }, [emergencyStop]);

  useEffect(() => {
    sceneRef.current?.setDebugPattern(debugPattern);
  }, [debugPattern]);

  useEffect(() => {
    sceneRef.current?.setContactOverride(contactOverride);
  }, [contactOverride]);

  useEffect(() => {
    sceneRef.current?.setDebugSpeed(speedScale);
  }, [speedScale]);

  useEffect(() => {
    sceneRef.current?.setDebugEffectScale(effectScale);
  }, [effectScale]);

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
    setTileDefectCount(totalLabels ?? allDefects?.length ?? regions.length);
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
        ? `${tileId} 최종 렌더 적용 (결함 ${totalLabels ?? regions.length}건)`
        : `${tileId} 선박 화면 1:1 동기화 (결함 ${regions.length}곳)`
    );
  }

  function handleQuadrantChange(next: WorkQuadrant) {
    quadrantRef.current = next;
    setQuadrant(next);
    sceneRef.current?.setQuadrant(next);
    syncBusRef.current?.post({ type: "quadrant_change", source: "dashboard", quadrant: next });
  }

  function handleStartFullPipeline() {
    if (emergencyStopRef.current) return;
    setManualMode(false);
    setAutoplay(false);
    setWorkedQuadrants({});
    sceneRef.current?.startFullPipeline(pipelineSpeed);
  }

  async function handleStartQ3YoloScenario() {
    if (emergencyStopRef.current) return;
    setManualMode(false);
    setAutoplay(false);
    setSurfaceKey("headcam");

    const tileId = "P-c25-r03";
    const imgUrl = "/assets/rendered_tiles/P/P-c25-r03_tab.jpg";
    let defects = rawDefectsByTileRef.current[tileId];
    if (!defects || !defects.length) {
      try {
        const res = await fetch("/assets/rendered_tiles/P/P-c25-r03_labels.json");
        if (res.ok) {
          const meta = (await res.json()) as {
            tile_mm?: [number, number];
            labels?: Array<{
              cls?: string;
              box_mm?: [number, number, number, number];
              remnant?: boolean;
              source?: string;
            }>;
          };
          const tw = meta.tile_mm?.[0] || 2970;
          const th = meta.tile_mm?.[1] || 2100;
          const sx = 300 / tw;
          const sy = 200 / th;
          defects = [];
          for (const lbl of meta.labels ?? []) {
            const b = lbl.box_mm;
            if (!b || b.length < 4) continue;
            defects.push({
              cls: String(lbl.cls ?? "defect"),
              boxMm: [
                Math.round(b[0] * sx * 10) / 10,
                Math.round(b[1] * sy * 10) / 10,
                Math.round(b[2] * sx * 10) / 10,
                Math.round(b[3] * sy * 10) / 10,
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
    }

    handleQuadrantChange("q3");
    setWorkedQuadrants({ q3: true });
    syncBusRef.current?.post({
      type: "scene_state",
      source: "dashboard",
      tileId,
      surfaceUrl: imgUrl,
      quadrant: "q3",
    });
    sceneRef.current?.startQ3YoloScenario(pipelineSpeed);
  }

  // 사분면 순서 작업: 장면이 다음 사분면으로 넘어가면 화면·태블릿·VESSEL LOCATOR 도 따라간다
  useEffect(() => {
    const q = pipelineStatus?.running ? (pipelineStatus.quadrant as WorkQuadrant | undefined) : undefined;
    if (!q || q === quadrantRef.current) return;
    const prevQ = quadrantRef.current;
    quadrantRef.current = q;
    setQuadrant(q);
    if (prevQ !== "full") setWorkedQuadrants((w) => ({ ...w, [prevQ]: true }));
    syncBusRef.current?.post({ type: "quadrant_change", source: "dashboard", quadrant: q });
  }, [pipelineStatus?.running, pipelineStatus?.quadrant]);

  useEffect(() => {
    if (!pipelineStatus?.running || emergencyStop) {
      setWorkPaused(false);
      sceneRef.current?.setWorkPaused(false);
    }
  }, [pipelineStatus?.running, emergencyStop]);

  function handleStopFullPipeline() {
    sceneRef.current?.stopFullPipeline();
  }

  function handleToolSelect(toolId: string) {
    if (emergencyStopRef.current) return;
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

  const displayedFsm = emergencyStop
    ? "Hold"
    : pipelineStatus && (pipelineStatus.running || pipelineStatus.completed)
      ? pipelineStatus.fsmState
      : telemetry?.fsm_state || activeFsm || "Execution";
  const activeToolMeta =
    END_EFFECTOR_CATALOG.find((t) => t.id === activeToolId) ?? END_EFFECTOR_CATALOG[0];

  const locSide = activeShipTile?.side === "S" ? "우현" : "좌현";
  const locBlock = activeShipTile?.block ?? "C02-U";
  const locTile = activeShipTile?.id ?? "P-c25-r03";
  const locQuad = quadrant !== "full" ? QUADRANT_META[quadrant].label.replace(/\s*\(.*\)$/, "") : "칸 전체";
  const locStage = pipelineStatus?.running ? (pipelineStatus.stages[pipelineStatus.stageIdx]?.shortLabel ?? "") : "";
  const locKey = [locSide, locBlock, locTile, locQuad, locStage].join("|");
  useEffect(() => {
    onLocation?.([`${locSide} 외판`, `블록 ${locBlock}`, `칸 ${locTile}`, locQuad, ...(locStage ? [locStage] : [])]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locKey]);

  const toolTarget = TOOL_TARGETS[activeToolId] ?? TOOL_TARGETS.pen_v41;
  const moving = !!(autoplay || pipelineStatus?.running) && !workPaused && !emergencyStop;
  const forceN = emergencyStop ? 0 : telemetry?.pressure ?? (sample.contact ? toolTarget.nomF : 0);
  const speedMm = emergencyStop ? 0 : telemetry?.velocity ?? (moving ? toolTarget.nomV : 0);
  const fOut = sample.contact && toolTarget.f[1] > 0 && (forceN < toolTarget.f[0] || forceN > toolTarget.f[1]);
  const vOut = moving && (speedMm < toolTarget.v[0] || speedMm > toolTarget.v[1]);
  const rangeTxt = (r: [number, number], d: number) => (r[1] === 0 ? "비접촉" : `목표 ${r[0].toFixed(d)}~${r[1].toFixed(d)}`);

  const kpi = showKpi ? (
    <KpiStrip
      stage={pipelineStatus?.running || pipelineStatus?.completed ? pipelineStatus.stageLabel : (telemetry?.process ?? activeToolMeta.process)}
      toolName={SHORT_TOOL_NAMES[activeToolMeta.id] ?? activeToolMeta.name_ko}
      running={!!pipelineStatus?.running}
      paused={workPaused}
      demoPlay={autoplay && !manualMode && !pipelineStatus?.running}
      estop={emergencyStop}
      pct={pipelineStatus?.overallPct ?? 0}
      stageNo={pipelineStatus ? Math.min(pipelineStatus.stages.length, pipelineStatus.stageIdx + 1) : 0}
      stageTotal={pipelineStatus?.stages.length ?? 0}
      removed={pipelineStatus?.removedCount ?? 0}
      removable={pipelineStatus?.totalRemovable ?? 0}
      tileDefects={tileDefectCount}
      gateOk={env?.gateOk}
      rh={env?.rh}
      tempC={env?.tempC}
    />
  ) : null;

  return (
    <div className={showKpi ? "ent-sim" : "ent-sim-off"}>
    {kpi}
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
              mountedToolId: sample.mountedToolId,
              atcBoom: sample.atcBoom,
            }}
            expanded={viewportLayout === "ship"}
            onToggleExpand={() =>
              setViewportLayout((v) => (v === "ship" ? "dual" : "ship"))
            }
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
              <code className="mc-mono-tag">{activeShipTile?.id ?? "P-c25-r03"}</code>
              {quadrant !== "full" && (
                <span className="mc-mono-tag" style={{ borderColor: "rgba(245,158,11,0.45)", color: "#fde68a" }}>
                  {QUADRANT_META[quadrant].label}
                </span>
              )}
              <span className="mc-meta-dim" data-ent-hide="">
                {SHORT_TOOL_NAMES[activeToolId] ?? activeToolMeta.name_ko}
              </span>
            </div>
            <div className="mc-head-right">
              <button
                type="button"
                className="mc-btn"
                data-ent-hide=""
                onClick={() => setConfirmAct("clear")}
                title="작업 궤적 지우기"
              >
                <Eraser size={11} /> 초기화
              </button>
              <button
                type="button"
                className={`mc-btn ${embedRot180 ? "active" : ""}`}
                onClick={() => {
                  setEmbedRot180((r) => !r);
                  tabletEmbedRef.current?.contentWindow?.postMessage({ type: "tablet:toggleRot" }, "*");
                }}
                title="태블릿 화면 180도 회전"
              >
                <RotateCw size={11} /> 180°
              </button>
              <a
                href="/tablet.html"
                target="_blank"
                rel="noreferrer"
                className="mc-btn"
                style={{ textDecoration: "none" }}
                title="Kamvas 전체화면 새 창으로 열기"
              >
                <ExternalLink size={11} /> 새 창
              </a>
            </div>
          </div>
          <div className="mc-pane-body">
            <iframe
              ref={tabletEmbedRef}
              src="/tablet.html?embed=1"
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
              {dataSource === "demo" ? (
                <>
                  <button
                    data-ent-hide=""
                    type="button"
                    className={`mc-btn ${autoplay && !manualMode && !pipelineStatus?.running ? "active" : ""}`}
                    disabled={emergencyStop}
                    onClick={() => {
                      if (pipelineStatus?.running) handleStopFullPipeline();
                      setManualMode(false);
                      setAutoplay((a) => !a);
                    }}
                  >
                    {autoplay && !manualMode && !pipelineStatus?.running ? (
                      <Pause size={12} />
                    ) : (
                      <Play size={12} />
                    )}
                    {autoplay && !manualMode && !pipelineStatus?.running ? "일시정지" : "시연 재생"}
                  </button>
                  <button
                    data-ent-hide=""
                    type="button"
                    className={`mc-btn ${pipelineStatus?.running ? "mc-btn-danger" : "mc-btn-pipe"}`}
                    disabled={emergencyStop}
                    onClick={
                      pipelineStatus?.running ? handleStopFullPipeline : handleStartFullPipeline
                    }
                    title="① 표면처리(B1~B6·Q1) → ② 청소(C1~C2) → ③ 도장(D0~D1) → ④ 검사·후속(E1~E4·E5) 15단계 전공정 실행"
                  >
                    {pipelineStatus?.running ? <Square size={11} /> : <Play size={11} />}
                    {pipelineStatus?.running ? "전공정 정지" : "전공정 실행"}
                  </button>
                  <select
                    className="mc-tile-select mc-demo-select"
                    value=""
                    disabled={emergencyStop}
                    title="발표용 시연 바로가기"
                    onChange={(e) => {
                      const v = e.target.value;
                      e.target.value = "";
                      if (v === "yolo") void handleStartQ3YoloScenario();
                      if (v === "final") {
                        setManualMode(false);
                        setAutoplay(false);
                        if (quadrantRef.current === "q3" || pipelineStatus?.quadrant === "q3") {
                          handleQuadrantChange("q3");
                          setWorkedQuadrants({ q3: true });
                        } else {
                          handleQuadrantChange("full");
                        }
                        sceneRef.current?.fastForwardPipelineToEnd();
                      }
                    }}
                  >
                    <option value="" disabled>시연 바로가기</option>
                    <option value="yolo">좌하 YOLO 시연</option>
                    <option value="final">최종 결과 보기</option>
                  </select>
                  <button
                    data-ent-hide=""
                    type="button"
                    className="mc-btn mc-btn-yolo"
                    disabled={emergencyStop}
                    onClick={() => void handleStartQ3YoloScenario()}
                    title="P-c25-r03 좌하판(Q3) YOLO 완벽 인지 → 회색 나철영역 전용 전공정 시연"
                  >
                    <Crosshair size={11} /> 좌하 YOLO 시연
                  </button>
                  <button
                    data-ent-hide=""
                    type="button"
                    className="mc-btn"
                    disabled={emergencyStop}
                    onClick={() => {
                      setManualMode(false);
                      setAutoplay(false);
                      if (quadrantRef.current === "q3" || pipelineStatus?.quadrant === "q3") {
                        handleQuadrantChange("q3");
                        setWorkedQuadrants({ q3: true });
                      } else {
                        handleQuadrantChange("full");
                      }
                      sceneRef.current?.fastForwardPipelineToEnd();
                    }}
                    title="전공정 완료 후 최종 작업 결과물 즉시 확인"
                  >
                    <FastForward size={11} /> 최종 결과
                  </button>
                </>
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
              {wsError && <span className="mc-err-tag">{wsError}</span>}
            </div>

            <div className="mc-head-right">
              <select
                className="mc-tile-select"
                value={surfaceKey}
                title="작업판 표면: 선박동기 = 왼쪽 선박 화면의 현재 칸을 그대로 동기화"
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === "headcam") setSurfaceKey("headcam");
                  else handleSurfaceSwitch(v as "hull" | "weld");
                }}
              >
                <option value="headcam">표면: 선박동기</option>
                <option value="hull">표면: 외판</option>
                <option value="weld">표면: 시편</option>
              </select>

              <button
                type="button"
                className="mc-btn"
                disabled={emergencyStop}
                onClick={() => setConfirmAct("clear")}
                title="작업 궤적과 진행을 지우기 (확인 후 실행)"
              >
                <Eraser size={12} /> 초기화
              </button>

              <div className="mc-seg">
                {(
                  [
                    ["orbit", "관찰"],
                    ["closeup", "근접"],
                    ["toolcloseup", "초근접"],
                  ] as Array<[CameraPreset, string]>
                ).map(([preset, label]) => (
                  <button
                    key={preset}
                    type="button"
                    className={`mc-seg-btn ${camPreset === preset ? "active" : ""}`}
                    onClick={() => handleCameraPreset(preset)}
                  >
                    {label}
                  </button>
                ))}
              </div>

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

              <button
                type="button"
                className={`mc-btn mc-btn-icon ${inspectorOpen ? "active" : ""}`}
                onClick={() => setInspectorOpen((o) => !o)}
                title="우측 관제 인스펙터 열기/닫기"
              >
                {inspectorOpen ? <PanelRightClose size={13} /> : <PanelRightOpen size={13} />}
              </button>
            </div>
          </div>

          {pipelineStatus && pipelineStatus.stages.length > 0 && (
            <div className="mc-pipeline-bar">
              {!(showKpi && PROCESS_FLOW_PANEL) && (
              <div className="mc-pipe-stages">
                {pipelineStatus.stages.map((st) => (
                  <span
                    key={st.idx}
                    className={`mc-pipe-chip ${st.done ? "done" : st.active ? "active" : ""}`}
                    title={st.phase ? `${st.phase} · ${st.node ?? ""}` : st.shortLabel}
                  >
                    {st.shortLabel}
                  </span>
                ))}
              </div>
              )}
              <div className="mc-pipe-meta">
                {pipelineStatus.scenarioLabel && (
                  <span
                    className="mc-mono-tag"
                    style={{ borderColor: "rgba(34, 211, 238, 0.45)", color: "#a5f3fc" }}
                  >
                    {pipelineStatus.scenarioLabel}
                  </span>
                )}
                {pipelineStatus.phase && pipelineStatus.node && (
                  <span className="mc-pipe-phase">
                    {pipelineStatus.phase} · {pipelineStatus.node}
                  </span>
                )}
                <span className="mc-mono-tag">
                  {pipelineStatus.motionLabel}
                </span>
                {pipelineStatus.criteria && (
                  <span className="mc-pipe-criteria" title={pipelineStatus.inspector ?? undefined}>
                    {pipelineStatus.criteria}
                    {pipelineStatus.inspector ? ` (${pipelineStatus.inspector})` : ""}
                  </span>
                )}
                <span className="mc-mono-dim">
                  결함 {pipelineStatus.removedCount}/{pipelineStatus.totalRemovable} ·{" "}
                  <strong>{pipelineStatus.overallPct}%</strong>
                </span>
                <div className="mc-seg">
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
              </div>
            </div>
          )}

          <div className="mc-pane-body">
            <div ref={mountRef} className="three-canvas-host" />
            <div className="mc-micro-telemetry" data-ent-hide="">
              <span className="mc-status-inline">
                <span
                  className={`status-dot ${
                    sample.atcState ? "dot-warn" : sample.contact ? "dot-ok" : "dot-muted"
                  }`}
                />
                {sample.atcState ? sample.atcState : sample.contact ? "접촉" : "이동"}
              </span>
              <code className="mc-mono-dim">
                {sample.tipMm[0].toFixed(1)} · {sample.tipMm[1].toFixed(1)} ·{" "}
                {sample.tipMm[2].toFixed(1)} mm (IK {sample.ikErrMm.toFixed(1)})
              </code>
            </div>
            {(() => {
              const tool = END_EFFECTOR_CATALOG.find((t) => t.id === activeToolId);
              const slot = TOOL_RACK_SLOTS.find((t) => t.toolId === activeToolId);
              const rev = activeToolId === "08_multi_inspector" ? sample.revolver : undefined;
              return (
                <div className="mc-active-tool" title={tool ? `${tool.name_ko} — ${tool.process}` : undefined}>
                  <span className="mc-active-tool-k">사용 중 공구</span>
                  <strong>
                    {slot ? `T${slot.slotNo} ` : ""}
                    {tool ? (SHORT_TOOL_NAMES[tool.id] ?? tool.name_ko) : "펜"}
                  </strong>
                  {rev ? (
                    <span className="mc-active-tool-sub">
                      리볼버 칸 {rev.activeSlot}
                      {rev.rotating ? ` → ${rev.targetSlot} 회전 중` : ""}
                    </span>
                  ) : tool ? (
                    <span className="mc-active-tool-sub">{tool.tier}</span>
                  ) : null}
                  {sample.atcState ? <span className="mc-active-tool-sub warn">{sample.atcState}</span> : null}
                </div>
              );
            })()}
            {estopSlot}
            {/* 작업 시작 / 일시정지 / 재개: 비상정지 바로 위 */}
            <div className="mc-run-ctl">
              {pipelineStatus?.running && (
                <button
                  type="button"
                  className="mc-run-stop"
                  disabled={emergencyStop}
                  title="작업 중단 (진행이 처음으로 돌아가요, 확인 후 실행)"
                  onClick={() => setConfirmAct("stop")}
                >
                  <Square size={13} /> 중단
                </button>
              )}
              <button
                type="button"
                className={`mc-run-btn ${pipelineStatus?.running ? (workPaused ? "paused" : "running") : ""}`}
                disabled={emergencyStop}
                onClick={() => {
                  if (!pipelineStatus?.running) {
                    setWorkPaused(false);
                    sceneRef.current?.setWorkPaused(false);
                    handleStartFullPipeline();
                  } else {
                    const next = !workPaused;
                    setWorkPaused(next);
                    sceneRef.current?.setWorkPaused(next);
                  }
                }}
              >
                {pipelineStatus?.running && !workPaused ? <Pause size={16} /> : <Play size={16} />}
                {!pipelineStatus?.running ? "작업 시작" : workPaused ? "재개" : "일시정지"}
              </button>
            </div>
            {confirmAct && (
              <div className="mc-confirm" role="dialog" aria-label="작업 확인">
                <strong>{confirmAct === "stop" ? "작업을 중단할까요?" : "작업 궤적과 진행을 지울까요?"}</strong>
                <span>
                  {confirmAct === "stop"
                    ? "지금까지 진행이 처음으로 돌아가요. 잠깐 멈추려면 일시정지를 쓰세요."
                    : "태블릿 궤적, 사분면 완료 표시, 공정 진행이 모두 지워져요."}
                </span>
                <div className="mc-confirm-btns">
                  <button type="button" className="mc-btn" onClick={() => setConfirmAct(null)}>
                    취소
                  </button>
                  <button
                    type="button"
                    className="mc-btn mc-btn-danger"
                    onClick={() => {
                      if (confirmAct === "stop") {
                        setWorkPaused(false);
                        sceneRef.current?.setWorkPaused(false);
                        handleStopFullPipeline();
                      } else {
                        sceneRef.current?.stopFullPipeline();
                        sceneRef.current?.clearTrail();
                        setWorkedQuadrants({});
                        setPipelineStatus(null);
                        syncBusRef.current?.post({ type: "clear_work", source: "dashboard" });
                      }
                      setConfirmAct(null);
                    }}
                  >
                    {confirmAct === "stop" ? "중단" : "지우기"}
                  </button>
                </div>
              </div>
            )}
            {autoplay && !manualMode && !pipelineStatus?.running && !emergencyStop && (
              <div className="mc-demo-badge" title="작업 시작 전 미리보기 동작이에요. 실제 공정 진행에는 들어가지 않아요.">
                시연 동작 · 실제 작업 아님
              </div>
            )}
            {JOINT_LABELS_3D && (
              <>
                <JointLabels3D
                  getPoints={getJointPoints}
                  jointsRad={sample.jointsRad}
                  jointsDeg={sample.jointsDeg}
                  disabled={emergencyStop}
                  onJoint={handleJointSlider}
                />
                <div className="mc-joint-ctl">
                  <button
                    type="button"
                    className={`mc-btn ${manualMode ? "active" : ""}`}
                    disabled={emergencyStop}
                    onClick={() => setManualMode((m) => !m)}
                    title="관절 숫자를 누르면 그 관절만 슬라이더로 조작"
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
              </>
            )}
            <div className="mc-quiet-caption">
              <span>{cadStatus}</span>
              <span>·</span>
              <span>{clickNote}</span>
            </div>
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
          <div className="mc-tool-dock" title="ATC 퀵체인지 공구 전환 (오른쪽 거치대에서 자동 교체)">
            <span className="mc-dock-label">ATC</span>
            <div className="mc-dock-items">
              {END_EFFECTOR_CATALOG.map((tool) => {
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
        </div>
      </div>

      {/* Zone 3: Collapsible Right Inspector Rail */}
      {inspectorOpen && (
        <aside className="mc-inspector">
          <div className="mc-inspector-tabs">
            <button
              type="button"
              className={`mc-tab-btn ${sideTab === "fsm" ? "active" : ""}`}
              onClick={() => setSideTab("fsm")}
            >
              <Sliders size={13} /> 관제 · 관절
            </button>
            <button
              type="button"
              className={`mc-tab-btn ${sideTab === "debug" ? "active" : ""}`}
              onClick={() => setSideTab("debug")}
            >
              <FlaskConical size={13} /> 공구 디버그
            </button>
          </div>

          <div className="mc-inspector-body">
            {sideTab === "debug" ? (
              <ToolDebugPanel
                activeToolId={activeToolId}
                sample={sample}
                autoCycle={autoCycle}
                onToggleAutoCycle={() => {
                  setAutoCycle((c) => {
                    const next = !c;
                    if (next) {
                      setManualMode(false);
                      setAutoplay(true);
                    }
                    return next;
                  });
                }}
                atcAnim={atcAnim}
                onToggleAtcAnim={() => setAtcAnim((v) => !v)}
                onSelectTool={(id) => {
                  setManualMode(false);
                  setAutoplay(true);
                  handleToolSelect(id);
                }}
                onToolCloseup={() => handleCameraPreset("toolcloseup")}
                followTip={followTip}
                onToggleFollowTip={() => setFollowTip((f) => !f)}
                contactOverride={contactOverride}
                onContactOverride={setContactOverride}
                debugPattern={debugPattern}
                onDebugPattern={(pat) => {
                  setManualMode(false);
                  setAutoplay(true);
                  setDebugPattern(pat);
                }}
                speedScale={speedScale}
                onSpeedScale={setSpeedScale}
                effectScale={effectScale}
                onEffectScale={setEffectScale}
                autoClear={autoClear}
                onToggleAutoClear={() => setAutoClear((v) => !v)}
              />
            ) : (
              <div className="mc-inspector-stack">
                {/* Active Vessel Location Card */}
                <section className="mc-loc-card">
                  <div className="mc-section-head">
                    <span>현재 선박 작업 위치</span>
                    <code>{activeShipTile?.id ?? "P-c25-r03"}</code>
                  </div>
                  {HOLO_3D_CARD ? (
                    <HoloShipMap tileId={activeShipTile?.id ?? "P-c25-r03"} />
                  ) : (
                    <WorkLocationCard tileId={activeShipTile?.id ?? "P-c25-r03"} />
                  )}
                </section>

                {showKpi && (
                  <section className={`ent-metrics ${PROCESS_FLOW_PANEL ? "compact" : ""}`}>
                    <div className={`ent-metric ${fOut ? "out" : ""}`}>
                      <span>접촉력</span>
                      <strong>
                        {forceN.toFixed(2)}
                        <small> N</small>
                      </strong>
                      <em>{rangeTxt(toolTarget.f, 1)}{toolTarget.f[1] > 0 ? " N" : ""}</em>
                    </div>
                    <div className={`ent-metric ${vOut ? "out" : ""}`}>
                      <span>이송속도</span>
                      <strong>
                        {speedMm.toFixed(1)}
                        <small> mm/s</small>
                      </strong>
                      <em>목표 {toolTarget.v[0]}~{toolTarget.v[1]} mm/s</em>
                    </div>
                    {!PROCESS_FLOW_PANEL && (
                      <>
                        <div className="ent-metric">
                          <span>상태</span>
                          <strong style={{ color: FSM_COLORS[displayedFsm] ?? "#e2e8f0", fontSize: 18 }}>{displayedFsm}</strong>
                        </div>
                        <div className="ent-metric">
                          <span>공구</span>
                          <strong style={{ fontSize: 16 }}>
                            {TOOL_RACK_SLOTS.find((t) => t.toolId === activeToolId) ? `T${TOOL_RACK_SLOTS.find((t) => t.toolId === activeToolId)!.slotNo} ` : ""}
                            {SHORT_TOOL_NAMES[activeToolId] ?? activeToolMeta.name_ko}
                          </strong>
                        </div>
                      </>
                    )}
                  </section>
                )}

                {showKpi && PROCESS_FLOW_PANEL && (
                  <section className="pflow-card">
                    <div className="mc-section-head">
                      <span>공정 흐름</span>
                      <code>
                        {pipelineStatus?.completed
                          ? "완료"
                          : pipelineStatus?.running
                            ? `${Math.min(pipelineStatus.stages.length, pipelineStatus.stageIdx + 1)} / ${pipelineStatus.stages.length}`
                            : "대기"}
                      </code>
                    </div>
                    <ProcessFlow stages={pipelineStatus?.stages?.length ? pipelineStatus.stages : IDLE_FLOW_STAGES} completed={!!pipelineStatus?.completed} />
                  </section>
                )}

                {/* FSM State Strip */}
                <section className="mc-section" data-ent-hide="">
                  <div className="mc-section-head">
                    <span>Supervisor FSM</span>
                    <strong style={{ color: FSM_COLORS[displayedFsm] ?? "#e2e8f0" }}>
                      {displayedFsm}
                    </strong>
                  </div>
                  <div className="fsm-grid">
                    {FSM_STATES.map((st) => {
                      const active = st.toLowerCase() === displayedFsm.toLowerCase();
                      const color = FSM_COLORS[st] ?? "#64748b";
                      return (
                        <span
                          key={st}
                          className={`fsm-pill ${active ? "active" : ""}`}
                          style={
                            active
                              ? { backgroundColor: color, borderColor: color, color: "#fff" }
                              : undefined
                          }
                        >
                          {st}
                        </span>
                      );
                    })}
                  </div>
                  <div className="kv-row">
                    <span>활성 공정</span>
                    <strong>{telemetry?.process ?? activeToolMeta.process}</strong>
                  </div>
                  <div className="kv-row">
                    <span>장착 공구</span>
                    <strong>
                      {activeToolMeta.name_ko} ({activeToolMeta.tier})
                    </strong>
                  </div>
                  <div className="kv-row">
                    <span>접촉력 / 이송속도</span>
                    <strong className="mono">
                      {(telemetry?.pressure ?? (sample.contact ? 0.68 : 0.0)).toFixed(2)} N ·{" "}
                      {(telemetry?.velocity ?? (autoplay ? 42.5 : 0.0)).toFixed(1)} mm/s
                    </strong>
                  </div>
                </section>

              </div>
            )}
          </div>
        </aside>
      )}
    </div>
    </div>
  );
}
