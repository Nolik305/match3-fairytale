import { BLOCKERS_NO_TILE, DEFAULT_CANDLE_BURN, ITEMS } from "./constants";
import type { Blocker, BlockerKind, Board, Cell, ItemKind, LevelDef, Pos, TileKind } from "./types";
import type { Rng } from "./rng";

export function idx(board: Board, r: number, c: number): number {
  return r * board.cols + c;
}

export function at(board: Board, r: number, c: number): Cell | null {
  if (!inBounds(board, r, c)) return null;
  return board.cells[idx(board, r, c)];
}

export function inBounds(board: Board, r: number, c: number): boolean {
  return Number.isInteger(r) && Number.isInteger(c) && r >= 0 && c >= 0 && r < board.rows && c < board.cols;
}

/**
 * Статичная клетка — то, что не едет под гравитацией и делит колонку на отсеки:
 * камень, лёд, замок, цепи, ящик, пузырь, слизь и статичный предмет. Раньше границей
 * отсека был только камень, поэтому лёд с фишкой внутри уезжал вниз как обычная
 * плитка: препятствие в этом поле живёт на своём месте, пока его не разбили.
 */
export function isSolid(cell: Cell | null): boolean {
  return !!cell && (cell.immutable || !!cell.blocker || (!!cell.item && !ITEMS[cell.item.kind].delivery));
}

/** Колонки, через которые доставляемые предметы уходят с поля. */
export function deliveryExits(level: LevelDef): number[] {
  return level.exits ?? [...new Set((level.items ?? []).filter((s) => ITEMS[s.kind].delivery).flatMap((s) => s.cells.map(([, c]) => c)))];
}

/**
 * Живая клетка: фишку на ней можно двигать и ставить в линию.
 *
 * Лёд и замок замораживают фишку наравне с камнем: её нельзя повернуть и нельзя
 * свести в линию — снимаются только совпадением по соседству (или взрывом). Оставь
 * её здесь свободной, и «решётка изо льда» превращается в поле, где половина фишек
 * крутится как ни в чём не бывало. Слизь — исключение: она пачкает клетку, но не
 * держит фишку, и при свопе остаётся на месте (см. swap в движке).
 */
export function isFreeCell(cell: Cell | null): cell is Cell {
  if (!cell || !cell.kind || cell.immutable || cell.item) return false;
  const b = cell.blocker?.kind;
  return b === undefined || b === "slime";
}

/** Участвует ли фишка в совпадениях по цвету прямо сейчас. */
export function isMatchable(cell: Cell | null): cell is Cell {
  if (!isFreeCell(cell)) return false;
  return cell.special !== "prism" && cell.special !== "star";
}

/**
 * Можно ли брать клетку в своп руками игрока. Призма и звезда не совпадают по
 * цвету, но именно свопом их и запускают, поэтому они сюда входят. Доставляемый
 * предмет — тоже: его спускают по шахте именно свапом, а не ожиданием каскада.
 */
export function isSwappable(cell: Cell | null): cell is Cell {
  if (!cell || cell.immutable) return false;
  if (cell.item) return ITEMS[cell.item.kind].delivery;
  if (!cell.kind) return false;
  const b = cell.blocker?.kind;
  return b === undefined || b === "slime";
}

/** Доставляемый предмет: жёлудь/яйцо, которых спускают шахтой до нижнего края. */
export function isDeliveryItem(cell: Cell | null): cell is Cell & { item: NonNullable<Cell["item"]> } {
  return !!cell?.item && ITEMS[cell.item.kind].delivery;
}

/**
 * Правила хода руками. Доставляемый предмет едет только по своей шахте —
 * вертикально, вниз и только по чистым клеткам: вбок ингредиент не сдвигают, а в
 * клетку со льдом или замком он входит навсегда — предмет не совпадает и блокер с
 * него уже никто не снимет. Вверх груз тоже не пускаем: подсказка иначе гоняла бы
 * предмет туда-сюда, тратя ходы и не приближая цель.
 */
