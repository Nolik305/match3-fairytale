/**
 * Общая линейка сложности: один и тот же пул сидов, одна и та же кривая держат
 * тест кампании, фильтр генератора и отчёт приёмки. Развести их по разным файлам
 * значит получить «зелёный тест» и кривую кампанию одновременно.
 *
 * Якоря кривой сняты меркой с рукописных 75 уровней (`node tools/levelgen.mjs
 * audit`), а не выдуманы: медиана доли выигранных сидов по главам — 100 / 88 /
 * 63 / 88 / 38 %, доля бюджета, сожжённая лучшим сидом, — 27 / 54 / 50 / 47 /
 * 65 %. Окно — это эти же числа с запасом на то, что жадный бот хуже живого
 * игрока и дисперсия по доскам большая.
 */

/** Пул стартовых досок для замера: 8 штук хватает самым дисперсионным финалам. */
export const SEEDS = [0, 1, 2, 3, 4, 5, 6, 7];

/** Сид конкретного забега: привязан к id уровня, чтобы замер не «ехал» при перестановке. */
export function seedFor(levelId: number, s: number): number {
  return (levelId * 7919 + s * 104729) >>> 0;
}

/**
 * Точки кривой: [позиция в кампании, целевая доля побед, целевая доля бюджета].
 * Доля побед падает, доля сожжённого бюджета растёт — «сложность» здесь именно
 * это, а не количество блокеров на поле.
 */
const CURVE: [number, number, number][] = [
  [0.0, 1.0, 0.27],
  [0.2, 0.88, 0.4],
  [0.4, 0.75, 0.5],
  [0.6, 0.63, 0.55],
  [0.8, 0.5, 0.6],
  [1.0, 0.38, 0.68],
];

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

function sample(t: number): [number, number] {
  const x = clamp01(t);
  for (let i = 1; i < CURVE.length; i++) {
    if (x <= CURVE[i][0]) {
      const [t0, w0, s0] = CURVE[i - 1];
      const [t1, w1, s1] = CURVE[i];
      const k = (x - t0) / (t1 - t0);
      return [w0 + (w1 - w0) * k, s0 + (s1 - s0) * k];
    }
  }
  const last = CURVE[CURVE.length - 1];
  return [last[1], last[2]];
}

/** Цель для позиции: по ней генератор ранжирует кандидатов, а не только бракует. */
export function targetAt(t: number): { winRate: number; spentRatio: number } {
  const [winRate, spentRatio] = sample(t);
  return { winRate: Math.round(winRate * 100) / 100, spentRatio: Math.round(spentRatio * 100) / 100 };
}

export interface Band {
  /** Какая доля сидов из пула кончается победой. */
  winRate: [number, number];
  /** Какую часть бюджета ходов сжигает победивший забег (лучший сид). */
  spentRatio: [number, number];
  /** Минимум звёзд на лучшем сиде: цель должна быть «в руке», а не в теории. */
  minStars: number;
}

/**
 * Коридор вокруг цели. Сужается к финалу: в начале глава учиться и уровень
 * обязан браться на любой доске, в конце — требовать ретраев, но всё ещё
 * выигрываться хотя бы на одной из восьми.
 */
export function bandAt(t: number): Band {
  const target = targetAt(t);
  const early = clamp01((0.25 - t) / 0.25);
  return {
    winRate: [Math.max(1 / 8, Math.round((target.winRate - 0.37 + 0.12 * early) * 100) / 100), Math.round(Math.min(1, target.winRate + 0.25) * 100) / 100],
    spentRatio: [Math.round(Math.max(0.05, target.spentRatio - 0.22) * 100) / 100, Math.round(Math.min(1, target.spentRatio + 0.32) * 100) / 100],
    minStars: t < 0.12 ? 3 : t < 0.5 ? 2 : 1,
  };
}

export interface BandMetrics {
  winRate: number;
  /** Лучший из победивших забегов по доле бюджета; при нуле побед — null. */
  spentRatio: number | null;
  stars: number;
}

export interface Verdict {
  ok: boolean;
  reasons: string[];
  /** Насколько кандидат мимо цели: меньше — ближе. По этому числу идёт отбор. */
  distance: number;
}

/** Сравнение метрик кандидата с целевым коридором. Пороги не «правятся» молча. */
export function judge(metrics: BandMetrics, band: Band): Verdict {
  const reasons: string[] = [];
  let distance = 0;
  const pct = (x: number) => `${(x * 100).toFixed(0)} %`;

  const [wLo, wHi] = band.winRate;
  if (metrics.winRate < wLo) {
    reasons.push(`голоден: победа на ${pct(metrics.winRate)}, нужно ≥ ${pct(wLo)}`);
    distance += wLo - metrics.winRate;
  } else if (metrics.winRate > wHi) {
    reasons.push(`лёгок: победа на ${pct(metrics.winRate)}, нужно ≤ ${pct(wHi)}`);
    distance += metrics.winRate - wHi;
  }

  if (metrics.spentRatio === null) {
    reasons.push("ни один сид не выигран");
    distance += 1;
  } else {
    const [sLo, sHi] = band.spentRatio;
    if (metrics.spentRatio < sLo) {
      reasons.push(`берётся влегкую: ${pct(metrics.spentRatio)} бюджета`);
      distance += sLo - metrics.spentRatio;
    } else if (metrics.spentRatio > sHi) {
      reasons.push(`впритык: ${pct(metrics.spentRatio)} бюджета`);
      distance += Math.min(1, metrics.spentRatio - sHi);
    }
  }

  if (metrics.stars < band.minStars) {
    reasons.push(`звёзд ${metrics.stars} при минимуме ${band.minStars}`);
    distance += 0.1;
  }

  return { ok: reasons.length === 0, reasons, distance: Math.round(distance * 1000) / 1000 };
}

/** Насколько далеко от цели: по этому числу кандидаты выстраиваются в очередь. */
export function rank(metrics: BandMetrics, target: { winRate: number; spentRatio: number }): number {
  const win = Math.abs(metrics.winRate - target.winRate);
  const spent = metrics.spentRatio === null ? 1 : Math.abs(metrics.spentRatio - target.spentRatio);
  return Math.round((win + spent) * 1000) / 1000;
}
