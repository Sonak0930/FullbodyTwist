import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Eraser,
  Eye,
  EyeOff,
  Maximize2,
  Radio,
  RotateCw,
} from "lucide-react";
import {
  DEFAULT_FASTAPI_URL,
  FastAPIClient,
  createRobotWebSocket,
  deriveWsUrl,
  normalizeToolId,
} from "../api/client";
import {
  applyDustLayerStroke,
  applyToolSurfaceStroke,
  extractBaseSurfaceData,
  type BaseSurfaceData,
} from "../three/SurfaceWorkRenderer";
import {
  END_EFFECTOR_CATALOG,
  SHORT_TOOL_NAMES,
  TOOL_RACK_SLOTS,
  detectToolSlotInCoords,
} from "../three/toolCatalog";
import {
  QUADRANT_META,
  computeSolarLighting,
  createTabletSyncBus,
  tabletToPlateMm,
  type TabletSyncBus,
  type WorkQuadrant,
} from "../utils/tabletSync";

const KV_WORK_W = 300;
const KV_WORK_H = 200;
const PX_PER_MM = 4; // 1200 x 800 px crisp work overlay

interface RenderedTileEntry {
  id: string;
  weld_m: number;
  label_count: number;
  reachable: boolean;
  imgUrl: string;
}

interface RenderedTileManifest {
  defaultTile: string;
  orderedReachable: string[];
  tiles: Record<string, RenderedTileEntry>;
}

interface StageGeometry {
  scrW: number;
  scrH: number;
  ox: number;
  oy: number;
}

function slotStyle(range: [number, number, number, number], g: StageGeometry) {
  const [x0, y0, x1, y1] = range;
  return {
    left: `${((g.ox + x0) / g.scrW) * 100}%`,
    top: `${((g.oy + y0) / g.scrH) * 100}%`,
    width: `${((x1 - x0) / g.scrW) * 100}%`,
    height: `${((y1 - y0) / g.scrH) * 100}%`,
  };
}

