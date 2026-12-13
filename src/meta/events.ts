import { DAY_MS, STREAK_DAYS, dayIndex } from "./save";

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

/** «Сказочный марафон»: ladder на очки за победы, цикл — три дня. */
export const EVENT_DAYS = 3;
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

/** Боты в таблице лидеров: пустой рейтинг выглядит мёртвым, а реальный — нужен сервер. */
export function eventRivalScores(seed = dayIndex(), count = 7): { name: string; score: number }[] {
  const names = ["Марфуша", "Илейка", "Василиса", "Кощюшка", "Совёнок", "Лесун", "Русалка", "Байун"];
  return Array.from({ length: count }, (_, i) => ({
    name: names[(seed + i * 3) % names.length],
    score: 1400 - i * 130 - ((seed * 37 + i * 91) % 90),
  }));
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
  ];
  return [0, 1].map((i) => {
    const at = (seed + i * 3) % pool.length;
    return { id: `${eventId(seed)}:promo:${at}`, ...pool[at] };
  });
}
