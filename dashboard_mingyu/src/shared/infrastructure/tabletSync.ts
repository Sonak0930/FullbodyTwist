import type { DataSourceMode } from "../domain/types";
import type { RevolverSlotId } from "../../features/robot/domain/types";

export const TABLET_SYNC_CHANNEL = "hull-ai-tablet-sync";

export type SyncPeerSource = "dashboard" | "tablet";

// 작업 칸 · 사분면 정의는 공유 커널(src/shared/domain/workCell.ts)로 옮김. 예전 import 경로용 재수출
export * from "../domain/workCell";
import type { WorkQuadrant } from "../domain/workCell";

/** 라벨(결함 바운딩 박스) 표시용: 종류별 한글 이름과 색 */
export const LABEL_CLASS_META: Record<string, { ko: string; color: string }> = {
  oil: { ko: "기름(탈지)", color: "#e879f9" },
  slag: { ko: "슬래그", color: "#fb923c" },
  spatter: { ko: "스패터", color: "#fbbf24" },
  excess_weld: { ko: "덧살", color: "#f87171" },
  lug_mark: { ko: "러그 자국", color: "#facc15" },
  marking: { ko: "마킹", color: "#22d3ee" },
  white_rust: { ko: "백청", color: "#a3e635" },
  no_work: { ko: "작업 금지", color: "#94a3b8" },
};

/** 화면에 그릴 라벨 상자 하나 (판 mm, 전체 판 기준) */
export interface LabelBox {
  cls: string;
  box: [number, number, number, number];
  removed: boolean;
  source?: string;
}

/** 니들에 맞아 떨어져 나가는 조각(판 mm) */
export interface DefectChip {
  xMm: number;
  yMm: number;
  cls: string;
  count: number;
}

export type TabletSyncMessage =
  | { type: "state_request"; source: SyncPeerSource }
  | {
      type: "scene_state";
      source: SyncPeerSource;
      tileId?: string;
      surfaceUrl?: string;
      workSnapshotUrl?: string;
      quadrant?: WorkQuadrant;
      timeHour?: number;
      shipSide?: "P" | "S";
      toolId?: string;
      wsUrl?: string;
      fastapiUrl?: string;
      dataSource?: DataSourceMode;
    }
  | {
      type: "work_stroke";
      source: SyncPeerSource;
      toolId: string;
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      contact: boolean;
      quadrant?: WorkQuadrant;
      /** 누르는 힘 0~1 (펜 압력). 없으면 기본값 */
      pressure?: number;
    }
  /** insp: 검사기일 때 고른 검사 장비 (CAM-2, INS-4 등) */
  | { type: "tool_change"; source: SyncPeerSource; toolId: string; insp?: RevolverSlotId }
  | { type: "quadrant_change"; source: SyncPeerSource; quadrant: WorkQuadrant }
  | { type: "time_change"; source: SyncPeerSource; timeHour: number; shipSide?: "P" | "S" }
  | { type: "work_snapshot"; source: SyncPeerSource; tileId: string; dataUrl: string; dustUrl?: string }
  /** EXECUTION CELL 3D 판에 보이는 그림 그대로 (보이는 구역 한 장, JPEG). 태블릿은 받으면 자기 그림 대신 이걸 띄운다 */
  | { type: "plate_frame"; source: SyncPeerSource; tileId: string; quadrant: WorkQuadrant; dataUrl: string }
  | { type: "clear_work"; source: SyncPeerSource }
  /** 니들에 맞아 떨어져 나가는 슬래그·스패터 조각 (판 mm) */
  | { type: "defect_chips"; source: SyncPeerSource; chips: DefectChip[] }
  | { type: "estop"; source: SyncPeerSource; active: boolean }
  /** 라벨 표시: 그릴 상자 목록 (null이면 끔) */
  | { type: "label_overlay"; source: SyncPeerSource; boxes: LabelBox[] | null }
  /** 작업 경로 표시: 지금 단계(작업 전이면 첫 단계)에서 공구가 지나갈 길 (null이면 끔) */
  | { type: "path_overlay"; source: SyncPeerSource; path: PathOverlay | null };

