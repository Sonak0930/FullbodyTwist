import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RobotLink } from "./RobotLink";
import { retouchedTileUrl } from "../features/surface/infrastructure/retouchTile";
import {
  DEFAULT_FASTAPI_URL,
  createRobotWebSocket,
  deriveWsUrl,
  normalizeToolId,
} from "../shared/infrastructure/apiClient";
import {
  applyDustLayerStroke,
  applyToolSurfaceStroke,
  extractBaseSurfaceData,
  type BaseSurfaceData,
  resetSurfaceWork,
} from "../features/surface/infrastructure/SurfaceWorkRenderer";
import { TOOL_CONTACT_R_PLATE_MM,
  END_EFFECTOR_CATALOG,
  SHORT_TOOL_NAMES,
  PAD_LABELS,
  grindRimFor,
  TOOL_TILT_DEG,
  grindLeanDir,
  grindSparkDir,
  PLATE_GRAVITY,
  GRINDER_SPIN,
  TOOL_RACK_SLOTS,
  REVOLVER_SLOTS,
  INSP_SHORT_NAMES,
  detectToolSlotInCoords,
  SPRAY_FAN,
  BLAST_CONE,
} from "../features/tooling/domain/toolCatalog";
import type { RevolverSlotId } from "../features/robot/domain/types";
import {
  LABEL_CLASS_META,
  pickLabelTagIndices,
  QUADRANT_META,
  workCellId,
  computeSolarLighting,
  createTabletSyncBus,
  traceTool,
  type LabelBox,
  type PathOverlay,
  tabletToPlateMm,
  plateToTabletMm,
  type TabletSyncBus,
  type WorkQuadrant,
  type TabletSyncMessage,
} from "../shared/infrastructure/tabletSync";
import { SCREEN_AREA_MM, screenToContentMm } from "../shared/domain/workCell";

const KV_WORK_W = 300;
const KV_WORK_H = 200;
// 그림 안 좌표(KV_WORK_W × H)는 그대로고, 펜·로봇 좌표만 toContent 로 바꾼다
const AREA = SCREEN_AREA_MM;
const toContent = screenToContentMm;
interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  life0: number;
  /** 있으면 스파크가 아니라 떨어져 나가는 조각 (색·크기 mm) */
  chip?: { r: number; g: number; b: number; size: number };
}
/** 스파크에 걸리는 중력 가속도(태블릿 mm/s²). 판(선체)에서 아래쪽 = PLATE_GRAVITY */
const SPARK_GRAVITY = 900;

/**
 * 그라인더 커서: 기울인 원판이 판에 닿는 '잘린 호'만 작게 보여 준다 (진행 방향에 맞춰 돎).
 * - 위에서 본 원판은 기운 만큼 납작한 타원이라, 호도 그 타원의 일부로 그리고 뒤쪽으로 갈수록 흐려지게 해 기울기를 드러낸다
 * - 호 위의 흰 결이 원판 회전 방향으로 흐른다
 */
/**
 * 공구가 판에 닿는 면 (판 mm, 실물 ÷ 9.9). 원형 = 반지름 r, 띠 = 진행 방향에 직각인 길이 len × 폭 w,
 * 타원 = 진행 방향에 직각인 긴 반지름 a × 짧은 반지름 b. 판에 남는 자국(SurfaceWorkRenderer)과 같은 값.
 */
type Footprint =
  | { shape: "circle"; r: number; label: string }
  | { shape: "band"; len: number; w: number; label: string }
  | { shape: "ellipse"; a: number; b: number; label: string };
const FOOTPRINTS: Record<string, Footprint> = {
  // 블라스트: 노즐을 30° 눕혀 쏘아 진행 방향으로 길쭉한 원뿔 타원 (a = 가로, b = 진행 방향)
  "04_blasting_nozzle": { shape: "ellipse", a: BLAST_CONE.halfAcrossPlateMm, b: BLAST_CONE.halfAlongPlateMm, label: "분사 자국 120×139 mm" },
  "05_vacuum_air_nozzle": { shape: "circle", r: TOOL_CONTACT_R_PLATE_MM["05_vacuum_air_nozzle"], label: "흡입구 Ø150" },
  "06_pressure_fed_stripe_brush": {
    shape: "band", len: TOOL_CONTACT_R_PLATE_MM["06_pressure_fed_stripe_brush"] * 2, w: 1.2, label: "롤러 100 mm",
  },
  "07_airless_spray_gun": { shape: "ellipse", a: SPRAY_FAN.halfWidthPlateMm, b: SPRAY_FAN.halfThickPlateMm, label: "분무 폭 40 cm" },
  "09_solvent_wiper": { shape: "band", len: 18, w: 1.5, label: "펠트 패드" },
};

function FootprintCursor({ at, fp, dir, scale, contact }: { at: [number, number]; fp: Footprint; dir: [number, number]; scale: number; contact: boolean }) {
  // 판 mm → 태블릿 mm = × scale. 진행 방향에 직각으로 눕힌다
  const ang = (Math.atan2(dir[1], dir[0]) * 180) / Math.PI + 90;
  const ext = (fp.shape === "circle" ? fp.r : fp.shape === "band" ? fp.len / 2 : fp.a) * scale + 2;
  const color = contact ? "#f59e0b" : "#38bdf8";
  return (
    <svg
      className="tablet-grinder-cursor"
      viewBox={`${-ext} ${-ext} ${ext * 2} ${ext * 2}`}
      style={{
        left: `${(at[0] / KV_WORK_W) * 100}%`,
        top: `${(at[1] / KV_WORK_H) * 100}%`,
        width: `${((ext * 2) / KV_WORK_W) * 100}%`,
        height: `${((ext * 2) / KV_WORK_H) * 100}%`,
        transform: "translate(-50%, -50%)",
        position: "absolute",
        pointerEvents: "none",
        overflow: "visible",
      }}
    >
      <title>{fp.label}</title>
      <g transform={`rotate(${fp.shape === "circle" ? 0 : ang})`} fill={`${color}22`} stroke={color} strokeWidth={0.5}>
        {fp.shape === "circle" && <circle r={fp.r * scale} />}
        {fp.shape === "band" && <rect x={(-fp.len / 2) * scale} y={(-fp.w / 2) * scale} width={fp.len * scale} height={fp.w * scale} />}
        {fp.shape === "ellipse" && <ellipse rx={fp.a * scale} ry={fp.b * scale} />}
      </g>
      <circle r={0.6} fill={color} />
    </svg>
  );
}

function GrinderCursor({ at, lean, scale, contact }: { at: [number, number]; lean: [number, number]; scale: number; contact: boolean }) {
  const tilt = TOOL_TILT_DEG["02_disc_grinder"];
  const th = (tilt.deg * Math.PI) / 180;
  const Ry = tilt.radiusMm * scale; // 날과 나란한 방향 반지름
  const Rx = tilt.radiusMm * Math.cos(th) * scale; // 기운 방향으로 납작해진 반지름
  const half = 3.5 * scale; // 닿는 호 반 길이 (SurfaceWorkRenderer RIM_HALF_LEN_MM)
  const bandW = 2.2 * scale; // 닿는 띠 폭 (RIM_HALF_WIDTH_MM × 2)
  const a = half / Ry;
  const ang = (Math.atan2(lean[1], lean[0]) * 180) / Math.PI;
  const ell = (t: number): [number, number] => [-Rx + (Rx - bandW / 2) * Math.cos(t), (Ry - bandW / 2) * Math.sin(t)];
  const arcPath = (t0: number, t1: number) => {
    const [x0, y0] = ell(t0), [x1, y1] = ell(t1);
    return `M ${x0} ${y0} A ${Rx - bandW / 2} ${Ry - bandW / 2} 0 0 1 ${x1} ${y1}`;
  };
  const box = half + bandW * 2;
  const color = contact ? "#f59e0b" : "#38bdf8";
  const gid = `gc-fade-${contact ? 1 : 0}`;
  return (
    <svg
      className="tablet-grinder-cursor"
      viewBox={`${-box} ${-box} ${box * 2} ${box * 2}`}
      style={{
        left: `${(at[0] / KV_WORK_W) * 100}%`,
        top: `${(at[1] / KV_WORK_H) * 100}%`,
        width: `${((box * 2) / KV_WORK_W) * 100}%`,
        height: `${((box * 2) / KV_WORK_H) * 100}%`,
      }}
    >
      <defs>
        {/* 닿는 날(앞)은 진하고, 원판 몸쪽(뒤)으로 갈수록 흐려짐 → 기울어 앞날만 닿는 느낌 */}
        <linearGradient id={gid} x1="1" y1="0" x2="0" y2="0">
          <stop offset="0" stopColor={color} stopOpacity={contact ? 0.85 : 0.6} />
          <stop offset="1" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      <g transform={`rotate(${ang})`}>
        {/* 호 바깥으로 이어지는 원판 가장자리 (흐려지며 사라짐) */}
        <path d={arcPath(-a * 2.2, a * 2.2)} fill="none" stroke={`url(#${gid})`} strokeWidth={0.5 * scale} />
        {/* 닿는 띠: 잘린 호 */}
        <path d={arcPath(-a, a)} fill="none" stroke={color} strokeOpacity={contact ? 0.7 : 0.45} strokeWidth={bandW} strokeLinecap="butt" />
        {/* 회전 방향으로 흐르는 결 */}
        <path d={arcPath(-a, a)} fill="none" stroke="#fff" strokeOpacity={0.8} strokeWidth={bandW * 0.3} strokeDasharray={`${1.4 * scale} ${2 * scale}`}>
          <animate attributeName="stroke-dashoffset" from="0" to={`${-3.4 * scale * GRINDER_SPIN}`} dur="0.2s" repeatCount="indefinite" />
        </path>
      </g>
    </svg>
  );
}

