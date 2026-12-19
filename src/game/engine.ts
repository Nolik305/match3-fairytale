import {
  at,
  canSwapCells,
  createBoard,
  deliveryExits,
  findMatches,
  findHint,
  idx,
  inBounds,
  isDeliveryItem,
  isSolid,
  isSwappable,
  makeCell,
  makeItemCell,
  type MatchGroup,
} from "./board";
import { BLOCKERS_NEED_BLAST, DEFAULT_CANDLE_BURN, FINALE_MAX_SPECIALS, FINALE_SEC_PER_SPECIAL, ITEMS, SCORE, STAR_THREE_MULT, STAR_TWO_MULT, TIME_STAR_THREE_MULT, TIME_STAR_TWO_MULT, cascadeMultiplier } from "./constants";
import { mulberry32, shuffled } from "./rng";
import { blastOf, comboOf, prismTarget, shapeForGroup, specialAnchor, type ComboResult } from "./specials";
import type {
  Board,
  BoosterKind,
  Cell,
  ItemKind,
  LevelDef,
  LoseReason,
  ObjectiveState,
  Pos,
  RunState,
  SpecialKind,
  TileKind,
} from "./types";

const keyOf = (board: Board, p: Pos) => idx(board, p.r, p.c);
const posOf = (board: Board, k: number): Pos => ({ r: Math.floor(k / board.cols), c: k % board.cols });

export interface RunOptions {
  seed?: number;
  /** Бустеры, выбранные до уровня: ставятся на поле сразу. */
  pre?: SpecialKind[];
}

export function createRun(level: LevelDef, opts: RunOptions = {}): RunState {
  const rng = mulberry32(opts.seed ?? ((Date.now() ^ (level.id * 2654435761)) >>> 0));
  const timed = level.timeSec !== undefined;
  const state: RunState = {
    level,
    board: createBoard(level, rng),
    // На уровнях «на время» бюджет — секунды, а не ходы: бесконечный запас не
    // даёт движку похоронить забег по ходам, а тик времени ведёт сцена.
    movesLeft: timed ? Number.POSITIVE_INFINITY : level.moves,
    timeLeftMs: timed ? level.timeSec! * 1000 : undefined,
    score: 0,
    cascade: 0,
    objectives: level.objectives.map((o) => ({ objective: o, done: 0 })),
    events: [],
    status: "playing",
    stars: 0,
    rng,
  };
  for (const special of opts.pre ?? []) placePreSpecial(state, special);
  makePlayable(state);
  // Стартовые предметы шахт заводим сразу: игрок с первого кадра видит, что спускать.
  topUpDelivery(state);
  return state;
}

function placePreSpecial(state: RunState, special: SpecialKind): void {
  const board = state.board;
  const candidates: number[] = [];
  for (let i = 0; i < board.cells.length; i++) {
    const cell = board.cells[i];
    if (isSwappable(cell) && !cell!.item) candidates.push(i);
  }
  if (!candidates.length) return;
  const cell = board.cells[candidates[Math.floor(state.rng() * candidates.length)]];
  if (cell) cell.special = special;
}

/**
 * Главный инвариант движка: на поле нет готовых линий и есть хотя бы один ход.
 * Проверяется после старта и после каждого тупика, иначе игрок упрётся в пустой ход.
 */
function makePlayable(state: RunState): void {
  const rng = state.rng;
  for (let guard = 0; guard < 80; guard++) {
    const groups = findMatches(state.board);
    if (!groups.length) break;
    const victim = groups[0].cells[groups[0].cells.length - 1];
    const cell = state.board.cells[keyOf(state.board, victim)]!;
    const others = state.level.kinds.filter((k) => k !== cell.kind);
    cell.kind = others[Math.floor(rng() * others.length)];
  }
  if (findHint(state.board)) return;
  forceMove(state);
}

/** Крайний случай: перекрашиваем свободные клетки, пока ход не появится. */
function forceMove(state: RunState): void {
  const rng = state.rng;
  const kinds = state.level.kinds;
  const free: Cell[] = [];
  for (const cell of state.board.cells) if (cell?.kind && isSwappable(cell)) free.push(cell);
  if (free.length < 3) return;
  for (let attempt = 0; attempt < 200; attempt++) {
    for (const cell of free) cell.kind = kinds[Math.floor(rng() * kinds.length)];
    if (!findMatches(state.board).length && findHint(state.board)) return;
  }
}

export function reshuffle(state: RunState): void {
  const rng = state.rng;
  const movable: number[] = [];
  for (let i = 0; i < state.board.cells.length; i++) {
    const cell = state.board.cells[i];
    if (cell && !cell.immutable && !cell.blocker && cell.kind) movable.push(i);
  }
  if (movable.length < 4) return;
  const kinds = movable.map((i) => state.board.cells[i]!.kind!);
  for (let attempt = 0; attempt < 40; attempt++) {
    const order = shuffled(rng, kinds);
    movable.forEach((i, n) => {
      state.board.cells[i]!.kind = order[n];
    });
    if (!findMatches(state.board).length && findHint(state.board)) return;
  }
  makePlayable(state);
}

function addScore(state: RunState, where: Pos, base: number): void {
  const delta = Math.round(base * cascadeMultiplier(state.cascade));
  state.score += delta;
  state.events.push({ t: "score", delta, at: where });
}

