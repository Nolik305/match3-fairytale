import {
  at,
  createBoard,
  findMatches,
  findHint,
  idx,
  inBounds,
  isSolid,
  isSwappable,
  makeCell,
  type MatchGroup,
} from "./board";
import { BLOCKERS_NEED_BLAST, SCORE, STAR_THREE_MULT, STAR_TWO_MULT, cascadeMultiplier } from "./constants";
import { mulberry32, shuffled } from "./rng";
import { blastOf, comboOf, prismTarget, shapeForGroup, specialAnchor, type ComboResult } from "./specials";
import type {
  Board,
  BoosterKind,
  Cell,
  LevelDef,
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
  const state: RunState = {
    level,
    board: createBoard(level, rng),
    movesLeft: level.moves,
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
  // Ингредиенты заводим сразу: игрок с первого кадра видит, что ему спускать.
  topUpIngredients(state);
  return state;
}

function placePreSpecial(state: RunState, special: SpecialKind): void {
  const board = state.board;
  const candidates: number[] = [];
  for (let i = 0; i < board.cells.length; i++) if (isSwappable(board.cells[i])) candidates.push(i);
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
  for (const cell of state.board.cells) if (isSwappable(cell) && !cell.ingredient) free.push(cell);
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
    return { label: "Спустить вниз", done: os.done, target, texture: "tile_apple", finished };
  });
}

/**
 * Снимает слой блокера. Возвращает true, только если клетка полностью освободилась
 * (это ящик или цепи — под ними нет фишки). Лёд и замок «съедают» ход: фишка под
 * ними выживает, чтобы игрок бил их несколько раз.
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
    if (kind === "crate" || kind === "chains") {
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
  if (!cell || cell.immutable || cell.ingredient) return;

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
        if (nc?.blocker && nc.blocker.kind !== "slime") adjacent.add(keyOf(board, n));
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
  }

  for (const [k, spec] of anchors) {
    let cell = board.cells[k];
    if (!cell) cell = makeCell(board, spec.group.kind);
    board.cells[k] = cell;
    cell.kind = spec.group.kind;
    cell.special = spec.special;
    cell.blocker = null;
    cell.ingredient = false;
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
 * только на верхнем краю столбца. Делят столбец на отсеки лишь твёрдые клетки
 * (камень и immutable) — они действительно стоят на месте. Ящик и цепи раньше
 * тоже были полом: дыра под разбитым ящиком заполнялась новой фишкой на месте,
 * то есть «генерировалась», а не заполнялась сверху.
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
    const kind = kinds[Math.floor(rng() * kinds.length)];
    const cell = makeCell(board, kind);
    board.cells[k] = cell;
    state.events.push({ t: "spawn", to: { r, c }, id: cell.id, kind });
  }
}

/**
 * Ингредиенты засчитываются, когда долезли до нижнего ряда. Пока цель не
 * закрыта, на верхней строке держим запас светящихся фишек — иначе уровень
 * «донести 5» из двух стартовых клеток был бы недостижим.
 */
function ingredientObjective(state: RunState): ObjectiveState | undefined {
  return state.objectives.find((o) => o.objective.type === "ingredient");
}

function deliverIngredient(state: RunState, pos: Pos): void {
  const board = state.board;
  const cell = board.cells[keyOf(board, pos)];
  if (!cell) return;
  board.cells[keyOf(board, pos)] = null;
  bumpObjective(state, (o) => o.type === "ingredient");
  state.events.push({ t: "clear", cells: [{ pos, kind: cell.kind, special: null }], cascade: state.cascade });
  addScore(state, pos, SCORE.ingredient);
}

function checkIngredients(state: RunState): void {
  const board = state.board;
  const bottom = board.rows - 1;
  for (let c = 0; c < board.cols; c++) {
    const cell = board.cells[idx(board, bottom, c)];
    if (cell?.ingredient && cell.kind && !cell.blocker) deliverIngredient(state, { r: bottom, c });
  }
  topUpIngredients(state);
}

function topUpIngredients(state: RunState): void {
  const os = ingredientObjective(state);
  if (!os) return;
  const board = state.board;
  const lanes = state.level.ingredientCells?.map(([, c]) => c) ?? [Math.floor(board.cols / 2)];
  const want = Math.min(lanes.length, objectiveTarget(os.objective) - os.done);
  let inFlight = board.cells.filter((c) => c?.ingredient).length;
  for (const c of lanes) {
    if (inFlight >= want) break;
    // Верх шахты может быть занят льдом или пузырём: фишка садится на первую
    // свободную клетку колонки, иначе уровень молча остался бы без ингредиента.
    const spot = findSpawnRow(state, c);
    if (spot < 0) continue;
    const occupant = board.cells[idx(board, spot, c)]!;
    occupant.ingredient = true;
    inFlight++;
    state.events.push({ t: "spawn", to: { r: spot, c }, id: occupant.id, kind: occupant.kind! });
  }
}