/**
 * 니들 다발 단면 (3D 모델 needle_steel에서 뽑은 값, 판 mm).
 * 바늘 19개(지름 2.1mm): 가운데 1 + 안쪽 고리 6(반지름 3.6) + 바깥 고리 12(반지름 약 6.9).
 * z = 끝 높이 차(mm, 0이 가장 먼저 닿는 바늘). 덜 튀어나온 바늘일수록 흐리게 그린다.
 */
const NEEDLE_TIPS: Array<[number, number, number]> = [
  [0, 0, 0], [3.6, 0, 1.0], [-3.6, 0, 0.4], [1.8, 3.12, 0.4], [-1.8, 3.12, 1.0], [1.8, -3.12, 0.4], [-1.8, -3.12, 1.0],
  [6.83, 0.96, 0.9], [6.4, -2.58, 1.8], [4.25, -5.44, 0.9], [0.96, -6.83, 1.8], [-2.58, -6.4, 0.9], [-5.44, -4.25, 1.8],
  [-6.83, -0.96, 0.9], [-6.4, 2.58, 1.8], [-4.25, 5.44, 0.9], [-0.96, 6.83, 1.8], [2.58, 6.4, 0.9], [5.44, 4.25, 1.8],
];
const NEEDLE_R_MM = 1.05;
/** 니들 다발 바깥 반지름(mm) = 바늘이 닿는 범위. 슬래그가 떨어지는 띠 반지름과 같다 */
const NEEDLE_BUNDLE_R_MM = 7.9;
/** 커서 크기 배율: 바깥 원이 실제로 쪼아지는 범위(판 mm, 실제 바늘 다발 지름 ≈ 40 mm)와 같도록 줄여 그린다 */
const NEEDLE_CURSOR_SCALE = TOOL_CONTACT_R_PLATE_MM["01_needle_scaler"] / NEEDLE_BUNDLE_R_MM;

/** 니들 커서: 바늘 다발 단면을 그대로 보여 주고, 판에 닿아 있으면 바늘들이 엇갈려 두드리듯 깜빡인다 */
function NeedleCursor({ at, scale: viewScale, contact }: { at: [number, number]; scale: number; contact: boolean }) {
  const scale = viewScale * NEEDLE_CURSOR_SCALE;
  // 닿아 있는 동안 바늘마다 제멋대로 두드림: 짧은 간격으로 바늘별 밝기를 무작위로 다시 뽑는다
  const [hits, setHits] = useState<number[]>(() => NEEDLE_TIPS.map(() => 0));
  useEffect(() => {
    if (!contact) return;
    const id = window.setInterval(() => {
      setHits(NEEDLE_TIPS.map(([, , z]) => (Math.random() < 0.45 - z * 0.12 ? 0.6 + Math.random() * 0.4 : Math.random() * 0.15)));
    }, 45);
    return () => window.clearInterval(id);
  }, [contact]);
  const box = (NEEDLE_BUNDLE_R_MM + 1.2) * scale;
  const color = contact ? "#f59e0b" : "#38bdf8";
  return (
    <svg
      className="tablet-grinder-cursor"
      viewBox={`${-box} ${-box} ${box * 2} ${box * 2}`}
      style={{
        left: `${(at[0] / KV_WORK_W) * 100}%`,
        top: `${(at[1] / KV_WORK_H) * 100}%`,
        width: `${((box * 2) / KV_WORK_W) * 100}%`,
        height: `${((box * 2) / KV_WORK_H) * 100}%`,
      }}
    >
      {/* 다발이 닿는 범위 */}
      <circle r={NEEDLE_BUNDLE_R_MM * scale} fill="none" stroke={color} strokeOpacity={0.35} strokeWidth={0.35 * scale} />
      {NEEDLE_TIPS.map(([x, y, z], i) => {
        const op = (contact ? 0.95 : 0.7) * (1 - z * 0.28);
        const fillOp = contact ? 0.1 + hits[i] * 0.85 : op * 0.55;
        return (
          <circle
            key={i}
            cx={x * scale}
            cy={y * scale}
            r={NEEDLE_R_MM * scale}
            fill={contact && hits[i] > 0.5 ? "#fff7e0" : color}
            fillOpacity={fillOp}
            stroke={color}
            strokeOpacity={op}
            strokeWidth={0.25 * scale}
          />
        );
      })}
    </svg>
  );
}

/**
 * 와이어 컵 브러시 단면 (3D 모델 wire_steel 끝단에서 뽑은 값, mm).
 * 아래를 보는 컵 모양이라 판에는 고리(안 반지름 약 12, 바깥 20)로 닿는다.
 * 안쪽 고리 12다발(반지름 13.2, 30° 간격) + 바깥 고리 24다발(반지름 18.6, 15° 간격), 다발 반지름 약 1.1.
 * 커서는 실제로 문질러지는 범위(판 mm, 실제 컵 브러시 지름 ≈ 90 mm)와 바깥 원이 같도록 줄여 그린다.
 */
const WIRE_OUTER_R_MM = 20;
const WIRE_EFFECT_R_MM = TOOL_CONTACT_R_PLATE_MM["03_power_wire_brush"];
const WIRE_TUFTS: Array<[number, number]> = [
  ...Array.from({ length: 12 }, (_, i) => [13.2, i * 30 + 15] as [number, number]),
  ...Array.from({ length: 24 }, (_, i) => [18.6, i * 15] as [number, number]),
];

/** 와이어 브러시 커서: 컵 브러시 고리 단면. 늘 천천히 돌고, 판에 닿으면 빠르게 돌며 철사 다발에 잔상이 생긴다 */
function WireBrushCursor({ at, scale: viewScale, contact }: { at: [number, number]; scale: number; contact: boolean }) {
  // 문질러지는 범위는 판 mm 기준이라 2배 보기에서는 화면에서 두 배로 보인다
  const scale = (WIRE_EFFECT_R_MM * viewScale) / WIRE_OUTER_R_MM;
  const box = (WIRE_OUTER_R_MM + 1.5) * scale;
  const color = contact ? "#f59e0b" : "#38bdf8";
  const tuftR = 1.1 * scale;
  // 잔상: 각 다발 뒤로 회전 반대 방향 꼬리 (닿아 있을 때 길게)
  const tail = contact ? 22 : 6; // 도
  const tailPath = (r: number, deg: number) => {
    const a0 = ((deg - tail) * Math.PI) / 180, a1 = (deg * Math.PI) / 180;
    const R = r * scale;
    return `M ${R * Math.cos(a0)} ${R * Math.sin(a0)} A ${R} ${R} 0 0 1 ${R * Math.cos(a1)} ${R * Math.sin(a1)}`;
  };
  return (
    <svg
      className="tablet-grinder-cursor"
      viewBox={`${-box} ${-box} ${box * 2} ${box * 2}`}
      style={{
        left: `${(at[0] / KV_WORK_W) * 100}%`,
        top: `${(at[1] / KV_WORK_H) * 100}%`,
        width: `${((box * 2) / KV_WORK_W) * 100}%`,
        height: `${((box * 2) / KV_WORK_H) * 100}%`,
      }}
    >
      {/* 컵 고리 (닿는 범위): 안쪽·바깥 가장자리 */}
      <circle r={WIRE_OUTER_R_MM * scale} fill="none" stroke={color} strokeOpacity={0.4} strokeWidth={0.35 * scale} />
      <circle r={12 * scale} fill="none" stroke={color} strokeOpacity={0.25} strokeWidth={0.3 * scale} strokeDasharray={`${1.2 * scale} ${1.2 * scale}`} />
      {/* 닿음 여부가 바뀌면 다시 그려 회전 속도를 바로 바꾼다 */}
      <g key={contact ? "spin-fast" : "spin-slow"}>
        {WIRE_TUFTS.map(([r, deg], i) => {
          const a = (deg * Math.PI) / 180;
          return (
            <g key={i}>
              <path d={tailPath(r, deg)} fill="none" stroke={color} strokeOpacity={contact ? 0.35 : 0.2} strokeWidth={tuftR * 1.6} strokeLinecap="round" />
              <circle cx={r * scale * Math.cos(a)} cy={r * scale * Math.sin(a)} r={tuftR} fill={color} fillOpacity={contact ? 0.85 : 0.6} />
            </g>
          );
        })}
        <animateTransform
          attributeName="transform"
          type="rotate"
          from="0"
          to="360"
          dur={contact ? "0.45s" : "2.4s"}
          repeatCount="indefinite"
        />
      </g>
    </svg>
  );
}

