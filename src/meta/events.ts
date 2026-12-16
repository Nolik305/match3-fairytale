import { DAY_MS, EVENT_LEVEL_MIN, SEASON_DAYS, dayIndex, seasonIdOf } from "./save";
import { BOARD_COLS, BOARD_ROWS, type LevelDef, type TileKind } from "../game/types";

export { DAY_MS, dayIndex };

/**
 * Всё «живое» в игре считается из номера дня, а не приходит с сервера: офферы,
 * ивент и боевой пропуск меняются синхронно у всех игроков и переживают
 * перезагрузку без бэкенда. Семя — день в эпоху 3-суточных циклов.
 */

const DAILY_BOOSTERS = ["hammer", "swap", "shuffle", "preRocket", "moves", "preBomb", "prePrism"] as const;

/* ── Календарь входов ───────────────────────────────────────────────────── */

export interface CheckInDay {
  day: number;
  coins: number;
  gems: number;
  booster?: string;
  /** Сколько штук бустера кладём: «пара молотков» — это два, не один. */
  count: number;
  label: string;
}

/** Пропущенный день цикла не сжигает стрик — его можно выкупить монетами. */
export const CHECKIN_CATCHUP = 150;

/** Недельная таблица: бустеры в чётных днях, щедрая награда на седьмой. */
export function checkInTable(): CheckInDay[] {
  return [
    { day: 1, coins: 150, gems: 0, count: 1, label: "Горсть монет" },
    { day: 2, coins: 0, gems: 0, booster: "hammer", count: 2, label: "Пара молотков" },
    { day: 3, coins: 200, gems: 1, count: 1, label: "Колода свопов" },
    { day: 4, coins: 0, gems: 0, booster: "preRocket", count: 1, label: "Стрела фей" },
    { day: 5, coins: 260, gems: 2, count: 1, label: "Огненное перо" },
    { day: 6, coins: 0, gems: 0, booster: "preBomb", count: 1, label: "Кубышка Кощея" },
    { day: 7, coins: 400, gems: 5, booster: "prePrism", count: 1, label: "Дар фей" },
  ];
}

/* ── Сезонный боевой пропуск ────────────────────────────────────────────── */

export const SEASON_NAME = "Сказочный сезон";
export const SEASON_TIERS = 20;
/** Кристаллы за премиум-колонку: одна покупка на сезон. */
export const PREMIUM_PASS_PRICE = 15;

export function seasonId(seed = dayIndex()): string {
  return seasonIdOf(seed * DAY_MS);
}

export function seasonEndsAt(now = Date.now()): number {
  const cycle = Math.floor(dayIndex(now) / SEASON_DAYS) + 1;
  return cycle * SEASON_DAYS * DAY_MS;
}

export interface PassTier {
  tier: number;
  xp: number;
  free: { coins: number; gems?: number; booster?: string; label: string };
  premium: { coins: number; gems?: number; booster?: string; label: string };
}

export const PASS_STEP = 320;

/** Двадцать тиров на сезон: пятые — узлы с кристаллами, двадцатый — финал. */
export function passTiers(count = SEASON_TIERS): PassTier[] {
  return Array.from({ length: count }, (_, i) => {
    const n = i + 1;
    const finale = n === count;
    return {
      tier: n,
      xp: n * PASS_STEP,
      free: finale
        ? { coins: 800, gems: 8, label: "Корона сезона" }
        : { coins: 120 + i * 55, gems: n % 5 === 0 ? 3 : 0, label: "Монеты" },
      premium: finale
        ? { coins: 1500, gems: 15, booster: "prePrism", label: "Кощеев сундук" }
        : {
            coins: 350 + i * 90,
            gems: n % 5 === 0 ? 4 : 2,
            booster: DAILY_BOOSTERS[(i * 3) % DAILY_BOOSTERS.length],
            label: n % 5 === 0 ? "Реликвия пути" : "Набор пропуска",
          },
    };
  });
}

export function tierForXp(xp: number, count = SEASON_TIERS): number {
  return Math.min(count, Math.floor(xp / PASS_STEP));
}

/** Опыт внутри текущего тира и потолок до следующего — для полосы прогресса. */
export function tierProgress(xp: number, count = SEASON_TIERS): { level: number; into: number; step: number; maxed: boolean } {
  const level = tierForXp(xp, count);
  return { level, into: xp - level * PASS_STEP, step: PASS_STEP, maxed: level >= count };
}

export interface EventStep {
  step: number;
  points: number;
  coins: number;
  gems: number;
  booster?: string;
  label: string;
}

/** «Сказочный марафон»: ladder на очки за победы, цикл — неделя, как гонки в жанре. */
export const EVENT_DAYS = 7;
export const EVENT_NAME = "Сказочный марафон";

