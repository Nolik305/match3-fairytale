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
  /** Докупка времени на уровне «на время»: те же 30 секунд, что и кнопка продолжения. */
  addTime: (ms: number) => void;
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
    // Phaser 4 не смотрит на devicePixelRatio: в RESIZE-режиме он пишет в холст
    // ровно столько пикелей, сколько контейнер в CSS, и на телефоне поле
    // растягивается браузером — фишки мылятся независимо от фильтра. Поэтому
    // холст держим в k раз больше контейнера, а zoom возвращает ему прежний
    // визуальный размер: клетка считается из реальных пикелей, картинка — нет.
    const density = (): number => Math.min(2, window.devicePixelRatio || 1);
    const sizeOf = (el: HTMLElement) => {
      const b = el.getBoundingClientRect();
      const k = density();
      return { k, w: Math.max(1, Math.round(b.width * k)), h: Math.max(1, Math.round(b.height * k)) };
    };
    const first = sizeOf(parent);
    const game = new Phaser.Game({
      type: Phaser.AUTO,
      parent,
      width: first.w,
      height: first.h,
      // NONE + zoom: размер холста задаём сами (см. watch ниже), сцена сама
      // пересчитывает клетку под любое соотношение сторон — на телефоне это
      // портрет 9:16 без полос.
      scale: { mode: Phaser.Scale.NONE, zoom: 1 / first.k },
      render: {
        // Фильтрация текстур и MSAA в Phaser 4 — разные переключатели, и раньше
        // они были связаны одним antialias:false: с ним движок берёт пикели
        // ближайший сосед (см. config.antialias в WebGLRenderer), а фишка из
        // фрейма 128px рисуется в ~54px, поэтому атлас «ломался» на лесенки.
        // antialias:true возвращает билинейную выборку, antialiasGL:false
        // оставляет MSAA выключенным: все объекты — текстурированные квады со
        // своим альфа-каналом, сглаживать геометрию не на чём, а на мобильном
        // GPU 4×сэмплы удваивают цену каждого кадра каскада (замер: упор в fill-rate).
        antialias: true,
        antialiasGL: false,
        powerPreference: "high-performance",
        // Прозрачный холст: над и под сеткой остаётся звёздное небо страницы, а не
        // чёрные полосы — портрет почти 2:1, квадратное поле его не заполняет.
        transparent: true,
      },
      disableContextMenu: true,
      scene: [BootScene, GameScene],
    });

    // Контейнер мог измениться вместе с плотностью экрана (перетаскивание окна
    // между монитором и телефоном) — пересчитываем и холст, и zoom целиком.
    const sync = (): void => {
      const el = host.current;
      if (!el) return;
      const s = sizeOf(el);
      game.scale.setZoom(1 / s.k);
      game.scale.setGameSize(s.w, s.h);
    };

    let scene: GameScene | null = null;
    const attach = (): boolean => {
      const found = game.scene.getScene("game") as GameScene | undefined;
      if (!found || !found.sys.isActive()) return false;
      scene = found;
      handle.current = {
        setBooster: (kind) => scene?.setBooster(kind),
        cancelBooster: () => scene?.cancelBooster(),
        addMoves: (n) => scene?.addMoves(n),
        addTime: (ms) => scene?.addTime(ms),
        snapshot: () => scene?.snapshot() ?? null,
      };
      // Phaser кеширует прямоугольник канваса на старте, а в этот момент вёрстка ещё
      // не сошлась: без пересчёта тап уезжает на несколько сотен пикселей вверх.
      sync();
      return true;
    };

    const watch = new ResizeObserver(() => sync());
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
