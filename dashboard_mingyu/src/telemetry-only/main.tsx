// 텔레메트리(관제·로그) 탭만 따로 띄우는 디자인 비교용 진입점. 항상 DEMO 데이터라 백엔드가 필요 없다.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../styles.css";
import { TelemetryView, useTelemetry } from "../features/telemetry";

function TelemetryOnly() {
  const telemetry = useTelemetry({ dataSource: "demo", fastapiUrl: "", autoRefresh: true });
  return (
    <div className="app-shell">
      <div className="app-body">
        <main className="main-content">
          <TelemetryView dataSource="demo" telemetry={telemetry} onSwitchDemo={() => {}} />
        </main>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <TelemetryOnly />
  </StrictMode>
);
