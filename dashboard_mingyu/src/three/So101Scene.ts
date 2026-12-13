import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { ToolEffectsManager } from "./ToolEffects";
import {
  buildMultiInspectorTool,
  buildOverheadSensorGantry,
  selectRevolverSlot,
  updateRevolver,
  type MultiInspectorHandles,
  type OverheadSensorHandles,
} from "./InspectionRigBuilder";
import {
  applyDustLayerStroke,
  resetSurfaceWork,
  surfaceHeightMap,
  applyToolSurfaceStroke,
  extractBaseSurfaceData,
  type BaseSurfaceData,
} from "./SurfaceWorkRenderer";
import {
  QUADRANT_META,
  computeSolarLighting,
  plateToTabletMm,
  tabletToPlateMm,
  type WorkQuadrant,
} from "../utils/tabletSync";
import {
  P_C25_R03_Q3_ZONE,
  buildFullProcessStages,
  buildP_c25_r03_Q3YoloStages,
  eraseDefectsAlongStroke,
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
  type PipelineStatus,
  type RawTileDefect,
  type RectMm,
} from "./DefectPipeline";
import {
  REVOLVER_SLOTS,
  END_EFFECTOR_CATALOG,
  TOOL_TILT_DEG,
  grindRimFor,
  grindLeanDir,
  grindSparkDir,
  TOOL_RACK_SLOTS,
  detectToolSlotInCoords,
  type EndEffectorMeta,
  type ToolRackSlot,
} from "./toolCatalog";
import type { RevolverSlotId, SceneLiveSample, ZoneRect } from "../types";
import type { DefectChip } from "../utils/tabletSync";
import { buildDefectLayers, syncDefectLayers, type DefectLayers } from "./DefectLayer";
import { findOverlaps, meshObbs } from "./CollisionCheck";
import { MOUNT_FOOT_GAP, MOUNT_PLATE_T, buildMountFixture } from "./MountFixtureBuilder";
import { DEMO_MASKING_ZONES, DEMO_TARGET_ZONES, DEMO_WAYPOINTS } from "../api/mockData";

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
/** 그라인더를 한 자리에 대고 있을 때 깎임을 쌓는 간격(ms) */
const DWELL_MS = 100;
const RELIEF_VIS = 1.0;
const RELIEF_SEG_X = 600;
const RELIEF_SEG_Y = 400;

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

