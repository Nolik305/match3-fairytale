/**
 * Замер движения в настоящем браузере: отдельный Phaser-забег на живом уровне,
 * кадры качаются вручную, сейв и сердца не трогаются.
 *
 * Открываем уровень в игре, потом в консоли страницы:
 *   var p = await import("/tools/probe.ts");
 *   await p.hintSwaps(21, 7, 4)
 *   await p.combos(21, 7, [["bomb", "rocketH"], ["bomb", "bomb"]])
 *   p.stop()
 *
 * Нужен именно модуль, а не строчка из evaluate(): у встроенного браузера
 * страница скрыта, requestAnimationFrame не приходит вовсе, а парсер host-ячеек
 * спотыкается о `while` с await — так что руль живёт здесь, в TS.
 */

import Phaser from "phaser";
import { createRun, hint, objectiveProgress, swap } from "../src/game/engine";
import { getLevel } from "../src/game/levels";
import { BLOCKER_TEXTURES, ITEMS, SPECIAL_TEXTURES, TILES } from "../src/game/constants";
import { BootScene } from "../src/phaser/BootScene";
import { GameScene } from "../src/phaser/GameScene";
import type { ResumeSnapshot } from "../src/game/resume";
import type { Cell, GameEvent, Pos, RunState, SpecialKind } from "../src/game/types";

/** Приватные поля сцены, которые нужны рулю: только чтение плюс вход в свап. */
interface BoardScene {
  run: RunState;
  tiles: Map<number, Phaser.GameObjects.Image>;
  at: Map<number, number>;
  blockers: Map<number, Phaser.GameObjects.Image>;
  cell: number;
  originX: number;
  originY: number;
  busy: boolean;
  tweenClock(): number;
  attemptSwap(a: Pos, b: Pos): Promise<void>;
  time: { now: number };
  tweens: { time: number; getDelta(): number; getTweensOf(target: unknown): unknown[] };
}

/** Внутренности GameScene, нужные проверкам FTUE и возобновления. */
interface SceneInternals extends BoardScene {
  ftuePair: [Pos, Pos] | null;
  inputs: unknown[];
  onDown(pointer: { x: number; y: number; isDown: boolean }): void;
  onMove(pointer: { x: number; y: number; isDown: boolean }): void;
  onUp(pointer: { x: number; y: number; isDown: boolean }): void;
  snapshot(): ResumeSnapshot | null;
}

interface Hit {
  f: number;
  t: number;
  ov: number;
  dup: number;
  worst: number;
  pair: string;
  n: number;
}

interface Sample {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
}
const H = {
  g: null as Phaser.Game | null,
  sc: null as BoardScene | null,
  vt: 0,
  frames: 0,
  lastT: 0,
  rec: false,
  done: false,
  trace: [] as Hit[],
  ov: 0,
  co: 0,
  clash: 0,
  worst: 0,
  worstAt: null as Hit | null,
  onFrame: null as (() => void) | null,
};

function reset(): void {
  H.trace = [];
  H.ov = 0;
  H.co = 0;
  H.clash = 0;
  H.worst = 0;
  H.worstAt = null;
}

/** Пересечение прямоугольников двух фишек как доля меньшей: 0 = не задевают. */
function sample(): void {
  const sc = H.sc;
  if (!sc) return;
  const arr: Sample[] = [];
  sc.tiles.forEach((sprite, id) => {
    if (sprite.active && sprite.alpha > 0.05) {
      arr.push({ id, x: sprite.x, y: sprite.y, w: sprite.displayWidth, h: sprite.displayHeight });
    }
  });
  const half = sc.cell * 0.5;
  // Координата в клетках: 3.00,4.00 — стоит ровно в своей; дробная — в полёте.
  const gx = (s: Sample) => ((s.x - sc.originX - sc.cell / 2) / sc.cell).toFixed(2);
  const gy = (s: Sample) => ((s.y - sc.originY - sc.cell / 2) / sc.cell).toFixed(2);
  const tag = (s: Sample) => `${s.id}@${gx(s)},${gy(s)}w${Math.round(s.w)}`;
  let bad = 0;
  let dup = 0;
  let worst = 0;
  let pair = "";
  let co = false;
  const seen = new Set<number>();
  sc.at.forEach((id) => {
    if (seen.has(id)) dup++;
    seen.add(id);
  });
  for (let i = 0; i < arr.length; i++) {
    for (let j = i + 1; j < arr.length; j++) {
      const a = arr[i];
      const b = arr[j];
      const ox = Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2);
      const oy = Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2);
      if (ox <= 1 || oy <= 1) continue;
      const f = (ox * oy) / Math.min(a.w * a.h, b.w * b.h);
      if (f > worst) {
        worst = f;
        pair = `${tag(a)}|${tag(b)} dx=${Math.round(b.x - a.x)} dy=${Math.round(b.y - a.y)}`;
      }
      if (f > 0.15) bad++;
      if (Math.abs(a.x - b.x) < half && Math.abs(a.y - b.y) < half) {
        co = true;
        pair = pair || `${tag(a)}=${tag(b)} одна клетка`;
      }
    }
  }
  if (bad) H.ov++;
  if (co) H.co++;
  if (dup) H.clash += dup;
  const hit: Hit = {
    f: H.frames,
    t: Math.round(sc.tweenClock()),
    ov: bad,
    dup,
    worst: Math.round(worst * 100) / 100,
    pair,
    n: arr.length,
  };
  if (worst > H.worst) {
    H.worst = worst;
    H.worstAt = hit;
  }
  if (co || worst > 0.15 || dup) H.trace.push(hit);
}

/**
 * Кадровый привод: `pump` не должен глотать исключение сцены. Без этой обёртки
 * ошибка в create() выглядела бы как «сцена не готова» — таймаут вместо стектрейса.
 */
let pumpError: string | null = null;

function pump(n: number): void {
  const g = H.g;
  if (!g || pumpError) return;
  for (let i = 0; i < n; i++) {
    // Тактовка берётся от ЧАСОВ СЦЕНЫ, а не от собственного счётчика: на
    // видимой странице параллельно крутится настоящий rAF-цикл, и шаг с
    // отставанием по времени дал бы отрицательный delta — tweenClock встал бы,
    // а замеры «сколько длится фаза» показали бы мгновенную анимацию.
    H.vt = Math.max(H.vt, H.sc ? H.sc.time.now : H.vt) + 16.7;
    try {
      g.loop.step(H.vt);
    } catch (e) {
      pumpError = String(e instanceof Error ? `${e.message} @ ${(e.stack ?? "").split("\n")[1]?.trim()}` : e);
      return;
    }
    H.frames++;
    if (H.rec) sample();
    H.onFrame?.();
    snapshot();
  }
}

/**
 * Отдать очередь микрозадач: `.then` промиса свапа живёт там. setTimeout в
 * скрытой странице троттлится до секунд, MessageChannel — нет.
 */
const tick = (): Promise<void> =>
  new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => resolve();
    ch.port2.postMessage(0);
  });

async function settle(fn: () => boolean, maxMs: number): Promise<boolean> {
  const t0 = Date.now();
  while (!fn()) {
    if (pumpError || Date.now() - t0 > maxMs) return false;
    pump(6);
    await tick();
  }
  return true;
}

/** Часы твинов должны идти строго за качаемыми кадрами: иначе замер враньё. */
function drive(): void {
  const g = H.g;
  const sc = H.sc;
  if (!g || !sc) return;
  g.loop.sleep();
  g.loop.smoothStep = false;
  const clk = sc.time;
  // Часы твинов стартуют с текущего виртуального времени, иначе первый же кадр
  // догоняет весь прогон загрузки и первая замерянная свопка длиннее на ~100 мс.
  H.lastT = clk.now;
  sc.tweens.getDelta = function (this: { time: number }) {
    let d = clk.now - H.lastT;
    if (d < 0) d = 0;
    if (d > 100) d = 100;
    H.lastT = clk.now;
    this.time += d / 1000;
    return d;
  };
}

