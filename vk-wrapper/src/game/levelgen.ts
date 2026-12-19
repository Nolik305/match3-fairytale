import { mulberry32, hashSeed, shuffled, type Rng } from "./rng";
import {
  FROZEN_CEILING,
  allCells,
  cellKey,
  checkStructure,
  formById,
  frozenDeadCells,
  isSolidBlocker,
  occupiedCells,
  openCells,
  without,
  type Cells,
} from "./levelKit";
import { ITEMS } from "./constants";
import { SEEDS, bandAt, judge, rank, seedFor, targetAt } from "./balance";
import { auditSeeds } from "./bot";
import type { BlockerKind, ItemKind, LevelDef, Objective, TileKind } from "./types";
import { BOARD_COLS, BOARD_ROWS } from "./types";

/**
 * Генератор уровней: план главы → поле → подгонка под окно сложности прогоном
 * жадного бота. Рантайм-генерации здесь нет и быть не должно: в кампанию уровень
 * попадает только после приёмки человеком, а генератор живёт в tools/levelgen.mjs.
 *
 * Оси:
 *   plan — что глава разрешает (блокеры, груз, формы поля, палитра, названия);
 *   build — как из плана собирается конкретное поле (детерминированно по сиду);
 *   tune — как бюджет ходов и нагрузки целей подгоняются под целевую сложность.
 *
 * Все нагрузки считаются по фактическому учёту движка: цель `blocker` и
 * статический `item` растут по ОДНОЙ за разрушенную клетку (слои лишь удорожают
 * клетку, но не добавляют прогресса), `item` у доставки — по донесённому грузу,
 * и только слизь может превысить стартовое число клеток, потому что расползается.
 */

export interface BlockerSpec {
  kind: BlockerKind;
  /** Доля главы, с которой механика начинает встречаться. */
  from: number;
  /** Сколькими клетками уровень её нагружает: от и до по мере роста главы. */
  cells: [number, number];
  /** Слоя на клетку. */
  layers: [number, number];
}

export interface ItemSpec {
  kind: ItemKind;
  from: number;
  /** Сколько штук за уровень: для доставки — число грузов, для столбика — клеток. */
  count: [number, number];
}

export interface CandleSpec {
  /** Доля главы, с которой свечи выходят на поле. */
  from: number;
  /** Сколько свечей за уровень. */
  cells: [number, number];
  /**
   * Фитиль как доля бюджета хода: `[первая свеча, последняя]`. Доля, а не число
   * ходов, — иначе на 40-ходовом финале 11-ходовой фитиль оказывается втрое
   * короче, чем на том же уровне в начале главы, и свеча решает забег молча.
   */
  timer: [number, number];
}

export interface ChapterPlan {
  chapter: number;
  /** Палитра главы: цвета фишек, из которых берётся подмножество уровня. */
  palette: TileKind[];
  blockers: BlockerSpec[];
  /**
   * Свечи — не блокер-цель, а часы уровня: их нельзя «сломать» в счёт цели, они
   * отнимают забег, если догорели. Отдельной строкой плана, чтобы не путаться
   * в потолках целей и не мешать выбору механик.
   */
  candles?: CandleSpec;
  items: ItemSpec[];
  /** Слизь: perMove включается с указанной доли главы; 2 — значит никогда. */
  slimeFrom: number;
  /** Формы поля, разрешённые главе. */
  forms: string[];
  /** Названия для слотов после рукописных. */
  names: string[];
}

/**
 * Разблокировки сняты меркой с рукописной кампании (`node tools/levelgen.mjs
 * audit`): глава 1 — лёд и замки, глава 2 — плюс ящик и пузырь, глава 3 — плюс
 * цепи, камень и слизь, глава 5 — всё вместе. Бюджеты клеток и слоёв там же.
 */
