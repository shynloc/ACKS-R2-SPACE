import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { GlassOptics } from "./components/glass/GlassSurface";
import { App } from "./app/App";
import "./styles/globals.css";

const stored = window.localStorage.getItem("r2sw-theme");
if (stored === "light" || stored === "dark") {
  document.documentElement.setAttribute("data-theme", stored);
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <GlassOptics />
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
