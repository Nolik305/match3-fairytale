import { Component, type ErrorInfo, type ReactNode } from "react";
import GameApp from "./GameApp";
import { GameBootError } from "./GameBootError";

// Белый экран внутри VK не показать в логах: граница ошибок заменяет его
// кнопкой перезагрузки, а сам сбой оседает в консоли.
class GameBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(_error: Error, _info: ErrorInfo) {
    console.error("Ошибка запуска игры в VK-обёртке");
  }
  override render() {
    return this.state.failed ? <GameBootError /> : this.props.children;
  }
}

export const App = () => (
  <GameBoundary>
    <GameApp />
  </GameBoundary>
);