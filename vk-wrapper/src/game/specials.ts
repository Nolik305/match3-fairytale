import { at, idx, inBounds } from "./board";
import type { MatchGroup } from "./board";
import type { Board, Cell, Pos, SpecialKind, TileKind } from "./types";
import type { Rng } from "./rng";

/**
 * Форма совпадения → спецфишка. Порядок проверок важен: блок 3x3 и угол L
 * перекрывают обычную линию из четырёх, поэтому проверяются раньше.
 */
export function shapeForGroup(group: MatchGroup): SpecialKind | null {
  const longest = Math.max(group.maxH, group.maxV);
  if (group.block3) return "star";
  if (longest >= 5) return "prism";
  if (group.cross) return "super";
  if (longest === 4) return group.maxH >= group.maxV ? "rocketH" : "rocketV";
  if (group.square) return "bomb";
  return null;
}

/**
 * Клетка, куда ставится рождённая спецфишка: сначала рука игрока, потом центр
 * пересечения.
 *
 * `preferred` — обе клетки свопа, и проверяются они в порядке «куда фишка
 * приехала» → «откуда уехала». Раньше передавалась только первая клетка, и если
 * линия собиралась вокруг второй, спецфишка вставала на округлённое среднее
 * группы — на клетку-две в стороне от пальца игрока.
 */
export function specialAnchor(group: MatchGroup, preferred: readonly Pos[] | null): Pos {
  const inside = (p: Pos) => group.cells.some((q) => q.r === p.r && q.c === p.c);
  for (const p of preferred ?? []) if (inside(p)) return p;
  if (group.cross) {
    for (const p of group.cells) {
      const horiz = group.cells.filter((q) => q.r === p.r).length;
      const vert = group.cells.filter((q) => q.c === p.c).length;
      if (horiz >= 3 && vert >= 3) return p;
    }
  }
  let sr = 0;
  let sc = 0;
  for (const p of group.cells) {
    sr += p.r;
    sc += p.c;
  }
  // Ближайшая к средоточию клетка самой группы: округлённое среднее без привязки
  // к клеткам попадало в пустую соседнюю клетку, и спецфишка вставала поверх
  // выжившей фишки чужой группы.
  const cr = sr / group.cells.length;
  const cc = sc / group.cells.length;
  let best = group.cells[0];
  let bd = Infinity;
  for (const p of group.cells) {
    const d = (p.r - cr) ** 2 + (p.c - cc) ** 2;
    if (d < bd) {
      bd = d;
      best = p;
    }
  }
  return best;
}

function collect(board: Board, cells: Pos[]): Pos[] {
  const out: Pos[] = [];
  const seen = new Set<number>();
  for (const p of cells) {
    if (!inBounds(board, p.r, p.c)) continue;
    const k = idx(board, p.r, p.c);
    if (seen.has(k)) continue;
    seen.add(k);
    const cell = board.cells[k];
    if (!cell) continue;
    if (cell.immutable) continue;
    out.push(p);
  }
  return out;
}

export function rowCells(board: Board, r: number): Pos[] {
  const out: Pos[] = [];
  for (let c = 0; c < board.cols; c++) out.push({ r, c });
  return out;
}

export function colCells(board: Board, c: number): Pos[] {
  const out: Pos[] = [];
  for (let r = 0; r < board.rows; r++) out.push({ r, c });
  return out;
}

export function boxCells(board: Board, origin: Pos, radius: number): Pos[] {
  const out: Pos[] = [];
  for (let dr = -radius; dr <= radius; dr++) {
    for (let dc = -radius; dc <= radius; dc++) {
      const r = origin.r + dr;
      const c = origin.c + dc;
      if (!inBounds(board, r, c)) continue;
      out.push({ r, c });
    }
  }
  return out;
}

export function allCells(board: Board): Pos[] {
  const out: Pos[] = [];
  for (let r = 0; r < board.rows; r++) for (let c = 0; c < board.cols; c++) out.push({ r, c });
  return out;
}

export function cellsOfKind(board: Board, kind: TileKind): Pos[] {
  const out: Pos[] = [];
  for (let r = 0; r < board.rows; r++) {
    for (let c = 0; c < board.cols; c++) {
      const cell = at(board, r, c);
      if (cell?.kind === kind) out.push({ r, c });
    }
  }
  return out;
}

/** Что сносит одиночная спецфишка при срабатывании. */
export function blastOf(board: Board, origin: Pos, special: SpecialKind, targetKind: TileKind | null, rng: Rng): Pos[] {
  switch (special) {
    case "rocketH":
      return collect(board, rowCells(board, origin.r));
    case "rocketV":
      return collect(board, colCells(board, origin.c));
    case "bomb":
      return collect(board, boxCells(board, origin, 1));
    case "super":
      return collect(board, [...rowCells(board, origin.r), ...colCells(board, origin.c)]);
    case "prism": {
      const kind = targetKind ?? mostCommonKind(board, rng);
      return collect(board, [...cellsOfKind(board, kind), origin]);
    }
    case "star": {
      const kind = targetKind ?? mostCommonKind(board, rng);
      return collect(board, [...boxCells(board, origin, 2), ...cellsOfKind(board, kind)]);
    }
  }
}

