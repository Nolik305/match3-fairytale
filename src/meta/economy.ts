import { LEVELS } from "../game/levels";
import type { BoosterKind } from "../game/types";
import type { MetaState } from "./save";

/**
 * Экономика в духе жанра: всё, что нужно для победы, игрок зарабатывает игрой,
 * деньги лишь ускоряют. Цены подобраны так, чтобы на наградах с 6–8 уровней
 * хватало на один бустер — привычка покупать появляется раньше, чем дефицит.
 */

export const BOOSTER_PRICE: Record<BoosterKind, { coins?: number; gems?: number; max?: number }> = {
  hammer: { coins: 120, max: 9 },
  swap: { coins: 100, max: 9 },
  shuffle: { coins: 90, max: 9 },
  moves: { coins: 220, gems: 2, max: 5 },
  preRocket: { coins: 260, max: 5 },
  preBomb: { coins: 300, max: 5 },
  prePrism: { coins: 520, gems: 4, max: 3 },
};

/** Награда за победу: звёзды влияют сильнее номера уровня — хитрость для «ещё одного уровня». */
export function winReward(levelId: number, stars: number): { coins: number; gems: number; xp: number; eventPoints: number } {
  // Ивент-уровни идут отдельной нумерацией (9000+): их id в формуле дали бы
  // тысячник монет за победу, поэтому считаем награду по длине кампании.
  const id = Math.min(levelId, LEVELS.length);
  return {
    coins: 45 + id * 5 + stars * 35,
    gems: stars >= 3 ? 2 : stars >= 2 ? 1 : 0,
    xp: 40 + stars * 30,
    eventPoints: 20 + stars * 15,
  };
}

/** Утешительный куш за поражение: без него слитый уровень ощущается наказанием. */
export function failReward(levelId: number): { coins: number } {
  // Ивент-уровни идут отдельной нумерацией (9000+): по их id куш вырос бы до
  // тысячник, поэтому считаем по длине кампании — как в winReward.
  const id = Math.min(levelId, LEVELS.length);
  return { coins: 20 + id * 2 };
}

/** Подарки на карте за суммарные звёзды — веха каждые 15 звёзд, до упора. */
export const CHEST_STEP = 15;

export interface ChestReward {
  starsAt: number;
  coins: number;
  gems: number;
  label: string;
}

export function chests(count = 8): ChestReward[] {
  return Array.from({ length: count }, (_, i) => {
    const starsAt = (i + 1) * CHEST_STEP;
    return {
      starsAt,
      coins: 150 + i * 90,
      gems: i % 2 === 1 ? 3 : 1,
      label: i >= 6 ? "Сундук фей" : i >= 4 ? "Шкатулка" : "Мешок монет",
    };
  });
}

export function chestReady(state: MetaState, total: number): boolean {
  return chests().some((c) => c.starsAt <= total && !state.chests.includes(c.starsAt));
}

/** Хватает ли валюты на цену и не ушёл ли оффер в лимит. */
export function canBuy(
  state: MetaState,
  price: { coins?: number; gems?: number },
  opts?: { limit?: number; owned?: number },
): boolean {
  // Лимит 0 — не «купить ноль раз», а «без ограничения»: иначе бесконечные офферы вечны недоступны.
  const limit = opts?.limit ?? 0;
  if (limit > 0 && (opts?.owned ?? 0) >= limit) return false;
  return state.coins >= (price.coins ?? 0) && state.gems >= (price.gems ?? 0);
}

/** Цена «+5 ходов» за просмотр рекламы: столько же, сколько дал бы щедрый уровень. */
export const AD_COINS = 120;
export const SHARE_COINS = 60;
export const ENERGY_REFILL_GEMS = 5;