export const CHAPTER_PLANS: ChapterPlan[] = [
  {
    chapter: 1,
    palette: ["apple", "rose", "potion", "key", "mirror"],
    blockers: [
      { kind: "ice", from: 0.1, cells: [6, 20], layers: [1, 2] },
      { kind: "lock", from: 0.35, cells: [4, 12], layers: [1, 2] },
    ],
    items: [{ kind: "mushroom", from: 0.3, count: [3, 6] }],
    // Свеча приходит в самый конец главы: одна, с длинным фитилём. Здесь она
    // учит считать ходы, а не решает забег.
    candles: { from: 0.88, cells: [1, 1], timer: [0.8, 0.72] },
    slimeFrom: 2,
    forms: ["stripes", "block", "diamond", "diamond-ring", "frame", "corners", "scatter", "sides"],
    names: [
      "Росистая грядка", "Кривая тропа", "Подснежник", "Садовая арка", "Спелая вишня",
      "Стеклянная клумба", "Грибной дождь", "Соловьиный сад", "Забытая лейка", "Кочка у забора",
      "Плетень", "Розы у калитки", "Тропинка между гряд", "Тёплый камень", "Сад на рассвете",
    ],
  },
  {
    chapter: 2,
    palette: ["apple", "crown", "mirror", "key", "potion", "wand"],
    blockers: [
      { kind: "ice", from: 0, cells: [6, 20], layers: [1, 2] },
      { kind: "lock", from: 0, cells: [4, 14], layers: [1, 2] },
      { kind: "crate", from: 0.15, cells: [6, 18], layers: [2, 2] },
      { kind: "bubble", from: 0.3, cells: [6, 14], layers: [1, 1] },
    ],
    items: [{ kind: "honey", from: 0.3, count: [3, 6] }],
    // Во второй главе свеча выходит парой в последних слотах: фитиль короче
    // бюджета, но запас на ошибку ещё остаётся.
    candles: { from: 0.78, cells: [1, 2], timer: [0.76, 0.64] },
    slimeFrom: 2,
    forms: ["stripes", "columns", "block", "diamond", "checker", "frame", "scatter", "sides"],
    names: [
      "Лестница вверх", "Зеркальный пролёт", "Пряничный чердак", "Башня с часами", "Опаловая комната",
      "Королевская прачечная", "Стеклянный мост", "Кладовая варенья", "Тайная горница", "Хоровод свечей",
      "Гербовый зал", "Окошко под коньком", "Принцесса в затворе", "Ключ от башни", "Колокольня",
    ],
  },
  {
    chapter: 3,
    palette: ["apple", "crown", "mirror", "key", "potion", "wand", "rose"],
    blockers: [
      { kind: "chains", from: 0, cells: [2, 5], layers: [1, 1] },
      { kind: "stone", from: 0, cells: [3, 7], layers: [1, 1] },
      { kind: "crate", from: 0.1, cells: [8, 22], layers: [1, 2] },
      { kind: "ice", from: 0.3, cells: [6, 18], layers: [1, 2] },
      { kind: "slime", from: 0.2, cells: [3, 10], layers: [1, 1] },
    ],
    items: [{ kind: "lantern", from: 0.3, count: [3, 5] }],
    // В лесу свеча горит с середины главы: к этому месту игрок уже умел её
    // тушить в саду и башне, здесь она стоит между цепями и камнем.
    candles: { from: 0.6, cells: [1, 2], timer: [0.72, 0.55] },
    slimeFrom: 0.2,
    forms: ["stripes", "columns", "block", "diamond", "checker", "frame", "scatter", "sides", "diamond-ring"],
    names: [
      "Просека в тумане", "Сторожка в бору", "Белка на сучке", "Рубка валежника", "Мшистый овраг",
      "Тропа лосихи", "Дупло", "Родник под корнем", "Волчья ягода", "Костёр лесника",
      "Ельник под снегом", "Поваленное дерево", "Сосновый бор", "Тёс и лучина", "Грибная поляна",
    ],
  },
  {
    chapter: 4,
    palette: ["apple", "mirror", "key", "potion", "wand", "rose"],
    blockers: [
      { kind: "slime", from: 0, cells: [6, 20], layers: [1, 2] },
      { kind: "stone", from: 0, cells: [3, 8], layers: [1, 1] },
      { kind: "ice", from: 0.2, cells: [8, 26], layers: [1, 2] },
      { kind: "crate", from: 0.1, cells: [8, 20], layers: [2, 2] },
      { kind: "lock", from: 0.3, cells: [4, 14], layers: [1, 2] },
      { kind: "chains", from: 0.4, cells: [2, 5], layers: [1, 1] },
    ],
    // Глава драконьих шахт: к финалу свечей больше, а фитиль у последней короче:
    // одна свеча к середине главы — это декорация, три к финалу — уже выбор.
    candles: { from: 0.15, cells: [1, 3], timer: [0.6, 0.35] },
    items: [{ kind: "acorn", from: 0.15, count: [1, 2] }],
    slimeFrom: 0,
    forms: ["stripes", "columns", "block", "diamond", "checker", "frame", "scatter", "sides", "diamond-ring"],
    names: [
      "Лавовая жила", "Норка ящерицы", "Кристальный ход", "Драконье гнездо", "Шахта под горой",
      "Котёл с золой", "Тлеющий свод", "Клад под камнем", "Зубастая пасть", "Серая глина",
      "Провал", "Угольная копь", "Пещера эха", "Раскалённый замок", "Жерло",
    ],
  },
  {
    chapter: 5,
    palette: ["apple", "crown", "mirror", "key", "potion", "wand", "rose"],
    blockers: [
      { kind: "slime", from: 0, cells: [8, 26], layers: [1, 2] },
      { kind: "chains", from: 0, cells: [2, 6], layers: [1, 2] },
      { kind: "lock", from: 0, cells: [6, 18], layers: [1, 2] },
      { kind: "ice", from: 0, cells: [8, 26], layers: [1, 2] },
      { kind: "crate", from: 0.1, cells: [8, 22], layers: [2, 2] },
      { kind: "bubble", from: 0.2, cells: [6, 16], layers: [1, 1] },
      { kind: "stone", from: 0.1, cells: [4, 9], layers: [1, 1] },
    ],
    items: [
      { kind: "acorn", from: 0, count: [1, 2] },
      { kind: "egg", from: 0.15, count: [1, 2] },
    ],
    // Финал кампании: свечи с первых генерируемых слотов и до трёх к концу,
    // фитиль к финалу меньше половины бюджета. Механику объяснила глава 4, здесь
    // она давит — но нижняя граница фитиля оставлена такой, чтобы забег
    // выигрывался до 90 % ходов: три свечи с фитилём 11 вынуждают единственный
    // маршрут и на замере дают «впритык».
    candles: { from: 0.15, cells: [1, 3], timer: [0.68, 0.42] },
    slimeFrom: 0,
    forms: ["stripes", "columns", "block", "diamond", "checker", "frame", "scatter", "sides", "diamond-ring", "corners"],
    names: [
      "Первая башня", "Тени на стене", "Костяная лестница", "Колдовской чулан", "Вороний двор",
      "Стена без двери", "Зачарованный колодец", "Горгулья у карниза", "Трон из льда", "Кощеева игла",
      "Последний свет", "Хрустальный зал", "Тьма под сводами", "Привратник", "Сердце замка",
    ],
  },
];

