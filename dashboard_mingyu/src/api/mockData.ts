import type {
  FSMState,
  ProgressData,
  ReportResult,
  ResultsData,
  ZoneRect,
} from "../types";

export const FSM_STATES: FSMState[] = [
  "Idle",
  "Perception",
  "Planning",
  "Execution",
  "Inspection",
  "Rework",
  "Completed",
  "Hold",
];

export interface FlowchartProcessSpec {
  no: number;
  phase: "① 표면처리" | "② 청소" | "③ 도장" | "④ 검사·후속";
  node: string;
  name: string;
  tool: string;
  path: string;
  criteria: string;
  inspector: string;
  threshold: number;
}

export const PROCESS_SPECS: readonly FlowchartProcessSpec[] = [
  {
    no: 1,
    phase: "① 표면처리",
    node: "B1",
    name: "슬래그 치핑·박리",
    tool: "T2 니들 스케일러",
    path: "면형 반복",
    criteria: "재인식 시 미검출",
    inspector: "CAM-1, CAM-2",
    threshold: 95,
  },
  {
    no: 2,
    phase: "① 표면처리",
    node: "B2",
    name: "스패터 긁기·국소 연삭",
    tool: "T3 그라인더",
    path: "점형 국소",
    criteria: "재인식 시 미검출",
    inspector: "CAM-2",
    threshold: 95,
  },
  {
    no: 3,
    phase: "① 표면처리",
    node: "B3",
    name: "비드 덧살 연삭",
    tool: "T3 그라인더",
    path: "선형 추종",
    criteria: "재인식 시 미검출, 덧살 높이",
    inspector: "CAM-2, CAM-3",
    threshold: 95,
  },
  {
    no: 4,
    phase: "① 표면처리",
    node: "B4",
    name: "모서리 라운딩",
    tool: "T3 그라인더",
    path: "선형 추종",
    criteria: "R ≥ 2 mm 또는 3회 연삭",
    inspector: "CAM-3, 패스 로그",
    threshold: 95,
  },
  {
    no: 5,
    phase: "① 표면처리",
    node: "B5",
    name: "프라이머 손상·녹 국부 전처리",
    tool: "T4 파워 브러시, 디스크 샌더(추가 필요)",
    path: "선형 / 면형",
    criteria: "재인식 시 미검출",
    inspector: "CAM-2",
    threshold: 95,
  },
  {
    no: 6,
    phase: "① 표면처리",
    node: "BE",
    name: "블라스팅 환경 확인 → 안 되면 대기",
    tool: "—",
    path: "—",
    criteria: "RH ≤ 85 %, 강판 ≥ 이슬점 + 3 ℃",
    inspector: "INS-1, CAM-4",
    threshold: 95,
  },
  {
    no: 7,
    phase: "① 표면처리",
    node: "B6·Q1",
    name: "블라스팅 → 청정도·조도 검사",
    tool: "T5 블라스팅 노즐",
    path: "면형 래스터",
    criteria: "Sa 2.5, 조도 30–75 μm",
    inspector: "CAM-2(표준 조명), INS-2",
    threshold: 95,
  },
  {
    no: 8,
    phase: "② 청소",
    node: "C1",
    name: "연마재·분진 제거",
    tool: "T6 진공·에어 노즐",
    path: "상부→하부 면형",
    criteria: "분진량 등급 ≤ 1",
    inspector: "INS-3",
    threshold: 95,
  },
  {
    no: 9,
    phase: "② 청소",
    node: "C2",
    name: "유분·염분 제거",
    tool: "용제 와이핑, 담수 세척(추가 필요)",
    path: "오염 영역 국소",
    criteria: "NaCl ≤ 50 mg/m², 유분 없음",
    inspector: "CAM-2(UV), INS-4",
    threshold: 95,
  },
  {
    no: 10,
    phase: "③ 도장",
    node: "D0",
    name: "도장 환경 확인 → 안 되면 대기",
    tool: "—",
    path: "—",
    criteria: "RH ≤ 85 %, 강판 ≥ 이슬점 + 3 ℃",
    inspector: "INS-1, CAM-4",
    threshold: 95,
  },
  {
    no: 11,
    phase: "③ 도장",
    node: "D1",
    name: "층별 도장: 스트라이프 → 스프레이, 층마다 경화 후 반복",
    tool: "T7 스트라이프 붓 → T8 스프레이",
    path: "선형 → 면형 래스터",
    criteria: "스트라이프·스프레이 각 2회 이상",
    inspector: "층수 로그, CAM-2(누락)",
    threshold: 90,
  },
  {
    no: 12,
    phase: "④ 검사·후속",
    node: "E1",
    name: "표면 상태 확인",
    tool: "—",
    path: "면형 스캔",
    criteria: "미도장부·오염 없음",
    inspector: "CAM-2",
    threshold: 95,
  },
  {
    no: 13,
    phase: "④ 검사·후속",
    node: "E2",
    name: "도막 두께 측정",
    tool: "만능 검사기",
    path: "측정점 격자",
    criteria: "90/10 규칙, NDFT 320 μm",
    inspector: "INS-5",
    threshold: 90,
  },
  {
    no: 14,
    phase: "④ 검사·후속",
    node: "E3",
    name: "도장 결함 판별",
    tool: "—",
    path: "면형 스캔",
    criteria: "핀홀·흘러내림·들뜸·과도막 없음",
    inspector: "CAM-2(비스듬 조명), INS-5",
    threshold: 95,
  },
  {
    no: 15,
    phase: "④ 검사·후속",
    node: "E4·E5",
    name: "품질 판정 → 불합격 영역 재작업",
    tool: "T3 국소 연마 → T7/T8 터치업",
    path: "점형·면형 국소",
    criteria: "재검사 합격",
    inspector: "위 장비",
    threshold: 95,
  },
];

