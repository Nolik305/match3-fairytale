import { createRun, deliveryLanes, objectiveTarget, swap } from "./engine";
import { inBounds, isDeliveryItem } from "./board";
import type { GameEvent, LevelDef, LoseReason, Pos, RunState } from "./types";

/**
 * Жадный бот-игрок: ближайший офлайн-аналог «среднего» прохода. Тот же код
 * держит тесты баланса кампании и фильтр генератора уровней, поэтому сложность
 * измеряется одной и той же линейкой.
 *
 * Это намеренно грубый прокси: бот ходит в один просчёт, не планирует цепи из
 * спецфишек и не бережёт шахты. Живой игрок с подсказкой, ретраями и навыком
 * берёт уровень надёжнее, поэтому окно сложности считается по боту снизу.
 */

function cloneRun(run: RunState): RunState {
  return {
    ...run,
    board: {
      ...run.board,
      cells: run.board.cells.map((c) =>
        c
          ? {
              ...c,
              blocker: c.blocker ? { ...c.blocker } : null,
              item: c.item ? { ...c.item } : null,
            }
          : null,
      ),
    },
    objectives: run.objectives.map((o) => ({ ...o })),
    events: [],
  };
}

function progress(run: RunState): number {
  return run.objectives.reduce((sum, o) => {
    const target = objectiveTarget(o.objective);
    const done = o.objective.type === "score" ? Math.min(run.score, target) : o.done;
    return sum + done / target;
  }, 0);
}

function neighbours(pos: Pos): Pos[] {
  return [
    { r: pos.r, c: pos.c + 1 },
    { r: pos.r + 1, c: pos.c },
  ];
}

/** Шахты доставляемых предметов: своп под ними стоит дороже, чем своп в стороне. */
function laneCols(run: RunState): number[] {
  return deliveryLanes(run.level).map((l) => l.col);
}

/**
 * Строка, на которой сейчас сидит доставляемый предмет в каждой шахте. Совпадение
 * над фишкой её не спустит, поэтому боту засчитывается только удар ниже — иначе он
 * бьёт мимо и уровень кажется непроходимым.
 */
function laneRows(run: RunState, lanes: number[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const c of lanes) {
    for (let r = 0; r < run.board.rows; r++) {
      const cell = run.board.cells[r * run.board.cols + c];
      if (isDeliveryItem(cell)) {
        out.set(c, r);
        break;
      }
    }
  }
  return out;
}

/**
 * Насколько груз ближе к выходу: суммарный ряд доставляемых предметов в шахтах.
 * Вес за ряд спуска — 0,1: это больше нуля и меньше любого совпадения (три фишки
 * дают 0,3), поэтому бот берёт спуск только когда ходить иначе некуда. Нужен он
 * для тупика, когда единственная попытка хода — подвинуть груз на клетку вниз:
 * без него бот считает такой ход бесполезным и останавливается, не израсходовав и
 * половины ходов.
 */
function laneDepth(run: RunState, lanes: number[]): number {
  let depth = 0;
  for (const c of lanes) {
    for (let r = 0; r < run.board.rows; r++) {
      if (isDeliveryItem(run.board.cells[r * run.board.cols + c])) depth += r;
    }
  }
  return depth;
}

/**
 * Приблизительный портрет игрока: прогресс цели, плюс немного за количество
 * снятых фишек, за рождение и взрыв спецфишек. Чистый жад по цели не строит
 * ракеты и потому никогда не пробивает цепи.
 */
function value(run: RunState, events: GameEvent[], lanes: number[], rows: Map<number, number>): number {
  let cleared = 0;
  let created = 0;
  let fired = 0;
  let inLane = 0;
  let damaged = 0;
  let items = 0;
  let delivered = 0;
  let score = 0;
  let candles = 0;
  for (const e of events) {
    if (e.t === "clear") {
      cleared += e.cells.length;
      for (const c of e.cells) {
        if (!lanes.includes(c.pos.c)) continue;
        const row = rows.get(c.pos.c);
        if (row === undefined || c.pos.r > row) inLane++;
      }
    } else if (e.t === "specialCreated") created++;
    else if (e.t === "specialFire") fired++;
    else if (e.t === "blocker") damaged++;
    else if (e.t === "item") items++;
    else if (e.t === "delivery") delivered++;
    else if (e.t === "score") score += e.delta;
    if (e.t === "blocker" && e.kind === "candle" && e.destroyed) candles++;
  }
  return (
    progress(run) * 5 +
    cleared * 0.1 +
    created * 0.55 +
    fired * 0.25 +
    damaged * 0.4 +
    items * 0.8 +
    delivered * 6 +
    inLane * 1.2 +
    laneDepth(run, lanes) * 0.1 +
    // Свеча не цель, а часы: недотушенная стоит всего забега, поэтому её тушение
    // перевешивает любое совпадение. Без этого бот играет слепую игру и приёмка
    // меряет не дизайн, а равнодушие proxy-игрока.
    candles * 2.2 +
    score / 30000
  );
}