export function objectiveTarget(o: ObjectiveState["objective"]): number {
  return o.type === "score" ? o.target : o.count;
}

function bumpObjective(state: RunState, match: (o: ObjectiveState["objective"]) => boolean, amount = 1): void {
  for (const os of state.objectives) {
    if (os.done >= objectiveTarget(os.objective)) continue;
    if (match(os.objective)) os.done = Math.min(objectiveTarget(os.objective), os.done + amount);
  }
}

export interface ObjectiveView {
  label: string;
  done: number;
  target: number;
  texture: string;
  finished: boolean;
}

export function objectiveProgress(state: RunState): ObjectiveView[] {
  return state.objectives.map((os) => {
    const o = os.objective;
    const target = objectiveTarget(o);
    const finished = o.type === "score" ? state.score >= target : os.done >= target;
    if (o.type === "collect") {
      return { label: `Собрать ${o.count}`, done: os.done, target, texture: `tile_${o.kind}`, finished };
    }
    if (o.type === "blocker") {
      return { label: `Сломать ${o.count}`, done: os.done, target, texture: o.kind === "lock" ? "bl_lock" : `bl_${o.kind}`, finished };
    }
    if (o.type === "score") {
      return { label: "Очки", done: Math.min(state.score, target), target, texture: "ic_coin", finished };
    }
    const def = ITEMS[o.kind];
    return {
      label: `${def.delivery ? "Донести" : "Собрать"} ${o.count}`,
      done: os.done,
      target,
      texture: def.texture,
      finished,
    };
  });
}

/**
 * Снимает слой блокера. Возвращает true, только если клетка полностью освободилась
 * (это ящик, цепи или свеча — под ними нет фишки). Лёд и замок «съедают» ход:
 * фишка под ними выживает, чтобы игрок бил их несколько раз.
 */
function damageBlocker(state: RunState, pos: Pos, byBlast: boolean): boolean {
  const board = state.board;
  const k = keyOf(board, pos);
  const cell = board.cells[k];
  if (!cell || !cell.blocker) return true;
  const kind = cell.blocker.kind;
  if (kind === "stone") return false;
  if (!byBlast && BLOCKERS_NEED_BLAST.includes(kind)) return false;

  cell.blocker.layers -= 1;
  const destroyed = cell.blocker.layers <= 0;
  if (destroyed) {
    cell.blocker = null;
    bumpObjective(state, (o) => o.type === "blocker" && o.kind === kind);
    // Пузырь лопается компанией: лопнувший пузырь срывает все соседние пузыри,
    // поэтому поле из них очищается каскадом, а не по одному ходу. Рекурсия
    // останавливается сама — у лопнувшего клетки блокер уже снят.
    if (kind === "bubble") {
      for (const n of neighbours(board, pos)) {
        if (at(board, n.r, n.c)?.blocker?.kind === "bubble") damageBlocker(state, n, byBlast);
      }
    }
    if (kind === "crate" || kind === "chains" || kind === "candle") {
      board.cells[k] = null;
      state.events.push({ t: "blocker", pos, kind, layers: 0, destroyed: true });
      addScore(state, pos, SCORE.blocker);
      return true;
    }
  }
  state.events.push({ t: "blocker", pos, kind, layers: destroyed ? 0 : cell.blocker!.layers, destroyed });
  addScore(state, pos, SCORE.blocker);
  return false;
}

/** Освобождает клетку. Попавшаяся спецфишка уходит в очередь цепной детонации. */
function clearCell(state: RunState, pos: Pos, byBlast: boolean, queue: { pos: Pos; cell: Cell }[]): void {
  const board = state.board;
  const cell = board.cells[keyOf(board, pos)];
  if (!cell || cell.immutable) return;
  if (cell.item) {
    // Статичный предмет получает урон; доставляемый под взрыв не попадает — его
    // задача дойти до нижнего края, а не разлететься.
    if (!ITEMS[cell.item.kind].delivery) damageItem(state, pos);
    return;
  }

  if (cell.blocker && cell.blocker.kind !== "slime") {
    damageBlocker(state, pos, byBlast);
    return;
  }
  if (cell.blocker?.kind === "slime") {
    cell.blocker = null;
    bumpObjective(state, (o) => o.type === "blocker" && o.kind === "slime");
    state.events.push({ t: "blocker", pos, kind: "slime", layers: 0, destroyed: true });
  }

  if (cell.special) {
    queue.push({ pos, cell });
    return;
  }
  if (!cell.kind) return;

  board.cells[keyOf(board, pos)] = null;
  state.events.push({ t: "clear", cells: [{ pos, kind: cell.kind, special: null }], cascade: state.cascade });
  bumpObjective(state, (o) => o.type === "collect" && o.kind === cell.kind);
  addScore(state, pos, SCORE.tile);
}

/**
 * Взрыв спецфишки: сносит клетки, попавшиеся спецфишки падают в ту же очередь.
 *
 * `cells` задаёт зону взрыва вместо `blastOf` — так работает скрещивание: пара
 * спецфишек даёт один общий эффект из `comboOf`, а не два независимых взрыва
 * поверх него (иначе «призма + бомба» дополнительно стирала ещё и весь цвет
 * самой призмы).
 */
