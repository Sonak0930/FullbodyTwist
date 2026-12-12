import { useEffect, useRef, useState } from "react";
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Layers,
  Maximize2,
  Minimize2,
  Ship,
  Sun,
} from "lucide-react";
import type { WorkQuadrant } from "../utils/tabletSync";
import type { RawTileDefect } from "../three/DefectPipeline";

export interface KcsTileSummary {
  id: string;
  side: "S" | "P";
  block: string;
  x: [number, number];
  z: number;
  railX?: number;
  boomY?: number;
  boomExt?: number;
}

export interface KcsInsetRegion {
  kind: string;
  bbox_mm: [number, number, number, number];
  count?: number;
  zone?: string;
}

export interface ShipMicroSync {
  tipMm: [number, number, number];
  contact: boolean;
  jointsRad: number[];
  atcState?: string;
  toolYaw?: number;
  mountedToolId?: string;
  atcBoom?: "go" | "at" | "back";
}

interface RenderedTileEntry {
  id: string;
  weld_m: number;
  label_count: number;
  reachable: boolean;
  imgUrl: string;
  labelsUrl: string;
}

interface RenderedTileManifest {
  defaultTile: string;
  orderedReachable: string[];
  tiles: Record<string, RenderedTileEntry>;
}

type KcsViewMode = "layout" | "block" | "tile" | "contam";
type KcsCamPreset = "robot" | "head" | "fit";

const QUAD_BTNS: Array<{ id: WorkQuadrant; label: string }> = [
  { id: "q1", label: "1 좌상" },
  { id: "q2", label: "2 우상" },
  { id: "q3", label: "3 좌하" },
  { id: "q4", label: "4 우하" },
];

interface ShipContextPaneProps {
  activeToolId: string;
  activeToolName: string;
  activeProcess: string;
  microSync: ShipMicroSync;
  autoSyncSurface?: boolean;
  workDecal?: { tileId: string; dataUrl: string } | null;
  externalTileId?: string | null;
  quadrant: WorkQuadrant;
  workedQuadrants: Record<string, boolean>;
  onQuadrantChange: (q: WorkQuadrant) => void;
  timeHour: number;
  onTimeHourChange: (hour: number) => void;
  emergencyStop?: boolean;
  expanded?: boolean;
  onToggleExpand?: () => void;
  onTileChange?: (tile: KcsTileSummary) => void;
  onApplyHeadCam?: (
    tileId: string,
    dataUrl: string,
    regions: KcsInsetRegion[],
    forceSwitch?: boolean,
    isFinalRender?: boolean,
    totalLabels?: number,
    allDefects?: RawTileDefect[]
  ) => void;
}