export function planOf(chapter: number): ChapterPlan {
  const found = CHAPTER_PLANS.find((p) => p.chapter === chapter);
  if (!found) throw new Error(`нет плана для главы ${chapter}`);
  return found;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const jitter = (rng: Rng, base: number, spread: number) => Math.max(1, Math.round(base + (rng() * 2 - 1) * spread));
const clamp = (lo: number, x: number, hi: number) => Math.max(lo, Math.min(hi, x));

/** Позиция слота во всей кампании: 0 на первом уровне, 1 на последнем. */
export function globalPosition(chapter: number, slot: number, perChapter: number): number {
  return ((chapter - 1) * perChapter + slot - 1) / (CHAPTER_PLANS.length * perChapter - 1);
}

/** Нагрузка слота: сколько цветов, ходов, целей, слизи и груза выходит на поле. */
export interface Load {
  kindsCount: number;
  moves: number;
  objectiveCount: number;
  slime: number;
  itemCount: number;
}

export function loadAt(t: number, u: number, plan: ChapterPlan, rng: Rng): Load {
  const itemSlots = plan.items.filter((i) => u >= i.from).length;
  return {
    kindsCount: Math.min(plan.palette.length, Math.round(lerp(4, 7, Math.min(1, t * 1.15))) + (rng() < 0.25 ? 1 : 0)),
    moves: jitter(rng, lerp(22, 42, t), 2),
    objectiveCount: t < 0.08 ? 1 : t < 0.45 ? (rng() < 0.45 ? 2 : 1) : t < 0.8 ? (rng() < 0.55 ? 2 : 3) : rng() < 0.7 ? 3 : 2,
    slime: u >= plan.slimeFrom ? Math.max(1, Math.round(lerp(1, 3, t) + (rng() < 0.4 ? 1 : 0))) : 0,
    itemCount: itemSlots > 0 && rng() < 0.25 + t * 0.4 ? (itemSlots > 1 && rng() < 0.4 ? 2 : 1) : 0,
  };
}

/**
 * Верхняя граница прогресса по цели: сколько движок вообще может засчитать на этом
 * поле. Нужна, чтобы отсекать недостижимые нагрузки до дорогого прогона бота.
 * Блокер считается только по клеткам со свободным соседом: обставленные со всех
 * сторон откроются в лучшем случае по ходу игры, и цель на них не опирается.
 */
function ceilingOf(level: LevelDef, o: Objective): number {
  if (o.type === "score") return Infinity;
  if (o.type === "collect") return Infinity;
  if (o.type === "item") {
    const group = (level.items ?? []).find((g) => g.kind === o.kind);
    return group?.cells.length ?? 0;
  }
  // Слизь расползается каждый ход, поэтому её бьют больше, чем клеток на старте.
  if (o.kind === "slime") {
    const cells = (level.blockers ?? []).filter((g) => g.kind === "slime").reduce((a, g) => a + g.cells.length, 0);
    return cells + (level.slime?.perMove ?? 0) * level.moves;
  }
  return openCells(level, o.kind);
}

/** Дыры в структуре поля: ловим их дешёвой проверкой, а не проигрышем бота. */
export function sanity(level: LevelDef): string[] {
  const problems: string[] = [];
  for (const o of level.objectives) {
    const max = ceilingOf(level, o);
    if (o.type !== "score" && o.type !== "collect" && o.count > max) {
      problems.push(`цель ${o.type}=${o.count} недостижима: максимум ${max}`);
    }
    if (o.type === "blocker" && o.kind === "stone") problems.push("камень неразрушим, цели по нему не бывает");
  }
  const itemOnly = level.objectives.length === 1 && level.objectives[0].type === "item";
  if (itemOnly) problems.push("груз не может быть единственной целью");
  const scoreOnly = level.objectives.length === 1 && level.objectives[0].type === "score";
  if (scoreOnly && level.moves < 26) problems.push("счётная цель в одиночку на коротком бюджете");
  return problems;
}

export interface Built {
  level: LevelDef;
  /** Из чего собран уровень: попадает в отчёт приёмки рядом с метриками. */
  why: string[];
}

/**
 * Собрать поле по плану и сиду. Детерминированно: тот же (глава, слот, номер
 * кандидата) даёт ровно тот же уровень, поэтому отчёт приёмки воспроизводим.
 *
 * `id` — боевой id уровня. Он важен не только для сейва: стартовые доски замера
 * выводятся из id, поэтому подгонять сложность нужно по тому id, под которым
 * уровень уйдёт в кампанию, иначе приёмка меряет другую игру.
 */
export function build(chapter: number, slot: number, perChapter: number, candidate: number, opts: { id?: number; idBase?: number } = {}): Built {
  const plan = planOf(chapter);
  const rng = mulberry32(hashSeed(`c${chapter}-s${slot}-k${candidate}`));
  const t = globalPosition(chapter, slot, perChapter);
  const u = (slot - 1) / (perChapter - 1);
  const load = loadAt(t, u, plan, rng);
  const why: string[] = [];
  const finale = slot === perChapter;

  const kinds = plan.palette.slice(0, load.kindsCount);
  const taken: Cells = [];
  const groups: NonNullable<LevelDef["blockers"]> = [];
  const items: NonNullable<LevelDef["items"]> = [];
  const lanes: number[] = [];

  // Груз: доставка требует чистую шахту, столбики ставятся как блокер-заглушка.
  const allowedItems = plan.items.filter((i) => u >= i.from);
  for (let i = 0; i < load.itemCount && allowedItems.length; i++) {
    const spec = allowedItems[Math.min(allowedItems.length - 1, i)];
    const n = clamp(1, jitter(rng, lerp(spec.count[0], spec.count[1], u), 1), spec.count[1]);
    if (ITEMS[spec.kind].delivery) {
      const col = 1 + Math.floor(rng() * (BOARD_COLS - 2));
      if (lanes.includes(col)) continue;
      lanes.push(col);
      items.push({ kind: spec.kind, cells: [[0, col]], layers: 1 });
      why.push(`доставка ${spec.kind} шахта ${col}`);
    } else {
      const cells = takeSpread(rng, without(formById("scatter").build(rng, n, taken), taken), n);
      if (cells.length < 2) continue;
      items.push({ kind: spec.kind, cells, layers: ITEMS[spec.kind].layers });
      taken.push(...cells);
      why.push(`${spec.kind} ×${cells.length}·${ITEMS[spec.kind].layers} удара`);
    }
  }

  // Блокеры: 1 механика в начале главы, 2–3 к финалу; финал всегда многослойный.
  const available = plan.blockers.filter((b) => u >= b.from);
  const forms = plan.forms.slice();
  const picks: BlockerSpec[] = [];
  if (available.length) {
    picks.push(available[Math.floor(rng() * available.length)]);
    const wanted = finale ? 3 : rng() < 0.35 + t * 0.45 ? 2 : 1;
    for (let i = 1; i < wanted && i <= available.length; i++) {
      const rest = available.filter((b) => !picks.includes(b));
      if (!rest.length) break;
      picks.push(rest[Math.floor(rng() * rest.length)]);
    }
  }

  for (const spec of picks) {
    const formId = forms.length ? forms.splice(Math.floor(rng() * forms.length), 1)[0] : "scatter";
    const form = formById(formId);
    // Живых клеток нужен запас: свопу — сосед, каскаду — разгон. К финалу поля
    // плотнее, но решёткой не становятся: клеток без свопа меньше FROZEN_CEILING.
    const keep = Math.max(BOARD_ROWS * BOARD_COLS - FROZEN_CEILING + 1, Math.round(lerp(40, 30, t)));
    const room = BOARD_ROWS * BOARD_COLS - keep - taken.length;
    if (room < 5) break;
    const want = Math.min(jitter(rng, lerp(spec.cells[0], spec.cells[1], u), 2), room);
    let cells = without(form.build(rng, want, taken), taken);
    // Шахта доставки обязана оставаться живой: клетка груза не под блокер вовсе,
    // а заглушка ещё и во всём столбце останавливает груз.
    if (lanes.length) {
      const spawn = new Set(lanes.map((c) => cellKey([0, c])));
      cells = cells.filter((cell) => !spawn.has(cellKey(cell)) && !(isSolidBlocker(spec.kind) && lanes.includes(cell[1])));
    }
    // Камень ставим только по краям: в середине он ломает каскад без пользы цели.
    if (spec.kind === "stone") cells = cells.filter(([r, c]) => r === 0 || c === 0 || c === BOARD_COLS - 1 || r === BOARD_ROWS - 1);
    if (cells.length < 3) continue;
    const layers = Math.max(1, Math.round(lerp(spec.layers[0], spec.layers[1], u)));
    groups.push({ kind: spec.kind, cells, layers: layers > 1 ? layers : undefined });
    taken.push(...cells);
    why.push(`${spec.kind} ×${cells.length}${layers > 1 ? `·${layers} сл.` : ""} — ${form.label}`);
  }

  // Свечи: угроза по таймеру, а не цель. После всех блокеров, чтобы не встать на
  // клетку-заглушку; врозь, вне шахт доставки и только там, где рядом есть живая
  // клетка — иначе фитиля не погасить и уровень заранее проигран.
  const cs = plan.candles;
  if (cs && u >= cs.from) {
    // Та же ограда, что у блокеров: свеча — плотная клетка, и без запаса поле
    // доезжает до FROZEN_CEILING и считается решёткой.
    const keep = Math.max(BOARD_ROWS * BOARD_COLS - FROZEN_CEILING + 1, Math.round(lerp(40, 30, t)));
    const room = Math.max(0, BOARD_ROWS * BOARD_COLS - keep - taken.length);
    const want = Math.min(clamp(1, Math.round(lerp(cs.cells[0], cs.cells[1], u)), cs.cells[1]), room);
    const occupied = occupiedCells({ blockers: groups, items });
    const free = (cell: Cells[number]): boolean =>
      around(cell).some(([nr, nc]) => !occupied.has(cellKey([nr, nc])));
    const pool = apart(shuffled(rng, allCells().filter((cell) => !occupied.has(cellKey(cell)))));
    const cells = pool.filter((cell) => !lanes.includes(cell[1]) && free(cell)).slice(0, want);
    const w = wicks(load.moves, cells.length, cs.timer[0], cs.timer[1]);
    cells.forEach((cell, i) => {
      groups.push({ kind: "candle", cells: [cell], layers: 1, timer: w[i] });
      taken.push(cell);
    });
    if (cells.length) why.push(`свечи ×${cells.length} — фитиль ${w.join("/")}`);
  }

  // Заморозка без свободного соседа не бьётся никогда: режем такие клетки.
  pruneFrozen(groups, items);

  const slime = load.slime && groups.some((g) => g.kind === "slime") ? { perMove: Math.min(3, load.slime) } : undefined;
  const level: LevelDef = {
    id: opts.id ?? (opts.idBase ?? 1000) + (chapter - 1) * perChapter + slot - 1,
    chapter,
    name: plan.names[(slot - 1) % plan.names.length],
    rows: BOARD_ROWS,
    cols: BOARD_COLS,
    moves: load.moves,
    kinds,
    objectives: [],
    blockers: groups.length ? groups : undefined,
    items: items.length ? items : undefined,
    exits: lanes.length ? lanes : undefined,
    slime,
  };
  level.objectives = objectivesFor(rng, t, load, level, kinds);
  return { level, why };
}

/** Разброс клеток столбика: не сливаем их в одну линию, иначе берётся одним взрывом. */
function takeSpread(rng: Rng, pool: Cells, n: number): Cells {
  const out: Cells = [];
  const used = new Set<string>();
  const order = pool.slice();
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  for (const cell of order) {
    if (out.length >= n) break;
    const [r, c] = cell;
    if ([r - 1, r + 1].some((nr) => used.has(`${nr}:${c}`))) continue;
    out.push(cell);
    used.add(`${r}:${c}`);
  }
  return out.length >= Math.min(n, 2) ? out : order.slice(0, n);
}

/** Раздвигаем клетки: две свечи впритык гасятся одним взрывом — час даром. */
function apart(cells: Cells): Cells {
  const out: Cells = [];
  for (const [r, c] of cells) {
    if (out.some(([or, oc]) => Math.abs(or - r) <= 1 && Math.abs(oc - c) <= 1)) continue;
    out.push([r, c]);
  }
  return out;
}

/** Соседи строго внутри поля: за краем живой клетки для тушения нет. */
function around(cell: Cells[number]): Cells {
  const [r, c] = cell;
  const out: Cells = [];
  for (const [nr, nc] of [
    [r - 1, c],
    [r + 1, c],
    [r, c - 1],
    [r, c + 1],
  ] as Cells) {
    if (nr >= 0 && nc >= 0 && nr < BOARD_ROWS && nc < BOARD_COLS) out.push([nr, nc]);
  }
  return out;
}

/**
 * Фитили по долям бюджета: первая свеча догорает на `first` хода уровня, последняя
 * на `last`, промежуточные — равномерно между ними. Порядок фиксирован, а не случаен:
 * игрок должен читать, какая свеча спешит. Нижняя граница в четыре хода — свеча,
 * гаснущая раньше, ставит лотерею вместо решения; верхняя оставляет запас в три хода.
 */
function wicks(moves: number, n: number, first: number, last: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const share = n === 1 ? first : lerp(first, last, i / (n - 1));
    out.push(clamp(4, Math.round(moves * share), moves - 3));
  }
  return out;
}

