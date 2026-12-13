import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles/theme.css";

const boot = document.getElementById("boot");
if (boot) {
  boot.style.opacity = "0";
  window.setTimeout(() => boot.remove(), 450);
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
