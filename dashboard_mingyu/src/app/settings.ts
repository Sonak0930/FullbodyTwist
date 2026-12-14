// 앱 설정 (설정 서랍에서 바꾸는 값)
import type { DataSourceMode, LLMEngineMode } from "../shared/domain/types";

export interface AppSettings {
  dataSource: DataSourceMode;
  fastapiUrl: string;
  wsUrl: string;
  autoRefresh: boolean;
  llmEngine: LLMEngineMode;
  ollamaUrl: string;
  ollamaModel: string;
}