export type CameraPreset = "orbit" | "top" | "side" | "closeup" | "toolcloseup";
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
  "07_airless_spray_gun": [
    [78, 48], [235, 48], [235, 84], [78, 84], [78, 120], [235, 120], [235, 156], [78, 156],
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
/**
 * #8 리볼버 검사 헤드 전용 도크.
 * 리볼버(반지름 약 100 mm, 아래로 약 130 mm)는 40 mm 간격의 공구 거치대 칸에 들어가지 않아
 * 옆 공구·거치대 프레임·태블릿을 뚫었다. 그래서 태블릿 오른쪽 바깥, 로봇 쪽 앞에 높은 단독 도크를 둔다.
 * 위치는 SO-101 역기구학으로 커플러 도킹 자세가 나오는 범위에서 골랐고,
 * collisionReport()로 다른 공구·거치대·태블릿과 겹치지 않음을 확인한다.
 */
const INSPECTOR_DOCK = { bxMm: 445, byMm: -40, deckZ: 0.19, yaw: -Math.PI / 2 };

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
  /** 니들이 슬래그·스패터를 쳐서 조각이 떨어져 나감 (판 mm). 태블릿에도 같은 모션을 보내는 용도 */
  onDefectChips?: (chips: DefectChip[]) => void;
  onPipelineStatus?: (status: PipelineStatus) => void;
  onToolAutoChange?: (toolId: string) => void;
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
  private toolGroups: Record<string, THREE.Group> = {};
  private spinMeshes: Record<string, THREE.Mesh[]> = {};
  private coneMeshes: Record<string, THREE.Mesh> = {};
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
  private defectLayers: DefectLayers | null = null;
  private workDirty = false;
  private snapshotDirty = false;
  private lastCompositePush = 0;
  private lastSnapshotPush = 0;
  private lastExternalStrokeMs = 0;
  private lastVacuumDustMs = 0;
  private surfaceLoadSeq = 0;
  private surfaceImgTileId = "";
  private activeTileId = "P-c25-r03";
  private quadrant: WorkQuadrant = "q3";
  private readonly workCache = new Map<string, { work: ImageData; dust: ImageData }>();
  private rawDefects: RawTileDefect[] = [];
  private activeDefects: ActiveDefect[] = [];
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
  private maskZones: ZoneRect[] = DEMO_MASKING_ZONES;
  private targetZones: ZoneRect[] = DEMO_TARGET_ZONES;
  private plannedPath: [number, number][] = DEMO_WAYPOINTS;
  private debugPattern: DebugPattern = "auto";
  private contactOverride: ContactOverride = "auto";
  private debugSpeed = 1.0;
  private followTip = false;
  private lastTipSpeedMmS = 0;
  private lastSpinRpm = 0;
  private lastWorkPos: [number, number] = [152, 100];
  private readonly tmpFollowDelta = new V3();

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

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b1120);
    this.pmremGen = new THREE.PMREMGenerator(this.renderer);
    this.envRT = this.pmremGen.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.75;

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

    // Studio / solar lighting
    this.hemiLight = new THREE.HemisphereLight(0xe2e8f0, 0x1e293b, 0.85);
    this.scene.add(this.hemiLight);
    this.sunLight = new THREE.DirectionalLight(0xffffff, 1.05);
    this.sunLight.position.set(0.65, 1.25, 0.55);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    Object.assign(this.sunLight.shadow.camera, { left: -0.65, right: 0.65, top: 0.65, bottom: -0.65, near: 0.1, far: 3 });
    this.scene.add(this.sunLight);

    const rim = new THREE.DirectionalLight(0x38bdf8, 0.35);
    rim.position.set(-0.5, 0.6, -0.5);
    this.scene.add(rim);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(3, 3),
      new THREE.ShadowMaterial({ opacity: 0.35 })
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
      new THREE.MeshStandardMaterial({ color: 0x16181b, roughness: 0.45, metalness: 0.2 })
    );
    body.position.set(SCX, 0, KV.bodyH / 2);
    body.castShadow = true;
    body.receiveShadow = true;
    board.add(body);

    const glass = new THREE.Mesh(
      new THREE.ShapeGeometry(rr(KV.bodyD - 0.007, KV.bodyW - 0.007, 0.0085), 8),
      new THREE.MeshStandardMaterial({ color: 0x07080a, roughness: 0.2, metalness: 0.1 })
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
    this.overheadSensors = gantry;
    this.extraTextures.push(...gantry.textures);

    return screen;
  }

  private async loadCadAssets(): Promise<void> {
    let meshesLoaded = false;
    let kitLoaded = false;

    try {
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

        for (const [toolId, toolData] of Object.entries(pack.tools ?? {})) {
          const grp = new THREE.Group();
          const spins: THREE.Mesh[] = [];
          for (const [matKey, b64] of Object.entries(toolData.parts ?? {})) {
            const geo = parseBinarySTL(decodeBase64Bytes(b64).buffer);
            const mat = matMap[matKey] ?? new THREE.MeshStandardMaterial({ color: 0x94a3b8 });
            const mesh = new THREE.Mesh(geo, mat);
            mesh.castShadow = true;
            grp.add(mesh);
            if (toolId !== "00_atc_coupler") {
              this.toolEffects.registerMesh(toolId, matKey, mesh);
            }
            if (toolData.spin_part && matKey === toolData.spin_part) {
              spins.push(mesh);
            }
          }

          if (toolData.cone && toolData.cone !== "none") {
            const isSpray = toolId === "07_airless_spray_gun";
            const isBlast = toolId === "04_blasting_nozzle";
            const coneColor =
              toolData.cone === "blast" ? 0xf59e0b : toolData.cone === "vacuum" ? 0x38bdf8 : 0x8c929a;
            const coneH = isSpray ? 0.030 : 0.018;
            const coneR = isSpray ? 0.015 : isBlast ? 0.012 : 0.013;
            const coneGeo = new THREE.ConeGeometry(coneR, coneH, 20, 1, true);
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
            if (isSpray) {
              coneMesh.scale.set(1.65, 1.0, 0.34);
            }
            const tipZ = (toolData.tcp_mm?.[2] ?? -104) / 1000;
            coneMesh.position.set(0, 0, tipZ + coneH / 2);
            coneMesh.visible = false;
            grp.add(coneMesh);
            this.coneMeshes[toolId] = coneMesh;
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
        this.syncToolMountingImmediate(this.activeToolId);
      }
    } catch {
      // Optional 7-tool end-effector pack unavailable
    }

    if (!this.disposed) {
      this.callbacks.onStatusChange?.({
        meshesLoaded,
        kitLoaded,
        message: meshesLoaded
          ? "SO-101 실제 CAD 모델(parts.json · kits.json) 적용 완료"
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

    if (this.defectLayers) {
      this.drawSurfaceLayers(ctx, ox, oy, ww, wh);
    } else if (this.surfaceImg) {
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

    ctx.strokeStyle = this.quadrant === "full" ? "rgba(56, 189, 248, 0.8)" : "rgba(245, 158, 11, 0.9)";
    ctx.lineWidth = this.quadrant === "full" ? 3 : 4;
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

    // Draw real tool_buttons.json right-margin tool slots (bx = 302..386 mm, by = 2..188 mm)
    ctx.save();
    ctx.font = "bold 18px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const slot of TOOL_RACK_SLOTS) {
      const [rx0, ry0] = this.workToCanvasPx(slot.range[0], slot.range[1]);
      const [rx1, ry1] = this.workToCanvasPx(slot.range[2], slot.range[3]);
      const isInsp = slot.toolId === "08_multi_inspector";
      ctx.fillStyle = isInsp ? "rgba(8, 28, 38, 0.78)" : "rgba(15, 23, 42, 0.72)";
      ctx.fillRect(rx0, ry0, rx1 - rx0, ry1 - ry0);
      ctx.strokeStyle = isInsp ? "rgba(34, 211, 238, 0.72)" : "rgba(245, 158, 11, 0.55)";
      ctx.lineWidth = 2;
      ctx.strokeRect(rx0, ry0, rx1 - rx0, ry1 - ry0);
      ctx.fillStyle = isInsp ? "#a5f3fc" : "rgba(226, 232, 240, 0.85)";
      ctx.fillText(`T${slot.slotNo}`, (rx0 + rx1) / 2, (ry0 + ry1) / 2);
    }
    ctx.restore();

    this.screenTex.needsUpdate = true;
    this.refreshReliefTexture();
  }

  private buildToolRack(): void {
    this.root.add(this.toolRackGroup);

    const anodizedMat = new THREE.MeshStandardMaterial({ color: 0x26303d, roughness: 0.48, metalness: 0.62 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.28, metalness: 0.84 });
    const padMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.88, metalness: 0.05 });

    // Base tray plate across bx=299..389, by=0..192
    const trayCenter = this.workToRoot(344, 96, 1.8);
    const tray = new THREE.Mesh(new THREE.BoxGeometry(0.194, 0.092, 0.0036), anodizedMat);
    tray.position.copy(trayCenter);
    tray.receiveShadow = true;
    tray.castShadow = true;
    this.toolRackGroup.add(tray);

    // 4 machined steel corner pillars rising to RACK_DECK_Z - 0.005
    const pillarH = RACK_DECK_Z - KV.bodyH - 0.006;
    const pillarZ = KV.bodyH + 0.003 + pillarH / 2;
    const pillarCoords: Array<[number, number]> = [
      [300, 2],
      [388, 2],
      [388, 190],
      [300, 190],
    ];
    const pillarGeo = new THREE.CylinderGeometry(0.0032, 0.0032, pillarH, 16);
    for (const [bx, by] of pillarCoords) {
      const pt = this.workToRoot(bx, by, 0);
      const pillar = new THREE.Mesh(pillarGeo, steelMat);
      pillar.rotation.x = PI / 2;
      pillar.position.set(pt.x, pt.y, pillarZ);
      pillar.castShadow = true;
      this.toolRackGroup.add(pillar);
    }

    // Upper CNC docking rails along both tool columns (bx=322 and bx=366) + cross bridges
    const railZ = RACK_DECK_Z - 0.006;
    const col1 = this.workToRoot(322, 95, 0);
    const col1Bar = new THREE.Mesh(new THREE.BoxGeometry(0.188, 0.008, 0.005), anodizedMat);
    col1Bar.position.set(col1.x, col1.y + 0.022, railZ);
    col1Bar.castShadow = true;

    const col2 = this.workToRoot(366, 95, 0);
    const col2Bar = new THREE.Mesh(new THREE.BoxGeometry(0.188, 0.008, 0.005), anodizedMat);
    col2Bar.position.set(col2.x, col2.y + 0.022, railZ);
    col2Bar.castShadow = true;

    const bridgeRear = this.workToRoot(344, 2, 0);
    const bridgeBar = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.092, 0.005), steelMat);
    bridgeBar.position.set(bridgeRear.x, bridgeRear.y, railZ);

    const bridgeFront = this.workToRoot(344, 190, 0);
    const bridgeFrontBar = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.092, 0.005), steelMat);
    bridgeFrontBar.position.set(bridgeFront.x, bridgeFront.y, railZ);
    this.toolRackGroup.add(col1Bar, col2Bar, bridgeBar, bridgeFrontBar);

    const collarGeo = new THREE.TorusGeometry(0.0182, 0.0022, 10, 28);
    const inspCollarMat = new THREE.MeshStandardMaterial({ color: 0x0891b2, roughness: 0.35, metalness: 0.55 });
    const padGeo = new THREE.CylinderGeometry(0.0155, 0.0155, 0.0014, 20);
    const ledGeo = new THREE.SphereGeometry(0.0025, 12, 12);

    for (const slot of TOOL_RACK_SLOTS) {
      const slotRoot = this.workToRoot(slot.bxMm, slot.byMm, 0);

      const ownDock = slot.toolId === "08_multi_inspector";
      const pad = new THREE.Mesh(padGeo, padMat);
      pad.visible = !ownDock;
      pad.rotation.x = PI / 2;
      pad.position.set(slotRoot.x, slotRoot.y, KV.bodyH + 0.0042);
      this.toolRackGroup.add(pad);

      const collar = new THREE.Mesh(
        collarGeo,
        slot.toolId === "08_multi_inspector" ? inspCollarMat : anodizedMat
      );
      collar.position.set(slotRoot.x, slotRoot.y, railZ);
      collar.visible = !ownDock;
      collar.castShadow = true;
      this.toolRackGroup.add(collar);

      const ledMat = new THREE.MeshBasicMaterial({ color: 0x334155 });
      const led = new THREE.Mesh(ledGeo, ledMat);
      led.position.set(slotRoot.x - 0.016, slotRoot.y - 0.016, RACK_DECK_Z - 0.0025);
      this.toolRackGroup.add(led);
      this.rackLedMats[slot.toolId] = ledMat;

      const slotGrp = new THREE.Group();
      if (slot.toolId === "08_multi_inspector") {
        const d = this.workToRoot(INSPECTOR_DOCK.bxMm, INSPECTOR_DOCK.byMm, 0);
        slotGrp.position.set(d.x, d.y, INSPECTOR_DOCK.deckZ);
        this.buildInspectorDock(d.x, d.y);
      } else {
        slotGrp.position.set(slotRoot.x, slotRoot.y, RACK_DECK_Z);
      }
      this.toolRackGroup.add(slotGrp);
      this.rackSlots[slot.toolId] = slotGrp;
    }

    // Build procedural #8 Multi-Purpose Inspector and park it immediately in Slot T8
    const multi = buildMultiInspectorTool();
    const t8Meta = END_EFFECTOR_CATALOG.find((t) => t.id === "08_multi_inspector");
    if (t8Meta) t8Meta.tcpMm = [0, 0, multi.tcpZmm];
    this.multiInspector = multi;
    this.toolGroups["08_multi_inspector"] = multi.group;
    this.extraTextures.push(...multi.textures);
    this.parkToolInRack("08_multi_inspector");
  }

  private updateRackLeds(): void {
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

    const grp = this.toolGroups[toolId];
    if (grp) {
      grp.position.set(0, 0, 0);
      grp.rotation.set(0, 0, 0);
      grp.visible = true;
      this.activeToolGroup.add(grp);
    }

    const meta = END_EFFECTOR_CATALOG.find((t) => t.id === toolId) ?? END_EFFECTOR_CATALOG[0];
    const [tx, ty, tz] = meta.tcpMm;
    this.effTip.position.set(tx / 1000, ty / 1000, tz / 1000);
    this.effBack.position.set(tx / 1000, ty / 1000, tz / 1000 + 0.01);
    this.updateRackLeds();
  }

  /** 커플러 도킹 목표점 (lift: 도크 위로 띄우는 높이, m) */
  private dockPoint(slot: { toolId: string; bxMm: number; byMm: number }, lift: number): THREE.Vector3 {
    if (slot.toolId === "08_multi_inspector") {
      const p = this.workToRoot(INSPECTOR_DOCK.bxMm, INSPECTOR_DOCK.byMm, 0);
      p.z = INSPECTOR_DOCK.deckZ + lift;
      return p;
    }
    const p = this.workToRoot(slot.bxMm, slot.byMm, 0);
    p.z = RACK_DECK_Z + lift;
    return p;
  }

  /** #8 리볼버 전용 도크: 바닥 받침판 + 기둥 + 수평 암 + 도킹 포크 (알루미늄 프로파일 20x20 기준) */
  private buildInspectorDock(cx: number, cy: number): void {
    const grp = new THREE.Group();
    grp.userData.ownDock = "08_multi_inspector";
    const alu = new THREE.MeshStandardMaterial({ color: 0xb8c0c8, roughness: 0.38, metalness: 0.8 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x26303d, roughness: 0.48, metalness: 0.62 });
    const cyan = new THREE.MeshStandardMaterial({ color: 0x0891b2, roughness: 0.35, metalness: 0.55 });
    const rubber = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.9, metalness: 0.0 });
    // 리볼버(yaw -90°)는 도크 중심 기준 x -75..+68 mm, y -22..+100 mm, 아래로 129 mm를 차지한다.
    // 기둥은 그 범위 밖(+X, 태블릿 바깥 +Y 쪽)에 세우고 수평 암으로 포크를 받친다.
    const postX = cx + 0.092, postY = cy + 0.045;
    const deck = INSPECTOR_DOCK.deckZ;
    // 도크는 받침판 밖 책상 위에 선다 (루트는 받침판 윗면 기준이라 바닥은 아래로 floorZ)
    const floorZ = -(MOUNT_PLATE_T + MOUNT_FOOT_GAP);
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.09, 0.006), dark);
    base.position.set(postX, postY, floorZ + 0.003);
    const feet: THREE.Mesh[] = [];
    for (const [dx, dy] of [[-0.028, -0.038], [0.028, -0.038], [0.028, 0.038], [-0.028, 0.038]]) {
      const f = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.002, 12), rubber);
      f.rotation.x = Math.PI / 2;
      f.position.set(postX + dx, postY + dy, floorZ + 0.001);
      feet.push(f);
    }
    const postH = deck + 0.012 - (floorZ + 0.006);
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.02, postH), alu);
    post.position.set(postX, postY, floorZ + 0.006 + postH / 2);
    // 암: 기둥 → 포크 뒤판 (도크 위쪽 판면 높이에 얹힘)
    const ax0 = cx + 0.03, ax1 = postX;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(ax1 - ax0, 0.02, 0.012), alu);
    arm.position.set((ax0 + ax1) / 2, postY, deck + 0.012);
    const armDiag = new THREE.Mesh(new THREE.BoxGeometry(0.02, postY - cy, 0.012), alu);
    armDiag.position.set(ax0 + 0.01, (cy + postY) / 2, deck + 0.012);
    // 도킹 포크: 플랜지(Ø37)를 양쪽에서 받치는 U자, 리볼버 목이 지나가도록 가운데를 비움
    const forkL = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.008, 0.006), cyan);
    forkL.position.set(cx + 0.006, cy - 0.024, deck + 0.003);
    forkL.name = "fork";
    const forkR = forkL.clone();
    forkR.position.y = cy + 0.024;
    const forkBack = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.056, 0.006), cyan);
    forkBack.position.set(cx + 0.024, cy, deck + 0.003);
    forkBack.name = "fork";
    post.name = "dock_post";
    arm.name = "dock_arm";
    armDiag.name = "dock_arm";
    base.name = "dock_base";
    for (const m of [base, post, arm, armDiag, forkL, forkR, forkBack, ...feet]) {
      m.castShadow = true;
      m.receiveShadow = true;
      grp.add(m);
    }
    this.toolRackGroup.add(grp);
  }

  private parkToolInRack(toolId: string): void {
    const grp = this.toolGroups[toolId];
    const slotGrp = this.rackSlots[toolId];
    const slotMeta = TOOL_RACK_SLOTS.find((s) => s.toolId === toolId);
    if (grp && slotGrp && slotMeta) {
      grp.position.set(0, 0, 0);
      grp.rotation.set(0, 0, toolId === "08_multi_inspector" ? INSPECTOR_DOCK.yaw : slotMeta.dockYaw);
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

  private redrawMarksOverlay(): void {
    const ctx = this.marksCanvas.getContext("2d");
    if (!ctx) return;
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
      const scoped = this.activeDefects.filter((d) => d.inScope);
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

    // Masking exclusion rectangles
    for (const z of this.maskZones) {
      const [x0, y0] = toVis(z.x0, z.y0);
      const [x1, y1] = toVis(z.x1, z.y1);
      ctx.fillStyle = "rgba(239, 68, 68, 0.24)";
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      ctx.save();
      ctx.setLineDash([8, 5]);
      ctx.strokeStyle = "#ef4444";
      ctx.lineWidth = 2.5;
      ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
      ctx.restore();
    }

    // Target regions
    for (const z of this.targetZones) {
      const [x0, y0] = toVis(z.x0, z.y0);
      const [x1, y1] = toVis(z.x1, z.y1);
      ctx.strokeStyle = "rgba(245, 158, 11, 0.75)";
      ctx.lineWidth = 2;
      ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    }

    // Planned path
    if (this.plannedPath.length >= 2) {
      ctx.save();
      ctx.setLineDash([6, 6]);
      ctx.strokeStyle = "rgba(56, 189, 248, 0.75)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      this.plannedPath.forEach(([bx, by], i) => {
        const [px, py] = toVis(bx, by);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
    this.marksTex.needsUpdate = true;
  }

  /** 도구 자국: 이 도구로 안 떨어지는 결함은 보호하고, 방금 떨어진 결함 자리에는 도구별 자국을 남긴다 */
  private strokeSurface(fctx: CanvasRenderingContext2D, params: Parameters<typeof applyToolSurfaceStroke>[1]): void {
    applyToolSurfaceStroke(fctx, {
      ...params,
      protectBoxesMm: protectedDefectBoxes(this.activeDefects, params.toolId),
      maskBoxesMm: maskBoxes(this.activeDefects),
      grindRim: grindRimFor(params.toolId, params.x0Mm, params.y0Mm, params.x1Mm, params.y1Mm, params.pxPerMm, this.grindLean),
      pressure: params.pressure ?? this.toolPressure,
      dustCtx: this.fullDustCanvas.getContext("2d"),
    });
    stampRemovalMarks(fctx, this.activeDefects, 4);
  }



  private clearDustLayer(): void {
    const dctx = this.fullDustCanvas.getContext("2d");
    if (!dctx) return;
    dctx.clearRect(0, 0, this.fullDustCanvas.width, this.fullDustCanvas.height);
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

  /** 판 표면(보이는 사분면) = 깨끗한 판 + 남은 결함 레이어 */
  private drawSurfaceLayers(ctx: CanvasRenderingContext2D, dx: number, dy: number, dw: number, dh: number): void {
    const L = this.defectLayers;
    if (!L) return;
    const qm = QUADRANT_META[this.quadrant];
    const k = L.pxPerMm;
    ctx.drawImage(L.clean, qm.ox * k, qm.oy * k, qm.w * k, qm.h * k, dx, dy, dw, dh);
    ctx.drawImage(L.layer, qm.ox * k, qm.oy * k, qm.w * k, qm.h * k, dx, dy, dw, dh);
  }

  /** 결함 레이어를 지금 판 이미지·결함 목록으로 새로 만들고, 이미 떨어진 결함은 바로 반영한다 */
  private rebuildDefectLayers(): void {
    if (!this.baseSurface || !this.activeDefects.length) {
      this.defectLayers = null;
    } else {
      this.defectLayers = buildDefectLayers(this.baseSurface, this.activeDefects, 4);
      syncDefectLayers(this.defectLayers, this.activeDefects);
    }
    this.redrawBaseScreen();
    this.snapshotDirty = true;
    this.workDirty = true;
  }

  /** 요철 판 텍스처 = 판 표면(깨끗한 판 + 결함 레이어) + 작업 레이어 + 분진 레이어 */
  private refreshReliefTexture(): void {
    const ctx = this.reliefCanvas.getContext("2d");
    if (!ctx) return;
    const W = this.reliefCanvas.width, H = this.reliefCanvas.height;
    const qm = QUADRANT_META[this.quadrant];
    if (this.defectLayers) {
      this.drawSurfaceLayers(ctx, 0, 0, W, H);
    } else if (this.surfaceImg && this.surfaceImg.complete && this.surfaceImg.naturalWidth > 0) {
      const iw = this.surfaceImg.naturalWidth, ih = this.surfaceImg.naturalHeight;
      ctx.drawImage(this.surfaceImg, (qm.ox / KV.workW) * iw, (qm.oy / KV.workH) * ih, (qm.w / KV.workW) * iw, (qm.h / KV.workH) * ih, 0, 0, W, H);
    } else {
      ctx.fillStyle = "#334155";
      ctx.fillRect(0, 0, W, H);
    }
    ctx.drawImage(this.fullWorkCanvas, qm.ox * 4, qm.oy * 4, qm.w * 4, qm.h * 4, 0, 0, W, H);
    ctx.drawImage(this.fullDustCanvas, qm.ox * 4, qm.oy * 4, qm.w * 4, qm.h * 4, 0, 0, W, H);
    this.reliefTex.needsUpdate = true;
    this.reliefDirty = true;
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

  private stampTrail(bxMm: number, byMm: number): void {
    if (bxMm < 0 || bxMm > KV.workW || byMm < 0 || byMm > KV.workH) return;
    if (this.trailSuppressed) return;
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
    const erased = eraseDefectsAlongStroke(
      fctx,
      this.activeDefects,
      this.activeToolId,
      px0,
      py0,
      px1,
      py1,
      4,
      this.defectLayers
    );
    if (erased > 0) {
      this.snapshotDirty = true;
      this.workDirty = true;
      if (this.yoloOverlayActive) {
        this.redrawMarksOverlay();
      }
    }

    const activeClip = this.pipeline?.running
      ? this.pipeline.stages[this.pipeline.stageIdx]?.clipRects
      : undefined;

    const dctx = this.fullDustCanvas.getContext("2d");
    const dustChanged = dctx
      ? applyDustLayerStroke(dctx, {
          toolId: this.activeToolId,
          x0Mm: px0 * qm.scale,
          y0Mm: py0 * qm.scale,
          x1Mm: px1 * qm.scale,
          y1Mm: py1 * qm.scale,
          pxPerMm: 4 / qm.scale,
          clipRectsMm: activeClip,
        })
      : false;

    if (this.activeToolId === "05_vacuum_air_nozzle") {
      this.lastTrailPt = [bxMm, byMm];
      if (!dustChanged) {
        return;
      }
      this.lastVacuumDustMs = performance.now();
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

    const erased = eraseDefectsAlongStroke(
      fctx,
      this.activeDefects,
      toolId,
      px0,
      py0,
      px1,
      py1,
      4,
      this.defectLayers
    );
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
    const dctx = this.fullDustCanvas.getContext("2d");
    if (dctx) {
      const dustChanged = applyDustLayerStroke(dctx, {
        toolId,
        x0Mm: px0 * qm.scale,
        y0Mm: py0 * qm.scale,
        x1Mm: px1 * qm.scale,
        y1Mm: py1 * qm.scale,
        pxPerMm: 4 / qm.scale,
      });
      if (toolId === "05_vacuum_air_nozzle" && dustChanged) {
        this.lastVacuumDustMs = performance.now();
        this.snapshotDirty = true; // 빨아들인 결과를 태블릿에도
      }
    }
    this.refreshVisibleWorkCanvas();
    this.workDirty = true;
    this.lastExternalStrokeMs = performance.now();
  }

  setTileDefects(raw: RawTileDefect[], tileId?: string): void {
    this.rawDefects = raw;
    if (this.pipeline?.running && tileId && tileId === this.activeTileId) {
      return;
    }
    const scopeRect: RectMm | undefined =
      this.pipeline?.mode === "q3_yolo" || this.quadrant === "q3" ? [0, 100, 150, 200] : undefined;
    this.activeDefects = prepareActiveDefects(raw, this.surfaceImg, scopeRect);
    this.rebuildDefectLayers();
    if (this.pipeline?.running) {
      this.stopFullPipeline();
    }
  }

  private buildPipelineStatus(): PipelineStatus {
    const pl = this.pipeline;
    const removable = this.activeDefects.filter(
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

  startFullPipeline(speed = 2): void {
    if (this.emergencyStopped) return;
    this.yoloOverlayActive = false;
    this.activeZoneSpec = null;
    this.setQuadrant("full");
    this.demoAutoplay = false;
    this.lastTrailPt = null;
    this.workCache.delete(this.activeTileId);
    this.clearWorkLayer();
    this.activeDefects = prepareActiveDefects(this.rawDefects, this.surfaceImg);
    this.rebuildDefectLayers();

    const stages = buildFullProcessStages(this.activeDefects);
    this.pipeline = {
      mode: "full",
      quadrant: "full",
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
    this.activeDefects = prepareActiveDefects(
      this.rawDefects,
      this.surfaceImg,
      [0, 100, 150, 200]
    );
    this.rebuildDefectLayers();

    const stages = buildP_c25_r03_Q3YoloStages(this.activeDefects);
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
    const isQ3 = this.pipeline?.mode === "q3_yolo" || this.quadrant === "q3";
    const targetQ: WorkQuadrant = isQ3 ? "q3" : "full";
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
    this.activeDefects = prepareActiveDefects(
      this.rawDefects,
      this.surfaceImg,
      isQ3 ? [0, 100, 150, 200] : undefined
    );
    this.rebuildDefectLayers();

    const stages = isQ3
      ? buildP_c25_r03_Q3YoloStages(this.activeDefects)
      : buildFullProcessStages(this.activeDefects);
    const fctx = this.fullWorkCanvas.getContext("2d");
    const dctx = this.fullDustCanvas.getContext("2d");
    if (fctx) {
      eraseOilDefectsInstant(fctx, this.activeDefects, 4);
      if (this.defectLayers) syncDefectLayers(this.defectLayers, this.activeDefects);
      for (const st of stages) {
        if (!st.segments.length || st.toolId === "08_multi_inspector") continue;
        if (st.toolId === "06_pressure_fed_stripe_brush" || st.toolId === "07_airless_spray_gun") this.clearDustLayer();
        for (const seg of st.segments) {
          if (seg.points.length === 1) {
            const [x, y] = seg.points[0];
            eraseDefectsAlongStroke(fctx, this.activeDefects, st.toolId, x, y, x, y, 4, this.defectLayers);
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
            if (dctx) {
              applyDustLayerStroke(dctx, {
                toolId: st.toolId,
                x0Mm: x * qm.scale,
                y0Mm: y * qm.scale,
                x1Mm: x * qm.scale,
                y1Mm: y * qm.scale,
                pxPerMm: 4 / qm.scale,
                clipRectsMm: st.clipRects,
              });
            }
          } else {
            for (let i = 0; i < seg.points.length - 1; i++) {
              const [x0, y0] = seg.points[i];
              const [x1, y1] = seg.points[i + 1];
              eraseDefectsAlongStroke(fctx, this.activeDefects, st.toolId, x0, y0, x1, y1, 4, this.defectLayers);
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
              if (dctx) {
                applyDustLayerStroke(dctx, {
                  toolId: st.toolId,
                  x0Mm: x0 * qm.scale,
                  y0Mm: y0 * qm.scale,
                  x1Mm: x1 * qm.scale,
                  y1Mm: y1 * qm.scale,
                  pxPerMm: 4 / qm.scale,
                  clipRectsMm: st.clipRects,
                });
              }
            }
          }
        }
      }
      // Guarantee all removable in-scope defects are cleanly resolved under Stage 7 primer
      for (const d of this.activeDefects) {
        if (d.inScope && d.requiredTool !== "mask") {
          d.progress = 1;
          d.removed = true;
        }
      }
      if (this.defectLayers) syncDefectLayers(this.defectLayers, this.activeDefects);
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

    if (this.yoloOverlayActive) {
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
      if (this.yoloOverlayActive) {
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
      if (this.yoloOverlayActive) this.redrawMarksOverlay();
      this.emitPipelineStatus(true);
      return;
    }

    if (next.toolId === "06_pressure_fed_stripe_brush" || next.toolId === "07_airless_spray_gun") {
      // 도장 전 표면 먼지 기준(ISO 8502-3) 통과 상태에서 칠한다: 남은 블라스트 먼지는 도장 전에 없앤다
      this.clearDustLayer();
    }

    if (next.key === "c2_oil_salt") {
      const fctx = this.fullWorkCanvas.getContext("2d");
      if (fctx) {
        eraseOilDefectsInstant(fctx, this.activeDefects, 4);
      if (this.defectLayers) syncDefectLayers(this.defectLayers, this.activeDefects);
        this.refreshVisibleWorkCanvas();
        this.workDirty = true;
        this.snapshotDirty = true;
        if (this.yoloOverlayActive) this.redrawMarksOverlay();
      }
      pl.dwellLeft = next.dwellSec ?? 0.75;
      this.emitPipelineStatus(true);
      return;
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
      if (this.yoloOverlayActive) this.redrawMarksOverlay();
      this.emitPipelineStatus(true);
      return;
    }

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
      if (this.yoloOverlayActive) this.redrawMarksOverlay();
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

    if (pl.lifting) {
      this.lastTrailPt = null;
      const startPt = seg.points[0];
      if (startPt) {
        const [tbx, tby] = plateToTabletMm(startPt[0], startPt[1], pl.quadrant);
        this.moveToTabletPoint(tbx, tby, false);
      }
      pl.dwellLeft -= dt * pl.speed;
      if (pl.dwellLeft <= 0) {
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
      pl.dwellLeft -= dt * pl.speed;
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
    pl.segFrac += (dt * 145 * pl.speed) / (len * qm.scale);
    const t = Math.min(1, pl.segFrac);
    const px = pA[0] + (pB[0] - pA[0]) * t;
    const py = pA[1] + (pB[1] - pA[1]) * t;
    const [tbx, tby] = plateToTabletMm(px, py, pl.quadrant);
    this.moveToTabletPoint(tbx, tby, true);

    if (pl.segFrac >= 1) {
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

  setQuadrant(q: WorkQuadrant): void {
    if (this.quadrant === q) return;
    this.quadrant = q;
    this.lastTrailPt = null;
    this.redrawBaseScreen();
    this.refreshVisibleWorkCanvas();
    this.redrawMarksOverlay();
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
    if (this.defectLayers) {
      cctx.drawImage(this.defectLayers.reveal, 0, 0, cw, ch);
      cctx.drawImage(this.defectLayers.layer, 0, 0, cw, ch);
    }
    cctx.drawImage(this.fullWorkCanvas, 0, 0, cw, ch);
    cctx.drawImage(this.fullDustCanvas, 0, 0, cw, ch);
    try {
      return this.compositeCanvas.toDataURL("image/png");
    } catch {
      return null;
    }
  }

  /** 분진 레이어만 (태블릿이 따로 들고 진공으로 지울 수 있게) */
  getDustLayerDataUrl(): string | null {
    try {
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
      if (this.defectLayers) {
        ectx.drawImage(this.defectLayers.reveal, 0, 0, this.exportWorkCanvas.width, this.exportWorkCanvas.height);
        ectx.drawImage(this.defectLayers.layer, 0, 0, this.exportWorkCanvas.width, this.exportWorkCanvas.height);
      }
      ectx.drawImage(this.fullWorkCanvas, 0, 0);
      if (withDust) ectx.drawImage(this.fullDustCanvas, 0, 0);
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
    const dctx = this.fullDustCanvas.getContext("2d");
    if (dctx) {
      dctx.clearRect(0, 0, this.fullDustCanvas.width, this.fullDustCanvas.height);
    }
    this.lastVacuumDustMs = 0;
    resetSurfaceWork(this.baseSurface);
    this.refreshVisibleWorkCanvas();
    this.workDirty = false;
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
        this.activeDefects = prepareActiveDefects(this.rawDefects, img, scopeRect);
      }
      this.rebuildDefectLayers();
      this.redrawBaseScreen();
    };
    img.src = url;
  }

  setSyncedSurface(dataUrl: string, targetZones: ZoneRect[], clearPreviousTrail = true, tileId?: string): void {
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
        if (tileId) this.activeTileId = tileId;
        this.clearWorkLayer();
      }
      this.targetZones = targetZones;
      this.maskZones = [];
      this.lastTrailPt = null;
      this.redrawMarksOverlay();
    }
    this.setSurfaceTexture(dataUrl, tileId ?? this.activeTileId);
  }

  setOverlayData(maskZones: ZoneRect[], targetZones: ZoneRect[], plannedPath: [number, number][]): void {
    if (maskZones.length) this.maskZones = maskZones;
    if (targetZones.length) this.targetZones = targetZones;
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

  setFollowTip(on: boolean): void {
    this.followTip = on;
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
    const lat = (34.9 * PI) / 180;
    const dec = (-22.6 * PI) / 180;
    const H = ((hour - 12) * 15 * PI) / 180;
    const el = Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(H));
    const azS = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(lat) - Math.tan(dec) * Math.cos(lat));
    const az = azS + PI;

    const elevClamped = Math.max(0.32, el);
    const radius = 1.4;
    this.sunLight.position.set(
      0.2 + Math.sin(az) * Math.cos(elevClamped) * radius,
      Math.sin(elevClamped) * radius,
      -Math.cos(az) * Math.cos(elevClamped) * radius
    );

    const day = Math.max(0, Math.min(1, Math.sin(el) * 3));
    const low = Math.max(0, Math.min(1, 1 - Math.sin(el) * 4));
    this.sunLight.intensity = 0.22 + 1.05 * day;
    this.sunLight.color.setRGB(1, 1 - 0.28 * low, 1 - 0.5 * low);
    this.hemiLight.intensity = 0.38 + 0.55 * day;
    this.scene.environmentIntensity = 0.35 + 0.45 * day;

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
        const meta = END_EFFECTOR_CATALOG.find((t) => t.id === toolId) ?? END_EFFECTOR_CATALOG[0];
        const [tx, ty, tz] = meta.tcpMm;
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
      ex.label = `ATC: #${fromSlot.slotNo} 거치대 이동`;
      const p0 = this.dockPoint(fromSlot, 0.026);
      this.solveAtcCouplerPose(p0);
    } else if (phase === "dock_drop" && fromSlot) {
      ex.phaseDur = 0.26 * scale;
      ex.label = `ATC: #${fromSlot.slotNo} 공구 반납·해제`;
      const p0 = this.dockPoint(fromSlot, 0);
      this.solveAtcCouplerPose(p0);
    } else if (phase === "lift_empty" && fromSlot) {
      ex.phaseDur = 0.20 * scale;
      ex.label = "ATC: 빈 커플러 상승";
      const p0 = this.dockPoint(fromSlot, 0.026);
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
      ex.label = `ATC: #${toSlot.slotNo} 새 공구 이동`;
      const p0 = this.dockPoint(toSlot, 0.026);
      this.solveAtcCouplerPose(p0);
    } else if (phase === "dock_pick" && toSlot) {
      ex.phaseDur = 0.26 * scale;
      ex.label = `ATC: #${toSlot.slotNo} 정렬·잠금 체결`;
      const p0 = this.dockPoint(toSlot, 0);
      this.solveAtcCouplerPose(p0);
    } else if (phase === "lift_picked" && toSlot) {
      ex.phaseDur = 0.22 * scale;
      ex.label = `ATC: #${toSlot.slotNo} 작업 복귀 상승`;
      const p0 = this.dockPoint(toSlot, 0.026);
      this.solveAtcCouplerPose(p0);
    }
    this.updateRackLeds();
  }

  private stepAtcExchange(dt: number): void {
    const ex = this.atcExchange;
    if (!ex) return;
    ex.elapsed += dt;
    if (ex.elapsed < ex.phaseDur) return;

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
    const tp = contactPt.clone().sub(u.multiplyScalar(tilt.radiusMm / 1000));
    return { tp, td };
  }

  /** toolPoseAt의 역: 현재 TCP·축에서 실제로 면에 닿는 점 (기울인 원판이면 가장 낮은 가장자리) */
  private contactFromTip(p: THREE.Vector3, d: THREE.Vector3): THREE.Vector3 {
    const tilt = TOOL_TILT_DEG[this.mountedToolId];
    if (!tilt) return p;
    const down = new V3(0, 0, -1);
    const u = down.clone().sub(d.clone().multiplyScalar(down.dot(d)));
    if (u.lengthSq() < 1e-10) return p;
    return p.clone().add(u.normalize().multiplyScalar(tilt.radiusMm / 1000));
  }

  /** 누르는 힘 (0~1). 그라인더는 클수록 같은 시간에 더 깊이 깎인다 */
  setToolPressure(v: number): void {
    this.toolPressure = Math.max(0, Math.min(1, v));
  }

  moveToTabletPoint(bxMm: number, byMm: number, contact = true): number {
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
    const contactPt = this.workToRoot(cx, cy, (effectiveContact ? 0.5 : 18) + this.surfaceZMm(cx, cy));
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
      } else if (this.pipeline?.running) {
        this.stepPipeline(dt);
      } else if (this.demoAutoplay) {
        this.stepDemo(dt);
      }

      const alpha = Math.min(1, dt * (this.atcExchange ? 13.0 : 8.5));
      for (let i = 0; i < 6; i++) {
        this.currentQ[i] += (this.targetQ[i] - this.currentQ[i]) * alpha;
      }
    }

    const fkNow = this.fk(this.currentQ);
    const p = this.contactFromTip(fkNow.p, fkNow.d);
    const [bx, by, bzRaw] = this.rootToWork(p);
    const bz = bzRaw - this.surfaceZMm(bx, by);
    const touching =
      this.emergencyStopped || this.atcExchange
        ? false
        : this.contactOverride === "lift"
          ? false
          : this.contactOverride === "force_on"
            ? true
            : bz <= 3.5 && bz >= -4.0 && this.contactActive;

    // Track tip world velocity & align broadside yaw of flat stripe brush / spray gun to stroke direction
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
    if (useBroadYaw) {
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

    if (touching && !this.emergencyStopped && bx >= 0 && bx <= KV.workW && by >= 0 && by <= KV.workH) {
      this.stampTrail(bx, by);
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

    const zOff = this.toolEffects.update({
      dt,
      now,
      toolId: mountedId,
      touching,
      activeGrp,
      velLocal: this.tmpVelLocal,
      tipRoot: p,
      hasDustUnderTip: now - this.lastVacuumDustMs < 260,
      sparkDirRoot: this.grinderSparkDirRoot(),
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
      // 흐름도 노드 → 리볼버 칸
      const nodeSlot: Record<string, RevolverSlotId> = {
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
      if (inspActive && stKey && nodeSlot[stKey]) {
        selectRevolverSlot(this.multiInspector, nodeSlot[stKey]);
      } else if (inspActive && !touching && !this.pipeline?.running) {
        // 수동 장착 시연: 접촉하지 않을 때 6칸을 차례로 사용
        const idx = Math.floor(now / 2600) % REVOLVER_SLOTS.length;
        selectRevolverSlot(this.multiInspector, REVOLVER_SLOTS[idx].id);
      } else if (!inspActive) {
        selectRevolverSlot(this.multiInspector, REVOLVER_SLOTS[0].id);
      }
      updateRevolver(this.multiInspector, dt, now, inspActive, touching);
    }

    if (this.followTip) {
      this.tmpFollowDelta
        .copy(this.tmpTipWorld)
        .sub(this.controls.target)
        .multiplyScalar(Math.min(1, dt * 6));
      this.controls.target.add(this.tmpFollowDelta);
      this.camera.position.add(this.tmpFollowDelta);
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);

    this.updateReliefGeometry(now);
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

    if (now - this.lastSamplePush > 80) {
      this.lastSamplePush = now;
      const m = this.toolEffects.getMetrics();
      this.callbacks.onSample?.({
        jointsRad: this.currentQ.slice(),
        jointsDeg: this.currentQ.map((r) => Math.round(((r * 180) / PI) * 10) / 10),
        tipMm: [Math.round(bx * 10) / 10, Math.round(by * 10) / 10, Math.round(bz * 10) / 10],
        ikErrMm: Math.round(this.ikErrMm * 10) / 10,
        contact: touching,
        atcState: this.emergencyStopped
          ? "E-STOP 비상정지"
          : this.atcExchange
            ? this.atcExchange.label
            : undefined,
        toolYaw: this.toolYaw,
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
    const mine = meshObbs(mi.group, "T8:");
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
  }
}
