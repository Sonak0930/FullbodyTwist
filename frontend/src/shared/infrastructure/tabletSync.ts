/// <reference types="vite/client" />
import type { DataSourceMode } from "../domain/types";
import type { RevolverSlotId } from "../../features/robot/domain/types";

export const TABLET_SYNC_CHANNEL = "hull-ai-tablet-sync";

export type SyncPeerSource = "dashboard" | "tablet";

// 작업 칸 · 사분면 정의는 공유 커널(src/shared/domain/workCell.ts)로 옮김. 예전 import 경로용 재수출
export * from "../domain/workCell";
import type { WorkQuadrant } from "../domain/workCell";

/** 라벨(결함 바운딩 박스) 표시용: 종류별 한글 이름과 색 */
export const LABEL_CLASS_META: Record<string, { ko: string; color: string }> = {
  oil: { ko: "유분(탈지)", color: "#e879f9" },
  slag: { ko: "슬래그", color: "#fb923c" },
  spatter: { ko: "스패터", color: "#fbbf24" },
  excess_weld: { ko: "덧살", color: "#f87171" },
  lug_mark: { ko: "러그 자국", color: "#facc15" },
  marking: { ko: "마킹", color: "#22d3ee" },
  white_rust: { ko: "백청", color: "#a3e635" },
  no_work: { ko: "작업 금지", color: "#94a3b8" },
};

/**
 * 이름표를 붙일 상자 고르기: 같은 종류 상자가 서로 붙어 있거나 gapMm 안으로 가까우면 한 무리로 보고,
 * 무리마다 맨 위(같으면 왼쪽) 상자 하나에만 이름을 쓴다. 반환값 = 이름을 쓸 상자 번호.
 * (용접선을 따라 줄줄이 붙은 슬래그에 이름이 수십 개 겹쳐 뜨지 않게)
 */
