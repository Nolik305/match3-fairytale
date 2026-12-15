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
import { hint } from "../src/game/engine";
import { getLevel } from "../src/game/levels";
import { SPECIAL_TEXTURES, TILES } from "../src/game/constants";
import { BootScene } from "../src/phaser/BootScene";
import { GameScene } from "../src/phaser/GameScene";
import type { Cell, Pos, RunState, SpecialKind } from "../src/game/types";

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

function pump(n: number): void {
  const g = H.g;
  if (!g) return;
  for (let i = 0; i < n; i++) {
    H.vt += 16.7;
    g.loop.step(H.vt);
    H.frames++;
    if (H.rec) sample();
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
    if (Date.now() - t0 > maxMs) return false;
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

export async function boot(levelId: number, seed = 7): Promise<unknown> {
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
    onHud: () => {},
    onFinish: () => {},
    onBooster: () => {},
  });
  const ok = await settle(() => {
    const sc = game.scene.getScene("game") as unknown as BoardScene | undefined;
    if (!sc || !sc.run || sc.tiles.size === 0 || sc.busy) return false;
    H.sc = sc;
    return true;
  }, 8000);
  if (!ok) return { fail: "scene not ready" };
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
  reconcile: async () => reconcile(),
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