export function TabletApp() {
  const params = new URLSearchParams(window.location.search);
  const isEmbed = params.get("embed") === "1";
  const stageGeo: StageGeometry = isEmbed
    ? { scrW: 392, scrH: 206, ox: 3, oy: 3 }
    : { scrW: 476.64, scrH: 268.11, ox: (476.64 - KV_WORK_W) / 2, oy: (268.11 - KV_WORK_H) / 2 };

  const initialTool = normalizeToolId(params.get("tool")) ?? "06_pressure_fed_stripe_brush";
  const initialTile = params.get("tile")?.trim() || "P-c25-r03";
  const initialRot = params.get("rot") === "180" || params.get("rot") === "1";
  const initialClean = isEmbed || params.get("clean") === "1";
  const initialApi = params.get("api")?.trim() || DEFAULT_FASTAPI_URL;
  const initialWs = params.get("ws")?.trim() || deriveWsUrl(initialApi);

  const [tileList, setTileList] = useState<string[]>([initialTile]);
  const [tileMap, setTileMap] = useState<Record<string, RenderedTileEntry>>({});
  const [tileId, setTileId] = useState<string>(initialTile);
  const [customSurfaceUrl, setCustomSurfaceUrl] = useState<string | null>(null);
  const [quadrant, setQuadrant] = useState<WorkQuadrant>("q3");
  const [timeHour, setTimeHour] = useState<number>(() => {
    const raw = Number(params.get("time"));
    return Number.isFinite(raw) && raw >= 0 && raw <= 24 ? raw : 10;
  });
  const [shipSide, setShipSide] = useState<"P" | "S">("P");
  const [activeToolId, setActiveToolId] = useState<string>(initialTool);
  const [rot180, setRot180] = useState<boolean>(initialRot);
  const [hudHidden, setHudHidden] = useState<boolean>(initialClean);
  const [dashSynced, setDashSynced] = useState<boolean>(false);

  const [apiEnabled, setApiEnabled] = useState<boolean>(Boolean(params.get("api") || params.get("ws")));
  const [apiPopoverOpen, setApiPopoverOpen] = useState<boolean>(false);
  const [fastapiUrl, setFastapiUrl] = useState<string>(initialApi);
  const [wsUrl, setWsUrl] = useState<string>(initialWs);
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [wsError, setWsError] = useState<string>("");
  const [cursorMm, setCursorMm] = useState<[number, number] | null>(null);
  const [cursorContact, setCursorContact] = useState<boolean>(false);
  const [estopActive, setEstopActive] = useState<boolean>(false);
  const estopRef = useRef<boolean>(false);
  estopRef.current = estopActive;

  const workZoneRef = useRef<HTMLDivElement | null>(null);
  const workCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fullCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fullDustCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const baseSurfaceRef = useRef<BaseSurfaceData | null>(null);
  const syncBusRef = useRef<TabletSyncBus | null>(null);
  const drawingRef = useRef<boolean>(false);
  const lastPenPtRef = useRef<[number, number] | null>(null);
  const lastRemotePtRef = useRef<[number, number] | null>(null);

  const activeToolRef = useRef(activeToolId);
  activeToolRef.current = activeToolId;
  const rot180Ref = useRef(rot180);
  rot180Ref.current = rot180;
  const tileIdRef = useRef(tileId);
  tileIdRef.current = tileId;
  const quadrantRef = useRef(quadrant);
  quadrantRef.current = quadrant;

  const getFullCanvas = useCallback((): HTMLCanvasElement => {
    if (!fullCanvasRef.current) {
      const c = document.createElement("canvas");
      c.width = KV_WORK_W * PX_PER_MM;
      c.height = KV_WORK_H * PX_PER_MM;
      fullCanvasRef.current = c;
    }
    return fullCanvasRef.current;
  }, []);

  const getFullDustCanvas = useCallback((): HTMLCanvasElement => {
    if (!fullDustCanvasRef.current) {
      const c = document.createElement("canvas");
      c.width = KV_WORK_W * PX_PER_MM;
      c.height = KV_WORK_H * PX_PER_MM;
      fullDustCanvasRef.current = c;
    }
    return fullDustCanvasRef.current;
  }, []);

  const refreshDisplayCanvas = useCallback(
    (q: WorkQuadrant = quadrantRef.current) => {
      const disp = workCanvasRef.current;
      const dctx = disp?.getContext("2d");
      if (!disp || !dctx) return;
      const full = getFullCanvas();
      const dust = getFullDustCanvas();
      const qm = QUADRANT_META[q];
      dctx.clearRect(0, 0, disp.width, disp.height);
      dctx.drawImage(
        full,
        qm.ox * PX_PER_MM,
        qm.oy * PX_PER_MM,
        qm.w * PX_PER_MM,
        qm.h * PX_PER_MM,
        0,
        0,
        disp.width,
        disp.height
      );
      dctx.drawImage(
        dust,
        qm.ox * PX_PER_MM,
        qm.oy * PX_PER_MM,
        qm.w * PX_PER_MM,
        qm.h * PX_PER_MM,
        0,
        0,
        disp.width,
        disp.height
      );
    },
    [getFullCanvas, getFullDustCanvas]
  );

  const paintStrokeLocal = useCallback(
    (
      tool: string,
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      strokeQ: WorkQuadrant = quadrantRef.current
    ) => {
      const full = getFullCanvas();
      const fctx = full.getContext("2d");
      const dust = getFullDustCanvas();
      const dctx = dust.getContext("2d");
      if (!fctx) return;
      const cx0 = Math.max(0, Math.min(KV_WORK_W, x0));
      const cy0 = Math.max(0, Math.min(KV_WORK_H, y0));
      const cx1 = Math.max(0, Math.min(KV_WORK_W, x1));
      const cy1 = Math.max(0, Math.min(KV_WORK_H, y1));
      const qm = QUADRANT_META[strokeQ];
      const [px0, py0] = tabletToPlateMm(cx0, cy0, strokeQ);
      const [px1, py1] = tabletToPlateMm(cx1, cy1, strokeQ);
      applyToolSurfaceStroke(fctx, {
        toolId: tool,
        x0Mm: px0 * qm.scale,
        y0Mm: py0 * qm.scale,
        x1Mm: px1 * qm.scale,
        y1Mm: py1 * qm.scale,
        pxPerMm: PX_PER_MM / qm.scale,
        baseSurface: baseSurfaceRef.current,
      });
      if (dctx) {
        applyDustLayerStroke(dctx, {
          toolId: tool,
          x0Mm: px0 * qm.scale,
          y0Mm: py0 * qm.scale,
          x1Mm: px1 * qm.scale,
          y1Mm: py1 * qm.scale,
          pxPerMm: PX_PER_MM / qm.scale,
        });
      }
      refreshDisplayCanvas();
    },
    [getFullCanvas, getFullDustCanvas, refreshDisplayCanvas]
  );

  const clearWorkCanvas = useCallback(
    (broadcast = false) => {
      const full = getFullCanvas();
      const fctx = full.getContext("2d");
      if (fctx) {
        fctx.clearRect(0, 0, full.width, full.height);
      }
      const dust = getFullDustCanvas();
      const dctx = dust.getContext("2d");
      if (dctx) {
        dctx.clearRect(0, 0, dust.width, dust.height);
      }
      refreshDisplayCanvas();
      lastPenPtRef.current = null;
      lastRemotePtRef.current = null;
      if (broadcast) {
        syncBusRef.current?.post({ type: "clear_work", source: "tablet" });
      }
    },
    [getFullCanvas, getFullDustCanvas, refreshDisplayCanvas]
  );

  // Load 194 rendered hull tiles manifest
  useEffect(() => {
    let alive = true;
    fetch("/assets/rendered_tiles/manifest.json")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: RenderedTileManifest | null) => {
        if (!alive || !data) return;
        if (data.orderedReachable?.length) setTileList(data.orderedReachable);
        if (data.tiles) setTileMap(data.tiles);
        if (!params.get("tile") && data.defaultTile) {
          setTileId((prev) => (prev === initialTile ? data.defaultTile : prev));
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Allow parent frame (e.g. bottom-left embedded panel header) to toggle 180° rotation
  useEffect(() => {
    const onWinMsg = (ev: MessageEvent) => {
      const d = ev.data as { type?: string } | null;
      if (d && typeof d === "object" && d.type === "tablet:toggleRot") {
        setRot180((r) => !r);
      }
    };
    window.addEventListener("message", onWinMsg);
    return () => window.removeEventListener("message", onWinMsg);
  }, []);

  // Bidirectional BroadcastChannel sync with main 3D Dashboard
  useEffect(() => {
    const bus = createTabletSyncBus("tablet", (msg) => {
      setDashSynced(true);
      if (msg.type === "scene_state") {
        if (typeof msg.timeHour === "number") setTimeHour(msg.timeHour);
        if (msg.shipSide === "P" || msg.shipSide === "S") setShipSide(msg.shipSide);
        if (msg.quadrant && msg.quadrant !== quadrantRef.current) {
          quadrantRef.current = msg.quadrant;
          setQuadrant(msg.quadrant);
          refreshDisplayCanvas(msg.quadrant);
        }
        if (msg.tileId && msg.tileId !== tileIdRef.current) {
          const nextTid = msg.tileId;
          baseSurfaceRef.current = null;
          setTileId(nextTid);
          setCustomSurfaceUrl(msg.surfaceUrl ?? null);
          clearWorkCanvas(false);
          if (msg.workSnapshotUrl) {
            const snapImg = new Image();
            snapImg.onload = () => {
              if (tileIdRef.current !== nextTid) return;
              const full = getFullCanvas();
              const fctx = full.getContext("2d");
              if (fctx) {
                fctx.drawImage(snapImg, 0, 0, full.width, full.height);
                refreshDisplayCanvas(quadrantRef.current);
              }
            };
            snapImg.src = msg.workSnapshotUrl;
          }
        } else if (msg.surfaceUrl) {
          setCustomSurfaceUrl(msg.surfaceUrl);
        }
        if (msg.toolId && msg.toolId !== activeToolRef.current) {
          setActiveToolId(msg.toolId);
          lastRemotePtRef.current = null;
        }
        if (msg.fastapiUrl) setFastapiUrl(msg.fastapiUrl);
        if (msg.wsUrl) setWsUrl(msg.wsUrl);
        if (msg.dataSource === "fastapi") setApiEnabled(true);
      } else if (msg.type === "quadrant_change") {
        quadrantRef.current = msg.quadrant;
        setQuadrant(msg.quadrant);
        lastPenPtRef.current = null;
        lastRemotePtRef.current = null;
        refreshDisplayCanvas(msg.quadrant);
      } else if (msg.type === "time_change") {
        setTimeHour(msg.timeHour);
        if (msg.shipSide === "P" || msg.shipSide === "S") {
          setShipSide(msg.shipSide);
        }
      } else if (msg.type === "work_snapshot") {
        const targetTid = msg.tileId;
        const snapImg = new Image();
        snapImg.onload = () => {
          if (tileIdRef.current !== targetTid) return;
          const full = getFullCanvas();
          const fctx = full.getContext("2d");
          const dust = getFullDustCanvas();
          const dctx = dust.getContext("2d");
          if (dctx) {
            dctx.clearRect(0, 0, dust.width, dust.height);
          }
          if (fctx) {
            fctx.clearRect(0, 0, full.width, full.height);
            fctx.drawImage(snapImg, 0, 0, full.width, full.height);
            refreshDisplayCanvas(quadrantRef.current);
          }
        };
        snapImg.src = msg.dataUrl;
      } else if (msg.type === "tool_change") {
        setActiveToolId(msg.toolId);
        lastRemotePtRef.current = null;
      } else if (msg.type === "clear_work") {
        clearWorkCanvas(false);
      } else if (msg.type === "estop") {
        setEstopActive(msg.active);
        if (msg.active) {
          drawingRef.current = false;
          lastPenPtRef.current = null;
          lastRemotePtRef.current = null;
          setCursorContact(false);
        }
      } else if (msg.type === "work_stroke") {
        if (estopRef.current) return;
        paintStrokeLocal(
          msg.toolId,
          msg.x0,
          msg.y0,
          msg.x1,
          msg.y1,
          msg.quadrant ?? quadrantRef.current
        );
        setCursorMm([msg.x1, msg.y1]);
        setCursorContact(msg.contact);
      }
    });
    syncBusRef.current = bus;
    bus.post({ type: "state_request", source: "tablet" });
    return () => {
      bus.close();
      syncBusRef.current = null;
    };
  }, [clearWorkCanvas, getFullCanvas, paintStrokeLocal, refreshDisplayCanvas]);

  // Direct external FastAPI WebSocket + optional /tablet_scene polling
  useEffect(() => {
    if (!apiEnabled) {
      setWsConnected(false);
      setWsError("");
      return;
    }

    const closeWs = createRobotWebSocket(
      wsUrl,
      (frame) => {
        if (frame.tile_id && frame.tile_id !== tileIdRef.current) {
          setTileId(frame.tile_id);
          setCustomSurfaceUrl(frame.surface_url ?? null);
          clearWorkCanvas(false);
        } else if (frame.surface_url) {
          setCustomSurfaceUrl(frame.surface_url);
        }

        if (frame.clear_trail) {
          clearWorkCanvas(false);
        }

        const hitSlot =
          frame.contact || frame.z <= 22 ? detectToolSlotInCoords(frame.x, frame.y) : null;
        const nextTool = frame.tool_id ?? hitSlot;
        if (nextTool && nextTool !== activeToolRef.current) {
          setActiveToolId(nextTool);
          lastRemotePtRef.current = null;
        }

        const inWork = frame.x >= 0 && frame.x <= KV_WORK_W && frame.y >= 0 && frame.y <= KV_WORK_H;
        if (inWork) {
          setCursorMm([frame.x, frame.y]);
          const isContact = frame.contact || frame.z <= 22;
          setCursorContact(isContact);
          if (isContact) {
            const [x0, y0] = lastRemotePtRef.current ?? [frame.x, frame.y];
            paintStrokeLocal(activeToolRef.current, x0, y0, frame.x, frame.y);
            lastRemotePtRef.current = [frame.x, frame.y];
          } else {
            lastRemotePtRef.current = null;
          }
        }
      },
      (st) => {
        setWsConnected(st.connected);
        setWsError(st.error ?? "");
      }
    );

    const client = new FastAPIClient(fastapiUrl);
    const pollId = window.setInterval(async () => {
      const sc = await client.getTabletScene();
      if (!sc) return;
      if (sc.tile_id && sc.tile_id !== tileIdRef.current) {
        setTileId(sc.tile_id);
        setCustomSurfaceUrl(sc.surface_url ?? null);
        clearWorkCanvas(false);
      } else if (sc.surface_url) {
        setCustomSurfaceUrl(sc.surface_url);
      }
      if (sc.tool_id && sc.tool_id !== activeToolRef.current) {
        setActiveToolId(sc.tool_id);
      }
      if (sc.rot180 !== undefined) setRot180(sc.rot180);
      if (sc.clear_trail) clearWorkCanvas(false);
    }, 2500);

    return () => {
      closeWs();
      window.clearInterval(pollId);
    };
  }, [apiEnabled, fastapiUrl, wsUrl, clearWorkCanvas, paintStrokeLocal]);

  function clientToWorkMm(clientX: number, clientY: number): [number, number] | null {
    const el = workZoneRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    const rx = rot180Ref.current ? (r.right - clientX) / r.width : (clientX - r.left) / r.width;
    const ry = rot180Ref.current ? (r.bottom - clientY) / r.height : (clientY - r.top) / r.height;
    return [
      Math.max(0, Math.min(KV_WORK_W, rx * KV_WORK_W)),
      Math.max(0, Math.min(KV_WORK_H, ry * KV_WORK_H)),
    ];
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (estopRef.current) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = clientToWorkMm(e.clientX, e.clientY);
    if (!pt) return;
    drawingRef.current = true;
    lastPenPtRef.current = pt;
    setCursorMm(pt);
    setCursorContact(true);
    paintStrokeLocal(activeToolRef.current, pt[0], pt[1], pt[0], pt[1], quadrantRef.current);
    syncBusRef.current?.post({
      type: "work_stroke",
      source: "tablet",
      toolId: activeToolRef.current,
      x0: pt[0],
      y0: pt[1],
      x1: pt[0],
      y1: pt[1],
      contact: true,
      quadrant: quadrantRef.current,
    });
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (estopRef.current || !drawingRef.current) return;
    const pt = clientToWorkMm(e.clientX, e.clientY);
    if (!pt) return;
    const [x0, y0] = lastPenPtRef.current ?? pt;
    if (Math.hypot(pt[0] - x0, pt[1] - y0) < 0.35) return;
    paintStrokeLocal(activeToolRef.current, x0, y0, pt[0], pt[1], quadrantRef.current);
    lastPenPtRef.current = pt;
    setCursorMm(pt);
    setCursorContact(true);
    syncBusRef.current?.post({
      type: "work_stroke",
      source: "tablet",
      toolId: activeToolRef.current,
      x0,
      y0,
      x1: pt[0],
      y1: pt[1],
      contact: true,
      quadrant: quadrantRef.current,
    });
  }

  function handlePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    lastPenPtRef.current = null;
    setCursorContact(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if capture already released
    }
  }

  function handleSelectTool(toolId: string) {
    if (estopRef.current) return;
    setActiveToolId(toolId);
    lastPenPtRef.current = null;
    syncBusRef.current?.post({
      type: "tool_change",
      source: "tablet",
      toolId,
    });
  }

  function handleChangeTile(nextTileId: string) {
    baseSurfaceRef.current = null;
    setTileId(nextTileId);
    setCustomSurfaceUrl(null);
    clearWorkCanvas(false);
    syncBusRef.current?.post({
      type: "scene_state",
      source: "tablet",
      tileId: nextTileId,
    });
  }

  function handleStepTile(delta: number) {
    if (!tileList.length) return;
    const idx = tileList.indexOf(tileId);
    const nextIdx = idx < 0 ? 0 : (idx + delta + tileList.length) % tileList.length;
    handleChangeTile(tileList[nextIdx]);
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      void document.exitFullscreen?.().catch(() => {});
    }
  }

  const resolvedBg =
    customSurfaceUrl ||
    tileMap[tileId]?.imgUrl ||
    `/assets/rendered_tiles/P/${tileId}_tab.jpg`;
  const activeToolMeta =
    END_EFFECTOR_CATALOG.find((t) => t.id === activeToolId) ?? END_EFFECTOR_CATALOG[0];
  const solar = computeSolarLighting(timeHour, shipSide);

  return (
    <div className={`tablet-viewport ${isEmbed ? "embed" : ""}`}>
      {hudHidden && !isEmbed && (
        <button
          type="button"
          className="tablet-btn tablet-hud-restore"
          onClick={() => setHudHidden(false)}
          title="상단 제어바 표시"
        >
          <Eye size={12} /> HUD
        </button>
      )}

      <div className={`tablet-stage ${isEmbed ? "embed" : ""} ${rot180 ? "rot180" : ""}`}>
        {!hudHidden && (
          <header className="tablet-hud">
            <div className="tablet-hud-left">
              <span className="tablet-brand">
                <span className="tablet-brand-dot" />
                KAMVAS 22 PLUS
              </span>

              <button
                type="button"
                className="tablet-btn"
                onClick={() => handleStepTile(-1)}
                title="이전 렌더링 타일"
              >
                <ChevronLeft size={12} />
              </button>
              <select
                className="tablet-select"
                value={tileList.includes(tileId) ? tileId : tileList[0] ?? tileId}
                onChange={(e) => handleChangeTile(e.target.value)}
                title="렌더링된 선박 외판 타일 선택"
              >
                {tileList.map((tid) => (
                  <option key={tid} value={tid}>
                    {tid} {tileMap[tid] ? `(${tileMap[tid].weld_m}m)` : ""}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="tablet-btn"
                onClick={() => handleStepTile(1)}
                title="다음 렌더링 타일"
              >
                <ChevronRight size={12} />
              </button>

              <span className={`tablet-pill ${dashSynced ? "ok" : ""}`}>
                {dashSynced ? "3D 대시보드 연동 ON" : "단독 대기 중"}
              </span>
            </div>

            <div className="tablet-hud-right">
              <button
                type="button"
                className={`tablet-btn ${apiEnabled ? "active" : ""}`}
                onClick={() => setApiPopoverOpen((o) => !o)}
                title="외부 FastAPI WebSocket / REST 동기화 설정"
              >
                <Radio size={12} />
                {apiEnabled ? (wsConnected ? "API LIVE" : wsError ? "API ERR" : "API 연결중") : "외부 API"}
              </button>
              <button
                type="button"
                className="tablet-btn"
                onClick={() => clearWorkCanvas(true)}
                title="작업 흔적 지우기 (3D 화면도 초기화)"
              >
                <Eraser size={12} /> 초기화
              </button>
              <button
                type="button"
                className={`tablet-btn ${rot180 ? "active" : ""}`}
                onClick={() => setRot180((r) => !r)}
                title="Kamvas 180도 거꾸로 배치 반전"
              >
                <RotateCw size={12} /> 180°
              </button>
              <button
                type="button"
                className="tablet-btn"
                onClick={toggleFullscreen}
                title="전체화면 전환 (Kamvas 모니터용)"
              >
                <Maximize2 size={12} /> 전체화면
              </button>
              <button
                type="button"
                className="tablet-btn"
                onClick={() => setHudHidden(true)}
                title="작업 영역만 보기 (HUD 숨김)"
              >
                <EyeOff size={12} />
              </button>
            </div>
          </header>
        )}

        {apiPopoverOpen && !hudHidden && (
          <div className="tablet-api-pop">
            <label>
              FastAPI Base URL
              <input
                value={fastapiUrl}
                onChange={(e) => {
                  const val = e.target.value;
                  setFastapiUrl(val);
                  setWsUrl(deriveWsUrl(val));
                }}
              />
            </label>
            <label>
              WebSocket URL (/ws/robot)
              <input value={wsUrl} onChange={(e) => setWsUrl(e.target.value)} />
            </label>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
              <button
                type="button"
                className={`tablet-btn ${apiEnabled ? "active" : ""}`}
                onClick={() => setApiEnabled((v) => !v)}
              >
                {apiEnabled ? "연결 중지" : "외부 API 연결"}
              </button>
              <button
                type="button"
                className="tablet-btn"
                onClick={() => setApiPopoverOpen(false)}
              >
                닫기
              </button>
            </div>
          </div>
        )}

        {/* 300 x 200 mm Rendered Hull Plate + Interactive Physical Surface Work Canvas */}
        <div
          ref={workZoneRef}
          className="tablet-work-zone"
          style={{
            left: `${(stageGeo.ox / stageGeo.scrW) * 100}%`,
            top: `${(stageGeo.oy / stageGeo.scrH) * 100}%`,
            width: `${(KV_WORK_W / stageGeo.scrW) * 100}%`,
            height: `${(KV_WORK_H / stageGeo.scrH) * 100}%`,
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          <div className="tablet-lit-layer" style={{ filter: solar.filter }}>
            <img
              src={resolvedBg}
              crossOrigin="anonymous"
              alt={`선박 외판 렌더링 ${tileId}`}
              className="tablet-bg-img"
              onLoad={(e) => {
                baseSurfaceRef.current = extractBaseSurfaceData(
                  e.currentTarget,
                  KV_WORK_W * PX_PER_MM,
                  KV_WORK_H * PX_PER_MM
                );
              }}
              style={
                quadrant === "full"
                  ? { width: "100%", height: "100%", left: "0%", top: "0%" }
                  : {
                      width: "200%",
                      height: "200%",
                      left: QUADRANT_META[quadrant].ox > 0 ? "-100%" : "0%",
                      top: QUADRANT_META[quadrant].oy > 0 ? "-100%" : "0%",
                    }
              }
              draggable={false}
            />
            <canvas
              ref={workCanvasRef}
              width={KV_WORK_W * PX_PER_MM}
              height={KV_WORK_H * PX_PER_MM}
              className="tablet-work-canvas"
            />
          </div>
          <div className="tablet-sun-tint" style={{ background: solar.tintColor }} />
          {quadrant !== "full" && (
            <span className="tablet-quad-badge">{QUADRANT_META[quadrant].label}</span>
          )}
          {estopActive && (
            <div className="tablet-estop-badge">
              E-STOP 비상정지 작동 중
            </div>
          )}
          {cursorMm && (
            <div
              className={`tablet-reticle ${cursorContact ? "contact" : ""}`}
              style={{
                left: `${(cursorMm[0] / KV_WORK_W) * 100}%`,
                top: `${(cursorMm[1] / KV_WORK_H) * 100}%`,
              }}
            />
          )}
        </div>

        {/* 8 Tool + Multi-Inspector Buttons on right rack (bx = 302..386, by = 2..188 mm) */}
        {TOOL_RACK_SLOTS.map((slot) => {
          const meta = END_EFFECTOR_CATALOG.find((t) => t.id === slot.toolId);
          const active = activeToolId === slot.toolId;
          return (
            <button
              key={slot.toolId}
              type="button"
              className={`tablet-slot-btn ${active ? "active" : ""}`}
              style={slotStyle(slot.range, stageGeo)}
              disabled={estopActive}
              onClick={() => handleSelectTool(slot.toolId)}
              title={meta ? `${meta.name_ko} (${meta.process})` : slot.toolId}
            >
              <span className="slot-num">T{slot.slotNo}</span>
              <span className="slot-name">{SHORT_TOOL_NAMES[slot.toolId] ?? slot.toolId}</span>
              <span className="slot-tier">{meta?.tier ?? ""}</span>
            </button>
          );
        })}

        {!isEmbed && (
          <footer className="tablet-foot">
            <span>
              타일 <strong>{tileId}</strong> · 작업영역 300×200 mm ·{" "}
              {cursorMm ? `${cursorMm[0].toFixed(1)}, ${cursorMm[1].toFixed(1)} mm` : "대기"}
            </span>
            <span>
              장착 공구: <strong>{activeToolMeta.name_ko}</strong> ({activeToolMeta.process})
            </span>
          </footer>
        )}
      </div>
    </div>
  );
}