function greedyTurn(run: RunState, lanes: number[]): boolean {
  let best: [Pos, Pos] | null = null;
  let bestGain = 0;
  const rows = laneRows(run, lanes);
  // База — пустые события: иначе в run.events лежит прошлый ход и дельта врёт.
  const before = value(run, [], lanes, rows);
  for (let r = 0; r < run.board.rows; r++) {
    for (let c = 0; c < run.board.cols; c++) {
      for (const to of neighbours({ r, c })) {
        if (!inBounds(run.board, to.r, to.c)) continue;
        const a = { r, c };
        const probe = cloneRun(run);
        if (!swap(probe, a, to)) continue;
        const gain = value(probe, probe.events, lanes, rows) - before;
        if (gain > bestGain) {
          bestGain = gain;
          best = [a, to];
        }
      }
    }
  }
  if (!best) return false;
  return swap(run, best[0], best[1]);
}

export interface BotGame {
  won: boolean;
  stars: number;
  /** Ходов потрачено (из бюджета уровня). */
  spent: number;
  /** Доля каждой цели на момент конца забега — по ней подгоняются нагрузки. */
  goals: { label: string; done: number; target: number }[];
  /** Чем кончился забег: свеча сгорела раньше пустого бюджета ходов. */
  lostBy?: LoseReason;
  score: number;
  bestCascade: number;
  specials: number;
  blockersDown: number;
}

/** Прогон уровня ботом на одном сиде. Детерминированно: тот же сид → та же игра. */
export function playLevel(level: LevelDef, seed: number): BotGame {
  const run = createRun(level, { seed });
  const lanes = laneCols(run);
  let guard = level.moves + 5;
  while (run.status === "playing" && guard-- > 0) {
    if (!greedyTurn(run, lanes)) break;
  }
  let bestCascade = 0;
  let specials = 0;
  let blockersDown = 0;
  for (const e of run.events) {
    if (e.t === "clear" && e.cascade > bestCascade) bestCascade = e.cascade;
    else if (e.t === "specialCreated") specials++;
    else if (e.t === "blocker" && e.destroyed) blockersDown++;
  }
  return {
    won: run.status === "won",
    stars: run.stars,
    spent: level.moves - run.movesLeft,
    lostBy: run.lostBy,
    goals: run.objectives.map((o) => ({
      label: o.objective.type,
      done: o.objective.type === "score" ? Math.min(run.score, objectiveTarget(o.objective)) : o.done,
      target: objectiveTarget(o.objective),
    })),
    score: run.score,
    bestCascade,
    specials,
    blockersDown,
  };
}

/** Первый успешный сид из списка; null — если уровень не берётся ничем. */
export function firstWin(level: LevelDef, seeds: readonly number[]): { seed: number; game: BotGame } | null {
  for (const seed of seeds) {
    const game = playLevel(level, seed);
    if (game.won) return { seed, game };
  }
  return null;
}

export interface BotAudit extends BotGame {
  seed: number;
}

/**
 * Замер уровня по пулу сидов. Возвращает только выигравшие забеги: непроходимость —
 * это провал дизайна, а не точка на шкале, и она считается отдельно через winRate.
 * `burned` — чем кончились проигранные забеги: свеча крадёт победу по своей причине,
 * и это отдельный диагноз, а не «не хватило ходов».
 */
export function auditSeeds(level: LevelDef, seeds: readonly number[]): { wins: BotAudit[]; winRate: number; burned: number } {
  const wins: BotAudit[] = [];
  let burned = 0;
  for (const seed of seeds) {
    const game = playLevel(level, seed);
    if (game.won) wins.push({ ...game, seed });
    else if (game.lostBy === "candle") burned++;
  }
  return { wins, winRate: wins.length / seeds.length, burned };
}
