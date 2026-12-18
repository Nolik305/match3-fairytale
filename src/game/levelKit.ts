import { BOARD_COLS, BOARD_ROWS, type BlockerKind, type ItemKind, type LevelDef } from "./types";
import { ITEMS } from "./constants";
import type { Rng } from "./rng";

/**
 * Строительные леса уровней: формы поля и guards, без которых уровень рождается
 * мёртвым. Одни и те же функции держат рукописную кампанию (levels.ts) и
 * генератор — иначе «проверено на людях» и «сгенерировано» расходятся по правилам.
 */

export type Cells = [number, number][];

export function rect(r0: number, c0: number, r1: number, c1: number): Cells {
  const out: Cells = [];
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push([r, c]);
  return out;
}

export function band(row: number): Cells {
  const out: Cells = [];
  for (let c = 0; c < BOARD_COLS; c++) out.push([row, c]);
  return out;
}

export function columns(picks: number[]): Cells {
  const out: Cells = [];
  for (const c of picks) {
    for (let r = 0; r < BOARD_ROWS; r++) out.push([r, c]);
  }
  return out;
}

export function frame(): Cells {
  const out: Cells = [];
  for (let r = 0; r < BOARD_ROWS; r++) {
    for (let c = 0; c < BOARD_COLS; c++) {
      if (r === 0 || c === 0 || r === BOARD_ROWS - 1 || c === BOARD_COLS - 1) out.push([r, c]);
    }
  }
  return out;
}

export function checker(parity: number): Cells {
  const out: Cells = [];
  for (let r = 0; r < BOARD_ROWS; r++) for (let c = 0; c < BOARD_COLS; c++) if ((r + c) % 2 === parity) out.push([r, c]);
  return out;
}

export function diamond(radius: number): Cells {
  const cr = (BOARD_ROWS - 1) / 2;
  const cc = (BOARD_COLS - 1) / 2;
  const out: Cells = [];
  for (let r = 0; r < BOARD_ROWS; r++) {
    for (let c = 0; c < BOARD_COLS; c++) {
      if (Math.abs(r - cr) + Math.abs(c - cc) <= radius) out.push([r, c]);
    }
  }
  return out;
}

export function every(cells: Cells, step: number): Cells {
  return cells.filter((_, i) => i % step === 0);
}

/** Четыре угла поля: там обычно стоит камень, и замок поверх камня не вешают. */
export function corners(): Cells {
  return [
    [0, 0],
    [0, BOARD_COLS - 1],
    [BOARD_ROWS - 1, 0],
    [BOARD_ROWS - 1, BOARD_COLS - 1],
  ];
}

/**
 * Убрать занятые клетки из списка. Клетка-заглушка (камень, ящик, цепи) фишки не
 * несёт, поэтому замок, лёд или слизь поверх неё бессмысленны: сломав такой
 * «замок», игрок оставляет дыру, которую нечем заполнить. Раньше такие пересечения
 * молча теряли блокера — последний перезаписывал первый, — и камень с замком на
 * одной клетке давал незыблемую пустоту.
 */
export function without(cells: Cells, banned: Cells): Cells {
  const set = new Set(banned.map(([r, c]) => `${r}:${c}`));
  return cells.filter(([r, c]) => !set.has(`${r}:${c}`));
}

/**
 * Целые ряды заморозки. Шахматка для замораживающих блокеров не годится: свободные
 * клетки остаются только по диагонали, а своп требует соседства — поле без единого
 * хода. Полосы оставляют соседние клетки рядом, и цель всё ещё берётся.
 */
export function bands(picks: number[]): Cells {
  const out: Cells = [];
  for (const r of picks) out.push(...band(r));
  return out;
}

/**
 * Ромб без сердцевины. У замораживающего блокера обязан быть сосед без блокера:
 * клетка в центре ромба со всех сторон обставлена таким же льдом, и разбить её
 * соседним совпадением невозможно в принципе.
 */
export function diamondRing(radius: number): Cells {
  const core = new Set(diamond(1).map(([r, c]) => `${r}:${c}`));
  return diamond(radius).filter(([r, c]) => !core.has(`${r}:${c}`));
}

export function blocker(kind: BlockerKind, cells: Cells, layers?: number, timer?: number) {
  return { kind, cells, layers, timer };
}

/** Ключ клетки: один формат на весь код, чтобы множества не разъезжались. */
export const cellKey = ([r, c]: Cells[number]): string => `${r}:${c}`;

export function toSet(cells: Cells): Set<string> {
  return new Set(cells.map(cellKey));
}

/** Все клетки поля списком. */
export function allCells(rows = BOARD_ROWS, cols = BOARD_COLS): Cells {
  const out: Cells = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out.push([r, c]);
  return out;
}