function kindCounts(board: Board): Map<TileKind, number> {
  const counts = new Map<TileKind, number>();
  for (let r = 0; r < board.rows; r++) {
    for (let c = 0; c < board.cols; c++) {
      const kind = at(board, r, c)?.kind;
      if (kind) counts.set(kind, (counts.get(kind) ?? 0) + 1);
    }
  }
  return counts;
}

/** n самых частых цветов поля — детерминированный порядок при равных счётчиках. */
function topKinds(board: Board, n: number): TileKind[] {
  return [...kindCounts(board).entries()]
    .sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1))
    .slice(0, n)
    .map(([k]) => k);
}

function mostCommonKind(board: Board, rng: Rng): TileKind {
  const counts = kindCounts(board);
  let best: TileKind | null = null;
  let bestCount = -1;
  for (const [k, v] of counts) {
    if (v > bestCount) {
      best = k;
      bestCount = v;
    }
  }
  if (best === null) {
    const kinds = [...counts.keys()];
    return kinds.length ? kinds[Math.floor(rng() * kinds.length)] : "apple";
  }
  return best;
}

export type ComboFx = "cross" | "rows3" | "cols3" | "wideLine" | "blast5" | "sweep" | "board" | "mega";

export interface ComboResult {
  cells: Pos[];
  fx: ComboFx;
  /** Показываемый класс комбо — для всплывающей плашки. */
  label: string;
  /** Уровень плашки: индекс в COMBO_TITLES. Разные комбо обязаны звучать по-разному. */
  level: number;
}

const COMBO_LEVEL: Record<ComboFx, number> = {
  cross: 3,
  rows3: 3,
  cols3: 3,
  wideLine: 3,
  blast5: 4,
  sweep: 4,
  board: 5,
  mega: 6,
};

const isRocket = (s: SpecialKind | null) => s === "rocketH" || s === "rocketV";

interface ComboShape {
  cells: Pos[];
  fx: ComboFx;
  label: string;
}

/**
 * Пары со звездой. До нерфа любая из них стирала поле целиком, и один удачный
 * крафт выигрывал уровень. Теперь всё поле берёт только «звезда + звезда»,
 * остальные масштабируются партнёром.
 */
function starCombo(board: Board, a: Pos, b: Pos, sa: SpecialKind, sb: SpecialKind): ComboShape {
  const star = sa === "star" ? a : b;
  const mate = sa === "star" ? b : a;
  const mateKind = sa === "star" ? sb : sa;
  if (mateKind === "star") {
    return { cells: collect(board, allCells(board)), fx: "mega", label: "МЕГА-ВЗРЫВ" };
  }
  if (mateKind === "rocketH") {
    const cells: Pos[] = [];
    for (const r of [star.r - 1, star.r, star.r + 1]) cells.push(...rowCells(board, r));
    return { cells: collect(board, cells), fx: "rows3", label: "ТРИ РЯДА" };
  }
  if (mateKind === "rocketV") {
    const cells: Pos[] = [];
    for (const c of [star.c - 1, star.c, star.c + 1]) cells.push(...colCells(board, c));
    return { cells: collect(board, cells), fx: "cols3", label: "ТРИ СТОЛБЦА" };
  }
  if (mateKind === "bomb") {
    const cells = [
      ...boxCells(board, star, 2),
      ...boxCells(board, mate, 2),
      ...rowCells(board, star.r),
      ...colCells(board, star.c),
    ];
    return { cells: collect(board, cells), fx: "blast5", label: "МЕГА-БОМБА" };
  }
  if (mateKind === "super") {
    const cells = [
      ...rowCells(board, star.r),
      ...colCells(board, star.c),
      ...rowCells(board, mate.r),
      ...colCells(board, mate.c),
      ...boxCells(board, star, 1),
    ];
    return { cells: collect(board, cells), fx: "blast5", label: "МЕГА-КРЕСТ" };
  }
  // Звезда + призма: два самых частых цвета вместо всего поля.
  const [first, second] = topKinds(board, 2);
  const cells = [...cellsOfKind(board, first), ...cellsOfKind(board, second), a, b];
  return { cells: collect(board, cells), fx: "sweep", label: "ЗАЧИСТКА ДВУХ ЦВЕТОВ" };
}

/**
 * Скрещивание двух спецфишек. Возвращает null, если пара не комбо — тогда
 * обычный своп обрабатывается как совпадение по цвету.
 */
