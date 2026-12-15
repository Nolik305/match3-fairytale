import { DAY_MS, EVENT_LEVEL_MIN, STREAK_DAYS, dayIndex } from "./save";
import type { LevelDef, TileKind } from "../game/types";

export { DAY_MS, dayIndex };

/**
 * Всё «живое» в игре считается из номера дня, а не приходит с сервера: офферы,
 * ивент и боевой пропуск меняются синхронно у всех игроков и переживают
 * перезагрузку без бэкенда. Семя — день в эпоху 3-суточных циклов.
 */

export interface DailyPrize {
  day: number;
  coins: number;
  gems: number;
  booster?: string;
  label: string;
}

const DAILY_BOOSTERS = ["hammer", "swap", "shuffle", "preRocket", "moves", "preBomb", "prePrism"] as const;

export function dailyTable(seed = dayIndex()): DailyPrize[] {
  return Array.from({ length: STREAK_DAYS }, (_, i) => ({
    day: i + 1,
    coins: 100 + i * 60,
    gems: i === 6 ? 10 : i >= 3 ? 3 : 1,
    booster: i % 2 === 1 || i === 6 ? DAILY_BOOSTERS[(seed + i) % DAILY_BOOSTERS.length] : undefined,
    label: i === 6 ? "Награда 7-го дня" : `День ${i + 1}`,
  }));
}

/** Стрик сгорает, если пропустить сутки; на 7-й день цикл начинается заново. */
export function nextStreak(prev: number, last: number | null, now = Date.now()): number {
  if (!last) return 1;
  const gap = dayIndex(now) - dayIndex(last);
  if (gap === 0) return prev;
  if (gap === 1) return prev >= STREAK_DAYS ? 1 : prev + 1;
  return 1;
}

export interface PassTier {
  tier: number;
  xp: number;
  free: { coins: number; gems?: number; booster?: string; label: string };
  premium: { coins: number; gems?: number; booster?: string; label: string };
}

const PASS_STEP = 320;

export function passTiers(count = 10): PassTier[] {
  return Array.from({ length: count }, (_, i) => ({
    tier: i + 1,
    xp: (i + 1) * PASS_STEP,
    free: { coins: 120 + i * 60, gems: i % 3 === 2 ? 2 : 0, label: "Монеты" },
    premium: {
      coins: 400 + i * 150,
      gems: 3 + (i % 2),
      booster: DAILY_BOOSTERS[(i * 3) % DAILY_BOOSTERS.length],
      label: i >= 7 ? "Легендарный набор" : "Набор пропуска",
    },
  }));
}

export function tierForXp(xp: number, count = 10): number {
  return Math.min(count, Math.floor(xp / PASS_STEP));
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
    const at: [number, number] = [1 + pick(k + 2, 6), 1 + pick(k + 9, 6)];
    const key = `${at[0]}:${at[1]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    cells.push(at);
  }
  return {
    id: EVENT_LEVEL_MIN + (day % 1000),
    chapter: 1,
    name: EVENT_LEVEL_NAMES[pick(0, EVENT_LEVEL_NAMES.length)],
    rows: 8,
    cols: 8,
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
    title: "Премиум-пропуск",
    note: "Открывает награды обеих колонок",
    icon: "ic_star",
    price: { gems: 12 },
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