/**
 * У каждой замороженной клетки обязан остаться сосед, где фишка стоит, иначе
 * совпадением рядом её не разбить. Занято считается всё, что держит клетку:
 * любой блокер и столбик груза. Сами правила — в levelKit, чтобы рукописная
 * кампания и генератор проверялись одной меркой.
 */
function pruneFrozen(groups: NonNullable<LevelDef["blockers"]>, items: NonNullable<LevelDef["items"]>): void {
  const occupied = occupiedCells({ blockers: groups, items });
  for (const group of groups) {
    if (group.kind !== "ice" && group.kind !== "bubble") continue;
    const dead = new Set(frozenDeadCells(group.cells, occupied).map(cellKey));
    if (dead.size) group.cells = group.cells.filter((cell) => !dead.has(cellKey(cell)));
  }
  for (let i = groups.length - 1; i >= 0; i--) {
    if (!groups[i].cells.length) groups.splice(i, 1);
  }
}

/**
 * Цели уровня: сначала покрываем зарядом крупные группы (механика обязана быть
 * целью, а не декорацией), потом добавляем сбор и счёт. Нагрузка считается от
 * потолка движка: блокер — клетки, столбик — клетки, слизь — клетки плюс рост.
 */
function objectivesFor(rng: Rng, t: number, load: Load, level: LevelDef, kinds: TileKind[]): Objective[] {
  const out: Objective[] = [];
  const want = Math.max(load.objectiveCount, (level.items?.length ?? 0) > 0 ? 2 : 1);
  const groups = (level.blockers ?? []).slice().sort((a, b) => b.cells.length * (b.layers ?? 1) - a.cells.length * (a.layers ?? 1));

  for (const kind of itemKinds(level)) out.push({ type: "item", kind, count: ceilingFor(level, kind) });

  for (const g of groups) {
    if (out.length >= want) break;
    // Камень движок не разбирает вообще (engine.ts:186), поэтому он остаётся
    // ландшафтом и в цель не заряжается — иначе уровень недостижим по построению.
    if (g.kind === "stone") continue;
    // Свеча — не цель: её тушат, чтобы забег продолжился, а не чтобы закрыть
    // задачу. Зарядить её в цели — значит сделать уровень недостижимым после
    // первого же сгоревшего фитиля.
    if (g.kind === "candle") continue;
    const open = openCells(level, g.kind);
    if (g.kind !== "slime" && open < 2) continue;
    out.push({ type: "blocker", kind: g.kind, count: blockerGoal(g, t, rng, open) });
  }

  if (out.length < want) {
    const kind = kinds[Math.floor(rng() * kinds.length)];
    out.push({ type: "collect", kind, count: jitter(rng, load.moves * lerp(0.9, 1.4, t), 3) });
  }

  if (out.length < want) {
    out.push({ type: "score", target: Math.round(jitter(rng, load.moves * lerp(650, 1250, t), 120) / 500) * 500 });
  }
  if (!out.length) out.push({ type: "collect", kind: kinds[0], count: jitter(rng, load.moves * 1.1, 3) });

  // Незаряженная группа остаётся только как декор: каменная стенка, свеча или пара
  // клеток. Всё остальное игрок разбивает впустую, а бот тратит на это ходы.
  const charged = new Set<BlockerKind>();
  for (const o of out) if (o.type === "blocker") charged.add(o.kind);
  if (level.blockers) {
    level.blockers = level.blockers.filter(
      (g) => charged.has(g.kind) || g.kind === "stone" || g.kind === "candle" || g.cells.length <= 3,
    );
  }
  return out.slice(0, 3);
}

