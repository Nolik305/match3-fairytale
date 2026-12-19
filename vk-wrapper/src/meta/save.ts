import type { BoosterKind, SpecialKind } from "../game/types";
import { nextLevelId, progressionIndex } from "../game/levels";
import { BOOSTER_PRICE, ENERGY_REFILL_GEMS, failReward } from "./economy";
import { applyRunStats, dailyQuests, QUEST_CHEST, type QuestState, type RunStats } from "./quests";
import { TEAM_STEPS, teamTotal, teamWeekId } from "./team";

export const SAVE_KEY = "skaz-kristally:save:v1";
export const ENERGY_MAX = 5;
// 10 минут на сердце: при двух минутах энергия не кончается никогда и игрок не
// понимает, зачем она; при 30 (норма садовых кроссоверов) VK-аудитория отваливается.
export const ENERGY_MS = 600_000;
export const DAY_MS = 86_400_000;
/** Сезон пропуска: три недели, после — обнуление колонок и покупкой заново. */
export const SEASON_DAYS = 21;
/** Предел списков просмотренного: сюжетных сцен и промо меньше, запас — на десять раз. */
const SEEN_CAP = 200;
/** Цикл календаря входов: неделя, как и марафон, чтобы ритмы совпадали. */
export const CHECKIN_DAYS = 7;
/** Ивент-уровни стартуют с этого id: по нему сейв отличает их от кампании. */
export const EVENT_LEVEL_MIN = 9000;
/** После стольких поражений подряд включается защита автора. */
export const RESCUE_AT = 3;
/** Сколько ходов даёт защита сверх уровня. */
export const RESCUE_MOVES = 5;
/** Coin Rush: потолок монет за забег (кристаллов — ◆), и бесплатных рекламных допов в сутки. */
export const COIN_RUSH_CAP = 400;
export const COIN_RUSH_GEM_CAP = 3;
export const COIN_RUSH_AD_MAX = 2;

/**
 * Лестница победного стрика: на какой победе серии и что выдаём. Короны (👑) —
 * мета-валюта «Чертога»: их не купить за монеты, только серия побед. После
 * верхней ступени лестница не гаснет: каждая следующая дюжина даёт верхний приз.
 */
export interface StreakAward {
  at: number;
  coins: number;
  gems: number;
  crowns: number;
  booster?: string;
}
export const STREAK_TIERS: StreakAward[] = [
  { at: 3, coins: 200, gems: 0, crowns: 1 },
  { at: 5, coins: 300, gems: 1, crowns: 1 },
  { at: 8, coins: 500, gems: 2, crowns: 2 },
  { at: 12, coins: 800, gems: 3, crowns: 3, booster: "prePrism" },
];

/** «Чертог» — VIP за короны: потолок энергии +2♥ и жалованье при входе в день. */
export const VIP_COST = 4;
export const VIP_DAYS = 14;
export const VIP_STIPEND = { coins: 150, gems: 1 };

/** Витрина, стрик и ивент считаются по календарным суткам, а не по «24 часам назад». */
export function dayIndex(now = Date.now()): number {
  return Math.floor(now / DAY_MS);
}

export function seasonIdOf(now = Date.now()): string {
  return `season-${Math.floor(dayIndex(now) / SEASON_DAYS)}`;
}

export function checkInCycleOf(now = Date.now()): string {
  return `ci-${Math.floor(dayIndex(now) / CHECKIN_DAYS)}`;
}