function findSpawnRow(state: RunState, c: number): number {
  const board = state.board;
  for (let r = 0; r < board.rows; r++) {
    const cell = board.cells[idx(board, r, c)];
    // Спецфишку в шахту не берём: раньше она молча становилась «носителем»
    // ингредиента и пропадала без взрыва и без события — спецфишка исчезала
    // с поля бесследно.
    if (cell && !cell.immutable && !cell.blocker && !cell.ingredient && !cell.special) return r;
  }
  return -1;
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
      return !!cell && !cell.blocker && !cell.immutable && !cell.special && !cell.ingredient;
    });
    if (!targets.length) continue;
    const t = targets[Math.floor(state.rng() * targets.length)];
    board.cells[idx(board, t.r, t.c)]!.blocker = { kind: "slime", layers: 1 };
    state.events.push({ t: "slimeSpread", pos: t });
  }
}

/** Дожимает ход: гравитация → каскады → слизь → тупик → победа/поражение. */
function finishMove(state: RunState, preferred: readonly Pos[] | null): void {
  for (let guard = 0; guard < 30; guard++) {
    applyGravity(state);
    checkIngredients(state);
    state.cascade += 1;
    const outcome = resolveOnce(state, guard === 0 ? preferred : null);
    if (!outcome.cleared) break;
  }
  applyGravity(state);
  checkIngredients(state);
  spreadSlime(state);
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

/** Бюджет ходов на оценку: [минимум, порог двух звёзд, порог трёх]. */
export function starThresholds(level: LevelDef): [number, number, number] {
  const two = level.stars?.two ?? Math.round(level.moves * STAR_TWO_MULT);
  return [0, two, level.stars?.three ?? Math.round(level.moves * STAR_THREE_MULT)];
}

/**
 * Звёзды — за экономию ходов, как обещает плашка уровня («★★ если ≤ 80 % бюджета»).
 * Раньше эти же числа сравнивались со счётом: порог в 24 очка против реальных
 * двадцати тысяч означал, что три звезды получал любой победитель, а сундуки
 * карты открывались сами собой.
 */
function finalizeStars(state: RunState): number {
  const [, two, three] = starThresholds(state.level);
  const spent = state.level.moves - state.movesLeft;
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
  } else if (state.movesLeft <= 0) {
    state.status = "lost";
    state.stars = 0;
    state.events.push({ t: "lose" });
  }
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
  if (!isSwappable(ca) || !isSwappable(cb)) {
    state.events.push({ t: "invalidSwap", a, b });
    return false;
  }

  const combo = comboOf(board, a, b, state.rng);
  board.cells[ia] = cb;
  board.cells[ib] = ca;
  state.events.push({ t: "swap", a, b });
  state.movesLeft -= 1;
  state.cascade = 0;
  // Куда фишка приехала — там спецфишка и обязана вырасти: игрок смотрит на свою
  // руку, а не на середину линии.
  const moved: Pos[] = [b, a];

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
    board.cells[ia] = ca;
    board.cells[ib] = cb;
    state.events.push({ t: "swapBack", a, b });
    state.movesLeft += 1;
    state.cascade = 0;
    return false;
  }
  finishMove(state, moved);
  return true;
}

/** Общий effect пары спецфишек: обе срабатывают, но сносят ровно зону комбо. */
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

/** Цепочка: спецфишки, попавшие в зону взрыва, detonируют следом. */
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
    state.movesLeft += 5;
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
    // isSwappable, а не «не immutable»: иначе бустер переносил ящики и цепи на
    // соседнюю клетку вместе с блокером.
    if (!isSwappable(ca) || !isSwappable(cb)) return false;
    const combo = comboOf(board, pos, second, state.rng);
    board.cells[ia] = cb;
    board.cells[ib] = ca;
    state.events.push({ t: "swap", a: pos, b: second });
    state.events.push({ t: "booster", kind, pos });
    state.cascade = 0;
    if (combo) {
      // Две спецфишки бустер обязан скрещивать так же, как обычный своп.
      applyCombo(state, pos, second, combo);
      finishMove(state, [second, pos]);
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
    if (findMatches(board).length) finishMove(state, [second, pos]);
    return true;
  }
  if (kind === "hammer") {
    const k = keyOf(board, pos);
    const cell = board.cells[k];
    if (!cell || cell.immutable) return false;
    state.cascade = 1;
    state.events.push({ t: "booster", kind, pos });
    const queue: { pos: Pos; cell: Cell }[] = [];
    if (cell.blocker) {
      // Блокер держит удар: молоток снимает слой, фишка под ним остаётся.
      damageBlocker(state, pos, true);
    } else if (cell.ingredient) {
      deliverIngredient(state, pos);
    } else if (cell.special) {
      queue.push({ pos, cell });
    } else {
      board.cells[k] = null;
      state.events.push({ t: "clear", cells: [{ pos, kind: cell.kind, special: null }], cascade: state.cascade });
      bumpObjective(state, (o) => o.type === "collect" && o.kind === cell.kind);
      addScore(state, pos, SCORE.tile);
    }
    drainDetonations(state, queue, new Set<number>());
    finishMove(state, null);
    return true;
  }
  return false;
}

/** Подсказка: первый найденный ход. Сцена показывает её после 6 секунд бездействия. */
export function hint(state: RunState): [Pos, Pos] | null {
  return findHint(state.board);
}

export function cellFor(state: RunState, pos: Pos): Cell | null {
  return at(state.board, pos.r, pos.c);
}