function detonate(
  state: RunState,
  pos: Pos,
  special: SpecialKind,
  targetKind: TileKind | null,
  queue: { pos: Pos; cell: Cell }[],
  seen: Set<number>,
  cells?: Pos[],
): void {
  const board = state.board;
  const k = keyOf(board, pos);
  if (seen.has(k)) return;
  seen.add(k);
  const blast = cells ?? blastOf(board, pos, special, targetKind, state.rng);
  const bonus =
    special === "star" ? SCORE.star
    : special === "prism" ? SCORE.prism
    : special === "super" ? SCORE.super
    : special === "bomb" ? SCORE.bomb
    : SCORE.rocket;
  const origin = board.cells[k];
  // Спрайт самой спецфишки должен исчезнуть вместе с остальными: clearCell для
  // её клетки уже ничего не найдёт (ниже cells[k] обнуляется), поэтому событие
  // чистки эмитим явно — иначе детонировавшая фишка не анимирует исчезновение.
  const originKind = origin?.kind ?? null;
  if (originKind) {
    state.events.push({ t: "clear", cells: [{ pos, kind: originKind, special: null }], cascade: state.cascade });
    // Фишка под спецфишкой — такая же собранная фишка: без этой строки цель
    // «собрать N» недосчитывалась по одной на каждый взрыв.
    bumpObjective(state, (o) => o.type === "collect" && o.kind === originKind);
  }
  board.cells[k] = null;
  state.events.push({ t: "specialFire", pos, special, affected: blast, cascade: state.cascade });
  addScore(state, pos, bonus);
  for (const target of blast) clearCell(state, target, true, queue);
}

function neighbours(board: Board, pos: Pos): Pos[] {
  const out: Pos[] = [];
  for (const d of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
    const p = { r: pos.r + d[0], c: pos.c + d[1] };
    if (inBounds(board, p.r, p.c)) out.push(p);
  }
  return out;
}

interface ResolveOutcome {
  cleared: number;
  created: SpecialKind[];
}

/**
 * Один виток каскада: совпадения → очистка → смежный урон блокерам → цепные взрывы
 * → рождение спецфишек. Якорь группы исключается из очистки, чтобы на его месте
 * осталась выросшая спецфишка.
 */
function resolveOnce(state: RunState, preferred: readonly Pos[] | null): ResolveOutcome {
  const board = state.board;
  const groups: MatchGroup[] = findMatches(board);
  const created: SpecialKind[] = [];
  if (!groups.length) return { cleared: 0, created };

  const anchors = new Map<number, { special: SpecialKind; group: MatchGroup }>();
  for (const g of groups) {
    const special = shapeForGroup(g);
    if (!special) continue;
    let k = keyOf(board, specialAnchor(g, preferred));
    // Якоря разных групп не имеют права совпадать: пересечение — только общие
    // клетки union-find, поэтому у победившего пересечения якорь гарантированно
    // свой. Если же резервная клетка соседа всё-таки попала в нашу группу, берём
    // другую свободную клетку своей группы, а не перезаписываем занятый якорь.
    if (anchors.has(k)) {
      const alt = g.cells.find((p) => !anchors.has(keyOf(board, p)));
      if (!alt) continue;
      k = keyOf(board, alt);
    }
    anchors.set(k, { special, group: g });
  }

  const toClear = new Set<number>();
  const adjacent = new Set<number>();
  for (const g of groups) {
    for (const p of g.cells) {
      toClear.add(keyOf(board, p));
      for (const n of neighbours(board, p)) {
        const nc = board.cells[keyOf(board, n)];
        if (!nc) continue;
        // Совпадение бьёт по всему, что приковано к клетке: блокерам (кроме слизи,
        // её снимает сама чистка) и по статичным предметам — «собери гриб матчем
        // рядом» иначе было бы невыполнимо.
        if (nc.blocker && nc.blocker.kind !== "slime") adjacent.add(keyOf(board, n));
        else if (nc.item && !ITEMS[nc.item.kind].delivery) adjacent.add(keyOf(board, n));
      }
    }
  }
  for (const anchorKey of anchors.keys()) {
    toClear.delete(anchorKey);
    adjacent.delete(anchorKey);
  }

  const queue: { pos: Pos; cell: Cell }[] = [];
  const seen = new Set<number>();
  let cleared = 0;

  for (const k of toClear) {
    clearCell(state, posOf(board, k), false, queue);
    cleared++;
  }

  while (queue.length) {
    const item = queue.shift()!;
    const cell = board.cells[keyOf(board, item.pos)];
    if (!cell?.special || cell.id !== item.cell.id) continue;
    detonate(state, item.pos, cell.special, cell.kind, queue, seen);
    cleared++;
  }

  for (const k of adjacent) {
    if (toClear.has(k)) continue;
    const cell = board.cells[k];
    if (cell?.blocker) damageBlocker(state, posOf(board, k), false);
    else if (cell?.item && !ITEMS[cell.item.kind].delivery) damageItem(state, posOf(board, k));
  }

  for (const [k, spec] of anchors) {
    let cell = board.cells[k];
    if (!cell) cell = makeCell(board, spec.group.kind);
    board.cells[k] = cell;
    cell.kind = spec.group.kind;
    cell.special = spec.special;
    if (cell.blocker) {
      // Якорь исключён из чистки, поэтому слизь под выросшей спецфишкой уходит
      // здесь — и обязана уйти с зачётом цели и событием. Без этого поле тихо
      // расчищалось: прогресс «собери слизь» отставал, а сцена не показывала удар.
      const hit = posOf(board, k);
      const kind = cell.blocker.kind;
      cell.blocker = null;
      bumpObjective(state, (o) => o.type === "blocker" && o.kind === kind);
      state.events.push({ t: "blocker", pos: hit, kind, layers: 0, destroyed: true });
      addScore(state, hit, SCORE.blocker);
    }
    cell.item = null;
    created.push(spec.special);
    state.events.push({ t: "specialCreated", pos: posOf(board, k), id: cell.id, kind: spec.group.kind, special: spec.special, source: spec.group.cells });
    bumpObjective(state, (o) => o.type === "collect" && o.kind === spec.group.kind);
    cleared++;
  }

  state.events.push({ t: "combo", level: state.cascade });
  return { cleared, created };
}

