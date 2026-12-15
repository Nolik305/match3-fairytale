import type { BoosterKind, SpecialKind } from "../game/types";
import { LEVELS } from "../game/levels";

export const SAVE_KEY = "skaz-kristally:save:v1";
export const ENERGY_MAX = 5;
/** Одна энергия копится две минуты — иначе шкала энергии не значит ничего. */
export const ENERGY_MS = 120_000;
export const STREAK_DAYS = 7;
export const DAY_MS = 86_400_000;
/** Ивент-уровни стартуют с этого id: по нему сейв отличает их от кампании. */
export const EVENT_LEVEL_MIN = 9000;

/** Витрина, стрик и ивент считаются по календарным суткам, а не по «24 часам назад». */
export function dayIndex(now = Date.now()): number {
  return Math.floor(now / DAY_MS);
}

export type OfferKind = "coins" | "gems" | "booster" | "pass" | "bundle";

export interface ShopPurchase {
  id: string;
  kind: OfferKind;
  /** Что летит в инвентарь: монеты, кристаллы или бустеры. */
  coins?: number;
  gems?: number;
  boosters?: Partial<Record<string, number>>;
  premium?: boolean;
}

export interface MetaState {
  v: 1;
  coins: number;
  gems: number;
  energy: number;
  /** Момент, на который посчитана энергия: покажем часы до следующей. */
  energyAt: number;
  /** Самый открытый уровень: пройти 12-й значит открыть 13-й. */
  level: number;
  stars: Record<number, number>;
  wins: number;
  boosts: Record<string, number>;
  /** Подарки за звёзды на карте: отмечено то, что уже забрали. */
  chests: number[];
  streak: number;
  dailyAt: number | null;
  /** День, в который уже крутили бесплатное колесо. */
  wheelDay: number | null;
  /** День ивент-уровня, пройденного сегодня: повторный запуск не даёт наград. */
  eventLevelDay: number | null;
  passXp: number;
  passClaimed: number[];
  passPremium: boolean;
  eventPoints: number;
  eventClaimed: number[];
  /** Ссылка на текущий ивент: `id` дня, чтобы прогресс не переедал новый. */
  eventId: string;
  purchases: Record<string, number>;
  promoSeen: string[];
  bestCascade: number;
  totalScore: number;
  sound: boolean;
  music: boolean;
  hints: boolean;
  updatedAt: number;
}

export function defaultMeta(now = Date.now()): MetaState {
  return {
    v: 1,
    coins: 300,
    gems: 5,
    energy: ENERGY_MAX,
    energyAt: now,
    level: 1,
    stars: {},
    wins: 0,
    boosts: { hammer: 3, swap: 2, shuffle: 2, moves: 1, preRocket: 1, preBomb: 0, prePrism: 0 },
    chests: [],
    streak: 0,
    dailyAt: null,
    wheelDay: null,
    eventLevelDay: null,
    passXp: 0,
    passClaimed: [],
    passPremium: false,
    eventPoints: 0,
    eventClaimed: [],
    eventId: "",
    purchases: {},
    promoSeen: [],
    bestCascade: 0,
    totalScore: 0,
    sound: true,
    music: true,
    hints: true,
    updatedAt: now,
  };
}

/**
 * Сейв читается с дозаполнением полей: если в новой версии добавился счётчик,
 * старый прогресс не должен обнулиться из-за одного undefined.
 */
export function normalize(raw: unknown, now = Date.now()): MetaState {
  const base = defaultMeta(now);
  if (!raw || typeof raw !== "object") return base;
  const state = { ...base, ...(raw as Partial<MetaState>) } as MetaState;
  state.stars = { ...(raw as MetaState).stars };
  state.boosts = { ...base.boosts, ...(raw as MetaState).boosts };
  state.purchases = { ...(raw as MetaState).purchases };
  state.chests = Array.isArray(state.chests) ? state.chests : [];
  state.passClaimed = Array.isArray(state.passClaimed) ? state.passClaimed : [];
  state.eventClaimed = Array.isArray(state.eventClaimed) ? state.eventClaimed : [];
  state.promoSeen = Array.isArray(state.promoSeen) ? state.promoSeen : [];
  return recoverEnergy(state, now);
}