/** Слот сегодняшнего дня в недельном календаре (1..7). */
export function checkInToday(now = Date.now()): number {
  return (dayIndex(now) % CHECKIN_DAYS) + 1;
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
  /** Три задания сегодняшнего дня; состав deterministic от номера дня. */
  quests: QuestState[];
  questDay: number | null;
  /** День, в который забрали сундук за все три задания. */
  questChestDay: number | null;
  /** id недельного цикла календаря и забранные в нём слоты (1..7). */
  checkInCycle: string;
  checkInDone: number[];
  /** День, в который уже крутили бесплатное колесо. */
  wheelDay: number | null;
  /** День ивент-уровня, пройденного сегодня: повторный запуск не даёт наград. */
  eventLevelDay: number | null;
  /** id сезона пропуска: при смене обнуляются колонки и премиум. */
  season: string;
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
  theme: "light" | "dark";
  /** Уровень, на котором идёт серия поражений; на победе или смене уровня гаснет. */
  failLevel: number | null;
  failStreak: number;
  /** Защита включена на этот уровень: одна бесплатная попытка с +5 ходами. */
  rescueLevel: number | null;
  /** День, в который уже потратили бесплатный забег Coin Rush. */
  coinRushDay: number | null;
  /** Лучший урожай монет в Coin Rush — для плашки рекорда. */
  coinRushBest: number;
  /** Победы подряд: поражение обнуляет, вехи лестницы выдают короны. */
  streak: number;
  streakBest: number;
  /** Короны — валюта «Чертога», не покупается за монеты. */
  crowns: number;
  /** До какого момента куплен «Чертог»; null — не активен. */
  vipUntil: number | null;
  /** Награда последнего вехового стрика: экран победы показывает её один раз. */
  streakAward: StreakAward | null;
  /** Неделя дружины (id текущего недельного забега). */
  teamWeek: string;
  /** Очки, набранные за текущую неделю, — топливо командной лестницы. */
  weekScore: number;
  /** Какие ступени дружины уже забраны на этой неделе. */
  teamClaimed: number[];
  /** Сюжетные сцены, которые игрок уже видел. */
  storySeen: string[];
  updatedAt: number;
}

export function defaultMeta(now = Date.now()): MetaState {
  const day = dayIndex(now);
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
    quests: dailyQuests(day),
    questDay: day,
    questChestDay: null,
    checkInCycle: checkInCycleOf(now),
    checkInDone: [],
    wheelDay: null,
    eventLevelDay: null,
    season: seasonIdOf(now),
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
    theme: "light",
    failLevel: null,
    failStreak: 0,
    rescueLevel: null,
    coinRushDay: null,
    coinRushBest: 0,
    streak: 0,
    streakBest: 0,
    crowns: 0,
    vipUntil: null,
    streakAward: null,
    teamWeek: teamWeekId(now),
    weekScore: 0,
    teamClaimed: [],
    storySeen: [],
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
  state.quests = Array.isArray(state.quests) ? state.quests : [];
  state.checkInDone = Array.isArray(state.checkInDone) ? state.checkInDone : [];
  state.teamClaimed = Array.isArray(state.teamClaimed) ? state.teamClaimed : [];
  state.storySeen = Array.isArray(state.storySeen) ? state.storySeen : [];
  // Сейвы до квестов и сезона: roll заполнит сегодняшние поля и обнулит
  // устаревшие колонки пропуска при первом же чтении.
  roll(state, now);
  return recoverEnergy(state, now);
}

/** Перевал суток и сезона: прогоны перед любым действием, идемпотентен. */
function roll(next: MetaState, now: number): void {
  const day = dayIndex(now);
  if (next.questDay !== day) {
    next.questDay = day;
    next.quests = dailyQuests(day);
  }
  const cycle = checkInCycleOf(now);
  if (next.checkInCycle !== cycle) {
    next.checkInCycle = cycle;
    next.checkInDone = [];
  }
  const week = teamWeekId(now);
  if (next.teamWeek !== week) {
    // Новая неделя дружины: очки недели и забранные ступени начинаются заново.
    next.teamWeek = week;
    next.weekScore = 0;
    next.teamClaimed = [];
  }
  const season = seasonIdOf(now);
  if (next.season !== season) {
    next.season = season;
    next.passXp = 0;
    next.passClaimed = [];
    next.passPremium = false;
  }
}

