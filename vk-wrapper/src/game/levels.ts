import { BOARD_COLS, BOARD_ROWS, type LevelDef, type TileKind } from "./types";
import { band, bands, blocker, checker, columns, corners, diamond, diamondRing, every, frame, rect, without } from "./levelKit";
import { GENERATED_LEVELS } from "./levelsGenerated";

export interface ChapterDef {
  id: number;
  name: string;
  subtitle: string;
  /** Градиент карты главы и тон фона поля. */
  sky: [number, number];
  accent: number;
}

export const CHAPTERS: ChapterDef[] = [
  { id: 1, name: "Заколдованный сад", subtitle: "Первые грибы и лёд", sky: [0x7ad4ff, 0x2f8f5e], accent: 0x46c02f },
  { id: 2, name: "Башня принцесс", subtitle: "Замки, ящики и мёд", sky: [0xffd1f0, 0xa05ad6], accent: 0xf2b21a },
  { id: 3, name: "Лес лесоруба", subtitle: "Цепи, камень и фонари", sky: [0xbfe9a8, 0x1f5c3a], accent: 0x8a5a2b },
  { id: 4, name: "Пещера дракона", subtitle: "Слизь и жёлуди в шахтах", sky: [0xffb27a, 0x5c1f2a], accent: 0xe5342f },
  { id: 5, name: "Замок теней", subtitle: "Яйца и всё сразу", sky: [0xc9b6ff, 0x241238], accent: 0xa05ad6 },
];

const GARDEN: TileKind[] = ["apple", "rose", "potion", "key", "mirror"];
const TOWER: TileKind[] = ["apple", "crown", "mirror", "key", "potion", "wand"];
const FOREST: TileKind[] = ["apple", "crown", "mirror", "key", "potion", "wand", "rose"];
const CAVE: TileKind[] = ["apple", "mirror", "key", "potion", "wand", "rose"];
const CASTLE: TileKind[] = ["apple", "crown", "mirror", "key", "potion", "wand", "rose"];

interface Shape {
  moves: number;
  /** Уровень «на время»: бесконечные ходы и отведённые секунды (см. TIMED). */
  timeSec?: number;
  kinds: TileKind[];
  objectives: LevelDef["objectives"];
  blockers?: LevelDef["blockers"];
  items?: LevelDef["items"];
  slime?: { perMove: number };
  hint?: string;
}

function make(id: number, chapter: number, name: string, shape: Shape): LevelDef {
  return { id, chapter, name, ...shape, rows: BOARD_ROWS, cols: BOARD_COLS };
}

/**
 * Рукописные уровни, по 15 на главу; последний в главе — её финал. Механики
 * открываются по главам: лёд → замки → ящики → цепи и камень → слизь → ингредиенты.
 * Id 1–40 исторические (на них написаны сейвы), вставные 41–75 идут внутри своей
 * главы после восьмого: порядок прохождения задаёт PROGRESSION, а не id.
 */