export async function boot(levelId: number, seed = 7, opts: { ftue?: boolean; resume?: ResumeSnapshot | null } = {}): Promise<unknown> {
  const level = getLevel(levelId);
  if (!level) return { fail: `no level ${levelId}` };
  let host = document.getElementById("probe-host");
  if (!host) {
    host = document.createElement("div");
    host.id = "probe-host";
    host.style.cssText = "position:fixed;left:0;top:0;width:390px;height:760px;z-index:-1;opacity:0.02;pointer-events:none";
    document.body.appendChild(host);
  }
  if (H.g) {
    H.g.destroy(true);
    H.g = null;
    H.sc = null;
  }
  H.vt = 0;
  H.frames = 0;
  pumpError = null;
  reset();
  const game = new Phaser.Game({
    type: Phaser.CANVAS,
    parent: host,
    width: 390,
    height: 760,
    scale: { mode: Phaser.Scale.RESIZE },
    render: { antialias: true, transparent: true, powerPreference: "high-performance" },
    disableContextMenu: true,
    scene: [BootScene, GameScene],
  });
  H.g = game;
  game.loop.smoothStep = false;
  game.registry.set("run-data", {
    level,
    pre: [] as SpecialKind[],
    seed,
    ftue: opts.ftue,
    resume: opts.resume ?? null,
    onHud: () => {},
    onFinish: () => {},
    onBooster: () => {},
  });
  const sceneReady = (): boolean => {
    const sc = game.scene.getScene("game") as unknown as BoardScene | undefined;
    if (!sc || !sc.run || sc.tiles.size === 0 || sc.busy) return false;
    H.sc = sc;
    return true;
  };
  // Цикл стартует сам только если страница успела стать видимой. В скрытой вкладке
  // три дефолтные base64-текстуры Phaser не доносят LOAD до TextureManager, игра
  // застревает между boot и start — подталкиваем именно этот шаг, остальное
  // (загрузчик, твины) делает pump.
  if (!(await settle(() => game.isRunning, 300))) {
    const gx = game as unknown as { boot?: () => void; texturesReady?: () => void; start?: () => void };
    if (!game.isBooted) gx.boot?.();
    gx.texturesReady?.();
    if (!game.isRunning) gx.start?.();
  }
  // Поле появляется позже: BootScene грузит атласы, GameScene строит спрайты.
  const ok = await settle(sceneReady, 9000);
  if (!ok) {
    const sc = game.scene.getScene("game") as unknown as BoardScene | undefined;
    const gx = game as unknown as { canvas?: unknown; renderer?: unknown };
    const list = (game.scene as unknown as { scenes: { sys?: { status?: number }; scene?: { key?: string } }[] }).scenes ?? [];
    const boot = game.scene.getScene("boot") as unknown as {
      load?: { progress?: number; isLoading?: boolean; list?: Iterable<{ key: string; state: number; src: string }> };
    } | undefined;
    const stuck = [...(boot?.load?.list ?? [])].filter((f) => f.state < 4).map((f) => `${f.key} st=${f.state} ${f.src.slice(0, 28)}`);
    return {
      fail: "scene not ready",
      diag: {
        active: game.scene.isActive("game"),
        scenes: list.map((s) => `${s.scene?.key}:${s.sys?.status}`),
        loader: boot?.load ? `${boot.load.isLoading ? "идёт" : "стоит"} ${Math.round((boot.load.progress ?? 0) * 100)}% stuck=[${stuck.slice(0, 6).join(" | ")}]` : null,
        hasRun: !!sc?.run,
        tiles: sc?.tiles.size ?? -1,
        textures: game.textures.getTextureKeys(),
        running: game.isRunning,
        isBooted: game.isBooted,
        version: (Phaser as unknown as { VERSION?: string }).VERSION ?? null,
        renderer: !!gx.renderer,
        canvas: !!gx.canvas,
        hidden: document.hidden,
        readyState: document.readyState,
        frames: H.frames,
        pumpError,
      },
    };
  }
  drive();
  const sc = H.sc as unknown as BoardScene;
  return {
    ready: true,
    levelId,
    seed,
    tiles: sc.tiles.size,
    blockers: sc.blockers.size,
    cell: Math.round(sc.cell),
    moves: sc.run.movesLeft,
  };
}

async function play(label: string, a: Pos, b: Pos): Promise<Record<string, unknown>> {
  const sc = H.sc;
  if (!sc) return { label, fail: "no scene" };
  reset();
  H.rec = true;
  H.done = false;
  const t0 = sc.tweenClock();
  sc.attemptSwap(a, b).then(
    () => {
      H.done = true;
    },
    () => {
      H.done = true;
    },
  );
  let guard = 0;
  while (!H.done && 4000 - guard > 0) {
    pump(1);
    guard++;
    await tick();
  }
  pump(2);
  H.rec = false;
  // Сколько фишек ещё летит, когда ход объявлен законченным: следующая свопка
  // стартует поверх них, и дуга размена въезжает в долетевшую колонку.
  let flying = 0;
  sc.tiles.forEach((sprite) => {
    if (sc.tweens.getTweensOf(sprite).length > 0) flying++;
  });
  // Сверка с board на покое: текстуры/сироты/пропуски — сюда же.
  const recon = reconcile();
  // Что именно проигрывалось в момент наезда: поток событий движка за этот ход.
  const stream = sc.run.events.slice(0, 60).map((e) => {
    if (e.t === "fall") return `fall ${e.from.r},${e.from.c}>${e.to.r},${e.to.c}#${e.id}`;
    if (e.t === "spawn") return `spawn ${e.to.r},${e.to.c}#${e.id}`;
    if (e.t === "clear") return `clear${e.cascade} ${e.cells.map((c) => `${c.pos.r},${c.pos.c}`).join(" ")}`;
    if (e.t === "blocker") return `blocker ${e.pos.r},${e.pos.c} ${e.kind}`;
    if (e.t === "swap" || e.t === "swapBack" || e.t === "invalidSwap") return `${e.t} ${e.a.r},${e.a.c}>${e.b.r},${e.b.c}`;
    if (e.t === "specialCreated") return `made ${e.pos.r},${e.pos.c}`;
    if (e.t === "specialFire") return `fire ${e.pos.r},${e.pos.c}`;
    if (e.t === "item") return `item ${e.pos.r},${e.pos.c} ${e.kind}${e.destroyed ? " gone" : ` left ${e.layers}`}`;
    if (e.t === "delivery") return `delivery ${e.pos.r},${e.pos.c} ${e.kind}`;
    return e.t;
  });
  return {
    label,
    swap: `${a.r},${a.c}>${b.r},${b.c}`,
    ms: Math.round(sc.tweenClock() - t0),
    frames: guard,
    flying,
    stream,
    ov: H.ov,
    co: H.co,
    clash: H.clash,
    worst: Math.round(H.worst * 100) / 100,
    at: H.worstAt,
    trace: H.trace.slice(0, 6),
    ...(Number(recon.problemCount) > 0 ? { recon } : {}),
  };
}

/**
 * Покадровая лента одного хода: чем именно занят кадр (размен, гашение, падение),
 * сколько это длится и где фазы стыкуются. Нужна, чтобы сравнивать боёвку с
 * эталоном не «на глаз», а миллисекундами — кадры качаются по 16.7 мс.
 */
