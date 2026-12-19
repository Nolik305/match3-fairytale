import { dayIndex } from "./save";
import type { TileKind } from "../game/types";

/**
 * Ежедневные задания — двигатель удержания жанра: три дела на день из реального
 * геймплея (собирать, бить блоки, выигрывать), прогресс капает с каждого забега,
 * даже проигранного. Состав дня deterministic от номера дня — как витрина,
 * без сервера.
 */

export interface RunStats {
  collected: Partial<Record<TileKind, number>>;
  blockers: number;
  specials: number;
  boosters: number;
  bestCascade: number;
  won: boolean;
}

export function emptyRunStats(): RunStats {
  return { collected: {}, blockers: 0, specials: 0, boosters: 0, bestCascade: 0, won: false };
}

export type QuestKind = "collect" | "blockers" | "wins" | "specials" | "boosters" | "cascade";

export interface Quest {
  id: string;
  kind: QuestKind;
  tile?: TileKind;
  target: number;
  label: string;
  texture: string;
  coins: number;
  gems: number;
  booster?: string;
  xp: number;
}

export interface QuestState extends Quest {
  progress: number;
  done: boolean;
  claimed: boolean;
}

/** Сундук за все три задания дня — один раз в сутки. */
export const QUEST_CHEST = { coins: 350, gems: 3, xp: 120, label: "Кощеев сундук" };

const TILE_QUESTS: TileKind[] = ["apple", "rose", "potion", "key", "mirror", "wand", "crown"];

/** Стабильный хеш дня и индекса: один и тот же день у всех игроков одинаков. */
function h(seed: number, i: number): number {
  return (Math.imul(seed, 73856093) ^ Math.imul(i + 1, 19349663)) >>> 0;
}

export function dailyQuests(seed = dayIndex()): QuestState[] {
  const kinds: QuestKind[] = ["collect", "blockers", "wins", "specials", "boosters", "cascade"];
  const picked = kinds.map((k, i) => ({ k, i })).sort((a, b) => h(seed, a.i) - h(seed, b.i)).slice(0, 3);
  return picked.map(({ k }, slot) => {
    const base = { id: `q-${seed}-${slot}`, progress: 0, done: false, claimed: false };
    switch (k) {
      case "collect": {
        const tile = TILE_QUESTS[seed % TILE_QUESTS.length];
        return { ...base, kind: k, tile, target: 24 + ((seed * 7) % 17), label: `Собери ${24 + ((seed * 7) % 17)} фишек «${tileName(tile)}»`, texture: `tile_${tile}`, coins: 130, gems: 0, xp: 80 };
      }
      case "blockers": {
        const target = 7 + ((seed * 3) % 6);
        return { ...base, kind: k, target, label: `Разбей ${target} преград`, texture: "bl_ice", coins: 150, gems: 0, xp: 80 };
      }
      case "wins": {
        const target = 1 + ((seed * 5) % 3);
        return { ...base, kind: k, target, label: `Победи в ${target} ${target === 1 ? "уровне" : "уровнях"}`, texture: "ic_trophy", coins: 180, gems: 1, xp: 90 };
      }
      case "specials": {
        const target = 3 + ((seed * 11) % 4);
        return { ...base, kind: k, target, label: `Взорви ${target} спецфишек`, texture: "sp_bomb", coins: 140, gems: 0, booster: "hammer", xp: 80 };
      }
      case "boosters": {
        const target = 3 + ((seed * 17) % 4);
        return { ...base, kind: k, target, label: `Примени ${target} бустеров`, texture: "ic_hammer", coins: 120, gems: 0, xp: 70 };
      }
      case "cascade": {
        const target = 2 + ((seed * 13) % 3);
        return { ...base, kind: k, target, label: `Каскад x${target} в одном забеге`, texture: "sp_prism", coins: 160, gems: 1, xp: 90 };
      }
    }
  });
}

const TILE_NAMES: Record<TileKind, string> = {
  apple: "яблоко",
  crown: "корону",
  mirror: "зеркало",
  key: "ключ",
  potion: "зелье",
  wand: "палочку",
  rose: "розу",
};

function tileName(kind: TileKind): string {
  return TILE_NAMES[kind];
}

/**
 * Прогресс от одного забега: счётчики складываются, каскад — лучшее за забег
 * (его нельзя «накопить» суммой).
 */
export function applyRunStats(quests: QuestState[], s: RunStats): QuestState[] {
  return quests.map((q) => {
    if (q.claimed || q.done) return q;
    if (q.kind === "cascade") {
      const progress = Math.max(q.progress, s.bestCascade);
      return { ...q, progress, done: progress >= q.target };
    }
    let add = 0;
    if (q.kind === "collect") add = q.tile ? s.collected[q.tile] ?? 0 : 0;
    if (q.kind === "blockers") add = s.blockers;
    if (q.kind === "wins") add = s.won ? 1 : 0;
    if (q.kind === "specials") add = s.specials;
    if (q.kind === "boosters") add = s.boosters;
    const progress = Math.min(q.target, q.progress + add);
    return { ...q, progress, done: progress >= q.target };
  });
}

export function questsAllDone(quests: QuestState[]): boolean {
  return quests.length > 0 && quests.every((q) => q.claimed);
}