/** 그라인더를 한 자리에 대고 있을 때 깎임을 쌓는 간격(ms). So101Scene과 같음 */
const DWELL_MS = 100;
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

const INSPECTOR_TOOL_ID = "08_multi_inspector";
interface StageGeometry {
  scrW: number;
  scrH: number;
  ox: number;
  oy: number;
}

function slotStyle(range: [number, number, number, number], g: StageGeometry) {
  // range = 그림 좌표(300×200 기준 배치). 화면에는 그림과 같은 비율(AREA)로 줄여 놓는다
  const x0 = AREA.x + (range[0] * AREA.w) / KV_WORK_W, x1 = AREA.x + (range[2] * AREA.w) / KV_WORK_W;
  const y0 = AREA.y + (range[1] * AREA.h) / KV_WORK_H, y1 = AREA.y + (range[3] * AREA.h) / KV_WORK_H;
  return {
    left: `${((g.ox + x0) / g.scrW) * 100}%`,
    top: `${((g.oy + y0) / g.scrH) * 100}%`,
    width: `${((x1 - x0) / g.scrW) * 100}%`,
    height: `${((y1 - y0) / g.scrH) * 100}%`,
  };
}

/** 펜 작업 뒤 이만큼 지나도 3D 판 그림이 안 오면 태블릿이 자기 그림을 보인다 (대시보드 탭이 가려지면 Chrome이 그리기를 멈춤, R29) */
const PLATE_FRAME_STALE_MS = 1500;