async function timelineMove(label: string, a: Pos, b: Pos): Promise<Record<string, unknown>> {
  const sc = H.sc;
  if (!sc) return { label, fail: "no scene" };
  reset();
  const t0 = sc.tweenClock();
  const prev = new Map<number, { x: number; y: number; w: number; al: number }>();
  const frames: { t: number; move: number; fade: number; grow: number; appear: number; n: number }[] = [];
  let lastN = 0;
  const read = (): void => {
    let move = 0;
    let fade = 0;
    let grow = 0;
    let appear = 0;
    let n = 0;
    sc.tiles.forEach((sprite, id) => {
      if (!sprite.active) return;
      n++;
      const cur = { x: sprite.x, y: sprite.y, w: sprite.displayWidth, al: sprite.alpha };
      const p = prev.get(id);
      if (p) {
        if (Math.abs(cur.x - p.x) + Math.abs(cur.y - p.y) > 0.6) move++;
        if (cur.al < p.al - 0.01) fade++;
        // Проявление в кармане — обратный твин альфы. Без этой ветки кадр,
        // в котором плитка проступает на месте, классифицировался как простой,
        // и «невидимое» оживление поля выглядело дырой в тайминге.
        else if (cur.al > p.al + 0.01) appear++;
        if (Math.abs(cur.w - p.w) > 0.8) grow++;
      }
      prev.set(id, cur);
    });
    if (n < lastN) fade = Math.max(fade, 2);
    lastN = n;
    // Блокеры (лёд, цепи, ящики) живут в отдельной карте: без их тряски и
    // вспышки ход на 21-м уровне выглядел как 384 мс мёртвого поля, хотя в это
    // время как раз рвались цепи.
    sc.blockers?.forEach((sprite: Phaser.GameObjects.Image, id: number) => {
      if (!sprite.active) return;
      const bk = -1 - id;
      const cur = { x: sprite.x, y: sprite.y, w: sprite.displayWidth, al: sprite.alpha };
      const p = prev.get(bk);
      if (p) {
        if (Math.abs(cur.x - p.x) + Math.abs(cur.y - p.y) > 0.6) move++;
        if (cur.al < p.al - 0.01) fade++;
        else if (cur.al > p.al + 0.01) appear++;
        if (Math.abs(cur.w - p.w) > 0.8) grow++;
      }
      prev.set(bk, cur);
    });
    frames.push({ t: Math.round(sc.tweenClock() - t0), move, fade, grow, appear, n });
  };
  H.rec = true;
  H.done = false;
  H.onFrame = read;
  sc.attemptSwap(a, b).then(
    () => {
      H.done = true;
    },
    () => {
      H.done = true;
    },
  );
  let guard = 0;
  while (!H.done && guard < 900) {
    pump(1);
    guard++;
    await tick();
  }
  pump(2);
  H.onFrame = null;
  H.rec = false;
  const kindOf = (f: { move: number; fade: number; grow: number; appear: number }): string =>
    f.fade >= 2 ? "clear" : f.move >= 3 ? "fall" : f.move > 0 ? "slide" : f.appear > 0 ? "appear" : f.grow > 0 ? "pulse" : "idle";
  const phases: { kind: string; ms: number; at: number }[] = [];
  let cur = { kind: kindOf(frames[0] ?? { move: 0, fade: 0, grow: 0 }), at: 0 };
  for (const f of frames) {
    const k = kindOf(f);
    if (k !== cur.kind) {
      phases.push({ kind: cur.kind, ms: f.t - cur.at, at: cur.at });
      cur = { kind: k, at: f.t };
    }
  }
  phases.push({ kind: cur.kind, ms: (frames[frames.length - 1]?.t ?? 0) - cur.at, at: cur.at });
  let flying = 0;
  sc.tiles.forEach((sprite) => {
    if (sc.tweens.getTweensOf(sprite).length > 0) flying++;
  });
  // Страж тактовки: tweenClock стоит на месте, пока не крутится update-цикл.
  // Если на кадр пришлось меньше 8 мс игрового времени — страница не качалась,
  // и нулевые фазы означают «часы встали», а не «анимация мгновенная».
  const span = Math.round(sc.tweenClock() - t0);
  const msPerFrame = frames.length > 1 ? Math.round((span / (frames.length - 1)) * 10) / 10 : 0;
  return {
    label,
    swap: `${a.r},${a.c}>${b.r},${b.c}`,
    totalMs: span,
    frames: frames.length,
    msPerFrame,
    stalled: msPerFrame < 8,
    pumpError,
    phases: phases.filter((p) => !(p.kind === "idle" && p.ms < 20)),
    stream: sc.run.events.slice(0, 40).map((e) => {
      if (e.t === "fall") return `fall ${e.from.r},${e.from.c}>${e.to.r},${e.to.c}`;
      if (e.t === "spawn") return `spawn ${e.to.r},${e.to.c}`;
      if (e.t === "clear") return `clear${e.cascade} n${e.cells.length}`;
      if (e.t === "blocker") return `blocker ${e.pos.r},${e.pos.c} ${e.kind}`;
      if (e.t === "swap" || e.t === "swapBack" || e.t === "invalidSwap") return `${e.t} ${e.a.r},${e.a.c}>${e.b.r},${e.b.c}`;
      if (e.t === "specialCreated") return `made ${e.pos.r},${e.pos.c}`;
      if (e.t === "specialFire") return `fire ${e.pos.r},${e.pos.c}`;
      if (e.t === "item") return `item ${e.pos.r},${e.pos.c} ${e.kind}`;
      if (e.t === "delivery") return `delivery ${e.pos.r},${e.pos.c} ${e.kind}`;
      return e.t;
    }),
    worst: Math.round(H.worst * 100) / 100,
    worstAt: H.worstAt ? `${H.worstAt.pair} @кадр ${H.worstAt.f}` : null,
    ovFrames: H.ov,
    coFrames: H.co,
    flying,
  };
}

export async function timeline(levelId: number, seed = 7, n = 4): Promise<unknown> {
  const b = (await boot(levelId, seed)) as Record<string, unknown>;
  if (b.fail) return b;
  const out: Record<string, unknown>[] = [b];
  for (let k = 0; k < n; k++) {
    const sc = H.sc;
    if (!sc) break;
    if (sc.run.status !== "playing") {
      out.push({ skip: sc.run.status });
      break;
    }
    const pair = hint(sc.run);
    if (!pair) {
      out.push({ skip: "no hint" });
      break;
    }
    out.push(await timelineMove(`hint ${k + 1}`, pair[0], pair[1]));
  }
  return out;
}

export async function hintSwaps(levelId: number, seed = 7, n = 4): Promise<unknown> {
  const b = (await boot(levelId, seed)) as Record<string, unknown>;
  if (b.fail) return b;
  const out: Record<string, unknown>[] = [b];
  for (let k = 0; k < n; k++) {
    const sc = H.sc;
    if (!sc) break;
    if (sc.run.status !== "playing") {
      out.push({ skip: sc.run.status });
      break;
    }
    const pair = hint(sc.run);
    if (!pair) {
      out.push({ skip: "no hint" });
      break;
    }
    out.push(await play(`hint ${k + 1}`, pair[0], pair[1]));
  }
  return out;
}

/**
 * Партия подсказками до конца: каскады, ящики, цепи — всё, что реально выпадает.
 * Итог: худший кадр по всем ходам, а не по одной удачной свопке.
 */
export async function playout(levelId: number, seed = 7, maxMoves = 24): Promise<unknown> {
  const b = (await boot(levelId, seed)) as Record<string, unknown>;
  if (b.fail) return b;
  const runs: Record<string, unknown>[] = [];
  let ov = 0;
  let co = 0;
  let clash = 0;
  let worst = 0;
  let worstAt: Hit | null = null;
  let over = 0;
  let reconProblems = 0;
  let reconFirst: unknown = null;
  for (let k = 0; k < maxMoves; k++) {
    const sc = H.sc;
    if (!sc) break;
    if (sc.run.status !== "playing") {
      runs.push({ skip: sc.run.status });
      break;
    }
    const pair = hint(sc.run);
    if (!pair) {
      runs.push({ skip: "no hint" });
      break;
    }
    const r = await play(`move ${k + 1}`, pair[0], pair[1]);
    const bad = Number(r.co) > 0 || Number(r.clash) > 0 || Number(r.flying) > 0 || Number(r.worst) > 0.25 || !!r.recon;
    if (r.recon) {
      reconProblems += Number((r.recon as { problemCount: number }).problemCount);
      reconFirst = reconFirst ?? { move: k + 1, swap: r.swap, recon: r.recon };
    }
    runs.push(bad ? r : { swap: r.swap, ms: r.ms, frames: r.frames, ov: r.ov, co: r.co, clash: r.clash, flying: r.flying, worst: r.worst });
    ov += Number(r.ov);
    co += Number(r.co);
    clash += Number(r.clash);
    if (Number(r.worst) > worst) {
      worst = Number(r.worst);
      worstAt = (r.at as Hit | undefined) ?? null;
    }
    if (Number(r.worst) > 0.2) over++;
  }
  return { levelId, seed, moves: runs.length, ov, co, clash, worst, worstAt, slowMoves: over, reconProblems, reconFirst, runs };
}

/**
 * Сверка сцены с board: ловит симптомы «фишка неожиданно сменилась» и
 * «передвинутая фишка осталась» — текстура спрайта расходится с видом клетки,
 * sprite-сирота висит на пустой клетке или на занятой клетки нет спрайта.
 * Осмысленна только на покое: в полёте at и текстуры ещё догоняют board.
 */
function expectedFrame(cell: Cell): string | null {
  if (cell.special) return SPECIAL_TEXTURES[cell.special];
  // Предмет стоит в клетке вместо фишки: своя картинка, как в GameScene.frameFor.
  if (cell.item) return ITEMS[cell.item.kind].texture;
  if (cell.kind) return TILES[cell.kind]?.texture ?? null;
  return null;
}

function visName(sprite: Phaser.GameObjects.Image): string {
  return sprite.texture.key !== "board" ? sprite.texture.key : sprite.frame.name;
}