export function recoverEnergy(state: MetaState, now = Date.now()): MetaState {
  if (state.energy >= ENERGY_MAX) return { ...state, energyAt: now };
  const gained = Math.floor((now - state.energyAt) / ENERGY_MS);
  if (gained <= 0) return state;
  const energy = Math.min(ENERGY_MAX, state.energy + gained);
  return { ...state, energy, energyAt: energy >= ENERGY_MAX ? now : state.energyAt + gained * ENERGY_MS };
}

export function msToNextEnergy(state: MetaState, now = Date.now()): number {
  if (state.energy >= ENERGY_MAX) return 0;
  return Math.max(0, state.energyAt + ENERGY_MS - now);
}

export function totalStars(state: MetaState): number {
  return Object.values(state.stars).reduce((a, b) => a + b, 0);
}

export function loadMeta(now = Date.now()): MetaState {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return defaultMeta(now);
    return normalize(JSON.parse(raw), now);
  } catch {
    return defaultMeta(now);
  }
}

export function saveMeta(state: MetaState): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({ ...state, updatedAt: Date.now() }));
  } catch {
    // Приватный режим и переполненное хранилище не должны ломать игру.
  }
}

export interface WinResult {
  levelId: number;
  stars: number;
  score: number;
  cascade: number;
}

export type MetaAction =
  | { t: "win"; result: WinResult; coins: number; gems: number; xp: number; eventPoints: number; eventId: string }
  | { t: "fail"; levelId: number; energy: boolean }
  | { t: "spendEnergy"; levelId: number }
  | { t: "buy"; offer: ShopPurchase; price: { coins?: number; gems?: number }; id: string }
  | { t: "useBooster"; kind: BoosterKind | SpecialKind }
  | { t: "claimChest"; starsAt: number; coins: number; gems: number }
  | { t: "claimDaily"; day: number; coins: number; gems: number; booster?: string; streak: number }
  | { t: "claimPass"; tier: number; coins: number; gems: number; booster?: string; premium?: boolean }
  | { t: "claimEvent"; step: number; coins: number; gems: number; booster?: string; eventId: string }
  | {
      t: "spinWheel";
      free: boolean;
      gemsCost: number;
      prize: { coins?: number; gems?: number; booster?: string; energy?: boolean };
    }
  | { t: "watchAd"; coins: number }
  | { t: "share"; coins: number }
  | { t: "seenPromo"; id: string }
  | { t: "settings"; patch: Partial<Pick<MetaState, "sound" | "music" | "hints">> }
  | { t: "topUpEnergy" }
  | { t: "tick" }
  | { t: "reset" };

