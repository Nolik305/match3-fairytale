import { useEffect, useRef } from "react";
import Phaser from "phaser";
import { BootScene } from "../phaser/BootScene";
import { GameScene, type Hud, type RunFinished } from "../phaser/GameScene";
import type { BoosterKind, LevelDef, SpecialKind } from "../game/types";
import { hideVkLoading, showVkLoading } from "../platform/vk";

export interface BoardHandle {
  setBooster: (kind: BoosterKind) => void;
  cancelBooster: () => void;
  addMoves: (n: number) => void;
}

/**
 * Обёртка над Phaser: игра создаётся один уровень — один экземпляр. Колбэки
 * прокидываются через ref, иначе каждое обновление React пересоздавало бы канвас.
 */
export function GameCanvas({
  level,
  pre,
  seed,
  onHud,
  onFinish,
  onBooster,
  handle,
}: {
  level: LevelDef;
  pre?: SpecialKind[];
  seed?: number;
  onHud: (hud: Hud) => void;
  onFinish: (result: RunFinished) => void;
  onBooster: (kind: BoosterKind) => void;
  handle: { current: BoardHandle | null };
}) {
  const host = useRef<HTMLDivElement | null>(null);
  const cbs = useRef({ onHud, onFinish, onBooster });
  cbs.current = { onHud, onFinish, onBooster };

  useEffect(() => {
    const parent = host.current;
    if (!parent) return;
    // WebGL-контекст, шейдеры и дека атласов занимают main-тред на секунды —
    // без лоадера VK на слабом телефоне показывает «приложение зависло».
    showVkLoading();
    // Страховка: если до первого кадра дела не дошло, спиннер не должен
    // остаться поверх играющей сцены навсегда.
    const guard = window.setTimeout(() => hideVkLoading(), 8000);
    const box = parent.getBoundingClientRect();
    const game = new Phaser.Game({
      type: Phaser.AUTO,
      parent,
      width: Math.max(280, Math.round(box.width)),
      height: Math.max(360, Math.round(box.height)),
      // RESIZE: холст повторяет контейнер, сцена сама пересчитывает клетку под
      // любое соотношение сторон — на телефоне это портрет 9:16 без полос.
      scale: { mode: Phaser.Scale.RESIZE },
      render: {
        antialias: true,
        powerPreference: "high-performance",
        // Прозрачный холст: над и под сеткой остаётся звёздное небо страницы, а не
        // чёрные полосы — портрет почти 2:1, квадратное поле его не заполняет.
        transparent: true,
      },
      disableContextMenu: true,
      scene: [BootScene, GameScene],
    });

    let scene: GameScene | null = null;
    const attach = (): boolean => {
      const found = game.scene.getScene("game") as GameScene | undefined;
      if (!found || !found.sys.isActive()) return false;
      scene = found;
      handle.current = {
        setBooster: (kind) => scene?.setBooster(kind),
        cancelBooster: () => scene?.cancelBooster(),
        addMoves: (n) => scene?.addMoves(n),
      };
      // Phaser кеширует прямоугольник канваса на старте, а в этот момент вёрстка ещё
      // не сошлась: без refresh тап уезжает на несколько сотен пикселей вверх.
      game.scale.refresh();
      return true;
    };

    const watch = new ResizeObserver(() => game.scale.refresh());
    watch.observe(parent);

    game.registry.set("run-data", {
      level,
      pre,
      seed,
      onHud: (h: Hud) => {
        // Первый HUD = поле собрано и нарисовано, лоадер можно убирать.
        hideVkLoading();
        cbs.current.onHud(h);
      },
      onFinish: (r: RunFinished) => cbs.current.onFinish(r),
      onBooster: (k: BoosterKind) => cbs.current.onBooster(k),
    });
    // Только для проверки в headless-браузере: в продакшн-сборке этого окна нет.
    if (import.meta.env.DEV) (window as unknown as { __match3?: unknown }).__match3 = { game, Phaser };
    // Событие ready приходит раньше create() игровой сцены, поэтому пробуем
    // прицепиться на каждом шаге цикла: иначе руль бустеров остаётся пустым.
    const onStep = () => {
      if (attach()) game.events.off(Phaser.Core.Events.PRE_STEP, onStep);
    };
    game.events.on(Phaser.Core.Events.PRE_STEP, onStep);

    return () => {
      window.clearTimeout(guard);
      hideVkLoading();
      handle.current = null;
      watch.disconnect();
      game.destroy(true);
    };
    // Уровень пересоздаёт игру целиком: сброс поля дешевле, чем рестарт сцены.
  }, [level, pre, seed, handle]);

  return <div ref={host} className="absolute inset-0 mx-auto w-full max-w-[560px] touch-none select-none" />;
}