const HAND: LevelDef[] = [
  // ── Глава 1. Заколдованный сад ────────────────────────────────────────────
  make(1, 1, "Первая грядка", {
    moves: 22, kinds: GARDEN.slice(0, 4),
    objectives: [{ type: "collect", kind: "apple", count: 20 }],
    hint: "Собери 20 яблок. Собирай по три и больше.",
  }),
  make(2, 1, "Роса на розах", {
    moves: 24, kinds: GARDEN.slice(0, 4),
    objectives: [{ type: "collect", kind: "rose", count: 24 }],
  }),
  make(3, 1, "Ледяная клумба", {
    moves: 24, kinds: GARDEN,
    objectives: [{ type: "blocker", kind: "ice", count: 16 }],
    blockers: [blocker("ice", bands([1, 3, 5]), 1)],
    hint: "Лёд трескается от совпадения рядом. Замороженную фишку не повернуть.",
  }),
  make(4, 1, "Четыре в ряд", {
    moves: 22, kinds: GARDEN,
    objectives: [{ type: "collect", kind: "potion", count: 34 }],
    hint: "Собери линию из четырёх — получишь ракету.",
  }),
  make(5, 1, "Квадрат силы", {
    moves: 24, kinds: GARDEN,
    objectives: [{ type: "blocker", kind: "ice", count: 16 }],
    blockers: [blocker("ice", rect(2, 1, 3, 4).concat(rect(5, 2, 6, 5)), 2)],
    hint: "Квадрат 2×2 рождает бомбу.",
  }),
  make(6, 1, "Садовый сторож", {
    moves: 26, kinds: GARDEN,
    objectives: [{ type: "collect", kind: "key", count: 34 }, { type: "blocker", kind: "lock", count: 6 }],
    blockers: [blocker("lock", [[2, 1], [2, 5], [6, 1], [6, 5], [3, 3], [5, 3]])],
  }),
  make(7, 1, "Угол и крест", {
    moves: 26, kinds: GARDEN,
    objectives: [{ type: "score", target: 38000 }],
    blockers: [blocker("ice", diamondRing(3), 1)],
    hint: "Угол L даёт супер-ракету: сносит ряд и столбец целиком.",
  }),
  make(8, 1, "Королева сада", {
    moves: 28, kinds: GARDEN,
    objectives: [{ type: "collect", kind: "apple", count: 40 }, { type: "collect", kind: "rose", count: 40 }],
    blockers: [
      // Две полосы льда вместо трёх: каждая замороженная клетка держит фишку,
      // которая не крутится и не падает, а при трёх полосах плюс замок по рамке
      // на поле оставалось меньше половины живых клеток.
      blocker("lock", without(frame().filter((_, i) => i % 3 === 0), bands([3, 5]))),
      blocker("ice", bands([3, 5]), 1),
    ],
  }),

  // ── Глава 2. Башня принцесс ───────────────────────────────────────────────
  make(9, 2, "Лестница", {
    moves: 26, kinds: TOWER,
    objectives: [{ type: "blocker", kind: "crate", count: 10 }],
    blockers: [blocker("crate", columns([1, 3, 5]).filter((_, i) => i % 2 === 0), 2)],
    hint: "Ящик крошится за два удара: совпадение рядом или взрыв.",
  }),
  make(10, 2, "Зеркальный холл", {
    moves: 26, kinds: TOWER,
    objectives: [{ type: "collect", kind: "mirror", count: 30 }],
    blockers: [blocker("ice", columns([0, 6]), 2)],
  }),
  make(11, 2, "Пять в ряд", {
    moves: 26, kinds: TOWER,
    objectives: [{ type: "collect", kind: "crown", count: 42 }],
    hint: "Линия из пяти — призма. Меняй её с любым цветом, и цвет исчезнет.",
  }),
  make(12, 2, "Тюрьма стражи", {
    moves: 30, kinds: TOWER,
    objectives: [{ type: "blocker", kind: "lock", count: 16 }],
    blockers: [blocker("lock", every(checker(0), 2))],
    hint: "Замок держит два удара: сначала трескается, потом падает.",
  }),
  make(13, 2, "Кладовая", {
    moves: 28, kinds: TOWER,
    objectives: [{ type: "blocker", kind: "crate", count: 10 }, { type: "collect", kind: "potion", count: 22 }],
    blockers: [blocker("crate", rect(3, 1, 5, 4), 2)],
  }),
  make(14, 2, "Бал-маскарад", {
    moves: 28, kinds: TOWER,
    objectives: [{ type: "score", target: 18000 }],
    blockers: [blocker("bubble", diamondRing(2), 1)],
    hint: "Пузырь лопается от совпадения по соседству.",
  }),
  make(15, 2, "Комната пряжи", {
    moves: 30, kinds: TOWER,
    objectives: [{ type: "blocker", kind: "ice", count: 20 }, { type: "blocker", kind: "lock", count: 3 }],
    blockers: [blocker("ice", bands([0, 2, 4]), 2), blocker("lock", [[6, 1], [6, 5], [7, 1], [7, 5]])],
  }),
  make(16, 2, "Принцесса-дракон", {
    moves: 32, kinds: TOWER,
    objectives: [{ type: "collect", kind: "mirror", count: 42 }, { type: "collect", kind: "crown", count: 42 }],
    blockers: [blocker("crate", corners(), 2), blocker("bubble", every(checker(1), 3), 1)],
  }),

  // ── Глава 3. Лес лесоруба ─────────────────────────────────────────────────
  make(17, 3, "Просека", {
    moves: 26, kinds: FOREST,
    objectives: [{ type: "blocker", kind: "chains", count: 2 }],
    blockers: [blocker("chains", band(4), 1)],
    hint: "Цепи держат клетку пустой — взрыви их ракетой.",
  }),
  make(18, 3, "Валун", {
    moves: 28, kinds: FOREST,
    objectives: [{ type: "collect", kind: "key", count: 22 }],
    blockers: [blocker("stone", [[2, 1], [2, 5], [6, 1], [6, 5], [4, 3]])],
    hint: "Камень не разрушается никогда — он меняет физику падения.",
  }),
  make(19, 3, "Смоляные котлы", {
    moves: 28, kinds: FOREST,
    objectives: [{ type: "blocker", kind: "slime", count: 8 }],
    blockers: [blocker("slime", [[4, 3], [3, 2], [5, 4]], 1)],
    slime: { perMove: 1 },
    hint: "Слизь расползается каждый ход. Не давай ей занять всё поле.",
  }),
  make(20, 3, "Паутина стволов", {
    moves: 30, kinds: FOREST,
    objectives: [{ type: "blocker", kind: "chains", count: 3 }, { type: "collect", kind: "wand", count: 20 }],
    blockers: [blocker("chains", columns([1, 5]), 1)],
  }),
  make(21, 3, "Завал", {
    moves: 30, kinds: FOREST,
    objectives: [{ type: "blocker", kind: "crate", count: 12 }, { type: "blocker", kind: "chains", count: 2 }],
    blockers: [blocker("crate", without(checker(0), band(8)).slice(0, 21), 2), blocker("chains", band(8), 1)],
  }),
  make(22, 3, "Топь", {
    moves: 32, kinds: FOREST,
    objectives: [{ type: "score", target: 19000 }],
    blockers: [blocker("slime", diamond(2), 1), blocker("stone", corners())],
    slime: { perMove: 2 },
  }),
  make(23, 3, "Волчья тропа", {
    moves: 30, kinds: FOREST,
    objectives: [{ type: "collect", kind: "potion", count: 26 }],
    blockers: [blocker("ice", columns([0, 6]), 2), blocker("chains", [[4, 3]], 1)],
  }),
  make(24, 3, "Медвежий берлог", {
    moves: 34, kinds: FOREST,
    objectives: [{ type: "blocker", kind: "chains", count: 2 }, { type: "blocker", kind: "crate", count: 10 }],
    blockers: [blocker("chains", rect(3, 2, 4, 3), 1), blocker("crate", frame().filter((_, i) => i % 2 === 0), 2)],
  }),

  // ── Глава 4. Пещера дракона ───────────────────────────────────────────────
  make(25, 4, "Первое дыхание", {
    moves: 28, kinds: CAVE,
    objectives: [{ type: "blocker", kind: "slime", count: 20 }],
    blockers: [blocker("slime", rect(3, 2, 5, 4), 1)],
    slime: { perMove: 2 },
  }),
  make(26, 4, "Узкий ход", {
    moves: 30, kinds: CAVE,
    objectives: [{ type: "collect", kind: "apple", count: 42 }],
    // Каменные стены сужают поле до двух проходов, а свечи в этих проходах торопят:
    // фитиль короче бюджета, поэтому ход просто так не потратить. Урок — гасить
    // совпадением рядом, а не догонять цель вслепую.
    blockers: [blocker("stone", columns([0, 6]), 1), blocker("candle", [[2, 3], [6, 3]], 1, 14)],
    hint: "Свеча горит каждый ход: собери совпадение рядом и погаси её. Догорит — забег проигран, сколько бы ходов ни осталось.",
  }),
  make(27, 4, "Лавовая ванна", {
    moves: 32, kinds: CAVE,
    objectives: [{ type: "blocker", kind: "ice", count: 24 }, { type: "blocker", kind: "slime", count: 8 }],
    blockers: [blocker("ice", bands([1, 3, 5, 7]), 2), blocker("slime", corners(), 1)],
    slime: { perMove: 1 },
  }),
  make(28, 4, "Сокровищница", {
    moves: 30, kinds: CAVE,
    objectives: [{ type: "collect", kind: "key", count: 36 }, { type: "score", target: 24000 }],
    blockers: [blocker("crate", diamond(2), 2)],
  }),
  make(29, 4, "Клетка героя", {
    moves: 34, kinds: CAVE,
    objectives: [{ type: "blocker", kind: "lock", count: 16 }],
    blockers: [blocker("lock", without(every(checker(1), 2), [[4, 3]])), blocker("chains", [[4, 3]], 1)],
  }),
  make(30, 4, "Драконий зев", {
    moves: 34, kinds: CAVE,
    objectives: [{ type: "blocker", kind: "slime", count: 24 }],
    blockers: [blocker("slime", diamond(3), 1), blocker("stone", corners())],
    slime: { perMove: 3 },
    hint: "Держи слизь в центре и жги её бомбами.",
  }),
  make(31, 4, "Раскалённый свод", {
    moves: 32, kinds: CAVE,
    objectives: [{ type: "collect", kind: "mirror", count: 32 }, { type: "blocker", kind: "chains", count: 3 }],
    blockers: [blocker("chains", band(3).concat(band(6)), 1)],
  }),
  make(32, 4, "Дракон", {
    moves: 38, kinds: CAVE,
    objectives: [{ type: "score", target: 28000 }, { type: "blocker", kind: "crate", count: 12 }],
    // Шахматное поле ящиков, но не сплошь: каждая клетка без фишки отнимает ход,
    // а при 30 мёртвых клетках из 63 на поле не остаётся живых линий.
    blockers: [blocker("crate", checker(0).slice(0, 26), 2), blocker("slime", [[4, 3]], 1)],
    slime: { perMove: 2 },
  }),

  // ── Глава 5. Замок теней ──────────────────────────────────────────────────
  make(33, 5, "Первый ключ", {
    moves: 24, kinds: CASTLE,
    objectives: [{ type: "item", kind: "acorn", count: 1 }],
    items: [{ kind: "acorn", cells: [[0, 3]] }],
    blockers: [blocker("ice", [[6, 0], [6, 1], [6, 2], [6, 4], [6, 5], [6, 6]], 2)],
    hint: "Жёлудь спускают свопом: меняй его с фишкой под ним и вычищай ряд ниже.",
  }),
  make(34, 5, "Лестница вниз", {
    moves: 30, kinds: CASTLE,
    objectives: [{ type: "item", kind: "acorn", count: 2 }],
    items: [{ kind: "acorn", cells: [[0, 1], [0, 5]] }],
    blockers: [blocker("stone", rect(2, 3, 6, 3))],
    hint: "Камень не бьётся: две боковые шахты свободны, веди жёлуди по ним.",
  }),
  make(35, 5, "Зеркальный лабиринт", {
    moves: 32, kinds: CASTLE,
    objectives: [{ type: "item", kind: "egg", count: 2 }, { type: "blocker", kind: "bubble", count: 12 }],
    items: [{ kind: "egg", cells: [[0, 2], [0, 6]] }],
    blockers: [blocker("bubble", without(every(checker(0), 2), columns([2, 6])), 1)],
    hint: "Яйцо не разбить — только донести. Пузыри по бокам мешают каскадам.",
  }),
  make(36, 5, "Тронный зал", {
    moves: 32, kinds: CASTLE,
    objectives: [{ type: "collect", kind: "crown", count: 30 }, { type: "blocker", kind: "lock", count: 7 }],
    blockers: [blocker("lock", diamond(2)), blocker("chains", rect(0, 0, 0, 2), 1)],
  }),
  make(37, 5, "Пепел и слизь", {
    moves: 34, kinds: CASTLE,
    objectives: [{ type: "blocker", kind: "slime", count: 28 }, { type: "score", target: 22000 }],
    blockers: [blocker("slime", checker(1), 1)],
    slime: { perMove: 3 },
  }),
  make(38, 5, "Двенадцать узников", {
    moves: 40, kinds: CASTLE,
    objectives: [{ type: "item", kind: "acorn", count: 3 }],
    items: [{ kind: "acorn", cells: [[0, 0], [0, 3], [0, 6]] }],
    blockers: [blocker("crate", rect(4, 1, 6, 2).concat(rect(4, 4, 6, 5)), 1), blocker("stone", [[0, 2], [0, 4]])],
    hint: "Три шахты по краям и середине: ящики встанут на пути, их бей ракетами.",
  }),
  make(39, 5, "Последняя свеча", {
    moves: 38, kinds: CASTLE,
    objectives: [
      { type: "blocker", kind: "ice", count: 12 },
      { type: "blocker", kind: "chains", count: 2 },
      { type: "collect", kind: "rose", count: 36 },
    ],
    blockers: [
      blocker("ice", columns([1, 5]), 2),
      blocker("chains", rect(4, 2, 5, 4), 1),
    ],
    hint: "Лёд держит фишку: бей совпадением рядом и пробивай цепи ракетами.",
  }),
  make(40, 5, "Тень замка", {
    moves: 42, kinds: CASTLE,
    objectives: [
      { type: "item", kind: "egg", count: 2 },
      { type: "blocker", kind: "slime", count: 16 },
      { type: "score", target: 24000 },
    ],
    items: [{ kind: "egg", cells: [[0, 1], [0, 5]] }],
    blockers: [
      blocker("slime", without(diamond(3), columns([1, 5]).concat([[4, 3]])), 1),
      blocker("stone", corners().concat([[4, 3]]), 1),
      blocker("lock", every(without(frame(), corners().concat(columns([1, 5]), diamond(3))), 4)),
    ],
    slime: { perMove: 2 },
    hint: "Три цели сразу. Комбинуй призму с бомбой.",
  }),

  // ── Вставные уровни 41–75: продолжение глав (id не пересекаются со старыми) ──
  // Глава 1, позиции 9–15
  make(41, 1, "Грибница", {
    moves: 28, kinds: GARDEN,
    objectives: [{ type: "item", kind: "mushroom", count: 3 }, { type: "blocker", kind: "ice", count: 14 }],
    items: [{ kind: "mushroom", cells: [[4, 1], [4, 3], [4, 5]] }],
    blockers: [blocker("ice", bands([1, 3]), 1)],
    hint: "Гриб не фишка: растёт на своей клетке и бьётся совпадением рядом.",
  }),
  make(42, 1, "Розовый лабиринт", {
    moves: 27, kinds: GARDEN,
    objectives: [{ type: "collect", kind: "rose", count: 40 }, { type: "blocker", kind: "lock", count: 8 }],
    blockers: [blocker("lock", [[1, 2], [3, 2], [5, 4], [7, 4], [3, 5], [5, 1], [1, 5], [7, 1]])],
  }),
  make(43, 1, "Ледяной ручей", {
    moves: 28, kinds: GARDEN,
    objectives: [{ type: "blocker", kind: "ice", count: 18 }, { type: "collect", kind: "potion", count: 26 }],
    blockers: [blocker("ice", columns([0, 6]), 2)],
    hint: "Двухслойный лёд трескается не с первого удара.",
  }),
  make(44, 1, "Яблочный град", {
    moves: 28, kinds: GARDEN,
    objectives: [{ type: "collect", kind: "apple", count: 52 }, { type: "score", target: 40000 }],
    blockers: [blocker("ice", rect(3, 2, 5, 4), 1)],
  }),
  make(45, 1, "Ключи от оранжереи", {
    moves: 30, kinds: GARDEN,
    objectives: [{ type: "collect", kind: "key", count: 38 }, { type: "blocker", kind: "lock", count: 12 }],
    blockers: [blocker("lock", without(every(checker(0), 2), bands([4]))), blocker("ice", bands([4]), 1)],
  }),
  make(46, 1, "Живая изгородь", {
    moves: 30, kinds: GARDEN,
    objectives: [{ type: "collect", kind: "mirror", count: 30 }, { type: "blocker", kind: "ice", count: 16 }],
    // Первая свеча кампании: одна, фитиль в две трети бюджета — хватает на цель,
    // но тратить ходы впустую уже нельзя.
    blockers: [blocker("ice", diamondRing(3), 1), blocker("candle", [[0, 3]], 1, 20)],
    hint: "Свеча горит каждый ход. Собери совпадение рядом и погаси её, пока фитиль не догорел.",
  }),
  make(47, 1, "Страж сада", {
    moves: 34, kinds: GARDEN,
    objectives: [
      { type: "collect", kind: "apple", count: 46 },
      { type: "collect", kind: "rose", count: 46 },
      { type: "blocker", kind: "lock", count: 10 },
    ],
    blockers: [
      blocker("lock", [[0, 1], [0, 3], [0, 5], [2, 0], [2, 6], [5, 0], [5, 6], [8, 1], [8, 3], [8, 5]]),
      blocker("ice", bands([3, 6]), 1),
    ],
    hint: "Финал сада: три цели. Ракеты чистят ряд, бомбы — площадь.",
  }),

  // Глава 2, позиции 9–15
  make(48, 2, "Винтовая лестница", {
    moves: 30, kinds: TOWER,
    objectives: [{ type: "blocker", kind: "crate", count: 14 }, { type: "item", kind: "honey", count: 2 }],
    items: [{ kind: "honey", cells: [[0, 0], [0, 6]] }],
    blockers: [blocker("crate", columns([1, 3, 5]).filter((_, i) => i % 3 !== 2), 2)],
    hint: "Мёд тягучий: два слоя. Ящики в соседних шахтах бьются вместе с ним.",
  }),
  make(49, 2, "Зазеркалье", {
    moves: 28, kinds: TOWER,
    objectives: [{ type: "collect", kind: "mirror", count: 40 }, { type: "blocker", kind: "bubble", count: 9 }],
    blockers: [blocker("bubble", [[2, 1], [2, 5], [6, 1], [6, 5], [3, 3], [5, 3], [4, 2], [4, 4], [2, 3]])],
  }),
  make(50, 2, "Тронный переворот", {
    moves: 30, kinds: TOWER,
    objectives: [{ type: "blocker", kind: "lock", count: 18 }, { type: "blocker", kind: "crate", count: 6 }],
    blockers: [
      blocker("lock", without(checker(1), rect(3, 2, 5, 4)).filter((_, i) => i % 3 !== 2)),
      // Две колонны ящиков вместо квадрата 3×3: у сплошного блока середина
      // обставлена такими же ящиками со всех сторон и не бьётся ничем, кроме
      // прямой попадания взрывом — цель при шести разбиваемых недостижима.
      blocker("crate", [[3, 2], [4, 2], [5, 2], [3, 4], [4, 4], [5, 4]], 2),
    ],
  }),
  make(51, 2, "Бальный зал", {
    moves: 30, kinds: TOWER,
    objectives: [{ type: "score", target: 46000 }],
    blockers: [blocker("bubble", diamondRing(3), 1)],
    hint: "Пузыри лопаются каскадом: один разбил — соседние сыплются.",
  }),
  make(52, 2, "Сундуки в башне", {
    moves: 32, kinds: TOWER,
    objectives: [{ type: "blocker", kind: "crate", count: 16 }, { type: "collect", kind: "crown", count: 30 }],
    blockers: [blocker("crate", checker(0).slice(0, 26), 2)],
  }),
  make(53, 2, "Паутина на окнах", {
    moves: 32, kinds: TOWER,
    objectives: [{ type: "blocker", kind: "bubble", count: 10 }, { type: "blocker", kind: "lock", count: 4 }],
    blockers: [
      blocker("bubble", columns([0, 6]).filter(([r]) => r % 2 === 0), 1),
      blocker("lock", [[5, 1], [5, 5], [3, 2], [3, 4]]),
      blocker("candle", [[4, 3]], 1, 22),
    ],
    hint: "Свеча считает ходы, даже когда цель почти готова: погаси её ударом рядом.",
  }),
  make(54, 2, "Королева башни", {
    moves: 36, kinds: TOWER,
    objectives: [
      { type: "collect", kind: "mirror", count: 44 },
      { type: "collect", kind: "crown", count: 44 },
      { type: "blocker", kind: "crate", count: 12 },
    ],
    blockers: [blocker("crate", rect(1, 0, 3, 2).concat(rect(5, 4, 7, 6)), 2)],
    hint: "Финал башни: призму держи на два цвета сразу.",
  }),

  // Глава 3, позиции 9–15
  make(55, 3, "Дровяной завал", {
    moves: 30, kinds: FOREST,
    objectives: [{ type: "blocker", kind: "crate", count: 12 }, { type: "blocker", kind: "chains", count: 2 }],
    blockers: [
      blocker("crate", rect(2, 1, 4, 5), 2),
      blocker("chains", band(7), 1),
    ],
  }),
  make(56, 3, "Каменный поток", {
    moves: 34, kinds: FOREST,
    objectives: [{ type: "item", kind: "lantern", count: 2 }, { type: "collect", kind: "key", count: 24 }],
    items: [{ kind: "lantern", cells: [[0, 0], [0, 6]] }],
    blockers: [blocker("stone", [[1, 1], [2, 1], [3, 1], [5, 5], [6, 5], [7, 5], [4, 3]])],
    hint: "Камень вечен: обходи его каскадами. Фонарь разбивают только рядом.",
  }),
  make(57, 3, "Смоляной разлив", {
    moves: 32, kinds: FOREST,
    objectives: [{ type: "blocker", kind: "slime", count: 16 }],
    blockers: [blocker("slime", [[2, 1], [2, 5], [6, 1], [6, 5]], 1)],
    slime: { perMove: 2 },
  }),
  make(58, 3, "Медвежья тропа", {
    moves: 30, kinds: FOREST,
    objectives: [{ type: "collect", kind: "wand", count: 24 }, { type: "blocker", kind: "chains", count: 3 }],
    // Свеча стоит над цепями: сбивая цепи в колонне, игрок тушит её сам — урок
    // ложится на механику, которую он уже знает.
    blockers: [blocker("chains", [[2, 3], [4, 3], [6, 3]], 1), blocker("candle", [[0, 3]], 1, 20)],
    hint: "Свеча над цепями гаснет от того же удара, что рвёт их. Не тяни до последнего фитиля.",
  }),
  make(59, 3, "Рубка", {
    moves: 34, kinds: FOREST,
    objectives: [{ type: "blocker", kind: "crate", count: 16 }, { type: "blocker", kind: "chains", count: 3 }],
    blockers: [
      blocker(
        "crate",
        without(checker(0).slice(0, 26), columns([2, 4]).filter((_, i) => i % 3 === 0)),
        2,
      ),
      blocker("chains", columns([2, 4]).filter((_, i) => i % 3 === 0), 1),
    ],
  }),
  make(60, 3, "Чаща", {
    moves: 34, kinds: FOREST,
    objectives: [
      { type: "blocker", kind: "slime", count: 12 },
      { type: "collect", kind: "potion", count: 30 },
    ],
    blockers: [blocker("slime", diamond(2), 1), blocker("stone", corners())],
    slime: { perMove: 2 },
  }),
  make(61, 3, "Лесной великан", {
    moves: 38, kinds: FOREST,
    objectives: [
      { type: "blocker", kind: "chains", count: 4 },
      { type: "blocker", kind: "crate", count: 14 },
      { type: "collect", kind: "key", count: 30 },
    ],
    blockers: [
      blocker("chains", rect(4, 2, 4, 4).concat([[7, 3]]), 1),
      blocker("crate", frame().filter((_, i) => i % 2 === 0), 2),
    ],
    hint: "Финал леса: цепи рвутся только взрывом, цели считаются вместе.",
  }),

  // Глава 4, позиции 9–15
  make(62, 4, "Грибная пора", {
    moves: 34, kinds: CAVE,
    objectives: [{ type: "item", kind: "acorn", count: 1 }, { type: "blocker", kind: "slime", count: 16 }],
    items: [{ kind: "acorn", cells: [[0, 3]] }],
    blockers: [blocker("slime", [[1, 1], [1, 5], [7, 1], [7, 5], [3, 2], [5, 4]], 1)],
    slime: { perMove: 2 },
    hint: "Жёлудь спускают свопом по средней шахте; слизь её перекрывает — чисти.",
  }),
  make(63, 4, "Кристальный обвал", {
    moves: 30, kinds: CAVE,
    objectives: [{ type: "collect", kind: "mirror", count: 36 }, { type: "blocker", kind: "crate", count: 8 }],
    blockers: [blocker("crate", diamond(2), 2)],
  }),
  make(64, 4, "Ущелье", {
    moves: 32, kinds: CAVE,
    objectives: [{ type: "collect", kind: "key", count: 30 }],
    blockers: [blocker("stone", columns([0, 6]).filter(([r]) => r % 4 !== 3), 1)],
  }),
  make(65, 4, "Котловина", {
    moves: 34, kinds: CAVE,
    objectives: [{ type: "blocker", kind: "ice", count: 26 }, { type: "blocker", kind: "slime", count: 8 }],
    blockers: [
      blocker("ice", bands([1, 3, 5, 7]), 2),
      blocker("slime", corners(), 1),
    ],
    slime: { perMove: 1 },
  }),
  make(66, 4, "Золотая жила", {
    moves: 32, kinds: CAVE,
    objectives: [{ type: "score", target: 50000 }, { type: "blocker", kind: "crate", count: 12 }],
    blockers: [blocker("crate", columns([1, 5]), 2)],
    hint: "Каскады множат счёт: не гаси поле, жди цепочку.",
  }),
  make(67, 4, "Логово ящера", {
    moves: 36, kinds: CAVE,
    objectives: [{ type: "blocker", kind: "slime", count: 24 }, { type: "blocker", kind: "lock", count: 8 }],
    blockers: [
      blocker("slime", rect(2, 1, 6, 5).filter((_, i) => i % 3 !== 2), 1),
      blocker("lock", [[1, 1], [1, 5], [7, 1], [7, 5], [4, 0], [4, 6], [1, 3], [7, 3]]),
    ],
    slime: { perMove: 3 },
  }),
  make(68, 4, "Сердце пещеры", {
    moves: 40, kinds: CAVE,
    objectives: [
      { type: "collect", kind: "apple", count: 50 },
      { type: "blocker", kind: "slime", count: 20 },
      { type: "blocker", kind: "chains", count: 2 },
    ],
    blockers: [
      blocker("slime", diamond(2), 1),
      blocker("chains", [[0, 3], [8, 3]], 1),
      blocker("stone", [[4, 0], [4, 6]]),
    ],
    slime: { perMove: 2 },
    hint: "Финал пещеры: слизь отступает только из центра — бей призмой.",
  }),

  // Глава 5, позиции 9–15
  make(69, 5, "Тёмный ход", {
    moves: 32, kinds: CASTLE,
    objectives: [{ type: "item", kind: "acorn", count: 1 }, { type: "blocker", kind: "lock", count: 10 }],
    items: [{ kind: "acorn", cells: [[0, 3]] }],
    blockers: [blocker("lock", [[2, 1], [2, 5], [4, 1], [4, 5], [6, 0], [6, 2], [6, 4], [6, 6], [8, 2], [8, 4]])],
    hint: "Средняя шахта свободна: замки по бокам ей не мешают.",
  }),
  make(70, 5, "Колодец теней", {
    moves: 36, kinds: CASTLE,
    objectives: [{ type: "item", kind: "egg", count: 1 }, { type: "blocker", kind: "ice", count: 10 }],
    items: [{ kind: "egg", cells: [[0, 3]] }],
    blockers: [blocker("ice", columns([0, 6]).filter(([r]) => r % 2 === 0), 2)],
    hint: "Шахта посередине свободна: чисти боковой лёд и веди яйцо вниз.",
  }),
  make(71, 5, "Горгульи", {
    moves: 34, kinds: CASTLE,
    objectives: [{ type: "blocker", kind: "crate", count: 16 }, { type: "collect", kind: "crown", count: 30 }],
    blockers: [
      blocker("crate", [[1, 1], [1, 5], [3, 1], [3, 5], [5, 1], [5, 5], [7, 1], [7, 5], [3, 3], [5, 3], [2, 2], [4, 0], [4, 6], [6, 4], [8, 2], [8, 4]], 2),
      blocker("stone", corners()),
    ],
  }),
  make(72, 5, "Пиршество теней", {
    moves: 36, kinds: CASTLE,
    objectives: [{ type: "blocker", kind: "slime", count: 24 }, { type: "score", target: 25000 }],
    blockers: [blocker("slime", checker(0).slice(0, 18), 1)],
    slime: { perMove: 3 },
  }),
  make(73, 5, "Две шахты", {
    moves: 40, kinds: CASTLE,
    objectives: [{ type: "item", kind: "acorn", count: 2 }, { type: "blocker", kind: "bubble", count: 10 }],
    items: [{ kind: "acorn", cells: [[0, 2], [0, 4]] }],
    blockers: [blocker("bubble", [[2, 0], [2, 1], [2, 5], [2, 6], [4, 0], [4, 1], [4, 5], [4, 6], [6, 0], [6, 1], [6, 5], [6, 6]], 1)],
    hint: "Два жёлудя — две шахты: не давай пузырям закрыть выход.",
  }),
  make(74, 5, "Последний рубеж", {
    moves: 40, kinds: CASTLE,
    objectives: [
      { type: "collect", kind: "mirror", count: 42 },
      { type: "blocker", kind: "chains", count: 4 },
      { type: "blocker", kind: "ice", count: 12 },
    ],
    blockers: [
      blocker("chains", [[2, 2], [2, 4], [6, 2], [6, 4]], 1),
      blocker("ice", columns([0, 6]).filter(([r]) => r % 3 !== 2), 2),
    ],
  }),
  make(75, 5, "Кощей", {
    moves: 44, kinds: CASTLE,
    objectives: [
      { type: "item", kind: "egg", count: 2 },
      { type: "blocker", kind: "slime", count: 24 },
      { type: "blocker", kind: "lock", count: 8 },
    ],
    items: [{ kind: "egg", cells: [[0, 1], [0, 5]] }],
    blockers: [
      blocker("slime", without(diamond(3), columns([1, 5]).concat([[4, 3]])), 1),
      blocker("lock", without(frame().filter(([r, c]) => r % 2 === 0 && c % 2 === 0), corners().concat(columns([1, 5]), diamond(3)))),
      blocker("stone", corners().concat([[4, 3]]), 1),
    ],
    slime: { perMove: 2 },
    hint: "Финал игры: два яйца в боковых шахтах, слизь и замки. Призму береги для слизи.",
  }),
];