/**
 * Гравитация по столбцам: всё, что над дырой, падает вниз, новая фишка рождается
 * только на верхнем краю отсека. Границу отсека даёт ЛЮБОЕ статичное препятствие —
 * камень, лёд, замок, цепи, ящик, пузырь и статичный предмет. Раньше границей был
 * только камень, и лёд уезжал вниз вместе с фишкой как обычная плитка.
 *
 * Шахта доставки в этом же цикле рождает предмет вместо фишки: иначе «донести N»
 * требовало отдельного прохода, который переставлял уже упавшие клетки.
 */
function applyGravity(state: RunState): void {
  const board = state.board;
  for (let c = 0; c < board.cols; c++) {
    let bottom = board.rows - 1;
    for (let r = board.rows - 1; r >= 0; r--) {
      const cell = board.cells[idx(board, r, c)];
      if (!cell || !isSolid(cell)) continue;
      settleSegment(state, c, r + 1, bottom);
      bottom = r - 1;
    }
    settleSegment(state, c, 0, bottom);
  }
}

function settleSegment(state: RunState, c: number, top: number, bottom: number): void {
  const board = state.board;
  const kinds = state.level.kinds;
  const rng = state.rng;
  let write = bottom;
  for (let r = bottom; r >= top; r--) {
    const cell = board.cells[idx(board, r, c)];
    if (!cell) continue;
    if (write !== r) {
      board.cells[idx(board, write, c)] = cell;
      board.cells[idx(board, r, c)] = null;
      state.events.push({ t: "fall", from: { r, c }, to: { r: write, c }, id: cell.id });
    }
    write--;
  }
  for (let r = write; r >= top; r--) {
    const k = idx(board, r, c);
    if (board.cells[k]) continue;
    const item = nextDelivery(state, c);
    if (item) {
      const cell = makeItemCell(board, item);
      board.cells[k] = cell;
      state.events.push({ t: "spawn", to: { r, c }, id: cell.id, kind: null, item });
      continue;
    }
    const kind = kinds[Math.floor(rng() * kinds.length)];
    const cell = makeCell(board, kind);
    board.cells[k] = cell;
    state.events.push({ t: "spawn", to: { r, c }, id: cell.id, kind });
  }
}

/**
 * Статичный предмет (гриб, мёд, фонарь) стоит в клетке без фишки и снимается
 * слоем: соседнее совпадение или взрыв снимают один слой. На нуле предмет собран,
 * клетка пустеет — и закрывается сверху, как после обычной чистки.
 */
function damageItem(state: RunState, pos: Pos): void {
  const board = state.board;
  const k = keyOf(board, pos);
  const cell = board.cells[k];
  if (!cell?.item || ITEMS[cell.item.kind].delivery) return;
  const kind = cell.item.kind;
  cell.item.layers -= 1;
  const destroyed = cell.item.layers <= 0;
  state.events.push({ t: "item", pos, id: cell.id, kind, layers: destroyed ? 0 : cell.item.layers, destroyed });
  addScore(state, pos, SCORE.item);
  if (destroyed) {
    bumpObjective(state, (o) => o.type === "item" && o.kind === kind);
    board.cells[k] = null;
  }
}

/** Колонки-шахты доставляемого предмета: берутся из клеток уровня. */
export function deliveryLanes(level: LevelDef): { kind: ItemKind; col: number }[] {
  const out: { kind: ItemKind; col: number }[] = [];
  for (const spec of level.items ?? []) {
    if (!ITEMS[spec.kind].delivery) continue;
    for (const c of new Set(spec.cells.map(([, c]) => c))) out.push({ kind: spec.kind, col: c });
  }
  return out;
}

function itemDeficit(state: RunState, kind: ItemKind): number {
  for (const os of state.objectives) {
    if (os.objective.type === "item" && os.objective.kind === kind) {
      return Math.max(0, objectiveTarget(os.objective) - os.done);
    }
  }
  return 0;
}

function inFlight(state: RunState, kind: ItemKind): number {
  return state.board.cells.reduce((n, c) => (c?.item?.kind === kind ? n + 1 : n), 0);
}

function inLane(state: RunState, c: number, kind: ItemKind): boolean {
  const board = state.board;
  for (let r = 0; r < board.rows; r++) {
    if (board.cells[idx(board, r, c)]?.item?.kind === kind) return true;
  }
  return false;
}

/**
 * Шахта рождает предмет вместо новой фишки, пока цель не закрыта. Держим не больше
 * одного предмета на колонку и не больше остатка цели на поле: иначе «донести 5»
 * превращается в конвейер, а счёт целей перестает сходиться.
 */
