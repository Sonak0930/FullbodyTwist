import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { applyDeviceSurfaceFX, applyToolSurfaceFX } from "../../tooling/infrastructure/ToolSurfaceFX";
import { ToolEffectsManager } from "../../tooling/infrastructure/ToolEffects";
import { buildIndustrialArm } from "./IndustrialArmBuilder";
import {
  buildMultiInspectorTool,
  buildOverheadSensorGantry,
  selectRevolverSlot,
  updateRevolver,
  type MultiInspectorHandles,
  type OverheadSensorHandles,
} from "../../tooling/infrastructure/InspectionRigBuilder";
import {
  resetSurfaceWork,
  surfaceHeightMap,
  takeGrindRemoved,
  applyToolSurfaceStroke,
  extractBaseSurfaceData,
  setDftHeatmap,
  clearDft,
  DFT_MIN_UM,
  DFT_MAX_UM,
  setReliefDefects,
  type BaseSurfaceData,
} from "../../surface/infrastructure/SurfaceWorkRenderer";
import { stagesToPlannedTasks, type SupervisorPlannedTask } from "../../supervisor";
import {
  LABEL_CLASS_META,
  QUADRANT_META,
  computeSolarLighting,
  plateToTabletMm,
  tabletToPlateMm,
  type LabelBox,
  type WorkQuadrant,
  pickLabelTagIndices,
} from "../../../shared/infrastructure/tabletSync";
import {
  P_C25_R03_Q3_ZONE,
  canToolRemove,
  buildFullProcessStages,
  buildDegreaseSegments,
  buildP_c25_r03_Q3YoloStages,
  eraseDefectsAlongStroke,
  applyContamSample,
  protectedDefectBoxes,
  maskBoxes,
  stampRemovalMarks,
  eraseOilDefectsInstant,
  prepareActiveDefects,
  type ActiveDefect,
  type BareSteelZoneSpec,
  setDefectHitListener,
  type DefectHit,
  type PipelineStage,
  type MotionSegment,
  type PipelineStatus,
  type RawTileDefect,
  type RectMm,
} from "../../surface/application/DefectPipeline";
import { WIPER_TOOL_ID, getWiperState } from "../../tooling/domain/wiperState";
import { buildSolventWiperTool, type WiperToolHandles } from "../../tooling/infrastructure/WiperToolBuilder";
import { buildStripeRoller, rollRoller, type RollerToolHandles } from "../../tooling/infrastructure/RollerToolBuilder";

/** T7 압력식 스트라이프 롤러 (내부 id는 예전 붓 id를 그대로 쓴다: API·태블릿·공정표가 이 id로 통한다) */
const STRIPE_ROLLER = "06_pressure_fed_stripe_brush";
const SPRAY = "07_airless_spray_gun";

/**
 * 공구별 파이프라인 재생 속도 배율. 탈지(와이퍼)는 1.0×, 나머지는 0.75× (25 % 느리게).
 * stepPipeline에서 pl.speed에 곱해 실제 작업 동작(이동·체류·점)만 느리게 한다.
 * YOLO 탐지·빈 단계(환경 확인 등) 대기에는 적용하지 않는다.
 */
function toolSpeedScale(toolId: string): number {
  return toolId === WIPER_TOOL_ID ? 1.0 : 0.75;
}

/**
 * 공구 머리(판에 닿는 부분)만 판 축척으로 줄인다. 몸통·결합부는 그대로.
 *   배율 k = 실물 반지름(판 mm) × 보기 배율 ÷ 모델 반지름(mm). 판 1 mm = 실제 9.9 mm라
 *   칸 전체 보기(1×)에서 원판·롤러·노즐이 판에 남는 자국과 같은 크기가 된다.
 * pivotZ: 머리가 몸통에 붙는 높이(공구 모델 mm). 머리는 이 점을 기준으로 줄어 몸통 쪽으로 붙는다.
 * mats: 통째로 머리인 재질. split: 이 높이(mm)보다 아래 삼각형만 머리로 떼어 내는 재질 (가드·너트·축 끝).
 * builder: 코드로 만든 부품(롤러 요크·축·커버)을 통째로 머리로.
 */
interface TipHeadSpec {
  pivotZ: number;
  modelR: number;
  plateR: number;
  mats: string[];
  split?: Record<string, number>;
  builder?: boolean;
  /** 머리 배율 하한: 판 축척대로 줄이면 너무 작아 안 보이는 공구 (그라인더 원판) */
  minScale?: number;
}
const TIP_HEADS: Record<string, TipHeadSpec> = {
  // 바늘 다발 실물 지름 ≈ 40 mm
  "01_needle_scaler": { pivotZ: -82.5, modelR: 7.9, plateR: TOOL_CONTACT_R_PLATE_MM["01_needle_scaler"], mats: ["needle_steel"] },
  // 125 mm 원판 + 가드 + 원판 고정 너트·플랜지
  "02_disc_grinder": {
    pivotZ: -84, modelR: 31, plateR: GRINDER_DISC_R_PLATE_MM, mats: ["abrasive_disc"],
    // 전체 보기에서 0.2배까지 줄어 원판이 사라져 보였다. 자국은 원판 가장자리 호(TOOL_TILT_DEG)로 따로 그리므로 원판은 커도 된다
    minScale: 0.5,
    split: { dark_anodized: -70, machined_steel: -80, copper_orange: -80 },
  },
  // 컵 와이어 브러시 실물 지름 ≈ 90 mm (컵 몸통 + 철사 + 아버 끝)
  "03_power_wire_brush": {
    pivotZ: -59.5, modelR: 20.4, plateR: TOOL_CONTACT_R_PLATE_MM["03_power_wire_brush"], mats: ["wire_steel", "safety_red"],
    split: { machined_steel: -59.5 },
  },
  // 진공 노즐 입구 ≈ 150 mm: 투명 후드 + 솔 스커트 + 안쪽 관
  "05_vacuum_air_nozzle": {
    pivotZ: -33, modelR: 24.3, plateR: TOOL_CONTACT_R_PLATE_MM["05_vacuum_air_nozzle"], mats: ["vacuum_clear", "skirt_bristle"],
    split: { dark_anodized: -38, brass: -38, machined_steel: -42 },
  },
  // 미니 롤러 커버 폭 ≈ 100 mm (반폭 = plateR). 요크·축·커버 전체
  "06_pressure_fed_stripe_brush": {
    pivotZ: -67, modelR: 17.5, plateR: TOOL_CONTACT_R_PLATE_MM["06_pressure_fed_stripe_brush"], mats: [], builder: true,
  },
};

/**
 * 공정 경로를 작업 구역(판 mm 사각형) 안으로 자른다. 선은 구역 안 구간만 남기고, 점은 안에 있는 것만.
 * 자국도 구역 밖으로 번지지 않게 clipRects를 구역과 겹친 부분으로 줄인다 (없던 단계는 구역 자체).
 */
function clipStagesToUnit(stages: PipelineStage[], r: RectMm): PipelineStage[] {
  const [rx0, ry0, rx1, ry1] = r;
  const inside = (p: [number, number]) => p[0] >= rx0 && p[0] <= rx1 && p[1] >= ry0 && p[1] <= ry1;
  // Liang–Barsky: 선분을 사각형으로 자른 [t0, t1] (없으면 null)
  const clipSeg = (a: [number, number], b: [number, number]): [[number, number], [number, number]] | null => {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    let t0 = 0, t1 = 1;
    const pq: Array<[number, number]> = [[-dx, a[0] - rx0], [dx, rx1 - a[0]], [-dy, a[1] - ry0], [dy, ry1 - a[1]]];
    for (const [p, q] of pq) {
      if (p === 0) { if (q < 0) return null; continue; }
      const t = q / p;
      if (p < 0) { if (t > t1) return null; if (t > t0) t0 = t; }
      else { if (t < t0) return null; if (t < t1) t1 = t; }
    }
    return [[a[0] + dx * t0, a[1] + dy * t0], [a[0] + dx * t1, a[1] + dy * t1]];
  };
  const clipRect = (c: RectMm): RectMm | null => {
    const q: RectMm = [Math.max(c[0], rx0), Math.max(c[1], ry0), Math.min(c[2], rx1), Math.min(c[3], ry1)];
    return q[2] > q[0] && q[3] > q[1] ? q : null;
  };
  return stages.map((st) => {
    const segments: MotionSegment[] = [];
    for (const seg of st.segments) {
      if (seg.points.length === 1) {
        if (inside(seg.points[0])) segments.push(seg);
        continue;
      }
      let cur: [number, number][] = [];
      const flush = () => {
        if (cur.length >= 2) segments.push({ ...seg, points: cur });
        cur = [];
      };
      for (let i = 0; i < seg.points.length - 1; i++) {
        const c = clipSeg(seg.points[i], seg.points[i + 1]);
        if (!c) { flush(); continue; }
        const last = cur[cur.length - 1];
        if (!last || Math.hypot(last[0] - c[0][0], last[1] - c[0][1]) > 1e-6) { flush(); cur.push(c[0]); }
        cur.push(c[1]);
        if (!inside(seg.points[i + 1])) flush();
      }
      flush();
    }
    const clipRects = st.clipRects
      ? st.clipRects.map(clipRect).filter((q): q is RectMm => q !== null)
      : [r];
    return { ...st, segments, clipRects };
  });
}

/** 비인덱스 메시에서 z(모델 mm) < cutMm 인 삼각형을 떼어 새 메시로 (같은 재질·속성). 없으면 null */
function splitMeshBelow(mesh: THREE.Mesh, cutMm: number): THREE.Mesh | null {
  let geo = mesh.geometry as THREE.BufferGeometry;
  if (geo.index) geo = geo.toNonIndexed();
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const tri = pos.count / 3;
  const cut = cutMm / 1000;
  const below: boolean[] = [];
  let nb = 0;
  for (let t = 0; t < tri; t++) {
    const cz = (pos.getZ(t * 3) + pos.getZ(t * 3 + 1) + pos.getZ(t * 3 + 2)) / 3;
    below.push(cz < cut);
    if (cz < cut) nb++;
  }
  if (nb === 0) return null;
  const make = (keep: boolean) => {
    const g = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(geo.attributes)) {
      const a = attr as THREE.BufferAttribute;
      const n = a.itemSize * 3;
      const Ctor = (a.array as Float32Array).constructor as Float32ArrayConstructor;
      const out = new Ctor((keep ? nb : tri - nb) * n);
      let o = 0;
      for (let t = 0; t < tri; t++) {
        if (below[t] !== keep) continue;
        out.set((a.array as Float32Array).subarray(t * n, t * n + n), o);
        o += n;
      }
      g.setAttribute(name, new THREE.BufferAttribute(out, a.itemSize, a.normalized));
    }
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  };
  const head = new THREE.Mesh(make(true), mesh.material);
  head.castShadow = mesh.castShadow;
  head.name = `${mesh.name || "part"}_tip`;
  if (nb === tri) return head;
  mesh.geometry = make(false);
  return head;
}
import { isMirroredTile, mirrorBoxMm, retouchedTileUrl } from "../../surface/infrastructure/retouchTile";
import {
  REVOLVER_SLOTS,
  END_EFFECTOR_CATALOG,
  TOOL_TILT_DEG,
  grindRimFor,
  grindLeanDir,
  grindSparkDir,
  TOOL_RACK_SLOTS,
  PAD_LABELS,
  detectToolSlotInCoords,
  type EndEffectorMeta,
  type ToolRackSlot,
  SPRAY_FAN,
  sprayStandoffMm,
  TOOL_CONTACT_R_PLATE_MM,
  GRINDER_DISC_R_PLATE_MM,
} from "../../tooling/domain/toolCatalog";
import type { RevolverSlotId, SceneLiveSample } from "../domain/types";
import type { DefectChip } from "../../../shared/infrastructure/tabletSync";
import { ContamField } from "../../surface/infrastructure/ContamField";
import { CONTAM_INDEX } from "../../surface/domain/Contamination";
import { findOverlaps, meshObbs } from "./CollisionCheck";
import { MOUNT_FOOT_GAP, MOUNT_PLATE_T, buildMountFixture } from "./MountFixtureBuilder";
import { DEMO_WAYPOINTS } from "./demoMotion";

export { END_EFFECTOR_CATALOG, TOOL_RACK_SLOTS };
export type { EndEffectorMeta, ToolRackSlot };

const PI = Math.PI;
const V3 = THREE.Vector3;

// URDF joint definitions from so101_new_calib.urdf (matching Claude artifact)
export const JOINT_META: Array<{
  key: string;
  label: string;
  xyz: [number, number, number];
  rpy: [number, number, number];
  min: number;
  max: number;
}> = [
  { key: "shoulder_pan", label: "J1 어깨 회전 (Pan)", xyz: [0.0388353, 0, 0.0624], rpy: [PI, 0, -PI], min: -1.91986, max: 1.91986 },
  { key: "shoulder_lift", label: "J2 어깨 들기 (Lift)", xyz: [-0.0303992, -0.0182778, -0.0542], rpy: [-1.5708, -1.5708, 0], min: -1.74533, max: 1.74533 },
  { key: "elbow_flex", label: "J3 팔꿈치 (Elbow)", xyz: [-0.11257, -0.028, 0], rpy: [0, 0, 1.5708], min: -1.69, max: 1.69 },
  { key: "wrist_flex", label: "J4 손목 굽힘 (Pitch)", xyz: [-0.1349, 0.0052, 0], rpy: [0, 0, -1.5708], min: -1.65806, max: 1.65806 },
  { key: "wrist_roll", label: "J5 손목 회전 (Roll)", xyz: [0, -0.0611, 0.0181], rpy: [1.5708, 0.0486795, PI], min: -2.74385, max: 2.84121 },
  { key: "gripper", label: "J6 그리퍼/툴 (Tool)", xyz: [0.0202, 0.0188, -0.0234], rpy: [1.5708, 0, 0], min: -0.174533, max: 1.74533 },
];

export const HOME_JOINTS = [0, -1.65, 1.55, 0.9, 0, 0];

const PAN = { x: 0.0388353, y: 0 };
/**
 * 3D 작업판 요철 (깎인 깊이·비드를 실제 높이로).
 * 판을 태블릿 위에 RELIEF_LIFT_MM 두께의 강판 시편처럼 올려, 패인 곳이 태블릿 속으로 숨지 않게 한다.
 * 화면 축척은 1:10이라 실제 깊이를 그대로 줄이면 안 보이므로 RELIEF_VIS배(장면 mm / 실제 mm)로 키운다.
 */
const RELIEF_LIFT_MM = 4;

/** 두 결함 목록이 같은가 (정답 모드: 인식 = 실제) */
function sameDefects(a: RawTileDefect[], b: RawTileDefect[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].cls !== b[i].cls) return false;
    for (let k = 0; k < 4; k++) if (Math.abs(a[i].boxMm[k] - b[i].boxMm[k]) > 0.2) return false;
  }
  return true;
}
/** 그라인더를 한 자리에 대고 있을 때 깎임을 쌓는 간격(ms) */
const DWELL_MS = 100;
const RELIEF_VIS = 1.0;
const RELIEF_SEG_X = 600;
const RELIEF_SEG_Y = 400;

/** 팔 외관: "so101" = 원래 출력물·서보 STL (민규 결정 2026-12-14), "industrial" = 건메탈 산업용 껍데기 (IndustrialArmBuilder) */
const ARM_SKIN: "industrial" | "so101" = "so101";

const TIP: [number, number, number] = [-0.0079, -0.000218, -0.0981274];

// Kamvas 22 Plus (GS2202) physical specs in meters / mm
const KV = {
  bodyW: 0.546,
  bodyD: 0.323,
  bodyH: 0.019,
  scrW: 476.64,
  scrH: 268.11,
  near: 0.0416,
  workW: 300,
  workH: 200,
};
const SCX = PAN.x + KV.near + KV.bodyD / 2;

const PEN = { x: 0.037, y: 0, nib: -0.0445 };
const PENPROF: Array<[number, number]> = [
  [0, 0.4], [1, 0.99], [2, 1.47], [3, 2.19], [4.5, 3.21], [6, 3.79], [8, 4.41],
  [10, 5.02], [12, 5.62], [14, 6.27], [16, 6.89], [18, 7.36], [20, 7.57], [22, 7.49],
  [25, 7.11], [28, 6.84], [32, 6.84], [36, 6.94], [40, 7.0], [45, 7.15], [50, 7.15],
  [60, 7.15], [72, 7.15], [85, 6.94], [95, 6.73], [110, 6.1], [125, 5.47],
  [140, 5.05], [154, 4.42], [160, 4.16], [162, 3.87], [163.7, 3.43],
];

const VIS_LINKS: Array<{
  link: string;
  part: string;
  xyz: [number, number, number];
  rpy: [number, number, number];
}> = [
  { link: "base", part: "base_motor_holder", xyz: [-0.00636, -0.0001, -0.0024], rpy: [1.5708, 0, 1.5708] },
  { link: "base", part: "base", xyz: [-0.00636, 0, -0.0024], rpy: [1.5708, 0, 1.5708] },
  { link: "base", part: "sts3215_03a", xyz: [0.02634, 0, 0.0437], rpy: [0, 0, 0] },
  { link: "base", part: "waveshare_mounting_plate", xyz: [-0.03098, -0.0002, 0.0474], rpy: [1.5708, 0, 1.5708] },
  { link: "shoulder", part: "sts3215_03a", xyz: [-0.0304, 0.00042, -0.0417], rpy: [1.5708, 1.5708, 0] },
  { link: "shoulder", part: "motor_holder_base", xyz: [-0.0676, -0.00018, 0.01585], rpy: [1.5708, -1.5708, 0] },
  { link: "shoulder", part: "rotation_pitch", xyz: [0.0122, 0.00002, 0.0464], rpy: [-1.5708, 0, 0] },
  { link: "upper_arm", part: "sts3215_03a", xyz: [-0.11257, -0.0155, 0.0187], rpy: [-PI, 0, -1.5708] },
  { link: "upper_arm", part: "upper_arm", xyz: [-0.06509, 0.012, 0.0182], rpy: [PI, 0, 0] },
  { link: "lower_arm", part: "under_arm", xyz: [-0.06485, -0.032, 0.0182], rpy: [PI, 0, 0] },
  { link: "lower_arm", part: "motor_holder_wrist", xyz: [-0.06485, -0.032, 0.018], rpy: [-PI, 0, 0] },
  { link: "lower_arm", part: "sts3215_03a", xyz: [-0.1224, 0.0052, 0.0187], rpy: [-PI, 0, -PI] },
  { link: "wrist", part: "sts3215_03a_no_horn", xyz: [0, -0.0424, 0.0306], rpy: [1.5708, 1.5708, 0] },
  { link: "wrist", part: "wrist_roll_pitch", xyz: [0, -0.028, 0.0181], rpy: [-1.5708, -1.5708, 0] },
];

const PART_FILES: Record<string, string> = {
  base_motor_holder: "base_motor_holder_so101_v1",
  base: "base_so101_v2",
  sts3215_03a: "sts3215_03a_v1",
  waveshare_mounting_plate: "waveshare_mounting_plate_so101_v2",
  motor_holder_base: "motor_holder_so101_base_v1",
  rotation_pitch: "rotation_pitch_so101_v1",
  upper_arm: "upper_arm_so101_v1",
  under_arm: "under_arm_so101_v1",
  motor_holder_wrist: "motor_holder_so101_wrist_v1",
  sts3215_03a_no_horn: "sts3215_03a_no_horn_v1",
  wrist_roll_pitch: "wrist_roll_pitch_so101_v2",
};

interface QuantizedMeshData {
  lo: [number, number, number];
  sc: [number, number, number];
  pos: string;
  idx: string;
  i32?: boolean;
}

function clampQ(val: number, idx: number): number {
  const m = JOINT_META[idx];
  return Math.min(m.max, Math.max(m.min, val));
}

function decodeBase64Bytes(str: string): Uint8Array<ArrayBuffer> {
  const bin = atob(str);
  const buf = new ArrayBuffer(bin.length);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function decodeQuantizedGeo(d: QuantizedMeshData): THREE.BufferGeometry {
  const posBytes = decodeBase64Bytes(d.pos);
  const qPos = new Uint16Array(posBytes.buffer);
  const fPos = new Float32Array(qPos.length);
  for (let i = 0; i < qPos.length; i++) {
    const axis = i % 3;
    fPos[i] = d.lo[axis] + (qPos[i] / 65535) * d.sc[axis];
  }
  const idxBytes = decodeBase64Bytes(d.idx);
  const idxArr = d.i32 ? new Uint32Array(idxBytes.buffer) : new Uint16Array(idxBytes.buffer);
  let geo: THREE.BufferGeometry = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(fPos, 3));
  geo.setIndex(new THREE.BufferAttribute(idxArr, 1));
  geo = geo.toNonIndexed();
  geo.computeVertexNormals();
  return geo;
}