/**
 * Уровни «на время»: ходы не ограничены, но нужно набрать цель-очки за отведённые
 * секунды. Id 151–160 — по два на главу; в тропу главы они встают после плетения
 * (см. BY_CHAPTER), поэтому конвейер уроков и генерируемых уровней не сдвигается.
 * Цели очков калиброваны ботом: он набирает ~2500 очк./ход в саду (5 видов) и
 * ~600 в чаще/замке (7 видов); человеческий темп — примерно половина ботовой
 * ставки при 0,4–0,5 хода в секунду с учётом анимаций.
 */
const TIMED: LevelDef[] = [
  make(151, 1, "Пчелиный час", {
    moves: 1, timeSec: 60, kinds: GARDEN,
    objectives: [{ type: "score", target: 30000 }],
    hint: "Ходы не ограничены: набери 30 000 очков за 60 секунд.",
  }),
  make(152, 1, "Медовый закат", {
    moves: 1, timeSec: 75, kinds: GARDEN,
    objectives: [{ type: "score", target: 38000 }],
  }),
  make(153, 2, "Королевский час", {
    moves: 1, timeSec: 60, kinds: TOWER,
    objectives: [{ type: "score", target: 13000 }],
    hint: "Ходы не ограничены: набери 13 000 очков за 60 секунд.",
  }),
  make(154, 2, "Золотой полдень", {
    moves: 1, timeSec: 75, kinds: TOWER,
    objectives: [{ type: "score", target: 16000 }],
  }),
  make(155, 3, "Лесная пора", {
    moves: 1, timeSec: 65, kinds: FOREST,
    objectives: [{ type: "score", target: 8000 }],
    hint: "Ходы не ограничены: набери 8 000 очков за 65 секунд.",
  }),
  make(156, 3, "Сумерки в чаще", {
    moves: 1, timeSec: 85, kinds: FOREST,
    objectives: [{ type: "score", target: 10500 }],
  }),
  make(157, 4, "Драконий час", {
    moves: 1, timeSec: 65, kinds: CAVE,
    objectives: [{ type: "score", target: 13000 }],
    hint: "Ходы не ограничены: набери 13 000 очков за 65 секунд.",
  }),
  make(158, 4, "Пепельный час", {
    moves: 1, timeSec: 80, kinds: CAVE,
    objectives: [{ type: "score", target: 16000 }],
  }),
  make(159, 5, "Час теней", {
    moves: 1, timeSec: 70, kinds: CASTLE,
    objectives: [{ type: "score", target: 8500 }],
    hint: "Ходы не ограничены: набери 8 500 очков за 70 секунд.",
  }),
  make(160, 5, "Последний рассвет", {
    moves: 1, timeSec: 85, kinds: CASTLE,
    objectives: [{ type: "score", target: 10500 }],
  }),
];