/**
 * Клетка-заглушка: фишка на ней не стоит и не падает. Генератор не вешает
 * второй блокер поверх заглушки и не ставит заглушку в шахту доставки.
 * Свеча здесь же: поставленная в шахту, она перекрывала бы спуск груза, пока
 * её не потушат.
 */
export const SOLID_BLOCKERS: BlockerKind[] = ["stone", "chains", "crate", "candle"];

export function isSolidBlocker(kind: BlockerKind): boolean {
  return SOLID_BLOCKERS.includes(kind);
}

/**
 * Мёртвые клетки заморозки: у них нет ни одного свободного соседа в пределах поля,
 * а совпадение рядом — единственный способ разбить. Такую клетку игрок не пробьёт
 * никогда, и она вечна как декор. `occupied` — все клетки, где фишка не стоит:
 * блокер любого вида или клетка груза.
 */
export function frozenDeadCells(cells: Cells, occupied: Set<string>): Cells {
  return cells.filter(([r, c]) => {
    const around: Cells = [
      [r - 1, c],
      [r + 1, c],
      [r, c - 1],
      [r, c + 1],
    ];
    const inside = around.filter(([ar, ac]) => ar >= 0 && ac >= 0 && ar < BOARD_ROWS && ac < BOARD_COLS);
    return !inside.some(([ar, ac]) => !occupied.has(`${ar}:${ac}`));
  });
}

/** Все клетки, на которых фишка не стоит: блокер плюс груз-столбик. */
export function occupiedCells(level: Pick<LevelDef, "blockers" | "items">): Set<string> {
  const solid = new Set<string>();
  for (const group of level.blockers ?? []) for (const cell of group.cells) solid.add(cellKey(cell));
  for (const group of level.items ?? []) {
    if (isSolidItem(group.kind)) for (const cell of group.cells) solid.add(cellKey(cell));
  }
  return solid;
}

/**
 * Столбик груза держит клетку наравне с заглушкой (см. isSolid в board.ts),
 * доставляемый груз — едет под гравитацией и клетку не занимает.
 */
export function isSolidItem(kind: ItemKind): boolean {
  return !ITEMS[kind].delivery;
}

/** С этого числа клеток без свопа поле становится решёткой: ходы остаются только по краям. */
export const FROZEN_CEILING = Math.ceil(BOARD_ROWS * BOARD_COLS * 0.45);

/** Клетки без свопа: блокер любого вида, кроме слизи, и столбик груза (см. isSwappable). */
export function frozenCount(level: Pick<LevelDef, "blockers" | "items">): number {
  const keys = new Set<string>();
  for (const group of level.blockers ?? []) {
    if (group.kind !== "slime") for (const cell of group.cells) keys.add(cellKey(cell));
  }
  for (const group of level.items ?? []) {
    if (isSolidItem(group.kind)) for (const cell of group.cells) keys.add(cellKey(cell));
  }
  return keys.size;
}

/**
 * Клетки вида, которые снимаются с первого хода: рядом есть свободная клетка для
 * совпадения. Обставленные со всех сторон откроются позже или никогда, поэтому
 * цель по блокеру набирается только этими.
 */
export function openCells(level: Pick<LevelDef, "blockers" | "items">, kind: BlockerKind): number {
  const cells = (level.blockers ?? []).filter((g) => g.kind === kind).flatMap((g) => g.cells);
  return cells.length - frozenDeadCells(cells, occupiedCells(level)).length;
}

/** Сколько клеток формы влезают в бюджет, без дублей и уже занятых. */
export function fit(form: Cells, budget: number, taken: Cells): Cells {
  const banned = toSet(taken);
  const out: Cells = [];
  for (const cell of form) {
    if (out.length >= budget) break;
    if (banned.has(cellKey(cell))) continue;
    out.push(cell);
  }
  return out;
}

/** Взять n клеток из пула, перемешав его детерминированно. */
export function take(rng: Rng, pool: Cells, n: number): Cells {
  const order = pool.slice();
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order.slice(0, n);
}

/** Форма поля: то, что генератор кладёт на пустое поле, чтобы получить узор. */
export interface Form {
  id: string;
  /** Название для отчёта и для подсказки автора. */
  label: string;
  build(rng: Rng, budget: number, taken: Cells): Cells;
}

const centre = (): [number, number] => [(BOARD_ROWS - 1) / 2, (BOARD_COLS - 1) / 2];

