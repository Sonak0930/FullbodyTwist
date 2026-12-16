// 칸 결함을 어디서 가져올지 (탐지 방식). 2026-12-14 결정: 정답 → YOLO (기본) → YOLO (파인튜닝) 비교
//   labels         탐지: 정답            칸을 렌더할 때 같이 적은 <칸>_labels.json 그대로
//   yolo_base      탐지: YOLO (기본)     다운받은 YOLO-World 에 우리 결함 7종 이름만 알려 주고 탐지
//   yolo_finetune  탐지: YOLO (파인튜닝) 같은 YOLO-World 를 셀 라벨(결함 7종)로 학습한 가중치
// 세 가지 모두 수퍼바이저 객체 탐지 노드(backend/supervisor/nodes/detection/node.py DetectionNode)의 같은 이름 모드를 부른다
// (개발 서버 /detection-node/<칸>?mode=labels|base|finetune). 개발 서버가 없으면 정답 라벨 파일을 바로 읽는다.
// 고른 값은 localStorage 에 남기고, 바뀌면 구독한 화면이 지금 칸을 다시 읽는다.

import type { RawTileDefect } from "../application/pipeline/types";

export type DetectionSource = "labels" | "yolo_base" | "yolo_finetune";
export const DETECTION_SOURCES: DetectionSource[] = ["labels", "yolo_base", "yolo_finetune"];
/** 대시보드 선택 → 수퍼바이저 DetectionNode 모드 이름 */
export const DETECTION_MODE: Record<DetectionSource, "labels" | "base" | "finetune"> = {
  labels: "labels",
  yolo_base: "base",
  yolo_finetune: "finetune",
};
export const DETECTION_LABEL: Record<DetectionSource, string> = {
  labels: "탐지: 정답",
  yolo_base: "탐지: YOLO (기본)",
  yolo_finetune: "탐지: YOLO (파인튜닝)",
};

export interface TileLabelFile {
  tile_mm?: [number, number];
  labels?: Array<{ cls?: string; box_mm?: [number, number, number, number]; remnant?: boolean; source?: string; conf?: number }>;
  weights?: string;
}

interface DetectionSetting {
  source: DetectionSource;
}

const KEY = "onbi.detectionSource";
const listeners = new Set<(s: DetectionSetting) => void>();
let current: DetectionSetting = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<DetectionSetting> | null;
    if (v && DETECTION_SOURCES.includes(v.source as DetectionSource)) return { source: v.source as DetectionSource };
  } catch {
    /* 저장 값이 없거나 깨짐 → 기본 */
  }
  return { source: "labels" };
})();

export function getDetectionSetting(): DetectionSetting {
  return current;
}

export function setDetectionSetting(next: Partial<DetectionSetting>): void {
  current = { ...current, ...next };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* 저장 못 해도 이번 화면에서는 씀 */
  }
  listeners.forEach((f) => f(current));
}

export function subscribeDetectionSetting(f: (s: DetectionSetting) => void): () => void {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

/** 두 YOLO 가 쓰는 가중치 이름 (없으면 null): 기본 = YOLO-World, 파인튜닝 = 셀 라벨로 학습한 최신 */
export async function getDetectionWeights(): Promise<{ base: string | null; finetune: string | null }> {
  try {
    const r = await fetch("/detection-node");
    if (r.ok) return (await r.json()) as { base: string | null; finetune: string | null };
  } catch {
    /* 개발 서버가 아니면 YOLO 탐지 없음 */
  }
  return { base: null, finetune: null };
}

/** 정답 라벨 주소(…/<칸>_labels.json) → 칸 id */
export function tileIdFromLabelsUrl(url: string): string | null {
  const m = /([A-Za-z]+-c\d+-r\d+)_labels\.json/.exec(url);
  return m ? m[1] : null;
}

/** 지금 탐지 방식으로 칸 결함 파일을 읽는다. YOLO 는 처음 칸이면 몇 초 걸린다 (그 뒤로는 저장된 결과) */
export async function fetchTileLabels(labelsUrl: string, setting: DetectionSetting = current): Promise<TileLabelFile | null> {
  const tile = tileIdFromLabelsUrl(labelsUrl);
  if (tile) {
    try {
      const r = await fetch(`/detection-node/${encodeURIComponent(tile)}?mode=${DETECTION_MODE[setting.source]}`);
      if (r.ok) {
        const f = (await r.json()) as TileLabelFile;
        // YOLO 는 이름표 뒤 출처 자리에 신뢰도(모델끼리 비교용). 규칙 보정으로 찾은 것은 '규칙'
        if (setting.source !== "labels")
          for (const l of f.labels ?? []) l.source = l.conf ? `${Math.round(l.conf * 100)}%` : "규칙";
        return f;
      }
      if (setting.source !== "labels") {
        console.warn(`[${DETECTION_LABEL[setting.source]}] 탐지 실패, 결함 없음으로 둠`, tile, await r.text());
        return { labels: [] };
      }
    } catch {
      /* 개발 서버가 아님 → 정답 라벨 파일 */
    }
  }
  const r = await fetch(labelsUrl);
  return r.ok ? ((await r.json()) as TileLabelFile) : null;
}

/** 라벨 파일 → 판 mm(300×200) 결함 목록 (대시보드 칸 라벨과 같은 변환) */
export function labelFileToDefects(meta: TileLabelFile | null): RawTileDefect[] {
  const tw = meta?.tile_mm?.[0] || 2970;
  const th = meta?.tile_mm?.[1] || 2100;
  const sx = 300 / tw, sy = 200 / th;
  const out: RawTileDefect[] = [];
  for (const l of meta?.labels ?? []) {
    const b = l.box_mm;
    if (!b || b.length < 4) continue;
    out.push({
      cls: String(l.cls ?? "defect"),
      boxMm: [
        Math.round(b[0] * sx * 10) / 10,
        Math.round(b[1] * sy * 10) / 10,
        Math.round(b[2] * sx * 10) / 10,
        Math.round(b[3] * sy * 10) / 10,
      ],
      remnant: l.remnant,
      source: l.source,
    });
  }
  return out;
}

/**
 * 실제 결함 (2026-12-14): 판에 정말로 있는 결함 = 칸 정답 라벨. 탐지 방식과 상관없이 늘 이것.
 * 로봇이 아는 결함(탐지 결과)으로 판단·경로를 짜고, 공구가 지나갔을 때 무엇이 떨어지는지·칠 아래 무엇이 남는지는 이것으로 계산한다.
 */
export async function fetchTruthDefects(tileId: string): Promise<RawTileDefect[] | null> {
  if (!/^[PS]-c\d+-r\d+$/.test(tileId)) return null;
  try {
    const r = await fetch(`/assets/rendered_tiles/${tileId.split("-")[0]}/${tileId}_labels.json`);
    return r.ok ? labelFileToDefects((await r.json()) as TileLabelFile) : null;
  } catch {
    return null;
  }
}