/** Чертог активен? Просроченный срок считается выключенным, даже если его не «сняли». */
export function isVip(state: MetaState, now = Date.now()): boolean {
  return state.vipUntil !== null && state.vipUntil > now;
}

/** Потолок энергии: у гостя Чертога на две сердца больше. */
export function energyCap(state: MetaState, now = Date.now()): number {
  return ENERGY_MAX + (isVip(state, now) ? 2 : 0);
}

/** Веха стрика: точное попадание в ступень, а выше лестницы — каждая следующая дюжина. */
export function streakAwardFor(streak: number): StreakAward | null {
  const tier = STREAK_TIERS.find((t) => t.at === streak);
  if (tier) return tier;
  const top = STREAK_TIERS[STREAK_TIERS.length - 1];
  return streak > top.at && streak % top.at === 0 ? top : null;
}

export function recoverEnergy(state: MetaState, now = Date.now()): MetaState {
  const cap = energyCap(state, now);
  if (state.energy >= cap) return { ...state, energyAt: now };
  const gained = Math.floor((now - state.energyAt) / ENERGY_MS);
  if (gained <= 0) return state;
  const energy = Math.min(cap, state.energy + gained);
  return { ...state, energy, energyAt: energy >= cap ? now : state.energyAt + gained * ENERGY_MS };
}

export function msToNextEnergy(state: MetaState, now = Date.now()): number {
  if (state.energy >= energyCap(state, now)) return 0;
  return Math.max(0, state.energyAt + ENERGY_MS - now);
}

/**
 * Звёзды карты — только кампейн: ивент-уровни живут отдельной нумерацией (9000+),
 * и их звёзды не должны открывать сундуки на карте.
 */
export function totalStars(state: MetaState): number {
  return Object.entries(state.stars).reduce((sum, [id, n]) => (progressionIndex(Number(id)) >= 0 ? sum + (n ?? 0) : sum), 0);
}

/**
 * Выдача бустера с потолком запаса. Награды (стрик, задания, колесо, пропуск)
 * раньше набивали склад выше предела магазина — призма из серии побед шла вместо
 * покупки, и потолок из прайса терял смысл.
 */
