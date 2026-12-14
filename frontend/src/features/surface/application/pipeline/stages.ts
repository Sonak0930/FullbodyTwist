// 공정 단계 조립 (수퍼바이저 supervisor.py 의 단계 루프 + decision.py 단계 목록에 해당): 흐름도 B0~E5 단계를 판단·경로로 채운다.
import { WIPER_TOOL_ID } from "../../../tooling/domain/wiperState";
import type { BareGrid, BaseSurfaceData, BeadLine } from "../../infrastructure/SurfaceWorkRenderer";
import { detectJointLayout, insetRect, rimLines, type JointLayout } from "../../domain/JointBands";
import { TOOL_CONTACT_R_PLATE_MM } from "../../../tooling/domain/toolCatalog";
import type { RectMm, BareSteelZoneSpec, ActiveDefect, MotionSegment, PipelineStage } from "./types";
import { PLAN_START_MM, planPerTarget, segsEnd, buildRasterSegments, buildCoatZoneRects, buildBareAreaSegments, buildRustBrushSegments, boxCoverSegments, boxToLineOrPoint, detectWeldSeamLines, buildEdgeRoundingSegments, buildDftGridSegments, buildDegreaseSegments, rectsRasterSegments, clampPtToRect, clampSegmentToRect, spatterClusterCenters } from "./planning";

export const P_C25_R03_Q3_ZONE: BareSteelZoneSpec = {
  quadrant: "q3",
  blastClipRects: [
    [0, 100, 17.8, 200],
    [0, 145, 150, 181.8],
  ],
  // 프라이머는 블라스트 면을 덮고 기존 도막(보호 구역) 가장자리까지 1.5 mm 겹쳐 올라간다.
  // (블라스트하지 않은 틈이 맨 바탕으로 남아 지저분해 보이지 않게)
  primerClipRects: [
    [0, 100, 33, 200],
    [0, 131, 150, 195],
  ],
  protectedPaintRects: [
    [31.5, 100, 150, 132.5],
    [22, 193.5, 150, 200],
  ],
};

/** 표면처리 맨 앞에 B0 사전 탈지 단계를 끼우고 단계 번호를 다시 매긴다 (기름 자국이 없으면 넣지 않는다) */
function withDegreaseStage(stages: PipelineStage[], defects: ActiveDefect[]): PipelineStage[] {
  const oils = defects.filter((d) => d.inScope && d.cls === "oil" && !d.removed);
  const out = stages.slice();
  if (oils.length) {
    const at = Math.max(0, out.findIndex((st) => st.key !== "yolo_detect"));
    out.splice(at, 0, {
      idx: 0,
      key: "b0_degrease",
      phase: "① 표면처리",
      node: "B0",
      shortLabel: "B0·탈지",
      label: "B0 사전 탈지 · T1 롤식 용제 와이퍼 (국부)",
      toolId: WIPER_TOOL_ID,
      motionLabel: "한 방향 밀어 닦기",
      criteria: "유분 없음 (남으면 다시 닦기)",
      inspector: "CAM-2(UV)",
      fsmState: "Execution",
      clipRects: out[at]?.clipRects,
      ...(() => {
        // 기름마다 작업, 판 가운데에서 가까운 순 (수퍼바이저 규칙)
        const p = planPerTarget(oils, (d) => buildDegreaseSegments([d]), PLAN_START_MM);
        return { segments: p.segs, tasks: p.tasks };
      })(),
    });
  }
  return out.map((st, i) => ({ ...st, idx: i }));
}

export function buildFullProcessStages(
  defects: ActiveDefect[],
  beadLines?: BeadLine[],
  bareGrid?: BareGrid,
  baseSurface?: BaseSurfaceData | null
): PipelineStage[] {
  const lugs = defects.filter((d) => d.cls === "lug_mark").map((d) => d.boxMm as RectMm);
  const joints = detectJointLayout(baseSurface, lugs);
  return withDegreaseStage(buildFullProcessStagesCore(defects, beadLines, bareGrid, joints), defects);
}