export function canSwapCells(ca: Cell | null, cb: Cell | null, a: Pos, b: Pos): boolean {
  if (!isSwappable(ca) || !isSwappable(cb)) return false;
  if (isDeliveryItem(ca) || isDeliveryItem(cb)) {
    if (a.c !== b.c || ca!.blocker || cb!.blocker) return false;
    if (isDeliveryItem(ca) && b.r <= a.r) return false;
    if (isDeliveryItem(cb) && a.r <= b.r) return false;
  }
  return true;
}

export function defaultLayers(kind: string): number {
  switch (kind) {
    case "lock": return 2;
    case "ice": return 2;
    case "crate": return 2;
    default: return 1;
  }
}

export function makeCell(board: Board, kind: TileKind | null): Cell {
  return { id: board.nextId++, kind, special: null, blocker: null, immutable: false, item: null };
}

/** Клетка-предмет: своей фишки у неё нет — предмет занимает клетку целиком. */
export function makeItemCell(board: Board, kind: ItemKind, layers?: number): Cell {
  return {
    id: board.nextId++,
    kind: null,
    special: null,
    blocker: null,
    immutable: false,
    item: { kind, layers: layers ?? ITEMS[kind].layers },
  };
}

/** Ставит фишку, не создавая готовую линию из трёх и квадрат 2×2. */
function fillCell(board: Board, r: number, c: number, kinds: TileKind[], rng: Rng): Cell {
  const banned = new Set<TileKind>();
  const left1 = at(board, r, c - 1);
  const left2 = at(board, r, c - 2);
  if (left1?.kind && left1.kind === left2?.kind) banned.add(left1.kind);
  const up1 = at(board, r - 1, c);
  const up2 = at(board, r - 2, c);
  if (up1?.kind && up1.kind === up2?.kind) banned.add(up1.kind);
  const upLeft = at(board, r - 1, c - 1);
  if (left1?.kind && left1.kind === up1?.kind && left1.kind === upLeft?.kind) banned.add(left1.kind);
  const pool = kinds.filter((k) => !banned.has(k));
  const source = pool.length ? pool : kinds;
  const cell = makeCell(board, source[Math.floor(rng() * source.length)]);
  board.cells[idx(board, r, c)] = cell;
  return cell;
}

/**
 * Размечает статичные предметы уровня. Доставляемые (жёлудь, яйцо) здесь не
 * ставятся: их шахты наполняет движок, иначе стартовая раскладка «съела» бы
 * половину цели до первого хода. Фишки под предметом нет — он занимает клетку
 * сам, как блокер.
 */
function placeItems(board: Board, level: LevelDef): void {
  for (const spec of level.items ?? []) {
    if (ITEMS[spec.kind].delivery) continue;
    for (const [r, c] of spec.cells) {
      if (!inBounds(board, r, c)) continue;
      const cell = board.cells[idx(board, r, c)];
      if (!cell || cell.blocker) continue;
      cell.kind = null;
      cell.special = null;
      cell.item = { kind: spec.kind, layers: spec.layers ?? ITEMS[spec.kind].layers };
    }
  }
}

/**
 * Свеча — блокер без фишки, но с фитилём: таймер живёт на клетке и переживает
 * гравитацию (клетка-то статичная). У остальных видов таймера нет.
 */
function makeBlocker(kind: BlockerKind, layers: number, timer?: number): Blocker {
  const burn = kind === "candle" ? timer ?? DEFAULT_CANDLE_BURN : undefined;
  return burn === undefined ? { kind, layers } : { kind, layers, timer: burn };
}