function parseBinarySTL(buf: ArrayBuffer): THREE.BufferGeometry {
  const dv = new DataView(buf);
  const triCount = dv.getUint32(80, true);
  const pos = new Float32Array(triCount * 9);
  for (let i = 0; i < triCount; i++) {
    const baseOff = 84 + i * 50 + 12;
    for (let v = 0; v < 3; v++) {
      for (let j = 0; j < 3; j++) {
        pos[(i * 3 + v) * 3 + j] = dv.getFloat32(baseOff + v * 12 + j * 4, true) / 1000;
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

function solveLinear(A: number[][], b: number[]): number[] {
  const n = b.length;
  const m = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) {
      if (Math.abs(m[r][c]) > Math.abs(m[pivot][c])) pivot = r;
    }
    [m[c], m[pivot]] = [m[pivot], m[c]];
    const diag = Math.abs(m[c][c]) < 1e-10 ? 1e-10 : m[c][c];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const k = m[r][c] / diag;
      for (let c2 = c; c2 <= n; c2++) m[r][c2] -= k * m[c][c2];
    }
  }
  return m.map((r, i) => r[n] / (Math.abs(r[i]) < 1e-10 ? 1e-10 : r[i]));
}

const IK_SEEDS: number[][] = [
  [0, -1.0, 1.0, 0, 0],
  [0, -0.5, 0.8, 0.9, 1.57],
  [0, -0.5, 0.8, 0.9, -1.57],
  [0, -1.6, 0.2, 1.2, 0],
  [0, -1.0, -0.2, 1.2, 0],
  [0, -0.4, 0.5, 0, 0],
];

export type CameraPreset = "orbit" | "top" | "side" | "closeup" | "toolcloseup" | "work";
export type DebugPattern = "auto" | "stroke_lr" | "circle" | "hover_press";
export type ContactOverride = "auto" | "force_on" | "lift";

const TOOL_DEMO_PATHS: Record<string, [number, number][]> = {
  "01_needle_scaler": [
    [148, 42], [156, 62], [148, 82], [156, 102], [148, 122], [156, 142], [148, 158],
    [156, 138], [148, 118], [156, 98], [148, 78], [156, 58], [148, 42],
  ],
  "02_disc_grinder": [
    [152, 38], [152, 162], [152, 100], [248, 100], [152, 100], [152, 38],
  ],
  "03_power_wire_brush": [
    [130, 48], [174, 62], [130, 82], [174, 102], [130, 122], [174, 142], [130, 158],
    [174, 138], [130, 118], [174, 98], [130, 78], [174, 58], [130, 48],
  ],
  "04_blasting_nozzle": [
    [95, 48], [220, 48], [220, 82], [95, 82], [95, 118], [220, 118], [220, 152], [95, 152],
  ],
  "05_vacuum_air_nozzle": [
    [95, 45], [225, 45], [225, 82], [95, 82], [95, 120], [225, 120], [225, 156], [95, 156],
  ],
  "06_pressure_fed_stripe_brush": [
    [152, 38], [152, 162], [152, 100], [248, 100], [152, 100], [152, 38],
  ],
  // 플랫 팬 분무 폭 40 판mm → 줄 간격 20 mm (50 % 겹침, cos² 단면이라 겹친 두께가 고름)
  "07_airless_spray_gun": [
    [78, 40], [235, 40], [235, 60], [78, 60], [78, 80], [235, 80], [235, 100], [78, 100],
    [78, 120], [235, 120], [235, 140], [78, 140], [78, 160], [235, 160],
  ],
  "08_multi_inspector": [
    [40, 100], [260, 100], [150, 42], [150, 158], [150, 100],
  ],
};

interface EndEffectorAssetPack {
  materials: Record<string, { hex: string; roughness?: number; metalness?: number; opacity?: number }>;
  tools: Record<string, {
    id: string;
    tcp_mm: [number, number, number];
    anim: string;
    cone: string;
    spin_part: string;
    parts: Record<string, string>;
  }>;
}

const RACK_DECK_Z = KV.bodyH + 0.118;
const INSPECTOR_TOOL = "08_multi_inspector";
const WIPER = WIPER_TOOL_ID;
/**
 * 검사기(만능 검사기)의 검사 장비 6종은 각각 따로 된 공구로, 태블릿 화면 왼쪽(공구 거치대 반대편) 아래에 한 칸씩 수납한다.
 * 칸 위치(태블릿 mm)는 오른쪽 공구 칸(bx 320·360)을 작업판 가운데 기준으로 뒤집은 자리다.
 */
const INSP_SLOT_POS: Record<RevolverSlotId, [number, number]> = {
  "CAM-2": [-20, 19],
  "CAM-3": [-60, 19],
  "INS-2": [-20, 57],
  "INS-3": [-60, 57],
  "INS-4": [-20, 95],
  "INS-5": [-60, 95],
};
const inspKey = (id: RevolverSlotId) => `insp:${id}`;
/** 흐름도 노드 → 그 단계에서 쓰는 검사 장비 */
const NODE_INSP: Record<string, RevolverSlotId> = {
  b3_bead: "CAM-3",
  b4_edge: "CAM-3",
  b6_q1_blast: "INS-2",
  c1_vacuum: "INS-3",
  c2_oil_salt: "INS-4",
  e1_surface: "CAM-2",
  e2_dft: "INS-5",
  e3_defect: "CAM-2",
  e4_e5_qa: "INS-5",
};
/**
 * 공구 수납: 안 쓰는 공구는 태블릿 화면 아래(수납 공간)에 내려가 있고, 교체할 때만 그 칸에서 솟아오른다.
 * 화면 높이의 절단면(stowClip) 아래는 그리지 않아 화면에서 꺼내는 것처럼 보인다.
 */
const STOW_DROP = RACK_DECK_Z - KV.bodyH + 0.03; // 거치대 칸이 내려가는 깊이 (m)
const STOW_LIFT_SEC = 0.3; // 올라오는·내려가는 시간

export interface SceneCallbacks {
  onStatusChange?: (status: { meshesLoaded: boolean; kitLoaded: boolean; message: string }) => void;
  onSample?: (sample: SceneLiveSample) => void;
  onSurfaceClick?: (bxMm: number, byMm: number, ikErrMm: number) => void;
  onWorkStroke?: (stroke: {
    toolId: string;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    contact: boolean;
    quadrant?: WorkQuadrant;
    pressure?: number;
  }) => void;
  onWorkComposite?: (dataUrl: string, tileId: string) => void;
  /** 작업 레이어(결함이 떨어진 자리 포함)와 분진 레이어를 따로 보낸다 → 태블릿에서도 진공으로 분진을 빨아들일 수 있게 */
  onWorkSnapshot?: (dataUrl: string, dustUrl?: string) => void;
  /** EXECUTION CELL 3D 판에 지금 보이는 그림 그대로 (보이는 구역, 판 + 작업·오염 합성 + 표시 레이어). 태블릿이 이걸 그대로 띄운다 */
  onPlateFrame?: (dataUrl: string, tileId: string, quadrant: WorkQuadrant) => void;
  /** 니들이 슬래그·스패터를 쳐서 조각이 떨어져 나감 (판 mm). 태블릿에도 같은 모션을 보내는 용도 */
  onDefectChips?: (chips: DefectChip[]) => void;
  onPipelineStatus?: (status: PipelineStatus) => void;
  onToolAutoChange?: (toolId: string) => void;
  /** 3D 판이 보여 주는 작업 영역(칸·구역)이 바뀜. 대시보드는 이 값으로 VESSEL LOCATOR·태블릿과 같은지 본다 (shared/domain/workArea.ts) */
  onWorkAreaChange?: (tileId: string, quadrant: WorkQuadrant) => void;
}

export class So101Scene {
  private readonly container: HTMLElement;
  private readonly callbacks: SceneCallbacks;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly pmremGen: THREE.PMREMGenerator;
  private readonly envRT: THREE.WebGLRenderTarget;
  private readonly scene: THREE.Scene;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly root: THREE.Group;
  private readonly linkMap: Record<string, THREE.Group> = {};
  private readonly rotJoints: THREE.Group[] = [];
  /** 작업 일시정지: 공정·ATC·팔 이동을 멈춘다 (비상정지와 달리 바로 이어서 재개) */
  private workPaused = false;
  private readonly primMeshes: THREE.Mesh[] = [];
  private readonly gC: THREE.Group;
  private readonly atcWristAdapter: THREE.Group;
  private readonly v4Group: THREE.Group;
  private readonly atcGroup: THREE.Group;
  private readonly activeToolGroup: THREE.Group;
  private readonly toolRackGroup = new THREE.Group();
  private rackSlots: Record<string, THREE.Group> = {};
  private rackLedMats: Record<string, THREE.MeshBasicMaterial> = {};
  /** 칸별 올라온 정도 (0 = 화면 아래 수납, 1 = 도킹 높이) */
  private slotLift: Record<string, number> = {};
  private slotBaseZ: Record<string, number> = {};
  /** 지금 손목에 달린 검사 장비 (없으면 null) */
  private mountedInsp: RevolverSlotId | null = null;
  /** 다음에 검사기를 달 때 집을 검사 장비 */
  private nextInsp: RevolverSlotId = "CAM-2";
  /** 화면 높이 절단면 (월드 좌표). 공구·도크 재질에 걸어 화면 아래 부분을 숨긴다 */
  private readonly stowClip = new THREE.Plane(new V3(0, 1, 0), 0);
  private toolGroups: Record<string, THREE.Group> = {};
  private spinMeshes: Record<string, THREE.Mesh[]> = {};
  private coneMeshes: Record<string, THREE.Mesh> = {};
  /** 공구별 판에 닿는 머리 묶음 (TIP_HEADS). 보기 배율에 맞춰 줄인다 */
  private tipHeads: Record<string, THREE.Group> = {};
  private overheadSensors: OverheadSensorHandles | null = null;
  private multiInspector: MultiInspectorHandles | null = null;
  private kamvasBoard: THREE.Group | null = null;
  private extraTextures: THREE.Texture[] = [];
  private activeToolId = "pen_v41";
  private mountedToolId = "pen_v41";
  /** 그라인더를 기울이는 방향(판 좌표). 마지막 진행 방향 */
  private grindLean: [number, number] | null = null;
  /** 누르는 힘 0~1 (펜 압력 등). setToolPressure로 바꾼다 */
  private toolPressure = 0.6;
  /** 3D 화면에서 판을 마우스로 누르고 있는 중 */
  private pressHeld = false;
  private homeTimer: number | null = null;
  /** 마우스를 뗀 뒤 원래 자세로 돌아가는 중: 지나가며 판에 스쳐도 자국을 남기지 않는다 (다음 접촉 명령까지) */
  private trailSuppressed = false;
  private lastDwellMs = 0;
  private emergencyStopped = false;
  private toolsPackLoaded = false;
  private atcExchangeEnabled = true;
  private atcExchange: {
    fromToolId: string;
    toToolId: string;
    /** 검사기일 때: 반납할·집을 검사 장비 */
    fromInsp?: RevolverSlotId;
    toInsp?: RevolverSlotId;
    phase:
      | "retract"
      | "move_to_drop"
      | "dock_drop"
      | "lift_empty"
      | "move_to_pick"
      | "dock_pick"
      | "lift_picked";
    elapsed: number;
    fast: boolean;
    phaseDur: number;
    label: string;
  } | null = null;
  private readonly toolEffects: ToolEffectsManager;
  private prevTipWorld: THREE.Vector3 | null = null;
  private toolYaw = 0;
  private readonly tmpAtcQuat = new THREE.Quaternion();
  private readonly tmpAtcDir = new V3();
  private readonly tmpBrushAxisX = new V3();
  private stripeRoller: RollerToolHandles | null = null;
  /** DFT 색 지도 (켜져 있으면 작업층 위에 겹쳐 그림) */
  private dftHeat: HTMLCanvasElement | null = null;
  private dftHeatBtn: HTMLButtonElement | null = null;
  private readonly tmpTipWorld = new V3();
  private readonly tmpVelWorld = new V3();
  private readonly tmpVelLocal = new V3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly effTip: THREE.Object3D;
  private readonly effBack: THREE.Object3D;
  private readonly screenMesh: THREE.Mesh;
  private workMesh: THREE.Mesh | null = null;
  /** 요철이 있는 3D 작업판 (판 이미지 + 작업 레이어를 한 장으로 입힘) */
  private reliefMesh: THREE.Mesh | null = null;
  private readonly reliefCanvas: HTMLCanvasElement;
  private readonly reliefTex: THREE.CanvasTexture;
  private reliefDirty = true;
  private lastReliefMs = 0;
  private readonly targetMarker: THREE.Mesh;

  private readonly screenCanvas: HTMLCanvasElement;
  private readonly screenTex: THREE.CanvasTexture;
  private rackCollarMats: Record<string, THREE.MeshStandardMaterial> = {};
  private readonly fullWorkCanvas: HTMLCanvasElement;
  private readonly fullDustCanvas: HTMLCanvasElement;
  private readonly exportWorkCanvas: HTMLCanvasElement;
  private readonly workCanvas: HTMLCanvasElement;
  private readonly workTex: THREE.CanvasTexture;
  private readonly compositeCanvas: HTMLCanvasElement;
  private readonly marksCanvas: HTMLCanvasElement;
  private readonly marksTex: THREE.CanvasTexture;
  private surfaceImg: HTMLImageElement | null = null;
  private baseSurface: BaseSurfaceData | null = null;
  /** 결함 레이어 (깨끗한 판 + 결함 픽셀 + 떨어진 자리). 판 이미지와 결함 목록이 바뀔 때마다 새로 만든다 */
  /** 판 오염 저장소 (B안: 종류별 양을 GPU RGBA 채널에). 판 이미지·결함 목록이 바뀔 때마다 새로 만든다 */
  private contam: ContamField | null = null;
  /** 3D 판 합성용: 작업 레이어(공구 자국·도막)와 DFT 지도 캔버스 텍스처 */
  private contamWorkTex: THREE.CanvasTexture | null = null;
  private contamDftTex: THREE.CanvasTexture | null = null;
  private readonly contamExportCanvas = document.createElement("canvas");
  private lastContamSampleMs = 0;
  /** 공정 중 공구 대신 오염 제거에 쓸 공구 (C2 청수 세척 = T6 노즐로 물 분사) */
  private contamToolOverride: string | null = null;
  private contamRetries: Record<string, number> = {};
  private workDirty = false;
  private snapshotDirty = false;
  /** 3D 판 그림이 바뀌어 태블릿에 다시 보내야 함 */
  private plateFrameDirty = true;
  private labelOverlayKey = "";
  private lastPlateFramePush = 0;
  private readonly plateFrameCanvas = document.createElement("canvas");
  private plateFrameBuf: Uint8Array | null = null;
  private lastCompositePush = 0;
  private lastSnapshotPush = 0;
  private lastExternalStrokeMs = 0;
  private lastVacuumDustMs = 0;
  private surfaceLoadSeq = 0;
  private surfaceImgTileId = "";
  private activeTileId = "P-c25-r03";
  private quadrant: WorkQuadrant = "q3"; // 기본 작업 단위 = 칸의 4분의 1 구역 (1.49 × 1.05 m, 태블릿 2×)
  private readonly workCache = new Map<string, { work: ImageData; dust: ImageData }>();
  /**
   * 결함은 두 목록 (2026-12-14):
   *   activeDefects    실제 = 판에 정말로 있는 결함 (칸 정답 라벨). 공구 제거·결함 레이어·높이(돌기)는 이것으로
   *   perceivedDefects 인식 = 로봇이 아는 결함 (고른 탐지 방식의 결과). 판단·경로·라벨 표시·진행 수는 이것으로
   * 정답 모드거나 실제 라벨이 없으면 둘은 같은 목록이다. 못 찾은 결함은 경로가 안 지나가 남고, 칠 아래 볼록하게 보인다.
   */
  private rawDefects: RawTileDefect[] = [];
  private truthRaw: { tileId: string; raw: RawTileDefect[] } | null = null;
  private activeDefects: ActiveDefect[] = [];
  private perceivedDefects: ActiveDefect[] = [];
  private yoloOverlayActive = false;
  private yoloScanFrac = 0;
  private activeZoneSpec: BareSteelZoneSpec | null = null;
  private pipeline: {
    mode: "full" | "q3_yolo";
    quadrant: WorkQuadrant;
    scenarioLabel?: string;
    running: boolean;
    completed: boolean;
    speed: number;
    stages: PipelineStage[];
    stageIdx: number;
    segIdx: number;
    ptIdx: number;
    segFrac: number;
    dwellLeft: number;
    lifting: boolean;
    lastEmitMs: number;
  } | null = null;

  private currentQ = HOME_JOINTS.slice();
  private targetQ = HOME_JOINTS.slice();
  private ikErrMm = 0;
  private contactActive = false;
  private demoAutoplay = true;
  private demoPhase = 0;
  private lastTrailPt: [number, number] | null = null;
  /** 실제 공구 끝 위치 (태블릿 mm). 전공정이 팔이 따라올 때까지 기다리는 데 쓴다 */
  private tipWorkMm: [number, number] = [0, 0];
  private wiperTool: WiperToolHandles | null = null;
  private wiperShownFed = -1;
  private degreaseRetries = 0;
  /** 라벨 표시: 보여 줄 결함 종류 (null = 끔) */
  private labelClasses: Set<string> | null = null;
  private plWaitSec = 0;
  private plannedPath: [number, number][] = DEMO_WAYPOINTS;
  private debugPattern: DebugPattern = "auto";
  private contactOverride: ContactOverride = "auto";
  private debugSpeed = 1.0;
  private lastTipSpeedMmS = 0;
  private lastSpinRpm = 0;
  /** 그라인더가 1초에 깎아 내는 양 (부드럽게 따라감) → 불꽃 양 */
  private grindRate = 0;
  private lastWorkPos: [number, number] = [152, 100];

  private animId = 0;
  private lastTime = performance.now();
  private lastSamplePush = 0;
  private lastResizeW = 0;
  private lastResizeH = 0;
  private disposed = false;
  private readonly resizeObserver: ResizeObserver;
  private readonly raycaster = new THREE.Raycaster();

  constructor(container: HTMLElement, callbacks: SceneCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;
    setDefectHitListener((hit) => this.onDefectHit(hit));

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.container.appendChild(this.renderer.domElement);
    this.buildDftHeatToggle();

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b1120);
    this.pmremGen = new THREE.PMREMGenerator(this.renderer);
    this.envRT = this.pmremGen.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.55;

    const w = Math.max(320, container.clientWidth);
    const h = Math.max(240, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(38, w / h, 0.01, 10);
    this.camera.position.set(0.56, 0.42, 0.52);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0.18, 0.08, 0);
    this.controls.enableDamping = true;
    this.controls.minDistance = 0.08;
    this.controls.maxDistance = 1.9;
    // 오른쪽 드래그 = 회전(판 위에서도), 왼쪽 드래그 = 판 밖에서 회전 / 판 위에서는 공구 작업,
    // 가운데(휠) 버튼 드래그 = 시점 이동(팬, 화면과 나란히), 휠 = 확대
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = true;
    this.controls.panSpeed = 1.0;
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
    this.renderer.domElement.addEventListener("contextmenu", (e) => e.preventDefault());

    // 스튜디오 조명 (햇빛 시각과 무관하게 고정): 비스듬한 위쪽 주광 하나로 로봇팔 입체감과 그림자를 살리고,
    // 하늘빛·반사광은 그늘이 새까맣지 않을 만큼만
    this.hemiLight = new THREE.HemisphereLight(0xe2e8f0, 0x1e293b, 0.55);
    this.scene.add(this.hemiLight);
    this.sunLight = new THREE.DirectionalLight(0xffffff, 1.7);
    this.sunLight.position.set(0.75, 1.15, 0.85);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.002;
    Object.assign(this.sunLight.shadow.camera, { left: -0.65, right: 0.65, top: 0.65, bottom: -0.65, near: 0.1, far: 3 });
    this.scene.add(this.sunLight);

    const rim = new THREE.DirectionalLight(0x38bdf8, 0.35);
    rim.position.set(-0.5, 0.6, -0.5);
    this.scene.add(rim);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(3, 3),
      new THREE.ShadowMaterial({ opacity: 0.45 })
    );
    floor.rotation.x = -PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const grid = new THREE.GridHelper(1.4, 28, 0x334155, 0x1e293b);
    this.scene.add(grid);

    // URDF Z-up -> Three.js Y-up
    this.root = new THREE.Group();
    this.root.rotation.x = -PI / 2;
    this.scene.add(this.root);
    // 공구 수납 절단면: 태블릿 화면 바로 위 높이 (루트 z = KV.bodyH), 위쪽만 보임
    this.root.updateMatrixWorld(true);
    this.stowClip.setFromNormalAndCoplanarPoint(
      new V3(0, 1, 0),
      this.root.localToWorld(new V3(0, 0, KV.bodyH + 0.0004))
    );
    this.renderer.localClippingEnabled = true;
    this.toolEffects = new ToolEffectsManager(this.root, KV.bodyH + RELIEF_LIFT_MM / 1000);

    this.gC = new THREE.Group();
    this.atcWristAdapter = new THREE.Group();
    this.atcWristAdapter.visible = false;
    this.v4Group = new THREE.Group();
    this.atcGroup = new THREE.Group();
    this.activeToolGroup = new THREE.Group();
    this.atcGroup.visible = false;
    this.gC.add(this.v4Group, this.atcGroup);
    this.atcGroup.add(this.activeToolGroup);
    this.effTip = new THREE.Object3D();
    this.effBack = new THREE.Object3D();

    this.buildKinematicChain();
    if (ARM_SKIN === "industrial") {
      buildIndustrialArm({
        base: this.linkMap.base,
        shoulder: this.linkMap.shoulder,
        upper_arm: this.linkMap.upper_arm,
        lower_arm: this.linkMap.lower_arm,
        wrist: this.linkMap.wrist,
      });
      for (const pm of this.primMeshes) pm.visible = false;
    }

    // Dynamic tablet canvases (2 px/mm across active screen)
    const gw = Math.round(KV.scrW * 2);
    const gh = Math.round(KV.scrH * 2);
    this.screenCanvas = document.createElement("canvas");
    this.screenCanvas.width = gw;
    this.screenCanvas.height = gh;
    this.screenTex = new THREE.CanvasTexture(this.screenCanvas);
    this.screenTex.colorSpace = THREE.SRGBColorSpace;

    this.marksCanvas = document.createElement("canvas");
    this.marksCanvas.width = gw;
    this.marksCanvas.height = gh;
    this.marksTex = new THREE.CanvasTexture(this.marksCanvas);

    // Full-plate backing work buffer (1200x800 @ 4 px/mm) + visible quadrant slice (600x400)
    const ww = Math.round(KV.workW * 2);
    const wh = Math.round(KV.workH * 2);
    this.fullWorkCanvas = document.createElement("canvas");
    this.fullWorkCanvas.width = Math.round(KV.workW * 4);
    this.fullWorkCanvas.height = Math.round(KV.workH * 4);

    this.fullDustCanvas = document.createElement("canvas");
    this.fullDustCanvas.width = this.fullWorkCanvas.width;
    this.fullDustCanvas.height = this.fullWorkCanvas.height;

    this.exportWorkCanvas = document.createElement("canvas");
    this.exportWorkCanvas.width = this.fullWorkCanvas.width;
    this.exportWorkCanvas.height = this.fullWorkCanvas.height;

    this.workCanvas = document.createElement("canvas");
    this.workCanvas.width = ww;
    this.workCanvas.height = wh;
    this.workTex = new THREE.CanvasTexture(this.workCanvas);
    this.workTex.colorSpace = THREE.SRGBColorSpace;

    this.reliefCanvas = document.createElement("canvas");
    this.reliefCanvas.width = this.fullWorkCanvas.width;
    this.reliefCanvas.height = this.fullWorkCanvas.height;
    this.reliefTex = new THREE.CanvasTexture(this.reliefCanvas);
    this.reliefTex.colorSpace = THREE.SRGBColorSpace;
    this.reliefTex.anisotropy = 4;

    this.compositeCanvas = document.createElement("canvas");
    this.compositeCanvas.width = ww;
    this.compositeCanvas.height = wh;

    this.screenMesh = this.buildKamvasRig();
    // 실제 제작한 5 mm 아크릴 받침판·포켓 링·클립·높이조절 발. 장치 전체가 발 높이만큼 바닥에서 뜬다.
    this.root.add(buildMountFixture(PAN.x + KV.near));
    this.root.position.y = MOUNT_PLATE_T + MOUNT_FOOT_GAP;
    this.buildToolRack();

    this.targetMarker = new THREE.Mesh(
      new THREE.SphereGeometry(0.0055, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xf97316 })
    );
    this.targetMarker.visible = false;
    this.root.add(this.targetMarker);

    this.setQ(this.currentQ);
    this.redrawBaseScreen();
    this.redrawMarksOverlay();
    this.setSurfaceTexture("/assets/rendered_tiles/P/P-c25-r03_tab.jpg", "P-c25-r03");

    this.renderer.setSize(w, h);
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    // capture: 카메라 조작(OrbitControls)보다 먼저 받아, 판을 누르면 카메라가 돌지 않게 한다
    this.renderer.domElement.addEventListener("pointerdown", this.onPointerDown, { capture: true });
    this.renderer.domElement.addEventListener("pointerup", this.onPointerUp);
    this.renderer.domElement.addEventListener("pointermove", this.onPointerMove);
    this.renderer.domElement.addEventListener("pointercancel", this.onPointerUp);

    void this.loadCadAssets();
    this.animate();
    (window as unknown as { __so101?: So101Scene }).__so101 = this;
  }

  private buildKinematicChain(): void {
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xe9ecef, roughness: 0.42, metalness: 0.1 });
    const motorMat = new THREE.MeshStandardMaterial({ color: 0x2c3137, roughness: 0.5, metalness: 0.35 });
    const accMat = new THREE.MeshStandardMaterial({ color: 0xff6a13, roughness: 0.5 });

    const base = new THREE.Group();
    this.root.add(base);
    this.linkMap.base = base;

    const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.06, 0.012, 32), bodyMat);
    plate.rotation.x = PI / 2;
    plate.position.set(0.0388, 0, 0.006);
    plate.castShadow = true;
    base.add(plate);
    this.primMeshes.push(plate);

    const addSeg = (parent: THREE.Object3D, a: [number, number, number], b: [number, number, number], r: number, mat: THREE.Material) => {
      const A = new V3(...a);
      const B = new V3(...b);
      const len = A.distanceTo(B);
      if (len < 1e-4) return;
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 20), mat);
      m.position.copy(A).add(B).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(new V3(0, 1, 0), B.clone().sub(A).normalize());
      m.castShadow = true;
      parent.add(m);
      this.primMeshes.push(m);
    };

    const addHub = (parent: THREE.Object3D, scale = 1) => {
      const h = new THREE.Mesh(new THREE.CylinderGeometry(0.017 * scale, 0.017 * scale, 0.034 * scale, 24), motorMat);
      h.rotation.x = PI / 2;
      h.castShadow = true;
      parent.add(h);
      this.primMeshes.push(h);
      const c = new THREE.Mesh(new THREE.CylinderGeometry(0.008 * scale, 0.008 * scale, 0.037 * scale, 16), accMat);
      c.rotation.x = PI / 2;
      parent.add(c);
      this.primMeshes.push(c);
    };

    addSeg(base, [0.0388, 0, 0.012], [0.0388, 0, 0.0624], 0.024, bodyMat);

    let parent: THREE.Group = base;
    const chainNames = ["shoulder", "upper_arm", "lower_arm", "wrist", "gripper"];
    for (let i = 0; i < 5; i++) {
      const meta = JOINT_META[i];
      const frame = new THREE.Group();
      frame.position.set(...meta.xyz);
      frame.rotation.set(meta.rpy[0], meta.rpy[1], meta.rpy[2], "ZYX");
      parent.add(frame);
      addHub(frame);

      const rot = new THREE.Group();
      frame.add(rot);
      this.rotJoints.push(rot);
      this.linkMap[chainNames[i]] = rot;

      const nextPos = i < 4 ? JOINT_META[i + 1].xyz : TIP;
      addSeg(rot, [0, 0, 0], nextPos, i === 4 ? 0.008 : 0.013, i === 4 ? accMat : bodyMat);
      parent = rot;
    }

    // 6th joint (tool spin)
    const gripMeta = JOINT_META[5];
    const gf = new THREE.Group();
    gf.position.set(...gripMeta.xyz);
    gf.rotation.set(gripMeta.rpy[0], gripMeta.rpy[1], gripMeta.rpy[2], "ZYX");
    this.rotJoints[4].add(gf);
    const jaw = new THREE.Group();
    gf.add(jaw);
    this.rotJoints.push(jaw);
    this.linkMap.jaw = jaw;

    // 45° angled v4.1 pen & tool mount on wrist_roll link (matching artifact layout D)
    this.gC.position.set(0, 0, -0.046);
    this.gC.rotation.x = -PI / 4;
    this.rotJoints[4].add(this.gC);

    // Machined wrist-to-ATC adapter bridging wrist servo horn to ATC coupler top center
    const hornDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.013, 0.013, 0.006, 28),
      new THREE.MeshStandardMaterial({ color: 0x343d48, roughness: 0.42, metalness: 0.58 }),
    );
    hornDisc.rotation.x = Math.PI / 2;
    hornDisc.position.set(0, 0, -0.003);
    hornDisc.castShadow = true;

    const ptA = new THREE.Vector3(0, 0, -0.004);
    const ptB = new THREE.Vector3(0, 0.0106, -0.0354);
    const dir = ptB.clone().sub(ptA);
    const strutLen = dir.length();
    const strut = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0105, 0.0125, strutLen, 24),
      new THREE.MeshStandardMaterial({ color: 0x9aa6b2, roughness: 0.36, metalness: 0.72 }),
    );
    strut.position.copy(ptA).addScaledVector(dir, 0.5);
    strut.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    strut.castShadow = true;

    this.atcWristAdapter.add(hornDisc, strut);
    this.rotJoints[4].add(this.atcWristAdapter);

    // Effector reference points at Kamvas pen nib
    this.effTip.position.set(PEN.x, PEN.y, PEN.nib);
    this.effBack.position.set(PEN.x, PEN.y, PEN.nib + 0.01);
    this.gC.add(this.effTip, this.effBack);

    // PW517 stylus geometry + protective sleeve indicator
    const penMat = new THREE.MeshStandardMaterial({ color: 0x2b2d31, roughness: 0.55 });
    const penGripMat = new THREE.MeshStandardMaterial({ color: 0x45484e, roughness: 0.85 });
    const penGroup = new THREE.Group();
    penGroup.position.set(PEN.x, PEN.y, PEN.nib);

    const makeLathe = (lo: number, hi: number, mat: THREE.Material) => {
      const pts: THREE.Vector2[] = [new THREE.Vector2(0, lo / 1000)];
      for (const [z, r] of PENPROF) {
        if (z >= lo && z <= hi) pts.push(new THREE.Vector2(r / 1000, z / 1000));
      }
      pts.push(new THREE.Vector2(0, hi / 1000));
      const mesh = new THREE.Mesh(new THREE.LatheGeometry(pts, 32), mat);
      mesh.rotation.x = PI / 2;
      mesh.castShadow = true;
      penGroup.add(mesh);
    };
    makeLathe(0, 72, penGripMat);
    makeLathe(72, 163.7, penMat);
    this.v4Group.add(penGroup);

    // Coil spring around pen sleeve
    const coilPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 100; i++) {
      const a = (i / 20) * 2 * PI;
      coilPts.push(new V3(0.0092 * Math.cos(a), 0.0092 * Math.sin(a), (-i / 100) * 0.0124));
    }
    const springMesh = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(coilPts), 100, 0.0004, 6),
      new THREE.MeshStandardMaterial({ color: 0xb0b8c0, metalness: 0.8, roughness: 0.3 })
    );
    springMesh.position.set(PEN.x, PEN.y, 0.0479);
    this.v4Group.add(springMesh);

    // Tool contact footprint ring around pen nib
    const discRing = new THREE.Mesh(
      new THREE.RingGeometry(0.005, 0.011, 24),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, transparent: true, opacity: 0.7 })
    );
    discRing.position.set(PEN.x, PEN.y, PEN.nib + 0.001);
    this.v4Group.add(discRing);
  }

  private buildKamvasRig(): THREE.Mesh {
    const board = new THREE.Group();
    this.root.add(board);
    this.kamvasBoard = board;

    const rr = (w: number, h: number, r: number) => {
      const s = new THREE.Shape();
      const x = -w / 2;
      const y = -h / 2;
      s.moveTo(x + r, y);
      s.lineTo(x + w - r, y);
      s.quadraticCurveTo(x + w, y, x + w, y + r);
      s.lineTo(x + w, y + h - r);
      s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      s.lineTo(x + r, y + h);
      s.quadraticCurveTo(x, y + h, x, y + h - r);
      s.lineTo(x, y + r);
      s.quadraticCurveTo(x, y, x + r, y);
      return s;
    };

    const bv = 0.003;
    const bodyGeo = new THREE.ExtrudeGeometry(rr(KV.bodyD - 2 * bv, KV.bodyW - 2 * bv, 0.011), {
      depth: KV.bodyH - 2 * bv,
      bevelEnabled: true,
      bevelThickness: bv,
      bevelSize: bv,
      bevelSegments: 3,
      curveSegments: 8,
    });
    bodyGeo.translate(0, 0, -(KV.bodyH - 2 * bv) / 2);
    const body = new THREE.Mesh(
      bodyGeo,
      // 본체: 무광 플라스틱 (반사 거의 없음)
      new THREE.MeshStandardMaterial({ color: 0x16181b, roughness: 0.82, metalness: 0, envMapIntensity: 0.4 })
    );
    body.position.set(SCX, 0, KV.bodyH / 2);
    body.castShadow = true;
    body.receiveShadow = true;
    board.add(body);

    const glass = new THREE.Mesh(
      new THREE.ShapeGeometry(rr(KV.bodyD - 0.007, KV.bodyW - 0.007, 0.0085), 8),
      // 화면 유리: Kamvas 22 Plus는 눈부심 방지(에칭) 유리라 번들거리지 않는다
      new THREE.MeshStandardMaterial({ color: 0x07080a, roughness: 0.78, metalness: 0, envMapIntensity: 0.35 })
    );
    glass.position.set(SCX, 0, KV.bodyH + 0.00005);
    board.add(glass);

    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(KV.scrW / 1000, KV.scrH / 1000),
      new THREE.MeshBasicMaterial({ map: this.screenTex })
    );
    screen.rotation.z = PI / 2;
    screen.position.set(SCX, 0, KV.bodyH + 0.00012);
    board.add(screen);

    const workMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(KV.workW / 1000, KV.workH / 1000),
      new THREE.MeshBasicMaterial({ map: this.workTex, transparent: true, depthWrite: false })
    );
    workMesh.rotation.z = PI / 2;
    workMesh.position.set(SCX, 0, KV.bodyH + 0.00018);
    workMesh.visible = false; // 요철 판(reliefMesh)이 판 이미지 + 작업 레이어를 함께 보여 준다
    this.workMesh = workMesh;
    board.add(workMesh);

    // 요철 작업판: 잘게 나눈 판 + 둘레 옆면 (강판 시편)
    const reliefMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(KV.workW / 1000, KV.workH / 1000, RELIEF_SEG_X, RELIEF_SEG_Y),
      // 빛을 받는 재질: 비드·패임의 기울기에 따라 음영이 생겨, 낮게 눕혀 보면 입체감이 난다
      new THREE.MeshStandardMaterial({ map: this.reliefTex, roughness: 0.72, metalness: 0.18 })
    );
    reliefMesh.receiveShadow = true;
    reliefMesh.castShadow = true;
    reliefMesh.rotation.z = PI / 2;
    reliefMesh.position.set(SCX, 0, KV.bodyH + (RELIEF_LIFT_MM + 0.12) / 1000);
    this.reliefMesh = reliefMesh;
    board.add(reliefMesh);
    const sideMat = new THREE.MeshStandardMaterial({ color: 0x5b6470, roughness: 0.55, metalness: 0.6 });
    const lift = RELIEF_LIFT_MM / 1000, t = 0.0006;
    const wX = KV.workH / 1000, wY = KV.workW / 1000; // 판 회전 후 로봇 x·y 방향 길이
    for (const [sx, sy, px, py] of [
      [wX + 2 * t, t, 0, wY / 2 + t / 2],
      [wX + 2 * t, t, 0, -wY / 2 - t / 2],
      [t, wY, wX / 2 + t / 2, 0],
      [t, wY, -wX / 2 - t / 2, 0],
    ]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, lift), sideMat);
      side.position.set(SCX + px, py, KV.bodyH + lift / 2 + 0.00012);
      board.add(side);
    }

    // 표시 레이어(결함 박스·궤적 등)는 요철 판과 같은 모양으로 덮어, 솟은 도막·비드에 가려지지 않게 한다.
    // 표시 캔버스는 화면 전체 크기라 작업 영역 부분만 잘라 쓴다.
    this.marksTex.repeat.set(KV.workW / KV.scrW, KV.workH / KV.scrH);
    this.marksTex.offset.set((KV.scrW - KV.workW) / 2 / KV.scrW, (KV.scrH - KV.workH) / 2 / KV.scrH);
    const marks = new THREE.Mesh(
      reliefMesh.geometry,
      new THREE.MeshBasicMaterial({
        map: this.marksTex,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -4,
      })
    );
    marks.renderOrder = 2;
    marks.rotation.z = PI / 2;
    marks.position.copy(reliefMesh.position);
    board.add(marks);

    // Overhead 4-Camera Sensor Gantry (CAM-1..CAM-4) + Environmental Probe (INS-1)
    const gantry = buildOverheadSensorGantry(SCX, KV.bodyH, KV.workW, KV.workH);
    board.add(gantry.group);
    applyDeviceSurfaceFX(gantry.group, 9);
    this.overheadSensors = gantry;
    this.extraTextures.push(...gantry.textures);

    return screen;
  }

  private async loadCadAssets(): Promise<void> {
    let meshesLoaded = false;
    let kitLoaded = false;

    try {
      if (ARM_SKIN === "industrial") {
        meshesLoaded = true;
      } else {
      const resp = await fetch("/assets/parts.json");
      if (resp.ok && !this.disposed) {
        const pack = (await resp.json()) as Record<string, QuantizedMeshData>;
        const geoCache: Record<string, THREE.BufferGeometry> = {};
        for (const [shortName, fileKey] of Object.entries(PART_FILES)) {
          if (pack[fileKey]) geoCache[shortName] = decodeQuantizedGeo(pack[fileKey]);
        }

        const partMat = new THREE.MeshStandardMaterial({ color: 0xe9ecef, roughness: 0.42, metalness: 0.1 });
        const motorMat = new THREE.MeshStandardMaterial({ color: 0x2c3137, roughness: 0.5, metalness: 0.35 });
        let applied = 0;

        for (const vis of VIS_LINKS) {
          const geo = geoCache[vis.part];
          const parent = this.linkMap[vis.link];
          if (!geo || !parent) continue;
          const mesh = new THREE.Mesh(geo, vis.part.startsWith("sts3215") ? motorMat : partMat);
          mesh.position.set(...vis.xyz);
          mesh.rotation.set(vis.rpy[0], vis.rpy[1], vis.rpy[2], "ZYX");
          mesh.castShadow = true;
          parent.add(mesh);
          applied++;
        }

        if (applied > 0) {
          meshesLoaded = true;
          for (const pm of this.primMeshes) pm.visible = false;
        }
      }
      }
    } catch {
      // Fallback primitives remain visible
    }

    try {
      const resp = await fetch("/assets/kits.json");
      if (resp.ok && !this.disposed) {
        const kit = (await resp.json()) as { stl?: Record<string, string> };
        const stlPack = kit.stl ?? {};
        const kitSpecs: Array<[string, number, number]> = [
          ["aAngle", 0xe67828, 1.0],
          ["bFlange", 0x2f6fde, 0.82],
          ["pCap", 0x78b4ff, 1.0],
          ["pCollar1", 0xff8a3d, 1.0],
          ["pCollar2", 0xff8a3d, 1.0],
        ];
        for (const [key, color, opacity] of kitSpecs) {
          const b64 = stlPack[key];
          if (!b64) continue;
          const buf = decodeBase64Bytes(b64).buffer;
          const geo = parseBinarySTL(buf);
          const mat = new THREE.MeshStandardMaterial({
            color,
            roughness: 0.5,
            transparent: opacity < 1,
            opacity,
          });
          const mesh = new THREE.Mesh(geo, mat);
          mesh.castShadow = true;
          this.v4Group.add(mesh);
          kitLoaded = true;
        }
      }
    } catch {
      // Pen lathe remains visible even if optional kit STL fails
    }

    try {
      const resp = await fetch("/assets/end_effectors.json");
      if (resp.ok && !this.disposed) {
        const pack = (await resp.json()) as EndEffectorAssetPack;
        const matMap: Record<string, THREE.MeshStandardMaterial> = {};
        for (const [key, spec] of Object.entries(pack.materials ?? {})) {
          const opacity = spec.opacity ?? 1;
          matMap[key] = new THREE.MeshStandardMaterial({
            color: spec.hex,
            roughness: spec.roughness ?? 0.45,
            metalness: spec.metalness ?? 0.25,
            transparent: opacity < 1,
            opacity,
            side: opacity < 1 || key === "abrasive_disc" ? THREE.DoubleSide : THREE.FrontSide,
          });
        }

        for (const m of Object.values(matMap)) m.clippingPlanes = [this.stowClip];
        const matKeyOf = new Map<THREE.Material, string>(Object.entries(matMap).map(([k, m]) => [m, k]));

        for (const [toolId, toolData] of Object.entries(pack.tools ?? {})) {
          const grp = new THREE.Group();
          const spins: THREE.Mesh[] = [];
          const partMeshes: Array<[string, THREE.Mesh]> = [];
          for (const [matKey, b64] of Object.entries(toolData.parts ?? {})) {
            // T7은 붓이 아니라 롤러: 붓털 STL은 쓰지 않고 아래에서 롤러 요크·커버를 단다
            if (toolId === STRIPE_ROLLER && matKey === "bristle_tan") continue;
            const geo = parseBinarySTL(decodeBase64Bytes(b64).buffer);
            const mat = matMap[matKey] ?? new THREE.MeshStandardMaterial({ color: 0x94a3b8, clippingPlanes: [this.stowClip] });
            const mesh = new THREE.Mesh(geo, mat);
            mesh.castShadow = true;
            grp.add(mesh);
            partMeshes.push([matKey, mesh]);
            if (toolId !== "00_atc_coupler") {
              this.toolEffects.registerMesh(toolId, matKey, mesh);
            }
            if (toolData.spin_part && matKey === toolData.spin_part) {
              spins.push(mesh);
            }
          }

          if (toolId === STRIPE_ROLLER) {
            const fallback = new THREE.MeshStandardMaterial({ color: 0x94a3b8, clippingPlanes: [this.stowClip] });
            this.stripeRoller = buildStripeRoller(
              grp,
              {
                steel: matMap.machined_steel ?? fallback,
                alu: matMap.brushed_alu ?? fallback,
                dark: matMap.dark_anodized ?? fallback,
                rubber: matMap.rubber_black ?? fallback,
              },
              this.stowClip
            );
          }

          // 재질만: 공구별 사용감 PBR (마모·때·분진·도료 튐). 형상·크기는 그대로
          applyToolSurfaceFX(toolId, grp, (m) => matKeyOf.get(m) ?? null);

          if (toolData.cone && toolData.cone !== "none") {
            const isSpray = toolId === "07_airless_spray_gun";
            const isBlast = toolId === "04_blasting_nozzle";
            const coneColor =
              toolData.cone === "blast" ? 0xf59e0b : toolData.cone === "vacuum" ? 0x38bdf8 : 0x8c929a;
            const coneH = isSpray ? 1 : 0.018;
            const coneR = isSpray ? 1 : isBlast ? 0.012 : 0.013;
            // 스프레이는 단위 원뿔을 만들고 크기·위치는 syncSprayFan()이 SPRAY_FAN(팬 각·폭)에서 정한다
            const coneGeo = new THREE.ConeGeometry(coneR, coneH, isSpray ? 48 : 20, 1, true);
            const coneMat = new THREE.MeshBasicMaterial({
              color: coneColor,
              transparent: true,
              opacity: isSpray ? 0.22 : 0.28,
              side: THREE.DoubleSide,
              depthWrite: false,
            });
            const coneMesh = new THREE.Mesh(coneGeo, coneMat);
            // Rotate cone so apex points up (+Z) toward nozzle exit and base fans down (-Z)
            coneMesh.rotation.x = PI / 2;
            const tipZ = (toolData.tcp_mm?.[2] ?? -104) / 1000;
            coneMesh.position.set(0, 0, tipZ + coneH / 2);
            coneMesh.visible = false;
            grp.add(coneMesh);
            this.coneMeshes[toolId] = coneMesh;
            if (isSpray) this.syncSprayFan();
          }

          // 판에 닿는 머리만 따로 묶어 판 축척으로 줄인다 (syncTipHeads)
          const headSpec = TIP_HEADS[toolId];
          if (headSpec) {
            const head = new THREE.Group();
            head.name = "tip_head";
            grp.add(head);
            for (const [matKey, mesh] of partMeshes) {
              if (headSpec.mats.includes(matKey)) head.add(mesh);
              else if (headSpec.split?.[matKey] !== undefined) {
                const part = splitMeshBelow(mesh, headSpec.split[matKey]);
                if (part && part !== mesh) head.add(part);
              }
            }
            if (headSpec.builder && toolId === STRIPE_ROLLER && this.stripeRoller) {
              const moved = new Set<THREE.Object3D>([this.stripeRoller.spinner, ...this.stripeRoller.meshes]);
              for (const ch of [...grp.children]) if (moved.has(ch)) head.add(ch);
            }
            const cone = this.coneMeshes[toolId];
            if (cone && toolId !== SPRAY) head.add(cone);
            this.tipHeads[toolId] = head;
          }

          if (toolId === "00_atc_coupler") {
            this.atcGroup.add(grp);
          } else {
            grp.visible = true;
            this.toolGroups[toolId] = grp;
            if (spins.length) this.spinMeshes[toolId] = spins;
          }
        }
        this.toolsPackLoaded = true;
        this.syncTipHeads();
        this.syncToolMountingImmediate(this.activeToolId);
        // 처음 서 있는 자세도 공구 끝을 화면에서 띄운 쉬는 자세로
        if (!this.pipeline?.running) this.targetQ = this.safeHomeQ();
      }
    } catch (err) {
      // Optional 7-tool end-effector pack unavailable
      console.warn("[So101Scene] end_effectors 로딩 실패", err);
    }

    if (!this.disposed) {
      this.callbacks.onStatusChange?.({
        meshesLoaded,
        kitLoaded,
        message: meshesLoaded
          ? ARM_SKIN === "industrial"
            ? "산업용 외관 팔 (SO-101 관절 그대로) 적용 완료"
            : "SO-101 실제 CAD 모델(parts.json · kits.json) 적용 완료"
          : "CAD 로딩 실패 — 기본 링크 모델 표시 중",
      });
    }
  }

  private setQ(v: number[]): void {
    for (let i = 0; i < 6; i++) {
      this.rotJoints[i].rotation.z = v[i];
    }
    this.root.updateMatrixWorld(true);
  }

  private fk(v: number[]): { p: THREE.Vector3; d: THREE.Vector3 } {
    this.setQ(v);
    const p = this.root.worldToLocal(this.effTip.getWorldPosition(new V3()));
    const o = this.root.worldToLocal(this.effBack.getWorldPosition(new V3()));
    return { p, d: p.clone().sub(o).normalize() };
  }

  private solveIK(q0: number[], tp: THREE.Vector3, td: THREE.Vector3): { q: number[]; errMm: number } {
    const keep = this.currentQ.slice();
    const runPass = (seed: number[]) => {
      const v = seed.slice();
      let posErr = 1;
      for (let it = 0; it < 140; it++) {
        const f = this.fk(v);
        const dp = tp.clone().sub(f.p);
        const dd = td.clone().sub(f.d).multiplyScalar(0.04);
        const e = [dp.x, dp.y, dp.z, dd.x, dd.y, dd.z];
        posErr = Math.hypot(e[0], e[1], e[2]);
        if (posErr < 3e-4 && Math.hypot(e[3], e[4], e[5]) < 2e-3) break;

        const Jc: number[][] = [];
        for (let k = 0; k < 5; k++) {
          const w = v.slice();
          w[k] += 1e-4;
          const f2 = this.fk(w);
          const dp2 = tp.clone().sub(f2.p);
          const dd2 = td.clone().sub(f2.d).multiplyScalar(0.04);
          const e2 = [dp2.x, dp2.y, dp2.z, dd2.x, dd2.y, dd2.z];
          Jc.push(e.map((val, idx) => (val - e2[idx]) / 1e-4));
        }

        const lam = 1e-4;
        const A = Jc.map((ci, a) =>
          Jc.map((cj, b) => ci.reduce((s, x, i) => s + x * cj[i], 0) + (a === b ? lam : 0))
        );
        const b = Jc.map((ci) => ci.reduce((s, x, i) => s + x * e[i], 0));
        let dq = solveLinear(A, b);
        const nrm = Math.hypot(...dq);
        if (nrm > 0.15) dq = dq.map((x) => (x * 0.15) / nrm);
        for (let k = 0; k < 5; k++) v[k] = clampQ(v[k] + dq[k], k);
      }
      return { q: v, errMm: posErr * 1000 };
    };

    let best = runPass(q0);
    if (best.errMm > 2.0) {
      const pan = Math.atan2(tp.y - PAN.y, tp.x - PAN.x);
      for (const seed of IK_SEEDS) {
        const cand = runPass([clampQ(pan, 0), ...seed.slice(1), q0[5] ?? 0]);
        if (cand.errMm < best.errMm) best = cand;
      }
    }
    this.setQ(keep);
    return best;
  }

  private workToRoot(bxMm: number, byMm: number, zLiftMm = 0): THREE.Vector3 {
    const x = SCX + (byMm - KV.workH / 2) / 1000;
    const y = (bxMm - KV.workW / 2) / 1000;
    const z = KV.bodyH + (RELIEF_LIFT_MM + zLiftMm) / 1000;
    return new V3(x, y, z);
  }

  private rootToWork(p: THREE.Vector3): [number, number, number] {
    const bx = (p.y * 1000) + KV.workW / 2;
    const by = (p.x - SCX) * 1000 + KV.workH / 2;
    const bz = (p.z - KV.bodyH) * 1000 - RELIEF_LIFT_MM;
    return [bx, by, bz];
  }

  private workToCanvasPx(bxMm: number, byMm: number): [number, number] {
    const ox = (KV.scrW - KV.workW) / 2;
    const oy = (KV.scrH - KV.workH) / 2;
    return [(ox + bxMm) * 2, (oy + byMm) * 2];
  }

  private redrawBaseScreen(): void {
    const ctx = this.screenCanvas.getContext("2d");
    if (!ctx) return;
    const W = this.screenCanvas.width;
    const H = this.screenCanvas.height;
    ctx.fillStyle = "#1e293b";
    ctx.fillRect(0, 0, W, H);

    const ox = (KV.scrW - KV.workW) / 2 * 2;
    const oy = (KV.scrH - KV.workH) / 2 * 2;
    const ww = KV.workW * 2;
    const wh = KV.workH * 2;
    const qm = QUADRANT_META[this.quadrant];

    if (this.surfaceImg) {
      const iw = this.surfaceImg.naturalWidth || this.surfaceImg.width;
      const ih = this.surfaceImg.naturalHeight || this.surfaceImg.height;
      ctx.drawImage(
        this.surfaceImg,
        (qm.ox / KV.workW) * iw,
        (qm.oy / KV.workH) * ih,
        (qm.w / KV.workW) * iw,
        (qm.h / KV.workH) * ih,
        ox,
        oy,
        ww,
        wh
      );
    } else {
      ctx.fillStyle = "#334155";
      ctx.fillRect(ox, oy, ww, wh);
    }

    ctx.strokeStyle = "rgba(245, 158, 11, 0.9)";
    ctx.lineWidth = 4;
    ctx.strokeRect(ox, oy, ww, wh);

    if (this.quadrant !== "full") {
      ctx.save();
      ctx.fillStyle = "rgba(15, 23, 42, 0.85)";
      ctx.fillRect(ox + 8, Math.max(4, oy - 32), 148, 24);
      ctx.fillStyle = "#fde68a";
      ctx.font = "bold 14px sans-serif";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(qm.label, ox + 16, Math.max(16, oy - 20));
      ctx.restore();
    }

    // 좌우 수납 패널 (둥근 덮개·고리·이름표는 buildToolRack에서 3D로 얹는다).
    // 칸 자리는 실물 좌표(세로 2~150 mm)라 작업면보다 짧다. 틀은 작업면 높이(0~200 mm)에 맞춘 패널 하나로 그린다
    ctx.save();
    const drawPanel = (x0: number, x1: number, caption: string) => {
      const [rx0, ry0] = this.workToCanvasPx(x0, 0);
      const [rx1, ry1] = this.workToCanvasPx(x1, KV.workH);
      ctx.fillStyle = "#0f172a"; // 불투명: 바깥 빗금이 패널 안으로 비치지 않게
      ctx.fillRect(rx0, ry0, rx1 - rx0, ry1 - ry0);
      ctx.strokeStyle = "rgba(100, 116, 139, 0.75)";
      ctx.lineWidth = 2;
      ctx.strokeRect(rx0, ry0, rx1 - rx0, ry1 - ry0);
      ctx.fillStyle = "rgba(148, 163, 184, 0.8)";
      ctx.font = "bold 13px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const [, cy] = this.workToCanvasPx(0, 178);
      ctx.fillText(caption.split("").join(" "), (rx0 + rx1) / 2, cy);
    };
    drawPanel(302, 378, "TOOL RACK");
    drawPanel(KV.workW - 378, KV.workW - 302, "INSPECTION");
    ctx.restore();

    this.screenTex.needsUpdate = true;
    this.refreshReliefTexture();
  }

  /** 수납 칸 덮개 위 이름표 (위: 칸 번호·장비 번호, 아래: 이름) */
  private addPadLabel(x: number, y: number, top: string, name: string): void {
    const cv = document.createElement("canvas");
    cv.width = 256;
    cv.height = 256;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#f59e0b";
    ctx.font = "bold 44px sans-serif";
    ctx.fillText(top, 128, 92);
    ctx.fillStyle = "#e2e8f0";
    let size = 40;
    do {
      ctx.font = `bold ${size}px sans-serif`;
      size -= 2;
    } while (ctx.measureText(name).width > 196 && size > 16);
    ctx.fillText(name, 128, 150);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    this.extraTextures.push(tex);
    const label = new THREE.Mesh(
      new THREE.PlaneGeometry(0.0255, 0.0255),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
    );
    label.rotation.z = PI / 2;
    label.position.set(x, y, KV.bodyH + 0.0017);
    this.toolRackGroup.add(label);
  }

  private buildToolRack(): void {
    this.root.add(this.toolRackGroup);

    const anodizedMat = new THREE.MeshStandardMaterial({ color: 0x26303d, roughness: 0.48, metalness: 0.62 });
    const padMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.88, metalness: 0.05 });
    // (수납식: 받침판·기둥·레일 같은 거치대 프레임은 두지 않는다. 화면 위에는 칸 덮개·고리와 상태등만 남는다)
    const railZ = KV.bodyH + 0.0012;
    // 칸이 36 × 34 mm라, 고리 바깥지름을 칸 짧은 변의 94%(32 mm)에 맞춘다
    const collarGeo = new THREE.TorusGeometry(0.01428, 0.00172, 10, 28);
    const padGeo = new THREE.CylinderGeometry(0.0132, 0.0132, 0.0014, 20);
    const ledGeo = new THREE.SphereGeometry(0.0025, 12, 12);

    for (const slot of TOOL_RACK_SLOTS) {
      if (slot.toolId === INSPECTOR_TOOL) continue; // 실제 칸이 없는 자리표시 (장비별 칸은 아래에서 따로 만든다)
      const slotRoot = this.workToRoot(slot.bxMm, slot.byMm, 0);

      const pad = new THREE.Mesh(padGeo, padMat);
      pad.rotation.x = PI / 2;
      pad.position.set(slotRoot.x, slotRoot.y, KV.bodyH + 0.0008);
      this.toolRackGroup.add(pad);

      // 고리는 칸마다 재질을 따로 둔다: 로봇이 물고 있는 칸은 주황으로 바꿔 보여 준다 (평면 화면과 같은 표시)
      const collarMat = anodizedMat.clone();
      this.rackCollarMats[slot.toolId] = collarMat;
      const collar = new THREE.Mesh(collarGeo, collarMat);
      collar.position.set(slotRoot.x, slotRoot.y, railZ);
      this.toolRackGroup.add(collar);
      // 좌우 8칸씩 대칭: 왼쪽(검사 장비 쪽)에도 같은 자리에 덮개와 고리를 둔다
      const mirror = this.workToRoot(KV.workW - slot.bxMm, slot.byMm, 0);
      const mPad = pad.clone();
      mPad.position.set(mirror.x, mirror.y, KV.bodyH + 0.0008);
      const mCollarMat = anodizedMat.clone();
      const mirrorInsp = REVOLVER_SLOTS[slot.slotNo - 1];
      const mirrorKey = mirrorInsp ? inspKey(mirrorInsp.id) : slot.slotNo === 7 ? "pen_v41" : "";
      if (mirrorKey) this.rackCollarMats[mirrorKey] = mCollarMat;
      const mCollar = new THREE.Mesh(collarGeo, mCollarMat);
      mCollar.position.set(mirror.x, mirror.y, railZ);
      this.toolRackGroup.add(mPad, mCollar);
      this.addPadLabel(slotRoot.x, slotRoot.y, `T${slot.slotNo}`, PAD_LABELS[slot.toolId] ?? "");
      // 왼쪽 7번 자리는 펜 모사 버튼 (평면 태블릿 화면과 같은 자리)
      if (slot.slotNo === 7) this.addPadLabel(mirror.x, mirror.y, "PEN", PAD_LABELS.pen_v41);

      const ledMat = new THREE.MeshBasicMaterial({ color: 0x334155 });
      const led = new THREE.Mesh(ledGeo, ledMat);
      led.position.set(slotRoot.x - 0.0135, slotRoot.y - 0.0145, KV.bodyH + 0.002);
      this.toolRackGroup.add(led);
      this.rackLedMats[slot.toolId] = ledMat;

      const slotGrp = new THREE.Group();
      slotGrp.position.set(slotRoot.x, slotRoot.y, RACK_DECK_Z);
      this.toolRackGroup.add(slotGrp);
      this.rackSlots[slot.toolId] = slotGrp;
      this.slotBaseZ[slot.toolId] = slotGrp.position.z;
      this.slotLift[slot.toolId] = 0;
    }

    // 롤식 용제 와이퍼 (국부 탈지): 코드로 만든 모델을 제 칸(T1)에 수납
    const wiper = buildSolventWiperTool();
    const wMeta = END_EFFECTOR_CATALOG.find((t) => t.id === WIPER);
    if (wMeta) wMeta.tcpMm = [0, 0, wiper.tcpZmm];
    this.wiperTool = wiper;
    applyDeviceSurfaceFX(wiper.group, 3);
    this.applyStowClip(wiper.group);
    wiper.update(getWiperState(), false);
    this.toolGroups[WIPER] = wiper.group;
    this.rackSlots[WIPER]?.add(wiper.group);

    // 검사기(만능 검사기)를 만들어 바로 제 자리에 둔다 (T 번호 없음)
    const multi = buildMultiInspectorTool();
    const t8Meta = END_EFFECTOR_CATALOG.find((t) => t.id === "08_multi_inspector");
    if (t8Meta) t8Meta.tcpMm = [0, 0, multi.tcpZmm];
    this.multiInspector = multi;
    applyDeviceSurfaceFX(multi.group, 5);
    for (const inst of Object.values(multi.instruments)) applyDeviceSurfaceFX(inst, 5);
    this.toolGroups[INSPECTOR_TOOL] = multi.group;
    this.extraTextures.push(...multi.textures);
    // 검사 장비 6종: 장비마다 수납 칸 하나 (덮개·고리는 위에서 만든 것과 같은 검은색, 상태등만 추가)
    for (const rs of REVOLVER_SLOTS) {
      const inst = multi.instruments[rs.id];
      this.applyStowClip(inst);
      const [bx, by] = INSP_SLOT_POS[rs.id];
      const pos = this.workToRoot(bx, by, 0);
      this.addPadLabel(pos.x, pos.y, rs.id, PAD_LABELS[rs.id] ?? "");
      const ledMat = new THREE.MeshBasicMaterial({ color: 0x334155 });
      const led = new THREE.Mesh(ledGeo, ledMat);
      led.position.set(pos.x - 0.0135, pos.y - 0.0145, KV.bodyH + 0.002); // 오른쪽 공구 칸과 같은 모서리
      this.rackLedMats[inspKey(rs.id)] = ledMat;
      const slotGrp = new THREE.Group();
      slotGrp.position.set(pos.x, pos.y, RACK_DECK_Z);
      slotGrp.add(inst);
      this.toolRackGroup.add(led, slotGrp);
      this.rackSlots[inspKey(rs.id)] = slotGrp;
      this.slotBaseZ[inspKey(rs.id)] = RACK_DECK_Z;
      this.slotLift[inspKey(rs.id)] = 0;
    }
    this.applySlotLifts();
  }

  /** 검사 장비를 손목 그릇(검사기 공구 그룹)에 옮겨 단다 */
  private mountInsp(id: RevolverSlotId): void {
    const mi = this.multiInspector;
    if (!mi) return;
    if (this.mountedInsp && this.mountedInsp !== id) this.parkInsp();
    const inst = mi.instruments[id];
    inst.position.set(0, 0, 0);
    inst.rotation.set(0, 0, 0);
    mi.group.add(inst);
    this.mountedInsp = id;
    mi.activeIdx = Math.max(0, REVOLVER_SLOTS.findIndex((r) => r.id === id));
  }

  /** 손목의 검사 장비를 제 수납 칸에 돌려놓는다 */
  private parkInsp(): void {
    const mi = this.multiInspector;
    const id = this.mountedInsp;
    if (!mi || !id) return;
    const inst = mi.instruments[id];
    inst.position.set(0, 0, 0);
    inst.rotation.set(0, 0, 0);
    this.rackSlots[inspKey(id)]?.add(inst);
    this.mountedInsp = null;
  }

  /** 지금 단계에서 써야 할 검사 장비 (전공정 단계가 정하지 않으면 쓰던 것 그대로) */
  private desiredInsp(): RevolverSlotId {
    const stKey = this.pipeline?.running ? this.pipeline.stages[this.pipeline.stageIdx]?.key ?? "" : "";
    return NODE_INSP[stKey] ?? this.mountedInsp ?? this.nextInsp;
  }

  /** 검사기를 단 채로 검사 장비만 바꿔 끼운다 (쓰던 것 반납 → 새 것 집기) */
  private startInspSwap(to: RevolverSlotId): void {
    if (this.atcExchange || !this.mountedInsp || this.mountedInsp === to) return;
    this.toolEffects.resetTransientState();
    this.lastTrailPt = null;
    this.atcExchange = {
      fromToolId: INSPECTOR_TOOL,
      toToolId: INSPECTOR_TOOL,
      fromInsp: this.mountedInsp,
      toInsp: to,
      phase: "retract",
      elapsed: 0,
      fast: true,
      phaseDur: 0.22 * 0.68,
      label: "ATC: 작업 상승 (Retract)",
    };
    const retractTp = this.workToRoot(this.lastWorkPos[0], this.lastWorkPos[1], 36);
    const res = this.solveIK(this.targetQ, retractTp, new V3(0, 0, -1));
    this.targetQ = res.q;
    this.ikErrMm = res.errMm;
    this.contactActive = false;
    this.targetMarker.visible = false;
    this.updateRackLeds();
  }

  /** 이 물체의 재질에 화면 높이 절단면을 건다 (화면 아래로 내려간 부분은 안 보임) */
  private applyStowClip(obj: THREE.Object3D): void {
    obj.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!m) return;
      for (const mat of Array.isArray(m) ? m : [m]) mat.clippingPlanes = [this.stowClip];
    });
  }

  /** 칸 높이를 slotLift에 맞춘다. 완전히 내려간 칸은 아예 그리지 않는다 */
  private applySlotLifts(): void {
    for (const [key, grp] of Object.entries(this.rackSlots)) {
      const lift = this.slotLift[key] ?? 0;
      const e = lift * lift * (3 - 2 * lift);
      grp.position.z = (this.slotBaseZ[key] ?? grp.position.z) - (1 - e) * STOW_DROP;
      grp.visible = lift > 0.001;
    }
  }

  /** 교체에 쓰이는 칸만 올리고 나머지는 내린다. 반환: 필요한 칸이 다 올라왔는지 */
  private stepSlotLifts(dt: number): boolean {
    const ex = this.atcExchange;
    let ready = true;
    let moved = false;
    const wanted = new Set<string>();
    if (ex) {
      for (const [tool, insp] of [[ex.fromToolId, ex.fromInsp], [ex.toToolId, ex.toInsp]] as const) {
        if (tool === INSPECTOR_TOOL) {
          if (insp) wanted.add(inspKey(insp));
        } else wanted.add(tool);
      }
    }
    for (const key of Object.keys(this.rackSlots)) {
      const want = wanted.has(key) ? 1 : 0;
      const cur = this.slotLift[key] ?? 0;
      if (cur !== want) {
        const step = dt / STOW_LIFT_SEC;
        this.slotLift[key] = want > cur ? Math.min(1, cur + step) : Math.max(0, cur - step);
        moved = true;
      }
      if (want === 1 && this.slotLift[key] < 1) ready = false;
    }
    if (moved) this.applySlotLifts();
    return ready;
  }

  private updateRackLeds(): void {
    const ex0 = this.atcExchange;
    // 고리 강조: 지금 고른 공구(검사기는 고른 장비, 공구 없음은 펜) 칸만 주황
    const pickedKey =
      this.activeToolId === INSPECTOR_TOOL && this.mountedInsp ? inspKey(this.mountedInsp) : this.activeToolId;
    for (const [key, mat] of Object.entries(this.rackCollarMats)) {
      const on = key === pickedKey;
      mat.color.setHex(on ? 0xf59e0b : 0x26303d);
      mat.emissive.setHex(on ? 0x7a4a05 : 0x000000);
    }
    for (const rs of REVOLVER_SLOTS) {
      const mat = this.rackLedMats[inspKey(rs.id)];
      if (!mat) continue;
      if (ex0 && (rs.id === ex0.fromInsp || rs.id === ex0.toInsp)) mat.color.setHex(0xf59e0b);
      else if (rs.id === this.mountedInsp) mat.color.setHex(0x334155);
      else mat.color.setHex(0x10b981);
    }
    for (const slot of TOOL_RACK_SLOTS) {
      const mat = this.rackLedMats[slot.toolId];
      if (!mat) continue;
      if (
        this.atcExchange &&
        (slot.toolId === this.atcExchange.fromToolId || slot.toolId === this.atcExchange.toToolId)
      ) {
        mat.color.setHex(0xf59e0b);
      } else if (slot.toolId === this.mountedToolId) {
        mat.color.setHex(0x334155);
      } else {
        mat.color.setHex(0x10b981);
      }
    }
  }

  private attachToolToWrist(toolId: string): void {
    this.mountedToolId = toolId;
    const isPen = toolId === "pen_v41";
    this.v4Group.visible = isPen;
    this.atcGroup.visible = !isPen;
    this.atcWristAdapter.visible = !isPen;

    if (toolId === INSPECTOR_TOOL) this.mountInsp(this.nextInsp);
    const grp = this.toolGroups[toolId];
    if (grp) {
      grp.position.set(0, 0, 0);
      grp.rotation.set(0, 0, 0);
      grp.visible = true;
      this.activeToolGroup.add(grp);
    }

    const [tx, ty, tz] = this.tcpOf(toolId);
    this.effTip.position.set(tx / 1000, ty / 1000, tz / 1000);
    this.effBack.position.set(tx / 1000, ty / 1000, tz / 1000 + 0.01);
    this.updateRackLeds();
  }

  /** 커플러 도킹 목표점 (lift: 도크 위로 띄우는 높이, m) */
  private dockPoint(slot: { toolId: string; bxMm: number; byMm: number }, lift: number, insp?: RevolverSlotId): THREE.Vector3 {
    const [bx, by] = slot.toolId === INSPECTOR_TOOL ? INSP_SLOT_POS[insp ?? this.nextInsp] : [slot.bxMm, slot.byMm];
    const p = this.workToRoot(bx, by, 0);
    p.z = RACK_DECK_Z + lift;
    return p;
  }

  private parkToolInRack(toolId: string): void {
    if (toolId === INSPECTOR_TOOL) {
      this.parkInsp(); // 그릇(검사기 그룹)은 비워 두고 장비만 제 칸으로
      return;
    }
    const grp = this.toolGroups[toolId];
    const slotGrp = this.rackSlots[toolId];
    const slotMeta = TOOL_RACK_SLOTS.find((s) => s.toolId === toolId);
    if (grp && slotGrp && slotMeta) {
      grp.position.set(0, 0, 0);
      grp.rotation.set(0, 0, slotMeta.dockYaw);
      grp.visible = true;
      slotGrp.add(grp);
    }
    const cone = this.coneMeshes[toolId];
    if (cone) cone.visible = false;
  }

  private syncToolMountingImmediate(targetToolId: string): void {
    for (const slot of TOOL_RACK_SLOTS) {
      if (slot.toolId !== targetToolId) {
        this.parkToolInRack(slot.toolId);
      }
    }
    this.attachToolToWrist(targetToolId);
  }

  private solveAtcCouplerPose(tpRoot: THREE.Vector3): void {
    const keepTip = this.effTip.position.clone();
    const keepBack = this.effBack.position.clone();
    this.effTip.position.set(0, 0, 0);
    this.effBack.position.set(0, 0, 0.01);
    const res = this.solveIK(this.targetQ, tpRoot, new V3(0, 0, -1));
    this.targetQ = res.q;
    this.ikErrMm = res.errMm;
    this.effTip.position.copy(keepTip);
    this.effBack.position.copy(keepBack);
  }

  /** 라벨 표시 켜기/끄기 (classes = 보여 줄 결함 종류, null이면 끔) */
  setLabelOverlay(classes: string[] | null): void {
    this.labelClasses = classes ? new Set(classes) : null;
    // 0.8초마다 불린다. 그대로면 건너뛴다: 다시 그리면 태블릿용 판 그림을 GPU에서 읽어 오느라 화면이 멈칫한다
    const key = JSON.stringify([classes, this.activeTileId, this.getLabelBoxes()]);
    if (key === this.labelOverlayKey) return;
    this.labelOverlayKey = key;
    this.redrawMarksOverlay();
  }

  /** 작업 경로 보기: 전공정이 돌고 있을 때 지금 단계의 공구 경로 (판 mm). 작업 중이 아니면 null */
  /**
   * 수퍼바이저 형식(schema.PlannedTask)으로 지금 판의 전공정 경로를 내보낸다 (backend/supervisor/contract.json 대응표).
   * 전공정이 돌고 있으면 그 단계들, 아니면 지금 결함으로 새로 만든 단계들. 경로는 바꾸지 않고 모양만 옮김.
   */
  exportPlannedTasks(): SupervisorPlannedTask[] {
    this.ensureBaseSurface();
    const stages = this.pipeline?.stages
      ?? buildFullProcessStages(this.perceivedDefects, this.baseSurface?.beadLines, this.baseSurface?.bareGrid, this.baseSurface);
    if (!isMirroredTile(this.activeTileId)) return stagesToPlannedTasks(stages, this.perceivedDefects);
    // 좌현 칸: 웹은 판을 좌우 반전해서 다루므로, 수퍼바이저(원래 사진 기준)로 내보낼 때 다시 뒤집는다
    const W = 300;
    const mStages = stages.map((st) => ({
      ...st,
      segments: st.segments.map((sg) => ({ ...sg, points: sg.points.map(([x, y]) => [W - x, y] as [number, number]) })),
    }));
    const mDefects = this.perceivedDefects.map((d) => ({ ...d, boxMm: mirrorBoxMm(d.boxMm, W) }));
    return stagesToPlannedTasks(mStages, mDefects);
  }

  getPathPreview(): {
    label: string;
    segs: { kind: "point" | "line" | "area"; pts: [number, number][]; done: boolean; current: boolean }[];
    bounds?: [number, number, number, number][];
  } | null {
    if (!this.pipeline || !this.pipeline.running) return null;
    const stage = this.pipeline.stages[this.pipeline.stageIdx];
    if (!stage) return null;
    const segIdx = this.pipeline.segIdx;
    const um = QUADRANT_META[this.pipeline.quadrant];
    return {
      label: stage.shortLabel,
      // 작업 경계: 단계가 자국을 남기는 영역 (없으면 작업 구역 전체)
      bounds: (stage.clipRects?.length ? stage.clipRects : [[um.ox, um.oy, um.ox + um.w, um.oy + um.h]]).map(
        (r) => [r[0], r[1], r[2], r[3]] as [number, number, number, number]
      ),
      segs: stage.segments.map((sg, i) => ({
        kind: sg.kind,
        pts: sg.points.map(([x, y]) => [x, y] as [number, number]),
        done: i < segIdx,
        current: i === segIdx,
      })),
    };
  }

  /**
   * 지금 단계가 처리하는 결함 종류 (라벨 표시용). 전공정이 돌고 있지 않으면 null.
   * 같은 공구라도 단계마다 대상이 다르다 (그라인더: B2는 스패터만, B3는 비드·러그·마킹만).
   */
  getWorkingTargetClasses(): string[] | null {
    if (!this.pipeline || !this.pipeline.running) return null;
    const st = this.pipeline.stages[this.pipeline.stageIdx];
    if (!st) return [];
    switch (st.key) {
      case "b0_degrease":
        return ["oil"];
      case "b1_slag":
        return ["slag"];
      case "b2_spatter":
        return ["spatter"];
      case "b3_bead":
        return ["excess_weld", "lug_mark", "marking"];
      case "b5_rust":
        return ["white_rust"];
      case "b6_q1_blast":
        // 블라스트: 앞 단계에서 남은 결함 중 블라스트로 떨어지는 것
        return ["slag", "spatter", "excess_weld", "lug_mark", "marking", "white_rust", "oil"].filter((c) => canToolRemove(c, st.toolId));
      default:
        return [];
    }
  }

  /** 지금 작업 중인 공구: 전공정이 돌고 있으면 그 단계 공구, 아니면 null */
  getWorkingToolId(): string | null {
    if (!this.pipeline || !this.pipeline.running) return null;
    return this.pipeline.stages[this.pipeline.stageIdx]?.toolId ?? null;
  }

  /** 지금 판의 라벨 상자 전부 (판 mm) */
  getLabelBoxes(): LabelBox[] {
    return this.perceivedDefects.map((d) => ({
      cls: d.cls,
      box: d.boxMm,
      removed: d.removed,
      source: (d as { source?: string }).source,
    }));
  }

  private redrawMarksOverlay(): void {
    const ctx = this.marksCanvas.getContext("2d");
    if (!ctx) return;
    this.plateFrameDirty = true;
    ctx.clearRect(0, 0, this.marksCanvas.width, this.marksCanvas.height);

    const qm = QUADRANT_META[this.quadrant];
    const toVis = (xMm: number, yMm: number): [number, number] =>
      this.workToCanvasPx(((xMm - qm.ox) / qm.w) * KV.workW, ((yMm - qm.oy) / qm.h) * KV.workH);

    const [wx0, wy0] = this.workToCanvasPx(0, 0);
    const [wx1, wy1] = this.workToCanvasPx(KV.workW, KV.workH);
    ctx.save();
    ctx.beginPath();
    ctx.rect(wx0, wy0, wx1 - wx0, wy1 - wy0);
    ctx.clip();

    // 라벨 표시: 고른 종류의 바운딩 박스 (YOLO 시연과 따로 켠다)
    if (this.labelClasses) {
      const shown = this.perceivedDefects.filter((d) => this.labelClasses!.has(d.cls));
      const tagged = pickLabelTagIndices(shown.map((d) => ({ cls: d.cls, box: d.boxMm as [number, number, number, number] })));
      for (let di = 0; di < shown.length; di++) {
        const d = shown[di];
        const meta = LABEL_CLASS_META[d.cls];
        const col = meta?.color ?? "#fbbf24";
        const [x0, y0] = toVis(d.boxMm[0], d.boxMm[1]);
        const [x1, y1] = toVis(d.boxMm[2], d.boxMm[3]);
        const rw = Math.max(4, x1 - x0), rh = Math.max(4, y1 - y0);
        ctx.save();
        ctx.globalAlpha = d.removed ? 0.35 : 1;
        if (d.removed) ctx.setLineDash([4, 4]);
        ctx.fillStyle = col;
        ctx.globalAlpha *= 0.12;
        ctx.fillRect(x0, y0, rw, rh);
        ctx.globalAlpha = d.removed ? 0.35 : 1;
        ctx.strokeStyle = col;
        ctx.lineWidth = d.cls === "spatter" ? 1.5 : 2.5;
        ctx.strokeRect(x0, y0, rw, rh);
        if (d.cls !== "spatter" && tagged.has(di)) {
          ctx.setLineDash([]);
          ctx.font = "bold 10px sans-serif";
          const txt = (meta?.ko ?? d.cls) + (d.removed ? " ✓" : "");
          const tw = ctx.measureText(txt).width;
          const ly = Math.max(wy0 + 14, y0 - 2);
          ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
          ctx.fillRect(x0, ly - 12, tw + 6, 13);
          ctx.fillStyle = col;
          ctx.fillText(txt, x0 + 3, ly - 2);
        }
        ctx.restore();
      }
    }

    if (this.yoloOverlayActive && this.activeZoneSpec) {
      // 1. Protected intact blue/red hull paint zones (never blasted/primed)
      this.activeZoneSpec.protectedPaintRects.forEach((r, idx) => {
        const [x0, y0] = toVis(r[0], r[1]);
        const [x1, y1] = toVis(r[2], r[3]);
        ctx.fillStyle = "rgba(239, 68, 68, 0.14)";
        ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
        ctx.save();
        ctx.setLineDash([7, 5]);
        ctx.strokeStyle = "rgba(239, 68, 68, 0.78)";
        ctx.lineWidth = 2;
        ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
        ctx.restore();
        if (idx === 0) {
          ctx.save();
          ctx.font = "bold 11px monospace";
          const label = "비작업 · 정상 도장면 보호";
          const tw = ctx.measureText(label).width;
          ctx.fillStyle = "rgba(127, 29, 29, 0.85)";
          ctx.fillRect(x0 + 6, y0 + 6, tw + 10, 17);
          ctx.fillStyle = "#fecaca";
          ctx.fillText(label, x0 + 11, y0 + 18);
          ctx.restore();
        }
      });

      // 2. Bare-steel T-shaped grey weld zone (exclusive blasting/primer boundary)
      for (const r of this.activeZoneSpec.blastClipRects) {
        const [x0, y0] = toVis(r[0], r[1]);
        const [x1, y1] = toVis(r[2], r[3]);
        ctx.save();
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = "rgba(34, 211, 238, 0.88)";
        ctx.lineWidth = 2;
        ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
        ctx.restore();
      }
      {
        const [lx, ly] = toVis(20, 145.5);
        ctx.save();
        ctx.font = "bold 11px monospace";
        const tag = "나철 회색영역 (블라스팅·프라이머 전용)";
        const tw = ctx.measureText(tag).width;
        ctx.fillStyle = "rgba(8, 47, 73, 0.88)";
        ctx.fillRect(lx, ly - 17, tw + 10, 16);
        ctx.fillStyle = "#67e8f9";
        ctx.fillText(tag, lx + 5, ly - 5);
        ctx.restore();
      }

      // 3. YOLO detected defect boxes (color-coded by class, cleared -> subtle green)
      const clsColors: Record<string, string> = {
        oil: "#c084fc",
        slag: "#fb923c",
        excess_weld: "#f87171",
        lug_mark: "#facc15",
        marking: "#22d3ee",
        white_rust: "#a3e635",
        spatter: "#fbbf24",
      };
      const scoped = this.perceivedDefects.filter((d) => d.inScope);
      let remTotal = 0;
      let remSpatter = 0;

      for (const d of scoped) {
        const [x0, y0] = toVis(d.boxMm[0], d.boxMm[1]);
        const [x1, y1] = toVis(d.boxMm[2], d.boxMm[3]);
        const rw = Math.max(4, x1 - x0);
        const rh = Math.max(4, y1 - y0);
        if (d.removed) {
          ctx.fillStyle = "rgba(34, 197, 94, 0.05)";
          ctx.fillRect(x0, y0, rw, rh);
          ctx.strokeStyle = "rgba(34, 197, 94, 0.24)";
          ctx.lineWidth = 1.2;
          ctx.strokeRect(x0, y0, rw, rh);
        } else {
          remTotal++;
          if (d.cls === "spatter") remSpatter++;
          const col = clsColors[d.cls] ?? "#fbbf24";
          ctx.strokeStyle = col;
          ctx.lineWidth = d.cls === "spatter" ? 1.5 : 2;
          ctx.strokeRect(x0, y0, rw, rh);
          if (d.cls !== "spatter") {
            ctx.save();
            ctx.font = "bold 10px monospace";
            const txt = `${d.cls} ${d.confidence.toFixed(2)}`;
            const tw = ctx.measureText(txt).width;
            const ly = Math.max(wy0 + 26, y0 - 2);
            ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
            ctx.fillRect(x0, ly - 12, tw + 6, 13);
            ctx.fillStyle = col;
            ctx.fillText(txt, x0 + 3, ly - 2);
            ctx.restore();
          }
        }
      }

      // 4. YOLO scanline (during Perception scan stage) + Top-left HUD status pill
      const curStage = this.pipeline ? this.pipeline.stages[this.pipeline.stageIdx] : undefined;
      if (this.pipeline?.running && curStage?.key === "yolo_detect") {
        const scanY = wy0 + (wy1 - wy0) * this.yoloScanFrac;
        const grad = ctx.createLinearGradient(0, scanY - 36, 0, scanY);
        grad.addColorStop(0, "rgba(34, 211, 238, 0)");
        grad.addColorStop(1, "rgba(34, 211, 238, 0.22)");
        ctx.fillStyle = grad;
        ctx.fillRect(wx0, scanY - 36, wx1 - wx0, 36);
        ctx.strokeStyle = "#22d3ee";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(wx0, scanY);
        ctx.lineTo(wx1, scanY);
        ctx.stroke();
      }

      const isPass =
        this.pipeline?.completed ||
        (this.pipeline?.running && curStage?.key === "e4_e5_qa");
      const hudText =
        this.pipeline?.running && curStage?.key === "yolo_detect"
          ? `CAM-1 YOLO 인지 · P-c25-r03 좌하(Q3) · 7클래스 ${scoped.length}건`
          : isPass
            ? "E4·E5 품질 판정 PASS · 잔류 결함 0건 · 마감 완료"
            : `YOLO 인지 잔류 ${remTotal}/${scoped.length} · spatter ×${remSpatter} (0.96)`;

      ctx.save();
      ctx.font = "bold 12px monospace";
      const hudW = ctx.measureText(hudText).width;
      ctx.fillStyle = isPass ? "rgba(6, 78, 59, 0.92)" : "rgba(15, 23, 42, 0.90)";
      ctx.fillRect(wx0 + 8, wy0 + 8, hudW + 16, 22);
      ctx.strokeStyle = isPass ? "#10b981" : "#22d3ee";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(wx0 + 8, wy0 + 8, hudW + 16, 22);
      ctx.fillStyle = isPass ? "#6ee7b7" : "#a5f3fc";
      ctx.fillText(hudText, wx0 + 16, wy0 + 23);
      ctx.restore();

      ctx.restore();
      this.marksTex.needsUpdate = true;
      return;
    }

    ctx.restore();
    this.marksTex.needsUpdate = true;
  }

  /** 도구 자국: 이 도구로 안 떨어지는 결함은 보호하고, 방금 떨어진 결함 자리에는 도구별 자국을 남긴다 */
  private strokeSurface(fctx: CanvasRenderingContext2D, params: Parameters<typeof applyToolSurfaceStroke>[1]): void {
    applyToolSurfaceStroke(fctx, {
      ...params,
      // 오염 저장소가 있으면 결함 무늬는 그 층이 판 위에 따로 그린다 → 작업 캔버스에서 결함 상자를 통째로 비워 둘 필요가 없다.
      // 상자째 보호하면 블라스트가 러그 자국·덧살·기름 상자 둘레의 맨 강판까지 비워 갈색 네모·막대가 남았다 (외판 실물 6~8차, R41)
      protectBoxesMm: this.contam ? [] : protectedDefectBoxes(this.activeDefects, params.toolId),
      maskBoxesMm: maskBoxes(this.activeDefects),
      grindRim: grindRimFor(params.toolId, params.x0Mm, params.y0Mm, params.x1Mm, params.y1Mm, params.pxPerMm, this.grindLean),
      pressure: params.pressure ?? this.toolPressure,
      dustCtx: null, // 분진은 오염 저장소(ContamField)가 GPU에서 뿌린다
    });
    stampRemovalMarks(fctx, this.activeDefects, 4);
  }



  private clearDustLayer(): void {
    this.contam?.clearType("dust");
    this.refreshVisibleWorkCanvas();
  }

  private refreshVisibleWorkCanvas(): void {
    const ctx = this.workCanvas.getContext("2d");
    if (!ctx) return;
    const qm = QUADRANT_META[this.quadrant];
    ctx.clearRect(0, 0, this.workCanvas.width, this.workCanvas.height);
    ctx.drawImage(
      this.fullWorkCanvas,
      qm.ox * 4,
      qm.oy * 4,
      qm.w * 4,
      qm.h * 4,
      0,
      0,
      this.workCanvas.width,
      this.workCanvas.height
    );
    ctx.drawImage(
      this.fullDustCanvas,
      qm.ox * 4,
      qm.oy * 4,
      qm.w * 4,
      qm.h * 4,
      0,
      0,
      this.workCanvas.width,
      this.workCanvas.height
    );
    this.workTex.needsUpdate = true;
    this.refreshReliefTexture();
  }

  /** 오염 저장소를 지금 판 이미지·결함 목록으로 새로 만들고, 이미 떨어진 결함은 바로 걷어 낸다 */
  private rebuildDefectLayers(): void {
    this.contam?.dispose();
    this.contam = null;
    if (this.baseSurface) {
      this.contam = new ContamField(this.renderer, this.baseSurface, this.activeDefects, 4, this.activeTileId);
      this.syncContamDefects();
      this.contam.sample();
    }
    setReliefDefects(this.baseSurface, this.contam?.relief ?? null, this.activeDefects);
    this.attachContamPlate();
    this.redrawBaseScreen();
    this.snapshotDirty = true;
    this.workDirty = true;
  }

  /** 판정상 다 떨어진 결함은 오염 저장소에서도 걷어 낸다 (한꺼번에 '제거됨'이 되는 경우) */
  private syncContamDefects(): void {
    if (!this.contam) return;
    const ids = this.activeDefects.filter((d) => d.removed && d.requiredTool !== "mask").map((d) => d.id);
    if (ids.length) this.contam.clearDefects(ids);
  }

  /** 오염 저장소 표본: 결함 progress·removed와 분진·염분 넓이를 GPU에서 읽어 맞춘다 */
  private sampleContam(): void {
    if (!this.contam) return;
    this.contam.sample();
    this.lastContamSampleMs = performance.now();
    if (applyContamSample(this.contam, this.activeDefects) > 0) {
      this.snapshotDirty = true;
      if (this.yoloOverlayActive || this.labelClasses) this.redrawMarksOverlay();
    }
  }

  /**
   * CAM-2(UV) 유분 검사: 작업 단위 안 기름 라벨 중 아직 남은 것 (오염 저장소에서 읽은 남은 픽셀 기준).
   * 기름막은 UV에서 형광으로 빛나므로, 남은 기름 픽셀이 있으면 그 라벨을 '유분 있음'으로 센다.
   */
  private uvOilCheck(): { left: ActiveDefect[]; total: number; ratio: number } {
    const oils = this.activeDefects.filter((d) => d.inScope && d.cls === "oil");
    let tot = 0, rem = 0;
    const left: ActiveDefect[] = [];
    for (const d of oils) {
      const all = this.contam?.totalOf(d.id) ?? 0;
      const r = this.contam?.remainingOf(d.id);
      tot += all;
      rem += r !== undefined ? r * all : d.removed ? 0 : all;
      if (!d.removed) left.push(d);
    }
    return { left, total: oils.length, ratio: tot ? rem / tot : 0 };
  }

  /** 공정 작업 단위(사분면) 안에서 그 오염이 10 mm 칸의 frac 이상 덮은 칸 (검사·재작업 경로용, 판 mm) */
  private contamCellsInUnit(type: "dust" | "salt", frac: number): Array<[number, number, number, number]> {
    if (!this.contam) return [];
    const qm = QUADRANT_META[this.pipeline?.quadrant ?? this.quadrant];
    return this.contam
      .cellsOver(type, 10, frac)
      .filter(([x0, y0, x1, y1]) => x0 >= qm.ox - 0.01 && y0 >= qm.oy - 0.01 && x1 <= qm.ox + qm.w + 0.01 && y1 <= qm.oy + qm.h + 0.01);
  }

  /** 3D 요철 판 재질에 오염 저장소의 합성 판을 입힌다 (없으면 예전 캔버스 텍스처) */
  private attachContamPlate(): void {
    const mat = this.reliefMesh?.material as THREE.MeshStandardMaterial | undefined;
    if (!mat) return;
    if (!this.contam) {
      if (mat.map !== this.reliefTex) { mat.map = this.reliefTex; mat.needsUpdate = true; }
      return;
    }
    const tex = this.contam.plate.texture;
    // 렌더 타깃 0행 = 판 위쪽 → v를 뒤집고, 보이는 사분면만.
    // 메시 위쪽(uv v=1)이 사분면 위쪽(oy), 아래쪽(v=0)이 oy+h가 되게 한다 (태블릿 화면과 같은 부분)
    const qm = QUADRANT_META[this.quadrant];
    tex.repeat.set(qm.w / KV.workW, -qm.h / KV.workH);
    tex.offset.set(qm.ox / KV.workW, (qm.oy + qm.h) / KV.workH);
    tex.needsUpdate = false;
    mat.map = tex;
    mat.needsUpdate = true;
    this.refreshReliefTexture();
  }

  /** 바뀐 게 있으면 합성 판을 다시 그림 (그리기 직전에 한 번) */
  private composeContamPlate(): void {
    const c = this.contam;
    if (!c || !c.plateDirty) return;
    this.plateFrameDirty = true;
    if (!this.contamWorkTex || this.contamWorkTex.image !== this.fullWorkCanvas) {
      this.contamWorkTex?.dispose();
      this.contamWorkTex = new THREE.CanvasTexture(this.fullWorkCanvas);
      this.contamWorkTex.colorSpace = THREE.SRGBColorSpace;
      this.contamWorkTex.generateMipmaps = false;
      this.contamWorkTex.minFilter = THREE.LinearFilter;
    }
    const overlays: THREE.Texture[] = [this.contamWorkTex];
    if (this.dftHeat) {
      if (!this.contamDftTex || this.contamDftTex.image !== this.dftHeat) {
        this.contamDftTex?.dispose();
        this.contamDftTex = new THREE.CanvasTexture(this.dftHeat);
        this.contamDftTex.colorSpace = THREE.SRGBColorSpace;
        this.contamDftTex.generateMipmaps = false;
        this.contamDftTex.minFilter = THREE.LinearFilter;
      }
      this.contamDftTex.needsUpdate = true;
      overlays.push(this.contamDftTex);
    }
    c.composePlate(overlays);
  }

  /** 요철 판 텍스처 = 판 표면(깨끗한 판 + 결함 레이어) + 작업 레이어 + 분진 레이어 */
  private refreshReliefTexture(): void {
    const ctx = this.reliefCanvas.getContext("2d");
    if (!ctx) return;
    const W = this.reliefCanvas.width, H = this.reliefCanvas.height;
    const qm = QUADRANT_META[this.quadrant];
    if (this.contam) {
      // 3D 판은 오염 저장소가 GPU에서 합성한다: 작업 레이어만 올려 보내고 합성은 그리기 직전에
      if (this.contamWorkTex) this.contamWorkTex.needsUpdate = true;
      this.contam.plateDirty = true;
      this.reliefDirty = true;
      return;
    }
    if (this.surfaceImg && this.surfaceImg.complete && this.surfaceImg.naturalWidth > 0) {
      const iw = this.surfaceImg.naturalWidth, ih = this.surfaceImg.naturalHeight;
      ctx.drawImage(this.surfaceImg, (qm.ox / KV.workW) * iw, (qm.oy / KV.workH) * ih, (qm.w / KV.workW) * iw, (qm.h / KV.workH) * ih, 0, 0, W, H);
    } else {
      ctx.fillStyle = "#334155";
      ctx.fillRect(0, 0, W, H);
    }
    ctx.drawImage(this.fullWorkCanvas, qm.ox * 4, qm.oy * 4, qm.w * 4, qm.h * 4, 0, 0, W, H);
    // DFT 색 지도: 보이는 판 그림 위에만 겹친다 (작업층·내보내기 그림에는 들어가지 않음)
    if (this.dftHeat) ctx.drawImage(this.dftHeat, qm.ox * 4, qm.oy * 4, qm.w * 4, qm.h * 4, 0, 0, W, H);
    this.reliefTex.needsUpdate = true;
    this.reliefDirty = true;
    this.plateFrameDirty = true;
  }

  /** 판 위 한 점(태블릿 mm)의 표면 높이(장면 mm): 비드는 +, 깎여 패인 곳은 − */
  private surfaceZMm(bxMm: number, byMm: number): number {
    const hm = surfaceHeightMap(this.baseSurface);
    if (!hm) return 0;
    const [pxMm, pyMm] = tabletToPlateMm(bxMm, byMm, this.quadrant);
    const k = hm.width / KV.workW;
    const ix = Math.max(0, Math.min(hm.width - 1, Math.round(pxMm * k)));
    const iy = Math.max(0, Math.min(hm.height - 1, Math.round(pyMm * k)));
    return Math.max(-(RELIEF_LIFT_MM - 0.3), hm.at(iy * hm.width + ix) * RELIEF_VIS);
  }

  /** 깎인 깊이·비드 높이를 요철 판 꼭짓점 높이로 (변한 뒤 최대 10번/초) */
  private updateReliefGeometry(now: number): void {
    if (!this.reliefMesh || !this.reliefDirty || now - this.lastReliefMs < 100) return;
    this.reliefDirty = false;
    this.lastReliefMs = now;
    const geo = this.reliefMesh.geometry as THREE.BufferGeometry;
    const pos = geo.getAttribute("position") as THREE.BufferAttribute;
    const uv = geo.getAttribute("uv") as THREE.BufferAttribute;
    const hm = surfaceHeightMap(this.baseSurface);
    const qm = QUADRANT_META[this.quadrant];
    const minZ = -(RELIEF_LIFT_MM - 0.3);
    for (let i = 0; i < pos.count; i++) {
      let z = 0;
      if (hm) {
        // uv (0,1)=판 왼쪽 위. 태블릿 mm → 판 mm → 높이 지도 픽셀
        const pxMm = qm.ox + uv.getX(i) * qm.w;
        const pyMm = qm.oy + (1 - uv.getY(i)) * qm.h;
        const k = hm.width / KV.workW;
        const ix = Math.max(0, Math.min(hm.width - 1, Math.round(pxMm * k)));
        const iy = Math.max(0, Math.min(hm.height - 1, Math.round(pyMm * k)));
        z = Math.max(minZ, hm.at(iy * hm.width + ix) * RELIEF_VIS);
      }
      pos.setZ(i, z / 1000);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
  }

  /** 실물 팔 자세를 받은 때 (ms). 실물 팔을 따라가는 동안 3D 공구는 자기 자리에 자국을 찍지 않는다 (R38) */
  private realArmAtMs = 0;
  /** 실물 팔 관절·펜 끝을 3D 팔에 넣을 때마다 부른다. 그동안 판 자국은 태블릿 펜 획만 남긴다:
   *  3D 공구 끝은 공구 길이 보정·지연 때문에 실물 펜과 어긋나고, 비접촉 공구(블라스트)는 펜을 든 채 옮겨 갈 때도
   *  분사점이 판에 닿은 것으로 보여 흰 띠 위를 지나가며 벗겼다 (외판 실물 6차) */
  noteRealArm(): void {
    this.realArmAtMs = performance.now();
  }

  private stampTrail(bxMm: number, byMm: number): void {
    if (bxMm < 0 || bxMm > KV.workW || byMm < 0 || byMm > KV.workH) return;
    if (this.trailSuppressed) return;
    if (performance.now() - this.realArmAtMs < 1500) {
      this.lastTrailPt = null;
      return;
    }
    // 태블릿(펜)에서 온 획이 있으면 그 획이 기준이다. 로봇 팔 끝이 늦게 따라오며 지나가는 자리나
    // IK 오차로 어긋난 자리에 또 깎으면 '작업 안 한 곳에 자국'이 생기므로, 최근 3초간은 따로 찍지 않는다.
    if (performance.now() - this.lastExternalStrokeMs < 3000) {
      this.lastTrailPt = [bxMm, byMm];
      return;
    }
    const fctx = this.fullWorkCanvas.getContext("2d");
    if (!fctx) return;

    const [x0, y0] = this.lastTrailPt ?? [bxMm, byMm];
    // 제자리에 머물러 있는 동안 계속 깎는 처리는 태블릿 펜에서만 한다 (로봇이 판에 닿은 채 쉬고 있을 때 구멍이 파이지 않게)
    if (this.lastTrailPt && Math.hypot(bxMm - x0, byMm - y0) < 0.35) {
      // 3D 화면에서 누르고 있는 동안 그라인더를 한 자리에 대고 있으면 머문 시간만큼 계속 깎인다
      const now = performance.now();
      if (!this.pressHeld || !TOOL_TILT_DEG[this.activeToolId] || now - this.lastDwellMs < DWELL_MS) return;
      this.lastDwellMs = now;
    }

    let fallbackNormal: [number, number] | undefined;
    if (this.activeToolId === "06_pressure_fed_stripe_brush") {
      const grp = this.toolGroups["06_pressure_fed_stripe_brush"];
      if (grp) {
        grp.getWorldQuaternion(this.tmpQuat);
        this.root.getWorldQuaternion(this.tmpAtcQuat).invert();
        this.tmpBrushAxisX.set(1, 0, 0).applyQuaternion(this.tmpQuat).applyQuaternion(this.tmpAtcQuat);
        const nLen = Math.hypot(this.tmpBrushAxisX.y, this.tmpBrushAxisX.x);
        if (nLen > 1e-4) {
          fallbackNormal = [this.tmpBrushAxisX.y / nLen, this.tmpBrushAxisX.x / nLen];
        }
      }
    }

    const qm = QUADRANT_META[this.quadrant];
    const [px0, py0] = tabletToPlateMm(x0, y0, this.quadrant);
    const [px1, py1] = tabletToPlateMm(bxMm, byMm, this.quadrant);
    const erased = this.eraseAlong(fctx, this.contamToolOverride ?? this.activeToolId, px0, py0, px1, py1);
    if (erased > 0) {
      this.snapshotDirty = true;
      this.workDirty = true;
      if (this.yoloOverlayActive || this.labelClasses) {
        this.redrawMarksOverlay();
      }
    }

    const activeClip = this.pipeline?.running
      ? this.pipeline.stages[this.pipeline.stageIdx]?.clipRects
      : undefined;

    // 분진은 오염 저장소가 뿌리고(그라인더·블라스트) 빨아들인다(진공): 위 eraseDefectsAlongStroke에서 처리됨
    const dustChanged = this.activeToolId === "05_vacuum_air_nozzle" || this.activeToolId === "04_blasting_nozzle" || this.activeToolId === "02_disc_grinder";
    if (this.activeToolId === "05_vacuum_air_nozzle" && (this.contam?.lastSample?.coverage[CONTAM_INDEX.dust] ?? 0) > 0.0005) {
      this.lastVacuumDustMs = performance.now();
    }

    if (this.activeToolId === "05_vacuum_air_nozzle") {
      this.lastTrailPt = [bxMm, byMm];
      if (!dustChanged) {
        return;
      }
      this.refreshVisibleWorkCanvas();
      this.workDirty = true;
      if (activeClip) {
        this.snapshotDirty = true;
      } else {
        this.snapshotDirty = true;
        this.callbacks.onWorkStroke?.({
          toolId: this.activeToolId,
          x0,
          y0,
          x1: bxMm,
          y1: byMm,
          contact: true,
          quadrant: this.quadrant,
          pressure: this.toolPressure,
        });
      }
      return;
    }

    this.strokeSurface(fctx, {
      toolId: this.activeToolId,
      x0Mm: px0 * qm.scale,
      y0Mm: py0 * qm.scale,
      x1Mm: px1 * qm.scale,
      y1Mm: py1 * qm.scale,
      pxPerMm: 4 / qm.scale,
      fallbackNormal,
      exactNormal: fallbackNormal,
      baseSurface: this.baseSurface,
      clipRectsMm: activeClip,
    });

    this.lastTrailPt = [bxMm, byMm];
    this.refreshVisibleWorkCanvas();
    this.workDirty = true;
    if (activeClip || dustChanged) {
      // Sync exact composited work + dust layer to tablet
      this.snapshotDirty = true;
    }
    if (!activeClip) {
      this.callbacks.onWorkStroke?.({
        toolId: this.activeToolId,
        x0,
        y0,
        x1: bxMm,
        y1: byMm,
        contact: true,
        quadrant: this.quadrant,
        pressure: this.toolPressure,
      });
    }
  }

  applyExternalStroke(
    toolId: string,
    x0Mm: number,
    y0Mm: number,
    x1Mm: number,
    y1Mm: number,
    strokeQuadrant: WorkQuadrant = "full",
    pressure?: number
  ): void {
    if (this.emergencyStopped) return;
    const fctx = this.fullWorkCanvas.getContext("2d");
    if (!fctx) return;
    const cx0 = Math.max(0, Math.min(KV.workW, x0Mm));
    const cy0 = Math.max(0, Math.min(KV.workH, y0Mm));
    const cx1 = Math.max(0, Math.min(KV.workW, x1Mm));
    const cy1 = Math.max(0, Math.min(KV.workH, y1Mm));
    const qm = QUADRANT_META[strokeQuadrant];
    const [px0, py0] = tabletToPlateMm(cx0, cy0, strokeQuadrant);
    const [px1, py1] = tabletToPlateMm(cx1, cy1, strokeQuadrant);

    const erased = this.eraseAlong(fctx, toolId, px0, py0, px1, py1);
    if (erased > 0) {
      this.snapshotDirty = true;
      this.workDirty = true;
    }

    this.strokeSurface(fctx, {
      toolId,
      x0Mm: px0 * qm.scale,
      y0Mm: py0 * qm.scale,
      x1Mm: px1 * qm.scale,
      y1Mm: py1 * qm.scale,
      pxPerMm: 4 / qm.scale,
      baseSurface: this.baseSurface,
      pressure,
    });
    if (toolId === "05_vacuum_air_nozzle" || toolId === "04_blasting_nozzle" || toolId === "02_disc_grinder") {
      if (toolId === "05_vacuum_air_nozzle") this.lastVacuumDustMs = performance.now();
      this.snapshotDirty = true; // 분진 변화(오염 저장소)를 태블릿에도
    }
    this.refreshVisibleWorkCanvas();
    this.workDirty = true;
    this.lastExternalStrokeMs = performance.now();
  }

  /** 실제 결함(칸 정답 라벨)을 받는다. 작업 중이 아니면 바로 다시 준비한다 */
  setTruthDefects(raw: RawTileDefect[] | null, tileId: string): void {
    this.truthRaw = raw ? { tileId, raw } : null;
    if (this.pipeline?.running) return;
    this.prepareDefects(this.surfaceImg);
    this.rebuildDefectLayers();
  }

  /** 실제·인식 결함 목록을 지금 판 그림으로 준비 (실제 라벨이 이 칸 것이 아니면 인식 = 실제) */
  private prepareDefects(img: HTMLImageElement | null, scopeRect?: RectMm): void {
    this.perceivedDefects = prepareActiveDefects(this.rawDefects, img, scopeRect);
    const truth = this.truthRaw && this.truthRaw.tileId === this.activeTileId ? this.truthRaw.raw : null;
    this.activeDefects = truth && !sameDefects(truth, this.rawDefects)
      ? prepareActiveDefects(truth, img, scopeRect)
      : this.perceivedDefects;
  }

  /** 이 실제 결함 자리를 로봇이 알고 있나 (인식 결함 상자와 겹침) */
  private perceivedOverlaps(d: ActiveDefect): boolean {
    const [a0, b0, a1, b1] = d.boxMm;
    return this.perceivedDefects.some((p) => p.cls === d.cls && p.boxMm[0] <= a1 && p.boxMm[2] >= a0 && p.boxMm[1] <= b1 && p.boxMm[3] >= b0);
  }

  /** 공구 한 획: 실제 결함은 결함 레이어(픽셀)로 떼어 내고, 로봇이 아는 결함은 진행만 센다 (✓ 표시·진행 수) */
  private eraseAlong(fctx: CanvasRenderingContext2D, toolId: string, px0: number, py0: number, px1: number, py1: number): number {
    const n = eraseDefectsAlongStroke(fctx, this.activeDefects, toolId, px0, py0, px1, py1, 4, this.contam);
    if (this.perceivedDefects !== this.activeDefects)
      eraseDefectsAlongStroke(fctx, this.perceivedDefects, toolId, px0, py0, px1, py1, 4, null, true);
    if (n > 0) setReliefDefects(this.baseSurface, this.contam?.relief ?? null, this.activeDefects); // 떨어진 만큼 돌기도 낮아짐
    return n;
  }

  setTileDefects(raw: RawTileDefect[], tileId?: string): void {
    this.rawDefects = raw;
    if (this.pipeline?.running && tileId && tileId === this.activeTileId) {
      return;
    }
    const um = QUADRANT_META[this.quadrant];
    const scopeRect: RectMm | undefined =
      this.pipeline?.mode === "q3_yolo"
        ? [0, 100, 150, 200]
        : this.quadrant !== "full"
          ? [um.ox, um.oy, um.ox + um.w, um.oy + um.h]
          : undefined;
    this.prepareDefects(this.surfaceImg, scopeRect);
    this.rebuildDefectLayers();
    if (this.pipeline?.running) {
      this.stopFullPipeline();
    }
  }

  private buildPipelineStatus(): PipelineStatus {
    const pl = this.pipeline;
    const removable = this.perceivedDefects.filter(
      (d) => d.inScope && d.requiredTool !== "mask"
    );
    const removedCount = removable.filter((d) => d.removed).length;
    if (!pl) {
      return {
        running: false,
        completed: false,
        stageIdx: 0,
        stageLabel: "대기",
        toolId: this.activeToolId,
        motionLabel: "-",
        fsmState: "Idle",
        quadrant: this.quadrant,
        overallPct: 0,
        removedCount,
        totalRemovable: removable.length,
        stages: [],
      };
    }
    const curStage = pl.stages[Math.min(pl.stageIdx, pl.stages.length - 1)];
    const stageFrac =
      pl.completed
        ? 1
        : curStage && curStage.segments.length > 0
          ? pl.segIdx / curStage.segments.length
          : 0.5;
    const overallPct = pl.completed
      ? 100
      : Math.min(99, Math.round(((pl.stageIdx + stageFrac) / pl.stages.length) * 100));

    return {
      running: pl.running,
      completed: pl.completed,
      stageIdx: pl.stageIdx,
      stageLabel: pl.completed ? "E4·E5 품질 판정 PASS · 15단계 전공정 완료" : curStage?.label ?? "",
      phase: curStage?.phase,
      node: curStage?.node,
      criteria: curStage?.criteria,
      inspector: curStage?.inspector,
      toolId: curStage?.toolId ?? this.activeToolId,
      motionLabel: curStage?.motionLabel ?? "-",
      fsmState: pl.completed ? "Completed" : curStage?.fsmState ?? "Execution",
      scenarioLabel: pl.scenarioLabel,
      yoloActive: this.yoloOverlayActive,
      quadrant: pl.quadrant,
      overallPct,
      removedCount,
      totalRemovable: removable.length,
      stages: pl.stages.map((st, idx) => ({
        idx,
        shortLabel: st.shortLabel,
        node: st.node,
        phase: st.phase,
        toolId: st.toolId,
        done: pl.completed || idx < pl.stageIdx,
        active: pl.running && idx === pl.stageIdx,
      })),
    };
  }

  private emitPipelineStatus(force = false): void {
    if (!this.pipeline) return;
    const now = performance.now();
    if (!force && now - this.pipeline.lastEmitMs < 140) return;
    this.pipeline.lastEmitMs = now;
    this.callbacks.onPipelineStatus?.(this.buildPipelineStatus());
  }

  /**
   * 전공정 시작. stagesOverride 를 주면 웹이 만든 단계를 그것으로 바꿔 재생한다
   * (수퍼바이저가 짠 경로 재생: supervisorPathsToStages). 화면 정보(단계 이름·칠 범위)는 웹 단계 것을 쓴다.
   */
  startFullPipeline(speed = 2, stagesOverride?: (web: PipelineStage[]) => PipelineStage[], label?: string): void {
    if (this.emergencyStopped) return;
    // 경로는 판 사진 분석(맨 강판 구역·용접선)으로만 만든다. 분석이 아직이면 끝난 뒤 시작 (대충 만든 경로로 돌리지 않음)
    this.ensureBaseSurface();
    if (!this.baseSurface?.bareGrid) {
      this.pendingStartSpeed = speed;
      this.pendingStartOverride = stagesOverride ? { fn: stagesOverride, label } : null;
      return;
    }
    this.pendingStartSpeed = null;
    this.pendingStartOverride = null;
    this.yoloOverlayActive = false;
    this.activeZoneSpec = null;
    // 기본 작업 단위 = 칸의 4분의 1 구역. 그 구역만 경로를 돌고, 그 구역 안 결함만 다룬다
    const unit: WorkQuadrant = this.quadrant === "full" ? "q1" : this.quadrant;
    const um = QUADRANT_META[unit];
    const unitRect: RectMm = [um.ox, um.oy, um.ox + um.w, um.oy + um.h];
    this.setQuadrant(unit);
    this.demoAutoplay = false;
    this.lastTrailPt = null;
    this.workCache.delete(this.activeTileId);
    this.clearWorkLayer();
    this.prepareDefects(this.surfaceImg, unitRect);
    this.rebuildDefectLayers();

    this.ensureBaseSurface();
    // 수퍼바이저 경로를 받았으면 그것으로 바꾼 뒤, 작업 단위(¼칸) 밖은 잘라 낸다
    const webStages = buildFullProcessStages(this.perceivedDefects, this.baseSurface?.beadLines, this.baseSurface?.bareGrid, this.baseSurface);
    const stages = clipStagesToUnit(stagesOverride ? stagesOverride(webStages) : webStages, unitRect).map((st, i) => ({ ...st, idx: i }));
    this.pipeline = {
      mode: "full",
      quadrant: unit,
      scenarioLabel: label,
      running: true,
      completed: false,
      speed,
      stages,
      stageIdx: 0,
      segIdx: 0,
      ptIdx: 0,
      segFrac: 0,
      dwellLeft: 0.75,
      lifting: false,
      lastEmitMs: 0,
    };

    this.enterCurrentPipelineStage();
    const snap = this.getWorkLayerDataUrl(false);
    if (snap) this.callbacks.onWorkSnapshot?.(snap, this.getDustLayerDataUrl() ?? undefined);
    const comp = this.captureWorkCompositeDataUrl();
    if (comp) this.callbacks.onWorkComposite?.(comp, this.activeTileId);
  }

  startQ3YoloScenario(speed = 2): void {
    if (this.emergencyStopped) return;
    this.activeTileId = "P-c25-r03";
    this.demoAutoplay = false;
    this.lastTrailPt = null;
    this.workCache.delete("P-c25-r03");
    this.yoloOverlayActive = true;
    this.activeZoneSpec = P_C25_R03_Q3_ZONE;
    this.yoloScanFrac = 0;
    this.setQuadrant("q3");
    this.clearWorkLayer();
    this.prepareDefects(this.surfaceImg, [0, 100, 150, 200]);
    this.rebuildDefectLayers();

    const stages = buildP_c25_r03_Q3YoloStages(this.perceivedDefects, (this.ensureBaseSurface(), this.baseSurface));
    this.pipeline = {
      mode: "q3_yolo",
      quadrant: "q3",
      scenarioLabel: "P-c25-r03 좌하 YOLO 완벽인지",
      running: true,
      completed: false,
      speed,
      stages,
      stageIdx: 0,
      segIdx: 0,
      ptIdx: 0,
      segFrac: 0,
      dwellLeft: stages[0]?.dwellSec ?? 1.4,
      lifting: false,
      lastEmitMs: 0,
    };

    this.enterCurrentPipelineStage();
    const snap = this.getWorkLayerDataUrl(false);
    if (snap) this.callbacks.onWorkSnapshot?.(snap, this.getDustLayerDataUrl() ?? undefined);
    const comp = this.captureWorkCompositeDataUrl();
    if (comp) this.callbacks.onWorkComposite?.(comp, this.activeTileId);
  }

  stopFullPipeline(): void {
    this.pendingStartSpeed = null;
    this.pendingStartOverride = null;
    if (!this.pipeline) return;
    this.pipeline.running = false;
    this.lastTrailPt = null;
    this.emitPipelineStatus(true);
  }

  setPipelineSpeed(speed: number): void {
    if (this.pipeline) {
      this.pipeline.speed = Math.max(0.5, Math.min(6, speed));
    }
  }

  fastForwardPipelineToEnd(): void {
    if (this.emergencyStopped) return;
    const isQ3 = this.pipeline?.mode === "q3_yolo";
    // 작업 단위 = 칸의 4분의 1 구역: 지금 구역만 끝까지 돌린다
    const targetQ: WorkQuadrant = isQ3 ? "q3" : this.quadrant === "full" ? "q1" : this.quadrant;
    const tm = QUADRANT_META[targetQ];
    const unitRect: RectMm = [tm.ox, tm.oy, tm.ox + tm.w, tm.oy + tm.h];
    const qm = QUADRANT_META[targetQ];
    if (isQ3) {
      this.yoloOverlayActive = true;
      this.activeZoneSpec = P_C25_R03_Q3_ZONE;
      this.yoloScanFrac = 1;
    } else {
      this.yoloOverlayActive = false;
      this.activeZoneSpec = null;
    }
    this.setQuadrant(targetQ);
    this.demoAutoplay = false;
    this.lastTrailPt = null;
    this.clearWorkLayer();
    // 지금 재생 중인 단계(수퍼바이저 경로 포함)가 있으면 그것을 끝까지, 없으면 로봇이 아는 결함으로 새로 짠다
    const running = this.pipeline?.stages;
    this.prepareDefects(this.surfaceImg, unitRect);
    this.rebuildDefectLayers();

    this.ensureBaseSurface();
    const stages = running && running.length ? running : isQ3
      ? buildP_c25_r03_Q3YoloStages(this.perceivedDefects, (this.ensureBaseSurface(), this.baseSurface))
      : clipStagesToUnit(
          buildFullProcessStages(this.perceivedDefects, this.baseSurface?.beadLines, this.baseSurface?.bareGrid, this.baseSurface),
          unitRect
        );
    const fctx = this.fullWorkCanvas.getContext("2d");
    if (fctx) {
      eraseOilDefectsInstant(fctx, this.activeDefects.filter((d) => d.cls !== "oil" || this.perceivedOverlaps(d)), 4);
      eraseOilDefectsInstant(fctx, this.perceivedDefects === this.activeDefects ? [] : this.perceivedDefects, 4);
      this.syncContamDefects();
      for (const st of stages) {
        if (!st.segments.length || st.toolId === "08_multi_inspector") continue;
        if (st.toolId === "06_pressure_fed_stripe_brush" || st.toolId === "07_airless_spray_gun") this.clearDustLayer();
        for (const seg of st.segments) {
          if (seg.points.length === 1) {
            const [x, y] = seg.points[0];
            this.eraseAlong(fctx, st.toolId, x, y, x, y);
            this.strokeSurface(fctx, {
              toolId: st.toolId,
              x0Mm: x * qm.scale,
              y0Mm: y * qm.scale,
              x1Mm: x * qm.scale,
              y1Mm: y * qm.scale,
              pxPerMm: 4 / qm.scale,
              baseSurface: this.baseSurface,
              clipRectsMm: st.clipRects,
            });
          } else {
            for (let i = 0; i < seg.points.length - 1; i++) {
              const [x0, y0] = seg.points[i];
              const [x1, y1] = seg.points[i + 1];
              this.eraseAlong(fctx, st.toolId, x0, y0, x1, y1);
              this.strokeSurface(fctx, {
                toolId: st.toolId,
                x0Mm: x0 * qm.scale,
                y0Mm: y0 * qm.scale,
                x1Mm: x1 * qm.scale,
                y1Mm: y1 * qm.scale,
                pxPerMm: 4 / qm.scale,
                baseSurface: this.baseSurface,
                clipRectsMm: st.clipRects,
              });
            }
          }
        }
      }
      // (예전: 여기서 남은 결함을 모두 '제거됨'으로 바꿨다. 이제는 경로가 실제로 지나간 결함만 떨어지고, 나머지는 칠 아래 남는다)
      this.syncContamDefects();
      this.contam?.sample();
      this.refreshVisibleWorkCanvas();
    }

    const finalTool = "08_multi_inspector";
    this.setActiveTool(finalTool, { immediate: true });
    this.callbacks.onToolAutoChange?.(finalTool);
    this.moveToTabletPoint(150, 100, false);

    this.pipeline = {
      mode: isQ3 ? "q3_yolo" : "full",
      quadrant: targetQ,
      scenarioLabel: isQ3 ? "P-c25-r03 좌하 YOLO 완벽인지" : undefined,
      running: false,
      completed: true,
      speed: this.pipeline?.speed ?? 2,
      stages,
      stageIdx: stages.length - 1,
      segIdx: 0,
      ptIdx: 0,
      segFrac: 1,
      dwellLeft: 0,
      lifting: false,
      lastEmitMs: 0,
    };

    if (this.yoloOverlayActive || this.labelClasses) {
      this.redrawMarksOverlay();
    }
    const comp = this.captureWorkCompositeDataUrl();
    if (comp) this.callbacks.onWorkComposite?.(comp, this.activeTileId);
    const snap = this.getWorkLayerDataUrl(false);
    if (snap) this.callbacks.onWorkSnapshot?.(snap, this.getDustLayerDataUrl() ?? undefined);
    this.emitPipelineStatus(true);
  }

  private advancePipelineStage(): void {
    const pl = this.pipeline;
    if (!pl) return;
    // 단계가 끝날 때마다 오염 저장소를 읽어 결함·분진·염분 판정을 맞춘다
    this.sampleContam();
    this.contamToolOverride = null;

    // C1 분진 제거 뒤 검사(INS-3): 분진이 기준보다 넓게 남았으면 같은 경로를 한 번 더
    const cur = pl.stages[pl.stageIdx];
    if (cur?.key === "c1_vacuum" && this.contam) {
      const cells = this.contamCellsInUnit("dust", 0.25);
      if (cells.length && (this.contamRetries.c1 ?? 0) < 1) {
        this.contamRetries.c1 = (this.contamRetries.c1 ?? 0) + 1;
        console.info(`[C1 검사] 분진이 남은 10 mm 칸 ${cells.length}개 → 진공 한 번 더`);
        pl.segIdx = 0;
        pl.ptIdx = 0;
        pl.segFrac = 0;
        pl.lifting = true;
        pl.dwellLeft = 0.08;
        this.lastTrailPt = null;
        this.emitPipelineStatus(true);
        return;
      }
    }

    // B0 사전 탈지 뒤 재검사: 기름이 남아 있고 천이 아직 있으면 같은 자리를 다시 닦는다 (최대 2번 더)
    if (pl.stages[pl.stageIdx]?.key === "b0_degrease") {
      const left = this.perceivedDefects.some((d) => d.inScope && d.cls === "oil" && !d.removed);
      if (left && this.degreaseRetries < 2 && getWiperState().clothMm > 0) {
        this.degreaseRetries++;
        pl.segIdx = 0;
        pl.ptIdx = 0;
        pl.segFrac = 0;
        pl.lifting = true;
        pl.dwellLeft = 0.08;
        this.lastTrailPt = null;
        this.emitPipelineStatus(true);
        return;
      }
      this.degreaseRetries = 0;
    }

    const comp = this.captureWorkCompositeDataUrl();
    if (comp) this.callbacks.onWorkComposite?.(comp, this.activeTileId);
    const snap = this.getWorkLayerDataUrl(false);
    if (snap) this.callbacks.onWorkSnapshot?.(snap, this.getDustLayerDataUrl() ?? undefined);

    pl.stageIdx++;
    pl.segIdx = 0;
    pl.ptIdx = 0;
    pl.segFrac = 0;
    this.lastTrailPt = null;

    if (pl.stageIdx >= pl.stages.length) {
      pl.running = false;
      pl.completed = true;
      this.resetHome();
      if (this.yoloOverlayActive || this.labelClasses) {
        this.redrawMarksOverlay();
      }
      this.emitPipelineStatus(true);
      return;
    }

    this.enterCurrentPipelineStage();
  }

  private enterCurrentPipelineStage(): void {
    const pl = this.pipeline;
    if (!pl) return;
    const next = pl.stages[pl.stageIdx];
    if (!next) return;

    if (next.key === "yolo_detect") {
      this.resetHome();
      pl.dwellLeft = next.dwellSec ?? 1.4;
      if (this.yoloOverlayActive || this.labelClasses) this.redrawMarksOverlay();
      this.emitPipelineStatus(true);
      return;
    }

    if (next.toolId === "06_pressure_fed_stripe_brush" || next.toolId === "07_airless_spray_gun") {
      // 도장 전 표면 먼지 기준(ISO 8502-3) 통과 상태에서 칠한다: 남은 블라스트 먼지는 도장 전에 없앤다
      this.clearDustLayer();
    }

    if (next.key === "c2_oil_salt") {
      // 유분은 맨 앞 B0 사전 탈지에서 와이퍼로 닦는다. 여기서는 CAM-2(UV)로 남은 유분을 다시 세고, 염분(INS-4)을 잰다
      pl.dwellLeft = next.dwellSec ?? 0.75;
      this.sampleContam();
      const uv = this.uvOilCheck();
      next.label = `C2 유분·염분 검사 · CAM-2(UV) 유분 ${uv.left.length}건${uv.left.length ? " (기준 0건 초과)" : " 합격"}`;
      console.info(`[C2 검사] CAM-2(UV) 남은 유분 ${uv.left.length}건 / 처음 ${uv.total}건, 남은 기름 픽셀 ${(uv.ratio * 100).toFixed(1)} %`);
      if (uv.left.length && (this.contamRetries.c2oil ?? 0) < 1) {
        // 남은 유분 자리만 와이퍼로 다시 닦고 UV로 재확인
        this.contamRetries.c2oil = (this.contamRetries.c2oil ?? 0) + 1;
        pl.stages.splice(pl.stageIdx + 1, 0,
          {
            ...next,
            key: "c2_rewipe",
            shortLabel: "C2·재탈지",
            label: `C2 유분 재탈지 (UV ${uv.left.length}건) · T1 탈지 와이퍼`,
            motionLabel: "한 방향 밀어 닦기",
            toolId: WIPER_TOOL_ID,
            dwellSec: undefined,
            segments: buildDegreaseSegments(uv.left),
          },
          { ...next, label: "C2 유분 재검사 · CAM-2(UV)" },
        );
        pl.stages.forEach((st, i) => (st.idx = i));
      }
      // 염분이 기준보다 넓으면 청수 세척 단계(T6 노즐로 물 분사, 전용 공구 T9 제안)와 재측정을 끼워 넣는다
      const cells = this.contam && (this.contamRetries.c2 ?? 0) < 2 ? this.contamCellsInUnit("salt", 0.04) : [];
      if (cells.length) {
        this.contamRetries.c2 = (this.contamRetries.c2 ?? 0) + 1;
        const rows = new Map<number, [number, number]>();
        for (const [x0, y0, x1] of cells) {
          const r = rows.get(y0);
          rows.set(y0, r ? [Math.min(r[0], x0), Math.max(r[1], x1)] : [x0, x1]);
        }
        const segs = [...rows.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([y0, [x0, x1]], i) => ({
            kind: "line" as const,
            contact: true,
            points: (i % 2 ? [[x1, y0 + 5], [x0, y0 + 5]] : [[x0, y0 + 5], [x1, y0 + 5]]) as [number, number][],
          }));
        console.info(`[C2 검사] 염분 남은 10 mm 칸 ${cells.length}개 → 청수 세척 ${segs.length}줄 + 재측정`);
        if (segs.length) {
          pl.stages.splice(pl.stageIdx + 1, 0,
            {
              ...next,
              key: "c2_wash",
              shortLabel: "C2·청수세척",
              label: "C2 청수 세척 (염분 기준 초과) · T6 노즐 물 분사",
              motionLabel: "염분 구역 면형",
              toolId: "05_vacuum_air_nozzle",
              dwellSec: undefined,
              segments: segs,
            },
            { ...next, label: "C2 염분 재측정 (INS-4)" },
          );
          pl.stages.forEach((st, i) => (st.idx = i));
        }
      }
      this.emitPipelineStatus(true);
      return;
    }

    if (next.key === "e1_surface") {
      // E1: 도막 밑에 남은 결함·오염을 센다 (칠하는 것은 막지 않고, 여기서 잡는다)
      this.sampleContam();
      const uv = this.uvOilCheck();
      const under = this.activeDefects.filter((d) => d.inScope && d.requiredTool !== "mask" && !d.removed);
      next.label = under.length
        ? `E1 표면 상태 확인 · 남은 결함 ${under.length}건 (유분 ${uv.left.length}) → 불합격`
        : "E1 표면 상태 확인 · 남은 결함·유분 0건 합격";
      console.info(`[E1 검사] 도막 밑 남은 결함 ${under.length}건 (유분 ${uv.left.length}건)`, under.map((d) => d.cls));
    }

    if (!next.segments.length) {
      if (next.key === "e4_e5_qa") {
        this.resetHome();
      }
      if (next.toolId && next.toolId !== this.activeToolId) {
        this.setActiveTool(next.toolId, { fast: true });
        this.callbacks.onToolAutoChange?.(next.toolId);
      }
      pl.dwellLeft = next.dwellSec ?? 0.7;
      if (this.yoloOverlayActive || this.labelClasses) this.redrawMarksOverlay();
      this.emitPipelineStatus(true);
      return;
    }

    this.contamToolOverride = next.key === "c2_wash" ? "10_freshwater_wash" : null;
    this.setActiveTool(next.toolId, { fast: true });
    this.callbacks.onToolAutoChange?.(next.toolId);
    pl.lifting = true;
    pl.dwellLeft = 0.08;
    const firstPt = next.segments[0]?.points[0];
    if (firstPt) {
      const [tbx, tby] = plateToTabletMm(firstPt[0], firstPt[1], pl.quadrant);
      this.moveToTabletPoint(tbx, tby, false);
    }
    this.emitPipelineStatus(true);
  }

  /**
   * 전공정: 실제 공구 끝이 목표점(태블릿 mm)에 tolMm 안으로 왔는가.
   * 자국은 실제 공구 끝 자리에 찍히므로, 팔이 덜 왔는데 다음으로 넘어가면 줄 끝이 비거나 모서리가 잘린다.
   * 닿지 못하는 자리에서 멈춰 서지 않게 1.2초 넘게 기다리면 그냥 넘어간다.
   */
  private pipelineTipArrived(tbx: number, tby: number, tolMm: number, dt: number): boolean {
    const cx = Math.max(0, Math.min(KV.workW, tbx)), cy = Math.max(0, Math.min(KV.workH, tby));
    if (Math.hypot(this.tipWorkMm[0] - cx, this.tipWorkMm[1] - cy) <= tolMm || this.plWaitSec > 1.2) {
      this.plWaitSec = 0;
      return true;
    }
    this.plWaitSec += dt;
    return false;
  }

  private stepPipeline(dt: number): void {
    const pl = this.pipeline;
    if (!pl || !pl.running) return;
    const stage = pl.stages[pl.stageIdx];
    if (!stage) {
      this.advancePipelineStage();
      return;
    }

    if (stage.key === "yolo_detect") {
      const dur = stage.dwellSec ?? 1.4;
      pl.dwellLeft -= dt * pl.speed;
      this.yoloScanFrac = Math.max(0, Math.min(1, 1 - pl.dwellLeft / dur));
      if (this.yoloOverlayActive || this.labelClasses) this.redrawMarksOverlay();
      if (pl.dwellLeft <= 0) {
        this.yoloScanFrac = 1;
        this.advancePipelineStage();
      } else {
        this.emitPipelineStatus(false);
      }
      return;
    }

    if (!stage.segments.length) {
      pl.dwellLeft -= dt * pl.speed;
      if (pl.dwellLeft <= 0) {
        this.advancePipelineStage();
      } else {
        this.emitPipelineStatus(false);
      }
      return;
    }

    const seg = stage.segments[pl.segIdx];
    if (!seg) {
      this.advancePipelineStage();
      return;
    }

    const tss = toolSpeedScale(stage.toolId);

    if (pl.lifting) {
      this.lastTrailPt = null;
      const startPt = seg.points[0];
      if (startPt) {
        const [tbx, tby] = plateToTabletMm(startPt[0], startPt[1], pl.quadrant);
        this.moveToTabletPoint(tbx, tby, false);
      }
      pl.dwellLeft -= dt * pl.speed * tss;
      const [sbx, sby] = startPt ? plateToTabletMm(startPt[0], startPt[1], pl.quadrant) : this.tipWorkMm;
      if (pl.dwellLeft <= 0 && this.pipelineTipArrived(sbx, sby, seg.kind === "point" ? 5 : 2.5, dt)) {
        pl.lifting = false;
        pl.ptIdx = 0;
        pl.segFrac = 0;
        pl.dwellLeft = seg.kind === "point" ? 0.16 : 0;
      }
      this.emitPipelineStatus(false);
      return;
    }

    if (seg.kind === "point" || seg.points.length < 2) {
      const [px, py] = seg.points[0];
      const [tbx, tby] = plateToTabletMm(px, py, pl.quadrant);
      this.moveToTabletPoint(tbx, tby, true);
      pl.dwellLeft -= dt * pl.speed * tss;
      if (pl.dwellLeft <= 0) {
        pl.segIdx++;
        pl.lifting = true;
        pl.dwellLeft = 0.05;
        this.lastTrailPt = null;
      }
      this.emitPipelineStatus(false);
      return;
    }

    const pA = seg.points[pl.ptIdx];
    const pB = seg.points[pl.ptIdx + 1];
    if (!pA || !pB) {
      pl.segIdx++;
      pl.lifting = true;
      pl.dwellLeft = 0.06;
      this.lastTrailPt = null;
      return;
    }

    const qm = QUADRANT_META[pl.quadrant];
    const len = Math.max(1, Math.hypot(pB[0] - pA[0], pB[1] - pA[1]));
    // 목표점이 실제 공구 끝보다 너무 앞서가지 않게 한다 (앞서가면 꺾이는 곳을 잘라 먹는다)
    const leadMm = Math.hypot(this.tipWorkMm[0] - this.lastWorkPos[0], this.tipWorkMm[1] - this.lastWorkPos[1]);
    if (leadMm < 20) pl.segFrac += (dt * 145 * pl.speed * tss) / (len * qm.scale);
    const t = Math.min(1, pl.segFrac);
    const px = pA[0] + (pB[0] - pA[0]) * t;
    const py = pA[1] + (pB[1] - pA[1]) * t;
    const [tbx, tby] = plateToTabletMm(px, py, pl.quadrant);
    this.moveToTabletPoint(tbx, tby, true);

    if (pl.segFrac >= 1) {
      pl.segFrac = 1;
      // 꺾이는 점·줄 끝까지 실제로 다 간 뒤에 다음으로 넘어간다
      if (!this.pipelineTipArrived(tbx, tby, 2.0, dt)) {
        this.emitPipelineStatus(false);
        return;
      }
      pl.segFrac = 0;
      pl.ptIdx++;
      if (pl.ptIdx >= seg.points.length - 1) {
        pl.segIdx++;
        pl.lifting = true;
        pl.dwellLeft = 0.06;
        this.lastTrailPt = null;
      }
    }
    this.emitPipelineStatus(false);
  }

  /** 공구 끝점(TCP, 공구 모델 mm). 스프레이는 노즐 끝에서 보기 배율에 맞는 분사 거리만큼 아래 (판에 닿는 분무 중심) */
  private tcpOf(toolId: string): [number, number, number] {
    if (toolId === SPRAY) {
      return [0, 0, SPRAY_FAN.nozzleZMm - sprayStandoffMm(QUADRANT_META[this.quadrant].scale)];
    }
    const meta = END_EFFECTOR_CATALOG.find((t) => t.id === toolId) ?? END_EFFECTOR_CATALOG[0];
    const hs = TIP_HEADS[toolId];
    if (hs && this.tipHeads[toolId]) {
      const k = this.tipScale(toolId);
      const [x, y, z] = meta.tcpMm;
      return [x * k, y * k, hs.pivotZ + (z - hs.pivotZ) * k];
    }
    return meta.tcpMm;
  }

  /** 공구 머리 배율 = 실물 반지름(판 mm) × 보기 배율 ÷ 모델 반지름 */
  private tipScale(toolId: string): number {
    const hs = TIP_HEADS[toolId];
    if (!hs) return 1;
    return Math.max(hs.minScale ?? 0, (hs.plateR * QUADRANT_META[this.quadrant].scale) / hs.modelR);
  }

  /** 머리 묶음을 pivotZ 기준으로 줄인다 (보기 배율이 바뀌면 다시) + 블라스트 분사 원뿔 = 실제 분사 자국 크기 */
  private syncTipHeads(): void {
    for (const [toolId, head] of Object.entries(this.tipHeads)) {
      const k = this.tipScale(toolId);
      head.scale.setScalar(k);
      head.position.set(0, 0, (TIP_HEADS[toolId].pivotZ / 1000) * (1 - k));
    }
    const blast = this.coneMeshes["04_blasting_nozzle"];
    if (blast) {
      // 원뿔 밑면 반지름 12 mm로 만들었다 → 분사 자국 반지름(판 mm) × 보기 배율
      const r = TOOL_CONTACT_R_PLATE_MM["04_blasting_nozzle"] * QUADRANT_META[this.quadrant].scale;
      blast.scale.set(r / 12, 1, r / 12);
    }
  }

  /**
   * 3D 분무 부채꼴: 노즐 끝(꼭짓점)에서 팬 각으로 퍼져 판에서 분무 자국과 같은 폭·방향의 가늘고 긴 타원이 된다.
   * 폭 = SPRAY_FAN 반폭 × 보기 배율 (태블릿 mm), 높이 = sprayStandoffMm. 축(X)이 진행 방향에 직각인 것은 공구 회전이 맞춘다.
   */
  private syncSprayFan(): void {
    const cone = this.coneMeshes[SPRAY];
    if (!cone) return;
    const sc = QUADRANT_META[this.quadrant].scale;
    const h = sprayStandoffMm(sc) / 1000;
    // 원뿔 로컬 축: x·z = 밑면 반지름, y = 높이 (rotation.x로 y가 공구 z축이 된다)
    cone.scale.set((SPRAY_FAN.halfWidthPlateMm * sc) / 1000, h, (SPRAY_FAN.halfThickPlateMm * sc) / 1000);
    cone.position.set(0, 0, SPRAY_FAN.nozzleZMm / 1000 - h / 2);
  }

  /** 도막 두께(DFT) 색 지도 켜기/끄기: 미달(< 90 % NDFT) 빨강 · 규격 초록 · 초과(> 2 × NDFT) 보라 */
  setDftHeatmapVisible(on: boolean): void {
    this.dftHeat = setDftHeatmap(this.fullWorkCanvas, on);
    if (this.dftHeatBtn) {
      this.dftHeatBtn.dataset.on = on ? "1" : "0";
      this.dftHeatBtn.style.background = on ? "rgba(34,197,94,0.22)" : "rgba(15,23,42,0.78)";
      const legend = this.dftHeatBtn.nextElementSibling as HTMLElement | null;
      if (legend) legend.style.display = on ? "flex" : "none";
    }
    this.refreshVisibleWorkCanvas();
  }

  /** 3D 화면 왼쪽 위의 작은 DFT 지도 버튼과 범례 (React 패널을 건드리지 않도록 장면이 직접 단다) */
  private buildDftHeatToggle(): void {
    if (getComputedStyle(this.container).position === "static") this.container.style.position = "relative";
    const wrap = document.createElement("div");
    wrap.style.cssText = "position:absolute;left:10px;bottom:10px;z-index:5;display:flex;flex-direction:column;gap:4px;align-items:flex-start;font:11px/1.3 system-ui,sans-serif;pointer-events:none";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "도막 두께(DFT) 지도";
    btn.title = "칠한 도막 두께를 색으로 표시 (미달 · 규격 · 초과)";
    btn.style.cssText = "pointer-events:auto;cursor:pointer;color:#e2e8f0;background:rgba(15,23,42,0.78);border:1px solid rgba(148,163,184,0.45);border-radius:6px;padding:4px 8px;font:inherit";
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.setDftHeatmapVisible(btn.dataset.on !== "1");
    });
    btn.addEventListener("pointerdown", (e) => e.stopPropagation());
    const legend = document.createElement("div");
    legend.style.cssText = "display:none;gap:8px;color:#cbd5e1;background:rgba(15,23,42,0.78);border-radius:6px;padding:3px 8px";
    const chip = (c: string, t: string) => `<span style="display:inline-flex;align-items:center;gap:4px"><i style="width:9px;height:9px;border-radius:2px;background:${c};display:inline-block"></i>${t}</span>`;
    legend.innerHTML =
      chip("#ef4444", `미달 &lt; ${Math.round(DFT_MIN_UM)} μm`) +
      chip("#22c55e", "규격") +
      chip("#a855f7", `초과 &gt; ${Math.round(DFT_MAX_UM)} μm`);
    wrap.append(btn, legend);
    this.container.appendChild(wrap);
    this.dftHeatBtn = btn;
  }

  /** 3D 판이 지금 보여 주는 작업 영역 */
  getWorkArea(): { tileId: string; quadrant: WorkQuadrant } {
    return { tileId: this.activeTileId, quadrant: this.quadrant };
  }

  private emitWorkArea(): void {
    this.callbacks.onWorkAreaChange?.(this.activeTileId, this.quadrant);
  }

  setQuadrant(q: WorkQuadrant): void {
    if (this.quadrant === q) return;
    this.quadrant = q;
    this.emitWorkArea();
    this.syncSprayFan();
    this.syncTipHeads();
    if ((this.mountedToolId === SPRAY || TIP_HEADS[this.mountedToolId]) && !this.atcExchange) {
      const [tx, ty, tz] = this.tcpOf(this.mountedToolId);
      this.effTip.position.set(tx / 1000, ty / 1000, tz / 1000);
      this.effBack.position.set(tx / 1000, ty / 1000, tz / 1000 + 0.01);
    }
    this.lastTrailPt = null;
    this.redrawBaseScreen();
    this.attachContamPlate(); // 3D 판의 보이는 사분면
    this.plateFrameDirty = true;
    this.refreshVisibleWorkCanvas();
    this.redrawMarksOverlay();
  }

  /** 태블릿 작업층 전체를 받아 3D 판 작업층으로 쓴다 (이 대시보드가 멈췄거나 새로 열려 태블릿 작업을 못 받았을 때, R37).
   *  태블릿 작업층은 이 판이 보낸 작업층(work_snapshot) + 그 뒤 태블릿 획이라 같은 크기·좌표다 */
  adoptWorkLayer(dataUrl: string, tileId: string): void {
    const img = new Image();
    img.onload = () => {
      if (this.disposed || tileId !== this.activeTileId) return;
      const fctx = this.fullWorkCanvas.getContext("2d");
      if (!fctx) return;
      fctx.clearRect(0, 0, this.fullWorkCanvas.width, this.fullWorkCanvas.height);
      fctx.drawImage(img, 0, 0, this.fullWorkCanvas.width, this.fullWorkCanvas.height);
      this.refreshVisibleWorkCanvas();
      this.workDirty = true;
      this.plateFrameDirty = true;
    };
    img.src = dataUrl;
  }

  /** 태블릿이 다시 받아 가야 할 때 (새로 연결된 태블릿 등) */
  requestPlateFrame(): void {
    this.plateFrameDirty = true;
    this.lastPlateFramePush = 0;
  }

  /**
   * EXECUTION CELL 판에 입힌 그림을 그대로 한 장으로: 보이는 구역만, 위쪽 = 구역 위쪽.
   * 오염 저장소가 있으면 GPU 합성 판(plate 렌더 타깃)을, 없으면 요철 판 캔버스를 쓴다. 라벨·경로 같은 표시는 넣지 않는다.
   */
  capturePlateFrame(): string | null {
    const qm = QUADRANT_META[this.quadrant];
    const out = this.plateFrameCanvas;
    const ctx = out.getContext("2d");
    if (!ctx) return null;
    if (this.contam) {
      const rt = this.contam.plate;
      const x0 = Math.round((qm.ox / KV.workW) * rt.width), y0 = Math.round((qm.oy / KV.workH) * rt.height);
      const w = Math.max(1, Math.round((qm.w / KV.workW) * rt.width)), h = Math.max(1, Math.round((qm.h / KV.workH) * rt.height));
      if (!this.plateFrameBuf || this.plateFrameBuf.length !== w * h * 4) this.plateFrameBuf = new Uint8Array(w * h * 4);
      this.renderer.readRenderTargetPixels(rt, x0, y0, w, h, this.plateFrameBuf);
      if (out.width !== w || out.height !== h) { out.width = w; out.height = h; }
      // 렌더 타깃 0행 = 판 위쪽 (ContamField.exportTo와 같은 순서)
      ctx.putImageData(new ImageData(new Uint8ClampedArray(this.plateFrameBuf.buffer as ArrayBuffer, 0, w * h * 4), w, h), 0, 0);
    } else {
      const src = this.reliefCanvas;
      if (out.width !== src.width || out.height !== src.height) { out.width = src.width; out.height = src.height; }
      ctx.clearRect(0, 0, out.width, out.height);
      ctx.drawImage(src, 0, 0);
    }
    // 표시 레이어(marksCanvas: 라벨·HUD)는 넣지 않는다. 라벨·경로는 태블릿 오버레이 한 곳에서만 그린다:
    // 판 그림에 구워 넣으면 그림이 늦게 오거나 안 올 때(가려진 창은 렌더 루프가 멈춤) 지난 표시가 그대로 남았다
    try {
      return out.toDataURL("image/jpeg", 0.88);
    } catch {
      return null;
    }
  }

  captureWorkCompositeDataUrl(): string | null {
    const cctx = this.compositeCanvas.getContext("2d");
    if (!cctx) return null;
    if (
      !this.surfaceImg ||
      !this.surfaceImg.complete ||
      this.surfaceImg.naturalWidth <= 0 ||
      this.surfaceImgTileId !== this.activeTileId
    ) {
      return null;
    }
    const cw = this.compositeCanvas.width;
    const ch = this.compositeCanvas.height;
    // Export transparent work + dust overlay ONLY so 3D hull lighting & curvature never get double-baked
    cctx.clearRect(0, 0, cw, ch);
    // 원래 사진 위에 얹을 오버레이라, 결함이 떨어진 자리(reveal)를 맨 아래에 깐다
    // + 결함 레이어 (사진과 같은 픽셀이라 보통은 그대로지만, 눈에 띄게 강조한 결함은 강조된 모습으로)
    // 오염 저장소: 결함·염분(분진 빼고) → 작업 레이어 → 분진 순서 (예전 reveal+layer → 작업 → 분진과 같은 쌓임)
    if (this.contam) {
      this.contam.exportTo(this.contamExportCanvas, "overlayNoDust");
      cctx.drawImage(this.contamExportCanvas, 0, 0, cw, ch);
    }
    cctx.drawImage(this.fullWorkCanvas, 0, 0, cw, ch);
    if (this.contam) {
      this.contam.exportTo(this.contamExportCanvas, "dustOnly");
      cctx.drawImage(this.contamExportCanvas, 0, 0, cw, ch);
    }
    try {
      return this.compositeCanvas.toDataURL("image/png");
    } catch {
      return null;
    }
  }

  /** 분진 레이어만 (태블릿이 따로 들고 진공으로 지울 수 있게) */
  getDustLayerDataUrl(): string | null {
    try {
      if (this.contam) {
        this.contam.exportTo(this.contamExportCanvas, "dustOnly");
        return this.contamExportCanvas.toDataURL("image/png");
      }
      return this.fullDustCanvas.toDataURL("image/png");
    } catch {
      return null;
    }
  }

  getWorkLayerDataUrl(withDust = true): string | null {
    try {
      const ectx = this.exportWorkCanvas.getContext("2d");
      if (!ectx) {
        return this.fullWorkCanvas.toDataURL("image/png");
      }
      ectx.clearRect(0, 0, this.exportWorkCanvas.width, this.exportWorkCanvas.height);
      // 태블릿은 원래 사진 위에 이 레이어를 얹으므로, 결함이 떨어진 자리(reveal)를 맨 아래에 깐다
      const ew = this.exportWorkCanvas.width, eh = this.exportWorkCanvas.height;
      if (this.contam) {
        this.contam.exportTo(this.contamExportCanvas, "overlayNoDust");
        ectx.drawImage(this.contamExportCanvas, 0, 0, ew, eh);
      }
      ectx.drawImage(this.fullWorkCanvas, 0, 0);
      if (withDust && this.contam) {
        this.contam.exportTo(this.contamExportCanvas, "dustOnly");
        ectx.drawImage(this.contamExportCanvas, 0, 0, ew, eh);
      }
      return this.exportWorkCanvas.toDataURL("image/png");
    } catch {
      return null;
    }
  }

  private clearWorkLayer(): void {
    const fctx = this.fullWorkCanvas.getContext("2d");
    if (fctx) {
      fctx.clearRect(0, 0, this.fullWorkCanvas.width, this.fullWorkCanvas.height);
    }
    clearDft(this.fullWorkCanvas);
    const dctx = this.fullDustCanvas.getContext("2d");
    if (dctx) {
      dctx.clearRect(0, 0, this.fullDustCanvas.width, this.fullDustCanvas.height);
    }
    this.contam?.clearType("dust");
    this.lastVacuumDustMs = 0;
    resetSurfaceWork(this.baseSurface);
    this.refreshVisibleWorkCanvas();
    this.workDirty = false;
  }

  /** 판 사진 분석을 기다리는 작업 시작 (속도). 없으면 null */
  private pendingStartSpeed: number | null = null;
  private pendingStartOverride: { fn: (web: PipelineStage[]) => PipelineStage[]; label?: string } | null = null;

  /** 판 사진은 받았는데 분석(맨 강판 지도·용접선)이 아직 없으면 지금 바로 만든다 (경로가 판 전체로 새지 않게) */
  private ensureBaseSurface(): void {
    if (this.baseSurface || !this.surfaceImg) return;
    this.baseSurface = extractBaseSurfaceData(this.surfaceImg, this.fullWorkCanvas.width, this.fullWorkCanvas.height);
  }

  setSurfaceTexture(url: string, tileId?: string): void {
    const seq = ++this.surfaceLoadSeq;
    const targetTileId = tileId ?? this.activeTileId;
    if (targetTileId !== this.surfaceImgTileId) {
      this.surfaceImgTileId = "";
      this.baseSurface = null;
    }
    const img = new Image();
    if (!url.startsWith("data:")) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => {
      if (this.disposed || seq !== this.surfaceLoadSeq) return;
      this.surfaceImg = img;
      this.surfaceImgTileId = targetTileId;
      this.baseSurface = extractBaseSurfaceData(
        img,
        this.fullWorkCanvas.width,
        this.fullWorkCanvas.height
      );
      if (this.rawDefects.length && !this.pipeline?.running && !this.pipeline?.completed) {
        const scopeRect: RectMm | undefined = this.yoloOverlayActive
          ? [0, 100, 150, 200]
          : undefined;
        this.prepareDefects(img, scopeRect);
      }
      this.rebuildDefectLayers();
      this.redrawBaseScreen();
      // 판 사진 분석을 기다리던 작업 시작이 있으면 이제 시작한다
      if (this.pendingStartSpeed !== null && this.baseSurface?.bareGrid) {
        const sp = this.pendingStartSpeed;
        const ov = this.pendingStartOverride;
        this.pendingStartSpeed = null;
        this.pendingStartOverride = null;
        this.startFullPipeline(sp, ov?.fn, ov?.label);
      }
    };
    // 판 이미지의 또렷한 원형 연삭 자국을 손본 주소로 바꿔서 읽는다 (손볼 게 없으면 원래 주소)
    void retouchedTileUrl(url).then((u) => {
      if (this.disposed || seq !== this.surfaceLoadSeq) return;
      img.src = u;
    });
  }

  setSyncedSurface(dataUrl: string, clearPreviousTrail = true, tileId?: string): void {
    if (clearPreviousTrail) {
      if (this.pipeline?.running && tileId && tileId === this.activeTileId) {
        this.setSurfaceTexture(dataUrl, tileId);
        return;
      }
      const fctx = this.fullWorkCanvas.getContext("2d");
      const dctx = this.fullDustCanvas.getContext("2d");
      if (tileId && tileId !== this.activeTileId && fctx && dctx) {
        this.workCache.set(this.activeTileId, {
          work: fctx.getImageData(0, 0, this.fullWorkCanvas.width, this.fullWorkCanvas.height),
          dust: dctx.getImageData(0, 0, this.fullDustCanvas.width, this.fullDustCanvas.height),
        });
        this.activeTileId = tileId;
        this.emitWorkArea();
        const cached = this.workCache.get(tileId);
        if (cached) {
          fctx.putImageData(cached.work, 0, 0);
          dctx.putImageData(cached.dust, 0, 0);
          this.refreshVisibleWorkCanvas();
          this.workDirty = true;
        } else {
          this.clearWorkLayer();
        }
      } else {
        if (tileId && tileId !== this.activeTileId) {
          this.activeTileId = tileId;
          this.emitWorkArea();
        }
        this.clearWorkLayer();
      }
      this.lastTrailPt = null;
      this.redrawMarksOverlay();
    }
    this.setSurfaceTexture(dataUrl, tileId ?? this.activeTileId);
  }

  /** 자동 시연 경로만 받는다. 작업·금지 구역은 그리지 않는다: 지금 할 작업은 수퍼바이저 decision 이 정한다 */
  setDemoPath(plannedPath: [number, number][]): void {
    if (plannedPath.length) this.plannedPath = plannedPath;
    this.redrawMarksOverlay();
    this.lastTrailPt = null;
  }

  clearTrail(): void {
    this.lastTrailPt = null;
    this.yoloOverlayActive = false;
    this.activeZoneSpec = null;
    this.yoloScanFrac = 0;
    this.workCache.delete(this.activeTileId);
    this.clearWorkLayer();
    this.redrawMarksOverlay();
    const composite = this.captureWorkCompositeDataUrl();
    if (composite) {
      this.callbacks.onWorkComposite?.(composite, this.activeTileId);
    }
  }

  setDemoAutoplay(on: boolean): void {
    if (this.emergencyStopped && on) {
      this.demoAutoplay = false;
      return;
    }
    this.demoAutoplay = on;
  }

  setEmergencyStop(active: boolean): void {
    this.emergencyStopped = active;
    if (active) {
      this.pendingStartSpeed = null;
      this.pendingStartOverride = null;
      this.demoAutoplay = false;
      this.contactActive = false;
      this.atcExchange = null;
      if (this.pipeline) {
        this.pipeline.running = false;
      }
      this.targetQ = this.currentQ.slice();
      this.targetMarker.visible = false;
      this.lastTrailPt = null;
      this.toolEffects.resetTransientState();
      for (const cone of Object.values(this.coneMeshes)) {
        cone.visible = false;
      }
      if (this.multiInspector) {
        this.multiInspector.laserFanMesh.visible = false;
      }
      this.updateRackLeds();
      this.emitPipelineStatus(true);
    }
  }

  setDebugPattern(pattern: DebugPattern): void {
    this.debugPattern = pattern;
    this.demoPhase = 0;
    this.lastTrailPt = null;
  }

  setDebugSpeed(scale: number): void {
    this.debugSpeed = Math.max(0.2, Math.min(2.5, scale));
  }

  setDebugEffectScale(scale: number): void {
    this.toolEffects.setEffectScale(scale);
  }

  /** 검사 장비를 손으로 고른다. 검사기를 달고 있으면 바로 바꿔 끼우고, 아니면 다음에 검사기를 달 때 이 장비를 집는다 */
  selectInspInstrument(id: RevolverSlotId): void {
    if (this.emergencyStopped || this.atcExchange || this.pipeline?.running) return;
    this.nextInsp = id;
    if (this.mountedToolId === INSPECTOR_TOOL) this.startInspSwap(id);
  }

  setContactOverride(mode: ContactOverride): void {
    this.contactOverride = mode;
    if (mode === "lift") {
      this.lastTrailPt = null;
      this.moveToTabletPoint(this.lastWorkPos[0], this.lastWorkPos[1], false);
    } else if (mode === "force_on") {
      this.moveToTabletPoint(this.lastWorkPos[0], this.lastWorkPos[1], true);
    }
  }

  setAtcExchangeEnabled(on: boolean): void {
    this.atcExchangeEnabled = on;
  }

  setTimeOfDay(hour: number, side: "P" | "S" = "P"): void {
    // 실험 셀 조명은 햇빛 시각을 따르지 않는다 (고정 스튜디오 조명). 화면에 띄운 외판 사진 색만 2D 태블릿과 맞춘다
    // Tint the 3D Kamvas plate & work layer to match 2D solar brightness/temperature
    const solar = computeSolarLighting(hour, side);
    const [pr, pg, pb] = solar.plateRgb;
    (this.screenMesh.material as THREE.MeshBasicMaterial).color.setRGB(pr, pg, pb);
    if (this.workMesh) {
      (this.workMesh.material as THREE.MeshBasicMaterial).color.setRGB(pr, pg, pb);
    }

  }

  isAtcExchanging(): boolean {
    return this.atcExchange !== null;
  }

  detectToolSlotAt(bxMm: number, byMm: number): string | null {
    return detectToolSlotInCoords(bxMm, byMm);
  }

  finishAtcExchangeNow(): void {
    if (!this.atcExchange) return;
    const targetId = this.atcExchange.toToolId;
    this.atcExchange = null;
    this.activeToolId = targetId;
    this.toolEffects.resetTransientState();
    this.syncToolMountingImmediate(targetId);
    this.toolYaw = 0;
    this.activeToolGroup.rotation.z = 0;
    this.prevTipWorld = null;
    this.lastTrailPt = null;
    this.updateRackLeds();
  }

  setActiveTool(toolId: string, opts?: { immediate?: boolean; fast?: boolean }): void {
    if (this.emergencyStopped && !opts?.immediate) return;
    if (this.atcExchange) {
      this.finishAtcExchangeNow();
    }

    if (
      !this.toolsPackLoaded ||
      opts?.immediate ||
      !this.atcExchangeEnabled ||
      toolId === this.activeToolId
    ) {
      this.activeToolId = toolId;
      this.toolEffects.resetTransientState();
      if (this.toolsPackLoaded || this.toolGroups[toolId] || this.toolGroups[this.mountedToolId]) {
        this.syncToolMountingImmediate(toolId);
      } else {
        this.mountedToolId = toolId;
        const isPen = toolId === "pen_v41";
        this.v4Group.visible = isPen;
        this.atcGroup.visible = !isPen;
        this.atcWristAdapter.visible = !isPen;
        const [tx, ty, tz] = this.tcpOf(toolId);
        this.effTip.position.set(tx / 1000, ty / 1000, tz / 1000);
        this.effBack.position.set(tx / 1000, ty / 1000, tz / 1000 + 0.01);
      }
      this.toolYaw = 0;
      this.activeToolGroup.rotation.z = 0;
      this.prevTipWorld = null;
      this.lastTrailPt = null;
      return;
    }

    const fromToolId = this.mountedToolId || this.activeToolId;
    this.toolEffects.resetTransientState();
    this.lastTrailPt = null;
    this.activeToolId = toolId;
    const fast = Boolean(opts?.fast);
    const scale = fast ? 0.68 : 1.0;

    this.atcExchange = {
      fromToolId,
      toToolId: toolId,
      fromInsp: fromToolId === INSPECTOR_TOOL ? this.mountedInsp ?? undefined : undefined,
      toInsp: toolId === INSPECTOR_TOOL ? this.desiredInsp() : undefined,
      phase: "retract",
      elapsed: 0,
      fast,
      phaseDur: 0.22 * scale,
      label: "ATC: 작업 상승 (Retract)",
    };
    const retractTp = this.workToRoot(this.lastWorkPos[0], this.lastWorkPos[1], 36);
    const res = this.solveIK(this.targetQ, retractTp, new V3(0, 0, -1));
    this.targetQ = res.q;
    this.ikErrMm = res.errMm;
    this.contactActive = false;
    this.targetMarker.visible = false;
    this.updateRackLeds();
  }

  private enterAtcPhase(
    phase:
      | "move_to_drop"
      | "dock_drop"
      | "lift_empty"
      | "move_to_pick"
      | "dock_pick"
      | "lift_picked"
  ): void {
    const ex = this.atcExchange;
    if (!ex) return;
    const scale = ex.fast ? 0.68 : 1.0;
    ex.phase = phase;
    ex.elapsed = 0;

    const fromSlot = TOOL_RACK_SLOTS.find((s) => s.toolId === ex.fromToolId);
    const toSlot = TOOL_RACK_SLOTS.find((s) => s.toolId === ex.toToolId);

    if (phase === "move_to_drop" && fromSlot) {
      ex.phaseDur = 0.36 * scale;
      ex.label = `ATC: T${fromSlot.slotNo} 거치대 이동`;
      const p0 = this.dockPoint(fromSlot, 0.026, ex.fromInsp);
      this.solveAtcCouplerPose(p0);
    } else if (phase === "dock_drop" && fromSlot) {
      ex.phaseDur = 0.26 * scale;
      ex.label = `ATC: T${fromSlot.slotNo} 공구 반납·해제`;
      const p0 = this.dockPoint(fromSlot, 0, ex.fromInsp);
      this.solveAtcCouplerPose(p0);
    } else if (phase === "lift_empty" && fromSlot) {
      ex.phaseDur = 0.20 * scale;
      ex.label = "ATC: 빈 커플러 상승";
      const p0 = this.dockPoint(fromSlot, 0.026, ex.fromInsp);
      this.solveAtcCouplerPose(p0);
    } else if (phase === "move_to_pick") {
      if (ex.toToolId === "pen_v41" || !toSlot) {
        this.attachToolToWrist(ex.toToolId);
        this.atcExchange = null;
        this.prevTipWorld = null;
        this.updateRackLeds();
        return;
      }
      this.v4Group.visible = false;
      this.atcGroup.visible = true;
      this.atcWristAdapter.visible = true;
      ex.phaseDur = 0.36 * scale;
      ex.label = `ATC: T${toSlot.slotNo} 새 공구 이동`;
      const p0 = this.dockPoint(toSlot, 0.026, ex.toInsp);
      this.solveAtcCouplerPose(p0);
    } else if (phase === "dock_pick" && toSlot) {
      ex.phaseDur = 0.26 * scale;
      ex.label = `ATC: T${toSlot.slotNo} 정렬·잠금 체결`;
      const p0 = this.dockPoint(toSlot, 0, ex.toInsp);
      this.solveAtcCouplerPose(p0);
    } else if (phase === "lift_picked" && toSlot) {
      ex.phaseDur = 0.22 * scale;
      ex.label = `ATC: T${toSlot.slotNo} 작업 복귀 상승`;
      const p0 = this.dockPoint(toSlot, 0.026, ex.toInsp);
      this.solveAtcCouplerPose(p0);
    }
    this.updateRackLeds();
  }

  private stepAtcExchange(dt: number): void {
    const ex = this.atcExchange;
    const slotsReady = this.stepSlotLifts(dt);
    if (!ex) return;
    ex.elapsed += dt;
    if (ex.elapsed < ex.phaseDur) return;
    // 쓸 칸이 화면 위로 다 올라올 때까지 거치대로 가지 않고 기다린다
    if (ex.phase === "retract" && !slotsReady) return;

    if (ex.phase === "retract") {
      if (ex.fromToolId === "pen_v41" || !this.toolGroups[ex.fromToolId]) {
        this.enterAtcPhase("move_to_pick");
      } else {
        this.enterAtcPhase("move_to_drop");
      }
    } else if (ex.phase === "move_to_drop") {
      this.enterAtcPhase("dock_drop");
    } else if (ex.phase === "dock_drop") {
      this.parkToolInRack(ex.fromToolId);
      this.mountedToolId = "";
      this.enterAtcPhase("lift_empty");
    } else if (ex.phase === "lift_empty") {
      this.enterAtcPhase("move_to_pick");
    } else if (ex.phase === "move_to_pick") {
      this.enterAtcPhase("dock_pick");
    } else if (ex.phase === "dock_pick") {
      if (ex.toInsp) this.nextInsp = ex.toInsp;
      this.attachToolToWrist(ex.toToolId);
      this.enterAtcPhase("lift_picked");
    } else if (ex.phase === "lift_picked") {
      this.atcExchange = null;
      this.prevTipWorld = null;
      this.updateRackLeds();
    }
  }

  setTargetJoints(jointsRad: number[], immediate = false): void {
    if (this.emergencyStopped) return;
    for (let i = 0; i < 6; i++) {
      this.targetQ[i] = clampQ(jointsRad[i] ?? this.targetQ[i], i);
      if (immediate) this.currentQ[i] = this.targetQ[i];
    }
    if (immediate) this.setQ(this.currentQ);
  }

  /** 관절 6개의 화면 좌표(캔버스 CSS px). 3D 관절 각도 라벨용. 카메라 뒤면 null */
  jointScreenPoints(): Array<{ x: number; y: number } | null> {
    const el = this.renderer.domElement;
    const w = el.clientWidth, h = el.clientHeight;
    const v = new THREE.Vector3();
    const out: Array<{ x: number; y: number } | null> = [];
    for (let i = 0; i < 6; i++) {
      const g = i < 5 ? this.rotJoints[i] : this.linkMap.gripper;
      if (!g) { out.push(null); continue; }
      if (i < 5) g.getWorldPosition(v);
      else v.set(...JOINT_META[5].xyz).applyMatrix4(g.matrixWorld);
      v.project(this.camera);
      if (v.z > 1 || v.z < -1) { out.push(null); continue; }
      out.push({ x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h });
    }
    return out;
  }

  setWorkPaused(paused: boolean): void {
    this.workPaused = paused;
  }

  isPipelineRunning(): boolean {
    return !!this.pipeline?.running;
  }

  resetHome(): void {
    if (this.emergencyStopped) return;
    this.targetQ = this.safeHomeQ();
    this.targetMarker.visible = false;
    this.lastTrailPt = null;
  }

  /**
   * 원래 자세(HOME_JOINTS)는 공구 끝이 판 바로 위에 오는 자세라, 작업판을 시편 두께만큼 올린 뒤로는 판에 파묻힌다.
   * 같은 자세에서 공구 끝만 시편 두께 + 여유만큼 위로 올린 관절값을 쓴다.
   */
  private safeHomeQ(): number[] {
    const keep = this.currentQ.slice();
    const f = this.fk(HOME_JOINTS);
    const tp = f.p.clone();
    tp.z += (RELIEF_LIFT_MM + 6) / 1000;
    // 쉬는 동안에는 공구 끝을 화면에서 넉넉히 띄운다 (공구를 단 채 화면·작업판 가장자리에 닿아 있지 않게).
    // 높이 띄운 자세가 안 풀리면 조금씩 낮춰 본다.
    for (const clearMm of [70, 50, 30]) {
      const hi = tp.clone();
      hi.z = Math.max(tp.z, KV.bodyH + clearMm / 1000);
      const r = this.solveIK(HOME_JOINTS, hi, f.d);
      if (r.errMm < 2) {
        this.setQ(keep);
        return r.q;
      }
    }
    const res = this.solveIK(HOME_JOINTS, tp, f.d);
    this.setQ(keep);
    return res.errMm < 2 ? res.q : HOME_JOINTS.slice();
  }

  /**
   * 접촉점 → IK 목표 (TCP 위치, 공구 축 방향).
   * 대부분 공구는 수직(축 = -Z)으로 내려 TCP가 곧 접촉점이다.
   * 디스크 그라인더는 실제 작업처럼 원판을 TOOL_TILT_DEG 만큼 기울여 원판 가장자리(날)만 면에 닿게 한다:
   *  - 공구 윗부분을 로봇 몸쪽으로 눕힌다 (축의 아래 방향이 몸 바깥쪽을 향함)
   *  - 가장 낮은 원판 가장자리 점이 접촉점에 오도록 원판 중심(TCP)을 옮긴다
   */
  private toolPoseAt(contactPt: THREE.Vector3, leanPlate: [number, number]): { tp: THREE.Vector3; td: THREE.Vector3 } {
    const tilt = TOOL_TILT_DEG[this.activeToolId];
    if (!tilt) return { tp: contactPt, td: new V3(0, 0, -1) };
    const th = THREE.MathUtils.degToRad(tilt.deg);
    // 판 좌표 → 로봇 좌표 방향 (workToRoot: 로봇 x ← 판 y, 로봇 y ← 판 x)
    const lean = new V3(leanPlate[1], leanPlate[0], 0).normalize();
    // 공구 축(뒤 → 날 방향): 아래로 내려가면서 진행 방향으로 기움 → 닿는 날이 진행 방향에 수직
    const td = new V3(lean.x * Math.sin(th), lean.y * Math.sin(th), -Math.cos(th));
    // 원판 평면에서 가장 낮은 방향 u = -Z를 축에 수직으로 투영한 것 (= 진행 방향 쪽 아래)
    const down = new V3(0, 0, -1);
    const u = down.clone().sub(td.clone().multiplyScalar(down.dot(td))).normalize();
    const tp = contactPt.clone().sub(u.multiplyScalar((tilt.radiusMm * QUADRANT_META[this.quadrant].scale) / 1000));
    return { tp, td };
  }

  /** toolPoseAt의 역: 현재 TCP·축에서 실제로 면에 닿는 점 (기울인 원판이면 가장 낮은 가장자리) */
  private contactFromTip(p: THREE.Vector3, d: THREE.Vector3): THREE.Vector3 {
    const tilt = TOOL_TILT_DEG[this.mountedToolId];
    if (!tilt) return p;
    const down = new V3(0, 0, -1);
    const u = down.clone().sub(d.clone().multiplyScalar(down.dot(d)));
    if (u.lengthSq() < 1e-10) return p;
    return p.clone().add(u.normalize().multiplyScalar((tilt.radiusMm * QUADRANT_META[this.quadrant].scale) / 1000));
  }

  /** 누르는 힘 (0~1). 그라인더는 클수록 같은 시간에 더 깊이 깎인다 */
  setToolPressure(v: number): void {
    this.toolPressure = Math.max(0, Math.min(1, v));
  }

  /**
   * 실물 팔 따라가기: 펜 끝 자리(그림 mm)·뜬 높이에 지금 단 공구의 끝을 맞춘다.
   * 관절 각도를 그대로 쓰면 펜(18 mm)보다 긴 공구(90~110 mm)가 판에 파묻힌다.
   * 자국은 태블릿 펜 획(applyExternalStroke)으로만 남기고 여기서는 찍지 않는다.
   */
  followRealTip(bxMm: number, byMm: number, dzMm: number, contact: boolean, realQ?: number[]): void {
    this.noteRealArm();
    // IK 를 실물 관절에서 시작 → 같은 끝 위치라도 실물과 같은 쪽 자세(팔꿈치·손목)로 풀린다
    if (realQ) this.setTargetJoints(realQ);
    // 수퍼바이저가 포트를 쥔 실행 중에는 펜 상태(down)가 안 올 때가 있다 → 태블릿 펜 획이 막 들어왔으면 닿은 것으로 (9차, R42)
    const penStroke = performance.now() - this.lastExternalStrokeMs < 400;
    this.moveToTabletPoint(bxMm, byMm, contact || (penStroke && dzMm < 5), Math.max(3, Math.min(80, dzMm)));
    this.trailSuppressed = true;
  }

  /**
   * 실물 팔 관절 따라가기 + 공구 길이 보정. 실물 팔은 늘 펜(PW517)을 쥐고 있고, 3D 팔에만 공구(90~110 mm)가 달린다.
   * 관절 각을 그대로 쓰면 공구 끝이 펜 끝보다 멀리 나가 판에 파묻히거나 엉뚱한 자리를 가리킨다.
   * 실물 관절로 펜 끝 자리·방향을 구하고, 지금 단 공구의 끝(TCP)이 같은 자리·방향에 오도록 관절을 다시 푼다.
   * 펜을 단 상태·공구 교환 중·IK가 안 풀리면(5 mm 넘게 어긋남) 실물 관절을 그대로 쓴다.
   * @returns 공구 끝과 실물 펜 끝 사이 남은 차이 (mm, 그대로 쓴 경우 0)
   */
  /** 지금 3D 손목에 달린 공구 (공구 교환 연출이 끝나야 바뀐다) */
  get mountedTool(): string {
    return this.mountedToolId;
  }

  followRealJoints(realQ: number[]): number {
    if (this.emergencyStopped) return 0;
    const q = this.targetQ.map((v, i) => clampQ(realQ[i] ?? v, i));
    if (this.mountedToolId === "pen_v41" || this.atcExchange) {
      this.setTargetJoints(q);
      return 0;
    }
    const keep = this.currentQ.slice();
    this.setQ(q);
    const nib = this.root.worldToLocal(this.gC.localToWorld(new V3(PEN.x, PEN.y, PEN.nib)));
    const back = this.root.worldToLocal(this.gC.localToWorld(new V3(PEN.x, PEN.y, PEN.nib + 0.01)));
    this.setQ(keep);
    const res = this.solveIK(q, nib, nib.clone().sub(back).normalize());
    if (res.errMm > 5) {
      this.setTargetJoints(q);
      return 0;
    }
    res.q[5] = q[5];
    this.setTargetJoints(res.q);
    // 닿음 = 태블릿 펜 획이 막 들어옴. 예전엔 실물을 따라가는 동안 늘 '비접촉'이라 진공 흡입·블라스트 원뿔 같은 표현이 안 나왔다 (8차, R42)
    this.contactActive = performance.now() - this.lastExternalStrokeMs < 400;
    return res.errMm;
  }

  /** 지금 단 공구 끝(TCP)과 실물 펜 끝 사이 거리 (mm). 확인용: 실물 관절 realQ 로 펜 끝, 화면 팔 지금 자세로 공구 끝 */
  tipGapToRealPenMm(realQ: number[]): number {
    const keep = this.currentQ.slice();
    this.setQ(this.targetQ.map((v, i) => clampQ(realQ[i] ?? v, i)));
    const nib = this.root.worldToLocal(this.gC.localToWorld(new V3(PEN.x, PEN.y, PEN.nib)));
    this.setQ(keep);
    const tool = this.root.worldToLocal(this.effTip.getWorldPosition(new V3()));
    return nib.distanceTo(tool) * 1000;
  }

  moveToTabletPoint(bxMm: number, byMm: number, contact = true, liftMm = 18): number {
    if (contact) this.trailSuppressed = false;
    if (this.emergencyStopped) return this.ikErrMm;
    const cx = Math.max(0, Math.min(KV.workW, bxMm));
    const cy = Math.max(0, Math.min(KV.workH, byMm));
    const effectiveContact =
      this.contactOverride === "lift"
        ? false
        : this.contactOverride === "force_on"
          ? true
          : contact;
    // 그라인더: 면에 대고 움직인 방향으로 기울인다 (든 채로 옮긴 방향은 무시)
    if (TOOL_TILT_DEG[this.activeToolId] && effectiveContact) {
      const [lx, ly] = this.lastWorkPos;
      if (Math.hypot(cx - lx, cy - ly) > 0.3) this.grindLean = grindLeanDir(lx, ly, cx, cy);
    }
    const lean = this.grindLean ?? grindLeanDir(cx, cy, cx, cy);
    this.lastWorkPos = [cx, cy];
    // 닿는 높이 = 그 자리 표면 높이 (비드 위는 높게, 패인 곳은 낮게)
    const contactPt = this.workToRoot(cx, cy, (effectiveContact ? 0.5 : liftMm) + this.surfaceZMm(cx, cy));
    const { tp, td } = this.toolPoseAt(contactPt, lean);
    const res = this.solveIK(this.targetQ, tp, td);
    this.targetQ = res.q;
    this.ikErrMm = res.errMm;
    this.contactActive = effectiveContact;
    this.targetMarker.position.copy(tp);
    this.targetMarker.visible = true;
    return res.errMm;
  }

  setView(preset: CameraPreset): void {
    if (preset === "orbit") {
      this.camera.position.set(0.56, 0.42, 0.52);
      this.controls.target.set(0.18, 0.08, 0);
    } else if (preset === "top") {
      this.camera.position.set(0.24, 0.72, 0.01);
      this.controls.target.set(0.24, 0.02, 0);
    } else if (preset === "side") {
      this.camera.position.set(0.2, 0.24, 0.62);
      this.controls.target.set(0.18, 0.08, 0);
    } else if (preset === "closeup") {
      this.camera.position.set(0.42, 0.22, 0.25);
      this.controls.target.set(0.22, 0.04, 0);
    } else if (preset === "work") {
      // 공구 끝과 작업판 일부가 한 화면에 보이는 거리
      this.effTip.getWorldPosition(this.tmpTipWorld);
      this.controls.target.copy(this.tmpTipWorld);
      this.camera.position.copy(this.tmpTipWorld).add(new V3(0.2, 0.15, 0.2));
    } else if (preset === "toolcloseup") {
      this.effTip.getWorldPosition(this.tmpTipWorld);
      this.controls.target.copy(this.tmpTipWorld);
      this.camera.position.copy(this.tmpTipWorld).add(new V3(0.115, 0.065, 0.115));
    }
    this.controls.update();
  }

  /**
   * 니들이 슬래그·스패터를 친 순간: 슬래그는 칠 때마다 부스러기가 조금씩, 떨어질 때 한 무더기.
   * 스패터는 떨어지기 전까지 아무 변화 없이, 떨어지는 순간 쇳방울이 통째로 튀어 나간다.
   */
  private onDefectHit(hit: DefectHit): void {
    if (hit.toolId !== "01_needle_scaler") return;
    let count = 0;
    if (hit.seg) {
      // 이번에 떨어진 양만큼 부스러기 (새로 떨어진 게 없으면 조각도 없음)
      count = hit.knockedPx ? Math.min(10, 1 + Math.ceil(hit.knockedPx / 30)) : 0;
    } else if (hit.cls === "slag") {
      count = hit.removed ? Math.min(18, 6 + Math.round(hit.sizeMm)) : Math.random() < 0.5 ? 1 : 0;
    } else if (hit.removed) {
      count = 4 + Math.round(Math.random() * 2);
    }
    if (hit.cls !== "slag" && hit.cls !== "spatter") count = 0;
    if (count <= 0) return;
    const [bx, by] = plateToTabletMm(hit.xMm, hit.yMm, this.quadrant);
    if (count > 0 && bx >= 0 && bx <= KV.workW && by >= 0 && by <= KV.workH) {
      const p = this.workToRoot(bx, by, this.surfaceZMm(bx, by));
      this.toolEffects.spawnChips(p.x, p.y, p.z, hit.cls, count);
    }
    this.pendingChips.push({ xMm: hit.xMm, yMm: hit.yMm, cls: hit.cls, count });
  }
  private pendingChips: DefectChip[] = [];

  /** 그라인더 스파크가 튀는 방향(로봇 좌표, 수평 단위벡터): 닿는 날의 접선 방향 */
  private grinderSparkDirRoot(): THREE.Vector3 | undefined {
    if (!TOOL_TILT_DEG[this.activeToolId]) return undefined;
    const [lx, ly] = this.lastWorkPos;
    const lean = this.grindLean ?? grindLeanDir(lx, ly, lx, ly);
    const [sx, sy] = grindSparkDir(lean);
    // 판 좌표 → 로봇 좌표 (로봇 x ← 판 y, 로봇 y ← 판 x)
    return this.tmpSparkDir.set(sy, sx, 0).normalize();
  }
  private readonly tmpSparkDir = new V3();

  /** 마우스 위치 → 작업판 위 점(태블릿 mm). 판 밖이면 null */
  private plateHit(e: PointerEvent): [number, number] | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const target = this.reliefMesh ?? this.screenMesh;
    const hit = this.raycaster.intersectObject(target)[0];
    if (!hit) return null;
    const [bx, by] = this.rootToWork(this.root.worldToLocal(hit.point.clone()));
    if (bx < 0 || bx > KV.workW || by < 0 || by > KV.workH) return null;
    return [bx, by];
  }

  /**
   * 3D 화면에서 판을 마우스로 누르고 있는 동안만 공구가 판에 닿는다 (끌면 따라감).
   * 그라인더는 누르고 있는 시간만큼 그 자리가 계속 깎인다. 떼면 들어 올린 뒤 원래 자세로 돌아간다.
   * 판 밖을 끌면 예전처럼 카메라가 돈다.
   */
  private onPointerDown = (e: PointerEvent): void => {
    if (this.emergencyStopped || e.button !== 0 || this.pipeline?.running) return;
    const pt = this.plateHit(e);
    if (!pt) return;
    if (this.homeTimer != null) window.clearTimeout(this.homeTimer);
    this.homeTimer = null;
    this.pressHeld = true;
    this.controls.enabled = false;
    this.demoAutoplay = false;
    this.lastTrailPt = null;
    try {
      this.renderer.domElement.setPointerCapture(e.pointerId);
    } catch {
      // 캡처 못 해도 동작은 같음
    }
    const errMm = this.moveToTabletPoint(pt[0], pt[1], true);
    this.callbacks.onSurfaceClick?.(Math.round(pt[0] * 10) / 10, Math.round(pt[1] * 10) / 10, Math.round(errMm * 10) / 10);
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.pressHeld || this.emergencyStopped) return;
    const pt = this.plateHit(e);
    if (pt) this.moveToTabletPoint(pt[0], pt[1], true);
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (!this.pressHeld) return;
    this.pressHeld = false;
    this.controls.enabled = true;
    try {
      this.renderer.domElement.releasePointerCapture(e.pointerId);
    } catch {
      // 이미 풀림
    }
    if (this.emergencyStopped) return;
    // 먼저 그 자리에서 수직으로 들어 올리고(판을 긁지 않게), 잠시 뒤 원래 자세로
    const [lx, ly] = this.lastWorkPos;
    this.moveToTabletPoint(lx, ly, false);
    this.lastTrailPt = null;
    this.trailSuppressed = true;
    this.homeTimer = window.setTimeout(() => {
      this.homeTimer = null;
      if (!this.pressHeld && !this.pipeline?.running) this.resetHome();
    }, 700);
  };

  private handleResize(): void {
    if (this.disposed) return;
    const w = Math.max(320, this.container.clientWidth);
    const h = Math.max(240, this.container.clientHeight);
    if (w === this.lastResizeW && h === this.lastResizeH) return;
    this.lastResizeW = w;
    this.lastResizeH = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.renderer.render(this.scene, this.camera);
  }

  private stepDemo(dt: number): void {
    this.demoPhase = (this.demoPhase + dt * 0.095 * this.debugSpeed) % 1;

    if (this.debugPattern === "stroke_lr") {
      const bx = 152 + 58 * Math.sin(this.demoPhase * 2 * PI);
      this.moveToTabletPoint(bx, 100, true);
      return;
    }
    if (this.debugPattern === "circle") {
      const bx = 155 + 46 * Math.cos(this.demoPhase * 2 * PI);
      const by = 100 + 46 * Math.sin(this.demoPhase * 2 * PI);
      this.moveToTabletPoint(bx, by, true);
      return;
    }
    if (this.debugPattern === "hover_press") {
      const pressCycle = this.demoPhase < 0.65;
      this.moveToTabletPoint(155, 100, pressCycle);
      return;
    }

    const pts = TOOL_DEMO_PATHS[this.activeToolId] ?? this.plannedPath;
    if (pts.length < 2) return;
    const segs = pts.length - 1;
    const scaled = this.demoPhase * segs;
    const idx = Math.min(Math.floor(scaled), segs - 1);
    const frac = scaled - idx;
    const [x0, y0] = pts[idx];
    const [x1, y1] = pts[idx + 1];
    const bx = x0 + (x1 - x0) * frac;
    const by = y0 + (y1 - y0) * frac;
    this.moveToTabletPoint(bx, by, true);
  }

  private animate = (): void => {
    if (this.disposed) return;
    this.animId = requestAnimationFrame(this.animate);

    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;

    if (!this.emergencyStopped && !this.workPaused) {
      if (this.atcExchange) {
        this.stepAtcExchange(dt);
      } else {
        this.stepSlotLifts(dt); // 교체가 끝난 칸은 다시 화면 아래로
      }
      if (this.atcExchange) {
        // (공구 교체 중)
      } else if (this.pipeline?.running) {
        this.stepPipeline(dt);
      } else if (this.demoAutoplay) {
        this.stepDemo(dt);
      }

      // 전공정 배속을 올리면 팔도 그만큼 빨리 따라간다 (배속만 올리고 팔이 느리면 기다리는 시간만 늘어난다)
      const plSpeed = this.pipeline?.running ? Math.max(1, this.pipeline.speed) : 1;
      const alpha = Math.min(1, dt * (this.atcExchange ? 13.0 : 8.5) * plSpeed);
      for (let i = 0; i < 6; i++) {
        this.currentQ[i] += (this.targetQ[i] - this.currentQ[i]) * alpha;
      }
    }

    const fkNow = this.fk(this.currentQ);
    const p = this.contactFromTip(fkNow.p, fkNow.d);
    const [bx, by, bzRaw] = this.rootToWork(p);
    this.tipWorkMm = [bx, by];
    const bz = bzRaw - this.surfaceZMm(bx, by);
    const touching =
      this.emergencyStopped || this.atcExchange
        ? false
        : this.contactOverride === "lift"
          ? false
          : this.contactOverride === "force_on"
            ? true
            : (bz <= 3.5 && bz >= -4.0 && this.contactActive) ||
              // 진공: 태블릿 펜 획이 막 들어오는 동안은 닿은 것 (실물 따라가기 중 접촉 판정이 늦거나 빠져 흡입이 안 보이던 것, R42)
              (this.mountedToolId === "05_vacuum_air_nozzle" && bz <= 12 && performance.now() - this.lastExternalStrokeMs < 900);

    // Track tip world velocity & align broadside yaw of stripe roller (axle ⟂ travel) / spray gun to stroke direction
    this.effTip.getWorldPosition(this.tmpTipWorld);
    this.tmpVelWorld.set(0, 0, 0);
    this.tmpVelLocal.set(0, 0, 0);
    this.lastTipSpeedMmS = 0;
    const mountedId = this.mountedToolId;
    if (this.prevTipWorld && dt > 1e-4) {
      this.tmpVelWorld.copy(this.tmpTipWorld).sub(this.prevTipWorld).divideScalar(dt);
      const spd = this.tmpVelWorld.length();
      this.lastTipSpeedMmS = Math.round(spd * 1000);
      if (spd > 0.35) this.tmpVelWorld.multiplyScalar(0.35 / spd);
    }
    if (!this.prevTipWorld) this.prevTipWorld = new V3();
    this.prevTipWorld.copy(this.tmpTipWorld);

    const useBroadYaw =
      !this.atcExchange &&
      (mountedId === "06_pressure_fed_stripe_brush" || mountedId === "07_airless_spray_gun");
    if (mountedId === WIPER && !this.atcExchange) {
      // 와이퍼: 새 천 롤(+X)이 닦는 방향 앞쪽에 오도록 돌린다 (한 방향으로만 밀어 닦는다)
      this.atcGroup.getWorldQuaternion(this.tmpAtcQuat).invert();
      this.tmpAtcDir.copy(this.tmpVelWorld).applyQuaternion(this.tmpAtcQuat);
      if (touching && Math.hypot(this.tmpAtcDir.x, this.tmpAtcDir.y) > 0.008) {
        const targetYaw = Math.atan2(this.tmpAtcDir.y, this.tmpAtcDir.x);
        const diff = Math.atan2(Math.sin(targetYaw - this.toolYaw), Math.cos(targetYaw - this.toolYaw));
        this.toolYaw += diff * Math.min(1, dt * 11.0);
      }
    } else if (useBroadYaw) {
      this.atcGroup.getWorldQuaternion(this.tmpAtcQuat).invert();
      this.tmpAtcDir.copy(this.tmpVelWorld).applyQuaternion(this.tmpAtcQuat);
      if (Math.hypot(this.tmpAtcDir.x, this.tmpAtcDir.y) > 0.008) {
        const targetYaw = Math.atan2(-this.tmpAtcDir.x, this.tmpAtcDir.y);
        let diff = Math.atan2(Math.sin(targetYaw - this.toolYaw), Math.cos(targetYaw - this.toolYaw));
        if (diff > PI / 2) diff -= PI;
        else if (diff < -PI / 2) diff += PI;
        this.toolYaw += diff * Math.min(1, dt * 11.0);
      }
    } else {
      this.toolYaw += (0 - this.toolYaw) * Math.min(1, dt * 12.0);
    }
    this.activeToolGroup.rotation.z = this.toolYaw;
    this.activeToolGroup.updateMatrixWorld(true);

    const activeGrp = mountedId ? this.toolGroups[mountedId] : undefined;
    if (activeGrp && this.lastTipSpeedMmS > 0) {
      activeGrp.getWorldQuaternion(this.tmpQuat).invert();
      this.tmpVelLocal.copy(this.tmpVelWorld).applyQuaternion(this.tmpQuat);
    }

    if (this.wiperTool && (mountedId === WIPER || this.wiperShownFed !== getWiperState().fedMm)) {
      this.wiperShownFed = getWiperState().fedMm;
      this.wiperTool.update(getWiperState(), touching && mountedId === WIPER);
    }
    if (touching && !this.emergencyStopped && bx >= 0 && bx <= KV.workW && by >= 0 && by <= KV.workH) {
      this.stampTrail(bx, by);
    }

    if (this.stripeRoller && mountedId === STRIPE_ROLLER && !this.atcExchange && !this.emergencyStopped) {
      // 머리가 줄어든 만큼 반지름도 작다 → 같은 이동에 더 빨리 돈다
      rollRoller(this.stripeRoller, this.tmpVelLocal.y / this.tipScale(STRIPE_ROLLER), dt, touching);
    }

    const spins = mountedId ? this.spinMeshes[mountedId] : undefined;
    let spinRpm = 0;
    if (spins && !this.atcExchange && !this.emergencyStopped) {
      const rate =
        mountedId === "02_disc_grinder"
          ? (touching ? 34.0 : 7.0)
          : mountedId === "03_power_wire_brush"
            ? (touching ? 28.0 : 6.0)
            : (touching ? 18.0 : 5.0);
      for (const m of spins) m.rotation.z += dt * rate;
      spinRpm = Math.round((rate / (2 * PI)) * 60);
    }
    this.lastSpinRpm = spinRpm;

    const grindNow = takeGrindRemoved();
    if (dt > 0) this.grindRate += (grindNow / dt - this.grindRate) * Math.min(1, dt * 6);
    const zOff = this.toolEffects.update({
      dt,
      now,
      toolId: mountedId,
      touching,
      activeGrp,
      velLocal: this.tmpVelLocal,
      tipRoot: p,
      hasDustUnderTip: now - this.lastVacuumDustMs < 900, // 펜 획 사이(실물 0.3~0.6초)에도 흡입이 끊기지 않게 (R42)
      sparkDirRoot: this.grinderSparkDirRoot(),
      grindRate: this.grindRate,
    });
    if (activeGrp) {
      activeGrp.position.z = zOff;
    }

    for (const [id, cone] of Object.entries(this.coneMeshes)) {
      const on = !this.emergencyStopped && !this.atcExchange && id === mountedId && touching;
      cone.visible = on;
      if (on) {
        const baseOp = id === "07_airless_spray_gun" ? 0.22 : 0.28;
        (cone.material as THREE.MeshBasicMaterial).opacity =
          baseOp * (0.86 + 0.14 * Math.sin(now * 0.032));
      }
    }

    const stKey = this.pipeline?.running ? this.pipeline.stages[this.pipeline.stageIdx]?.key ?? "" : "";
    if (this.overheadSensors) {
      const visionActive =
        stKey === "yolo_detect" ||
        stKey === "e1_surface" ||
        stKey === "e2_dft" ||
        stKey === "e3_defect" ||
        stKey === "e4_e5_qa" ||
        mountedId === "08_multi_inspector";
      this.overheadSensors.cam1FovMat.opacity = visionActive ? 0.44 : 0.22;
      this.overheadSensors.cam4FovMat.opacity =
        stKey === "be_env" || stKey === "d0_env" || stKey === "b6_q1_blast" || visionActive
          ? 0.28
          : 0.11;
      this.overheadSensors.ins1LedMat.color.setHex(
        Math.floor(now / 800) % 2 === 0 ? 0x10b981 : 0x34d399
      );
    }

    if (this.multiInspector) {
      const inspActive = !this.emergencyStopped && !this.atcExchange && mountedId === "08_multi_inspector";
      // 단계가 요구하는 검사 장비가 지금 것과 다르면 바꿔 끼운다 (반납 → 새 장비 집기)
      const want = this.desiredInsp();
      selectRevolverSlot(this.multiInspector, want);
      if (inspActive && this.mountedInsp && want !== this.mountedInsp) this.startInspSwap(want);
      const ex1 = this.atcExchange;
      this.multiInspector.switching = Boolean(ex1 && (ex1.fromInsp || ex1.toInsp));
      updateRevolver(this.multiInspector, dt, now, inspActive, touching);
    }

    this.controls.update();
    this.composeContamPlate();
    // 다른 탭·배치라 안 보이면 그리지 않는다 (공정 계산과 태블릿 판 그림은 계속 돈다)
    if (this.container.getClientRects().length) this.renderer.render(this.scene, this.camera);
    else this.scene.updateMatrixWorld();

    this.updateReliefGeometry(now);
    // 오염 판정 표본: 공정 중에는 단계마다(advancePipelineStage), 손 작업 중에는 1.5초에 한 번
    if (this.contam?.dirtySinceSample && !this.pipeline?.running && now - this.lastContamSampleMs > 1500) {
      this.sampleContam();
    }
    if (this.pendingChips.length) {
      this.callbacks.onDefectChips?.(this.pendingChips);
      this.pendingChips = [];
    }
    if (this.workDirty && now - this.lastCompositePush > 450) {
      this.workDirty = false;
      this.lastCompositePush = now;
      const composite = this.captureWorkCompositeDataUrl();
      if (composite) {
        this.callbacks.onWorkComposite?.(composite, this.activeTileId);
      }
    }

    if (this.snapshotDirty && now - this.lastSnapshotPush > 240) {
      this.snapshotDirty = false;
      this.lastSnapshotPush = now;
      const snap = this.getWorkLayerDataUrl(false);
      if (snap) {
        this.callbacks.onWorkSnapshot?.(snap, this.getDustLayerDataUrl() ?? undefined);
      }
    }

    if (this.plateFrameDirty && this.callbacks.onPlateFrame && now - this.lastPlateFramePush > 200) {
      this.plateFrameDirty = false;
      this.lastPlateFramePush = now;
      const frame = this.capturePlateFrame();
      if (frame) this.callbacks.onPlateFrame(frame, this.activeTileId, this.quadrant);
    }

    if (now - this.lastSamplePush > 80) {
      this.lastSamplePush = now;
      const m = this.toolEffects.getMetrics();
      this.callbacks.onSample?.({
        jointsRad: this.currentQ.slice(),
        jointsDeg: this.currentQ.map((r) => Math.round(((r * 180) / PI) * 10) / 10),
        tipMm: [Math.round(bx * 10) / 10, Math.round(by * 10) / 10, Math.round(bz * 10) / 10],
        ikErrMm: Math.round(this.ikErrMm * 10) / 10,
        contact: touching,
        // 비상정지는 여기 넣지 않는다: 화면 위 빨간 띠·비상정지 버튼·태블릿 작업면에서만 알린다
        atcState: this.atcExchange && !this.emergencyStopped ? this.atcExchange.label : undefined,
        toolYaw: this.toolYaw,
        revolver: this.mountedToolId === INSPECTOR_TOOL && this.multiInspector ? { ...this.multiInspector.live } : undefined,
        wiper: this.mountedToolId === WIPER ? { ...getWiperState() } : undefined,
        debug: {
          press: m.press,
          bendXMm: m.bendXMm,
          bendYMm: m.bendYMm,
          tipSpeedMmS: this.lastTipSpeedMmS,
          glowParticles: m.activeGlowParticles,
          matteParticles: m.activeMatteParticles,
          spinRpm: this.lastSpinRpm,
        },
      });
    }
  };

  /** 개발용: 리볼버 검사기 겹침 보고 (칸끼리, 리볼버와 다른 공구·거치대) */
  collisionReport(): { internal: Array<[string, string]>; external: Array<[string, string]>; toolPairs?: Array<[string, string]> } {
    const mi = this.multiInspector;
    if (!mi) return { internal: [], external: [] };
    const slots = mi.drum.children.filter((c) => (c as THREE.Group).isGroup);
    const per = slots.map((g, i) => meshObbs(g, `slot${i}:`).filter((o) => !o.name.includes("hubjoint")));
    const internal: Array<[string, string]> = [];
    for (let i = 0; i < per.length; i++) for (let j = i + 1; j < per.length; j++) internal.push(...findOverlaps(per[i], per[j], 5));
    const mine = meshObbs(mi.group, "INSP:");
    const others: ReturnType<typeof meshObbs> = [];
    for (const [id, g] of Object.entries(this.toolGroups)) if (id !== "08_multi_inspector") others.push(...meshObbs(g, `${id}:`));
    this.toolRackGroup.children.forEach((c) => {
      if (Object.values(this.rackSlots).includes(c as THREE.Group)) return;
      // 도크 포크는 플랜지를 받치는 의도된 접촉면이라 제외
      others.push(...meshObbs(c, c.userData.ownDock ? "dock:" : "rack:").filter((o) => !o.name.includes("fork")));
    });
    if (this.kamvasBoard) others.push(...meshObbs(this.kamvasBoard, "tablet:"));
    const external = findOverlaps(mine, others, 40);
    // 거치대에 걸린 다른 공구끼리도 확인
    const ids = Object.keys(this.toolGroups);
    const toolPairs: Array<[string, string]> = [];
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      toolPairs.push(...findOverlaps(meshObbs(this.toolGroups[ids[i]], `${ids[i]}:`), meshObbs(this.toolGroups[ids[j]], `${ids[j]}:`), 3));
    }
    return { internal, external, toolPairs };
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.animId);
    this.resizeObserver.disconnect();
    this.renderer.domElement.removeEventListener("pointerdown", this.onPointerDown, { capture: true });
    this.renderer.domElement.removeEventListener("pointerup", this.onPointerUp);
    this.renderer.domElement.removeEventListener("pointermove", this.onPointerMove);
    this.renderer.domElement.removeEventListener("pointercancel", this.onPointerUp);
    if (this.homeTimer != null) window.clearTimeout(this.homeTimer);
    this.controls.dispose();
    this.screenTex.dispose();
    this.workTex.dispose();
    this.reliefTex.dispose();
    this.contam?.dispose();
    this.contamWorkTex?.dispose();
    this.contamDftTex?.dispose();
    this.marksTex.dispose();
    this.toolEffects.dispose();
    setDefectHitListener(null);
    for (const m of Object.values(this.rackLedMats)) m.dispose();
    for (const t of this.extraTextures) t.dispose();
    this.envRT.dispose();
    this.pmremGen.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
    this.dftHeatBtn?.parentElement?.remove();
  }
}