export function buildP_c25_r03_Q3YoloStages(
  defects: ActiveDefect[],
  baseSurface?: BaseSurfaceData | null
): PipelineStage[] {
  const stages = buildQ3YoloStagesCore(defects);
  // 판 사진에서 이음부 띠를 찾으면, 손으로 잡아 둔 T자 구역(가장자리 여백이 남던 값) 대신
  // 같은 띠 사각형을 좌하(Q3) 칸으로 잘라 블라스트·진공·롤러·스프레이가 칸 끝까지 빠짐없이 작업하게 한다.
  const lugs = defects.filter((d) => d.cls === "lug_mark").map((d) => d.boxMm as RectMm);
  const joints = detectJointLayout(baseSurface, lugs);
  if (joints && joints.all.length) {
    const Q: RectMm = [0, 100, 150, 200];
    const cut = (r: RectMm): RectMm | null => {
      const o: RectMm = [Math.max(r[0], Q[0]), Math.max(r[1], Q[1]), Math.min(r[2], Q[2]), Math.min(r[3], Q[3])];
      return o[2] - o[0] > 1 && o[3] - o[1] > 1 ? o : null;
    };
    const masks = defects.filter((d) => d.inScope && d.requiredTool === "mask");
    const full = joints.all;
    const rects = full.map(cut).filter((r): r is RectMm => !!r);
    const grey = full.map((r) => cut(insetRect(r, full))).filter((r): r is RectMm => !!r);
    const rims: MotionSegment[] = [];
    for (const r of full) {
      for (const [p, q] of rimLines(r, full)) {
        // 변(가로 또는 세로 선분)을 Q3 칸 안으로 자른다
        const x0 = Math.max(Q[0], Math.min(p[0], q[0])), x1 = Math.min(Q[2], Math.max(p[0], q[0]));
        const y0 = Math.max(Q[1], Math.min(p[1], q[1])), y1 = Math.min(Q[3], Math.max(p[1], q[1]));
        if (x1 < x0 || y1 < y0 || (x1 - x0 < 1 && y1 - y0 < 1)) continue;
        rims.push({ kind: "line", points: [[x0, y0], [x1, y1]], contact: true });
      }
    }
    for (const st of stages) {
      if (st.key === "b6_q1_blast") { st.segments = rectsRasterSegments(rects, 6, masks); st.clipRects = rects; }
      else if (st.key === "c1_vacuum") { st.segments = rectsRasterSegments(rects, 12, masks); st.clipRects = rects; }
      else if (st.key === "d1_stripe") { st.segments = [...st.segments, ...rims]; st.clipRects = [...(st.clipRects ?? []), ...rects]; }
      else if (st.key === "d1_spray") {
        st.segments = [
          ...rectsRasterSegments(grey, 10, masks, { minLenMm: 24 }),
          ...rectsRasterSegments(grey, 10, masks, { minLenMm: 24, offsetFrac: 0.5 }),
        ];
        st.clipRects = grey;
      }
    }
  }
  return withDegreaseStage(stages, defects);
}