export function eventId(seed = dayIndex()): string {
  return `marathon-${Math.floor(seed / EVENT_DAYS)}`;
}

export function eventEndsAt(now = Date.now()): number {
  const cycle = Math.floor(dayIndex(now) / EVENT_DAYS) + 1;
  return cycle * EVENT_DAYS * DAY_MS;
}

export function eventSteps(count = 6): EventStep[] {
  return Array.from({ length: count }, (_, i) => ({
    step: i + 1,
    points: (i + 1) * 180,
    coins: 200 + i * 140,
    gems: i >= 4 ? 6 : i >= 2 ? 3 : 1,
    booster: i === 5 ? "prePrism" : i === 3 ? "preBomb" : undefined,
    label: i === 5 ? "Призма фей" : i >= 4 ? "Сундук" : "Горсть кристаллов",
  }));
}

/**
 * Боты в таблице лидеров: пустой рейтинг выглядит мёртвым, а реальный — нужен
 * сервер. Имена привязаны к циклу (не к дню — иначе соперники менялись бы на
 * глазах), а очки нарастают внутри недели: к выходным лидер набирает максимум,
 * и гонка выглядит гонкой, а не застывшей таблицей.
 */
export function eventRivalScores(seed = Math.floor(dayIndex() / EVENT_DAYS), count = 7, now = Date.now()): { name: string; score: number }[] {
  const names = ["Марфуша", "Илейка", "Василиса", "Кощюшка", "Совёнок", "Лесун", "Русалка", "Байун"];
  const progress = (now % (EVENT_DAYS * DAY_MS)) / (EVENT_DAYS * DAY_MS);
  return Array.from({ length: count }, (_, i) => ({
    name: names[(seed + i * 3) % names.length],
    score: Math.round((1500 - i * 130 - ((seed * 37 + i * 91) % 90)) * progress),
  }));
}

/**
 * Ивент-уровни стартуют с EVENT_LEVEL_MIN: «Ежедневный терем» — один уровень на
 * сутки, состав deterministic от дня, как витрина. Победа даёт очки марафона,
 * но не двигает кампанию (страж в редьюсере).
 */
const EVENT_LEVEL_NAMES = ["Терем-теремок", "Кощеева пещера", "Царский сад", "Бабья избушка", "Стеклянный гор"];