function itemKinds(level: LevelDef): ItemKind[] {
  return (level.items ?? []).map((g) => g.kind);
}

function ceilingFor(level: LevelDef, kind: ItemKind): number {
  const group = (level.items ?? []).find((g) => g.kind === kind);
  const cells = group?.cells.length ?? 0;
  return ITEMS[kind].delivery ? Math.max(1, cells) : cells;
}

/**
 * Цель по блокерам. Слои не добавляют прогресса (движок считает разрушенные
 * клетки), но удорожают каждую клетку — поэтому при двух слоях берём меньшую
 * долю клеток, иначе уровень выходит за грань реалистичного. Потолок — `open`,
 * клетки, которые бьются с первого хода.
 */
function blockerGoal(g: { kind: BlockerKind; cells: Cells; layers?: number }, t: number, rng: Rng, open: number): number {
  const cells = g.cells.length;
  const layers = g.layers ?? 1;
  if (g.kind === "slime") return clamp(2, Math.round(cells * lerp(1.2, 2, t)), cells * 3);
  const share = lerp(1.0, 0.62, t) / (1 + (layers - 1) * 0.5);
  return clamp(2, open, Math.round(cells * share * (0.9 + rng() * 0.2)));
}

export interface TuneOptions {
  /** Быстрые сиды для поиска; полный пул — только для финального замера. */
  probeSeeds?: readonly number[];
  seeds?: readonly number[];
  /** Шаг перебора бюджета ходов. */
  movesStep?: number;
  /** Границы перебора относительно базового бюджета: генератор не должен
   * превратить уровень в 60 ходов ради зелёного отчёта. */
  movesSpan?: [number, number];
  rounds?: number;
}