function nextDelivery(state: RunState, c: number): ItemKind | null {
  for (const lane of deliveryLanes(state.level)) {
    if (lane.col !== c) continue;
    const deficit = itemDeficit(state, lane.kind);
    if (deficit <= 0) return null;
    if (inLane(state, c, lane.kind)) return null;
    if (inFlight(state, lane.kind) >= deficit) return null;
    return lane.kind;
  }
  return null;
}

/**
 * Стартовая раскладка шахт: гравитация вызывается только после хода, поэтому
 * первый предмет в колонке ставим руками — на верхнюю живую клетку. Вытесненную
 * фишку отдаём событием чистки, иначе сцена оставит её спрайт висеть над предметом.
 */
function topUpDelivery(state: RunState): void {
  const board = state.board;
  for (const lane of deliveryLanes(state.level)) {
    const deficit = itemDeficit(state, lane.kind);
    if (deficit <= 0) continue;
    if (inLane(state, lane.col, lane.kind)) continue;
    if (inFlight(state, lane.kind) >= deficit) continue;
    const r = deliverySpawnRow(state, lane.col);
    if (r < 0) continue;
    const k = idx(board, r, lane.col);
    const displaced = board.cells[k];
    if (displaced?.kind) {
      state.events.push({ t: "clear", cells: [{ pos: { r, c: lane.col }, kind: displaced.kind, special: displaced.special }], cascade: state.cascade });
    }
    const cell = makeItemCell(board, lane.kind);
    board.cells[k] = cell;
    state.events.push({ t: "spawn", to: { r, c: lane.col }, id: cell.id, kind: null, item: lane.kind });
  }
}

/** Верхняя клетка шахты, которую вообще можно занять предметом. */
function deliverySpawnRow(state: RunState, c: number): number {
  const board = state.board;
  for (let r = 0; r < board.rows; r++) {
    const cell = board.cells[idx(board, r, c)];
    // Спецфишку не вытесняем: она стоит дорого и игрок видел её на поле.
    if (cell && !isSolid(cell) && !cell.special && !cell.item) return r;
  }
  return -1;
}

/**
 * Донёсся до нижнего края шахты — засчитан и уходит с поля. Клетка освобождается,
 * гравитация закроет её следующим витком.
 */
function deliverItems(state: RunState): void {
  const board = state.board;
  const exits = deliveryExits(state.level);
  if (!exits.length) return;
  const bottom = board.rows - 1;
  for (const c of exits) {
    const k = idx(board, bottom, c);
    const cell = board.cells[k];
    if (!cell?.item || !ITEMS[cell.item.kind].delivery) continue;
    const kind = cell.item.kind;
    board.cells[k] = null;
    bumpObjective(state, (o) => o.type === "item" && o.kind === kind);
    state.events.push({ t: "delivery", pos: { r: bottom, c }, id: cell.id, kind });
    addScore(state, { r: bottom, c }, SCORE.delivery);
  }
}

/** Слизь расползается на соседнюю клетку каждый ход, если её не вычистили. */
function spreadSlime(state: RunState): void {
  const board = state.board;
  const slimes: Pos[] = [];
  for (let r = 0; r < board.rows; r++) {
    for (let c = 0; c < board.cols; c++) {
      const cell = board.cells[idx(board, r, c)];
      if (cell?.blocker?.kind === "slime") slimes.push({ r, c });
    }
  }
  if (!slimes.length) return;
  const per = state.level.slime?.perMove ?? 1;
  for (let n = 0; n < per; n++) {
    const src = slimes[Math.floor(state.rng() * slimes.length)];
    const targets = neighbours(board, src).filter((p) => {
      const cell = board.cells[idx(board, p.r, p.c)];
      return !!cell && !cell.blocker && !cell.immutable && !cell.special && !cell.item;
    });
    if (!targets.length) continue;
    const t = targets[Math.floor(state.rng() * targets.length)];
    board.cells[idx(board, t.r, t.c)]!.blocker = { kind: "slime", layers: 1 };
    state.events.push({ t: "slimeSpread", pos: t });
  }
}

/**
 * Догоревшая свеча — отработанный фитиль: свеча остаётся на поле заглушкой,
 * пока её не разожгут заново покупкой ходов или не уберёт реплей.
 */
function anyBurntCandle(state: RunState): boolean {
  for (const cell of state.board.cells) {
    const candle = cell?.blocker?.kind === "candle" ? cell.blocker : null;
    if (candle && candle.timer !== undefined && candle.timer <= 0) return true;
  }
  return false;
}

/**
 * Фитиль горит за потраченный ход. Откатанный своп и бустеры сюда не доходят:
 * иначе бесплатные действия тайком съедали бы запас на свече.
 */
function burnCandles(state: RunState): void {
  const board = state.board;
  for (let r = 0; r < board.rows; r++) {
    for (let c = 0; c < board.cols; c++) {
      const cell = board.cells[idx(board, r, c)];
      const candle = cell?.blocker?.kind === "candle" ? cell.blocker : null;
      if (!candle || candle.timer === undefined) continue;
      candle.timer -= 1;
      state.events.push({ t: "candleTick", pos: { r, c }, timer: Math.max(0, candle.timer) });
    }
  }
}

