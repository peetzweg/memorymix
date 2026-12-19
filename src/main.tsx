import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/font.css";
import "./styles/app.css";
import "./styles/platform.css";
import { App } from "./app/App";
import { startPwa } from "./pwa";
import { startViewport } from "./viewport";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

startViewport();
startPwa();