function buildFullProcessStagesCore(
  defects: ActiveDefect[],
  beadLines?: BeadLine[],
  bareGrid?: BareGrid,
  joints?: JointLayout | null
): PipelineStage[] {
  // 이음부 띠·땜질 사각형 (판 끝까지 곧게). 못 찾으면 예전 맨 강판 칸 지도 방식으로 돌아간다
  const jointRects = joints && joints.all.length ? joints.all : null;
  const masks = defects.filter((d) => d.requiredTool === "mask");
  const slags = defects.filter((d) => d.requiredTool === "01_needle_scaler");
  const spatters = defects.filter((d) => d.cls === "spatter");
  const linearGrind = defects.filter(
    (d) => d.requiredTool === "02_disc_grinder" && d.cls !== "spatter"
  );
  const rusts = defects.filter((d) => d.requiredTool === "03_power_wire_brush");
  const weldSegs = detectWeldSeamLines(defects, beadLines);

  // 작업 단위·순서는 수퍼바이저 규칙 (backend/supervisor/contract.json, 2026-12-14 결정):
  // 대상마다 작업 하나, 지금 공구 위치에서 가장 가까운 작업부터. 경로 모양은 웹 규칙 그대로.
  let pos: [number, number] = PLAN_START_MM;

  // B1: Needle scaler (slag area/line repeated passes) — 슬래그마다 작업
  const b1 = planPerTarget(slags, (d) => boxCoverSegments(d, TOOL_CONTACT_R_PLATE_MM["01_needle_scaler"]), pos);
  const b1Segs = b1.segs;
  pos = b1.end;

  // B2: Disc grinder (spatter point clusters) — 스패터 전체가 작업 하나(수퍼바이저 remove_spatter), 묶음은 가까운 순
  const spatterPts = spatterClusterCenters(spatters, undefined, pos);
  const b2Segs: MotionSegment[] = spatterPts.map(
    (pt): MotionSegment => ({ kind: "point", points: [pt], contact: true })
  );
  pos = segsEnd(b2Segs, pos);

  // B3: Disc grinder (linear weld bead & lug follow) — 결함마다 작업
  const b3 = planPerTarget(linearGrind, (d) => [boxToLineOrPoint(d)], pos);
  const b3Segs = b3.segs;

  // B4: Disc grinder (edge rounding — 3 passes or R >= 2 mm)
  const b4Segs = buildEdgeRoundingSegments(weldSegs, 3);

  // B5: Power brush (primer damage / local rust)
  // 녹 상자를 합쳐 덩어리마다 한 번씩 훑는다. 녹이 없으면 이 단계는 건너뛴다 (예전처럼 판 한가운데를 지어내 훑지 않음)
  const b5Segs: MotionSegment[] = buildRustBrushSegments(rusts, bareGrid, masks);
  // 브러시가 맨 강판 구역(+경계 겹침 1칸) 밖의 멀쩡한 도막을 문지르지 않게
  const brushClip = jointRects
    ? [...jointRects, ...(bareGrid ? buildCoatZoneRects(bareGrid, 1) : [])]
    : bareGrid ? buildCoatZoneRects(bareGrid, 1) : undefined;

  // B6·Q1: Blasting raster
  // 이음부 띠 전체를 판 끝까지 (첫 줄·끝 줄이 띠 가장자리에 오도록) 훑는다. 띠를 못 찾으면 맨 강판 칸 지도로.
  const bareBlast = jointRects
    ? rectsRasterSegments(jointRects, 6, masks)
    : bareGrid ? buildBareAreaSegments(bareGrid, 6, masks) : [];
  const b6Segs = bareBlast; // 맨 강판 구역이 없으면 블라스트할 곳도 없다 (판 전체를 훑지 않음)
  const blastClip = jointRects ?? undefined;
  // C1: Top-to-bottom vacuum & air sweep (y increases from top to bottom)
  const bareVac = jointRects
    ? rectsRasterSegments(jointRects, 12, masks)
    : bareGrid ? buildBareAreaSegments(bareGrid, 12, masks) : [];
  const c1Segs = bareVac; // 블라스트한 곳만 진공
  // D1: Multi-layer coating (Stripe x2 -> Spray x2)
  // 스트라이프 코트는 취약부 보강: 용접 비드, 취부 피스(러그) 자국만 롤러로 미리 칠한다. 처리한 면 전체가 아니다.
  const lugMarks = defects.filter((d) => d.cls === "lug_mark");
  const d1StripeSegs: MotionSegment[] = [
    ...weldSegs,
    ...weldSegs.map((s) => ({
      ...s,
      points: s.points.slice().reverse() as [number, number][],
    })),
    ...lugMarks.map(boxToLineOrPoint),
  ];
  // 롤러(커버 폭 35 mm)는 실제 크기인데 판 사진은 약 1/10 축척이라, 롤러 폭대로 칠하면 이음부 전체가 덮인다.
  // 칠이 묻는 범위를 비드(폭 11 mm) 양옆 2.5 mm, 러그 자국 둘레 2 mm로 막는다.
  const STRIPE_HALF_MM = 8;
  const stripeClip: RectMm[] = [
    ...weldSegs.map((s): RectMm => {
      const [[ax, ay], [bx, by]] = s.points as [[number, number], [number, number]];
      return [
        Math.min(ax, bx) - STRIPE_HALF_MM,
        Math.min(ay, by) - STRIPE_HALF_MM,
        Math.max(ax, bx) + STRIPE_HALF_MM,
        Math.max(ay, by) + STRIPE_HALF_MM,
      ];
    }),
    ...lugMarks.map((d): RectMm => [d.boxMm[0] - 2, d.boxMm[1] - 2, d.boxMm[2] + 2, d.boxMm[3] + 2]),
  ];
  // 보수 도장: 처리한 이음부(맨 강판)와 기존 도막에 겹치는 폭(6 mm)까지만 칠한다. 멀쩡한 기존 도막은 덮지 않는다
  const COAT_OVERLAP_CELLS = 2;
  const coatZone = bareGrid ? buildCoatZoneRects(bareGrid, COAT_OVERLAP_CELLS) : [];
  const zoneSpray = bareGrid
    ? [
        ...buildBareAreaSegments(bareGrid, 19.4, masks, { grow: COAT_OVERLAP_CELLS, yStart: 5, minLenMm: 24 }),
        ...buildBareAreaSegments(bareGrid, 19.4, masks, { grow: COAT_OVERLAP_CELLS, yStart: 14.7, minLenMm: 24 }),
      ]
    : [];
  // 보수 도장은 이음부(맨 강판 구역)에만. 구역을 모르면 판 전체를 칠하지 않는다
  let d1SpraySegs: MotionSegment[] = zoneSpray;
  let coatClip = zoneSpray.length && coatZone.length ? coatZone : undefined;
  if (jointRects) {
    // 실제 도크 사진처럼: 이음부 띠는 곧은 회색 띠, 양옆은 밝은 테두리, 판 끝까지 끊김 없이 옆 칸과 이어진다.
    // 롤러가 띠 가장자리를 먼저 밝게 칠하고(테두리), 스프레이 회색은 테두리 폭만큼 안쪽까지만 2층으로 덮는다.
    for (const r of jointRects) {
      for (const [p, q] of rimLines(r, jointRects)) d1StripeSegs.push({ kind: "line", points: [p, q], contact: true });
    }
    stripeClip.push(...jointRects);
    const greyRects = jointRects.map((r) => insetRect(r, jointRects));
    d1SpraySegs = [
      // 실물 사진처럼 바탕이 비치지 않는 고른 회색이 되도록 팬 반폭의 절반(10 mm) 간격으로 2층
      ...rectsRasterSegments(greyRects, 10, masks, { minLenMm: 24 }),
      ...rectsRasterSegments(greyRects, 10, masks, { minLenMm: 24, offsetFrac: 0.5 }),
    ];
    coatClip = greyRects;
  }
  // E2: DFT measurement grid (6 points)
  const e2DftSegs = buildDftGridSegments([28, 28, 272, 172], 3, 2);

  return [
    {
      idx: 0,
      key: "b1_slag",
      phase: "① 표면처리",
      node: "B1",
      shortLabel: "B1·슬래그",
      label: "B1 슬래그 치핑·박리 · T2 니들 스케일러",
      toolId: "01_needle_scaler",
      motionLabel: "면형 반복",
      criteria: "재인식 시 미검출",
      inspector: "CAM-1, CAM-2",
      fsmState: "Execution",
      segments: b1Segs,
      tasks: b1.tasks,
    },
    {
      idx: 1,
      key: "b2_spatter",
      phase: "① 표면처리",
      node: "B2",
      shortLabel: "B2·스패터",
      label: "B2 스패터 긁기·국소 연삭 · T3 그라인더",
      toolId: "02_disc_grinder",
      motionLabel: "점형 국소",
      criteria: "재인식 시 미검출",
      inspector: "CAM-2",
      fsmState: "Execution",
      segments: b2Segs,
    },
    {
      idx: 2,
      key: "b3_bead",
      phase: "① 표면처리",
      node: "B3",
      shortLabel: "B3·비드",
      label: "B3 비드 덧살 연삭 · T3 그라인더",
      toolId: "02_disc_grinder",
      motionLabel: "선형 추종",
      criteria: "재인식 시 미검출, 덧살 높이",
      inspector: "CAM-2, CAM-3",
      fsmState: "Execution",
      segments: b3Segs,
      tasks: b3.tasks,
    },
    {
      idx: 3,
      key: "b4_edge",
      phase: "① 표면처리",
      node: "B4",
      shortLabel: "B4·모서리",
      label: "B4 모서리 라운딩 · T3 그라인더 (3회 연삭)",
      toolId: "02_disc_grinder",
      motionLabel: "선형 추종 (3회)",
      criteria: "R ≥ 2 mm 또는 3회 연삭",
      inspector: "CAM-3, 패스 로그",
      fsmState: "Execution",
      segments: b4Segs,
    },
    {
      idx: 4,
      key: "b5_rust",
      phase: "① 표면처리",
      node: "B5",
      shortLabel: "B5·녹전처리",
      label: "B5 프라이머 손상·녹 국부 전처리 · T4 파워 브러시",
      toolId: "03_power_wire_brush",
      motionLabel: "선형 / 면형",
      criteria: "재인식 시 미검출",
      inspector: "CAM-2",
      fsmState: "Execution",
      clipRects: brushClip,
      segments: b5Segs,
    },
    {
      idx: 5,
      key: "be_env",
      phase: "① 표면처리",
      node: "BE",
      shortLabel: "BE·환경확인",
      label: "BE 블라스팅 환경 확인 (RH ≤ 85%, 강판 ≥ 이슬점 + 3℃)",
      toolId: "04_blasting_nozzle",
      motionLabel: "환경 게이트",
      criteria: "RH ≤ 85 %, 강판 ≥ 이슬점 + 3 ℃",
      inspector: "INS-1, CAM-4",
      fsmState: "Inspection",
      dwellSec: 0.7,
      segments: [],
    },
    {
      idx: 6,
      key: "b6_q1_blast",
      phase: "① 표면처리",
      node: "B6·Q1",
      shortLabel: "B6·블라스트",
      label: "B6·Q1 블라스팅 → 청정도·조도 검사 · T5 블라스팅 노즐",
      toolId: "04_blasting_nozzle",
      motionLabel: "면형 래스터",
      criteria: "Sa 2.5, 조도 30–75 μm",
      inspector: "CAM-2(표준 조명), INS-2",
      fsmState: "Execution",
      clipRects: blastClip,
      segments: b6Segs,
    },
    {
      idx: 7,
      key: "c1_vacuum",
      phase: "② 청소",
      node: "C1",
      shortLabel: "C1·분진청소",
      label: "C1 연마재·분진 제거 · T6 진공·에어 노즐",
      toolId: "05_vacuum_air_nozzle",
      motionLabel: "상부→하부 면형",
      criteria: "분진량 등급 ≤ 1",
      inspector: "INS-3",
      fsmState: "Execution",
      segments: c1Segs,
    },
    {
      idx: 8,
      key: "c2_oil_salt",
      phase: "② 청소",
      node: "C2",
      shortLabel: "C2·염분",
      label: "C2 염분 측정 (유분은 B0에서 제거)",
      toolId: "05_vacuum_air_nozzle",
      motionLabel: "오염 영역 국소",
      criteria: "NaCl ≤ 50 mg/m²",
      inspector: "INS-4",
      fsmState: "Execution",
      dwellSec: 0.75,
      segments: [],
    },
    {
      idx: 9,
      key: "d0_env",
      phase: "③ 도장",
      node: "D0",
      shortLabel: "D0·도장환경",
      label: "D0 도장 환경 확인 (RH ≤ 85%, 강판 ≥ 이슬점 + 3℃)",
      toolId: "06_pressure_fed_stripe_brush",
      motionLabel: "환경 게이트",
      criteria: "RH ≤ 85 %, 강판 ≥ 이슬점 + 3 ℃",
      inspector: "INS-1, CAM-4",
      fsmState: "Inspection",
      dwellSec: 0.65,
      segments: [],
    },
    {
      idx: 10,
      key: "d1_stripe",
      phase: "③ 도장",
      node: "D1",
      shortLabel: "D1·스트라이프",
      label: "D1 층별 도장(1/2) · T7 스트라이프 롤러 (2회 이상)",
      toolId: "06_pressure_fed_stripe_brush",
      motionLabel: "선형 2회 (층별)",
      criteria: "스트라이프·스프레이 각 2회 이상",
      inspector: "층수 로그, CAM-2(누락)",
      fsmState: "Execution",
      segments: d1StripeSegs,
      clipRects: stripeClip.length ? stripeClip : coatClip,
    },
    {
      idx: 11,
      key: "d1_spray",
      phase: "③ 도장",
      node: "D1",
      shortLabel: "D1·스프레이",
      label: "D1 층별 도장(2/2) · T8 에어리스 스프레이 (2회 이상)",
      toolId: "07_airless_spray_gun",
      motionLabel: "면형 래스터 2회",
      criteria: "스트라이프·스프레이 각 2회 이상",
      inspector: "층수 로그, CAM-2(누락)",
      fsmState: "Execution",
      segments: d1SpraySegs,
      clipRects: coatClip,
    },
    {
      idx: 12,
      key: "e1_surface",
      phase: "④ 검사·후속",
      node: "E1",
      shortLabel: "E1·표면확인",
      label: "E1 표면 상태 확인 · CAM-2 면형 스캔",
      toolId: "08_multi_inspector",
      motionLabel: "면형 스캔",
      criteria: "미도장부·오염 없음",
      inspector: "CAM-2",
      fsmState: "Inspection",
      dwellSec: 0.65,
      segments: [],
    },
    {
      idx: 13,
      key: "e2_dft",
      phase: "④ 검사·후속",
      node: "E2",
      shortLabel: "E2·도막두께",
      label: "E2 도막 두께 측정 · 만능 검사기 (INS-5)",
      toolId: "08_multi_inspector",
      motionLabel: "측정점 격자",
      criteria: "90/10 규칙, NDFT 320 μm",
      inspector: "INS-5",
      fsmState: "Inspection",
      segments: e2DftSegs,
    },
    {
      idx: 14,
      key: "e3_defect",
      phase: "④ 검사·후속",
      node: "E3",
      shortLabel: "E3·결함판별",
      label: "E3 도장 결함 판별 · 비스듬 조명 스캔",
      toolId: "08_multi_inspector",
      motionLabel: "면형 스캔",
      criteria: "핀홀·흘러내림·들뜸·과도막 없음",
      inspector: "CAM-2(비스듬 조명), INS-5",
      fsmState: "Inspection",
      dwellSec: 0.65,
      segments: [],
    },
    {
      idx: 15,
      key: "e4_e5_qa",
      phase: "④ 검사·후속",
      node: "E4·E5",
      shortLabel: "E4·품질판정",
      label: "E4·E5 최종 품질 판정 PASS (불합격 시 T3→T7/T8 재작업)",
      toolId: "08_multi_inspector",
      motionLabel: "재검사 합격",
      criteria: "재검사 합격",
      inspector: "CAM-1~4, INS-1~5",
      fsmState: "Completed",
      dwellSec: 0.9,
      segments: [],
    },
  ];
}

