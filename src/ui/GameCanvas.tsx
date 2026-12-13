import { useEffect, useRef } from "react";
import Phaser from "phaser";
import { BootScene } from "../phaser/BootScene";
import { GameScene, type Hud, type RunFinished } from "../phaser/GameScene";
import type { BoosterKind, LevelDef, SpecialKind } from "../game/types";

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
    const game = new Phaser.Game({
      type: Phaser.AUTO,
      parent,
      width: 560,
      height: 660,
      backgroundColor: "#241033",
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
      render: { antialias: true, powerPreference: "high-performance" },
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
      onHud: (h: Hud) => cbs.current.onHud(h),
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
      handle.current = null;
      watch.disconnect();
      game.destroy(true);
    };
    // Уровень пересоздаёт игру целиком: сброс поля дешевле, чем рестарт сцены.
  }, [level, pre, seed, handle]);

  return <div ref={host} className="mx-auto w-full max-w-[560px] touch-none select-none" />;
}
