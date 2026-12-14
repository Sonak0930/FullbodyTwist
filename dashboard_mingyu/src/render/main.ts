/**
 * 슈퍼바이저 '작업 후 영상' 렌더 페이지.
 *
 * 슈퍼바이저(Python)가 만든 공구 경로(mm)를 대시보드와 같은 SurfaceWorkRenderer로 판 이미지에 그려 돌려준다.
 * 판 좌표는 대시보드와 같다: 300 × 200 mm, 작업 레이어 4 px/mm (1200 × 800).
 *
 * 연결: render.html?bridge=http://127.0.0.1:<포트>
 *   GET  <bridge>/job          → 204(일 없음) 또는 작업 JSON
 *   POST <bridge>/result/<id>  ← { image: JPEG data URL } 또는 { error }
 *
 * 작업 JSON
 *   { id, reset?: 이미지 data URL,   // 있으면 새 판으로 시작 (작업·분진 레이어 비움)
 *     defects?: [{ cls, boxMm: [x0, y0, x1, y1] }],   // reset과 함께: 이 결함들을 오염 저장소에 올림 (없으면 분진·염분만)
 *     strokes: [{ tool: "02_disc_grinder", pts: [[xMm, yMm], ...] }, ...] }
 *
 * 결함·분진·염분은 대시보드와 같은 오염 저장소(B안 ContamField, GPU RGBA 채널)로 떼고 뿌린다.
 */
import * as THREE from "three";
import {
  applyToolSurfaceStroke,
  extractBaseSurfaceData,
  surfaceHeightMap,
  type BaseSurfaceData,
} from "../features/surface/infrastructure/SurfaceWorkRenderer";
import { grindRimFor } from "../features/tooling/domain/toolCatalog";
import { ContamField } from "../features/surface/infrastructure/ContamField";
import {
  eraseDefectsAlongStroke,
  prepareActiveDefects,
  type ActiveDefect,
  type RawTileDefect,
} from "../features/surface/application/DefectPipeline";

const PLATE_W = 300;
const PLATE_H = 200;
const PX_PER_MM = 4;
interface Stroke {
  tool: string;
  pts: Array<[number, number]>;
  /** 이 획이 칠할 수 있는 영역(판 mm, [x0, y0, x1, y1]). 없으면 판 전체 */
  clip?: Array<[number, number, number, number]>;
  /** 누르는 힘 0~1. 없으면 기본값 */
  pressure?: number;
}

interface Job {
  id: string;
  reset?: string;
  defects?: RawTileDefect[];
  strokes?: Stroke[];
}

const work = document.createElement("canvas");
work.width = PLATE_W * PX_PER_MM;
work.height = PLATE_H * PX_PER_MM;
const dust = document.createElement("canvas");
dust.width = work.width;
dust.height = work.height;
const view = document.getElementById("view") as HTMLCanvasElement;
const statusEl = document.getElementById("status") as HTMLDivElement;

let baseImg: HTMLImageElement | null = null;
// 오염 저장소용 WebGL (화면에 붙이지 않음)
const glRenderer = new THREE.WebGLRenderer({ canvas: document.createElement("canvas"), antialias: false });
let contam: ContamField | null = null;
let defects: ActiveDefect[] = [];
const contamOut = document.createElement("canvas");
let baseSurface: BaseSurfaceData | null = null;

function setStatus(text: string) {
  statusEl.textContent = text;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("이미지를 읽지 못함"));
    img.src = url;
  });
}

async function reset(url: string, raw: RawTileDefect[] = []) {
  baseImg = await loadImage(url);
  baseSurface = extractBaseSurfaceData(baseImg, work.width, work.height);
  defects = prepareActiveDefects(raw, baseImg);
  contam?.dispose();
  contam = baseSurface ? new ContamField(glRenderer, baseSurface, defects, PX_PER_MM, url.slice(-40)) : null;
  // 디버그용: 지금 표면 높이(mm) 읽기
  (window as unknown as { __heightAt?: (xMm: number, yMm: number) => number }).__heightAt = (xMm, yMm) => {
    const hm = surfaceHeightMap(baseSurface);
    if (!hm) return NaN;
    const k = hm.width / 300;
    return hm.at(Math.round(yMm * k) * hm.width + Math.round(xMm * k));
  };
  work.getContext("2d")!.clearRect(0, 0, work.width, work.height);
  dust.getContext("2d")!.clearRect(0, 0, dust.width, dust.height);
}