/** Дожимает ход: гравитация → доставка → каскады → слизь → фитиль → тупик → победа/поражение. */
function finishMove(state: RunState, preferred: readonly Pos[] | null, spent = true): void {
  for (let guard = 0; guard < 30; guard++) {
    applyGravity(state);
    deliverItems(state);
    state.cascade += 1;
    const outcome = resolveOnce(state, guard === 0 ? preferred : null);
    if (!outcome.cleared) break;
  }
  applyGravity(state);
  deliverItems(state);
  topUpDelivery(state);
  spreadSlime(state);
  if (spent) burnCandles(state);
  if (!findHint(state.board)) reshuffleAnnounced(state);
  settle(state);
}

/**
 * Тупик наружу отдаётся событием: перестановка молча переписывает `cell.kind`,
 * и сцена узнавала о ней только финальной сверкой после хода — на хвосте каскада
 * часть фишек меняла цвет без всякой причины на глазах у игрока.
 */
function reshuffleAnnounced(state: RunState): void {
  const before = state.board.cells.map((c) => c?.kind ?? null);
  reshuffle(state);
  const cells: Pos[] = [];
  state.board.cells.forEach((c, i) => {
    if ((c?.kind ?? null) !== before[i]) cells.push(posOf(state.board, i));
  });
  if (cells.length) state.events.push({ t: "shuffle", cells });
}

export function objectivesDone(state: RunState): boolean {
  return state.objectives.every((os) =>
    os.objective.type === "score" ? state.score >= os.objective.target : os.done >= objectiveTarget(os.objective),
  );
}

/** Бюджет на оценку: [минимум, порог двух звёзд, порог трёх]. На уровнях «на время» бюджет — секунды. */
export function starThresholds(level: LevelDef): [number, number, number] {
  if (level.timeSec !== undefined) {
    const two = level.stars?.two ?? Math.round(level.timeSec * TIME_STAR_TWO_MULT);
    return [0, two, level.stars?.three ?? Math.round(level.timeSec * TIME_STAR_THREE_MULT)];
  }
  const two = level.stars?.two ?? Math.round(level.moves * STAR_TWO_MULT);
  return [0, two, level.stars?.three ?? Math.round(level.moves * STAR_THREE_MULT)];
}

/**
 * Звёзды — за экономию ходов, как обещает плашка уровня («★★ если ≤ 80 % бюджета»).
 * Раньше эти же числа сравнивались со счётом: порог в 24 очка против реальных
 * двадцати тысяч означал, что три звезды получал любой победитель, а сундуки
 * карты открывались сами собой. На уровнях «на время» та же логика считает
 * потраченные секунды.
 */
function finalizeStars(state: RunState): number {
  const [, two, three] = starThresholds(state.level);
  const spent = state.level.timeSec !== undefined
    ? state.level.timeSec - Math.round((state.timeLeftMs ?? 0) / 1000)
    : state.level.moves - state.movesLeft;
  if (spent <= three) return 3;
  if (spent <= two) return 2;
  return 1;
}

function settle(state: RunState): void {
  if (state.status !== "playing") return;
  if (objectivesDone(state)) {
    state.status = "won";
    state.stars = finalizeStars(state);
    state.events.push({ t: "win" });
    return;
  }
  // Сгоревшая свеча стоит уровня даже при полном запасе ходов — и любая из них:
  // «дожимай цель, пока фитиль не кончился» иначе превращается в свободную игру.
  const by: LoseReason | null = anyBurntCandle(state)
    ? "candle"
    : (state.timeLeftMs ?? Number.POSITIVE_INFINITY) <= 0
      ? "time"
      : state.movesLeft <= 0
        ? "moves"
        : null;
  if (!by) return;
  state.status = "lost";
  state.lostBy = by;
  state.stars = 0;
  state.events.push({ t: "lose", reason: by });
}

/**
 * Меняет клетки местами. Слизь принадлежит позиции, а не фишке: уехать вместе с
 * плиткой она не имеет права, иначе по полю ходили бы пятна.
 */
function exchange(state: RunState, ia: number, ib: number): void {
  const cells = state.board.cells;
  const ca = cells[ia];
  const cb = cells[ib];
  const slimeA = ca?.blocker?.kind === "slime" ? ca.blocker : null;
  const slimeB = cb?.blocker?.kind === "slime" ? cb.blocker : null;
  if (ca && slimeA) ca.blocker = null;
  if (cb && slimeB) cb.blocker = null;
  cells[ia] = cb;
  cells[ib] = ca;
  if (cb && slimeA) cb.blocker = slimeA;
  if (ca && slimeB) ca.blocker = slimeB;
}

/**
 * Ход игрока. Возвращает false, если своп не дал совпадения — тогда обмен
 * откатывается и ход не тратится.
 */
