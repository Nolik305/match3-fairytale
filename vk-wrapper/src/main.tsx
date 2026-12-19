import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AppConfig } from "./AppConfig";
import { initVK } from "./platform/vk";
import "./styles/theme.css";
import "./app-overrides.css";

// Мост поднимается до рендера: настройки контейнера (свайп-назад, статус-бар)
// должны вступить раньше, чем React начнёт монтировать карту.
void initVK();

const boot = document.getElementById("boot");
if (boot) {
  boot.style.opacity = "0";
  window.setTimeout(() => boot.remove(), 450);
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppConfig />
  </StrictMode>,
);