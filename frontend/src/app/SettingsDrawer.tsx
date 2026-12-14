import { useEffect, useState } from "react";
import { RefreshCw, X } from "lucide-react";
import type { AppSettings } from "./settings";
import { FastAPIClient, OllamaClient, deriveWsUrl } from "../shared/infrastructure/apiClient";

interface SettingsDrawerProps {
  open: boolean;
  settings: AppSettings;
  onChange: (next: AppSettings) => void;
  onClose: () => void;
}

export function SettingsDrawer({ open, settings, onChange, onClose }: SettingsDrawerProps) {
  const [connMsg, setConnMsg] = useState("");
  const [connOk, setConnOk] = useState<boolean | null>(null);
  const [models, setModels] = useState<string[]>([]);

  useEffect(() => {
    if (open && settings.llmEngine === "ollama") {
      void loadOllamaModels();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, settings.llmEngine]);

  if (!open) return null;

  async function testFastApi() {
    const res = await new FastAPIClient(settings.fastapiUrl).checkConnection();
    setConnOk(res.ok);
    setConnMsg(res.message);
  }

  async function loadOllamaModels() {
    const list = await new OllamaClient(settings.ollamaUrl, settings.ollamaModel).listModels();
    setModels(list);
    if (list.length > 0 && !list.includes(settings.ollamaModel)) {
      onChange({ ...settings, ollamaModel: list[0] });
    }
  }

  function handleUrlChange(nextUrl: string) {
    const prevDerived = deriveWsUrl(settings.fastapiUrl);
    const shouldUpdateWs = settings.wsUrl === prevDerived;
    onChange({
      ...settings,
      fastapiUrl: nextUrl,
      wsUrl: shouldUpdateWs ? deriveWsUrl(nextUrl) : settings.wsUrl,
    });
  }

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <h2>연결 및 LLM 설정</h2>
          <button type="button" className="btn btn-xs btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="drawer-body">
          <div className="field-group">
            <label>데이터 소스</label>
            <div className="seg-row">
              <button
                type="button"
                className={`btn ${settings.dataSource === "demo" ? "btn-primary" : "btn-ghost"}`}
                onClick={() => onChange({ ...settings, dataSource: "demo" })}
              >
                데모 모드 (미리보기)
              </button>
              <button
                type="button"
                className={`btn ${settings.dataSource === "fastapi" ? "btn-primary" : "btn-ghost"}`}
                onClick={() => onChange({ ...settings, dataSource: "fastapi" })}
              >
                FastAPI 서버 연동
              </button>
            </div>
          </div>

          <div className="field-group">
            <label>FastAPI Base URL (개발 프록시 기본값: /api → localhost:8000)</label>
            <div className="inline-row">
              <input
                type="text"
                value={settings.fastapiUrl}
                onChange={(e) => handleUrlChange(e.target.value)}
              />
              <button type="button" className="btn btn-ghost" onClick={() => void testFastApi()}>
                연결 확인
              </button>
            </div>
            {connMsg && (
              <small className={connOk ? "text-ok" : "text-danger"}>{connMsg}</small>
            )}
          </div>

          <div className="field-group">
            <label>WebSocket URL (WS /ws/robot)</label>
            <input
              type="text"
              value={settings.wsUrl}
              onChange={(e) => onChange({ ...settings, wsUrl: e.target.value })}
            />
          </div>

          <div className="field-group checkbox-row">
            <input
              id="auto-refresh"
              type="checkbox"
              checked={settings.autoRefresh}
              onChange={(e) => onChange({ ...settings, autoRefresh: e.target.checked })}
            />
            <label htmlFor="auto-refresh">관제 그래프 2초 주기 자동 갱신</label>
          </div>

          <hr />

          <div className="field-group">
            <label>Q&A · 리포트 LLM 엔진</label>
            <div className="seg-row">
              <button
                type="button"
                className={`btn ${settings.llmEngine === "fastapi" ? "btn-primary" : "btn-ghost"}`}
                onClick={() => onChange({ ...settings, llmEngine: "fastapi" })}
              >
                FastAPI (/qa, /report)
              </button>
              <button
                type="button"
                className={`btn ${settings.llmEngine === "ollama" ? "btn-primary" : "btn-ghost"}`}
                onClick={() => onChange({ ...settings, llmEngine: "ollama" })}
              >
                로컬 Ollama (Qwen)
              </button>
            </div>
          </div>

          {settings.llmEngine === "ollama" && (
            <>
              <div className="field-group">
                <label>Ollama URL</label>
                <div className="inline-row">
                  <input
                    type="text"
                    value={settings.ollamaUrl}
                    onChange={(e) => onChange({ ...settings, ollamaUrl: e.target.value })}
                  />
                  <button type="button" className="btn btn-ghost" onClick={() => void loadOllamaModels()}>
                    <RefreshCw size={14} />
                  </button>
                </div>
              </div>

              <div className="field-group">
                <label>Qwen 모델 선택</label>
                {models.length > 0 ? (
                  <select
                    value={settings.ollamaModel}
                    onChange={(e) => onChange({ ...settings, ollamaModel: e.target.value })}
                  >
                    {models.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={settings.ollamaModel}
                    onChange={(e) => onChange({ ...settings, ollamaModel: e.target.value })}
                    placeholder="qwen2.5:7b"
                  />
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