export function withBooster(boosts: Record<string, number>, kind: string | undefined, count: number): Record<string, number> {
  if (!kind) return boosts;
  const add = Math.max(0, Math.floor(Number(count)));
  if (!add) return boosts;
  const max = BOOSTER_PRICE[kind as BoosterKind]?.max ?? 9;
  return { ...boosts, [kind]: Math.min(max, (boosts[kind] ?? 0) + add) };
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
  | { t: "fail"; levelId: number }
  | { t: "spendEnergy"; levelId: number }
  | { t: "buy"; offer: ShopPurchase; price: { coins?: number; gems?: number }; id: string }
  | { t: "useBooster"; kind: BoosterKind | SpecialKind }
  | { t: "claimChest"; starsAt: number; coins: number; gems: number }
  | { t: "runStats"; stats: RunStats }
  /** Награды берутся из задания в сейве, а не из action: UI не диктует сумму. */
  | { t: "claimQuest"; id: string }
  | { t: "claimQuestChest" }
  | { t: "claimCheckIn"; day: number; coins: number; gems: number; booster?: string; count: number; cost: number }
  | { t: "claimPass"; tier: number; coins: number; gems: number; booster?: string; premium?: boolean }
  | { t: "claimEvent"; step: number; coins: number; gems: number; booster?: string; eventId: string }
  /** Ступень дружины: награду редьюсер берёт из своей таблицы, шаг — единственный вход. */
  | { t: "claimTeam"; step: number }
  /** Сюжетная сцена показана: повторный показ той же id — no-op. */
  | { t: "seenStory"; id: string }
  | {
      t: "spinWheel";
      free: boolean;
      gemsCost: number;
      prize: { coins?: number; gems?: number; booster?: string; energy?: boolean };
    }
  | { t: "watchAd"; coins: number }
  | { t: "share"; coins: number }
  | { t: "seenPromo"; id: string }
  | { t: "settings"; patch: Partial<Pick<MetaState, "sound" | "music" | "hints" | "theme">> }
  | { t: "topUpEnergy" }
  | { t: "adEnergy" }
  /** Старт Coin Rush: free — бесплатный суточный забег, ad — платок рекламой. */
  | { t: "startRush"; free: boolean }
  | { t: "rushResult"; coins: number; gems: number }
  /** Забирает жетон защиты при старте попытки. */
  | { t: "consumeRescue" }
  /** Чертог за короны: цена и срок известны только редьюсеру. */
  | { t: "buyVip" }
  | { t: "tick" }
  | { t: "reset" }
  /** Серверный сейв вместо локального: так прогресс переезжает между устройствами. */
  | { t: "adopt"; state: MetaState };

export function reduce(state: MetaState, action: MetaAction, now = Date.now()): MetaState {
  const next = { ...state, updatedAt: now };
  // Полночь могла перейти, пока игра открыта: задания, календарь и сезон
  // догоняются до текущего дня до любого действия.
  roll(next, now);
  switch (action.t) {
    case "tick":
      // Отдельное действие: часы на экране должны досчитывать энергию, не трогая остальной сейв.
      return recoverEnergy(next, now);
    case "win": {
      const { levelId, stars, score, cascade } = action.result;
      const isEvent = levelId >= EVENT_LEVEL_MIN;
      // Повтор ивент-уровня в тот же день: звёзды и счёт пишутся, награды — нет.
      const repeat = isEvent && state.eventLevelDay === dayIndex(now);
      // Звёзды карты — только у кампейна: ивент-уровни идут отдельной нумерацией
      // (9000+), и их звёзды открывали бы сундуки на карте.
      if (!isEvent) {
        const best = Math.max(next.stars[levelId] ?? 0, stars);
        next.stars = { ...next.stars, [levelId]: best };
      }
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
      next.weekScore += score;
      next.bestCascade = Math.max(next.bestCascade, cascade);
      // Стрика лента считается здесь, а не в UI: выдать «серию из 12» постфактум
      // нельзя — редьюсер сам смотрит на streak и начисляет веховые награды.
      next.streak += 1;
      next.streakBest = Math.max(next.streakBest, next.streak);
      const award = streakAwardFor(next.streak);
      if (award) {
        next.streakAward = award;
        next.coins += award.coins;
        next.gems += award.gems;
        next.crowns += award.crowns;
        next.boosts = withBooster(next.boosts, award.booster, 1);
      } else {
        next.streakAward = null;
      }
      // Победа затыкает серию поражений и забирает незадействованную защиту.
      if (action.result.levelId === next.failLevel) {
        next.failLevel = null;
        next.failStreak = 0;
      }
      if (action.result.levelId === next.rescueLevel) next.rescueLevel = null;
      // Ивент-уровень (id >= EVENT_LEVEL_MIN) не двигает кампанию: иначе одна
      // победа на ежедневном уровне открыла бы весь терем.
      if (isEvent) next.eventLevelDay = dayIndex(now);
      else {
        // Фронтир двигается по тропе PROGRESSION, а не по id: вставные уровни
        // идут внутри главы, и «id+1» то прыгал бы в следующую главу, то застревал.
        const nx = nextLevelId(levelId);
        if (nx !== null && progressionIndex(nx) > progressionIndex(next.level)) next.level = nx;
      }
      return next;
    }
    case "spendEnergy": {
      const cap = energyCap(next, now);
      return { ...next, energy: Math.max(0, next.energy - 1), energyAt: next.energy >= cap ? now : next.energyAt };
    }
    case "fail": {
      // Любое поражение гасит победную серию — иначе лестница была бы «однажды и навсегда».
      next.streak = 0;
      next.streakAward = null;
      // Утешительный куш платит редьюсер, а не отдельное действие из UI: раньше
      // он уходил как «награда за рекламу» и съедал суточный лимит настоящих
      // роликов, а сумму диктовал экран.
      next.coins += failReward(action.levelId).coins;
      // Считаем только серию на одном уровне: поражение на другом начинает заново.
      if (action.levelId !== next.failLevel) {
        next.failLevel = action.levelId;
        next.failStreak = 1;
      } else {
        next.failStreak += 1;
      }
      if (next.failStreak >= RESCUE_AT) {
        next.rescueLevel = action.levelId;
        // После выдачи жетона серия обнуляется: иначе защищённые попытки
        // шли бы конвейером, и уровень переставал быть препятствием.
        next.failLevel = null;
        next.failStreak = 0;
      }
      return next;
    }
    case "buy": {
      next.coins -= action.price.coins ?? 0;
      next.gems -= action.price.gems ?? 0;
      next.coins += action.offer.coins ?? 0;
      next.gems += action.offer.gems ?? 0;
      for (const [kind, count] of Object.entries(action.offer.boosters ?? {})) {
        next.boosts = withBooster(next.boosts, kind, count ?? 0);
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
    case "runStats":
      next.quests = applyRunStats(next.quests, action.stats);
      return next;
    case "claimQuest": {
      const q = next.quests.find((x) => x.id === action.id);
      if (!q || !q.done || q.claimed) return state;
      next.quests = next.quests.map((x) => (x.id === q.id ? { ...x, claimed: true } : x));
      next.coins += q.coins;
      next.gems += q.gems;
      next.passXp += q.xp;
      next.boosts = withBooster(next.boosts, q.booster, 1);
      return next;
    }
    case "claimQuestChest": {
      // Сундук — только когда все три задания забраны и только раз в сутки.
      if (next.questChestDay === dayIndex(now)) return state;
      if (!next.quests.length || !next.quests.every((q) => q.claimed)) return state;
      next.questChestDay = dayIndex(now);
      next.coins += QUEST_CHEST.coins;
      next.gems += QUEST_CHEST.gems;
      next.passXp += QUEST_CHEST.xp;
      return next;
    }
    case "claimCheckIn": {
      const today = checkInToday(now);
      if (action.day < 1 || action.day > CHECKIN_DAYS) return state;
      if (action.day > today || next.checkInDone.includes(action.day)) return state;
      // Сегодняшний слот — бесплатно, прошедшие — выкуп; редьюсер не верит,
      // какую цену посчитал UI, и прошедшее даром не отдаёт.
      if (action.day === today) {
        if (action.cost !== 0) return state;
      } else {
        if (action.cost <= 0 || next.coins < action.cost) return state;
        next.coins -= action.cost;
      }
      next.checkInDone = [...next.checkInDone, action.day];
      next.coins += action.coins;
      next.gems += action.gems;
      next.passXp += 40;
      next.boosts = withBooster(next.boosts, action.booster, action.count);
      // Жалованье Чертога: редьюсер сам смотрит на срок подписки, день и факт входа.
      if (isVip(next, now)) {
        next.coins += VIP_STIPEND.coins;
        next.gems += VIP_STIPEND.gems;
      }
      return next;
    }
    case "claimPass": {
      if (next.passClaimed.includes(action.tier)) return state;
      next.passClaimed = [...next.passClaimed, action.tier];
      next.coins += action.coins;
      next.gems += action.gems;
      next.boosts = withBooster(next.boosts, action.booster, 1);
      return next;
    }
    case "claimEvent": {
      if (next.eventId !== action.eventId) return state;
      if (next.eventClaimed.includes(action.step)) return state;
      next.eventClaimed = [...next.eventClaimed, action.step];
      next.coins += action.coins;
      next.gems += action.gems;
      next.boosts = withBooster(next.boosts, action.booster, 1);
      return next;
    }
    case "claimTeam": {
      const step = TEAM_STEPS[action.step];
      if (!step || next.teamClaimed.includes(action.step)) return state;
      // Прогресс — общее очко недели (моё + соседи), и считает его редьюсер,
      // а не экран: нарисовать себе «40 000» в UI нельзя.
      if (teamTotal(next.weekScore, next.teamWeek, now) < step.at) return state;
      next.teamClaimed = [...next.teamClaimed, action.step];
      next.coins += step.coins;
      next.gems += step.gems;
      next.boosts = withBooster(next.boosts, step.booster, 1);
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
      next.boosts = withBooster(next.boosts, action.prize.booster, 1);
      if (action.prize.energy) {
        next.energy = energyCap(next, now);
        next.energyAt = now;
      }
      return next;
    }
    case "watchAd":
      return { ...next, coins: next.coins + action.coins };
    case "share":
      return { ...next, gems: next.gems + 1, coins: next.coins + action.coins };
    case "seenPromo":
    case "seenStory": {
      // Метки просмотра копятся в сейве без предела: чужой id на каждый запрос
      // раздувал бы и сейв игрока, и строку в базе. Старые метки выпадают.
      const key = action.t === "seenPromo" ? "promoSeen" : "storySeen";
      const list = next[key];
      if (list.includes(action.id)) return state;
      return { ...next, [key]: [...list, String(action.id).slice(0, 64)].slice(-SEEN_CAP) };
    }
    case "settings":
      return { ...next, ...action.patch };
    case "topUpEnergy": {
      // Дозаправка платная: кнопка подписана «5 ◆», а редьюсер не верит, что UI
      // уже списал — иначе энергия была бы бесплатной.
      if (next.gems < ENERGY_REFILL_GEMS) return state;
      return { ...next, gems: next.gems - ENERGY_REFILL_GEMS, energy: energyCap(next, now), energyAt: now };
    }
    case "adEnergy": {
      const cap = energyCap(next, now);
      next.energy = Math.min(cap, next.energy + 2);
      if (next.energy >= cap) next.energyAt = now;
      return next;
    }
    case "buyVip": {
      // Покупка только за короны; просроченный Чертог не «продлевается» от нуля
      // задним числом — отсчёт от текущего момента, активный — от конца срока.
      if (next.crowns < VIP_COST) return state;
      next.crowns -= VIP_COST;
      next.vipUntil = Math.max(now, next.vipUntil ?? 0) + VIP_DAYS * DAY_MS;
      return next;
    }
    case "consumeRescue":
      return { ...next, rescueLevel: null };
    case "startRush": {
      // Право на игру забирается на старте, а не на результате: перезагрузка
      // страницы посреди забега не должна оставлять бесплатный забег на сегодня.
      const day = dayIndex(now);
      if (action.free) {
        if (next.coinRushDay === day) return state;
        return { ...next, coinRushDay: day };
      }
      const key = `rush-ad-${day}`;
      if ((next.purchases[key] ?? 0) >= COIN_RUSH_AD_MAX) return state;
      return { ...next, purchases: { ...next.purchases, [key]: (next.purchases[key] ?? 0) + 1 } };
    }
    case "rushResult": {
      // Сумму диктует поле, но потолок редьюсер знает лучше UI.
      const coins = Math.max(0, Math.min(Math.floor(action.coins), COIN_RUSH_CAP));
      const gems = Math.max(0, Math.min(Math.floor(action.gems), COIN_RUSH_GEM_CAP));
      return { ...next, coins: next.coins + coins, gems: next.gems + gems, coinRushBest: Math.max(next.coinRushBest, coins) };
    }
    case "reset":
      return defaultMeta(now);
    case "adopt":
      // Приходит состояние с сервера: оно проходит через тот же normalize,
      // чтобы битая копия не уехала в интерфейс.
      return normalize(action.state, now);
  }
}