export function reconcile(): Record<string, unknown> {
  const sc = H.sc;
  if (!sc) return { fail: "no scene" };
  const board = sc.run.board;
  const problems: string[] = [];
  const liveIds = new Set<number>();
  for (let i = 0; i < board.cells.length; i++) {
    const cell = board.cells[i];
    const pos = `${Math.floor(i / board.cols)},${i % board.cols}`;
    const mapped = sc.at.get(i);
    if (!cell) {
      if (mapped !== undefined) problems.push(`${pos}: клетка пуста, at указывает на #${mapped}`);
      continue;
    }
    const frame = expectedFrame(cell);
    if (!frame) {
      if (mapped !== undefined) problems.push(`${pos}: фишки на board нет, at указывает на #${mapped}`);
      continue;
    }
    liveIds.add(cell.id);
    if (mapped !== cell.id) problems.push(`${pos}: at=#${mapped}, board=#${cell.id}`);
    const sprite = sc.tiles.get(cell.id);
    if (!sprite || !sprite.active) {
      problems.push(`${pos}: нет спрайта для #${cell.id} (${cell.kind ?? cell.special})`);
      continue;
    }
    const vis = visName(sprite);
    if (vis !== frame) problems.push(`${pos}: текстура ${vis} ≠ board ${frame} (${cell.kind ?? cell.special})`);
    const x = sc.originX + (i % board.cols + 0.5) * sc.cell;
    const y = sc.originY + (Math.floor(i / board.cols) + 0.5) * sc.cell;
    if (Math.abs(sprite.x - x) > 1 || Math.abs(sprite.y - y) > 1) problems.push(`${pos}: фишка #${cell.id} осталась между клетками`);
  }
  for (const [id, sprite] of sc.tiles) {
    if (!liveIds.has(id)) problems.push(`sprite-сирота #${id} (${visName(sprite)}) не на board`);
  }
  return { busy: sc.busy, tiles: sc.tiles.size, problemCount: problems.length, problems: problems.slice(0, 12) };
}

/** Пара соседних обычных фишек без блокеров — туда можно воткнуть спецфишки. */
function pickPair(run: RunState): [Pos, Pos] | null {
  const board = run.board;
  for (let r = 0; r < board.rows; r++) {
    for (let c = 0; c + 1 < board.cols; c++) {
      const a = board.cells[r * board.cols + c];
      const b = board.cells[r * board.cols + c + 1];
      if (a?.kind && !a.blocker && b?.kind && !b.blocker) return [{ r, c }, { r, c: c + 1 }];
    }
  }
  return null;
}

export async function combos(levelId: number, seed = 7, pairs: [SpecialKind, SpecialKind][] = []): Promise<unknown> {
  const out: Record<string, unknown>[] = [];
  for (const [ka, kb] of pairs) {
    // Каждый комбо — свежий забег: поле после предыдущего детонатора уже другое,
    // и «непонятно и багованно» ловится именно на одинаковом входе.
    const b = (await boot(levelId, seed)) as Record<string, unknown>;
    if (b.fail) {
      out.push({ combo: `${ka}+${kb}`, ...b });
      continue;
    }
    const sc = H.sc as unknown as BoardScene;
    const spot = pickPair(sc.run);
    if (!spot) {
      out.push({ combo: `${ka}+${kb}`, skip: "no pair" });
      continue;
    }
    const [a, right] = spot;
    const board = sc.run.board;
    board.cells[a.r * board.cols + a.c]!.special = ka;
    board.cells[right.r * board.cols + right.c]!.special = kb;
    out.push({ boot: { tiles: sc.tiles.size, blockers: sc.blockers.size }, ...(await play(`${ka}+${kb}`, a, right)) });
  }
  return out;
}

export function clock(): Record<string, number> {
  const sc = H.sc;
  return sc ? { vt: Math.round(H.vt), clock: Math.round(sc.time.now), tween: Math.round(sc.tweenClock()) } : {};
}

/**
 * Ручной шаг тактовки: `n` кадров по 16,7 мс. Нужен, чтобы снять конкретный
 * кадр анимации скриншотом — на скрытой странице rAF не приходит, и без
 * явного привода сцена стоит, а скриншот показывает один и тот же кадр.
 */
export function step(n = 1): Record<string, number> {
  pump(Math.max(1, Math.min(60, n)));
  return clock();
}

/**
 * Старт хода без ожидания: твины заводятся, но функция сразу возвращает
 * управление — дальше кадры качаются по одному через `step`. Так сравнивают
 * фазы с эталонной записью кадр в кадр.
 */
export function kick(a: Pos, b: Pos): Record<string, unknown> {
  const sc = H.sc;
  if (!sc) return { fail: "no scene" };
  reset();
  void sc.attemptSwap(a, b);
  return { started: `${a.r},${a.c}>${b.r},${b.c}`, ...clock() };
}

/**
 * Геометрия поля: сетка обязана помещаться в холст, фишки — быть не крупнее
 * клетки, в at — ровно одна фишка на клетку. Инструмент проблем №1 и №5.
 */
export function geom(): Record<string, unknown> {
  const sc = H.sc;
  if (!sc) return { fail: "no scene" };
  const g = H.g;
  if (!g) return { fail: "no game" };
  const sw = Math.floor(g.scale.width);
  const sh = Math.floor(g.scale.height);
  const board = sc.run.board;
  const cell = sc.cell;
  const problems: string[] = [];
  if (cell * board.cols > sw) problems.push(`сетка шире холста: ${cell * board.cols} > ${sw}`);
  if (cell * board.rows > sh) problems.push(`сетка выше холста: ${cell * board.rows} > ${sh}`);
  const scAny = sc as unknown as { cellSprites: unknown[] };
  if (scAny.cellSprites.length !== board.rows * board.cols) {
    problems.push(`клеток нарисовано ${scAny.cellSprites.length}, должно ${board.rows * board.cols}`);
  }
  let outside = 0;
  let wrongSize = 0;
  sc.tiles.forEach((sp) => {
    if (!sp.active) return;
    if (sp.x - sp.displayWidth / 2 < -1 || sp.x + sp.displayWidth / 2 > sw + 1 || sp.y - sp.displayHeight / 2 < -1 || sp.y + sp.displayHeight / 2 > sh + 1) outside++;
    if (sp.displayWidth > cell * 1.15) wrongSize++;
  });
  if (outside) problems.push(`${outside} спрайтов за краем холста`);
  if (wrongSize) problems.push(`${wrongSize} спрайтов крупнее клетки`);
  const ids = new Set<number>();
  let dup = 0;
  for (let i = 0; i < board.cells.length; i++) {
    const id = sc.at.get(i);
    if (id === undefined) continue;
    if (ids.has(id)) dup++;
    ids.add(id);
  }
  if (dup) problems.push(`дубли фишек в at: ${dup}`);
  return {
    rows: board.rows,
    cols: board.cols,
    canvas: [sw, sh],
    cell,
    origin: [Math.round(sc.originX), Math.round(sc.originY)],
    gridPx: [cell * board.cols, cell * board.rows],
    tiles: sc.tiles.size,
    problems,
  };
}

/** Снимок позиции для сверки оригинального забега и реплея. */
function digest(run: RunState): string[] {
  const cells = run.board.cells.map((c) => (c ? `${c.id}:${c.kind ?? "-"}${c.special ? "+" + c.special : ""}${c.blocker ? "!" + c.blocker : ""}` : "·"));
  return [...cells, `s${run.score}`, `m${run.movesLeft}`, run.status, `st${run.stars}`];
}

function samePair(a: [Pos, Pos], b: Pos, c: Pos): boolean {
  return (a[0].r === b.r && a[0].c === b.c && a[1].r === c.r && a[1].c === c.c) || (a[0].r === c.r && a[0].c === c.c && a[1].r === b.r && a[1].c === b.c);
}

export async function gestureTest(levelId = 1, seed = 7): Promise<unknown> {
  const ready = (await boot(levelId, seed)) as Record<string, unknown>;
  if (ready.fail) return ready;
  const sc = H.sc as unknown as SceneInternals;
  const pair = hint(sc.run);
  if (!pair) return { fail: "no valid pair" };
  const [a, b] = pair;
  const dr = b.r - a.r;
  const dc = b.c - a.c;
  const start = { x: sc.originX + (a.c + 0.5 + dc * 0.45) * sc.cell, y: sc.originY + (a.r + 0.5 + dr * 0.45) * sc.cell };
  const movesBefore = sc.run.movesLeft;
  sc.onDown({ ...start, isDown: true });
  sc.onMove({ ...start, isDown: true });
  sc.onUp({ ...start, isDown: false });
  pump(2);
  await tick();
  const tapPreserved = sc.inputs.length === 0 && sc.run.movesLeft === movesBefore;
  if (!tapPreserved) return { native: false, levelId, seed, tapPreserved };
  const sprite = sc.tiles.get(sc.run.board.cells[a.r * sc.run.board.cols + a.c]!.id)!;
  let prev = { x: sprite.x, y: sprite.y };
  let maxFrameStep = 0;
  let sizeJump = 0;
  const steps: number[] = [];
  reset();
  H.rec = true;
  H.onFrame = () => {
    if (!sprite.active) return;
    maxFrameStep = Math.max(maxFrameStep, Math.hypot(sprite.x - prev.x, sprite.y - prev.y) / sc.cell);
    prev = { x: sprite.x, y: sprite.y };
  };
  const t0 = sc.tweenClock();
  sc.onDown({ ...start, isDown: true });
  for (let k = 1; k <= 7; k++) {
    const off = k * 0.08;
    const width = sprite.displayWidth;
    sc.onMove({ x: start.x + dc * off * sc.cell, y: start.y + dr * off * sc.cell, isDown: true });
    sizeJump = Math.max(sizeJump, Math.abs(sprite.displayWidth - width) / sc.cell);
    steps.push(sc.inputs.length);
    pump(1);
    await tick();
  }
  sc.onUp({ x: start.x + dc * 0.56 * sc.cell, y: start.y + dr * 0.56 * sc.cell, isDown: false });
  const settled = await settle(() => !sc.busy, 6000);
  pump(2);
  H.onFrame = null;
  H.rec = false;
  return {
    native: false,
    levelId,
    seed,
    tapPreserved,
    accepted: sc.run.movesLeft === movesBefore - 1 && sc.inputs.length === 1,
    settled,
    ms: Math.round(sc.tweenClock() - t0),
    steps,
    sizeJump,
    maxFrameStep: Math.round(maxFrameStep * 1000) / 1000,
    aligned: Number(reconcile().problemCount) === 0,
    clash: H.clash,
    co: H.co,
    worst: Math.round(H.worst * 100) / 100,
    trace: H.trace.slice(0, 3),
    flying: [...sc.tiles.values()].filter((s) => sc.tweens.getTweensOf(s).length > 0).length,
  };
}