export function comboOf(board: Board, a: Pos, b: Pos, rng: Rng): ComboResult | null {
  const shape = comboShape(board, a, b, rng);
  return shape ? { ...shape, level: COMBO_LEVEL[shape.fx] } : null;
}

function comboShape(board: Board, a: Pos, b: Pos, rng: Rng): ComboShape | null {
  const ca = at(board, a.r, a.c);
  const cb = at(board, b.r, b.c);
  const sa = ca?.special ?? null;
  const sb = cb?.special ?? null;
  if (!sa || !sb) return null;

  const has = (kind: SpecialKind) => sa === kind || sb === kind;
  // Имена сортируются по алфавиту, поэтому «призма» ищет не только в начале пары.
  const pair = [sa, sb].sort().join("+");
  const other = sa === "prism" ? sb : sa;

  if (has("star")) {
    return starCombo(board, a, b, sa, sb);
  }
  if (sa === "prism" && sb === "prism") {
    return { cells: collect(board, allCells(board)), fx: "board", label: "ОЧИЩЕНИЕ ПОЛЯ" };
  }
  if (has("prism")) {
    const kind = mostCommonKind(board, rng);
    const seeds = cellsOfKind(board, kind);
    const cells: Pos[] = [];
    for (const seed of seeds) {
      if (other === "bomb") cells.push(...boxCells(board, seed, 1));
      else if (other === "rocketH") cells.push(...rowCells(board, seed.r));
      else if (other === "rocketV") cells.push(...colCells(board, seed.c));
      else if (other === "super") cells.push(...rowCells(board, seed.r), ...colCells(board, seed.c));
      else cells.push(seed);
    }
    cells.push(a, b);
    return { cells: collect(board, cells), fx: "sweep", label: "ЗАЧИСТКА ЦВЕТА" };
  }

  if (pair === "bomb+bomb") {
    return { cells: collect(board, [...boxCells(board, a, 2), ...boxCells(board, b, 2)]), fx: "blast5", label: "МЕГА-БОМБА" };
  }
  if (pair === "bomb+rocketH" || pair === "rocketH+rocketH") {
    const rows = [a.r - 1, a.r, a.r + 1, b.r - 1, b.r, b.r + 1];
    const cells: Pos[] = [];
    for (const r of new Set(rows)) cells.push(...rowCells(board, r));
    return { cells: collect(board, cells), fx: pair === "bomb+rocketH" ? "wideLine" : "rows3", label: "ТРИ РЯДА" };
  }
  if (pair === "bomb+rocketV" || pair === "rocketV+rocketV") {
    const cols = [a.c - 1, a.c, a.c + 1, b.c - 1, b.c, b.c + 1];
    const cells: Pos[] = [];
    for (const c of new Set(cols)) cells.push(...colCells(board, c));
    return { cells: collect(board, cells), fx: pair === "bomb+rocketV" ? "wideLine" : "cols3", label: "ТРИ СТОЛБЦА" };
  }
  if (isRocket(sa) && isRocket(sb)) {
    return { cells: collect(board, [...rowCells(board, a.r), ...colCells(board, b.c)]), fx: "cross", label: "КРЕСТ" };
  }
  if ((sa === "super" && isRocket(sb)) || (sb === "super" && isRocket(sa))) {
    const cells = [...rowCells(board, a.r), ...rowCells(board, b.r), ...colCells(board, a.c), ...colCells(board, b.c)];
    return { cells: collect(board, cells), fx: "cross", label: "ДВОЙНОЙ КРЕСТ" };
  }
  if (pair === "super+super") {
    const cells = [
      ...rowCells(board, a.r),
      ...rowCells(board, b.r),
      ...colCells(board, a.c),
      ...colCells(board, b.c),
      ...boxCells(board, a, 1),
      ...boxCells(board, b, 1),
    ];
    return { cells: collect(board, cells), fx: "blast5", label: "МЕГА-КРЕСТ" };
  }
  if (has("super")) {
    // Сюда доходит только «бомба + супер-ракета»: пары с ракетами разобраны выше.
    // Ряды и столбцы берутся у обеих клеток — иначе взрыв получался несимметричным
    // и вторая спецфишка в паре не делала ничего.
    const cells = [
      ...rowCells(board, a.r),
      ...rowCells(board, b.r),
      ...colCells(board, a.c),
      ...colCells(board, b.c),
      ...boxCells(board, a, 2),
      ...boxCells(board, b, 2),
    ];
    return { cells: collect(board, cells), fx: "blast5", label: "ШИРОКИЙ ВЗРЫВ" };
  }
  return null;
}

/** Призма, меняемая с обычной фишкой, сносит весь этот цвет. */
export function prismTarget(cell: Cell | null): TileKind | null {
  return cell?.kind ?? null;
}