/** Механики уровня — виды блокеров и предметов: по ним тропа знает, что уже объяснено. */
export function mechanicsOf(level: LevelDef): string[] {
  return [...new Set([...(level.blockers ?? []).map((g) => g.kind), ...(level.items ?? []).map((g) => g.kind)])];
}

/**
 * Тропа главы: рукописные уроки по порядку, а уровни конвейера вплетены между ними
 * примерно поровну. Подряд пятнадцатью они стояли стеной, и новая механика
 * следующего урока ждала за ней полглавы. Уровень конвейера встаёт только после
 * урока каждой своей механики; сразу после урока идут те, что её тренируют, но
 * из ближайших по сложности, чтобы не прыгнуть в конец главы. Финал — последним.
 */
function weave(hand: LevelDef[], generated: LevelDef[], known: Set<string>): LevelDef[] {
  const lessons = hand.slice(0, -1);
  const finale = hand[hand.length - 1];
  const pool = [...generated].sort((a, b) => a.id - b.id);
  const trail: LevelDef[] = [];
  const practice = new Map<string, number>();
  const take = (): boolean => {
    const open = pool.filter((l) => mechanicsOf(l).every((m) => known.has(m))).slice(0, 5);
    if (!open.length) return false;
    const due = [...practice.keys()].reverse().filter((m) => practice.get(m)! > 0);
    const pick = due.map((m) => open.find((l) => mechanicsOf(l).includes(m))).find((l) => l) ?? open[0];
    pool.splice(pool.indexOf(pick), 1);
    for (const m of mechanicsOf(pick)) if (practice.has(m)) practice.set(m, practice.get(m)! - 1);
    trail.push(pick);
    return true;
  };
  lessons.forEach((lesson, i) => {
    trail.push(lesson);
    const taught = mechanicsOf(lesson).filter((m) => !known.has(m));
    for (const m of taught) {
      known.add(m);
      practice.set(m, 2);
    }
    const want = Math.round(pool.length / (lessons.length - i)) + (taught.length ? 1 : 0);
    for (let n = 0; n < want && take(); n++);
  });
  for (const m of mechanicsOf(finale)) known.add(m);
  return [...trail, ...pool, finale];
}

const BY_CHAPTER = (() => {
  const known = new Set<string>();
  return new Map(
    CHAPTERS.map((c): [number, LevelDef[]] => {
      const trail = weave(HAND.filter((l) => l.chapter === c.id), GENERATED_LEVELS.filter((l) => l.chapter === c.id), known);
      const timed = TIMED.filter((l) => l.chapter === c.id);
      // Оба уровня встают в середину главы (после 11-го и 23-го); вставляем с
      // хвоста, чтобы первый splice не сдвинул индекс второго.
      if (timed.length === 2 && trail.length >= 24) {
        trail.splice(22, 0, timed[1]);
        trail.splice(10, 0, timed[0]);
      }
      return [c.id, trail];
    }),
  );
})();

export const LEVELS: LevelDef[] = CHAPTERS.flatMap((c) => BY_CHAPTER.get(c.id)!);

export function levelsOfChapter(chapter: number): LevelDef[] {
  return BY_CHAPTER.get(chapter) ?? [];
}

/**
 * Порядок прохождения: главы подряд, внутри главы — тропа из BY_CHAPTER. Сейвы
 * хранят frontier в id, но сравнивать id нельзя — сравнивай позиции здесь.
 */
export const PROGRESSION: LevelDef[] = LEVELS;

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