export function swap(state: RunState, a: Pos, b: Pos): boolean {
  if (state.status !== "playing") return false;
  const board = state.board;
  if (!inBounds(board, a.r, a.c) || !inBounds(board, b.r, b.c)) return false;
  if (Math.abs(a.r - b.r) + Math.abs(a.c - b.c) !== 1) return false;

  const ia = keyOf(board, a);
  const ib = keyOf(board, b);
  const ca = board.cells[ia];
  const cb = board.cells[ib];
  if (!ca || !cb || !canSwapCells(ca, cb, a, b)) {
    state.events.push({ t: "invalidSwap", a, b });
    return false;
  }

  const combo = comboOf(board, a, b, state.rng);
  exchange(state, ia, ib);
  state.events.push({ t: "swap", a, b });
  state.movesLeft -= 1;
  state.cascade = 0;
  // Куда фишка приехала — там спецфишка и обязана вырасти: игрок смотрит на свою
  // руку, а не на середину линии.
  const moved: Pos[] = [b, a];
  const deliveryMove = isDeliveryItem(ca) || isDeliveryItem(cb);

  if (combo) {
    applyCombo(state, a, b, combo);
    finishMove(state, moved);
    return true;
  }

  const prismCell = ca.special === "prism" || ca.special === "star" ? ca : cb.special === "prism" || cb.special === "star" ? cb : null;
  if (prismCell) {
    const atPos = prismCell === ca ? b : a;
    const other = prismCell === ca ? cb : ca;
    const queue: { pos: Pos; cell: Cell }[] = [];
    const seen = new Set<number>();
    detonate(state, atPos, prismCell.special!, prismTarget(other), queue, seen);
    drainDetonations(state, queue, seen);
    finishMove(state, moved);
    return true;
  }

  const first = resolveOnce(state, moved);
  if (!first.cleared) {
    // Спецфишка, свапнутая с обычной, срабатывает на своей новой клетке: в
    // жанре это стандартный способ запуска. Раньше ракета/бомба/супер просто
    // откатывали своп, и игрок не мог понять, как их активировать.
    const fired = ca.special ? { pos: b, cell: ca } : cb.special ? { pos: a, cell: cb } : null;
    if (fired && fired.cell.special) {
      const queue: { pos: Pos; cell: Cell }[] = [];
      const seen = new Set<number>();
      detonate(state, fired.pos, fired.cell.special, fired.cell.kind, queue, seen);
      drainDetonations(state, queue, seen);
      finishMove(state, moved);
      return true;
    }
    if (deliveryMove) {
      // Сдвинутый по шахте предмет — самостоятельный ход: совпадения он не даёт
      // и откатываться не должен, иначе цель «донести» была бы недостижима.
      finishMove(state, moved);
      return true;
    }
    // Откат — тот же обмен: он возвращает и клетки, и слизь на их позиции.
    exchange(state, ia, ib);
    state.events.push({ t: "swapBack", a, b });
    state.movesLeft += 1;
    state.cascade = 0;
    return false;
  }
  finishMove(state, moved);
  return true;
}

/** Общий результат пары спецфишек: обе срабатывают, но сносят ровно зону комбо. */
function applyCombo(state: RunState, a: Pos, b: Pos, combo: ComboResult): void {
  const board = state.board;
  const queue: { pos: Pos; cell: Cell }[] = [];
  const seen = new Set<number>();
  for (const p of [a, b]) {
    const cell = board.cells[keyOf(board, p)];
    if (!cell?.special) continue;
    // Клетку обнуляет detonate: если сделать это заранее, она теряет kind, и
    // детонировавшая фишка не получает clear — спрайт остаётся на поле, а
    // влёт сверху приземляется ей в клетку.
    detonate(state, p, cell.special, cell.kind, queue, seen, combo.cells);
  }
  drainDetonations(state, queue, seen);
  state.events.push({ t: "combo", level: combo.level });
}

/** Цепочка: спецфишки, попавшие в зону взрыва, взрываются следом. */
function drainDetonations(state: RunState, queue: { pos: Pos; cell: Cell }[], seen: Set<number>): void {
  const board = state.board;
  while (queue.length) {
    const item = queue.shift()!;
    const cell = board.cells[keyOf(board, item.pos)];
    if (!cell?.special || cell.id !== item.cell.id) continue;
    detonate(state, item.pos, cell.special, cell.kind, queue, seen);
  }
}

export function useBooster(state: RunState, kind: BoosterKind, pos: Pos, second?: Pos): boolean {
  if (state.status !== "playing") return false;
  const board = state.board;

  if (kind === "moves") {
    giveMoves(state, 5);
    state.events.push({ t: "booster", kind, pos });
    return true;
  }
  if (kind === "shuffle") {
    reshuffle(state);
    state.events.push({ t: "booster", kind, pos });
    return true;
  }
  if (kind === "swap" && second) {
    const ia = keyOf(board, pos);
    const ib = keyOf(board, second);
    const ca = board.cells[ia];
    const cb = board.cells[ib];
    // Те же правила, что и у обычного свопа: бустер не переносит блокеры и не
    // выволакивает доставляемый предмет из его шахты.
    if (!ca || !cb || !canSwapCells(ca, cb, pos, second)) return false;
    const combo = comboOf(board, pos, second, state.rng);
    exchange(state, ia, ib);
    state.events.push({ t: "swap", a: pos, b: second });
    state.events.push({ t: "booster", kind, pos });
    state.cascade = 0;
    if (combo) {
      // Две спецфишки бустер обязан скрещивать так же, как обычный своп.
      applyCombo(state, pos, second, combo);
      finishMove(state, [second, pos], false);
      return true;
    }
    const fired = ca.special ? { pos: second, cell: ca } : cb.special ? { pos, cell: cb } : null;
    if (fired && fired.cell.special && !findMatches(board).length) {
      const queue: { pos: Pos; cell: Cell }[] = [];
      const seen = new Set<number>();
      detonate(state, fired.pos, fired.cell.special, fired.cell.kind, queue, seen);
      drainDetonations(state, queue, seen);
      finishMove(state, [second, pos]);
      return true;
    }
    if (findMatches(board).length) finishMove(state, [second, pos], false);
    return true;
  }
  if (kind === "hammer") {
    const k = keyOf(board, pos);
    const cell = board.cells[k];
    if (!cell || cell.immutable) return false;
    // Доставляемый предмет молотком не уничтожается: его задача дойти до выхода,
    // а не исчезнуть за один тап. Бустер на такой клетке просто не тратится.
    if (isDeliveryItem(cell)) return false;
    state.cascade = 1;
    state.events.push({ t: "booster", kind, pos });
    const queue: { pos: Pos; cell: Cell }[] = [];
    if (cell.blocker) {
      // Блокер держит удар: молоток снимает слой, фишка под ним остаётся.
      damageBlocker(state, pos, true);
    } else if (cell.item) {
      damageItem(state, pos);
    } else if (cell.special) {
      queue.push({ pos, cell });
    } else {
      board.cells[k] = null;
      state.events.push({ t: "clear", cells: [{ pos, kind: cell.kind, special: null }], cascade: state.cascade });
      bumpObjective(state, (o) => o.type === "collect" && o.kind === cell.kind);
      addScore(state, pos, SCORE.tile);
    }
    drainDetonations(state, queue, new Set<number>());
    finishMove(state, null, false);
    return true;
  }
  return false;
}