export interface Candidate {
  level: LevelDef;
  why: string[];
  winRate: number;
  /** Забегов из пула кончилось сгоревшей свечой (нет свечей — нет и строчки). */
  burned?: number;
  spentRatio: number | null;
  stars: number;
  ok: boolean;
  reasons: string[];
  /** Дистанция до коридора плюс близость к цели: меньше — лучше. */
  score: number;
  /** Структурный брак: уровень отбракован до прогона бота. */
  broken?: string[];
}

/**
 * Подгонка под окно сложности. Первый рычаг — нагрузка целей: она определяет,
 * сколько игрок успеет, и именно она делает уровень «смысловым». Второй — бюджет
 * ходов. Худший вариант не возвращается: держим лучший замер из всех итераций.
 */
export function tune(built: Built, t: number, opts: TuneOptions = {}): Candidate {
  const probe = opts.probeSeeds ?? [0, 2, 4, 6];
  const seeds = opts.seeds ?? SEEDS;
  const step = opts.movesStep ?? 2;
  const [loSpan, hiSpan] = opts.movesSpan ?? [-6, 12];
  const rounds = opts.rounds ?? 5;
  const band = bandAt(t);
  const target = targetAt(t);

  const broken = [...sanity(built.level), ...checkStructure(built.level)];
  if (broken.length) {
    const cand = measure(built.level, probe, band, target, built.why);
    return { ...cand, ok: false, broken, reasons: broken };
  }

  const base = built.level;
  let best = measure(base, probe, band, target, built.why);
  const lo = Math.max(14, base.moves + loSpan);
  const hi = base.moves + hiSpan;

  for (let i = 0; i < rounds && !best.ok; i++) {
    const cur = best.level;
    const spent = best.spentRatio ?? 1;
    const starved = best.winRate < band.winRate[0] || spent > band.spentRatio[1];
    const tooEasy = best.winRate > band.winRate[1] || spent < band.spentRatio[0];

    let next: LevelDef;
    if (starved) {
      // Непроходим: сначала снимаем нагрузку целей — ходы добавляют «лёгкость»
      // механике, а цели оставляют её смысл. Ходы подключаем, когда цели уже на дне.
      const loosened = scaleGoals(cur, 0.8);
      next = sameGoals(cur.objectives, loosened) ? { ...cur, moves: cur.moves + step } : { ...cur, objectives: loosened };
    } else if (tooEasy) {
      const tightened = scaleGoals(cur, 1.2);
      next = sameGoals(cur.objectives, tightened) ? { ...cur, moves: Math.max(lo, cur.moves - step) } : { ...cur, objectives: tightened };
    } else {
      // Промах только по звёздам: ни один рычаг не помогает, дальше только зря гоняем бота.
      break;
    }

    if (next.moves > hi) next = { ...next, moves: hi };
    // Оба рычага упёрлись в границы: повторный замер того же поля ничего не даст.
    if (next.moves === cur.moves && sameGoals(cur.objectives, next.objectives)) break;
    const after = measure(next, probe, band, target, built.why);
    if (after.score < best.score) best = after;
  }

  return measure(best.level, seeds, band, target, built.why);
}

