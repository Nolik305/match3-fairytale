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
import { createRun, hint, swap } from "../src/game/engine";
import { getLevel } from "../src/game/levels";
import { SPECIAL_TEXTURES, TILES } from "../src/game/constants";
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

/**
 * FTUE на живом движке: чужой валидный своп гейт отбивает, показанный —
 * принимает, лог ввода и флаг в localStorage проставляются.
 */
export async function ftueTest(levelId = 1, seed = 7): Promise<unknown> {
  let prevFlag: string | null = null;
  try {
    prevFlag = localStorage.getItem("skaz:ftue:v1");
    localStorage.removeItem("skaz:ftue:v1");
  } catch {
    /* приватный режим */
  }
  const b = (await boot(levelId, seed, { ftue: true })) as Record<string, unknown>;
  if (b.fail) return b;
  const sc = H.sc as unknown as SceneInternals;
  const pair = sc.ftuePair;
  if (!pair) return { fail: "ftuePair not set" };
  const level = getLevel(levelId)!;
  const before = sc.run.movesLeft;
  // Заранее найти валидный своп НЕ из подсказки: на близнеце того же сидa.
  let wrong: [Pos, Pos] | null = null;
  const board = sc.run.board;
  search: for (let r = 0; r < board.rows; r++) {
    for (let c = 0; c < board.cols; c++) {
      for (const d of [
        [0, 1],
        [1, 0],
      ]) {
        const a = { r, c };
        const z = { r: r + d[0], c: c + d[1] };
        if (z.r >= board.rows || z.c >= board.cols) continue;
        const twin = createRun(level, { seed });
        if (swap(twin, a, z) && !samePair(pair, a, z)) {
          wrong = [a, z];
          break search;
        }
      }
    }
  }
  if (!wrong) return { fail: "no alternative valid swap" };
  await sc.attemptSwap(wrong[0], wrong[1]);
  pump(4);
  await tick();
  const rejected = sc.run.movesLeft === before && !!sc.ftuePair;
  const wrongApplied = digest(sc.run).slice(0, board.cells.length).join() !== digest(createRun(level, { seed })).slice(0, board.cells.length).join();
  let done = false;
  void sc.attemptSwap(pair[0], pair[1]).then(() => {
    done = true;
  });
  const ok = await settle(() => done, 6000);
  let flag: unknown = "no-access";
  try {
    flag = localStorage.getItem("skaz:ftue:v1");
    if (prevFlag !== null) localStorage.setItem("skaz:ftue:v1", prevFlag);
    else localStorage.removeItem("skaz:ftue:v1");
  } catch {
    /* нет доступа */
  }
  return {
    levelId,
    seed,
    rejected,
    wrongApplied,
    accepted: ok && sc.run.movesLeft === before - 1,
    pairCleared: !sc.ftuePair,
    flag,
    inputs: sc.inputs.length,
  };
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
