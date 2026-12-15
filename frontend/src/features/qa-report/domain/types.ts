// QA 리포트 도메인 타입

export interface QAMessage {
  role: "user" | "assistant";
  content: string;
  image_ids: string[];
  /** 백엔드 Q&A 가 답을 찾으려고 부른 조회 함수들 */
  calls?: { name: string; args: Record<string, unknown> }[];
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