export const FORMS: Form[] = [
  {
    id: "stripes",
    label: "полосы",
    build: (rng, budget, taken) => {
      const rows = [0, 1, 2, 3, 4, 5, 6, 7, 8];
      const picks: number[] = [];
      while (picks.length * BOARD_COLS < budget && picks.length < rows.length) {
        const r = rows[Math.floor(rng() * rows.length)];
        if (!picks.includes(r)) picks.push(r);
      }
      return fit(bands(picks), budget, taken);
    },
  },
  {
    id: "columns",
    label: "колонны",
    build: (rng, budget, taken) => {
      const picks: number[] = [];
      while (picks.length * BOARD_ROWS < budget && picks.length < BOARD_COLS) {
        const c = Math.floor(rng() * BOARD_COLS);
        if (!picks.includes(c)) picks.push(c);
      }
      return fit(columns(picks), budget, taken);
    },
  },
  {
    id: "frame",
    label: "рамка",
    build: (_rng, budget, taken) => fit(every(frame(), 1), budget, taken),
  },
  {
    id: "block",
    label: "плашка",
    build: (rng, budget, taken) => {
      const [cr, cc] = centre();
      const r0 = Math.max(0, Math.round(cr - 1) + Math.floor(rng() * 2) - 1);
      const c0 = Math.max(0, Math.round(cc - 2) + Math.floor(rng() * 3) - 1);
      return fit(rect(r0, c0, Math.min(BOARD_ROWS - 1, r0 + 2), Math.min(BOARD_COLS - 1, c0 + 3)), budget, taken);
    },
  },
  {
    id: "diamond",
    label: "ромб",
    build: (_rng, budget, taken) => fit(diamond(3), budget, taken),
  },
  {
    id: "diamond-ring",
    label: "ромб без сердцевины",
    build: (_rng, budget, taken) => fit(diamondRing(3), budget, taken),
  },
  {
    id: "checker",
    label: "шахматка",
    build: (rng, budget, taken) => fit(every(checker(Math.floor(rng() * 2)), 1), budget, taken),
  },
  {
    id: "scatter",
    label: "россыпь",
    build: (rng, budget, taken) => take(rng, without(allCells(), taken), budget),
  },
  {
    id: "corners",
    label: "углы",
    build: (_rng, budget, taken) => fit(corners(), budget, taken),
  },
  {
    id: "sides",
    label: "боковины",
    build: (_rng, budget, taken) => fit(columns([0, BOARD_COLS - 1]), budget, taken),
  },
];

export function formById(id: string): Form {
  const found = FORMS.find((s) => s.id === id);
  if (!found) throw new Error(`неизвестная форма: ${id}`);
  return found;
}

/**
 * Структурная проверка собранного уровня: ловит мёртвые доски и бессмысленные
 * наложения до того, как уровень уйдёт к боту (бот дороже и молча проиграет).
 */
export function checkStructure(level: LevelDef): string[] {
  const problems: string[] = [];
  const taken = new Map<string, BlockerKind>();
  const occupied = occupiedCells(level);

  for (const group of level.blockers ?? []) {
    for (const cell of group.cells) {
      const key = cellKey(cell);
      if (taken.has(key)) problems.push(`${group.kind} поверх ${taken.get(key)} на ${key}`);
      taken.set(key, group.kind);
    }
    if (group.kind === "ice" || group.kind === "bubble" || group.kind === "candle") {
      const dead = frozenDeadCells(group.cells, occupied);
      if (dead.length) problems.push(`${group.kind}: ${dead.length} без свободного соседа (${dead.slice(0, 3).map(cellKey).join(", ")})`);
    }
    // Свеча обязана быть гасимой и успевать сгореть в бюджете: фитиль длиннее
    // хода уровня — это молча отключённая механика, а короче трёх ходов — лотерея.
    if (group.kind === "candle") {
      const timer = group.timer ?? 0;
      if (timer < 3) problems.push(`свеча: фитиль ${timer} — гаснет раньше, чем игрок доберётся`);
      else if (timer >= level.moves) problems.push(`свеча: фитиль ${timer} не короче бюджета ${level.moves} — угрозы нет`);
    }
  }

  for (const group of level.items ?? []) {
    for (const cell of group.cells) {
      if (taken.has(cellKey(cell))) problems.push(`груз ${group.kind} на блокере ${taken.get(cellKey(cell))} на ${cellKey(cell)}`);
      // Шахта нужна только доставляемому грузу: столбик стоит там, где его поставили.
      const exits = level.exits ?? [];
      if (exits.length && ITEMS[group.kind].delivery && !exits.includes(cell[1])) {
        problems.push(`доставка ${group.kind} вне шахты на ${cellKey(cell)}`);
      }
    }
  }

  const liveCells = BOARD_ROWS * BOARD_COLS - occupied.size;
  if (liveCells < 12) problems.push(`живых клеток ${liveCells} — поле мертвец`);
  const frozen = frozenCount(level);
  if (frozen >= FROZEN_CEILING) problems.push(`без свопа ${frozen} клеток из ${BOARD_ROWS * BOARD_COLS} — решётка`);

  if (!level.objectives.length) problems.push("нет целей");
  if (level.moves < 10) problems.push(`ходов ${level.moves} — мало`);
  if (level.kinds.length < 4) problems.push(`цветов ${level.kinds.length} — слишком мутно`);
  return problems;
}