export function eventLevel(now = Date.now()): LevelDef {
  const day = dayIndex(now);
  const pick = (salt: number, m: number) => (day * 31 + salt * 17 + 7) % m;
  const kinds: TileKind[] = ["apple", "rose", "potion", "key", "mirror"];
  const target = kinds[pick(1, kinds.length)];
  const seen = new Set<string>();
  const cells: [number, number][] = [];
  for (let k = 0; k < 8 && cells.length < 6; k++) {
    const at: [number, number] = [1 + pick(k + 2, BOARD_ROWS - 2), 1 + pick(k + 9, BOARD_COLS - 2)];
    const key = `${at[0]}:${at[1]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    cells.push(at);
  }
  return {
    id: EVENT_LEVEL_MIN + (day % 1000),
    chapter: 1,
    name: EVENT_LEVEL_NAMES[pick(0, EVENT_LEVEL_NAMES.length)],
    rows: BOARD_ROWS,
    cols: BOARD_COLS,
    moves: 24,
    kinds,
    objectives: [
      { type: "collect", kind: target, count: 26 },
      { type: "blocker", kind: "ice", count: cells.length },
    ],
    blockers: [{ kind: "ice", cells }],
    hint: "Ежедневный уровень: обновится вместе с даром фей",
  };
}

export interface Offer {
  id: string;
  title: string;
  note: string;
  kind: "coins" | "gems" | "booster" | "pass" | "bundle";
  icon: string;
  price: { coins?: number; gems?: number };
  grant: { coins?: number; gems?: number; boosters?: Record<string, number>; premium?: boolean };
  /** Сколько раз можно взять; 0 — без лимита. */
  limit: number;
  hot?: boolean;
}

const SHOP_POOL: Omit<Offer, "id">[] = [
  {
    kind: "bundle",
    title: "Набор старта",
    note: "Монеты и три молотка",
    icon: "ic_gift",
    price: { coins: 300 },
    grant: { coins: 500, boosters: { hammer: 3 } },
    limit: 1,
    hot: true,
  },
  {
    kind: "booster",
    title: "Ящик молотков",
    note: "5 молотков за полцены",
    icon: "ic_hammer",
    price: { coins: 400 },
    grant: { boosters: { hammer: 5 } },
    limit: 3,
  },
  {
    kind: "booster",
    title: "Колода свопов",
    note: "5 обменов",
    icon: "ic_swap",
    price: { coins: 380 },
    grant: { boosters: { swap: 5 } },
    limit: 3,
  },
  {
    kind: "bundle",
    title: "Кристальный сундук",
    note: "Кристаллы и бустеры перед боем",
    icon: "ic_gem",
    price: { coins: 900 },
    grant: { gems: 8, boosters: { preRocket: 2, preBomb: 2 } },
    limit: 2,
    hot: true,
  },
  {
    kind: "coins",
    title: "Мешок монет",
    note: "Просто монеты, когда впритык",
    icon: "ic_coin",
    price: { gems: 3 },
    grant: { coins: 800 },
    limit: 0,
  },
  {
    kind: "booster",
    title: "+5 ходов",
    note: "Спасёт уровень на последнем ходе",
    icon: "ic_moves",
    price: { coins: 220 },
    grant: { boosters: { moves: 1 } },
    limit: 5,
  },
  {
    kind: "pass",
    title: "Премиум сезона",
    note: "Открывает премиум-колонку до конца сезона",
    icon: "ic_star",
    price: { gems: PREMIUM_PASS_PRICE },
    grant: { premium: true },
    limit: 1,
    hot: true,
  },
];

/** Витрина на сегодня: три оффера, порядок и состав меняются вместе с днём. */
export function dailyOffers(seed = dayIndex()): Offer[] {
  const used = new Set<number>();
  return Array.from({ length: 3 }, (_, i) => {
    let at = (seed * 5 + i * 3) % SHOP_POOL.length;
    while (used.has(at)) at = (at + 1) % SHOP_POOL.length;
    used.add(at);
    const base = SHOP_POOL[at];
    return { ...base, id: `${eventId(seed)}:${at}` };
  });
}

/** Промо-полоса на карте: то же ядро, что и магазин, но с одним «горящим» слотом. */
export function dailyPromos(seed = dayIndex()): { id: string; title: string; sub: string; icon: string; tone: string }[] {
  const pool = [
    { title: "Марафон фей", sub: "Очки за победы", icon: "ic_trophy", tone: "candy" },
    { title: "Кощеев сундук", sub: "Двойные кристаллы", icon: "ic_gift", tone: "gold" },
    { title: "Стрельная россыпь", sub: "Молотки почём зря", icon: "ic_hammer", tone: "mint" },
    { title: "Проход в терем", sub: "Премиум-награды", icon: "ic_star", tone: "sky" },
    { title: "Колесо фей", sub: "Кручение каждый день", icon: "ic_bolt", tone: "gold" },
  ];
  return [0, 1].map((i) => {
    const at = (seed + i * 3) % pool.length;
    return { id: `${eventId(seed)}:promo:${at}`, ...pool[at] };
  });
}

/* ── Колесо фортуны ─────────────────────────────────────────────────────── */

export const WHEEL_SECTIONS = 8;
/** Бесплатный спин — раз в сутки; повторные кручения стоят кристаллы. */
export const WHEEL_SPIN_GEMS = 3;

export interface WheelPrize {
  label: string;
  icon: string;
  /** Относительный вес сектора: джекпот выпадет редко, монеты — часто. */
  weight: number;
  coins?: number;
  gems?: number;
  booster?: string;
  energy?: boolean;
}

/**
 * Секторы на сегодня: состав стабильный, а бустеры в двух секторах меняются
 * вместе с днём — как витрина магазина. Порядок фиксирован, чтобы колесо
 * не «прыгало» между спинами одного дня.
 */
export function wheelPrizes(seed = dayIndex()): WheelPrize[] {
  const b1 = DAILY_BOOSTERS[seed % DAILY_BOOSTERS.length];
  const b2 = DAILY_BOOSTERS[(seed + 3) % DAILY_BOOSTERS.length];
  return [
    { label: "100", icon: "coin", weight: 22, coins: 100 },
    { label: "♥", icon: "energy", weight: 14, energy: true },
    { label: "◆2", icon: "gem", weight: 12, gems: 2 },
    { label: "Бустер", icon: b1 === "hammer" ? "hammer" : "bolt", weight: 12, booster: b1 },
    { label: "250", icon: "coin", weight: 18, coins: 250 },
    { label: "◆4", icon: "gem", weight: 8, gems: 4 },
    { label: "Бустер", icon: b2 === "hammer" ? "hammer" : "bolt", weight: 10, booster: b2 },
    { label: "600", icon: "chest", weight: 4, coins: 600, gems: 3 },
  ];
}

/** Выбор сектора по числу 0..1 с учётом весов — чистая функция, тестируется без DOM. */
export function pickWheelIndex(r: number, prizes = wheelPrizes()): number {
  const total = prizes.reduce((s, p) => s + p.weight, 0);
  let x = Math.min(0.999999, Math.max(0, r)) * total;
  for (let i = 0; i < prizes.length; i++) {
    x -= prizes[i].weight;
    if (x < 0) return i;
  }
  return prizes.length - 1;
}