function formatHourLabel(hour: number): string {
  const h = Math.floor(hour);
  const m = Math.round((hour - h) * 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function toolAccentHex(toolId: string, atcState?: string): number {
  if (atcState) return 0xf59e0b;
  if (toolId === "02_disc_grinder") return 0xfacc15;
  if (toolId === "05_vacuum_air_nozzle") return 0x38bdf8;
  if (toolId === "06_pressure_fed_stripe_brush") return 0xf1f5f9;
  if (toolId === "07_airless_spray_gun") return 0x9ca3af;
  return 0xf97316;
}

export function ShipContextPane({
  activeToolId,
  activeToolName,
  activeProcess,
  microSync,
  autoSyncSurface = true,
  workDecal,
  externalTileId,
  quadrant,
  workedQuadrants,
  onQuadrantChange,
  timeHour,
  onTimeHourChange,
  emergencyStop = false,
  expanded = false,
  onToggleExpand,
  onTileChange,
  onApplyHeadCam,
}: ShipContextPaneProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const readyRef = useRef(false);
  const activeToolIdRef = useRef(activeToolId);
  activeToolIdRef.current = activeToolId;
  const autoSyncRef = useRef(autoSyncSurface);
  autoSyncRef.current = autoSyncSurface;
  const onTileChangeRef = useRef(onTileChange);
  onTileChangeRef.current = onTileChange;
  const onApplyHeadCamRef = useRef(onApplyHeadCam);
  onApplyHeadCamRef.current = onApplyHeadCam;
  const onTimeHourChangeRef = useRef(onTimeHourChange);
  onTimeHourChangeRef.current = onTimeHourChange;
  const timeHourRef = useRef(timeHour);
  timeHourRef.current = timeHour;
  const quadrantRef = useRef(quadrant);
  quadrantRef.current = quadrant;
  const emergencyStopRef = useRef(emergencyStop);
  emergencyStopRef.current = emergencyStop;
  const activeTileIdRef = useRef<string>("P-c25-r03");
  const renderReqSeqRef = useRef<number>(0);
  const latestInsetRef = useRef<{
    tileId: string;
    dataUrl: string;
    regions: KcsInsetRegion[];
    isFinalRender?: boolean;
    totalLabels?: number;
    allDefects?: RawTileDefect[];
  } | null>(null);

  const [hullMode, setHullMode] = useState<KcsViewMode>("layout");
  const [camPreset, setCamPreset] = useState<KcsCamPreset>("robot");
  const [hasInset, setHasInset] = useState(false);
  const [atlasCount, setAtlasCount] = useState(0);
  const [atlasVisible, setAtlasVisible] = useState(true);
  const [renderedList, setRenderedList] = useState<string[]>(["P-c25-r03"]);
  const [renderedMap, setRenderedMap] = useState<Record<string, RenderedTileEntry>>({});
  const [tile, setTile] = useState<KcsTileSummary>({
    id: "P-c25-r03",
    side: "P",
    block: "C02-U",
    x: [68.25, 71.22],
    z: 11.65,
  });

  function postToSim(payload: Record<string, unknown>) {
    iframeRef.current?.contentWindow?.postMessage(payload, "*");
  }

  useEffect(() => {
    let alive = true;
    fetch("/assets/rendered_tiles/manifest.json")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: RenderedTileManifest | null) => {
        if (!alive || !data) return;
        if (data.orderedReachable?.length) setRenderedList(data.orderedReachable);
        if (data.tiles) setRenderedMap(data.tiles);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const d = ev.data as Record<string, unknown> | null;
      if (!d || typeof d !== "object") return;

      if (d.type === "kcs:ready") {
        readyRef.current = true;
        postToSim({ type: "parent:setTool", toolId: activeToolIdRef.current });
        postToSim({ type: "parent:setTime", hour: timeHourRef.current });
        postToSim({ type: "parent:setQuadrant", quadrant: quadrantRef.current });
        postToSim({ type: "parent:setEstop", active: emergencyStopRef.current });
      } else if (d.type === "kcs:time" && typeof d.hour === "number") {
        onTimeHourChangeRef.current?.(d.hour);
      } else if (d.type === "kcs:atlas" && typeof d.count === "number") {
        setAtlasCount(d.count);
      } else if (d.type === "kcs:tile" && d.tile && typeof d.tile === "object") {
        readyRef.current = true;
        const t = d.tile as {
          id: string;
          side: "S" | "P";
          block: string;
          x: [number, number];
          z: number;
        };
        const pose = d.pose as { x?: number; ax?: number; L?: number } | null;
        const next: KcsTileSummary = {
          id: t.id,
          side: t.side,
          block: t.block,
          x: t.x,
          z: t.z,
          railX: pose?.x != null ? Math.round(pose.x * 10) / 10 : undefined,
          boomY: pose?.ax != null ? Math.round(pose.ax * 10) / 10 : undefined,
          boomExt: pose?.L != null ? Math.round(pose.L * 10) / 10 : undefined,
        };
        activeTileIdRef.current = t.id;
        renderReqSeqRef.current++;
        setTile(next);
        onTileChangeRef.current?.(next);
      } else if (d.type === "kcs:renderedTile" && typeof d.imgUrl === "string") {
        const tileId = String(d.tileId ?? "");
        const imgUrl = d.imgUrl;
        const labelsUrl = String(d.labelsUrl ?? "");
        const totalLabels = Number(d.label_count ?? 0);
        activeTileIdRef.current = tileId;
        const reqSeq = ++renderReqSeqRef.current;

        const commitRender = (regions: KcsInsetRegion[], allDefects: RawTileDefect[] = []) => {
          if (reqSeq !== renderReqSeqRef.current || tileId !== activeTileIdRef.current) {
            return;
          }
          const snap = {
            tileId,
            dataUrl: imgUrl,
            regions,
            isFinalRender: true,
            totalLabels,
            allDefects,
          };
          latestInsetRef.current = snap;
          setHasInset(true);
          if (autoSyncRef.current) {
            onApplyHeadCamRef.current?.(tileId, imgUrl, regions, false, true, totalLabels, allDefects);
          }
        };

        if (labelsUrl) {
          fetch(labelsUrl)
            .then((r) => (r.ok ? r.json() : null))
            .then((meta: {
              tile_mm?: [number, number];
              labels?: Array<{
                cls?: string;
                box_mm?: [number, number, number, number];
                remnant?: boolean;
                source?: string;
              }>;
            } | null) => {
              const tw = meta?.tile_mm?.[0] || 2970;
              const th = meta?.tile_mm?.[1] || 2100;
              const sx = 300 / tw;
              const sy = 200 / th;
              const regions: KcsInsetRegion[] = [];
              const allDefects: RawTileDefect[] = [];
              for (const lbl of meta?.labels ?? []) {
                const b = lbl.box_mm;
                if (!b || b.length < 4) continue;
                const x0 = Math.round(b[0] * sx * 10) / 10;
                const y0 = Math.round(b[1] * sy * 10) / 10;
                const x1 = Math.round(b[2] * sx * 10) / 10;
                const y1 = Math.round(b[3] * sy * 10) / 10;
                const cls = String(lbl.cls ?? "defect");
                allDefects.push({
                  cls,
                  boxMm: [x0, y0, x1, y1],
                  remnant: lbl.remnant,
                  source: lbl.source,
                });
                if (regions.length < 16 && (x1 - x0 >= 3 || y1 - y0 >= 3)) {
                  regions.push({
                    kind: cls,
                    bbox_mm: [x0, y0, x1, y1],
                  });
                }
              }
              commitRender(regions, allDefects);
            })
            .catch(() => commitRender([], []));
        } else {
          commitRender([], []);
        }
      } else if (d.type === "kcs:inset" && typeof d.dataUrl === "string") {
        const snapTileId = String(d.tileId ?? "");
        if (snapTileId && snapTileId !== activeTileIdRef.current) return;
        const snap = {
          tileId: snapTileId,
          dataUrl: d.dataUrl,
          regions: Array.isArray(d.regions) ? (d.regions as KcsInsetRegion[]) : [],
          isFinalRender: false,
        };
        latestInsetRef.current = snap;
        setHasInset(true);
        if (autoSyncRef.current) {
          onApplyHeadCamRef.current?.(snap.tileId, snap.dataUrl, snap.regions, false, false);
        }
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  useEffect(() => {
    if (autoSyncSurface && latestInsetRef.current) {
      const snap = latestInsetRef.current;
      onApplyHeadCamRef.current?.(
        snap.tileId,
        snap.dataUrl,
        snap.regions,
        false,
        snap.isFinalRender,
        snap.totalLabels,
        snap.allDefects
      );
    }
  }, [autoSyncSurface]);

  useEffect(() => {
    if (!readyRef.current) return;
    postToSim({ type: "parent:setTool", toolId: activeToolId });
  }, [activeToolId]);

  useEffect(() => {
    if (!readyRef.current) return;
    postToSim({
      type: "parent:syncArm",
      joints5: microSync.jointsRad.slice(0, 5),
      contact: microSync.contact,
      colorHex: toolAccentHex(activeToolId, microSync.atcState),
      toolYaw: microSync.toolYaw ?? 0,
      mountedToolId: microSync.mountedToolId,
      atcBoom: microSync.atcBoom ?? null,
    });
  }, [activeToolId, microSync]);

  useEffect(() => {
    if (!readyRef.current || !workDecal || workDecal.tileId !== activeTileIdRef.current) return;
    postToSim({
      type: "parent:setDecalDataUrl",
      tileId: workDecal.tileId,
      dataUrl: workDecal.dataUrl,
    });
  }, [workDecal]);

  useEffect(() => {
    if (!readyRef.current || !externalTileId || externalTileId === tile.id) return;
    postToSim({ type: "parent:selectTile", tileId: externalTileId });
  }, [externalTileId, tile.id]);

  useEffect(() => {
    if (!readyRef.current) return;
    postToSim({ type: "parent:setQuadrant", quadrant });
  }, [quadrant]);

  useEffect(() => {
    if (!readyRef.current) return;
    postToSim({ type: "parent:setTime", hour: timeHour });
  }, [timeHour]);

  useEffect(() => {
    if (!readyRef.current) return;
    postToSim({ type: "parent:setEstop", active: Boolean(emergencyStop) });
  }, [emergencyStop]);

  function handleMode(mode: KcsViewMode) {
    setHullMode(mode);
    postToSim({ type: "parent:setMode", mode });
  }

  function handleCamera(preset: KcsCamPreset) {
    setCamPreset(preset);
    postToSim({ type: "parent:setCamera", preset });
  }

  function handleSelectRenderedTile(tileId: string) {
    postToSim({ type: "parent:selectTile", tileId });
  }

  function handleStepRenderedTile(delta: number) {
    if (!renderedList.length) return;
    const idx = renderedList.indexOf(tile.id);
    const nextIdx =
      idx < 0
        ? 0
        : (idx + delta + renderedList.length) % renderedList.length;
    handleSelectRenderedTile(renderedList[nextIdx]);
  }

  function handleProjectToTablet() {
    const snap = latestInsetRef.current;
    if (snap) {
      onApplyHeadCamRef.current?.(
        snap.tileId,
        snap.dataUrl,
        snap.regions,
        true,
        snap.isFinalRender,
        snap.totalLabels,
        snap.allDefects
      );
    }
    postToSim({ type: "parent:requestInset" });
  }

  const isRenderedActive = Boolean(renderedMap[tile.id]);
  const currentInList = renderedList.includes(tile.id) ? tile.id : renderedList[0] ?? "";

  return (
    <div className="mc-pane">
      <div className="mc-pane-head">
        <div className="mc-head-left">
          <span className="mc-eyebrow">
            <Ship size={12} /> VESSEL LOCATOR
          </span>
          <strong className="mc-loc-strong">
            {tile.side === "S" ? "우현" : "좌현"} · {tile.block}
          </strong>
          <code className="mc-mono-tag">{tile.id}</code>
          <div className="mc-seg">
            <button
              type="button"
              className="mc-seg-btn"
              onClick={() => handleStepRenderedTile(-1)}
              title="이전 최종 렌더 칸"
            >
              <ChevronLeft size={11} />
            </button>
            <select
              className="mc-tile-select"
              value={currentInList}
              onChange={(e) => handleSelectRenderedTile(e.target.value)}
              title="최종 렌더링 작업 칸 선택 (P-c25 등 좌현 용접부)"
            >
              {renderedList.map((tid) => {
                const ent = renderedMap[tid];
                const tag = ent?.reachable ? "●" : "○";
                return (
                  <option key={tid} value={tid}>
                    {tag} {tid} {ent ? `(${ent.weld_m}m)` : ""}
                  </option>
                );
              })}
            </select>
            <button
              type="button"
              className="mc-seg-btn"
              onClick={() => handleStepRenderedTile(1)}
              title="다음 최종 렌더 칸"
            >
              <ChevronRight size={11} />
            </button>
          </div>
          <span className="mc-meta-dim" data-ent-hide="">
            AP {tile.x[0].toFixed(0)}m · Z {tile.z.toFixed(1)}m
          </span>
        </div>

        <div className="mc-head-right">
          <div className="mc-seg">
            {(
              [
                ["robot", "로봇"],
                ["head", "헤드"],
                ["fit", "전체"],
              ] as Array<[KcsCamPreset, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`mc-seg-btn ${camPreset === id ? "active" : ""}`}
                onClick={() => handleCamera(id)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="mc-seg">
            {(
              [
                ["layout", "전개도"],
                ["block", "블록"],
                ["tile", "칸"],
                ["contam", "오염"],
              ] as Array<[KcsViewMode, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`mc-seg-btn ${hullMode === id ? "active" : ""}`}
                onClick={() => handleMode(id)}
              >
                {label}
              </button>
            ))}
          </div>

          {atlasCount > 0 && (
            <button
              type="button"
              className={`mc-btn ${atlasVisible ? "active" : ""}`}
              onClick={() => {
                const next = !atlasVisible;
                setAtlasVisible(next);
                postToSim({ type: "parent:setAtlasVisible", visible: next });
              }}
              title="렌더링 완료된 전체 칸 4K 아틀라스 표시/숨김 (단일 드로우콜)"
            >
              <Layers size={12} /> 실사 {atlasCount}칸
            </button>
          )}
          <button
            type="button"
            className="mc-btn"
            onClick={handleProjectToTablet}
            disabled={!hasInset}
            title="선택한 KCS 칸의 영상을 우측 태블릿 작업판에 투영"
          >
            <Camera size={12} /> 투영
          </button>
          {onToggleExpand && (
            <button
              type="button"
              className="mc-btn mc-btn-icon"
              onClick={onToggleExpand}
              title={expanded ? "듀얼 뷰로 복원" : "선박 위치 뷰 전체 확대"}
            >
              {expanded ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
            </button>
          )}
        </div>
      </div>

      <div className="mc-patch-bar">
        <span className="mc-patch-title" data-ent-hide="">한 화면 4분할 (2× 확대 · 카메라 고정)</span>
        <div className="mc-patch-faces">
          {QUAD_BTNS.map((qBtn) => {
            const isAct = quadrant === qBtn.id;
            const isWorked = Boolean(workedQuadrants[qBtn.id]);
            return (
              <button
                key={qBtn.id}
                type="button"
                className={`mc-patch-btn ${isAct ? "active" : ""}`}
                onClick={() => onQuadrantChange(qBtn.id)}
              >
                {isWorked && <span className="mc-patch-worked-dot" />}
                <span>{qBtn.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="mc-pane-body">
        <iframe
          ref={iframeRef}
          src="/kcs_sim/index.html?compact=1"
          className="kcs-iframe"
          title="KCS 230m 선박 작업 위치 시뮬레이터"
        />
      </div>

      <div className="mc-pane-foot">
        <div className="mc-foot-left" data-ent-hide="">
          <span
            className={`status-dot ${
              microSync.atcState ? "dot-warn" : microSync.contact ? "dot-ok" : "dot-muted"
            }`}
          />
          <strong>{activeToolName}</strong>
          <span className="mc-meta-dim">· {activeProcess}</span>
          <span className={microSync.atcState ? "text-warn" : microSync.contact ? "text-ok" : "text-muted"}>
            {microSync.atcState ? microSync.atcState : microSync.contact ? "작업 진행 중" : "대기"}
          </span>
          {isRenderedActive && <span className="mc-render-tag">최종 렌더</span>}
        </div>
        <div className="mc-foot-right">
          {tile.railX != null && (
            <code className="mc-mono-dim">
              레일 {tile.railX}m · 붐 {tile.boomY}m
            </code>
          )}
          <div className="mc-time-ctrl" title="도크 햇빛 시각 조절 (06:00 ~ 19:00)">
            <Sun size={12} className="text-warn" />
            <code className="mc-mono-dim">{formatHourLabel(timeHour)}</code>
            <input
              type="range"
              className="mc-time-slider"
              min={6}
              max={19}
              step={0.25}
              value={timeHour}
              onChange={(e) => onTimeHourChange(Number(e.target.value))}
            />
            <div className="mc-seg">
              {(
                [
                  [9, "오전"],
                  [13, "정오"],
                  [17, "노을"],
                  [19, "야간"],
                ] as Array<[number, string]>
              ).map(([hr, label]) => (
                <button
                  key={hr}
                  type="button"
                  className={`mc-seg-btn ${Math.abs(timeHour - hr) < 0.3 ? "active" : ""}`}
                  onClick={() => onTimeHourChange(hr)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