export function createBoard(level: LevelDef, rng: Rng): Board {
  const board: Board = {
    rows: level.rows,
    cols: level.cols,
    cells: new Array(level.rows * level.cols).fill(null),
    nextId: 1,
  };

  const solidSet = new Set<number>();
  for (const spec of level.blockers ?? []) {
    for (const [r, c] of spec.cells) {
      if (!inBounds(board, r, c)) continue;
      if (BLOCKERS_NO_TILE.includes(spec.kind)) solidSet.add(idx(board, r, c));
    }
  }

  for (let r = 0; r < board.rows; r++) {
    for (let c = 0; c < board.cols; c++) {
      const i = idx(board, r, c);
      if (solidSet.has(i)) continue;
      fillCell(board, r, c, level.kinds, rng);
    }
  }

  for (const spec of level.blockers ?? []) {
    const layers = spec.layers ?? defaultLayers(spec.kind);
    for (const [r, c] of spec.cells) {
      if (!inBounds(board, r, c)) continue;
      const i = idx(board, r, c);
      if (BLOCKERS_NO_TILE.includes(spec.kind)) {
        board.cells[i] = {
          id: board.nextId++,
          kind: null,
          special: null,
          blocker: makeBlocker(spec.kind, layers, spec.timer),
          immutable: spec.kind === "stone",
          item: null,
        };
      } else {
        const cell = board.cells[i] ?? fillCell(board, r, c, level.kinds, rng);
        cell.blocker = { kind: spec.kind, layers };
      }
    }
  }

  placeItems(board, level);

  return board;
}

export interface MatchGroup {
  cells: Pos[];
  kind: TileKind;
  maxH: number;
  maxV: number;
  /** Внутри группы есть заполненный квадрат 2x2. */
  square: boolean;
  /** Горизонталь и вертикаль пересеклись — это угол L или крест T. */
  cross: boolean;
  /** Группа накрывает сплошной блок 3x3. */
  block3: boolean;
}

function findRuns(board: Board, horizontal: boolean): { cells: Pos[]; len: number }[] {
  const runs: { cells: Pos[]; len: number }[] = [];
  const outer = horizontal ? board.rows : board.cols;
  const inner = horizontal ? board.cols : board.rows;
  for (let o = 0; o < outer; o++) {
    let run: Pos[] = [];
    let runKind: TileKind | null = null;
    for (let i = 0; i < inner; i++) {
      const pos = horizontal ? { r: o, c: i } : { r: i, c: o };
      const cell = at(board, pos.r, pos.c);
      const kind = isMatchable(cell) ? cell.kind : null;
      if (kind && kind === runKind) {
        run.push(pos);
      } else {
        if (run.length >= 3 && runKind) runs.push({ cells: run, len: run.length });
        runKind = kind;
        run = kind ? [pos] : [];
      }
    }
    if (run.length >= 3 && runKind) runs.push({ cells: run, len: run.length });
  }
  return runs;
}

/**
 * Квадраты 2×2 одного цвета: отдельный вид совпадения, из которого растёт бомба.
 * Без него два параллельных ряда по три клетки не имели бы общих клеток и никогда
 * не склеились бы в одну группу.
 */
function findSquares(board: Board): Pos[][] {
  const out: Pos[][] = [];
  for (let r = 0; r + 1 < board.rows; r++) {
    for (let c = 0; c + 1 < board.cols; c++) {
      const first = at(board, r, c);
      if (!isMatchable(first)) continue;
      const kind = first.kind;
      if (!kind) continue;
      const block = [
        { r, c },
        { r, c: c + 1 },
        { r: r + 1, c },
        { r: r + 1, c: c + 1 },
      ];
      const full = block.every((p) => {
        const cell = at(board, p.r, p.c);
        return isMatchable(cell) && cell.kind === kind;
      });
      if (full) out.push(block);
    }
  }
  return out;
}

/**
 * Прогоны склеиваются через общие клетки union-find'ом, поэтому угол L и крест T
 * остаются одной группой и получают одно комбо, а не два отдельных.
 */
