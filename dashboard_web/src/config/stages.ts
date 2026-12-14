// 슈퍼바이저 단계 목록 — 진행률 트리가 단계 순서와 이름을 여기서만 읽는다.
// 백엔드 단계 ID(검사 기록의 stage 값)가 바뀌면 이 배열만 고치면 된다.
// 목록에 없는 단계가 들어와도 트리에는 그대로 보이고, ID 앞 숫자 순서로 뒤에 붙는다.

export interface StageDef {
  /** 백엔드 stage 값 (예: "1_slag") */
  id: string;
  /** 화면에 보일 이름 */
  label: string;
}

export const STAGES: StageDef[] = [
  { id: "1_slag", label: "슬래그 제거" },
  { id: "2_spatter", label: "스패터 제거" },
  { id: "3_bead", label: "비드 연삭" },
  { id: "4_edge", label: "모서리 라운딩" },
  { id: "5_primer_rust", label: "손상 프라이머·녹 전처리" },
  { id: "6_blast", label: "블라스팅" },
  { id: "7_dust", label: "분진 제거" },
  { id: "8_salt", label: "염분·유분 제거" },
  { id: "9_primer", label: "프라이머 도장" },
];

/** 한 단계에서 관리자 확인 전까지 허용하는 시도 횟수 (슈퍼바이저 설정과 같게) */
export const MAX_ATTEMPTS = 5;

const ORDER = new Map(STAGES.map((s, i) => [s.id, i]));

export function stageLabel(id: string): string {
  return STAGES.find((s) => s.id === id)?.label ?? id;
}

/** 단계 정렬: 목록 순서 → 목록에 없으면 ID 앞 숫자 → 이름 */
export function compareStage(a: string, b: string): number {
  const ia = ORDER.get(a), ib = ORDER.get(b);
  if (ia !== undefined && ib !== undefined) return ia - ib;
  if (ia !== undefined) return -1;
  if (ib !== undefined) return 1;
  const na = parseInt(a, 10), nb = parseInt(b, 10);
  if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb;
  return a.localeCompare(b);
}