export function pickLabelTagIndices(
  boxes: Array<{ cls: string; box: [number, number, number, number] }>,
  gapMm = 4
): Set<number> {
  const n = boxes.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < n; i++) {
    const a = boxes[i];
    for (let j = i + 1; j < n; j++) {
      const b = boxes[j];
      if (a.cls !== b.cls) continue;
      const dx = Math.max(0, Math.max(a.box[0], b.box[0]) - Math.min(a.box[2], b.box[2]));
      const dy = Math.max(0, Math.max(a.box[1], b.box[1]) - Math.min(a.box[3], b.box[3]));
      if (dx <= gapMm && dy <= gapMm) parent[find(i)] = find(j);
    }
  }
  const best = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const r = find(i), k = best.get(r);
    if (k === undefined || boxes[i].box[1] < boxes[k].box[1] || (boxes[i].box[1] === boxes[k].box[1] && boxes[i].box[0] < boxes[k].box[0])) best.set(r, i);
  }
  return new Set(best.values());
}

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
      /** 그은 태블릿 창 id 와 그 창의 획 번호 (작업층 덮어쓰기 맞춤, R34) */
      tabletId?: string;
      seq?: number;
    }
  /** insp: 검사기일 때 고른 검사 장비 (CAM-2, INS-4 등) */
  | { type: "tool_change"; source: SyncPeerSource; toolId: string; insp?: RevolverSlotId }
  | { type: "quadrant_change"; source: SyncPeerSource; quadrant: WorkQuadrant }
  | { type: "time_change"; source: SyncPeerSource; timeHour: number; shipSide?: "P" | "S" }
  /** applied: 이 작업층에 칠해 넣은 태블릿별 마지막 획 번호 (태블릿은 그 뒤 자기 획을 다시 칠함) */
  | { type: "work_snapshot"; source: SyncPeerSource; tileId: string; dataUrl: string; dustUrl?: string; applied?: Record<string, number> }
  /** EXECUTION CELL 3D 판에 보이는 그림 그대로 (보이는 구역 한 장, JPEG). 태블릿은 받으면 자기 그림 대신 이걸 띄운다 */
  /** live: 이 대시보드 창이 실물 실행 중 (여러 창이면 태블릿은 이 창 그림을 먼저 띄움, R39) */
  | { type: "plate_frame"; source: SyncPeerSource; tileId: string; quadrant: WorkQuadrant; dataUrl: string; live?: boolean }
  | { type: "clear_work"; source: SyncPeerSource }
  /** 대시보드가 다시 보이거나 새로 열리거나 실물 실행이 끝났을 때: 태블릿 작업을 따라잡으려고 묻는다 (applied: 태블릿별 칠한 마지막 획 번호, R37) */
  | { type: "work_request"; source: SyncPeerSource; tileId: string; applied: Record<string, number> }
  /** 태블릿 작업층 전체 (대시보드가 이 태블릿을 모를 때 = 새로 열린 대시보드). seq: 이 그림에 들어간 마지막 획 번호 */
  | { type: "tablet_work"; source: SyncPeerSource; tileId: string; tabletId: string; seq: number; dataUrl: string }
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
/** 공구가 바뀐 일·획이 선택과 다른 공구로 그려진 일을 서버 로그(backend/supervisor/nodes/control/calib_data/runs_real/tool_trace.log)에 남긴다. 어긋남을 나중에 따라가려는 용도 */
const lastTrace: Record<string, number> = {};
export function traceTool(who: string, line: string): void {
  const key = `${who}|${line}`;
  const now = Date.now();
  if (now - (lastTrace[key] ?? 0) < 1000) return;
  lastTrace[key] = now;
  void fetch("/tablet-log", { method: "POST", body: `${who} ${line}` }).catch(() => {});
}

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

  // Kamvas 태블릿 창은 다른 크롬 프로필이라 BroadcastChannel 이 안 닿는다 → 같은 메시지를 개발 서버(/tablet-relay)로도
  // 주고받는다. 같은 프로필 창은 두 길로 다 오므로 번호(_id)로 한 번만 처리한다.
  type Wire = TabletSyncMessage & { _id?: string; _from?: string; _src?: string };
  const me = Math.random().toString(36).slice(2);
  const seen = new Set<string>();
  let count = 0;
  let closed = false;
  const touched = new Set<string>(); // 이 창이 직접 보내거나 받은 메시지 종류: 서버가 보관한 옛 상태가 늦게 와서 덮어쓰지 않게
  const receive = (data: Wire | null) => {
    if (!data || typeof data !== "object" || data._from === me) return;
    touched.add(data.type);
    if (data._id) {
      if (seen.has(data._id)) return;
      seen.add(data._id);
      if (seen.size > 2000) seen.delete(seen.values().next().value as string);
    }
    if (data.source === selfSource) return;
    const from = (data as { peer?: string }).peer;
    if (peerId && from && from !== peerId) return; // 다른 대시보드 창의 짝
    onMessage(data);
  };
  const ch = new BroadcastChannel(TABLET_SYNC_CHANNEL);
  ch.onmessage = (evt: MessageEvent) => receive(evt.data as Wire | null);

  let since = -1;
  let first = true;
  // 처음 한 번은 서버가 보관한 '지금 상태'. 그 사이 이 창에 더 새로운 같은 종류가 이미 왔으면 버린다
  const take = (d: { n: number; msgs: Wire[] }) => {
    const wasFirst = first;
    first = false;
    since = Math.max(since, d.n);
    if (!closed) d.msgs.forEach((m) => { if (!(wasFirst && touched.has(m.type))) receive(m); });
  };
  // 개발 서버 웹소켓이 있으면 그것으로 (HTTP 연결 6개 제한과 따로 가서 큰 그림 올리기·로봇 상태 조회에 밀리지 않음, R34).
  // 없으면(빌드된 화면 등) 예전처럼 HTTP 로 0.25초마다 묻는다
  const hot = import.meta.hot;
  if (hot) {
    hot.on("tablet:relay-batch", (d: { n: number; msgs: Wire[] }) => take(d));
    hot.on("tablet:relay", (item: { n: number; msg: Wire }) => {
      if (closed || first || item.n <= since) return; // 첫 상태를 받기 전에 온 것은 첫 상태에 들어 있음
      since = item.n;
      receive(item.msg);
    });
    hot.send("tablet:relay-hello", { since: -1 });
    // 서버가 다시 켜지면 Vite 가 화면을 새로 읽는다 (그때 다시 hello)
  } else {
    const poll = async () => {
      if (closed) return;
      try {
        const r = await fetch(`/tablet-relay?since=${since}`);
        if (r.status === 404) return; // 중계 없는 서버 (빌드된 화면)
        take((await r.json()) as { n: number; msgs: Wire[] });
      } catch {
        // 서버가 잠깐 꺼짐: 다음에 다시
      }
      window.setTimeout(poll, 250);
    };
    void poll();
  }
  let sending = Promise.resolve(); // 보낸 순서를 지킨다 (지우기 → 새 그림)

  return {
    post: (msg) => {
      // Kamvas 태블릿 창은 다른 크롬 프로필이라 BroadcastChannel 이 안 닿는다: 지우기는 로봇 연결 서버(8770)로도 보낸다 (RobotLink 가 읽음)
      if (msg.type === "clear_work" && msg.source === "dashboard") {
        void fetch("/api/robot/tab_set", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ clear: Date.now() / 1000 }),
        }).catch(() => {});
      }
      touched.add(msg.type);
      // _src: 보낸 창의 짝 번호 (대시보드 창 구분용, 거르기에는 안 씀: 태블릿이 여러 대시보드 중 한 창 판 그림만 띄울 때, R39)
      const wire: Wire = { ...msg, _from: me, _id: `${me}-${++count}`, ...(peerId ? { _src: peerId } : {}) };
      try {
        ch.postMessage(peerId ? { ...wire, peer: peerId } : wire);
      } catch {
        // Ignore channel post errors when tab is closing
      }
      if (hot) {
        hot.send("tablet:relay", wire);
        return;
      }
      sending = sending.then(() =>
        fetch("/tablet-relay", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(wire) })
          .then(() => {}, () => {})
      );
    },
    close: () => {
      closed = true;
      try {
        ch.close();
      } catch {
        // Ignore close errors
      }
    },
  };
}