/** 대시보드 파이프라인(So101Scene.startFullPipeline)과 같게 경로점 사이 선분을 그대로 쓴다.
 *  잘게 나누면 분진 안개·둥근 끝이 겹쳐 쌓여 판이 불투명하게 덮인다. */
function segments(pts: Array<[number, number]>): Array<[number, number, number, number]> {
  if (pts.length === 1) return [[pts[0][0], pts[0][1], pts[0][0], pts[0][1]]];
  const out: Array<[number, number, number, number]> = [];
  for (let i = 1; i < pts.length; i++) out.push([pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]]);
  return out;
}

function applyStrokes(strokes: Stroke[]) {
  const wctx = work.getContext("2d")!;
  const dctx = dust.getContext("2d")!;
  for (const s of strokes) {
    // 대시보드와 같이: 도장 전에는 남은 분진을 비운다
    if (s.tool === "06_pressure_fed_stripe_brush" || s.tool === "07_airless_spray_gun") {
      dctx.clearRect(0, 0, dust.width, dust.height);
      contam?.clearType("dust");
    }
    for (const [x0, y0, x1, y1] of segments(s.pts)) {
      const p = {
        toolId: s.tool, x0Mm: x0, y0Mm: y0, x1Mm: x1, y1Mm: y1, pxPerMm: PX_PER_MM,
        clipRectsMm: s.clip,
      };
      // 결함·분진·염분 = 오염 저장소 (분진은 그라인더·블라스트가 뿌리고 진공이 빨아들임)
      eraseDefectsAlongStroke(null, defects, s.tool, x0, y0, x1, y1, PX_PER_MM, contam);
      applyToolSurfaceStroke(wctx, { ...p, baseSurface, grindRim: grindRimFor(s.tool, x0, y0, x1, y1, PX_PER_MM), pressure: s.pressure, dustCtx: null });
    }
  }
}

/** 원본 해상도로 합성: 판 이미지 + 작업 레이어 + 분진 레이어 */
function composite(): string {
  if (!baseImg) throw new Error("판 이미지가 없음 (reset 먼저)");
  view.width = baseImg.naturalWidth;
  view.height = baseImg.naturalHeight;
  const ctx = view.getContext("2d")!;
  ctx.drawImage(baseImg, 0, 0);
  if (contam) {
    contam.exportTo(contamOut, "overlayNoDust");
    ctx.drawImage(contamOut, 0, 0, view.width, view.height);
  }
  ctx.drawImage(work, 0, 0, view.width, view.height);
  ctx.drawImage(dust, 0, 0, view.width, view.height);
  if (contam) {
    contam.exportTo(contamOut, "dustOnly");
    ctx.drawImage(contamOut, 0, 0, view.width, view.height);
  }
  return view.toDataURL("image/jpeg", 0.92);
}

async function run(job: Job): Promise<string> {
  if (job.reset) await reset(job.reset, job.defects ?? []);
  applyStrokes(job.strokes ?? []);
  return composite();
}

// 브라우저 콘솔에서 직접 써 볼 수 있게
(window as unknown as { supervisorRender: typeof run }).supervisorRender = run;

async function bridgeLoop(bridge: string) {
  setStatus(`슈퍼바이저 연결: ${bridge}`);
  for (;;) {
    let job: Job | null = null;
    try {
      const res = await fetch(`${bridge}/job`, { cache: "no-store" });
      if (res.status === 200) job = (await res.json()) as Job;
      else if (res.status === 410) {
        setStatus("슈퍼바이저 종료");
        return;
      }
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
      continue;
    }
    if (!job) continue;
    let body: Record<string, string>;
    try {
      body = { image: await run(job) };
      setStatus(`완료: ${job.id} (획 ${job.strokes?.length ?? 0}개)`);
    } catch (e) {
      body = { error: String(e) };
      setStatus(`오류: ${job.id} ${e}`);
    }
    await fetch(`${bridge}/result/${encodeURIComponent(job.id)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => undefined);
  }
}

const bridge = new URLSearchParams(location.search).get("bridge");
if (bridge) void bridgeLoop(bridge.replace(/\/$/, ""));
