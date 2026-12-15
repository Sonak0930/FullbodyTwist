// 진행률 트리의 단계 목록 — 단계 순서·이름은 여기 한 곳에서만 읽는다.
// 백엔드 db.STAGES / STAGE_NAMES (시뮬레이터 작업 흐름도 16단계)와 같은 ID·순서.
// E5 재작업은 따로 단계가 아니라 E4_judge 의 2회차 이후.
// 목록에 없는 단계가 들어와도 트리에는 그대로 보이고, 목록 단계들 뒤에 붙는다.
// (공용 PROCESS_SPECS 와는 별개: 그쪽은 흐름도 노드 설명, 이쪽은 백엔드 검사 기록의 stage 값)

export interface StageDef {
  /** 백엔드 stage 값 (예: "B1_slag") */
  id: string;
  /** 화면에 보일 이름 */
  label: string;
}

export const STAGES: StageDef[] = [
  { id: "B1_slag", label: "슬래그" },
  { id: "B2_spatter", label: "스패터" },
  { id: "B3_bead", label: "비드" },
  { id: "B4_edge", label: "모서리 라운딩" },
  { id: "B5_primer_rust", label: "프라이머 손상·녹" },
  { id: "BE_blast_env", label: "블라스팅 환경 확인" },
  { id: "B6_blast", label: "블라스팅" },
  { id: "Q1_blast_check", label: "청정도·조도 검사" },
  { id: "C1_dust", label: "연마재·분진 제거" },
  { id: "C2_oil_salt", label: "유분·염분 제거" },
  { id: "D0_paint_env", label: "도장 환경 확인" },
  { id: "D1_coat", label: "층별 도장" },
  { id: "E1_surface", label: "표면 상태 확인" },
  { id: "E2_dft", label: "도막 두께 측정" },
  { id: "E3_defect", label: "도장 결함 판별" },
  { id: "E4_judge", label: "품질 판정·재작업" },
];

/** 한 단계에서 관리자 확인 전까지 허용하는 시도 횟수 (슈퍼바이저 --max-attempts 기본값) */
export const MAX_ATTEMPTS = 5;

/** 합격 기준 기본값: 남은 비율 % 이하 (백엔드 PASS_PCT). 검사 기록에 pass_percentage 가 있으면 그 값을 쓴다 */
export const DEFAULT_PASS_PERCENTAGE = 10;

const ORDER = new Map(STAGES.map((s, i) => [s.id, i]));

export function stageLabel(id: string): string {
  return STAGES.find((s) => s.id === id)?.label ?? id;
}

/** 단계 정렬: 목록 순서 → 목록에 없으면 뒤에, 이름순 */
export function compareStage(a: string, b: string): number {
  const ia = ORDER.get(a), ib = ORDER.get(b);
  if (ia !== undefined && ib !== undefined) return ia - ib;
  if (ia !== undefined) return -1;
  if (ib !== undefined) return 1;
  return a.localeCompare(b);
}