export async function ftueTest(levelId = 1, seed = 7): Promise<unknown> {
  const prevFlag = localStorage.getItem("skaz:ftue:v1");
  localStorage.removeItem("skaz:ftue:v1");
  try {
    const b = (await boot(levelId, seed, { ftue: true })) as Record<string, unknown>;
    if (b.fail) return b;
    const sc = H.sc as unknown as SceneInternals;
    const pair = sc.ftuePair;
    if (!pair) return { fail: "ftuePair not set" };
    const level = getLevel(levelId)!;
    const before = sc.run.movesLeft;
    let alternative: [Pos, Pos] | null = null;
    let invalid: [Pos, Pos] | null = null;
    const board = sc.run.board;
    for (let r = 0; r < board.rows; r++) {
      for (let c = 0; c < board.cols; c++) {
        const a = { r, c };
        for (const z of [{ r, c: c + 1 }, { r: r + 1, c }]) {
          if (z.r >= board.rows || z.c >= board.cols || samePair(pair, a, z)) continue;
          const twin = createRun(level, { seed });
          if (swap(twin, a, z)) alternative ??= [a, z];
          else invalid ??= [a, z];
        }
      }
    }
    if (!alternative || !invalid) return { fail: "no alternative or invalid swap" };
    const invalidMove = await play("свайп без матча", ...invalid);
    const invalidRetained = sc.run.movesLeft === before && !!sc.ftuePair && !localStorage.getItem("skaz:ftue:v1");
    const point = (p: Pos) => ({ x: sc.originX + (p.c + 0.5) * sc.cell, y: sc.originY + (p.r + 0.5) * sc.cell, isDown: true });
    reset();
    H.rec = true;
    const t0 = sc.tweenClock();
    sc.onDown(point(alternative[0]));
    sc.onMove(point(alternative[1]));
    const settled = await settle(() => !sc.busy, 6000);
    pump(2);
    H.rec = false;
    const first = { ms: Math.round(sc.tweenClock() - t0), settled, ov: H.ov, co: H.co, clash: H.clash, aligned: Number(reconcile().problemCount) === 0 };
    const accepted = sc.run.movesLeft === before - 1;
    const firstInputs = sc.inputs.length;
    const flag = localStorage.getItem("skaz:ftue:v1");
    const nextPair = sc.run.status === "playing" ? hint(sc.run) : null;
    const next = nextPair ? await play("ход после обучения", ...nextPair) : null;
    return {
      levelId,
      seed,
      invalidRetained,
      invalidMove,
      accepted,
      pairCleared: !sc.ftuePair,
      flag,
      inputs: firstInputs,
      nextInputs: sc.inputs.length,
      busy: sc.busy,
      aligned: Number(reconcile().problemCount) === 0,
      first,
      next,
    };
  } finally {
    if (prevFlag !== null) localStorage.setItem("skaz:ftue:v1", prevFlag);
    else localStorage.removeItem("skaz:ftue:v1");
  }
}

/**
 * Возобновление на живом движке: забег, снимок, новый инстанс с реплеем —
 * поле, счёт и ходы обязаны совпасть клетка в клетку.
 */
export async function resumeTest(levelId = 5, seed = 9, moves = 3): Promise<unknown> {
  const b = (await boot(levelId, seed)) as Record<string, unknown>;
  if (b.fail) return b;
  const sc = H.sc as unknown as SceneInternals;
  for (let k = 0; k < moves; k++) {
    if (sc.run.status !== "playing") break;
    const pr = hint(sc.run);
    if (!pr) break;
    let done = false;
    void sc.attemptSwap(pr[0], pr[1]).then(() => {
      done = true;
    });
    if (!(await settle(() => done, 6000))) return { fail: `move ${k + 1} hung` };
    pump(2);
    await tick();
  }
  const snap = sc.snapshot();
  if (!snap) return { fail: "snapshot null" };
  const dA = digest(sc.run);
  const b2 = (await boot(levelId, seed, { resume: snap })) as Record<string, unknown>;
  if (b2.fail) return { fail: `second boot: ${b2.fail}` };
  const scB = H.sc as unknown as SceneInternals;
  const dB = digest(scB.run);
  const diffs: string[] = [];
  for (let i = 0; i < Math.max(dA.length, dB.length); i++) if (dA[i] !== dB[i]) diffs.push(`${i}: ${dA[i]} ≠ ${dB[i]}`);
  return { levelId, seed, inputs: snap.inputs.length, same: diffs.length === 0, diffs: diffs.slice(0, 6), replayedInputs: scB.inputs.length };
}

/**
 * Гравитация на живом движке: события проигрываются на теневой доске, поэтому
 * «над влётом уже стоит обычная фишка» видно в момент события, а не по финалу
 * хода. Если над spawn есть живая фишка — дыра обязана была закрыться падением.
 */
interface Shadow {
  id: number;
  kind: string | null;
  special: string | null;
  blocker: string | null;
  immutable: boolean;
  known: boolean;
}

export function gravityReport(levelId: number, seed = 7, moves = 12): Record<string, unknown> {
  const level = getLevel(levelId);
  if (!level) return { fail: `no level ${levelId}` };
  const run = createRun(level, { seed });
  const cols = run.board.cols;
  const shadow: (Shadow | null)[] = run.board.cells.map((c) =>
    c ? { id: c.id, kind: c.kind ?? null, special: c.special ?? null, blocker: c.blocker?.kind ?? null, immutable: c.immutable, known: true } : null,
  );
  const illegal: string[] = [];
  const silent: string[] = [];
  const pockets: Record<string, number> = {};
  let spawns = 0;
  let falls = 0;
  let played = 0;
  let shuffles = 0;
  let shuffleEvents = 0;
  const key = (r: number, c: number) => r * cols + c;
  for (let k = 0; k < moves; k++) {
    if (run.status !== "playing") break;
    const pair = hint(run);
    if (!pair) break;
    played++;
    swap(run, pair[0], pair[1]);
    for (const e of run.events) {
      if (e.t === "swap" || e.t === "swapBack") {
        const a = key(e.a.r, e.a.c);
        const b = key(e.b.r, e.b.c);
        const t = shadow[a];
        shadow[a] = shadow[b];
        shadow[b] = t;
      } else if (e.t === "clear") {
        for (const c of e.cells) shadow[key(c.pos.r, c.pos.c)] = null;
      } else if (e.t === "blocker") {
        const i = key(e.pos.r, e.pos.c);
        const cell = shadow[i];
        if (cell && e.destroyed && (e.kind === "crate" || e.kind === "chains")) shadow[i] = null;
        else if (cell && e.destroyed) cell.blocker = null;
        else if (cell) cell.blocker = e.kind;
      } else if (e.t === "specialCreated") {
        const i = key(e.pos.r, e.pos.c);
        const cell = shadow[i] ?? { id: -i, kind: null, special: null, blocker: null, immutable: false, known: false };
        cell.special = e.special;
        cell.blocker = null;
        cell.kind = null;
        cell.known = false;
        shadow[i] = cell;
      } else if (e.t === "slimeSpread") {
        const cell = shadow[key(e.pos.r, e.pos.c)];
        if (cell) cell.blocker = "slime";
      } else if (e.t === "shuffle") {
        // Тупик больше не молчит: у перестановки есть событие, и тени обязаны
        // следовать за полем. Без этой ветки перетасовка читалась бы как
        // «молчаливая смена вида» — тот самый баг, который чинили.
        for (const p of e.cells) {
          const i = key(p.r, p.c);
          const cell = shadow[i];
          const real = run.board.cells[i];
          if (cell && real) cell.kind = real.kind;
          shuffles++;
        }
        shuffleEvents++;
      } else if (e.t === "item") {
        // Предмет собран или разбит: клетка освобождается и обязана пустеть в тени,
        // иначе последующий влёт читается как «прыжок поверх живого предмета».
        if (e.destroyed) shadow[key(e.pos.r, e.pos.c)] = null;
      } else if (e.t === "delivery") {
        shadow[key(e.pos.r, e.pos.c)] = null;
      } else if (e.t === "fall") {
        const from = key(e.from.r, e.from.c);
        const to = key(e.to.r, e.to.c);
        shadow[to] = shadow[from];
        shadow[from] = null;
        falls++;
      } else if (e.t === "spawn") {
        const i = key(e.to.r, e.to.c);
        const had = shadow[i];
        // Пометка ингредиента: фишка уже стоит на своей клетке, влёта нет.
        if (had && had.id === e.id) continue;
        spawns++;
        let above = "край поля";
        for (let r = e.to.r - 1; r >= 0; r--) {
          const cell = shadow[key(r, e.to.c)];
          if (!cell) continue;
          above = cell.immutable ? "immutable" : cell.blocker ? `blocker:${cell.blocker}` : cell.kind ? "tile" : "cell:" + cell.id;
          break;
        }
        if (above === "tile") illegal.push(`${e.to.r},${e.to.c} над обычной фишкой`);
        else pockets[above] = (pockets[above] ?? 0) + 1;
        shadow[i] = { id: e.id, kind: null, special: null, blocker: null, immutable: false, known: false };
      }
    }
    // Молчаливая смена вида: перетасовка/доводка поля не эмитят ни одного
    // события, и сцена правит текстуры только финальной сверкой в конце хода.
    const byId = new Map<number, Shadow>();
    for (const cell of shadow) if (cell && cell.known && cell.kind) byId.set(cell.id, cell);
    for (let i = 0; i < run.board.cells.length; i++) {
      const real = run.board.cells[i];
      if (!real?.kind) continue;
      const s = byId.get(real.id);
      if (s && s.kind !== real.kind) silent.push(`${Math.floor(i / cols)},${i % cols}#${real.id} ${s.kind}→${real.kind}`);
    }
    run.events = [];
  }
  return { levelId, seed, moves: played, falls, spawns, shuffles, shuffleEvents, illegalCount: illegal.length, illegal: illegal.slice(0, 8), silentCount: silent.length, silent: silent.slice(0, 8), pockets };
}

