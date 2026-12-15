// QA 리포트 도메인 타입

export interface QAMessage {
  role: "user" | "assistant";
  content: string;
  image_ids: string[];
}

export interface ReportResult {
  report: string;
  image_ids: string[];
  generated_at: string;
  model?: string;
}