function sameGoals(a: Objective[], b: Objective[]): boolean {
  return a.length === b.length && a.every((o, i) => JSON.stringify(o) === JSON.stringify(b[i]));
}

function scaleGoals(level: LevelDef, factor: number): Objective[] {
  return level.objectives.map((o) => {
    if (o.type === "collect") return { ...o, count: clamp(4, Math.round(o.count * factor), level.moves * 4) };
    if (o.type === "score") return { ...o, target: Math.max(2000, Math.round(o.target * factor)) };
    if (o.type === "blocker") {
      const max = ceilingOf(level, o);
      return { ...o, count: clamp(o.kind === "slime" ? 2 : 1, Math.round(o.count * factor), max) };
    }
    if (o.type === "item") return { ...o, count: clamp(1, Math.round(o.count * factor), ceilingOf(level, o)) };
    return o;
  });
}

function measure(level: LevelDef, seeds: readonly number[], band: ReturnType<typeof bandAt>, target: ReturnType<typeof targetAt>, why: string[]): Candidate {
  const { wins, winRate, burned } = auditSeeds(level, seeds.map((s) => seedFor(level.id, s)));
  const spent = wins.length ? Math.min(...wins.map((w) => w.spent / level.moves)) : null;
  const stars = wins.length ? Math.max(...wins.map((w) => w.stars)) : 0;
  const verdict = judge({ winRate, spentRatio: spent, stars }, band);
  return {
    level,
    why,
    winRate: Math.round(winRate * 100) / 100,
    /** Забегов кончилось сгоревшей свечой: без этой цифры свеча выглядит молчащей декорацией. */
    burned,
    spentRatio: spent === null ? null : Math.round(spent * 100) / 100,
    stars,
    ok: verdict.ok,
    reasons: verdict.reasons,
    score: Math.round((verdict.distance + rank({ winRate, spentRatio: spent, stars }, target)) * 1000) / 1000,
  };
}

/**
 * Лучший из `attempts` кандидатов слота. Каждый кандидат — своё поле, поэтому
 * выбор есть всегда: если коридор не взят ни одним, возвращается ближайший и
 * честно помечен причинами брака, а не подогнан молча.
 */
export function generateSlot(
  chapter: number,
  slot: number,
  opts: TuneOptions & { perChapter?: number; attempts?: number; idBase?: number; id?: number } = {},
): Candidate {
  const perChapter = opts.perChapter ?? 30;
  const attempts = opts.attempts ?? 6;
  const t = globalPosition(chapter, slot, perChapter);
  let best: Candidate | null = null;
  for (let a = 0; a < attempts; a++) {
    const cand = tune(build(chapter, slot, perChapter, a, { id: opts.id, idBase: opts.idBase ?? 1000 }), t, opts);
    if (!best || cand.score < best.score) best = cand;
    if (best.ok) break;
  }
  return best!;
}