/** 작업 경로 (판 mm). done = 이미 지나간 구간, current = 지금 지나는 구간 */
export interface PathOverlay {
  label: string;
  segs: { kind: "point" | "line" | "area"; pts: [number, number][]; done: boolean; current: boolean }[];
  /** 지금 단계가 작업하는 영역의 경계 (판 mm 사각형들). 공구 자국은 이 안에만 남는다 */
  bounds?: [number, number, number, number][];
}

export interface SolarLighting {
  elevationDeg: number;
  brightness: number;
  filter: string;
  tintColor: string;
  plateRgb: [number, number, number];
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/**
 * Dec 7 Geoje (34.9°N, dec -22.6°) solar model shared by 3D KCS, 3D SO-101, and 2D tablet UI.
 */
export function computeSolarLighting(hour: number, side: "P" | "S" = "P"): SolarLighting {
  const lat = (34.9 * Math.PI) / 180;
  const dec = (-22.6 * Math.PI) / 180;
  const H = ((hour - 12) * 15 * Math.PI) / 180;
  const el = Math.asin(
    Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(H)
  );
  const elDeg = (el * 180) / Math.PI;

  const day = clamp01((elDeg + 6) / 34);
  const golden = clamp01(1 - Math.abs(elDeg - 3) / 10);
  const night = clamp01((-elDeg - 3) / 14);
  const sideMul = side === "P" ? 0.93 : 1.06;

  const brightness = Math.max(0.32, Math.min(1.12, (0.34 + 0.71 * day) * sideMul));
  const contrast = 0.96 + 0.10 * day - 0.04 * night;
  const saturate = 1.0 + 0.16 * golden - 0.22 * night;

  let tintColor = "rgba(0, 0, 0, 0)";
  if (night > 0.08) {
    tintColor = `rgba(10, 20, 44, ${(night * 0.42).toFixed(3)})`;
  } else if (golden > 0.06) {
    tintColor = `rgba(245, 126, 46, ${(golden * 0.16).toFixed(3)})`;
  }

  const r = Math.max(0.42, Math.min(1.06, (0.44 + 0.58 * day + 0.08 * golden) * sideMul));
  const g = Math.max(0.44, Math.min(1.05, (0.45 + 0.57 * day - 0.03 * golden) * sideMul));
  const b = Math.max(0.46, Math.min(1.06, (0.50 + 0.52 * day - 0.18 * golden) * sideMul));

  return {
    elevationDeg: Math.round(elDeg),
    brightness,
    filter: `brightness(${brightness.toFixed(3)}) contrast(${contrast.toFixed(3)}) saturate(${saturate.toFixed(3)})`,
    tintColor,
    plateRgb: [r, g, b],
  };
}

export interface TabletSyncBus {
  post: (msg: TabletSyncMessage) => void;
  close: () => void;
}

/**
 * 짝 번호: 같은 브라우저에 대시보드 창(탭)이 둘 이상 열려 있으면 BroadcastChannel이 모든 창에 퍼져서,
 * 내장 태블릿이 두 대시보드의 판 상태를 번갈아 받아 화면이 깜빡였다.
 * 대시보드 창마다 번호를 하나 만들고 내장 태블릿 주소(?peer=)로 넘겨, 서로 짝인 창끼리만 주고받는다.
 * 번호가 없는 쪽(따로 연 태블릿 화면)은 예전처럼 아무하고나 주고받는다.
 */
export const DASHBOARD_PEER_ID: string = Math.random().toString(36).slice(2, 10);

export function createTabletSyncBus(
  selfSource: SyncPeerSource,
  onMessage: (msg: TabletSyncMessage) => void,
  peerId?: string
): TabletSyncBus {
  if (typeof BroadcastChannel === "undefined") {
    return {
      post: () => {},
      close: () => {},
    };
  }

  const ch = new BroadcastChannel(TABLET_SYNC_CHANNEL);
  ch.onmessage = (evt: MessageEvent) => {
    const data = evt.data as TabletSyncMessage | null;
    if (!data || typeof data !== "object") return;
    if (data.source === selfSource) return;
    const from = (data as { peer?: string }).peer;
    if (peerId && from && from !== peerId) return; // 다른 대시보드 창의 짝
    onMessage(data);
  };

  return {
    post: (msg) => {
      try {
        ch.postMessage(peerId ? { ...msg, peer: peerId } : msg);
      } catch {
        // Ignore channel post errors when tab is closing
      }
    },
    close: () => {
      try {
        ch.close();
      } catch {
        // Ignore close errors
      }
    },
  };
}