export function reduce(state: MetaState, action: MetaAction, now = Date.now()): MetaState {
  const next = { ...state, updatedAt: now };
  switch (action.t) {
    case "tick":
      // Отдельное действие: часы на экране должны досчитывать энергию, не трогая остальной сейв.
      return recoverEnergy(next, now);
    case "win": {
      const { levelId, stars, score, cascade } = action.result;
      const isEvent = levelId >= EVENT_LEVEL_MIN;
      // Повтор ивент-уровня в тот же день: звёзды и счёт пишутся, награды — нет.
      const repeat = isEvent && state.eventLevelDay === dayIndex(now);
      const best = Math.max(next.stars[levelId] ?? 0, stars);
      next.stars = { ...next.stars, [levelId]: best };
      if (!repeat) {
        next.coins += action.coins;
        next.gems += action.gems;
        next.passXp += action.xp;
        // Новый цикл ивента обнуляет лестницу: очки прошлого марафона не переедают новый.
        if (next.eventId !== action.eventId) {
          next.eventId = action.eventId;
          next.eventPoints = 0;
          next.eventClaimed = [];
        }
        next.eventPoints += action.eventPoints;
      }
      next.wins += 1;
      next.totalScore += score;
      next.bestCascade = Math.max(next.bestCascade, cascade);
      // Ивент-уровень (id >= EVENT_LEVEL_MIN) не двигает кампанию: иначе одна
      // победа на ежедневном уровне открыла бы весь терем.
      if (isEvent) next.eventLevelDay = dayIndex(now);
      else next.level = Math.max(next.level, Math.min(LEVELS.length, levelId + 1));
      return next;
    }
    case "spendEnergy":
      return { ...next, energy: Math.max(0, next.energy - 1), energyAt: next.energy >= ENERGY_MAX ? now : next.energyAt };
    case "fail":
      return next;
    case "buy": {
      next.coins -= action.price.coins ?? 0;
      next.gems -= action.price.gems ?? 0;
      next.coins += action.offer.coins ?? 0;
      next.gems += action.offer.gems ?? 0;
      for (const [kind, count] of Object.entries(action.offer.boosters ?? {})) {
        next.boosts = { ...next.boosts, [kind]: (next.boosts[kind] ?? 0) + (count ?? 0) };
      }
      if (action.offer.premium) next.passPremium = true;
      next.purchases = { ...next.purchases, [action.id]: (next.purchases[action.id] ?? 0) + 1 };
      return next;
    }
    case "useBooster": {
      const owned = next.boosts[action.kind] ?? 0;
      if (owned <= 0) return state;
      next.boosts = { ...next.boosts, [action.kind]: owned - 1 };
      return next;
    }
    case "claimChest": {
      if (next.chests.includes(action.starsAt)) return state;
      next.chests = [...next.chests, action.starsAt];
      next.coins += action.coins;
      next.gems += action.gems;
      return next;
    }
    case "claimDaily": {
      if (next.dailyAt && dayIndex(next.dailyAt) === dayIndex(now)) return state;
      next.dailyAt = now;
      next.streak = action.streak;
      next.coins += action.coins;
      next.gems += action.gems;
      if (action.booster) next.boosts = { ...next.boosts, [action.booster]: (next.boosts[action.booster] ?? 0) + 1 };
      return next;
    }
    case "claimPass": {
      if (next.passClaimed.includes(action.tier)) return state;
      next.passClaimed = [...next.passClaimed, action.tier];
      next.coins += action.coins;
      next.gems += action.gems;
      if (action.booster) next.boosts = { ...next.boosts, [action.booster]: (next.boosts[action.booster] ?? 0) + 1 };
      return next;
    }
    case "claimEvent": {
      if (next.eventId !== action.eventId) return state;
      if (next.eventClaimed.includes(action.step)) return state;
      next.eventClaimed = [...next.eventClaimed, action.step];
      next.coins += action.coins;
      next.gems += action.gems;
      if (action.booster) next.boosts = { ...next.boosts, [action.booster]: (next.boosts[action.booster] ?? 0) + 1 };
      return next;
    }
    case "spinWheel": {
      const today = dayIndex(now);
      if (action.free) {
        // Второй «бесплатный» за сутки — отказ, а не тихая покупка: редьюсер
        // не доверяет тому, что UI посчитал спин свободным.
        if (next.wheelDay === today) return state;
        next.wheelDay = today;
      } else {
        if (next.gems < action.gemsCost) return state;
        next.gems -= action.gemsCost;
      }
      next.coins += action.prize.coins ?? 0;
      next.gems += action.prize.gems ?? 0;
      if (action.prize.booster)
        next.boosts = { ...next.boosts, [action.prize.booster]: (next.boosts[action.prize.booster] ?? 0) + 1 };
      if (action.prize.energy) {
        next.energy = ENERGY_MAX;
        next.energyAt = now;
      }
      return next;
    }
    case "watchAd":
      return { ...next, coins: next.coins + action.coins };
    case "share":
      return { ...next, gems: next.gems + 1, coins: next.coins + action.coins };
    case "seenPromo":
      return next.promoSeen.includes(action.id) ? state : { ...next, promoSeen: [...next.promoSeen, action.id] };
    case "settings":
      return { ...next, ...action.patch };
    case "topUpEnergy":
      return { ...next, energy: ENERGY_MAX, energyAt: now };
    case "reset":
      return defaultMeta(now);
  }
}
