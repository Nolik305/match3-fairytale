import type { BlockerKind, LevelDef, TileKind } from "./types";

export interface ChapterDef {
  id: number;
  name: string;
  subtitle: string;
  /** Градиент карты главы и тон фона поля. */
  sky: [number, number];
  accent: number;
}

export const CHAPTERS: ChapterDef[] = [
  { id: 1, name: "Заколдованный сад", subtitle: "Яблоки, розы и первый лёд", sky: [0x7ad4ff, 0x2f8f5e], accent: 0x46c02f },
  { id: 2, name: "Башня принцесс", subtitle: "Замки и ящики", sky: [0xffd1f0, 0xa05ad6], accent: 0xf2b21a },
  { id: 3, name: "Лес лесоруба", subtitle: "Цепи и камень", sky: [0xbfe9a8, 0x1f5c3a], accent: 0x8a5a2b },
  { id: 4, name: "Пещера дракона", subtitle: "Слизь и узкие поля", sky: [0xffb27a, 0x5c1f2a], accent: 0xe5342f },
  { id: 5, name: "Замок теней", subtitle: "Ингредиенты и всё сразу", sky: [0xc9b6ff, 0x241238], accent: 0xa05ad6 },
];

const GARDEN: TileKind[] = ["apple", "rose", "potion", "key", "mirror"];
const TOWER: TileKind[] = ["apple", "crown", "mirror", "key", "potion", "wand"];
const FOREST: TileKind[] = ["apple", "crown", "mirror", "key", "potion", "wand", "rose"];
const CAVE: TileKind[] = ["apple", "mirror", "key", "potion", "wand", "rose"];
const CASTLE: TileKind[] = ["apple", "crown", "mirror", "key", "potion", "wand", "rose"];

type Cells = [number, number][];

function rect(r0: number, c0: number, r1: number, c1: number): Cells {
  const out: Cells = [];
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push([r, c]);
  return out;
}

function band(cols: number, row: number): Cells {
  const out: Cells = [];
  for (let c = 0; c < cols; c++) out.push([row, c]);
  return out;
}

function columns(cols: number, rows: number, picks: number[]): Cells {
  const out: Cells = [];
  for (const c of picks) {
    if (c < 0 || c >= cols) continue;
    for (let r = 0; r < rows; r++) out.push([r, c]);
  }
  return out;
}

function frame(rows: number, cols: number): Cells {
  const out: Cells = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (r === 0 || c === 0 || r === rows - 1 || c === cols - 1) out.push([r, c]);
    }
  }
  return out;
}

function checker(rows: number, cols: number, parity = 0): Cells {
  const out: Cells = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if ((r + c) % 2 === parity) out.push([r, c]);
  return out;
}

function diamond(rows: number, cols: number, radius: number): Cells {
  const cr = (rows - 1) / 2;
  const cc = (cols - 1) / 2;
  const out: Cells = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (Math.abs(r - cr) + Math.abs(c - cc) <= radius) out.push([r, c]);
    }
  }
  return out;
}

function every(cells: Cells, step: number): Cells {
  return cells.filter((_, i) => i % step === 0);
}

/** Четыре угла поля: там обычно стоит камень, и замок поверх камня не вешают. */
function corners(rows: number, cols: number): Cells {
  return [
    [0, 0],
    [0, cols - 1],
    [rows - 1, 0],
    [rows - 1, cols - 1],
  ];
}

/**
 * Убрать занятые клетки из списка. Клетка-заглушка (камень, ящик, цепи) фишки не
 * несёт, поэтому замок, лёд или слизь поверх неё бессмысленны: сломав такой
 * «замок», игрок оставляет дыру, которую нечем заполнить. Раньше такие пересечения
 * молча теряли блокера — последний перезаписывал первый, — и камень с замком на
 * одной клетке давал незыблемую пустоту.
 */
function without(cells: Cells, banned: Cells): Cells {
  const set = new Set(banned.map(([r, c]) => `${r}:${c}`));
  return cells.filter(([r, c]) => !set.has(`${r}:${c}`));
}

/**
 * Целые ряды заморозки. Шахматка для замораживающих блокеров не годится: свободные
 * клетки остаются только по диагонали, а своп требует соседства — поле без единого
 * хода. Полосы оставляют соседние клетки рядом, и цель всё ещё берётся.
 */
function bands(rows: number, cols: number, picks: number[]): Cells {
  const out: Cells = [];
  for (const r of picks) {
    if (r < 0 || r >= rows) continue;
    out.push(...band(cols, r));
  }
  return out;
}

/**
 * Ромб без сердцевины. У замораживающего блокера обязан быть сосед без блокера:
 * клетка в центре ромба со всех сторон обставлена таким же льдом, и разбить её
 * соседним совпадением невозможно в принципе.
 */
function diamondRing(rows: number, cols: number, radius: number): Cells {
  const core = new Set(diamond(rows, cols, 1).map(([r, c]) => `${r}:${c}`));
  return diamond(rows, cols, radius).filter(([r, c]) => !core.has(`${r}:${c}`));
}