interface Snap {
  clk: number;
  id: (number | undefined)[];
  vis: (string | null)[];
}

interface Call {
  clk: number;
  kind: string;
  detail: string;
}

const REC = { on: false, snaps: [] as Snap[], calls: [] as Call[] };

/** Кадровый слепок: чем «занята» каждая клетка по картированию сцены и по текстуре. */
function snapshot(): void {
  const sc = H.sc;
  if (!sc || !REC.on) return;
  const board = sc.run.board;
  const n = board.cells.length;
  const id: (number | undefined)[] = new Array(n);
  const vis: (string | null)[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const mapped = sc.at.get(i);
    id[i] = mapped;
    const sprite = mapped === undefined ? undefined : sc.tiles.get(mapped);
    vis[i] = sprite && sprite.active ? visName(sprite) : null;
  }
  REC.snaps.push({ clk: Math.round(sc.tweenClock()), id, vis });
}

/** Пишем вызовы сцены, чтобы по ним отличить «движок так сказал» от «сцена сама поменяла». */
function instrument(): void {
  const sc = H.sc as unknown as Record<string, (...a: unknown[]) => unknown>;
  if (!sc) return;
  const wrap = (name: string, fmt: (a: unknown[]) => string): void => {
    const orig = sc[name].bind(sc);
    sc[name] = (...a: unknown[]) => {
      const s = H.sc as BoardScene;
      REC.calls.push({ clk: Math.round(s.tweenClock()), kind: name, detail: fmt(a) });
      return orig(...a);
    };
  };
  const pos = (p: Pos) => `${p.r},${p.c}`;
  wrap("clearSprite", (a) => pos(a[0] as Pos));
  wrap("moveSprite", (a) => `${pos(a[0] as Pos)}>${pos(a[1] as Pos)}#${a[2]}`);
  wrap("spawnSprite", (a) => `${pos(a[0] as Pos)}#${a[1]}`);
  wrap("refreshCell", (a) => pos(a[0] as Pos));
  wrap("syncBoard", () => "полная сверка");
}

/**
 * Флипы вида на стоящей фишке: id тот же, картинка другая. `why` говорит, каким
 * вызовом сцены это объяснено; «нет вызова сцены» — сама board поменялась молча.
 */
function flips(): Record<string, unknown>[] {
  const sc = H.sc;
  if (!sc) return [];
  const board = sc.run.board;
  const out: Record<string, unknown>[] = [];
  const syncs = REC.calls.filter((c) => c.kind === "syncBoard").map((c) => c.clk);
  const cellCall = new Map<string, string>();
  for (const c of REC.calls) {
    if (c.kind === "syncBoard") continue;
    const head = c.detail.split("#")[0].split(">")[0];
    if (!cellCall.has(head)) cellCall.set(head, c.kind);
  }
  for (let f = 1; f < REC.snaps.length; f++) {
    const a = REC.snaps[f - 1];
    const b = REC.snaps[f];
    for (let i = 0; i < b.vis.length; i++) {
      if (a.id[i] !== b.id[i]) continue;
      if (!a.vis[i] || !b.vis[i] || a.vis[i] === b.vis[i]) continue;
      const cell = board.cells[i];
      const head = `${Math.floor(i / board.cols)},${i % board.cols}`;
      const lastSync = syncs.filter((s) => s <= b.clk).pop() ?? -1;
      out.push({
        clk: b.clk,
        pos: head,
        from: a.vis[i],
        to: b.vis[i],
        board: cell ? expectedFrame(cell) : null,
        why: cellCall.get(head) ?? (lastSync >= b.clk - 40 ? "syncBoard@" + lastSync : "нет вызова сцены"),
      });
    }
  }
  return out;
}

/**
 * Молчаливая перекраска: id тот же, вид другой, и за ход движок не тронул её
 * клетку ни одним событием. Так выглядит тупиковая перетасовка — она правит
 * board напрямую, а сцена показывает результат только финальной сверкой.
 */
function silentRecolor(pre: Map<number, string>, events: GameEvent[]): Record<string, unknown>[] {
  const sc = H.sc;
  if (!sc) return [];
  const board = sc.run.board;
  const touched = new Set<string>();
  for (const e of events) {
    if (e.t === "clear") for (const c of e.cells) touched.add(`${c.pos.r},${c.pos.c}`);
    else if ("pos" in e) touched.add(`${(e as { pos: Pos }).pos.r},${(e as { pos: Pos }).pos.c}`);
    else if (e.t === "fall") touched.add(`${e.to.r},${e.to.c}`).add(`${e.from.r},${e.from.c}`);
    else if (e.t === "spawn") touched.add(`${e.to.r},${e.to.c}`);
    else if (e.t === "swap" || e.t === "swapBack" || e.t === "invalidSwap") touched.add(`${e.a.r},${e.a.c}`).add(`${e.b.r},${e.b.c}`);
    else if (e.t === "shuffle") for (const p of e.cells) touched.add(`${p.r},${p.c}`);
  }
  const out: Record<string, unknown>[] = [];
  for (let i = 0; i < board.cells.length; i++) {
    const cell = board.cells[i];
    if (!cell?.kind) continue;
    const was = pre.get(cell.id);
    if (was === undefined || was === cell.kind) continue;
    const head = `${Math.floor(i / board.cols)},${i % board.cols}`;
    if (touched.has(head)) continue;
    out.push({ pos: head, id: cell.id, from: was, to: cell.kind });
  }
  return out;
}