export function findMatches(board: Board): MatchGroup[] {
  const runs = [...findRuns(board, true), ...findRuns(board, false)];
  const squares = findSquares(board);
  const units: Pos[][] = [...runs.map((r) => r.cells), ...squares];
  if (!units.length) return [];

  const key = (p: Pos) => p.r * board.cols + p.c;
  const parent = new Map<number, number>();
  for (const unit of units) for (const p of unit) parent.set(key(p), key(p));

  const find = (x: number): number => {
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root)!;
    let cur = x;
    while (parent.get(cur) !== root) {
      const next = parent.get(cur)!;
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };

  for (const unit of units) {
    const head = key(unit[0]);
    for (let i = 1; i < unit.length; i++) {
      const ra = find(head);
      const rb = find(key(unit[i]));
      if (ra !== rb) parent.set(ra, rb);
    }
  }

  const groups = new Map<number, { cells: Map<number, Pos>; kind: TileKind }>();
  for (const unit of units) {
    for (const p of unit) {
      const root = find(key(p));
      let g = groups.get(root);
      if (!g) {
        g = { cells: new Map(), kind: at(board, p.r, p.c)!.kind! };
        groups.set(root, g);
      }
      g.cells.set(key(p), p);
    }
  }

  const out: MatchGroup[] = [];
  for (const g of groups.values()) {
    const keys = new Set(g.cells.keys());
    let maxH = 0;
    let maxV = 0;
    for (const run of runs) {
      if (!run.cells.every((p) => keys.has(key(p)))) continue;
      const horizontal = run.cells[0].r === run.cells[1].r;
      if (horizontal) maxH = Math.max(maxH, run.len);
      else maxV = Math.max(maxV, run.len);
    }
    const square = squareInSet(keys, board.cols);
    if (square) {
      maxH = Math.max(maxH, 2);
      maxV = Math.max(maxV, 2);
    }
    out.push({
      cells: [...g.cells.values()],
      kind: g.kind,
      maxH,
      maxV,
      square,
      cross: maxH >= 3 && maxV >= 3,
      block3: block3InSet(keys, board.cols),
    });
  }
  return out;
}

/** Есть ли в наборе клеток заполненный квадрат 2x2. */
export function squareInSet(keys: Set<number>, cols: number): boolean {
  for (const k of keys) {
    const r = Math.floor(k / cols);
    const c = k % cols;
    if (keys.has(r * cols + c + 1) && keys.has((r + 1) * cols + c) && keys.has((r + 1) * cols + c + 1)) return true;
  }
  return false;
}

/** Есть ли сплошной блок 3x3 — редкий случай, награждается мега-звездой. */
export function block3InSet(keys: Set<number>, cols: number): boolean {
  for (const k of keys) {
    const r = Math.floor(k / cols);
    const c = k % cols;
    // Без этого ограничения переход за правый край свернулся бы в следующую строку.
    if (c + 2 >= cols) continue;
    let full = true;
    for (let dr = 0; dr < 3 && full; dr++) {
      for (let dc = 0; dc < 3 && full; dc++) {
        if (!keys.has((r + dr) * cols + (c + dc))) full = false;
      }
    }
    if (full) return true;
  }
  return false;
}

export function hasPossibleMove(board: Board): boolean {
  return findHint(board) !== null;
}

/** Первый попавшийся валидный ход — по нему сцена показывает подсказку. */
export function findHint(board: Board): [Pos, Pos] | null {
  for (let r = 0; r < board.rows; r++) {
    for (let c = 0; c < board.cols; c++) {
      for (const d of [[0, 1], [1, 0]] as const) {
        const a = { r, c };
        const b = { r: r + d[0], c: c + d[1] };
        if (!inBounds(board, b.r, b.c)) continue;
        if (trySwapMatches(board, a, b)) return [a, b];
      }
    }
  }
  return null;
}

function trySwapMatches(board: Board, a: Pos, b: Pos): boolean {
  const ia = idx(board, a.r, a.c);
  const ib = idx(board, b.r, b.c);
  const ca = board.cells[ia];
  const cb = board.cells[ib];
  if (!canSwapCells(ca, cb, a, b)) return false;
  // Призма и звезда меняются с чем угодно — это всегда валидный ход.
  if (ca?.special === "prism" || cb?.special === "prism" || ca?.special === "star" || cb?.special === "star") return true;
  // Спустить предмет по шахте — ход самостоятельный: совпадения он не даёт, но
  // приближает цель, и без этой строки подсказка на таких уровнях молчала бы.
  if (isDeliveryItem(ca) || isDeliveryItem(cb)) return true;
  board.cells[ia] = cb;
  board.cells[ib] = ca;
  const ok = findMatches(board).length > 0;
  board.cells[ia] = ca;
  board.cells[ib] = cb;
  return ok;
}

export function isAdjacent(a: Pos, b: Pos): boolean {
  return Math.abs(a.r - b.r) + Math.abs(a.c - b.c) === 1;
}
