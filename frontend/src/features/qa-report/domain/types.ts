// QA 리포트 도메인 타입

/** 답의 근거 사진 (백엔드 /qa 의 evidence): DB images 표 한 줄 */
export interface QaEvidence {
  image_id: number;
  run_id: number;
  stage: string;
  stage_name: string;
  kind: string;
  kind_name: string;
  attempt: number | null;
  taken_at: string;
  /** DB 에 적힌 경로 (IMAGE_DIR 기준 파일 경로 또는 /assets/… 그림 주소) */
  path: string | null;
  /** 화면이 띄울 주소 (/images/{id} 는 백엔드, /assets/… 는 화면 서버) */
  url: string;
}

export interface QAMessage {
  role: "user" | "assistant";
  content: string;
  image_ids: string[];
  /** 백엔드 Q&A 가 답을 찾으려고 부른 조회 함수들 */
  calls?: { name: string; args: Record<string, unknown> }[];
  /** 근거 사진 (백엔드 Q&A 가 DB 에서 찾은 작업 전후 사진) */
  evidence?: QaEvidence[];
  /** false 면 실패한 질문·답 (다음 질문의 대화 기록에서 뺀다) */
  ok?: boolean;
}

export interface ReportResult {
  report: string;
  image_ids: string[];
  generated_at: string;
  model?: string;
  title?: string;
  /** 보고서 근거로 쓴 DB 기록 (백엔드 /report) */
  facts?: string;
  run_ids?: number[];
  used_llm?: boolean;
  llm_error?: string | null;
}
