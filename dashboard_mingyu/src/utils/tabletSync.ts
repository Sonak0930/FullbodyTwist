import type { DataSourceMode } from "../types";

export const TABLET_SYNC_CHANNEL = "hull-ai-tablet-sync";

export type SyncPeerSource = "dashboard" | "tablet";

export type WorkQuadrant = "full" | "q1" | "q2" | "q3" | "q4";

export const QUADRANT_META: Record<
  WorkQuadrant,
  { ox: number; oy: number; w: number; h: number; scale: number; label: string }
> = {
  full: { ox: 0, oy: 0, w: 300, h: 200, scale: 1, label: "전체 (1×)" },
  q1: { ox: 0, oy: 0, w: 150, h: 100, scale: 2, label: "1 좌상 (2×)" },
  q2: { ox: 150, oy: 0, w: 150, h: 100, scale: 2, label: "2 우상 (2×)" },
  q3: { ox: 0, oy: 100, w: 150, h: 100, scale: 2, label: "3 좌하 (2×)" },
  q4: { ox: 150, oy: 100, w: 150, h: 100, scale: 2, label: "4 우하 (2×)" },
};

export function tabletToPlateMm(bxMm: number, byMm: number, q: WorkQuadrant): [number, number] {
  const m = QUADRANT_META[q];
  return [m.ox + (bxMm / 300) * m.w, m.oy + (byMm / 200) * m.h];
}

export function plateToTabletMm(pxMm: number, pyMm: number, q: WorkQuadrant): [number, number] {
  const m = QUADRANT_META[q];
  return [((pxMm - m.ox) / m.w) * 300, ((pyMm - m.oy) / m.h) * 200];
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
  | { type: "tool_change"; source: SyncPeerSource; toolId: string }
  | { type: "quadrant_change"; source: SyncPeerSource; quadrant: WorkQuadrant }
  | { type: "time_change"; source: SyncPeerSource; timeHour: number; shipSide?: "P" | "S" }
  | { type: "work_snapshot"; source: SyncPeerSource; tileId: string; dataUrl: string; dustUrl?: string }
  | { type: "clear_work"; source: SyncPeerSource }
  /** 니들에 맞아 떨어져 나가는 슬래그·스패터 조각 (판 mm) */
  | { type: "defect_chips"; source: SyncPeerSource; chips: DefectChip[] }
  | { type: "estop"; source: SyncPeerSource; active: boolean };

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

export function createTabletSyncBus(
  selfSource: SyncPeerSource,
  onMessage: (msg: TabletSyncMessage) => void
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
    onMessage(data);
  };

  return {
    post: (msg) => {
      try {
        ch.postMessage(msg);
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