function buildQ3YoloStagesCore(defects: ActiveDefect[]): PipelineStage[] {
  const safeRect: RectMm = [2.5, 102.5, 147.5, 197.5];
  const scoped = defects.filter((d) => d.inScope);
  const masks = scoped.filter((d) => d.requiredTool === "mask");
  const slags = scoped.filter((d) => d.requiredTool === "01_needle_scaler");
  const spatters = scoped.filter((d) => d.cls === "spatter");
  const linearGrind = scoped.filter(
    (d) => d.requiredTool === "02_disc_grinder" && d.cls !== "spatter"
  );
  const rusts = scoped.filter((d) => d.requiredTool === "03_power_wire_brush");

  // B1: Needle scaler — horizontal weld-line slag stripping
  const b1Segs: MotionSegment[] = [
    { kind: "line", points: [[3, 164.2], [147, 164.2], [3, 164.2]], contact: true },
  ];
  // 니들 다발(지름 ≈ 40 mm)은 좁아서, 슬래그 상자마다 폭 전체를 몇 줄로 덮는다
  for (const s of slags) {
    for (const sg of boxCoverSegments(s, TOOL_CONTACT_R_PLATE_MM["01_needle_scaler"])) {
      b1Segs.push(clampSegmentToRect(sg, safeRect));
    }
  }

  // B2: Disc grinder — spatter point clusters (7.2 mm radius)
  const spatterPts = spatterClusterCenters(spatters, 5).map((p) => clampPtToRect(p, safeRect));
  const b2Segs: MotionSegment[] = spatterPts.map(
    (pt): MotionSegment => ({ kind: "point", points: [pt], contact: true })
  );

  // B3: Disc grinder — excess_weld, lug_mark, marking linear grind
  const b3Segs: MotionSegment[] = linearGrind.map((d) =>
    clampSegmentToRect(boxToLineOrPoint(d), safeRect)
  );

  // B4: Disc grinder — T-weld edge rounding (3 passes)
  const b4Segs = buildEdgeRoundingSegments(
    [
      { kind: "line", points: [[6, 108], [6, 192]], contact: true },
      { kind: "line", points: [[4, 163.5], [147, 163.5]], contact: true },
    ],
    3
  ).map((seg) => clampSegmentToRect(seg, safeRect));

  // B5: Power brush — white_rust area rasters clamped cleanly inside Q3
  const b5Segs: MotionSegment[] = [];
  for (const r of rusts) {
    const [x0, y0, x1, y1] = r.boxMm;
    const sx0 = Math.max(safeRect[0], x0 + 1.5);
    const sx1 = Math.min(safeRect[2], Math.max(sx0 + 3, x1 - 1.5));
    const sy0 = Math.max(safeRect[1], y0 + 1.5);
    const sy1 = Math.min(safeRect[3], Math.max(sy0 + 3, y1 - 1.5));
    b5Segs.push(...buildRasterSegments(sx0, sy0, sx1, sy1, 6, masks));
  }

  // B6·Q1: Blasting (T5) — strictly T-shaped grey bare-steel weld zone only
  const b6Segs: MotionSegment[] = [
    { kind: "area", points: [[4.5, 102], [4.5, 198], [12.0, 198], [12.0, 102]], contact: true },
    {
      kind: "area",
      points: [
        [4, 151],
        [147, 151],
        [147, 159.5],
        [4, 159.5],
        [4, 168],
        [147, 168],
        [147, 176],
        [4, 176],
      ],
      contact: true,
    },
  ];

  // C1: Vacuum + air (T6) — top-to-bottom within T-shaped grey bare-steel weld zone
  const c1Segs: MotionSegment[] = [
    { kind: "area", points: [[9.0, 102], [9.0, 198]], contact: true },
    { kind: "area", points: [[4, 156], [147, 156], [147, 171], [4, 171]], contact: true },
  ];

  // D1 Stripe (T7) — T-weld centerlines x2 (white epoxy)
  const d1StripeSegs: MotionSegment[] = [
    { kind: "line", points: [[3.5, 102], [3.5, 198], [3.5, 102]], contact: true },
    { kind: "line", points: [[3.5, 163.5], [147, 163.5], [3.5, 163.5]], contact: true },
  ];

  // D1 Spray (T8) — T-shaped bare-steel zone x2 (grey primer)
  const d1SpraySegs: MotionSegment[] = [
    { kind: "area", points: [[7.5, 102], [7.5, 198], [10.0, 198], [10.0, 102]], contact: true },
    {
      kind: "area",
      points: [
        [4, 156.5],
        [147, 156.5],
        [147, 170.5],
        [4, 170.5],
        [4, 158],
        [147, 158],
      ],
      contact: true,
    },
  ];

  // E2: DFT grid strictly along T-weld bare steel zone
  const e2DftSegs = buildDftGridSegments([14, 154, 140, 174], 3, 2);

  return [
    {
      idx: 0,
      key: "yolo_detect",
      phase: "인지",
      node: "A",
      shortLabel: "A·인지",
      label: "CAM-1 YOLO 인지 · Q3 결함 및 나철 회색영역 분할",
      toolId: "08_multi_inspector",
      motionLabel: "광각 RGB-D 스캔",
      criteria: "결함 위치·면적 산출",
      inspector: "CAM-1",
      fsmState: "Perception",
      dwellSec: 1.4,
      segments: [],
    },
    {
      idx: 1,
      key: "b1_slag",
      phase: "① 표면처리",
      node: "B1",
      shortLabel: "B1·슬래그",
      label: "B1 슬래그 치핑·박리 · T2 니들 스케일러",
      toolId: "01_needle_scaler",
      motionLabel: "면형 반복",
      criteria: "재인식 시 미검출",
      inspector: "CAM-1, CAM-2",
      fsmState: "Execution",
      segments: b1Segs,
    },
    {
      idx: 2,
      key: "b2_spatter",
      phase: "① 표면처리",
      node: "B2",
      shortLabel: "B2·스패터",
      label: "B2 스패터 긁기·국소 연삭 · T3 그라인더",
      toolId: "02_disc_grinder",
      motionLabel: "점형 국소",
      criteria: "재인식 시 미검출",
      inspector: "CAM-2",
      fsmState: "Execution",
      segments: b2Segs,
    },
    {
      idx: 3,
      key: "b3_bead",
      phase: "① 표면처리",
      node: "B3",
      shortLabel: "B3·비드",
      label: "B3 비드 덧살 연삭 · T3 그라인더",
      toolId: "02_disc_grinder",
      motionLabel: "선형 추종",
      criteria: "재인식 시 미검출, 덧살 높이",
      inspector: "CAM-2, CAM-3",
      fsmState: "Execution",
      segments: b3Segs,
    },
    {
      idx: 4,
      key: "b4_edge",
      phase: "① 표면처리",
      node: "B4",
      shortLabel: "B4·모서리",
      label: "B4 모서리 라운딩 · T3 그라인더 (3회 연삭)",
      toolId: "02_disc_grinder",
      motionLabel: "선형 추종 (3회)",
      criteria: "R ≥ 2 mm 또는 3회 연삭",
      inspector: "CAM-3, 패스 로그",
      fsmState: "Execution",
      segments: b4Segs,
    },
    {
      idx: 5,
      key: "b5_rust",
      phase: "① 표면처리",
      node: "B5",
      shortLabel: "B5·녹전처리",
      label: "B5 프라이머 손상·녹 국부 전처리 · T4 파워 브러시",
      toolId: "03_power_wire_brush",
      motionLabel: "선형 / 면형",
      criteria: "재인식 시 미검출",
      inspector: "CAM-2",
      fsmState: "Execution",
      segments: b5Segs,
    },
    {
      idx: 6,
      key: "be_env",
      phase: "① 표면처리",
      node: "BE",
      shortLabel: "BE·환경확인",
      label: "BE 블라스팅 환경 확인 · INS-1 · CAM-4",
      toolId: "04_blasting_nozzle",
      motionLabel: "환경 게이트",
      criteria: "RH ≤ 85 %, 강판 ≥ 이슬점 + 3 ℃",
      inspector: "INS-1, CAM-4",
      fsmState: "Inspection",
      dwellSec: 0.65,
      segments: [],
    },
    {
      idx: 7,
      key: "b6_q1_blast",
      phase: "① 표면처리",
      node: "B6·Q1",
      shortLabel: "B6·블라스트",
      label: "B6·Q1 블라스팅(회색영역) → 청정도·조도 검사",
      toolId: "04_blasting_nozzle",
      motionLabel: "면형 래스터 (회색영역)",
      criteria: "Sa 2.5, 조도 30–75 μm",
      inspector: "CAM-2(표준 조명), INS-2",
      fsmState: "Execution",
      clipRects: P_C25_R03_Q3_ZONE.blastClipRects,
      segments: b6Segs,
    },
    {
      idx: 8,
      key: "c1_vacuum",
      phase: "② 청소",
      node: "C1",
      shortLabel: "C1·분진청소",
      label: "C1 연마재·분진 제거 · T6 진공·에어 노즐",
      toolId: "05_vacuum_air_nozzle",
      motionLabel: "상부→하부 면형",
      criteria: "분진량 등급 ≤ 1",
      inspector: "INS-3",
      fsmState: "Execution",
      clipRects: P_C25_R03_Q3_ZONE.blastClipRects,
      segments: c1Segs,
    },
    {
      idx: 9,
      key: "c2_oil_salt",
      phase: "② 청소",
      node: "C2",
      shortLabel: "C2·염분",
      label: "C2 염분 측정 (유분은 B0에서 제거)",
      toolId: "05_vacuum_air_nozzle",
      motionLabel: "오염 영역 국소",
      criteria: "NaCl ≤ 50 mg/m²",
      inspector: "INS-4",
      fsmState: "Execution",
      dwellSec: 0.75,
      segments: [],
    },
    {
      idx: 10,
      key: "d0_env",
      phase: "③ 도장",
      node: "D0",
      shortLabel: "D0·도장환경",
      label: "D0 도장 환경 확인 · INS-1 · CAM-4",
      toolId: "06_pressure_fed_stripe_brush",
      motionLabel: "환경 게이트",
      criteria: "RH ≤ 85 %, 강판 ≥ 이슬점 + 3 ℃",
      inspector: "INS-1, CAM-4",
      fsmState: "Inspection",
      dwellSec: 0.65,
      segments: [],
    },
    {
      idx: 11,
      key: "d1_stripe",
      phase: "③ 도장",
      node: "D1",
      shortLabel: "D1·스트라이프",
      label: "D1 층별 도장(1/2) · T7 T자 용접선 스트라이프 (2회)",
      toolId: "06_pressure_fed_stripe_brush",
      motionLabel: "선형 2회 (T용접선)",
      criteria: "스트라이프·스프레이 각 2회 이상",
      inspector: "층수 로그, CAM-2(누락)",
      fsmState: "Execution",
      clipRects: P_C25_R03_Q3_ZONE.primerClipRects,
      segments: d1StripeSegs,
    },
    {
      idx: 12,
      key: "d1_spray",
      phase: "③ 도장",
      node: "D1",
      shortLabel: "D1·스프레이",
      label: "D1 층별 도장(2/2) · T8 회색 프라이머 스프레이 (2회)",
      toolId: "07_airless_spray_gun",
      motionLabel: "면형 래스터 2회",
      criteria: "스트라이프·스프레이 각 2회 이상",
      inspector: "층수 로그, CAM-2(누락)",
      fsmState: "Execution",
      clipRects: P_C25_R03_Q3_ZONE.primerClipRects,
      segments: d1SpraySegs,
    },
    {
      idx: 13,
      key: "e1_surface",
      phase: "④ 검사·후속",
      node: "E1",
      shortLabel: "E1·표면확인",
      label: "E1 표면 상태 확인 · CAM-2 면형 스캔",
      toolId: "08_multi_inspector",
      motionLabel: "면형 스캔",
      criteria: "미도장부·오염 없음",
      inspector: "CAM-2",
      fsmState: "Inspection",
      dwellSec: 0.65,
      segments: [],
    },
    {
      idx: 14,
      key: "e2_dft",
      phase: "④ 검사·후속",
      node: "E2",
      shortLabel: "E2·도막두께",
      label: "E2 도막 두께 측정 · 만능 검사기 (INS-5)",
      toolId: "08_multi_inspector",
      motionLabel: "측정점 격자",
      criteria: "90/10 규칙, NDFT 320 μm",
      inspector: "INS-5",
      fsmState: "Inspection",
      segments: e2DftSegs,
    },
    {
      idx: 15,
      key: "e3_defect",
      phase: "④ 검사·후속",
      node: "E3",
      shortLabel: "E3·결함판별",
      label: "E3 도장 결함 판별 · 비스듬 조명 스캔",
      toolId: "08_multi_inspector",
      motionLabel: "면형 스캔",
      criteria: "핀홀·흘러내림·들뜸·과도막 없음",
      inspector: "CAM-2(비스듬 조명), INS-5",
      fsmState: "Inspection",
      dwellSec: 0.65,
      segments: [],
    },
    {
      idx: 16,
      key: "e4_e5_qa",
      phase: "④ 검사·후속",
      node: "E4·E5",
      shortLabel: "E4·품질판정",
      label: "E4·E5 최종 품질 판정 PASS (재검사 합격)",
      toolId: "08_multi_inspector",
      motionLabel: "재검사 합격",
      criteria: "재검사 합격",
      inspector: "CAM-1~4, INS-1~5",
      fsmState: "Completed",
      dwellSec: 0.9,
      segments: [],
    },
  ];
}
