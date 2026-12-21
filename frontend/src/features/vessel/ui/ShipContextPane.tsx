import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  Layers,
  Maximize2,
  Minimize2,
  Ship,
  SlidersHorizontal,
  Sun,
} from "lucide-react";
import type { WorkQuadrant } from "../../../shared/infrastructure/tabletSync";
import type { RawTileDefect } from "../../surface/application/DefectPipeline";
import { fetchTileLabels, subscribeDetectionSetting, type TileLabelFile } from "../../surface/infrastructure/tileDetections";
import { isMirroredTile, mirrorBoxMm } from "../../surface/infrastructure/retouchTile";
import { ShipSideIcon } from "./ShipSideIcon";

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


/** 작업 단위(칸의 4분의 1 구역) 순서와 이름 */
const UNIT_LABEL: Partial<Record<WorkQuadrant, string>> = { q1: "좌상", q2: "우상", q3: "좌하", q4: "우하" };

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
  /** 버튼·정보를 그려 넣을 오른쪽 대시보드 자리 */
  controlsHost?: HTMLElement | null;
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
  controlsHost,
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
  // 시연 버튼 등으로 바깥에서 고른 판: 3D 화면이 늦게 준비돼도 준비되는 즉시 그 판으로 옮긴다
  const externalTileIdRef = useRef(externalTileId);
  externalTileIdRef.current = externalTileId;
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

  // 탐지 방식이 바뀌면 지금 칸의 결함을 다시 읽는다
  const reloadLabelsRef = useRef<(() => void) | null>(null);
  useEffect(() => subscribeDetectionSetting(() => reloadLabelsRef.current?.()), []);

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
        postToSim({ type: "parent:setProjection", mode: projRef.current.mode, fov: projRef.current.fov });
        if (externalTileIdRef.current) postToSim({ type: "parent:selectTile", tileId: externalTileIdRef.current });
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
        // 칸 결함 읽기. 탐지 방식을 바꾸면 지금 칸을 이 함수로 다시 읽는다
        const load = () => {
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
            // 탐지 방식(정답 라벨 / 객체 탐지 노드)에 따라 읽는 곳이 다르다 (surface/infrastructure/tileDetections)
            fetchTileLabels(labelsUrl)
              .then((meta: TileLabelFile | null) => {
                const tw = meta?.tile_mm?.[0] || 2970;
                const th = meta?.tile_mm?.[1] || 2100;
                const sx = 300 / tw;
                const sy = 200 / th;
                const regions: KcsInsetRegion[] = [];
                const allDefects: RawTileDefect[] = [];
                for (const lbl of meta?.labels ?? []) {
                  const b = lbl.box_mm;
                  if (!b || b.length < 4) continue;
                  // 좌현 판은 좌우 반전해서 보여 주므로 결함 위치도 같이 뒤집는다
                  const raw: [number, number, number, number] = [b[0] * sx, b[1] * sy, b[2] * sx, b[3] * sy];
                  const bb = isMirroredTile(tileId) ? mirrorBoxMm(raw) : raw;
                  const x0 = Math.round(bb[0] * 10) / 10;
                  const y0 = Math.round(bb[1] * 10) / 10;
                  const x1 = Math.round(bb[2] * 10) / 10;
                  const y1 = Math.round(bb[3] * 10) / 10;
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
        };
        reloadLabelsRef.current = load;
        load();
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

  // 투시 모드·화각 (선박 화면 카메라)
  const [projMode, setProjMode] = useState<"3pt" | "2pt">(
    () => (localStorage.getItem("kcs-proj-mode") === "2pt" ? "2pt" : "3pt")
  );
  const [projFov, setProjFov] = useState<number>(() => Number(localStorage.getItem("kcs-proj-fov")) || 32);
  function handleProjection(mode: "3pt" | "2pt", fov: number) {
    setProjMode(mode);
    setProjFov(fov);
    localStorage.setItem("kcs-proj-mode", mode);
    localStorage.setItem("kcs-proj-fov", String(fov));
    postToSim({ type: "parent:setProjection", mode, fov });
  }
  const [moreOpen, setMoreOpen] = useState(false);
  const shipSetRef = useRef<HTMLDivElement | null>(null);
  // 헤더 팝오버: 바깥 클릭·Esc·선박 화면(iframe) 클릭 시 닫기
  useEffect(() => {
    if (!moreOpen) return;
    const onDown = (e: MouseEvent) => {
      if (shipSetRef.current && !shipSetRef.current.contains(e.target as Node)) setMoreOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreOpen(false);
    };
    const onBlur = () => setMoreOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onBlur);
    };
  }, [moreOpen]);
  const [aoOn, setAoOn] = useState(() => localStorage.getItem("kcs-ao") !== "0");
  // 예상 이동경로(스테이션 구역·지그재그 경로·다음 칸 번호·국부 보수 칸·레일 정지 표시) 켜고 끄기. kcs_sim/station_path.js 가 같은 키를 읽는다
  const [pathOn, setPathOn] = useState(() => localStorage.getItem("kcs-path") !== "0");
  const projRef = useRef({ mode: projMode, fov: projFov });
  projRef.current = { mode: projMode, fov: projFov };

  function handleSelectRenderedTile(tileId: string) {
    postToSim({ type: "parent:selectTile", tileId });
  }

  const unitTileRef = useRef(tile.id);
  useEffect(() => { unitTileRef.current = tile.id; }, [tile.id]);
  /** 상하좌우로 ¼ 작업 구역 옮기기. 구역 q1 좌상·q2 우상·q3 좌하·q4 우하 = 밖에서 본 방향.
   *  밖에서 보면 좌현(P)은 선수가 왼쪽(왼쪽 = 열 +1), 우현(S)은 선수가 오른쪽(왼쪽 = 열 −1). 행 0 = 맨 위. */
  function unitTarget(dir: "left" | "right" | "up" | "down"): { tileId: string; q: WorkQuadrant } | null {
    const curId = unitTileRef.current;
    const m = /^([PS])-c(\d+)-r(\d+)$/.exec(curId);
    if (!m) return null;
    const q = quadrant === "full" ? "q1" : quadrant;
    const isL = q === "q1" || q === "q3", isT = q === "q1" || q === "q2";
    let col = Number(m[2]), row = Number(m[3]), nL = isL, nT = isT;
    const leftDc = m[1] === "P" ? 1 : -1;
    if (dir === "left") { if (isL) col += leftDc; nL = !isL; }
    else if (dir === "right") { if (!isL) col -= leftDc; nL = !isL; }
    else if (dir === "up") { if (isT) row -= 1; nT = !isT; }
    else { if (!isT) row += 1; nT = !isT; }
    if (col < 0 || row < 0) return null;
    const id = `${m[1]}-c${String(col).padStart(2, "0")}-r${String(row).padStart(2, "0")}`;
    if (id !== curId && !renderedMap[id]) return null;
    return { tileId: id, q: nT ? (nL ? "q1" : "q2") : nL ? "q3" : "q4" };
  }
  const canMove = (dir: "left" | "right" | "up" | "down") => unitTarget(dir) != null;
  function moveUnit(dir: "left" | "right" | "up" | "down") {
    const t = unitTarget(dir);
    if (!t) return;
    if (t.tileId !== unitTileRef.current) {
      unitTileRef.current = t.tileId; // 선박 화면이 새 칸을 알려 주기 전에 또 눌러도 이어서 움직이게
      handleSelectRenderedTile(t.tileId);
    }
    onQuadrantChange(t.q);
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

  // 칸 고르기·시점·보기·구역·시각 같은 버튼과 정보는 오른쪽 대시보드(controlsHost)로 보낸다
  const controls = (
    <div className="mc-ship-ctl">
      <div className="mc-ship-row">
        {/* 상하좌우 화살표 하나로: ¼ 작업 구역을 배 표면 위에서 밖에서 본 방향대로 옮긴다.
            칸 끝에서 더 가면 옆 칸(좌우 = 배 길이 방향, 상하 = 높이 방향)으로 넘어간다 (2026-12-15) */}
        <div className="mc-seg mc-ship-tile">
          <button type="button" className="mc-seg-btn" onClick={() => moveUnit("left")} disabled={!canMove("left")} title="왼쪽 작업 구역">
            <ChevronLeft size={12} />
          </button>
          {/* 칸 이름 글자 대신 배 옆모습 아이콘 + 지금 위치. 아이콘을 누르면 칸 목록(투명 select)이 열린다 */}
          <label className="mc-ship-pos" title={`${tile.side === "S" ? "우현" : "좌현"} ${tile.block} · ${tile.id} · ${UNIT_LABEL[quadrant] ?? ""} · AP ${tile.x[0].toFixed(0)}m · Z ${tile.z.toFixed(1)}m (눌러서 칸 고르기)`}>
            <ShipSideIcon side={tile.side} x={tile.x} z={tile.z} />
          <select
            className="mc-tile-select mc-tile-select-hidden"
            value={currentInList}
            onChange={(e) => handleSelectRenderedTile(e.target.value)}
            title="작업 칸 선택 (● 로봇 팔이 닿는 칸)"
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
          </label>
          <button type="button" className="mc-seg-btn" onClick={() => moveUnit("right")} disabled={!canMove("right")} title="오른쪽 작업 구역">
            <ChevronRight size={12} />
          </button>
          <span className="mc-ud">
            <button type="button" className="mc-seg-btn" onClick={() => moveUnit("up")} disabled={!canMove("up")} title="위 작업 구역">
              <ChevronUp size={12} />
            </button>
            <button type="button" className="mc-seg-btn" onClick={() => moveUnit("down")} disabled={!canMove("down")} title="아래 작업 구역">
              <ChevronDown size={12} />
            </button>
          </span>
        </div>
        <span className="mc-meta-dim" title={tile.railX != null ? `레일 ${tile.railX}m · 붐 ${tile.boomY}m` : undefined}>
          {tile.side === "S" ? "우현" : "좌현"} {tile.block} · AP {tile.x[0].toFixed(0)}m · Z {tile.z.toFixed(1)}m
        </span>
      </div>
      <div className="mc-ship-row">
        <span className="mc-meta-dim" title="태블릿 한 화면 = 한 작업 구역 1.49 × 1.05 m (축척 약 1/5)">
          {workedQuadrants[quadrant] ? "✓ " : ""}
          {UNIT_LABEL[quadrant] ?? "구역"}
        </span>
        <button
          type="button"
          className="mc-btn"
          onClick={handleProjectToTablet}
          disabled={!hasInset}
          title="선택한 칸의 사진을 태블릿 작업판에 올리기"
        >
          <Camera size={11} /> 투영
        </button>
      </div>
    </div>
  );

  // 선박 화면 설정 (카메라·보기·투시·화각·실사·AO·시각): VESSEL LOCATOR 헤더의 팝오버로
  const settings = (
    <div className="mc-ship-pop" ref={shipSetRef}>
      <button
        type="button"
        className={`mc-btn mc-ship-pop-btn ${moreOpen ? "active" : ""}`}
        onClick={() => setMoreOpen((v) => !v)}
        title="선박 화면 설정 (카메라·보기·투시·화각·실사·AO·시각)"
        aria-expanded={moreOpen}
      >
        <SlidersHorizontal size={11} /> 화면 설정
        <span className="mc-ship-set-chev">{moreOpen ? "▴" : "▾"}</span>
      </button>
      {moreOpen && (
        <div className="mc-ship-more mc-ship-pop-panel">
        <div className="mc-ship-row">
          <span className="mc-ship-key">선박</span>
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
                title="선박 화면 카메라"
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
                title="선체 표시 방식"
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="mc-ship-row">
          <span className="mc-ship-key">투시</span>
          <div className="mc-seg">
            {(
              [
                ["3pt", "3점"],
                ["2pt", "2점"],
              ] as Array<["3pt" | "2pt", string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`mc-seg-btn ${projMode === id ? "active" : ""}`}
                onClick={() => handleProjection(id, projFov)}
                title={id === "2pt" ? "2점 투시: 세로선을 곧게 세운다 (건축 사진처럼)" : "3점 투시: 보통 원근, 내려다보면 세로선이 아래로 모인다"}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="mc-time-ctrl" title="화각: 넓을수록 원근감이 세다 (보이는 크기는 그대로 두고 카메라 거리를 같이 바꿈)">
            <span className="mc-ship-key">화각</span>
            <input
              type="range"
              className="mc-time-slider"
              min={15}
              max={80}
              step={1}
              value={projFov}
              onChange={(e) => handleProjection(projMode, Number(e.target.value))}
            />
            <code className="mc-mono-dim">{projFov}°</code>
          </div>
        </div>
        <div className="mc-ship-row">
          {atlasCount > 0 && (
            <button
              type="button"
              className={`mc-btn ${atlasVisible ? "active" : ""}`}
              onClick={() => {
                const next = !atlasVisible;
                setAtlasVisible(next);
                postToSim({ type: "parent:setAtlasVisible", visible: next });
              }}
              title="렌더링 끝난 칸들의 실사 사진 표시/숨김"
            >
              <Layers size={11} /> 실사 {atlasCount}칸
            </button>
          )}
          <button
            type="button"
            className={`mc-btn ${aoOn ? "active" : ""}`}
            onClick={() => {
              const next = !aoOn;
              setAoOn(next);
              localStorage.setItem("kcs-ao", next ? "1" : "0");
              postToSim({ type: "parent:setAO", on: next });
            }}
            title="주변광 차폐(AO): 구석·틈·맞닿은 곳을 어둡게. 화면이 버벅이면 끄세요"
          >
            AO
          </button>
          <button
            type="button"
            className={`mc-btn ${pathOn ? "active" : ""}`}
            onClick={() => {
              const next = !pathOn;
              setPathOn(next);
              localStorage.setItem("kcs-path", next ? "1" : "0");
              postToSim({ type: "parent:setPathVisible", on: next });
            }}
            title="예상 이동경로: 스테이션 구역, 지그재그 경로, 다음 칸 번호, 국부 보수 칸, 레일 정지 표시"
          >
            예상 이동경로
          </button>
          <div className="mc-time-ctrl" title="도크 햇빛 시각 (06:00 ~ 19:00)">
            <Sun size={11} className="text-warn" />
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
          </div>
        </div>
        </div>
      )}
    </div>
  );

  return (
    // data-work-area: 작업 영역의 기준 (칸/구역). 시뮬레이터(EXECUTION CELL)·태블릿이 같은 값을 보여야 한다 (workArea.e2e.mjs)
    <div className="mc-pane" data-work-area={`${tile.id}/${quadrant}`}>
      {controlsHost && createPortal(controls, controlsHost)}
      <div className="mc-pane-head">
        <div className="mc-head-left">
          <span className="mc-eyebrow">
            <Ship size={12} /> VESSEL LOCATOR
          </span>
          {isRenderedActive && <span className="mc-render-tag">최종 렌더</span>}
          {settings}
        </div>
        <div className="mc-head-right">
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

      <div className="mc-pane-body">
        <iframe
          ref={iframeRef}
          src="/kcs_sim/index.html?compact=1"
          className="kcs-iframe"
          title="KCS 230m 선박 작업 위치 시뮬레이터"
        />
      </div>

    </div>
  );
}