/** Один ход с полной записью кадров и вызовов сцены. */
async function tracedSwap(a: Pos, b: Pos): Promise<Record<string, unknown>> {
  const sc = H.sc;
  if (!sc) return { fail: "no scene" };
  const pre = new Map<number, string>();
  for (const cell of sc.run.board.cells) if (cell?.kind) pre.set(cell.id, cell.kind);
  REC.snaps = [];
  REC.calls = [];
  REC.on = true;
  const t0 = sc.tweenClock();
  let done = false;
  void sc.attemptSwap(a, b).then(() => {
    done = true;
  });
  let guard = 0;
  while (!done && guard < 4000) {
    pump(1);
    guard++;
    await tick();
  }
  pump(6);
  REC.on = false;
  const events = sc.run.events.slice();
  const end = Math.round(sc.tweenClock());
  const board = sc.run.board;
  // Рождение спецфишки: чем клетка якоря была до того, как стала спецфишкой.
  const made: Record<string, unknown>[] = [];
  const fuseStart = REC.calls.filter((c) => c.kind === "clearSprite").map((c) => c.clk - t0)[0] ?? 0;
  for (const e of events) {
    if (e.t !== "specialCreated") continue;
    const i = e.pos.r * board.cols + e.pos.c;
    const target = SPECIAL_TEXTURES[e.special];
    let first: number | null = null;
    const shown: string[] = [];
    for (const s of REC.snaps) {
      if (s.vis[i] === target) {
        if (first === null) first = s.clk - t0;
      } else if (first === null && s.vis[i] && !shown.includes(s.vis[i])) shown.push(s.vis[i]);
    }
    made.push({ pos: `${e.pos.r},${e.pos.c}`, special: e.special, shownBefore: shown, appearMs: first === null ? "никогда" : first, fuseStart, holdMs: first === null ? null : first - fuseStart });
  }
  const rec = reconcile();
  return {
    swap: `${a.r},${a.c}>${b.r},${b.c}`,
    ms: end - t0,
    frames: REC.snaps.length,
    syncs: REC.calls.filter((c) => c.kind === "syncBoard").map((c) => c.clk - t0),
    tail: REC.calls.filter((c) => c.clk > end - 320).map((c) => `${c.kind}@${c.clk - t0} ${c.detail}`).slice(-10),
    flips: flips().slice(0, 10),
    flipCount: flips().length,
    silentCount: silentRecolor(pre, events).length,
    silent: silentRecolor(pre, events).slice(0, 8),
    shuffles: events.filter((e) => e.t === "shuffle").length,
    made,
    ...(rec.problemCount ? { recon: rec } : {}),
  };
}

/** Партия с записью: флипы видов и тайминги спецфишек по всем ходам сразу. */
export async function traceMoves(levelId: number, seed = 7, moves = 6): Promise<unknown> {
  const b = (await boot(levelId, seed)) as Record<string, unknown>;
  if (b.fail) return b;
  instrument();
  const out: Record<string, unknown>[] = [];
  for (let k = 0; k < moves; k++) {
    const sc = H.sc;
    if (!sc || sc.run.status !== "playing") break;
    const pair = hint(sc.run);
    if (!pair) break;
    out.push(await tracedSwap(pair[0], pair[1]));
  }
  return { levelId, seed, runs: out };
}

/**
 * Живой прогон уровня с предметами и пузырями на настоящей сцене. Тесты движка
 * проверяют события; здесь проверяется связка «событие → спрайт»: картинка
 * предмета, неподвижность статичного, только вниз у груза, снятый спрайт у
 * лопнувшего пузыря каскадом.
 */
export async function itemRun(levelId: number, seed = 7, moves = 16): Promise<unknown> {
  const b = (await boot(levelId, seed)) as Record<string, unknown>;
  if (b.fail) return b;
  const problems: string[] = [];
  const bubbleTex = BLOCKER_TEXTURES.bubble[0];
  let textures = 0;
  let deliveries = 0;
  let poppedSprites = 0;
  let cascadeMax = 0;
  let descents = 0;
  let played = 0;
  for (let k = 1; k <= moves; k++) {
    const sc = H.sc;
    if (!sc || sc.run.status !== "playing") break;
    const pair = hint(sc.run);
    if (!pair) break;
    played++;
    const board = sc.run.board;
    const cols = board.cols;
    const idx = (r: number, c: number) => r * cols + c;
    // Портрет предметов до хода: id фишки-предмета → где стоит и какой груз.
    const before = new Map<number, { i: number; kind: string; delivery: boolean }>();
    for (let i = 0; i < board.cells.length; i++) {
      const cell = board.cells[i];
      if (!cell?.item) continue;
      const def = ITEMS[cell.item.kind];
      before.set(cell.id, { i, kind: cell.item.kind, delivery: def.delivery });
      const sprite = sc.tiles.get(cell.id);
      if (!sprite || !sprite.active) problems.push(`ход ${k}: предмет ${cell.item.kind} без спрайта`);
      else if (visName(sprite) !== def.texture) problems.push(`ход ${k}: ${cell.item.kind} рисуется как ${visName(sprite)}`);
      else textures++;
    }
    const bubblesBefore: number[] = [];
    sc.blockers.forEach((sprite, i) => {
      if (board.cells[i]?.blocker?.kind !== "bubble") return;
      bubblesBefore.push(i);
      if (visName(sprite) !== bubbleTex) problems.push(`ход ${k}: пузырь ${Math.floor(i / cols)},${i % cols} рисуется как ${visName(sprite)}`);
    });
    const r = await play(`move ${k}`, pair[0], pair[1]);
    const after = H.sc;
    if (!after) break;
    const events = after.run.events;
    const gone = new Map<number, { r: number; c: number; kind: string }>();
    for (const e of events) {
      if (e.t === "delivery") {
        deliveries++;
        gone.set(e.id, { r: e.pos.r, c: e.pos.c, kind: e.kind });
      } else if (e.t === "item" && e.destroyed) {
        gone.set(e.id, { r: e.pos.r, c: e.pos.c, kind: e.kind });
      }
    }
    for (const [id, was] of before) {
      let now = -1;
      after.run.board.cells.forEach((c, i) => {
        if (now < 0 && c?.id === id) now = i;
      });
      const wasRow = Math.floor(was.i / cols);
      const wasCol = was.i % cols;
      if (now < 0) {
        if (!gone.has(id)) problems.push(`ход ${k}: предмет ${was.kind}#${id} исчез без события`);
        continue;
      }
      const row = Math.floor(now / cols);
      const col = now % cols;
      if (!was.delivery) {
        if (now !== was.i) problems.push(`ход ${k}: статичный ${was.kind}#${id} уехал ${was.i}>${now}`);
        continue;
      }
      if (col !== wasCol) problems.push(`ход ${k}: груз ${was.kind}#${id} сменил шахту ${wasCol}>${col}`);
      if (row < wasRow) problems.push(`ход ${k}: груз ${was.kind}#${id} поехал вверх ${wasRow}>${row}`);
      else if (row > wasRow) descents++;
    }
    let poppedNow = 0;
    for (const e of events) {
      if (e.t !== "blocker" || e.kind !== "bubble" || !e.destroyed) continue;
      poppedNow++;
      const sprite = after.blockers.get(idx(e.pos.r, e.pos.c));
      if (sprite && sprite.active) problems.push(`ход ${k}: пузырь ${e.pos.r},${e.pos.c} лопнул, спрайт на месте`);
      else poppedSprites++;
    }
    if (poppedNow > cascadeMax) cascadeMax = poppedNow;
    // Дыра в спрайтах блокеров: движок снял блокер, сцена не дорисовала.
    for (const i of bubblesBefore) {
      const cell = after.run.board.cells[i];
      const sprite = after.blockers.get(i);
      if (!cell?.blocker && sprite && sprite.active) problems.push(`ход ${k}: у пузыря ${Math.floor(i / cols)},${i % cols} блокера нет, спрайт висит`);
    }
    if (r.recon) problems.push(`ход ${k}: сверка ${JSON.stringify((r.recon as { problems?: string[] }).problems?.slice(0, 3))}`);
  }
  return {
    levelId,
    seed,
    played,
    textures,
    deliveries,
    descents,
    poppedSprites,
    cascadeMax,
    problemCount: problems.length,
    problems: problems.slice(0, 10),
  };
}

/**
 * Статичность препятствий в живой сцене. Замер покадровый: твин мог унести
 * спрайт блокера вместе с падающей фишкой и вернуть его на место финальной
 * сверкой — по «состоянию после хода» такое выглядит нормально, а игрок видит,
 * как лёд едет. Тряска от попадания (blockerFx, ±5px) в допуск входит, падение
 * на клетку (≈52px) — нет.
 */