// Work-area coordinates on the Kamvas 22 Plus active canvas (300 x 200 mm)
export const DEMO_MASKING_ZONES: ZoneRect[] = [
  { label: "보호영역 M1 (플랜지)", x0: 25, y0: 130, x1: 82, y1: 185 },
  { label: "보호영역 M2 (점검구)", x0: 222, y0: 18, x1: 280, y1: 72 },
];

export const DEMO_TARGET_ZONES: ZoneRect[] = [
  { label: "세로 탑재 용접선 (Butt)", x0: 132, y0: 12, x1: 174, y1: 188 },
  { label: "가로 용접선 (Seam)", x0: 162, y0: 78, x1: 288, y1: 116 },
];

export const DEMO_WAYPOINTS: [number, number][] = [
  [152, 22],
  [152, 97],
  [152, 178],
  [152, 97],
  [275, 97],
  [152, 97],
  [145, 42],
  [160, 42],
  [145, 148],
  [160, 148],
];

export function getDemoImageDataUri(imageId: string): string {
  const safe = imageId.replace(/[<>&"]/g, "");
  const isRework = safe.includes("rework") || safe.includes("b4");
  const accent = isRework ? "#f59e0b" : "#10b981";
  const label = isRework ? "재작업 후 합격 (R = 2.2 mm)" : "CAM-2 / INS 검사 완료";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="200" viewBox="0 0 520 200">
    <rect width="520" height="200" rx="8" fill="#0f172a"/>
    <rect x="14" y="14" width="234" height="172" rx="6" fill="#1e293b" stroke="#334155"/>
    <rect x="272" y="14" width="234" height="172" rx="6" fill="#1e293b" stroke="#334155"/>
    <text x="26" y="34" fill="#cbd5e1" font-size="12" font-family="sans-serif">작업 전 (Before CAM-1/CAM-2)</text>
    <text x="284" y="34" fill="#cbd5e1" font-size="12" font-family="sans-serif">작업 후 검증 (After · INS)</text>
    <line x1="28" y1="100" x2="234" y2="100" stroke="#94a3b8" stroke-width="6" stroke-dasharray="8 4"/>
    <circle cx="98" cy="100" r="22" fill="#b45309" fill-opacity="0.55" stroke="#f59e0b"/>
    <line x1="284" y1="100" x2="492" y2="100" stroke="#64748b" stroke-width="8"/>
    <rect x="284" y="156" width="210" height="22" rx="4" fill="#0f172a"/>
    <text x="292" y="171" fill="${accent}" font-size="11" font-family="sans-serif">${safe} · ${label}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function getDemoQaAnswer(
  question: string,
  progress: ProgressData,
  results: ResultsData
): { answer: string; image_ids: string[] } {
  const q = question.trim();
  const env = progress.environment;
  if (/환경|온도|습도|이슬점|게이트|BE|D0/i.test(q)) {
    return {
      answer:
        `현재 **INS-1 온습도 센서 · CAM-4 열화상 카메라** 측정값은 대기 **${env.temperature_c}℃**, 상대습도 **${env.humidity_rh}% RH**, ` +
        `강판 **${env.steel_temp_c}℃**, 이슬점 **${env.dew_point_c}℃**입니다.\n\n` +
        `- **BE(블라스팅 환경)** 및 **D0(도장 환경)** 게이트 기준(\`RH ≤ 85%\`, \`강판 ≥ 이슬점 + 3℃\`): **${env.gate_ok ? "허용 (Pass)" : "대기 (Hold)"}**`,
      image_ids: [],
    };
  }
  if (/불합격|재작업|실패|오류|이력|E4|E5|라운딩|B4/i.test(q)) {
    const reworks = results.inspections.filter((i) => i.rework_count > 0 || !i.passed);
    if (!reworks.length) {
      return { answer: "조회된 검사 기록 중 불합격 또는 재작업(E5) 이력이 없습니다.", image_ids: [] };
    }
    const lines = reworks.map(
      (i) => `- **${i.process}**: ${i.score}% (기준 ${i.threshold}%, 재작업 ${i.rework_count}회, 최종 ${i.passed ? "합격" : "진행/미달"})`
    );
    return {
      answer: `조회된 재작업(E5) 및 기준 확인 항목입니다:\n\n${lines.join("\n")}`,
      image_ids: reworks.map((i) => i.image_id).filter(Boolean),
    };
  }
  const doneCount = progress.processes.filter((p) => p.progress >= 100).length;
  const lastImg = [...results.inspections].reverse().find((i) => i.image_id)?.image_id;
  return {
    answer:
      `흐름도 기준 **4대 공정 · 15개 노드 (B1~E4·E5)** 전체 진행률은 **${progress.overall_progress.toFixed(1)}%**, 현재 활성 공정은 **${progress.current_step}** (FSM: \`${progress.fsm_state}\`)입니다.\n\n` +
      `- 완료 노드: ${doneCount} / ${progress.processes.length}개 (BE·B6·Q1·C1·C2·D0 통과)\n` +
      `- 검사 기록: ${results.inspections.length}건 · 예정 검사: E1(표면) → E2(90/10 · NDFT 320 μm) → E3(결함) → E4·E5(품질 판정)`,
    image_ids: lastImg ? [lastImg] : [],
  };
}

export function getDemoReport(progress: ProgressData, results: ResultsData, focus = ""): ReportResult {
  const env = progress.environment;
  const rows = results.inspections
    .map(
      (i) =>
        `| ${i.no} | ${i.process} | ${i.score.toFixed(1)}% | ${i.threshold.toFixed(1)}% | ${i.passed ? "합격" : "미달"} | ${i.rework_count}회 |`
    )
    .join("\n");
  const focusNote = focus.trim() ? `\n> **중점 확인 항목**: ${focus.trim()}\n` : "";
  return {
    report:
      `# 선박 보호도장 Physical AI 공정 관제 보고서 (흐름도 15단계)\n\n` +
      `- **생성 시각**: ${new Date().toLocaleString("ko-KR")}\n` +
      `- **전체 진행률**: ${progress.overall_progress.toFixed(1)}% (4대 공정 · 15개 노드 B1~E4·E5)\n` +
      `- **활성 공정 / FSM**: ${progress.current_step} / \`${progress.fsm_state}\`\n` +
      `${focusNote}\n` +
      `## 1. 환경 게이트 조건 (BE · D0 / INS-1 · CAM-4)\n` +
      `- 대기 ${env.temperature_c}℃ · 상대습도 ${env.humidity_rh}% RH (≤ 85%) · 강판 ${env.steel_temp_c}℃ · 이슬점 ${env.dew_point_c}℃ (강판 ≥ 이슬점 + 3℃)\n` +
      `- 판정: **${env.gate_ok ? "작업 허용 (Pass)" : "작업 대기 (Hold)"}**\n\n` +
      `## 2. 공정별 검사·계측 결과 (CAM-1~4 · INS-1~5)\n` +
      `| No | 공정·노드 | 점수 | 기준 | 판정 | 재작업 |\n|---:|---|---:|---:|:---:|---:|\n${rows}\n\n` +
      `## 3. 종합 소견\nB4 모서리 라운딩에서 3회 연삭(R = 2.2 mm ≥ 2 mm) 검증을 완료했고, B6·Q1(Sa 2.5, 조도 52 μm)·C1(분진 등급 1)·C2(NaCl 18 mg/m², UV 유분 0건)를 거쳐 D1 층별 도장을 수행 중입니다. 후속 E1~E4·E5에서 INS-5 90/10(NDFT 320 μm) 및 비스듬 조명 결함 판별을 진행합니다.`,
    image_ids: results.inspections.map((i) => i.image_id).filter(Boolean).slice(0, 2),
    generated_at: new Date().toLocaleString("ko-KR"),
  };
}
