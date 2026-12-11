import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { TabletApp } from "./TabletApp";
import "./tablet.css";

createRoot(document.getElementById("tablet-root")!).render(
  <StrictMode>
    <TabletApp />
  </StrictMode>
);