export async function overlayRun(levelId: number, seed = 7, moves = 14): Promise<unknown> {
  const b = (await boot(levelId, seed)) as Record<string, unknown>;
  if (b.fail) return b;
  const problems: string[] = [];
  let checked = 0;
  let driftMax = 0;
  let worst = "";
  let underTile = 0;
  let bareCells = 0;
  const kinds: Record<string, number> = {};
  for (let k = 1; k <= moves; k++) {
    const sc = H.sc;
    if (!sc || sc.run.status !== "playing") break;
    const pair = hint(sc.run);
    if (!pair) break;
    const board = sc.run.board;
    const cols = board.cols;
    const center = (i: number): { x: number; y: number } => ({
      x: sc.originX + ((i % cols) + 0.5) * sc.cell,
      y: sc.originY + (Math.floor(i / cols) + 0.5) * sc.cell,
    });
    const before = new Map<number, string>();
    for (let i = 0; i < board.cells.length; i++) {
      const cell = board.cells[i];
      if (!cell?.blocker) continue;
      const kind = cell.blocker.kind;
      checked++;
      kinds[kind] = (kinds[kind] ?? 0) + 1;
      if (cell.kind) underTile++;
      else bareCells++;
      const sprite = sc.blockers.get(i);
      if (!sprite || !sprite.active) {
        problems.push(`ход ${k}: ${kind} на ${Math.floor(i / cols)},${i % cols} без спрайта`);
        continue;
      }
      before.set(i, kind);
      const p = center(i);
      const d = Math.abs(sprite.x - p.x) + Math.abs(sprite.y - p.y);
      if (d > 2) problems.push(`ход ${k}: ${kind} на ${Math.floor(i / cols)},${i % cols} нарисован вне клетки (Δ${d.toFixed(1)}px)`);
    }
    const drift = new Map<number, number>();
    H.onFrame = (): void => {
      const s = H.sc;
      if (!s) return;
      before.forEach((_kind, i) => {
        const sprite = s.blockers.get(i);
        if (!sprite || !sprite.active) return;
        const p = center(i);
        const d = Math.abs(sprite.x - p.x) + Math.abs(sprite.y - p.y);
        if (d > (drift.get(i) ?? 0)) drift.set(i, d);
      });
    };
    const r = await play(`move ${k}`, pair[0], pair[1]);
    H.onFrame = null;
    const after = H.sc;
    if (!after) break;
    drift.forEach((d, i) => {
      // ±5px — тряска от снятия слоя; падение на клетку даёт ≥ sc.cell.
      if (d <= 8) return;
      const pos = `${Math.floor(i / cols)},${i % cols}`;
      problems.push(`ход ${k}: ${before.get(i)} на ${pos} сдвинулся в полёте на ${d.toFixed(1)}px`);
      if (d > driftMax) {
        driftMax = d;
        worst = `ход ${k}: ${before.get(i)} на ${pos} уехал на ${d.toFixed(1)}px`;
      }
    });
    // Спрайт обязан соответствовать полю: блокер снят — спрайта нет, блокер live — спрайта хватит.
    after.blockers.forEach((sprite, i) => {
      const cell = after.run.board.cells[i];
      if (!sprite.active) return;
      if (!cell?.blocker) problems.push(`ход ${k}: спрайт блокера висит на пустой клетке ${Math.floor(i / cols)},${i % cols}`);
    });
    if (r.recon) problems.push(`ход ${k}: сверка ${JSON.stringify((r.recon as { problems?: string[] }).problems?.slice(0, 3))}`);
  }
  return {
    levelId,
    seed,
    checked,
    kinds,
    underTile,
    bareCells,
    driftMax: Number(driftMax.toFixed(1)),
    worst,
    problemCount: problems.length,
    problems: problems.slice(0, 10),
  };
}

/**
 * Доставка в живой сцене: предмет толкаем вниз по его шахте (ход «сдвинуть груз»
 * самостоятельный, совпадения не требует) и смотрим, что спрайт уехал за нижний
 * край, цель двинулась, а фишки над шахтой не остались висеть.
 */
export async function descendRun(levelId: number, seed = 7): Promise<unknown> {
  const b = (await boot(levelId, seed)) as Record<string, unknown>;
  if (b.fail) return b;
  const problems: string[] = [];
  const sc0 = H.sc;
  if (!sc0) return { fail: "no scene" };
  const cols = sc0.run.board.cols;
  let pushes = 0;
  let deliveries = 0;
  let moved = 0;
  let guard = 0;
  while (H.sc && H.sc.run.status === "playing" && guard++ < 80) {
    const sc = H.sc;
    const board = sc.run.board;
    let target: { a: Pos; b: Pos; id: number; col: number } | null = null;
    for (let c = 0; c < cols && !target; c++) {
      for (let r = board.rows - 1; r >= 0; r--) {
        const cell = board.cells[r * cols + c];
        if (!cell?.item || !ITEMS[cell.item.kind].delivery) continue;
        const below = board.cells[(r + 1) * cols + c];
        if (r + 1 >= board.rows || !below || below.blocker || below.item) continue;
        target = { a: { r, c }, b: { r: r + 1, c }, id: cell.id, col: c };
        break;
      }
    }
    const chosen = target ?? (() => {
      const pair = hint(sc.run);
      return pair ? { a: pair[0], b: pair[1], id: -1, col: -1 } : null;
    })();
    if (!chosen) break;
    const beforeIdx = chosen.id >= 0 ? sc.run.board.cells.findIndex((x) => x?.id === chosen.id) : -1;
    const beforeRow = beforeIdx >= 0 ? Math.floor(beforeIdx / cols) : -1;
    const objBefore = objectiveProgress(sc.run).reduce((s, o) => s + o.done, 0);
    const r = await play(chosen.id >= 0 ? `push c${chosen.col}` : "hint", chosen.a, chosen.b);
    moved++;
    const after = H.sc;
    if (!after) break;
    if (chosen.id >= 0) {
      const nowIdx = after.run.board.cells.findIndex((x) => x?.id === chosen.id);
      if (nowIdx < 0) pushes++;
      else if (Math.floor(nowIdx / cols) > beforeRow) pushes++;
      else problems.push(`ход ${moved}: толчок груза в шахте ${chosen.col} не сдвинул его (${beforeRow}>${Math.floor(nowIdx / cols)})`);
    }
    for (const e of after.run.events) {
      if (e.t === "delivery") {
        deliveries++;
        const sprite = after.tiles.get(e.id);
        if (sprite && sprite.active) problems.push(`ход ${moved}: груз ${e.kind} доставлен, спрайт #${e.id} ещё на поле`);
      }
    }
    if (objectiveProgress(after.run).reduce((s, o) => s + o.done, 0) < objBefore) problems.push(`ход ${moved}: прогресс цели уменьшился`);
    if (r.recon) problems.push(`ход ${moved}: сверка ${JSON.stringify((r.recon as { problems?: string[] }).problems?.slice(0, 3))}`);
    if (deliveries >= 3) break;
  }
  const st = H.sc?.run.status ?? "unknown";
  return {
    levelId,
    seed,
    moves: moved,
    pushes,
    deliveries,
    status: st,
    progress: (H.sc ? objectiveProgress(H.sc.run) : []).map((o) => `${o.label} ${o.done}/${o.target}`),
    problemCount: problems.length,
    problems: problems.slice(0, 10),
  };
}

export function stop(): string {
  if (H.g) H.g.destroy(true);
  H.g = null;
  H.sc = null;
  document.getElementById("probe-host")?.remove();
  return "stopped";
}

/**
 * Запуск задачи фоном: у evaluateScript в браузере страницы жёсткие 15 секунд,
 * а забег с качаемыми кадрами живёт дольше. Результат — в `peek()`.
 */
type Task = (args: unknown[]) => Promise<unknown>;

const API: Record<string, Task> = {
  boot: (a) => boot(Number(a[0]), Number(a[1] ?? 7)),
  hintSwaps: (a) => hintSwaps(Number(a[0]), Number(a[1] ?? 7), Number(a[2] ?? 4)),
  combos: (a) => combos(Number(a[0]), Number(a[1] ?? 7), (a[2] ?? []) as [SpecialKind, SpecialKind][]),
  playout: (a) => playout(Number(a[0]), Number(a[1] ?? 7), Number(a[2] ?? 24)),
  ftueTest: (a) => ftueTest(Number(a[0] ?? 1), Number(a[1] ?? 7)),
  resumeTest: (a) => resumeTest(Number(a[0] ?? 5), Number(a[1] ?? 9), Number(a[2] ?? 3)),
  gravity: (a) => Promise.resolve(gravityReport(Number(a[0]), Number(a[1] ?? 7), Number(a[2] ?? 12))),
  trace: (a) => traceMoves(Number(a[0]), Number(a[1] ?? 7), Number(a[2] ?? 6)),
  items: (a) => itemRun(Number(a[0]), Number(a[1] ?? 7), Number(a[2] ?? 16)),
  overlays: (a) => overlayRun(Number(a[0]), Number(a[1] ?? 7), Number(a[2] ?? 14)),
  descend: (a) => descendRun(Number(a[0]), Number(a[1] ?? 7)),
  reconcile: async () => reconcile(),
  geom: async () => geom(),
  stop: async () => stop(),
};

interface Slot {
  state: string;
  name?: string;
  value?: unknown;
}

export function go(name: string, ...args: unknown[]): string {
  const task = API[name];
  if (!task) return `no task ${name}`;
  slot = { state: "running", name };
  task(args).then(
    (value) => {
      slot = { state: "done", name, value };
    },
    (err) => {
      slot = { state: "error", name, value: String(err instanceof Error ? err.stack : err) };
    },
  );
  return `started ${name}`;
}

export function peek(): Slot | null {
  return slot;
}

let slot: Slot | null = null;
