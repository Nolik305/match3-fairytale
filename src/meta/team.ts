/**
 * «Дружина» — недельный командный забег без сервера. Настоящих соигроков
 * мини-апп не видит (у VK нет межигроковых очков через мост), поэтому состав
 * сказочный: имена и вклад соседей детерминированы от номера недели, как и
 * соперники зала славы. Пороги ступеней считаются от общего очка команды —
 * их редьюсер пересчитывает сам, UI пороги не передаёт.
 */

import { dayIndex } from "./save";

export interface TeamMate {
  key: string;
  name: string;
  score: number;
}

export interface TeamStep {
  at: number;
  coins: number;
  gems: number;
  booster?: string;
  label: string;
}

const MATE_NAMES = [
  "Марфуша", "Илейка", "Василиса", "Кощюшка", "Совёнок",
  "Лесун", "Русалка", "Байун", "Беловодка", "Змеевич",
];

export const TEAM_NAMES = ["Дружина Беловодья", "Светка Терема", "Путь-дорожка", "Горница", "Стан"];

/** Неделя дружины: та же семёрка суток, что и в зале славы. */
export function teamWeekId(now = Date.now()): string {
  return `team-${Math.floor(dayIndex(now) / 7)}`;
}

export function teamName(weekId: string): string {
  const w = Number(weekId.replace("team-", "")) || 0;
  return TEAM_NAMES[w % TEAM_NAMES.length];
}

function noise(a: number, b: number): number {
  const x = Math.sin(a * 977.13 + b * 151.7) * 43758.5453;
  return x - Math.floor(x);
}

/** Соседи по дружине: их вклад растёт вместе с неделей и с нашим размахом. */
export function teamMates(weekScore: number, weekId: string, now = Date.now()): TeamMate[] {
  const w = Number(weekId.replace("team-", "")) || 0;
  const progress = ((dayIndex(now) % 7) + 0.5) / 7;
  return Array.from({ length: 4 }, (_, i) => {
    const k = 0.18 + noise(w, i) * 0.5;
    return {
      key: `mate-${i}`,
      name: MATE_NAMES[(w * 4 + i) % MATE_NAMES.length],
      score: Math.max(50, Math.round(weekScore * k * (0.3 + 0.7 * progress))),
    };
  });
}

/** Очки команды: наши + соседи. Считается только из сейва, обмануть нечем. */
export function teamTotal(weekScore: number, weekId: string, now = Date.now()): number {
  return weekScore + teamMates(weekScore, weekId, now).reduce((a, m) => a + m.score, 0);
}

/** Ступени награды дружины (по очкам на команду за неделю). */
export const TEAM_STEPS: TeamStep[] = [
  { at: 5_000, coins: 400, gems: 0, label: "Горсть монет" },
  { at: 15_000, coins: 0, gems: 2, booster: "shuffle", label: "Тасовка" },
  { at: 40_000, coins: 900, gems: 3, label: "Кубышка" },
  { at: 90_000, coins: 0, gems: 6, booster: "prePrism", label: "Дар дружины" },
];