/** Плюснуть ходов, не поднимая забег: овертайм в 5 ходов бустером. */
export function giveMoves(state: RunState, n: number): void {
  state.movesLeft += n;
}

/**
 * Тик реального времени для уровня «на время». Сцена вызывает его, пока поле
 * свободно (во время анимаций каскадов часы стоят — так честнее игрока).
 * Когда время вышло, settle сам переведёт забег в «lost» с причиной «time».
 */
export function tickTime(state: RunState, dtMs: number): void {
  if (state.level.timeSec === undefined || state.status !== "playing") return;
  state.timeLeftMs = Math.max(0, (state.timeLeftMs ?? 0) - dtMs);
  if (state.timeLeftMs <= 0) settle(state);
}

/** Плюснуть время: овертайм на уровнях «на время» и продолжение проигранного забега. */
export function addTime(state: RunState, ms: number): void {
  if (state.level.timeSec === undefined) return;
  state.timeLeftMs = (state.timeLeftMs ?? 0) + ms;
  if (state.status === "lost" && state.lostBy === "time") {
    state.status = "playing";
    state.lostBy = undefined;
    state.stars = 0;
  }
}

const FINALE_POOL: SpecialKind[] = ["rocketH", "rocketV", "bomb", "prism"];

/**
 * Финальный залп: победный остаток бюджета превращается в случайные спецфишки,
 * которые взрываются цепью без единого матча — очки за них доначисляются уже
 * после победы. Ходы тратятся один к одному; на уровнях «на время» одна фишка
 * приходится на каждые FINALE_SEC_PER_SPECIAL остаточных секунд.
 */
export function finaleBlast(state: RunState): number {
  if (state.status !== "won" || state.finaleDone) return 0;
  state.finaleDone = true;
  const budget = state.level.timeSec !== undefined
    ? Math.floor((state.timeLeftMs ?? 0) / 1000 / FINALE_SEC_PER_SPECIAL)
    : Math.floor(state.movesLeft);
  if (budget <= 0) return 0;
  const board = state.board;
  const candidates: number[] = [];
  for (let i = 0; i < board.cells.length; i++) {
    const cell = board.cells[i];
    if (cell && cell.kind && !cell.special && !cell.item && !cell.blocker && !cell.immutable && isSwappable(cell)) candidates.push(i);
  }
  if (!candidates.length) return 0;
  const n = Math.min(budget, FINALE_MAX_SPECIALS, candidates.length);
  const queue: { pos: Pos; cell: Cell }[] = [];
  const seen = new Set<number>();
  for (const k of shuffled(state.rng, candidates).slice(0, n)) {
    const cell = board.cells[k]!;
    const pos = posOf(board, k);
    const special = FINALE_POOL[Math.floor(state.rng() * FINALE_POOL.length)];
    cell.special = special;
    state.events.push({ t: "specialCreated", pos, id: cell.id, kind: cell.kind!, special, source: [pos] });
    queue.push({ pos, cell });
  }
  drainDetonations(state, queue, seen);
  applyGravity(state);
  return n;
}

/**
 * Продолжение проигранного забега за n ходов. Сгоревшую свечу приходится
 * зажечь заново — с нулевым фитилём купленные ходы не дали бы ни одного хода.
 * Тот же вызов играет при восстановлении снимка: лог ввода обязан вернуть забег
 * в игру, а не в состояние «проигран».
 */
export function continueRun(state: RunState, n: number): void {
  state.movesLeft += n;
  for (const cell of state.board.cells) {
    const candle = cell?.blocker?.kind === "candle" ? cell.blocker : null;
    if (candle && candle.timer !== undefined && candle.timer <= 0) candle.timer = Math.max(n, DEFAULT_CANDLE_BURN);
  }
  if (state.status === "lost") {
    state.status = "playing";
    state.lostBy = undefined;
    state.stars = 0;
  }
}

/** Подсказка: первый найденный ход. Сцена показывает её после 6 секунд бездействия. */
export function hint(state: RunState): [Pos, Pos] | null {
  return findHint(state.board);
}

export function cellFor(state: RunState, pos: Pos): Cell | null {
  return at(state.board, pos.r, pos.c);
}
