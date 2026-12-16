import { BLOCKERS_NO_TILE, BLOCKERS_SOLID } from "./constants";
import type { Board, Cell, LevelDef, Pos, TileKind } from "./types";
import type { Rng } from "./rng";

export function idx(board: Board, r: number, c: number): number {
  return r * board.cols + c;
}

export function at(board: Board, r: number, c: number): Cell | null {
  if (r < 0 || c < 0 || r >= board.rows || c >= board.cols) return null;
  return board.cells[idx(board, r, c)];
}

export function inBounds(board: Board, r: number, c: number): boolean {
  return r >= 0 && c >= 0 && r < board.rows && c < board.cols;
}

/**
 * Через клетку не идёт гравитация: камень и любые immutable-клетки. Ящик и цепи
 * клетку занимают, но падают вместе с колонкой — дыра под разбитым ящиком
 * заполняется сверху, а не новой фишкой на месте (см. BLOCKERS_SOLID).
 */
export function isSolid(cell: Cell | null): boolean {
  if (!cell) return false;
  if (cell.immutable) return true;
  return !!cell.blocker && BLOCKERS_SOLID.includes(cell.blocker.kind);
}

/**
 * Живая клетка: с фишкой, без камня и без блокера, который держит фишку намертво.
 *
 * Лёд замораживает фишку наравне с замком: её нельзя повернуть и нельзя поставить
 * в линию — лёд снимается только совпадением по соседству (или взрывом). Оставь
 * его здесь свободным, и «решётка изо льда» превращается в поле, где половина
 * фишек крутится как ни в чём не бывало.
 */
export function isFreeCell(cell: Cell | null): cell is Cell {
  if (!cell || !cell.kind || cell.immutable) return false;
  const b = cell.blocker?.kind;
  return b === undefined || b === "slime";
}

/** Участвует ли фишка в совпадениях по цвету прямо сейчас. */
export function isMatchable(cell: Cell | null): cell is Cell {
  if (!isFreeCell(cell)) return false;
  // Ингредиент не совпадается и не взрывается: его нужно спустить вниз целым.
  if (cell.ingredient) return false;
  return cell.special !== "prism" && cell.special !== "star";
}

/**
 * Можно ли брать клетку в своп руками игрока. Призма и звезда не совпадают по
 * цвету, но именно свопом их и запускают, поэтому они сюда входят.
 */
export function isSwappable(cell: Cell | null): cell is Cell {
  return isFreeCell(cell);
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
  return { id: board.nextId++, kind, special: null, blocker: null, immutable: false, ingredient: false };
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
          blocker: { kind: spec.kind, layers },
          immutable: spec.kind === "stone",
          ingredient: false,
        };
      } else {
        const cell = board.cells[i] ?? fillCell(board, r, c, level.kinds, rng);
        cell.blocker = { kind: spec.kind, layers };
      }
    }
  }

  for (const [r, c] of level.ingredientCells ?? []) {
    const cell = board.cells[idx(board, r, c)];
    if (cell) {
      cell.ingredient = true;
      cell.kind = level.kinds[0];
    }
  }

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
  if (!isSwappable(ca) || !isSwappable(cb)) return false;
  // Призма меняется с чем угодно — это всегда валидный ход.
  if (ca?.special === "prism" || cb?.special === "prism" || ca?.special === "star" || cb?.special === "star") return true;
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