export function TabletApp() {
  const params = new URLSearchParams(window.location.search);
  const isEmbed = params.get("embed") === "1";
  const stageGeo: StageGeometry = isEmbed
    ? { scrW: 478, scrH: 206, ox: 89, oy: 3 } // 왼쪽 검사 장비 버튼(−86..−2 mm) 자리만큼 작업판을 오른쪽으로
    : // 실물 Kamvas: 작업판을 화면 가운데에. 로봇팔 기준값(control/robot/so101_control/frames.py WORK_OX·WORK_OY)도 같은 자리라
      // 팔이 누르는 공구 칸 T1~T8이 이 화면의 칸과 겹친다
      { scrW: 476.64, scrH: 268.11, ox: (476.64 - KV_WORK_W) / 2, oy: (268.11 - KV_WORK_H) / 2 };

  const initialTool = normalizeToolId(params.get("tool")) ?? "06_pressure_fed_stripe_brush";
  const initialTile = params.get("tile")?.trim() || "P-c25-r03";
  const initialRot = params.get("rot") === "180" || params.get("rot") === "1";
  const initialApi = params.get("api")?.trim() || DEFAULT_FASTAPI_URL;
  const initialWs = params.get("ws")?.trim() || deriveWsUrl(initialApi);

  const [tileMap, setTileMap] = useState<Record<string, RenderedTileEntry>>({});
  const [tileId, setTileId] = useState<string>(initialTile);
  const [customSurfaceUrl, setCustomSurfaceUrl] = useState<string | null>(null);
  const [quadrant, setQuadrant] = useState<WorkQuadrant>("q3");
  const [timeHour, setTimeHour] = useState<number>(() => {
    const raw = Number(params.get("time") ?? 10); // 주소에 time 이 없으면 대시보드 기본값과 같은 10시 (Number(null) === 0 = 자정)
    return Number.isFinite(raw) && raw >= 0 && raw <= 24 ? raw : 10;
  });
  const [shipSide, setShipSide] = useState<"P" | "S">("P");
  const [activeToolId, setActiveToolId] = useState<string>(initialTool);
  const [rot180, setRot180] = useState<boolean>(initialRot);
  const [, setDashSynced] = useState<boolean>(false);

  const [apiEnabled, setApiEnabled] = useState<boolean>(Boolean(params.get("api") || params.get("ws")));
  const [fastapiUrl, setFastapiUrl] = useState<string>(initialApi);
  const [wsUrl, setWsUrl] = useState<string>(initialWs);
  const [, setWsConnected] = useState<boolean>(false);
  const [, setWsError] = useState<string>("");
  const [cursorMm, setCursorMm] = useState<[number, number] | null>(null);
  const [cursorContact, setCursorContact] = useState<boolean>(false);
  const [estopActive, setEstopActive] = useState<boolean>(false);
  /** 라벨 표시: 대시보드가 보내는 바운딩 박스 (판 mm). null이면 끔 */
  const [labelBoxes, setLabelBoxes] = useState<LabelBox[] | null>(null);
  const [pathOverlay, setPathOverlay] = useState<PathOverlay | null>(null);
  /** EXECUTION CELL 3D 판에 보이는 그림 (대시보드가 보냄). 있으면 판·작업·분진·라벨·경로를 직접 그리지 않고 이걸 그대로 띄운다 */
  // 어느 작업 영역(칸·구역)의 그림인지도 같이 둔다: 영역이 바뀐 뒤 옛 영역 그림을 띄우면 시뮬레이터와 다른 판이 보인다
  const [plateFrame, setPlateFrame] = useState<{ url: string; tileId: string; quadrant: WorkQuadrant; from?: string } | null>(null);
  const plateSrcRef = useRef<{ id: string; at: number; live: boolean } | null>(null); // 판 그림을 받는 대시보드 창 (R39)
  // 공구와 상관없이 늘 3D 판 그림을 띄운다: 칠한 자국·단계가 시뮬레이터와 항상 같게 (2026-12-21. 예전에는 와이어 브러시만 태블릿이 따로 그려 달라 보였다).
  // 태블릿 작업층은 판 그림을 띄우는 동안에도 계속 그려 두므로 판 그림이 아직 없을 때(처음 연결·영역 바뀜 직후)는 그걸 보인다.
  // 펜 작업 뒤 판 그림이 PLATE_FRAME_STALE_MS 넘게 안 오면(대시보드 탭이 멈춤) 태블릿 그림을 보인다
  const plateFrameMsRef = useRef(0);
  const ownWorkMsRef = useRef(0);
  const [plateFrameStale, setPlateFrameStale] = useState(false);
  useEffect(() => {
    const id = window.setInterval(() => {
      const own = ownWorkMsRef.current;
      const stale = own > plateFrameMsRef.current && performance.now() - own > PLATE_FRAME_STALE_MS;
      setPlateFrameStale((prev) => (prev === stale ? prev : stale));
    }, 500);
    return () => window.clearInterval(id);
  }, []);
  const showPlateFrame = Boolean(plateFrame && plateFrame.tileId === tileId && plateFrame.quadrant === quadrant) && !plateFrameStale;
  const estopRef = useRef<boolean>(false);
  estopRef.current = estopActive;

  const workZoneRef = useRef<HTMLDivElement | null>(null);
  const workCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fullCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fullDustCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const baseSurfaceRef = useRef<BaseSurfaceData | null>(null);
  const syncBusRef = useRef<TabletSyncBus | null>(null);
  const drawingRef = useRef<boolean>(false);
  const hidRef = useRef(false); // 펜 리더(pen_hid.py) 값이 들어오는 중
  /** 검사기에서 고른 검사 장비 */
  const [activeInsp, setActiveInsp] = useState<RevolverSlotId>("CAM-2");
  const [retouched, setRetouched] = useState<{ from: string; url: string } | null>(null);
  // 둘레 셀 판도 가운데 판과 같은 손질(선체 텍스처 합성, 좌현 반전)을 거친 이미지로 보여 준다
  const [neighborUrls, setNeighborUrls] = useState<Record<string, string>>({});
  const lastPenPtRef = useRef<[number, number] | null>(null);
  const penPressureRef = useRef<number | undefined>(undefined);
  /** 그라인더를 기울이는 방향(태블릿 좌표 단위벡터) = 마지막 진행 방향 */
  const leanRef = useRef<[number, number] | null>(null);
  const [cursorLean, setCursorLean] = useState<[number, number] | null>(null);
  const [cursorDir, setCursorDir] = useState<[number, number]>([1, 0]);
  const sparkCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sparksRef = useRef<Spark[]>([]);
  const toolByRef = useRef("시작");                 // 지금 공구를 마지막으로 정한 쪽 (click·pen·msg:출처·scene_state·ws·poll)
  const lastStrokeToolRef = useRef("");              // 마지막으로 실제 그린 획의 공구 id
  const [toolTrace, setToolTrace] = useState("");
  const sparkRafRef = useRef<number | null>(null);
  const lastPenMoveMsRef = useRef(0);
  const dwellTimerRef = useRef<number | null>(null);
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

  /** 스파크 그리기 (태블릿 mm 좌표로 움직이고, 남은 것이 없으면 멈춤) */
  const runSparks = useCallback(() => {
    if (sparkRafRef.current != null) return;
    let last = performance.now();
    const step = () => {
      const cv = sparkCanvasRef.current;
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      for (const p of sparksRef.current) {
        p.vx += PLATE_GRAVITY[0] * SPARK_GRAVITY * dt;
        p.vy += PLATE_GRAVITY[1] * SPARK_GRAVITY * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt;
      }
      sparksRef.current = sparksRef.current.filter((p) => p.life > 0);
      if (cv) {
        const w = cv.clientWidth, h = cv.clientHeight;
        if (cv.width !== w || cv.height !== h) {
          cv.width = w;
          cv.height = h;
        }
        const ctx = cv.getContext("2d");
        if (ctx) {
          ctx.clearRect(0, 0, w, h);
          ctx.lineCap = "round";
          const k = w / KV_WORK_W;
          // 조각(어두운 덩어리)은 보통 합성, 스파크는 빛나게 더하기 합성
          ctx.globalCompositeOperation = "source-over";
          for (const p of sparksRef.current) {
            if (!p.chip) continue;
            const t = p.life / p.life0;
            const sz = p.chip.size * k;
            ctx.fillStyle = `rgba(${p.chip.r}, ${p.chip.g}, ${p.chip.b}, ${Math.min(1, t * 2)})`;
            ctx.fillRect(p.x * k - sz / 2, p.y * k - sz / 2, sz, sz);
          }
          ctx.globalCompositeOperation = "lighter";
          for (const p of sparksRef.current) {
            if (p.chip) continue;
            const t = p.life / p.life0; // 1 → 0: 하얗게 뜨겁다가 주황·빨강으로 식음
            ctx.strokeStyle = `rgba(255, ${Math.round(120 + 130 * t)}, ${Math.round(40 + 160 * t * t)}, ${0.35 + 0.6 * t})`;
            ctx.lineWidth = 1 + 0.8 * t;
            ctx.beginPath();
            ctx.moveTo(p.x * k, p.y * k);
            ctx.lineTo((p.x - p.vx * 0.018) * k, (p.y - p.vy * 0.018) * k);
            ctx.stroke();
          }
        }
      }
      if (sparksRef.current.length) {
        sparkRafRef.current = requestAnimationFrame(step);
      } else {
        sparkRafRef.current = null;
        cv?.getContext("2d")?.clearRect(0, 0, cv.width, cv.height);
      }
    };
    sparkRafRef.current = requestAnimationFrame(step);
  }, []);

  /** 그라인더 스파크: 닿는 날에서 원판 회전 방향(접선)으로 튀고 중력으로 휜다 */
  const emitSparks = useCallback(
    (x: number, y: number, lean: [number, number]) => {
      const [tx, ty] = grindSparkDir(lean);
      for (let k = 0; k < 14; k++) {
        const sp = 90 + Math.random() * 220; // 태블릿 mm/s
        const spread = (Math.random() - 0.5) * 0.6;
        const life0 = 0.18 + Math.random() * 0.32;
        sparksRef.current.push({ x, y, vx: (tx - ty * spread) * sp, vy: (ty + tx * spread) * sp, life: life0, life0 });
      }
      if (sparksRef.current.length > 600) sparksRef.current.splice(0, sparksRef.current.length - 600);
      runSparks();
    },
    [runSparks]
  );

  /** 니들이 닿아 있는 동안 작은 불꽃·쇳가루를 일정하게 (슬래그가 떨어질 때만 나오던 조각 효과가 너무 드물어서). 그라인더 불꽃처럼 속도 제한 */
  const lastNeedleFxRef = useRef(0);
  useEffect(() => {
    const id = window.setInterval(() => {
      const t = lastStrokeToolRef.current;
      setToolTrace(t ? `${t} · 설정: ${toolByRef.current}${t !== activeToolRef.current ? " ⚠ 선택과 다름" : ""}` : "");
    }, 400);
    return () => window.clearInterval(id);
  }, []);
  const emitNeedleFx = useCallback(
    (x: number, y: number) => {
      const now = performance.now();
      if (now - lastNeedleFxRef.current < 70) return;
      lastNeedleFxRef.current = now;
      for (let k = 0; k < 5; k++) {
        const ang = Math.random() * Math.PI * 2;
        const sp = 50 + Math.random() * 110;
        const life0 = 0.12 + Math.random() * 0.2;
        sparksRef.current.push({ x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 25, life: life0, life0 });
      }
      const shade = 0.75 + Math.random() * 0.5;
      sparksRef.current.push({
        x, y, vx: (Math.random() - 0.5) * 70, vy: -20 - Math.random() * 40, life: 0.45, life0: 0.45,
        chip: { r: (60 * shade) | 0, g: (52 * shade) | 0, b: (44 * shade) | 0, size: 1.2 + Math.random() * 0.8 },
      });
      if (sparksRef.current.length > 600) sparksRef.current.splice(0, sparksRef.current.length - 600);
      runSparks();
    },
    [runSparks]
  );

  /** 니들에 맞은 슬래그·스패터 조각: 사방으로 튀었다가 아래로 떨어지며 사라짐 */
  const emitChips = useCallback(
    (x: number, y: number, cls: string, count: number) => {
      const spatter = cls === "spatter";
      for (let k = 0; k < count; k++) {
        const ang = Math.random() * Math.PI * 2;
        const sp = (spatter ? 50 : 30) + Math.random() * 70;
        const life0 = 0.6 + Math.random() * 0.4;
        const shade = 0.75 + Math.random() * 0.5;
        const c = spatter ? [118 * shade, 118 * shade, 124 * shade] : [52 * shade, 44 * shade, 36 * shade];
        sparksRef.current.push({
          x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 40, life: life0, life0,
          chip: { r: c[0] | 0, g: c[1] | 0, b: c[2] | 0, size: (spatter ? 2.0 : 1.4) + Math.random() * 0.9 },
        });
      }
      runSparks();
    },
    [runSparks]
  );

  const paintStrokeLocal = useCallback(
    (
      tool: string,
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      strokeQ: WorkQuadrant = quadrantRef.current,
      pressure?: number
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
        grindRim: grindRimFor(tool, px0 * qm.scale, py0 * qm.scale, px1 * qm.scale, py1 * qm.scale, PX_PER_MM / qm.scale, leanRef.current),
        pressure,
        dustCtx: dctx,
      });
      // 진행 방향 (롤러·스프레이 커서가 진행 방향에 직각으로 눕는다)
      if (Math.hypot(x1 - x0, y1 - y0) > 0.3) {
        const L = Math.hypot(x1 - x0, y1 - y0);
        setCursorDir([(x1 - x0) / L, (y1 - y0) / L]);
      }
      if (TOOL_TILT_DEG[tool]) {
        const lean = grindLeanDir(x0, y0, x1, y1, leanRef.current);
        leanRef.current = lean;
        setCursorLean(lean);
        emitSparks(cx1, cy1, lean);
      }
      if (tool === "01_needle_scaler") emitNeedleFx(cx1, cy1);
      lastStrokeToolRef.current = tool;
      if (tool !== activeToolRef.current) traceTool("tablet", `획 공구 ${tool} ≠ 선택 ${activeToolRef.current} (선택한 쪽: ${toolByRef.current})`);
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
    [getFullCanvas, getFullDustCanvas, refreshDisplayCanvas, emitSparks, emitNeedleFx]
  );

  // 이 태블릿이 그은 획 번호와 아직 대시보드 작업층에 안 들어간 내 획 (postWorkStroke 참고, R34)
  const tabletIdRef = useRef(Math.random().toString(36).slice(2));
  const strokeSeqRef = useRef(0);
  const myStrokesRef = useRef<Array<{ seq: number; toolId: string; x0: number; y0: number; x1: number; y1: number; quadrant?: WorkQuadrant; pressure?: number }>>([]);
  const clearWorkCanvas = useCallback(
    (broadcast = false) => {
      myStrokesRef.current = [];
      const full = getFullCanvas();
      const fctx = full.getContext("2d");
      if (fctx) {
        fctx.clearRect(0, 0, full.width, full.height);
      }
      resetSurfaceWork(baseSurfaceRef.current);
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
        // 공구는 tool_change(서버가 정한 값)만 따른다. scene_state 에 박힌 대시보드의 공구는 옛 값일 수 있어서(펜으로 방금 고른 공구를 되돌리던 버그),
        // 아직 어떤 공구도 정해지지 않았을 때(처음 연결)만 받는다.
        if (msg.toolId && msg.toolId !== activeToolRef.current && toolByRef.current === "시작") {
          toolByRef.current = "scene_state";
          traceTool("tablet", `공구 ${activeToolRef.current} → ${msg.toolId} (scene_state)`);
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
          // 새 분진 그림이 올 때까지는 옛 분진을 둔다 (먼저 지우면 그 사이에 화면이 깜박임). 분진이 없을 때만 지금 지움
          if (dctx && !msg.dustUrl) {
            dctx.clearRect(0, 0, dust.width, dust.height);
          }
          if (fctx) {
            fctx.clearRect(0, 0, full.width, full.height);
            fctx.drawImage(snapImg, 0, 0, full.width, full.height);
            // 대시보드가 아직 못 칠한 내 획은 다시 칠한다 (applied 없는 옛 대시보드면 전부 칠한 것으로 봄)
            const done = msg.applied ? (msg.applied[tabletIdRef.current] ?? 0) : strokeSeqRef.current;
            myStrokesRef.current = myStrokesRef.current.filter((k) => k.seq > done);
            for (const k of myStrokesRef.current) paintStrokeLocal(k.toolId, k.x0, k.y0, k.x1, k.y1, k.quadrant ?? quadrantRef.current, k.pressure);
            refreshDisplayCanvas(quadrantRef.current);
          }
          // 분진은 따로 받아 분진 레이어에 (작업 레이어에 섞이면 진공으로 못 빨아들임)
          if (msg.dustUrl && dctx) {
            const dustImg = new Image();
            dustImg.onload = () => {
              if (tileIdRef.current !== targetTid) return;
              dctx.clearRect(0, 0, dust.width, dust.height);
              dctx.drawImage(dustImg, 0, 0, dust.width, dust.height);
              refreshDisplayCanvas(quadrantRef.current);
            };
            dustImg.src = msg.dustUrl;
          }
        };
        snapImg.src = msg.dataUrl;
      } else if (msg.type === "tool_change") {
        toolByRef.current = `msg:${msg.source}`;
        traceTool("tablet", `공구 ${activeToolRef.current} → ${msg.toolId} (msg:${msg.source})`);
        setActiveToolId(msg.toolId);
        if (msg.insp) setActiveInsp(msg.insp);
        lastRemotePtRef.current = null;
      } else if (msg.type === "work_request") {
        // 대시보드가 따라잡으려 함 (R37). 나를 아는 대시보드면 못 칠한 내 획만 다시 보내고, 모르면(새로 열림) 작업층 전체를 보낸다
        if (msg.tileId !== tileIdRef.current || !strokeSeqRef.current) return;
        const me = tabletIdRef.current;
        const done = msg.applied[me];
        if (done !== undefined) {
          for (const k of myStrokesRef.current) {
            if (k.seq <= done) continue;
            syncBusRef.current?.post({ type: "work_stroke", source: "tablet", toolId: k.toolId, x0: k.x0, y0: k.y0, x1: k.x1, y1: k.y1, contact: true, quadrant: k.quadrant, pressure: k.pressure, tabletId: me, seq: k.seq });
          }
        } else {
          try {
            syncBusRef.current?.post({ type: "tablet_work", source: "tablet", tileId: tileIdRef.current, tabletId: me, seq: strokeSeqRef.current, dataUrl: getFullCanvas().toDataURL("image/png") });
          } catch {
            // 그림을 못 꺼냄 (다른 출처 그림이 섞임 등): 다음 요청 때 다시
          }
        }
      } else if (msg.type === "clear_work") {
        clearWorkCanvas(false);
      } else if (msg.type === "defect_chips") {
        // 떨어진 자리 자체는 3D가 보내는 작업 레이어(work_snapshot, 결함이 떨어진 자리 포함)로 들어온다. 여기서는 조각만
        for (const c of msg.chips) {
          const [tx, ty] = plateToTabletMm(c.xMm, c.yMm, quadrantRef.current);
          if (c.count > 0 && tx >= 0 && tx <= KV_WORK_W && ty >= 0 && ty <= KV_WORK_H) emitChips(tx, ty, c.cls, c.count);
        }
      } else if (msg.type === "plate_frame") {
        // 지금 보여 주는 칸·구역의 그림만 받는다 (영역이 바뀌는 사이에 온 옛 영역 그림은 버림)
        if ((msg.tileId === tileIdRef.current || !tileIdRef.current) && msg.quadrant === quadrantRef.current) {
          // 대시보드 창이 여럿이면(실행용 + 평소 창) 각자 3D 판을 그려 보내 그림이 번갈아 바뀌며 깜빡였다 (R39).
          // 한 창 것만 띄운다: 실물 실행 중인 창이 먼저, 지금 띄우는 창이 2초 넘게 안 보내면 다른 창으로 넘어간다
          const from = (msg as { _src?: string })._src ?? "";
          const now = performance.now();
          const cur = plateSrcRef.current;
          const take = !cur || cur.id === from || now - cur.at > 2000 || (Boolean(msg.live) && !cur.live);
          if (!take) return;
          plateSrcRef.current = { id: from, at: now, live: Boolean(msg.live) };
          plateFrameMsRef.current = now;
          setPlateFrameStale(false);
          setPlateFrame({ url: msg.dataUrl, tileId: msg.tileId, quadrant: msg.quadrant, from });
        }
      } else if (msg.type === "label_overlay") {
        setLabelBoxes(msg.boxes);
      } else if (msg.type === "path_overlay") {
        setPathOverlay(msg.path);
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
        if (msg.contact === false) return; // 펜을 뗐다는 알림: 칠할 것 없음
        paintStrokeLocal(
          msg.toolId,
          msg.x0,
          msg.y0,
          msg.x1,
          msg.y1,
          msg.quadrant ?? quadrantRef.current,
          msg.pressure
        );
        setCursorMm([msg.x1, msg.y1]);
        setCursorContact(msg.contact);
      }
    }, new URLSearchParams(window.location.search).get("peer") || undefined); // 내장일 때는 부모 대시보드 창과만 짝
    syncBusRef.current = bus;
    bus.post({ type: "state_request", source: "tablet" });
    return () => {
      bus.close();
      syncBusRef.current = null;
    };
  }, [clearWorkCanvas, getFullCanvas, paintStrokeLocal, refreshDisplayCanvas, emitChips]);

  // 로봇 서버 WebSocket (펜 위치·접촉). 판·구역은 대시보드(VESSEL LOCATOR)에서만 받는다: /tablet_scene 물어보기는 뺐다 (R25)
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
          frame.contact || frame.z <= 22 ? detectToolSlotInCoords(...toContent(frame.x, frame.y)) : null;
        const nextTool = frame.tool_id ?? hitSlot;
        if (nextTool && nextTool !== activeToolRef.current) {
          toolByRef.current = "ws";
          setActiveToolId(nextTool);
          lastRemotePtRef.current = null;
        }

        const [fx, fy] = toContent(frame.x, frame.y);
        const inWork = fx >= 0 && fx <= KV_WORK_W && fy >= 0 && fy <= KV_WORK_H;
        if (inWork) {
          setCursorMm([fx, fy]);
          const isContact = frame.contact || frame.z <= 22;
          setCursorContact(isContact);
          if (isContact) {
            const [x0, y0] = lastRemotePtRef.current ?? [fx, fy];
            paintStrokeLocal(activeToolRef.current, x0, y0, fx, fy);
            lastRemotePtRef.current = [fx, fy];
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


    return () => {
      closeWs();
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
    if (e.pointerType === "pen" && !isEmbed) return; // 실물 화면의 펜은 pen_hid.py 값으로만 (Windows 펜 입력은 무시)
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = clientToWorkMm(e.clientX, e.clientY);
    if (pt) penDown(pt, penPressure(e));
  }

  // 이 태블릿이 그은 획에 번호를 붙여 보낸다. 대시보드는 판 작업층(work_snapshot)을 보낼 때 어느 번호까지 칠했는지(applied)를 같이 보낸다.
  // 그 작업층으로 덮은 뒤 아직 대시보드가 못 칠한 내 획은 다시 칠한다: 늦게 온 옛 작업층이 방금 그은 획을 지우지 않게 (R34)
  function postWorkStroke(m: Extract<TabletSyncMessage, { type: "work_stroke" }>) {
    const seq = ++strokeSeqRef.current;
    myStrokesRef.current.push({ seq, toolId: m.toolId, x0: m.x0, y0: m.y0, x1: m.x1, y1: m.y1, quadrant: m.quadrant, pressure: m.pressure });
    if (myStrokesRef.current.length > 4000) myStrokesRef.current.splice(0, 1000);
    syncBusRef.current?.post({ ...m, tabletId: tabletIdRef.current, seq });
  }

  function penDown(pt: [number, number], pressure?: number) {
    ownWorkMsRef.current = performance.now();
    drawingRef.current = true;
    lastPenPtRef.current = pt;
    setCursorMm(pt);
    setCursorContact(true);
    penPressureRef.current = pressure;
    paintStrokeLocal(activeToolRef.current, pt[0], pt[1], pt[0], pt[1], quadrantRef.current, pressure);
    postWorkStroke({
      type: "work_stroke",
      source: "tablet",
      toolId: activeToolRef.current,
      x0: pt[0],
      y0: pt[1],
      x1: pt[0],
      y1: pt[1],
      contact: true,
      quadrant: quadrantRef.current,
      pressure,
    });
    startDwell();
  }

  /** 펜 압력 0~1. 마우스는 압력이 없어(누르면 0.5 고정) 기본값을 쓴다 */
  function penPressure(e: React.PointerEvent<HTMLDivElement>): number | undefined {
    return e.pointerType === "pen" && e.pressure > 0 ? e.pressure : undefined;
  }

  /** 그라인더·스프레이를 한 자리에 대고 있으면 머문 시간만큼 계속 깎이거나 쌓이게 DWELL_MS마다 제자리 획을 넣는다 */
  function startDwell() {
    stopDwell();
    if (!TOOL_TILT_DEG[activeToolRef.current] && activeToolRef.current !== "07_airless_spray_gun") return;
    dwellTimerRef.current = window.setInterval(() => {
      const pt = lastPenPtRef.current;
      if (!drawingRef.current || !pt || estopRef.current) return;
      if (performance.now() - lastPenMoveMsRef.current < DWELL_MS) return;
      const p = penPressureRef.current;
      paintStrokeLocal(activeToolRef.current, pt[0], pt[1], pt[0], pt[1], quadrantRef.current, p);
      postWorkStroke({
        type: "work_stroke", source: "tablet", toolId: activeToolRef.current,
        x0: pt[0], y0: pt[1], x1: pt[0], y1: pt[1], contact: true, quadrant: quadrantRef.current, pressure: p,
      });
    }, DWELL_MS);
  }

  function stopDwell() {
    if (dwellTimerRef.current != null) window.clearInterval(dwellTimerRef.current);
    dwellTimerRef.current = null;
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType === "pen" && !isEmbed) return;
    const pt = clientToWorkMm(e.clientX, e.clientY);
    if (pt) penMove(pt, penPressure(e));
  }

  function penMove(pt: [number, number], pressure?: number) {
    ownWorkMsRef.current = performance.now();
    if (estopRef.current || !drawingRef.current) return;
    const [x0, y0] = lastPenPtRef.current ?? pt;
    penPressureRef.current = pressure;
    if (Math.hypot(pt[0] - x0, pt[1] - y0) < 0.35) return;
    paintStrokeLocal(activeToolRef.current, x0, y0, pt[0], pt[1], quadrantRef.current, pressure);
    lastPenPtRef.current = pt;
    lastPenMoveMsRef.current = performance.now();
    setCursorMm(pt);
    setCursorContact(true);
    postWorkStroke({
      type: "work_stroke",
      source: "tablet",
      toolId: activeToolRef.current,
      x0,
      y0,
      x1: pt[0],
      y1: pt[1],
      contact: true,
      quadrant: quadrantRef.current,
      pressure,
    });
  }

  function handlePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType === "pen" && !isEmbed) return;
    penUp();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if capture already released
    }
  }

  function penUp() {
    stopDwell();
    if (!drawingRef.current) return;
    drawingRef.current = false;
    // 펜을 뗐다고 알려야 관제 쪽 로봇이 공구를 판에서 든다 (안 알리면 마지막 자리에서 계속 접촉 상태로 남음)
    const upPt = lastPenPtRef.current;
    if (upPt) {
      syncBusRef.current?.post({
        type: "work_stroke", source: "tablet", toolId: activeToolRef.current,
        x0: upPt[0], y0: upPt[1], x1: upPt[0], y1: upPt[1], contact: false, quadrant: quadrantRef.current,
      });
    }
    lastPenPtRef.current = null;
    setCursorContact(false);
  }

  /** pen_hid 값: 작업판 안이면 지금 공구로 칠하고, 바깥에서 새로 닿으면 그 자리 칸을 누른 것으로 본다 (팔이 펜으로 공구를 바꾼다) */
  const hidDownRef = useRef(false);
  function handleHidPen(bx: number, by: number, p: number, down: boolean) {
    const wasDown = hidDownRef.current;
    hidDownRef.current = down;
    const [sx, sy] = rot180Ref.current ? [KV_WORK_W - bx, KV_WORK_H - by] : [bx, by]; // 화면 자리
    const [x, y] = toContent(sx, sy); // 그림 좌표. 칸 판정도 같은 좌표 (칸도 같은 비율로 줄여 놓음)
    const inWork = x >= 0 && x <= KV_WORK_W && y >= 0 && y <= KV_WORK_H;
    // 작업판과 공구 칸 사이가 12(≈10mm). 예전에는 2(≈1.7mm)뿐이라, 가장자리 작업이 조금만 넘쳐도 칸을 누른 것이 된다.
    // 판 둘레 EDGE 안쪽에 새로 닿으면 작업 접촉으로 보고 판 안으로 당긴다. 팔은 칸 가운데를 누르므로 칸 누름은 그대로 들어온다.
    const EDGE = 8; // ponytail: 고정 여유, 칸 누름이 가장자리에서 빗나가면 줄이거나 칸 판정을 가운데 원으로 바꾼다
    const nearWork = x >= -EDGE && x <= KV_WORK_W + EDGE && y >= -EDGE && y <= KV_WORK_H + EDGE;
    if (!down) {
      if (drawingRef.current) penUp();
      if (inWork) setCursorMm([x, y]);
      return;
    }
    if (estopRef.current) return;
    if (drawingRef.current) {
      penMove([Math.max(0, Math.min(KV_WORK_W, x)), Math.max(0, Math.min(KV_WORK_H, y))], p);
    } else if (nearWork) {
      penDown([Math.max(0, Math.min(KV_WORK_W, x)), Math.max(0, Math.min(KV_WORK_H, y))], p);
    } else if (!wasDown) {
      tapSlot(x, y);
    }
  }

  function handleHidUp() {
    hidDownRef.current = false;
    penUp();
  }

  /** 펜이 칸 가운데 쪽(가장자리에서 SLOT_INSET 안쪽)에 새로 닿았을 때만 그 칸을 누른 것으로 본다.
   *  팔은 저장된 자세(버튼 지도)로 칸 가운데를 누르므로 들어오고, 작업판 가장자리 작업이 밀려 칸 모서리를 스친 것은 걸러진다. */
  const SLOT_INSET = 6; // 그림 좌표 (≈5 mm). 칸 36×34 → 판정 24×22
  function tapSlot(x: number, y: number) {
    for (const slot of TOOL_RACK_SLOTS) {
      if (slot.toolId === INSPECTOR_TOOL_ID) continue;
      const [x0, y0, x1, y1] = slot.range;
      if (y < y0 + SLOT_INSET || y > y1 - SLOT_INSET) continue;
      if (x >= x0 + SLOT_INSET && x <= x1 - SLOT_INSET) return handleSelectTool(slot.toolId, "pen");
      if (x >= KV_WORK_W - x1 + SLOT_INSET && x <= KV_WORK_W - x0 - SLOT_INSET) {
        const insp = REVOLVER_SLOTS[slot.slotNo - 1];
        if (insp) return handleSelectInsp(insp.id);
        if (slot.slotNo === 7) return handleSelectTool("pen_v41", "pen");
      }
    }
  }

  function handleSelectTool(toolId: string, by = "click") {
    if (estopRef.current) return;
    traceTool("tablet", `공구 ${activeToolRef.current} → ${toolId} (${by})`);
    toolByRef.current = by;
    setActiveToolId(toolId);
    lastPenPtRef.current = null;
    syncBusRef.current?.post({
      type: "tool_change",
      source: "tablet",
      toolId,
    });
  }

  /** 왼쪽 검사 장비 버튼: 검사기를 그 장비로 단다 */
  function handleSelectInsp(insp: RevolverSlotId) {
    if (estopRef.current) return;
    setActiveToolId(INSPECTOR_TOOL_ID);
    setActiveInsp(insp);
    lastPenPtRef.current = null;
    syncBusRef.current?.post({ type: "tool_change", source: "tablet", toolId: INSPECTOR_TOOL_ID, insp });
  }

  // 둘레 셀 목록과 자리(무대 % 단위). 사용자 판 사진을 쓸 때는 둘레를 모르니 그리지 않는다
  const neighborTiles = useMemo(() => {
    const m = /^([PS])-c(\d+)-r(\d+)$/.exec(tileId);
    // 대시보드가 같은 셀의 판 사진 주소를 함께 보낼 때가 있다: 다른 사진일 때만 둘레를 그리지 않는다
    if (!m || (customSurfaceUrl && !customSurfaceUrl.includes(tileId))) return [];
    const [, side, cs, rs] = m;
    const c0 = Number(cs);
    const r0 = Number(rs);
    const qm = QUADRANT_META[quadrant];
    const zoneL = ((stageGeo.ox + AREA.x) / stageGeo.scrW) * 100;
    const zoneT = ((stageGeo.oy + AREA.y) / stageGeo.scrH) * 100;
    const zoneW = (AREA.w / stageGeo.scrW) * 100;
    const zoneH = (AREA.h / stageGeo.scrH) * 100;
    const tileW = zoneW * (KV_WORK_W / qm.w);
    const tileH = zoneH * (KV_WORK_H / qm.h);
    const originL = zoneL - (qm.ox / qm.w) * zoneW;
    const originT = zoneT - (qm.oy / qm.h) * zoneH;
    const pad = (n: number) => String(n).padStart(2, "0");
    const out: { id: string; url: string; left: number; top: number; width: number; height: number }[] = [];
    const R = quadrant === "full" ? 2 : 1;
    for (let dr = -R; dr <= R; dr++) {
      for (let dc = -R; dc <= R; dc++) {
        const c = c0 + dc;
        const r = r0 + dr;
        if (c < 0 || r < 0) continue;
        const id = `${side}-c${pad(c)}-r${pad(r)}`;
        out.push({
          id,
          url: tileMap[id]?.imgUrl || `/assets/rendered_tiles/${side}/${id}_tab.jpg`,
          // 좌현 판은 좌우 반전해서 보여 주므로 선수 쪽(c+1)이 왼쪽에 온다
          left: originL + (side === "P" ? -dc : dc) * tileW,
          top: originT + dr * tileH,
          width: tileW,
          height: tileH,
        });
      }
    }
    return out;
  }, [tileId, customSurfaceUrl, quadrant, stageGeo, tileMap]);

  useEffect(() => {
    let alive = true;
    for (const t of neighborTiles) {
      if (neighborUrls[t.url]) continue;
      void retouchedTileUrl(t.url).then((u) => {
        if (alive) setNeighborUrls((prev) => (prev[t.url] ? prev : { ...prev, [t.url]: u }));
      });
    }
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [neighborTiles]);

  const rawBg =
    customSurfaceUrl ||
    tileMap[tileId]?.imgUrl ||
    `/assets/rendered_tiles/P/${tileId}_tab.jpg`;
  // 판 이미지의 또렷한 원형 연삭 자국을 손본 주소 (준비되기 전에는 원본을 그대로 보여 준다)
  const resolvedBg = retouched?.from === rawBg ? retouched.url : rawBg;
  useEffect(() => {
    let alive = true;
    void retouchedTileUrl(rawBg).then((url) => {
      if (alive && url !== rawBg) setRetouched({ from: rawBg, url });
    });
    return () => {
      alive = false;
    };
  }, [rawBg]);
  const activeToolMeta =
    END_EFFECTOR_CATALOG.find((t) => t.id === activeToolId) ?? END_EFFECTOR_CATALOG[0];
  const solar = computeSolarLighting(timeHour, shipSide);

  return (
    // data-work-area / data-tool: 태블릿이 보여 주는 작업 영역·공구. 시뮬레이터와 같아야 한다 (workArea.e2e.mjs)
    <div className={`tablet-viewport ${isEmbed ? "embed" : ""}`} data-work-area={`${tileId}/${quadrant}`} data-tool={activeToolId}>
      <div className={`tablet-stage ${isEmbed ? "embed" : ""} ${rot180 ? "rot180" : ""}`}>
        {/* 위쪽 제어바 없음: 실물 Kamvas에는 팔이 누르는 화면(작업판·공구 칸·검사 장비 칸)만 띄운다.
            칸·초기화·연결은 대시보드가 맡고, 뒤집기는 주소 ?rot=180, 전체화면은 F11 */}
        {/* 둘레 셀: 지금 셀(예: P-c25-r03) 주변 판을 같은 축척으로 흐릿하게 이어 붙인다.
            c+1 = 오른쪽(좌현은 판을 좌우 반전하므로 왼쪽), r+1 = 아래.
            2× 구역 보기에서는 같은 셀의 나머지 부분도 둘레에 보인다 */}
        {neighborTiles.length > 0 && (
          <div className="tablet-neighbor-layer" aria-hidden>
            {neighborTiles.filter((t) => neighborUrls[t.url]).map((t) => (
              <img
                key={t.id}
                src={neighborUrls[t.url]}
                alt=""
                draggable={false}
                onError={(e) => {
                  e.currentTarget.style.display = "none";
                }}
                style={{
                  left: `${t.left}%`,
                  top: `${t.top}%`,
                  width: `${t.width}%`,
                  height: `${t.height}%`,
                }}
              />
            ))}
          </div>
        )}

        {/* 300 x 200 mm Rendered Hull Plate + Interactive Physical Surface Work Canvas */}
        <div
          ref={workZoneRef}
          className="tablet-work-zone"
          style={{
            left: `${((stageGeo.ox + AREA.x) / stageGeo.scrW) * 100}%`,
            top: `${((stageGeo.oy + AREA.y) / stageGeo.scrH) * 100}%`,
            width: `${(AREA.w / stageGeo.scrW) * 100}%`,
            height: `${(AREA.h / stageGeo.scrH) * 100}%`,
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          <div className="tablet-lit-layer" style={{ filter: solar.filter, visibility: showPlateFrame ? "hidden" : undefined }}>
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
          {/* EXECUTION CELL과 같은 그림: 3D 판에 입힌 그림을 그대로 (햇빛 색도 3D 쪽 그림을 따름) */}
          {showPlateFrame ? (
            <img src={plateFrame!.url} alt="" className="tablet-mirror-img" draggable={false} data-plate-area={`${plateFrame!.tileId}/${plateFrame!.quadrant}`} data-plate-from={plateFrame!.from ?? ""} />
          ) : (
            <div className="tablet-sun-tint" style={{ background: solar.tintColor }} />
          )}
          {/* 대시보드에 끼운 화면에서는 오른쪽 "현재 선박 작업 위치" 카드에 같은 표시가 있다 */}
          {quadrant !== "full" && !isEmbed && (
            <span className="tablet-quad-badge">{workCellId(tileId, quadrant)} (2×)</span>
          )}
          {plateFrame && plateFrameStale && (
            <span className="tablet-frame-stale-badge">3D 판 그림이 안 옴 → 태블릿 그림</span>
          )}
          {estopActive && (
            <div className="tablet-estop-badge">
              E-STOP 비상정지 작동 중
            </div>
          )}
          {/* 작업 경로: 지나간 구간은 흐리게, 지금 구간은 진하게, 남은 구간은 점선 (지금 보는 구역 기준) */}
          {/* 3D 판 그림(plateFrame)에는 경로가 없으므로 그 위에도 그린다 */}
          {pathOverlay && (() => {
            const segs = pathOverlay.segs.filter((s) => !s.done); // 끝난 구간은 지움
            const qm = QUADRANT_META[quadrant];
            const X = (x: number) => ((x - qm.ox) / qm.w) * 100;
            const Y = (y: number) => ((y - qm.oy) / qm.h) * 100;
            return (
              <>
                <svg className="tablet-path-svg" viewBox="0 0 100 100" preserveAspectRatio="none">
                  {/* 작업 경계: 지금 단계가 자국을 남기는 영역 (주황 점선) */}
                  {pathOverlay.bounds?.map((b, i) => {
                    // 경계가 화면 가장자리와 겹치면 선이 잘려 안 보이므로 화면 안쪽으로 살짝 당겨 그린다
                    const E = 0.6;
                    const x0 = Math.max(E, X(b[0])), y0 = Math.max(E, Y(b[1]));
                    const x1 = Math.min(100 - E, X(b[2])), y1 = Math.min(100 - E, Y(b[3]));
                    if (x1 <= x0 || y1 <= y0) return null;
                    return (
                    <rect
                      key={`bd${i}`}
                      x={x0}
                      y={y0}
                      width={x1 - x0}
                      height={y1 - y0}
                      fill="rgba(245, 158, 11, 0.06)"
                      stroke="rgba(245, 158, 11, 0.95)"
                      strokeWidth={2}
                      strokeDasharray="6 4"
                      vectorEffect="non-scaling-stroke"
                    />
                    );
                  })}
                  {/* 팔이 펜을 들고 옮겨 가는 구간 (앞 작업 끝 → 다음 작업 시작): 옅은 선 */}
                  {segs.slice(1).map((sg, i) => {
                    const [ax, ay] = segs[i].pts[segs[i].pts.length - 1];
                    const [bx, by] = sg.pts[0];
                    return <line key={`tv${i}`} className="travel" x1={X(ax)} y1={Y(ay)} x2={X(bx)} y2={Y(by)} vectorEffect="non-scaling-stroke" />;
                  })}
                  {segs.map((sg, i) => {
                    const cls = sg.current ? "cur" : sg.done ? "done" : "todo";
                    if (sg.kind === "point" || sg.pts.length < 2) {
                      return sg.pts.map(([x, y], j) => (
                        <ellipse key={`p${i}-${j}`} className={`pt ${cls}`} cx={X(x)} cy={Y(y)} rx={0.9 * qm.scale / 2 + 0.45} ry={(0.9 * qm.scale / 2 + 0.45) * 1.5} />
                      ));
                    }
                    return (
                      <polyline
                        key={`l${i}`}
                        className={cls}
                        points={sg.pts.map(([x, y]) => `${X(x)},${Y(y)}`).join(" ")}
                        vectorEffect="non-scaling-stroke"
                      />
                    );
                  })}
                </svg>
                <span className="tablet-path-tag">경로 · {pathOverlay.label}</span>
              </>
            );
          })()}
          {/* 라벨 표시: 결함 바운딩 박스 (지금 보는 구역에 걸치는 것만) */}
          {/* 시뮬 작업 라벨은 3D 판 그림에 이미 들어 있어 대시보드가 null 을 보낸다. 실물 실행(수퍼바이저 탐지)일 때만 여기 온다 */}
          {labelBoxes && (() => {
            const tagged = pickLabelTagIndices(labelBoxes);
            return labelBoxes.map((b, i) => {
            if (b.removed) return null; // 작업이 끝난 결함은 지움
            const qm = QUADRANT_META[quadrant];
            const l = ((b.box[0] - qm.ox) / qm.w) * 100, t = ((b.box[1] - qm.oy) / qm.h) * 100;
            const r = ((b.box[2] - qm.ox) / qm.w) * 100, bt = ((b.box[3] - qm.oy) / qm.h) * 100;
            if (r < 0 || l > 100 || bt < 0 || t > 100 || r <= l || bt <= t) return null;
            const meta = LABEL_CLASS_META[b.cls];
            const col = meta?.color ?? "#fbbf24";
            const cl = Math.max(0, l), ct = Math.max(0, t);
            return (
              <div
                key={`lbl-${i}`}
                className={`tablet-label-box ${b.removed ? "removed" : ""}`}
                style={{ left: `${cl}%`, top: `${ct}%`, width: `${Math.min(100, r) - cl}%`, height: `${Math.min(100, bt) - ct}%`, borderColor: col, background: `${col}1f` }}
              >
                {b.cls !== "spatter" && tagged.has(i) && (
                  <span className="tablet-label-tag" style={{ color: col }}>
                    {meta?.ko ?? b.cls}
                    {b.source ? ` · ${b.source}` : ""}
                    {b.removed ? " ✓" : ""}
                  </span>
                )}
              </div>
            );
            });
          })()}
          <canvas ref={sparkCanvasRef} className="tablet-spark-canvas" />
          {cursorMm && TOOL_TILT_DEG[activeToolId] ? (
            <GrinderCursor
              at={cursorMm}
              lean={cursorLean ?? grindLeanDir(cursorMm[0], cursorMm[1], cursorMm[0], cursorMm[1])}
              scale={QUADRANT_META[quadrant].scale}
              contact={cursorContact}
            />
          ) : cursorMm && activeToolId === "03_power_wire_brush" ? (
            <WireBrushCursor at={cursorMm} scale={QUADRANT_META[quadrant].scale} contact={cursorContact} />
          ) : cursorMm && activeToolId === "01_needle_scaler" ? (
            <NeedleCursor at={cursorMm} scale={QUADRANT_META[quadrant].scale} contact={cursorContact} />
          ) : cursorMm && FOOTPRINTS[activeToolId] ? (
            <FootprintCursor
              at={cursorMm}
              fp={FOOTPRINTS[activeToolId]}
              dir={cursorDir}
              scale={QUADRANT_META[quadrant].scale}
              contact={cursorContact}
            />
          ) : cursorMm ? (
            <div
              className={`tablet-reticle ${cursorContact ? "contact" : ""}`}
              style={{
                left: `${(cursorMm[0] / KV_WORK_W) * 100}%`,
                top: `${(cursorMm[1] / KV_WORK_H) * 100}%`,
              }}
            />
          ) : null}

        </div>

        {/* 좌우 수납 패널: 칸 자리는 실물 좌표(세로 2~150 mm)라 작업면보다 짧다.
            패널 틀을 작업면 높이(0~200 mm)에 맞춰 위아래 선이 나란히 보이게 한다 */}
        <div className="tablet-rack-panel" style={slotStyle([-88, 0, -12, 200], stageGeo)}>
          <span>INSPECTION</span>
        </div>
        <div className="tablet-rack-panel" style={slotStyle([312, 0, 388, 200], stageGeo)}>
          <span>TOOL RACK</span>
        </div>
        {/* 공구 8칸(오른쪽, bx 312..388, by 2..150 mm) + 검사 장비·펜(왼쪽, 뒤집은 자리) */}
        {TOOL_RACK_SLOTS.map((slot) => {
          if (slot.toolId === INSPECTOR_TOOL_ID) return null; // 실제 칸이 없는 자리표시
          // 왼쪽: 같은 자리를 작업판 가운데 기준으로 뒤집은 칸. 검사 장비 6종 + 빈 칸 2개
          const [x0, y0, x1, y1] = slot.range;
          const mirrored: [number, number, number, number] = [KV_WORK_W - x1, y0, KV_WORK_W - x0, y1];
          const insp = REVOLVER_SLOTS[slot.slotNo - 1];
          const inspActive = insp && activeToolId === INSPECTOR_TOOL_ID && activeInsp === insp.id;
          return insp ? (
            <button
              key={`insp-${insp.id}`}
              type="button"
              className={`tablet-slot-btn ${inspActive ? "active" : ""}`}
              style={slotStyle(mirrored, stageGeo)}
              disabled={estopActive}
              onClick={() => handleSelectInsp(insp.id)}
              title={`${insp.id} · ${insp.name_ko} (${insp.contact ? "접촉" : "비접촉"})`}
            >
              <span className="slot-num">{insp.id}</span>
              <span className="slot-name">{PAD_LABELS[insp.id] ?? INSP_SHORT_NAMES[insp.id]}</span>
              <span className="slot-led" />
            </button>
          ) : slot.slotNo === 7 ? (
            // 빈 칸 하나는 펜 모사(공구를 물지 않은 상태) 버튼으로 쓴다
            <button
              key="pen-slot"
              type="button"
              className={`tablet-slot-btn ${activeToolId === "pen_v41" ? "active" : ""}`}
              style={slotStyle(mirrored, stageGeo)}
              disabled={estopActive}
              onClick={() => handleSelectTool("pen_v41")}
              title="공구 없이 태블릿 펜 모사로 전환"
            >
              <span className="slot-num">PEN</span>
              <span className="slot-name">{PAD_LABELS.pen_v41}</span>
            </button>
          ) : (
            <div key={`insp-empty-${slot.slotNo}`} className="tablet-slot-btn empty-slot" style={slotStyle(mirrored, stageGeo)} />
          );
        })}
        {TOOL_RACK_SLOTS.map((slot) => {
          const meta = END_EFFECTOR_CATALOG.find((t) => t.id === slot.toolId);
          const active = activeToolId === slot.toolId;
          if (slot.toolId === INSPECTOR_TOOL_ID) return null; // 실제 칸이 없는 자리표시 (검사 장비는 왼쪽 버튼)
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
              <span className="slot-name">{PAD_LABELS[slot.toolId] ?? SHORT_TOOL_NAMES[slot.toolId] ?? slot.toolId}</span>
              <span className="slot-led" />
            </button>
          );
        })}

        {/* 실물 연결. 대시보드에 끼운 화면(embed)에서는 끈다 (같은 획이 두 번 들어간다) */}
        {!isEmbed && (
          <RobotLink
            geo={stageGeo}
            hidRef={hidRef}
            onPen={handleHidPen}
            onPenUp={handleHidUp}
            onClear={() => clearWorkCanvas(true)}
            onTool={(t) => handleSelectTool(normalizeToolId(t) ?? activeToolRef.current)}
          />
        )}

        {!isEmbed && (
          <footer className="tablet-foot">
            <span>
              작업 단위 <strong>{workCellId(tileId, quadrant)}</strong> · 작업영역 {AREA.w}×{AREA.h} mm ·{" "}
              {cursorMm ? `${cursorMm[0].toFixed(1)}, ${cursorMm[1].toFixed(1)} mm` : "대기"}
            </span>
            <span>
              장착 공구: <strong>{activeToolMeta.name_ko}</strong> ({activeToolMeta.process}) · 마지막 획 공구: <strong>{toolTrace || "-"}</strong>
            </span>
          </footer>
        )}
      </div>
    </div>
  );
}