function blocker(kind: BlockerKind, cells: Cells, layers?: number) {
  return { kind, cells, layers };
}

interface Shape {
  rows: number;
  cols: number;
  moves: number;
  kinds: TileKind[];
  objectives: LevelDef["objectives"];
  blockers?: LevelDef["blockers"];
  ingredientCells?: Cells;
  slime?: { perMove: number };
  hint?: string;
}

function make(id: number, chapter: number, name: string, shape: Shape): LevelDef {
  return { id, chapter, name, ...shape };
}

/**
 * 75 уровней, по 15 на главу. Механики открываются по главам: лёд → замки → ящики
 * → цепи и камень → слизь → ингредиенты. Финал главы — пятнадцатый уровень.
 * Id 1–40 исторические (на них написаны сейвы), вставные 41–75 идут внутри своей
 * главы после восьмого: порядок прохождения задаёт PROGRESSION, а не id.
 */
export const LEVELS: LevelDef[] = [
  // ── Глава 1. Заколдованный сад ────────────────────────────────────────────
  make(1, 1, "Первая грядка", {
    rows: 7, cols: 7, moves: 22, kinds: GARDEN.slice(0, 4),
    objectives: [{ type: "collect", kind: "apple", count: 20 }],
    hint: "Собери 20 яблок. Собирай по три и больше.",
  }),
  make(2, 1, "Роса на розах", {
    rows: 7, cols: 7, moves: 24, kinds: GARDEN.slice(0, 4),
    objectives: [{ type: "collect", kind: "rose", count: 24 }],
  }),
  make(3, 1, "Ледяная клумба", {
    rows: 8, cols: 8, moves: 24, kinds: GARDEN,
    objectives: [{ type: "blocker", kind: "ice", count: 16 }],
    blockers: [blocker("ice", bands(8, 8, [1, 3, 5]), 1)],
    hint: "Лёд трескается от совпадения рядом. Замороженную фишку не повернуть.",
  }),
  make(4, 1, "Четыре в ряд", {
    rows: 8, cols: 8, moves: 22, kinds: GARDEN,
    objectives: [{ type: "collect", kind: "potion", count: 34 }],
    hint: "Собери линию из четырёх — получишь ракету.",
  }),
  make(5, 1, "Квадрат силы", {
    rows: 8, cols: 8, moves: 24, kinds: GARDEN,
    objectives: [{ type: "blocker", kind: "ice", count: 16 }],
    blockers: [blocker("ice", rect(2, 2, 3, 5).concat(rect(5, 2, 6, 5)), 2)],
    hint: "Квадрат 2×2 рождает бомбу.",
  }),
  make(6, 1, "Садовый сторож", {
    rows: 8, cols: 8, moves: 26, kinds: GARDEN,
    objectives: [{ type: "collect", kind: "key", count: 34 }, { type: "blocker", kind: "lock", count: 6 }],
    blockers: [blocker("lock", [[2, 2], [2, 5], [5, 2], [5, 5], [3, 3], [4, 4]])],
  }),
  make(7, 1, "Угол и крест", {
    rows: 9, cols: 9, moves: 26, kinds: GARDEN,
    objectives: [{ type: "score", target: 38000 }],
    blockers: [blocker("ice", diamondRing(9, 9, 3), 1)],
    hint: "Угол L даёт супер-ракету: сносит ряд и столбец целиком.",
  }),
  make(8, 1, "Королева сада", {
    rows: 9, cols: 9, moves: 28, kinds: GARDEN,
    objectives: [{ type: "collect", kind: "apple", count: 46 }, { type: "collect", kind: "rose", count: 46 }],
    blockers: [
      blocker("lock", without(frame(9, 9).filter((_, i) => i % 3 === 0), bands(9, 9, [2, 4, 6]))),
      blocker("ice", bands(9, 9, [2, 4, 6]), 1),
    ],
  }),

  // ── Глава 2. Башня принцесс ───────────────────────────────────────────────
  make(9, 2, "Лестница", {
    rows: 9, cols: 7, moves: 26, kinds: TOWER,
    objectives: [{ type: "blocker", kind: "crate", count: 10 }],
    blockers: [blocker("crate", columns(7, 9, [1, 3, 5]).filter((_, i) => i % 2 === 0), 2)],
    hint: "Ящик крошится за два удара: совпадение рядом или взрыв.",
  }),
  make(10, 2, "Зеркальный холл", {
    rows: 8, cols: 8, moves: 26, kinds: TOWER,
    objectives: [{ type: "collect", kind: "mirror", count: 30 }],
    blockers: [blocker("ice", columns(8, 8, [0, 7]), 2)],
  }),
  make(11, 2, "Пять в ряд", {
    rows: 9, cols: 9, moves: 26, kinds: TOWER,
    objectives: [{ type: "collect", kind: "crown", count: 42 }],
    hint: "Линия из пяти — призма. Меняй её с любым цветом, и цвет исчезнет.",
  }),
  make(12, 2, "Тюрьма стражи", {
    rows: 9, cols: 9, moves: 30, kinds: TOWER,
    objectives: [{ type: "blocker", kind: "lock", count: 16 }],
    blockers: [blocker("lock", every(checker(9, 9, 0), 2))],
    hint: "Замок держит два удара: сначала трескается, потом падает.",
  }),
  make(13, 2, "Кладовая", {
    rows: 9, cols: 8, moves: 28, kinds: TOWER,
    objectives: [{ type: "blocker", kind: "crate", count: 10 }, { type: "collect", kind: "potion", count: 22 }],
    blockers: [blocker("crate", rect(3, 2, 5, 5), 2)],
  }),
  make(14, 2, "Бал-маскарад", {
    rows: 9, cols: 9, moves: 28, kinds: TOWER,
    objectives: [{ type: "score", target: 18000 }],
    blockers: [blocker("bubble", diamondRing(9, 9, 2), 1)],
    hint: "Пузырь лопается от совпадения по соседству.",
  }),
  make(15, 2, "Комната пряжи", {
    rows: 10, cols: 8, moves: 30, kinds: TOWER,
    objectives: [{ type: "blocker", kind: "ice", count: 20 }, { type: "blocker", kind: "lock", count: 3 }],
    blockers: [blocker("ice", bands(10, 8, [0, 2, 4]), 2), blocker("lock", [[6, 2], [6, 5], [7, 2], [7, 5]])],
  }),
  make(16, 2, "Принцесса-дракон", {
    rows: 9, cols: 9, moves: 32, kinds: TOWER,
    objectives: [{ type: "collect", kind: "mirror", count: 42 }, { type: "collect", kind: "crown", count: 42 }],
    blockers: [blocker("crate", [[0, 0], [0, 8], [8, 0], [8, 8]], 2), blocker("bubble", every(checker(9, 9, 1), 3), 1)],
  }),

  // ── Глава 3. Лес лесоруба ─────────────────────────────────────────────────
  make(17, 3, "Просека", {
    rows: 9, cols: 9, moves: 26, kinds: FOREST,
    objectives: [{ type: "blocker", kind: "chains", count: 2 }],
    blockers: [blocker("chains", band(9, 4), 1)],
    hint: "Цепи держат клетку пустой — взрыви их ракетой.",
  }),
  make(18, 3, "Валун", {
    rows: 9, cols: 9, moves: 28, kinds: FOREST,
    objectives: [{ type: "collect", kind: "key", count: 22 }],
    blockers: [blocker("stone", [[2, 2], [2, 6], [6, 2], [6, 6], [4, 4]])],
    hint: "Камень не разрушается никогда — он меняет физику падения.",
  }),
  make(19, 3, "Смоляные котлы", {
    rows: 9, cols: 9, moves: 28, kinds: FOREST,
    objectives: [{ type: "blocker", kind: "slime", count: 8 }],
    blockers: [blocker("slime", [[4, 4], [3, 3], [5, 5]], 1)],
    slime: { perMove: 1 },
    hint: "Слизь расползается каждый ход. Не давай ей занять всё поле.",
  }),
  make(20, 3, "Паутина стволов", {
    rows: 10, cols: 9, moves: 30, kinds: FOREST,
    objectives: [{ type: "blocker", kind: "chains", count: 3 }, { type: "collect", kind: "wand", count: 20 }],
    blockers: [blocker("chains", columns(9, 10, [2, 6]), 1)],
  }),
  make(21, 3, "Завал", {
    rows: 10, cols: 9, moves: 30, kinds: FOREST,
    objectives: [{ type: "blocker", kind: "crate", count: 12 }, { type: "blocker", kind: "chains", count: 2 }],
    blockers: [blocker("crate", checker(10, 9, 0).slice(0, 22), 2), blocker("chains", band(9, 9), 1)],
  }),
  make(22, 3, "Топь", {
    rows: 9, cols: 9, moves: 32, kinds: FOREST,
    objectives: [{ type: "score", target: 19000 }],
    blockers: [blocker("slime", diamond(9, 9, 2), 1), blocker("stone", [[0, 0], [0, 8], [8, 0], [8, 8]])],
    slime: { perMove: 2 },
  }),
  make(23, 3, "Волчья тропа", {
    rows: 11, cols: 7, moves: 30, kinds: FOREST,
    objectives: [{ type: "collect", kind: "potion", count: 26 }],
    blockers: [blocker("ice", columns(7, 11, [0, 6]), 2), blocker("chains", [[5, 3]], 1)],
  }),
  make(24, 3, "Медвежий берлог", {
    rows: 10, cols: 10, moves: 34, kinds: FOREST,
    objectives: [{ type: "blocker", kind: "chains", count: 2 }, { type: "blocker", kind: "crate", count: 10 }],
    blockers: [blocker("chains", rect(4, 4, 5, 5), 1), blocker("crate", frame(10, 10).filter((_, i) => i % 2 === 0), 2)],
  }),

  // ── Глава 4. Пещера дракона ───────────────────────────────────────────────
  make(25, 4, "Первое дыхание", {
    rows: 9, cols: 9, moves: 28, kinds: CAVE,
    objectives: [{ type: "blocker", kind: "slime", count: 20 }],
    blockers: [blocker("slime", rect(3, 3, 5, 5), 1)],
    slime: { perMove: 2 },
  }),
  make(26, 4, "Узкий ход", {
    rows: 12, cols: 6, moves: 30, kinds: CAVE,
    objectives: [{ type: "collect", kind: "apple", count: 42 }],
    blockers: [blocker("stone", columns(6, 12, [0, 5]), 1)],
  }),
  make(27, 4, "Лавовая ванна", {
    rows: 10, cols: 10, moves: 32, kinds: CAVE,
    objectives: [{ type: "blocker", kind: "ice", count: 24 }, { type: "blocker", kind: "slime", count: 8 }],
    blockers: [blocker("ice", bands(10, 10, [1, 3, 5, 7]), 2), blocker("slime", [[0, 0], [0, 9], [9, 0], [9, 9]], 1)],
    slime: { perMove: 1 },
  }),
  make(28, 4, "Сокровищница", {
    rows: 10, cols: 10, moves: 30, kinds: CAVE,
    objectives: [{ type: "collect", kind: "key", count: 36 }, { type: "score", target: 24000 }],
    blockers: [blocker("crate", diamond(10, 10, 2), 2)],
  }),
  make(29, 4, "Клетка героя", {
    rows: 11, cols: 9, moves: 34, kinds: CAVE,
    objectives: [{ type: "blocker", kind: "lock", count: 16 }],
    blockers: [blocker("lock", without(every(checker(11, 9, 1), 2), [[5, 4]])), blocker("chains", [[5, 4]], 1)],
  }),
  make(30, 4, "Драконий зев", {
    rows: 11, cols: 11, moves: 34, kinds: CAVE,
    objectives: [{ type: "blocker", kind: "slime", count: 24 }],
    blockers: [blocker("slime", diamond(11, 11, 3), 1), blocker("stone", [[0, 0], [0, 10], [10, 0], [10, 10]])],
    slime: { perMove: 3 },
    hint: "Держи слизь в центре и жги её бомбами.",
  }),
  make(31, 4, "Раскалённый свод", {
    rows: 10, cols: 10, moves: 32, kinds: CAVE,
    objectives: [{ type: "collect", kind: "mirror", count: 32 }, { type: "blocker", kind: "chains", count: 3 }],
    blockers: [blocker("chains", band(10, 3).concat(band(10, 6) as [number, number][]), 1)],
  }),
  make(32, 4, "Дракон", {
    rows: 11, cols: 11, moves: 38, kinds: CAVE,
    objectives: [{ type: "score", target: 28000 }, { type: "blocker", kind: "crate", count: 12 }],
    blockers: [blocker("crate", checker(11, 11, 0).slice(0, 30), 2), blocker("slime", [[5, 5]], 1)],
    slime: { perMove: 2 },
  }),

  // ── Глава 5. Замок теней ──────────────────────────────────────────────────
  make(33, 5, "Первый ключ", {
    rows: 9, cols: 9, moves: 24, kinds: CASTLE,
    objectives: [{ type: "ingredient", count: 1 }],
    ingredientCells: [[0, 4]],
    blockers: [blocker("ice", [[6, 1], [6, 2], [6, 3], [6, 5], [6, 6], [6, 7]], 2)],
    hint: "Спускай светящуюся фишку вниз, подчищая ряды под ней.",
  }),
  make(34, 5, "Лестница вниз", {
    rows: 9, cols: 9, moves: 30, kinds: CASTLE,
    objectives: [{ type: "ingredient", count: 2 }],
    ingredientCells: [[0, 2], [0, 6]],
    // Стена во всю высоту разрезала поле на две половины, и оба ингредиента
    // оказывались заперты в своих: бот добирал цель в 2 случаях из 20, а с
    // якорем спецфишки под рукой игрока — ни разу. Проломы сверху и снизу
    // оставляют стену «физикой падения», но дают фишкам ходить между половинами.
    blockers: [blocker("stone", rect(2, 4, 6, 4))],
    hint: "Камень не бьётся: обходи его и подчищай ряды под светящейся фишкой.",
  }),
  make(35, 5, "Зеркальный лабиринт", {
    rows: 9, cols: 10, moves: 32, kinds: CASTLE,
    objectives: [{ type: "ingredient", count: 2 }, { type: "blocker", kind: "bubble", count: 12 }],
    // Пузыри ложатся на шахматную решётку и время от времени попадают на
    // нулевую строку столбца; там ингредиент не родится, поэтому шахты выбраны
    // по свободным от пузырей колонкам.
    ingredientCells: [[0, 2], [0, 6]],
    blockers: [blocker("bubble", every(checker(9, 10, 0), 2), 1)],
  }),
  make(36, 5, "Тронный зал", {
    rows: 10, cols: 10, moves: 32, kinds: CASTLE,
    objectives: [{ type: "collect", kind: "crown", count: 30 }, { type: "blocker", kind: "lock", count: 7 }],
    blockers: [blocker("lock", diamond(10, 10, 2)), blocker("chains", rect(0, 0, 0, 2), 1)],
  }),
  make(37, 5, "Пепел и слизь", {
    rows: 11, cols: 10, moves: 34, kinds: CASTLE,
    objectives: [{ type: "blocker", kind: "slime", count: 28 }, { type: "score", target: 22000 }],
    blockers: [blocker("slime", checker(11, 10, 1), 1)],
    slime: { perMove: 3 },
  }),
  make(38, 5, "Двенадцать узников", {
    rows: 10, cols: 11, moves: 40, kinds: CASTLE,
    objectives: [{ type: "ingredient", count: 2 }],
    ingredientCells: [[0, 1], [0, 5], [0, 9]],
    // Ящики обходят шахты 1, 5 и 9: сквозь них ингредиент не пролетит.
    blockers: [blocker("crate", rect(4, 3, 6, 4).concat(rect(4, 6, 6, 7)), 1), blocker("stone", [[0, 3], [0, 7]])],
  }),
  make(39, 5, "Последняя свеча", {
    rows: 12, cols: 11, moves: 38, kinds: CASTLE,
    objectives: [
      { type: "blocker", kind: "ice", count: 12 },
      { type: "blocker", kind: "chains", count: 2 },
      { type: "collect", kind: "rose", count: 36 },
    ],
    blockers: [
      blocker("ice", columns(11, 12, [1, 9]), 2),
      blocker("chains", rect(5, 4, 6, 6), 1),
    ],
    hint: "Лёд держит фишку: бей совпадением рядом и пробивай цепи ракетами.",
  }),
  make(40, 5, "Тень замка", {
    rows: 11, cols: 11, moves: 42, kinds: CASTLE,
    objectives: [
      { type: "ingredient", count: 1 },
      { type: "blocker", kind: "slime", count: 16 },
      { type: "score", target: 24000 },
    ],
    ingredientCells: [[0, 3], [0, 8]],
    blockers: [
      blocker("slime", without(diamond(11, 11, 3), [[5, 5]]), 1),
      blocker("stone", [[0, 0], [0, 10], [10, 0], [10, 10], [5, 5]], 1),
      blocker("lock", without(frame(11, 11).filter(([, c], i) => i % 4 === 0 && c !== 3 && c !== 8), corners(11, 11))),
    ],
    slime: { perMove: 2 },
    hint: "Финал главы: три цели сразу. Комбинуй призму с бомбой.",
  }),

  // ── Вставные уровни 41–75: продолжение глав (id не пересекаются со старыми) ──
  // Глава 1, позиции 9–15
  make(41, 1, "Белый мох", {
    rows: 8, cols: 8, moves: 26, kinds: GARDEN,
    objectives: [{ type: "blocker", kind: "ice", count: 20 }, { type: "collect", kind: "apple", count: 24 }],
    blockers: [blocker("ice", bands(8, 8, [2, 5, 7]), 1)],
  }),
  make(42, 1, "Розовый лабиринт", {
    rows: 9, cols: 9, moves: 27, kinds: GARDEN,
    objectives: [{ type: "collect", kind: "rose", count: 40 }, { type: "blocker", kind: "lock", count: 8 }],
    blockers: [blocker("lock", [[1, 3], [3, 3], [5, 5], [7, 5], [3, 7], [5, 1], [1, 7], [7, 1]])],
  }),
  make(43, 1, "Ледяной ручей", {
    rows: 9, cols: 9, moves: 28, kinds: GARDEN,
    objectives: [{ type: "blocker", kind: "ice", count: 18 }, { type: "collect", kind: "potion", count: 26 }],
    blockers: [blocker("ice", columns(9, 9, [0, 8]), 2)],
    hint: "Двухслойный лёд трескается не с первого удара.",
  }),
  make(44, 1, "Яблочный град", {
    rows: 9, cols: 9, moves: 28, kinds: GARDEN,
    objectives: [{ type: "collect", kind: "apple", count: 52 }, { type: "score", target: 40000 }],
    blockers: [blocker("ice", rect(3, 3, 5, 5), 1)],
  }),
  make(45, 1, "Ключи от оранжереи", {
    rows: 9, cols: 9, moves: 30, kinds: GARDEN,
    objectives: [{ type: "collect", kind: "key", count: 38 }, { type: "blocker", kind: "lock", count: 12 }],
    blockers: [blocker("lock", without(every(checker(9, 9, 0), 2), bands(9, 9, [4]))), blocker("ice", bands(9, 9, [4]), 1)],
  }),
  make(46, 1, "Живая изгородь", {
    rows: 10, cols: 9, moves: 30, kinds: GARDEN,
    objectives: [{ type: "collect", kind: "mirror", count: 30 }, { type: "blocker", kind: "ice", count: 16 }],
    blockers: [blocker("ice", diamondRing(10, 9, 3), 1)],
  }),
  make(47, 1, "Страж сада", {
    rows: 10, cols: 10, moves: 34, kinds: GARDEN,
    objectives: [
      { type: "collect", kind: "apple", count: 46 },
      { type: "collect", kind: "rose", count: 46 },
      { type: "blocker", kind: "lock", count: 10 },
    ],
    blockers: [
      blocker("lock", without(frame(10, 10).filter((_, i) => i % 3 === 0), bands(10, 10, [3, 6]))),
      blocker("ice", bands(10, 10, [3, 6]), 1),
    ],
    hint: "Финал сада: три цели. Ракеты чистят ряд, бомбы — площадь.",
  }),

  // Глава 2, позиции 9–15
  make(48, 2, "Винтовая лестница", {
    rows: 10, cols: 7, moves: 28, kinds: TOWER,
    objectives: [{ type: "blocker", kind: "crate", count: 14 }],
    blockers: [blocker("crate", columns(7, 10, [1, 3, 5]).filter((_, i) => i % 3 !== 2), 2)],
  }),
  make(49, 2, "Зазеркалье", {
    rows: 9, cols: 9, moves: 28, kinds: TOWER,
    objectives: [{ type: "collect", kind: "mirror", count: 40 }, { type: "blocker", kind: "bubble", count: 9 }],
    blockers: [blocker("bubble", [[2, 2], [2, 6], [6, 2], [6, 6], [3, 4], [5, 4], [4, 3], [4, 5], [2, 4]])],
  }),
  make(50, 2, "Тронный переворот", {
    rows: 9, cols: 9, moves: 30, kinds: TOWER,
    objectives: [{ type: "blocker", kind: "lock", count: 18 }, { type: "blocker", kind: "crate", count: 7 }],
    blockers: [
      blocker("lock", without(every(checker(9, 9, 1), 2), rect(3, 3, 5, 5))),
      blocker("crate", rect(3, 3, 5, 5), 2),
    ],
  }),
  make(51, 2, "Бальный зал", {
    rows: 10, cols: 10, moves: 30, kinds: TOWER,
    objectives: [{ type: "score", target: 46000 }],
    blockers: [blocker("bubble", diamondRing(10, 10, 3), 1)],
    hint: "Пузыри лопаются каскадом: один разбил — соседние сыплются.",
  }),
  make(52, 2, "Сундуки в башне", {
    rows: 10, cols: 9, moves: 32, kinds: TOWER,
    objectives: [{ type: "blocker", kind: "crate", count: 16 }, { type: "collect", kind: "crown", count: 30 }],
    blockers: [blocker("crate", checker(10, 9, 0).slice(0, 26), 2)],
  }),
  make(53, 2, "Паутина на окнах", {
    rows: 11, cols: 8, moves: 32, kinds: TOWER,
    objectives: [{ type: "blocker", kind: "bubble", count: 10 }, { type: "blocker", kind: "lock", count: 4 }],
    blockers: [
      blocker("bubble", columns(8, 11, [0, 7]).filter((_, i) => i % 2 === 0), 1),
      blocker("lock", [[5, 2], [5, 5], [3, 3], [3, 4]]),
    ],
  }),
  make(54, 2, "Королева башни", {
    rows: 10, cols: 10, moves: 36, kinds: TOWER,
    objectives: [
      { type: "collect", kind: "mirror", count: 44 },
      { type: "collect", kind: "crown", count: 44 },
      { type: "blocker", kind: "crate", count: 12 },
    ],
    blockers: [blocker("crate", rect(1, 1, 3, 3).concat(rect(6, 6, 8, 8)), 2)],
    hint: "Финал башни: призму держи на два цвета сразу.",
  }),

  // Глава 3, позиции 9–15
  make(55, 3, "Дровяной завал", {
    rows: 10, cols: 9, moves: 30, kinds: FOREST,
    objectives: [{ type: "blocker", kind: "crate", count: 12 }, { type: "blocker", kind: "chains", count: 2 }],
    blockers: [
      blocker("crate", rect(2, 2, 4, 6), 2),
      blocker("chains", band(9, 7), 1),
    ],
  }),
  make(56, 3, "Каменный поток", {
    rows: 9, cols: 9, moves: 30, kinds: FOREST,
    objectives: [{ type: "collect", kind: "key", count: 28 }],
    blockers: [blocker("stone", [[1, 2], [2, 2], [3, 2], [5, 6], [6, 6], [7, 6], [4, 4]])],
    hint: "Камень вечен: обходи его каскадами, не пытайся разбить.",
  }),
  make(57, 3, "Смоляной разлив", {
    rows: 10, cols: 10, moves: 32, kinds: FOREST,
    objectives: [{ type: "blocker", kind: "slime", count: 16 }],
    blockers: [blocker("slime", [[2, 2], [2, 7], [7, 2], [7, 7]], 1)],
    slime: { perMove: 2 },
  }),
  make(58, 3, "Медвежья тропа", {
    rows: 11, cols: 7, moves: 30, kinds: FOREST,
    objectives: [{ type: "collect", kind: "wand", count: 28 }, { type: "blocker", kind: "chains", count: 3 }],
    blockers: [blocker("chains", [[3, 3], [6, 3], [9, 3]], 1)],
  }),
  make(59, 3, "Рубка", {
    rows: 10, cols: 10, moves: 34, kinds: FOREST,
    objectives: [{ type: "blocker", kind: "crate", count: 16 }, { type: "blocker", kind: "chains", count: 3 }],
    blockers: [
      blocker(
        "crate",
        without(checker(10, 10, 0).slice(0, 28), columns(10, 10, [4, 5]).filter((_, i) => i % 3 === 0)),
        2,
      ),
      blocker("chains", columns(10, 10, [4, 5]).filter((_, i) => i % 3 === 0), 1),
    ],
  }),
  make(60, 3, "Чаща", {
    rows: 10, cols: 9, moves: 34, kinds: FOREST,
    objectives: [
      { type: "blocker", kind: "slime", count: 12 },
      { type: "collect", kind: "potion", count: 30 },
    ],
    blockers: [blocker("slime", diamond(10, 9, 2), 1), blocker("stone", [[0, 0], [0, 8], [9, 0], [9, 8]])],
    slime: { perMove: 2 },
  }),
  make(61, 3, "Лесной великан", {
    rows: 11, cols: 11, moves: 38, kinds: FOREST,
    objectives: [
      { type: "blocker", kind: "chains", count: 4 },
      { type: "blocker", kind: "crate", count: 14 },
      { type: "collect", kind: "key", count: 30 },
    ],
    blockers: [
      blocker("chains", rect(5, 4, 5, 6).concat([[9, 5]]), 1),
      blocker("crate", frame(11, 11).filter((_, i) => i % 2 === 0), 2),
    ],
    hint: "Финал леса: цепи рвутся только взрывом, цели считаются вместе.",
  }),

  // Глава 4, позиции 9–15
  make(62, 4, "Грибная пора", {
    rows: 10, cols: 8, moves: 30, kinds: CAVE,
    objectives: [{ type: "blocker", kind: "slime", count: 18 }],
    blockers: [blocker("slime", [[1, 1], [1, 6], [8, 1], [8, 6], [4, 3], [5, 4]], 1)],
    slime: { perMove: 2 },
  }),
  make(63, 4, "Кристальный обвал", {
    rows: 9, cols: 9, moves: 30, kinds: CAVE,
    objectives: [{ type: "collect", kind: "mirror", count: 36 }, { type: "blocker", kind: "crate", count: 8 }],
    blockers: [blocker("crate", diamond(9, 9, 2), 2)],
  }),
  make(64, 4, "Ущелье", {
    rows: 12, cols: 6, moves: 32, kinds: CAVE,
    objectives: [{ type: "collect", kind: "key", count: 30 }],
    blockers: [blocker("stone", columns(6, 12, [0, 5]).filter((_, i) => i % 4 !== 3), 1)],
  }),
  make(65, 4, "Котловина", {
    rows: 10, cols: 10, moves: 34, kinds: CAVE,
    objectives: [{ type: "blocker", kind: "ice", count: 26 }, { type: "blocker", kind: "slime", count: 8 }],
    blockers: [
      blocker("ice", bands(10, 10, [1, 4, 7]), 2),
      blocker("slime", [[0, 0], [0, 9], [9, 0], [9, 9]], 1),
    ],
    slime: { perMove: 1 },
  }),
  make(66, 4, "Золотая жила", {
    rows: 10, cols: 10, moves: 32, kinds: CAVE,
    objectives: [{ type: "score", target: 50000 }, { type: "blocker", kind: "crate", count: 12 }],
    blockers: [blocker("crate", columns(10, 10, [2, 7]), 2)],
    hint: "Каскады множат счёт: не гаси поле, жди цепочку.",
  }),
  make(67, 4, "Логово ящера", {
    rows: 11, cols: 9, moves: 36, kinds: CAVE,
    objectives: [{ type: "blocker", kind: "slime", count: 24 }, { type: "blocker", kind: "lock", count: 8 }],
    blockers: [
      blocker("slime", rect(3, 2, 7, 6).filter((_, i) => i % 3 !== 2), 1),
      blocker("lock", [[1, 1], [1, 7], [9, 1], [9, 7], [5, 1], [5, 7], [1, 4], [9, 4]]),
    ],
    slime: { perMove: 3 },
  }),
  make(68, 4, "Сердце пещеры", {
    rows: 11, cols: 11, moves: 40, kinds: CAVE,
    objectives: [
      { type: "collect", kind: "apple", count: 50 },
      { type: "blocker", kind: "slime", count: 20 },
      { type: "blocker", kind: "chains", count: 2 },
    ],
    blockers: [
      blocker("slime", diamond(11, 11, 2), 1),
      blocker("chains", [[0, 5], [10, 5]], 1),
      blocker("stone", [[5, 0], [5, 10]]),
    ],
    slime: { perMove: 2 },
    hint: "Финал пещеры: слизь отступает только из центра — бей призмой.",
  }),

  // Глава 5, позиции 9–15
  make(69, 5, "Тёмный ход", {
    rows: 10, cols: 9, moves: 32, kinds: CASTLE,
    objectives: [{ type: "ingredient", count: 1 }, { type: "blocker", kind: "lock", count: 10 }],
    ingredientCells: [[0, 4]],
    blockers: [blocker("lock", [[4, 2], [4, 6], [6, 1], [6, 3], [6, 5], [6, 7], [8, 4], [2, 4], [2, 2], [2, 6]])],
    hint: "Светящуюся фишку вниз ведут чистые шахты: замки по бокам не мешают.",
  }),
  make(70, 5, "Колодец теней", {
    rows: 10, cols: 10, moves: 36, kinds: CASTLE,
    objectives: [{ type: "ingredient", count: 1 }, { type: "blocker", kind: "ice", count: 10 }],
    ingredientCells: [[0, 4]],
    blockers: [blocker("ice", columns(10, 10, [0, 9]).filter((_, i) => i % 2 !== 1), 2)],
    hint: "Шахта посередине свободна: чисти боковой лёд и веди фишку вниз.",
  }),
  make(71, 5, "Горгульи", {
    rows: 11, cols: 9, moves: 34, kinds: CASTLE,
    objectives: [{ type: "blocker", kind: "crate", count: 16 }, { type: "collect", kind: "crown", count: 30 }],
    blockers: [
      blocker("crate", [[1, 1], [1, 7], [3, 3], [3, 5], [5, 1], [5, 7], [7, 3], [7, 5], [9, 1], [9, 7], [2, 4], [4, 2], [4, 6], [6, 4], [8, 2], [8, 6]], 2),
      blocker("stone", [[0, 0], [0, 8], [10, 0], [10, 8]]),
    ],
  }),
  make(72, 5, "Пиршество теней", {
    rows: 10, cols: 10, moves: 36, kinds: CASTLE,
    objectives: [{ type: "blocker", kind: "slime", count: 26 }, { type: "score", target: 30000 }],
    blockers: [blocker("slime", checker(10, 10, 0).slice(0, 20), 1)],
    slime: { perMove: 3 },
  }),
  make(73, 5, "Две шахты", {
    rows: 11, cols: 10, moves: 40, kinds: CASTLE,
    objectives: [{ type: "ingredient", count: 2 }, { type: "blocker", kind: "bubble", count: 10 }],
    ingredientCells: [[0, 2], [0, 7]],
    // Пузыри кладём в колонки 0,1,4,5,8,9 — шахты 2 и 7 остаются чистыми,
    // иначе ингредиент не пролетит и бот уровень не берёт.
    blockers: [blocker("bubble", [[2, 0], [2, 1], [2, 4], [2, 5], [2, 8], [2, 9], [4, 0], [4, 5], [4, 8], [6, 1], [6, 4], [6, 9]], 1)],
    hint: "Два ингредиента — две шахты: не давай пузырям закрыть выход.",
  }),
  make(74, 5, "Последний рубеж", {
    rows: 12, cols: 10, moves: 40, kinds: CASTLE,
    objectives: [
      { type: "collect", kind: "mirror", count: 42 },
      { type: "blocker", kind: "chains", count: 4 },
      { type: "blocker", kind: "ice", count: 12 },
    ],
    blockers: [
      blocker("chains", [[3, 2], [3, 7], [8, 2], [8, 7]], 1),
      blocker("ice", columns(10, 12, [0, 9]).filter((_, i) => i % 3 !== 2), 2),
    ],
  }),
  make(75, 5, "Кощей", {
    rows: 12, cols: 11, moves: 44, kinds: CASTLE,
    objectives: [
      { type: "ingredient", count: 2 },
      { type: "blocker", kind: "slime", count: 24 },
      { type: "blocker", kind: "lock", count: 8 },
    ],
    ingredientCells: [[0, 3], [0, 7]],
    blockers: [
      blocker("slime", without(diamond(12, 11, 3), [[6, 5]]), 1),
      blocker("lock", without(frame(12, 11).filter(([, c], i) => i % 4 === 0 && c !== 3 && c !== 7), corners(12, 11))),
      blocker("stone", [[0, 0], [0, 10], [11, 0], [11, 10], [6, 5]], 1),
    ],
    slime: { perMove: 2 },
    hint: "Финал игры: иголка, яйцо, ларец — всё сразу. Призму береги для слизи.",
  }),
];

export const LEVELS_PER_CHAPTER = 15;

export function levelsOfChapter(chapter: number): LevelDef[] {
  return LEVELS.filter((l) => l.chapter === chapter);
}

/**
 * Порядок прохождения: главы подряд, внутри главы вставные id идут после
 * исторических. Сейвы хранят frontier в id, но сравнивать id нельзя —
 * сравнивай позиции здесь.
 */
export const PROGRESSION: LevelDef[] = CHAPTERS.flatMap((c) => levelsOfChapter(c.id));

const POS_BY_ID = new Map(PROGRESSION.map((l, i) => [l.id, i]));

export function progressionIndex(id: number): number {
  return POS_BY_ID.get(id) ?? -1;
}

/** Следующий по тропе id; null — если уровня нет в кампании или он последний. */
export function nextLevelId(id: number): number | null {
  const i = POS_BY_ID.get(id);
  return i === undefined || i + 1 >= PROGRESSION.length ? null : PROGRESSION[i + 1].id;
}

export function getLevel(id: number): LevelDef | undefined {
  return LEVELS.find((l) => l.id === id);
}
