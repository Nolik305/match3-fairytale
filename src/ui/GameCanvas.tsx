import { useEffect, useRef } from "react";
import Phaser from "phaser";
import { BootScene } from "../phaser/BootScene";
import { GameScene, type Hud, type RunFinished } from "../phaser/GameScene";
import type { ResumeSnapshot } from "../game/resume";
import type { BoosterKind, LevelDef, SpecialKind } from "../game/types";

export interface BoardHandle {
  setBooster: (kind: BoosterKind) => void;
  cancelBooster: () => void;
  addMoves: (n: number) => void;
  snapshot: () => ResumeSnapshot | null;
}

/**
 * Обёртка над Phaser: игра создаётся один уровень — один экземпляр. Колбэки
 * прокидываются через ref, иначе каждое обновление React пересоздавало бы канвас.
 */
export function GameCanvas({
  level,
  pre,
  seed,
  resume,
  ftue,
  onHud,
  onFinish,
  onBooster,
  handle,
}: {
  level: LevelDef;
  pre?: SpecialKind[];
  seed?: number;
  resume?: ResumeSnapshot | null;
  ftue?: boolean;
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
        // MSAA выключен намеренно: все объекты — текстурированные квады со своим
        // альфа-каналом, сглаживать геометрию не на чём, а на мобильном GPU
        // 4×сэмплы удваивают цену каждого кадра каскада (замер: упор в fill-rate).
        antialias: false,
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
        snapshot: () => scene?.snapshot() ?? null,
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
      resume,
      ftue,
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
      // destroy(true) оставляет канвас в DOM: при пересоздании игры на переходе
      // уровня в контейнере копился мёртвый холст прошлого уровня.
      game.destroy(false);
      for (const canvas of parent.querySelectorAll("canvas")) canvas.remove();
    };
    // Уровень пересоздаёт игру целиком: сброс поля дешевле, чем рестарт сцены.
  }, [level, pre, seed, resume, ftue, handle]);

  return <div ref={host} className="absolute inset-0 mx-auto w-full max-w-[560px] touch-none select-none" />;
}
