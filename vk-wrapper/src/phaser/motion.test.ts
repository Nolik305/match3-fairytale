import { describe, expect, it } from "vitest";
import { BLOCKERS_NO_TILE } from "../game/constants";
import { createRun, hint, swap } from "../game/engine";
import { LEVELS } from "../game/levels";
import type { BlockerKind, GameEvent, LevelDef, RunState } from "../game/types";
import {
  arcPoint,
  entryRow,
  MS_PER_CELL,
  MAX_MOVE_MS,
  moveMs,
  pocketAppearMs,
  swapArc,
  swapOffset,
  swapScale,
  TILE_SCALE,
} from "./motion";

const sineInOut = (t: number): number => (1 - Math.cos(Math.PI * t)) / 2;

/**
 * Блокеры, чьё разрушение обнуляет клетку: ящик и цепи занимают её без фишки,
 * поэтому после взрыва место освобождается целиком. Камень не ломается вовсе.
 */
const EMPTYING = new Set<BlockerKind>(BLOCKERS_NO_TILE);

/**
 * Событие освобождает клетку: снимается и сама заглушка, и то, что стояло в
 * клетке. Разбитый ящик, собранный статичный предмет и доставленный за край груз
 * оставляют после себя пустую клетку — гравитация имеет право её занять.
 */
function freedCells(e: GameEvent): { r: number; c: number }[] {
  if (e.t === "clear") return e.cells.map((cell) => cell.pos);
  if (e.t === "blocker" && e.destroyed && EMPTYING.has(e.kind)) return [e.pos];
  if (e.t === "item" && e.destroyed) return [e.pos];
  if (e.t === "delivery") return [e.pos];
  return [];
}

/** Движение одной фишки витка гравитации в рядах: от стартового ряда до целевого. */
interface Move {
  from: number;
  to: number;
  c: number;
  ms: number;
  kind: "fall" | "spawn";
  /**
   * Отсек колонки: движок идёт по колонке снизу вверх и выдаёт сначала падения
   * отсека, затем его влёты. Фишки разных отсеков визуально не встречаются —
   * между ними твёрдая стенка, — поэтому сравнивать между собой их нельзя.
   */
  seg: number;
  /** Влёты отсека под стенкой проступают на месте, а не летят: их обгон не касается. */
  pocket: boolean;
}

/**
 * Виток гравитации = подряд идущие fall/spawn одного каскада. Берём из настоящих
 * событий движка, иначе тест проверял бы модель в вакууме, а не тот график,
 * который сцена получает на уровнях с ящиками и цепями.
 */
function batches(events: GameEvent[]): GameEvent[][] {
  const out: GameEvent[][] = [];
  let cur: GameEvent[] = [];
  for (const e of events) {
    if (e.t === "fall" || e.t === "spawn") {
      cur.push(e);
      continue;
    }
    if (cur.length) out.push(cur);
    cur = [];
  }
  if (cur.length) out.push(cur);
  return out;
}

/**
 * Разбор пачки по колонкам и отсекам. Движок идёт по колонке снизу вверх: сначала
 * падения отсека, затем его дыры. Дыры заполняются от глубокой к верхней, поэтому
 * n-й влёт отсека (сцена считает n тем же порядком) стартует рядом
 * entryRow(top, n), где top — верхняя дыра этого отсека. Граница отсека — падение
 * после влёта или влёт, не примыкающий к предыдущему: между такими группами стоит
 * твёрдая клетка, и фишки из разных групп на поле не встречаются. Падения летят на
 * разное число рядов — дырки бывают над разными фишками, — и это нормально:
 * главное, чтобы скорость была одна.
 */
function moves(batch: GameEvent[]): Map<number, Move[]> {
  type Step = { kind: "fall"; from: number; to: number } | { kind: "spawn"; to: number };
  const steps = new Map<number, Step[]>();
  for (const e of batch) {
    if (e.t !== "fall" && e.t !== "spawn") continue;
    const list = steps.get(e.to.c) ?? [];
    if (e.t === "fall") list.push({ kind: "fall", from: e.from.r, to: e.to.r });
    else list.push({ kind: "spawn", to: e.to.r });
    steps.set(e.to.c, list);
  }
  const byCol = new Map<number, Move[]>();
  for (const [c, seq] of steps) {
    const groups: Step[][] = [];
    let cur: Step[] = [];
    seq.forEach((step, i) => {
      const prev = seq[i - 1];
      // новый отсек: падение после влёта, либо влёт не соседний по ряду с предыдущим
      const fresh =
        !!prev && (step.kind === "fall" ? prev.kind === "spawn" : prev.kind === "fall" || step.to !== prev.to - 1);
      if (fresh && cur.length) groups.push(cur);
      if (fresh) cur = [];
      cur.push(step);
    });
    if (cur.length) groups.push(cur);
    const list: Move[] = [];
    groups.forEach((group, seg) => {
      for (const step of group) {
        if (step.kind !== "fall") continue;
        list.push({
          from: step.from, to: step.to, c, ms: moveMs(step.to - step.from), kind: "fall", seg, pocket: false,
        });
      }
      const holes = group.flatMap((s) => (s.kind === "spawn" ? [s.to] : []));
      if (!holes.length) return;
      const top = Math.min(...holes);
      // порядок выезда: от глубокой дыры к верхней — как в settleSegment
      holes.slice().sort((a, b) => b - a).forEach((r, i) => {
        const entry = entryRow(top, i + 1) - (top === 0 ? 1 : 0);
        list.push({ from: entry, to: r, c, ms: moveMs(r - entry), kind: "spawn", seg, pocket: top > 0 });
      });
    });
    byCol.set(c, list);
  }
  return byCol;
}

/**
 * Зеркало сцены по клеткам: виток гравитации занимает только клетки, свободные
 * после снятия фишек или освобождаемые этим же витком. Иначе под новой фишкой
 * остаётся сирота — спрайт, который никто не снял, и две фишки в одной точке.
 */
function gravityViolations(
  events: GameEvent[],
  cols: number,
  start: Set<number>,
  label: string,
): { bad: string[]; occupied: Set<number> } {
  const occupied = new Set(start);
  const bad: string[] = [];
  let i = 0;
  while (i < events.length) {
    const e = events[i];
    for (const pos of freedCells(e)) occupied.delete(pos.r * cols + pos.c);
    if (freedCells(e).length || (e.t !== "fall" && e.t !== "spawn")) {
      i++;
      continue;
    }
    let j = i;
    while (j < events.length && (events[j].t === "fall" || events[j].t === "spawn")) j++;
    for (const [, list] of moves(events.slice(i, j))) {
      const c = list[0].c;
      // у влёта стартового ряда на поле нет: он приходит из коридора
      const leaving = new Set(list.filter((m) => m.kind === "fall").map((m) => m.from * cols + c));
      const destinations = new Set<number>();
      for (const m of list) {
        const k = m.to * cols + c;
        if (destinations.has(k)) bad.push(`${label}: две фишки летят в ${m.to}:${c}`);
        destinations.add(k);
        if (occupied.has(k) && !leaving.has(k)) bad.push(`${label}: занято ${m.to}:${c} (${m.kind})`);
      }
      for (const m of list) {
        if (m.kind === "fall") occupied.delete(m.from * cols + c);
        occupied.add(m.to * cols + c);
      }
    }
    i = j;
  }
  return { bad, occupied };
}

/**
 * Занятые клетки — состояние поля до хода, из которого стартует зеркало. Считаем
 * любую непустую клетку: ящик и цепи фишки не несут, но место занимают и падают
 * вместе с колонкой, так что в зеркале они те же занятые клетки.
 */
function liveCells(run: RunState): Set<number> {
  const out = new Set<number>();
  run.board.cells.forEach((cell, i) => {
    if (cell) out.add(i);
  });
  return out;
}

/** Ход бота: играет подсказкой, возвращает события каждого хода. */
function play(level: LevelDef, seed: number, movesCount: number): GameEvent[][] {
  const run: RunState = createRun(level, { seed });
  const turns: GameEvent[][] = [];
  for (let i = 0; i < movesCount && run.status === "playing"; i++) {
    const pair = hint(run);
    if (!pair) break;
    run.events.length = 0;
    swap(run, pair[0], pair[1]);
    turns.push(run.events.slice());
  }
  return turns;
}

describe("расписание движения фишек", () => {
  it("скорость одинакова на всей длине реальных путей", () => {
    // Равная скорость = длительность строго пропорциональна пути: любая
    // нелинейность — плюс константа или климп посередине — делает её разной.
    for (let d = 2; d <= 13; d++) {
      expect(moveMs(d)).toBe(d * MS_PER_CELL);
    }
    // климп верха не должен залезать в рабочий диапазон (10 рядов + коридор)
    expect(moveMs(13)).toBeLessThanOrEqual(MAX_MOVE_MS);
  });

  it("длительность не убывает с расстоянием", () => {
    for (let d = 1; d < 13; d++) expect(moveMs(d + 1)).toBeGreaterThanOrEqual(moveMs(d));
  });

  it("падение плавно начинает движение и тормозит перед посадкой", () => {
    const span = 4;
    const frame = 16.7 / moveMs(span);
    expect(span * sineInOut(frame)).toBeLessThan(0.05);
    expect(span * (1 - sineInOut(1 - frame))).toBeLessThan(0.05);
  });

  it("tempo замедляет весь ход одинаково", () => {
    expect(moveMs(6, 1.6)).toBe(Math.round(6 * MS_PER_CELL * 1.6));
    expect(moveMs(6, 1.6) / moveMs(3, 1.6)).toBeCloseTo(2, 6);
  });

  it("влёт стартует строем с шагом в клетку над верхней клеткой отсека", () => {
    const top = 0;
    const holes = 3;
    // цель n-го влёта: движок отдаёт дыры от глубокой к верхней
    const targets = [top + holes - 1, top + holes - 2, top];
    const entries = targets.map((_, i) => entryRow(top, i + 1));
    expect(entries).toEqual([-1, -2, -3]);
    // путь всех фишек пачки одинаков → и длительность одинакова
    const paths = targets.map((r, i) => r - entries[i]);
    expect(new Set(paths).size).toBe(1);
    expect(new Set(paths.map((p) => moveMs(p))).size).toBe(1);
  });

  it("старый климп длительности давал разную скорость в колонке", () => {
    // Было: падение всегда 190 мс, влёт — от кромки холста, зажаты в [170, 340].
    // Итог: за один и тот же кадр разная дистанция, то есть обгон и наложение.
    const old = (cells: number, spawn: boolean) =>
      spawn ? Math.min(340, Math.max(170, cells * 45)) : 190;
    const speeds = [2, 5, 8].map((c) => c / old(c, true));
    expect(Math.max(...speeds) / Math.min(...speeds)).toBeGreaterThan(1.5);
    // падение и влёт на одинаковый путь ехали по-разному
    expect(old(2, false)).not.toBe(old(2, true));
  });

  it("увод плюс вжатие расводят фишек на ширину спрайта", () => {
    // На середине пути обе фишки на одной линии: разъезжаются только уводом,
    // а он двойной (каждую в свою сторону). Вжатие на скорости уменьшает
    // требуемую разводку — иначе дуга вылезает в соседний столбец.
    const cell = 100;
    expect(2 * swapArc(cell)).toBeGreaterThanOrEqual(cell * TILE_SCALE * swapScale(0.5));
  });

  /** Доля площади наложения двух квадратных спрайтов стороной `sprite` при центрах (dx, dy). */
  function overlap(dx: number, dy: number, sprite: number): number {
    const ox = Math.max(0, sprite - Math.abs(dx));
    const oy = Math.max(0, sprite - Math.abs(dy));
    return (ox * oy) / (sprite * sprite);
  }

  /**
   * Худшее наложение за свап: либо между меняющимися местами фишками, либо
   * между поднимающейся фишкой и её соседом в соседнем столбце (тот стоит).
   */
  function worstSwap(cell: number, arc: number, squash: ((k: number) => number) | null): number {
    const base = cell * TILE_SCALE;
    const size = (k: number): number => base * (squash ? squash(k) : 1);
    const a = { x: 0, y: 0 };
    const b = { x: 0, y: cell };
    // соседи по обе стороны: они стоят и полным размером
    const neighbours = [{ x: -cell, y: 0 }, { x: -cell, y: cell }, { x: cell, y: 0 }, { x: cell, y: cell }];
    let worst = 0;
    for (const k of Array.from({ length: 101 }, (_, i) => i / 100)) {
      const pa = arcPoint(a, b, swapOffset(a, b, arc), k);
      const pb = arcPoint(b, a, swapOffset(b, a, arc), k);
      const ra = size(k);
      worst = Math.max(worst, overlap(pa.x - pb.x, pa.y - pb.y, ra));
      for (const nb of neighbours) {
        for (const p of [pa, pb]) {
          const ox = Math.max(0, (ra + base) / 2 - Math.abs(p.x - nb.x));
          const oy = Math.max(0, (ra + base) / 2 - Math.abs(p.y - nb.y));
          worst = Math.max(worst, (ox * oy) / (base * base));
        }
      }
    }
    return worst;
  }

  it("свап не накладывает фишки друг на друга", () => {
    const cell = 41;
    expect(worstSwap(cell, swapArc(cell), swapScale)).toBeLessThan(0.12);
  });

  it("фишка в кармане под блокером проступает после прохода падения", () => {
    // Карман (ряд под твёрдым блокером) не летит — он проявляется на месте.
    // Если проявить его сразу, падающая выше фишка проходит сквозь него: f=0,82
    // на 21-м уровне в колонках с ящиками.
    const flight = moveMs(3);
    expect(pocketAppearMs(1, flight)).toBeGreaterThanOrEqual(flight);
    expect(pocketAppearMs(1, 0)).toBe(0);
    // очередь выезда разносит появление по шагу, но не бесконечно
    expect(pocketAppearMs(3, flight)).toBe(pocketAppearMs(2, flight) + 60);
    expect(pocketAppearMs(1, 1000)).toBe(1000);
    expect(pocketAppearMs(9, 4000)).toBe(4000 + 320);
  });

  it("тест ловит старую амплитуду 0,32 клетки без вжатия", () => {
    // 0,64 клетки разводки при фишке 0,9 клетки — видимое наложение в треть
    // площади: то самое «фишки наезжают друг на друга» на свапе.
    expect(worstSwap(41, 41 * 0.32, null)).toBeGreaterThan(0.2);
  });

  it("без вжатия дуга режет соседний столбец", () => {
    // Чистый увод без сжатия требует ≥ 0,45 клетки, и фишка на середине дуги
    // наезжает уже на соседа: вчетверо хуже, чем со вжатием.
    const cell = 41;
    const withSquash = worstSwap(cell, swapArc(cell), swapScale);
    const wideArc = worstSwap(cell, cell * 0.55, null);
    expect(wideArc).toBeGreaterThan(withSquash * 2);
    expect(wideArc).toBeGreaterThan(0.2);
  });
});

describe("каскад на реальных уровнях", () => {
  it("в одной колонке никто никого не обгоняет", () => {
    let checked = 0;
    for (const level of LEVELS) {
      for (const seed of [7, 99]) {
        for (const events of play(level, seed, 10)) {
          for (const batch of batches(events)) {
            for (const [, list] of moves(batch)) {
              // сравниваем только летящих соседей одного отсека: влёты-карманы
              // проступают на месте, а фишки разных отсеков разделены стеной
              const trains = new Map<number, Move[]>();
              for (const m of list) {
                if (m.pocket) continue;
                const train = trains.get(m.seg) ?? [];
                train.push(m);
                trains.set(m.seg, train);
              }
              for (const train of trains.values()) {
                if (train.length < 2) continue;
                checked++;
                const sorted = [...train].sort((a, b) => a.from - b.from);
                const ms = Math.max(...sorted.map((m) => m.ms));
                for (const step of Array.from({ length: 21 }, (_, i) => i / 20)) {
                  const t = step * ms;
                  for (let i = 0; i < sorted.length - 1; i++) {
                    const a = sorted[i];
                    const b = sorted[i + 1];
                    // вне своего окна фишка стоит там, куда приехала
                    const pa = pos(a, t);
                    const pb = pos(b, t);
                    expect(pb - pa).toBeGreaterThanOrEqual(TILE_SCALE - 1e-9);
                  }
                }
              }
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it("никто не приземляется на живую клетку", () => {
    // Зеркало сцены по клеткам: виток гравитации занимает только клетки,
    // свободные после снятия фишек или освобождаемые этим же витком. Иначе под
    // новой фишкой остаётся сирота — ровно те 20 «clash» на центральном матче
    // 17-го уровня.
    let checked = 0;
    for (const level of LEVELS) {
      const cols = level.cols;
      for (const seed of [7, 99]) {
        const run: RunState = createRun(level, { seed });
        for (let turn = 0; turn < 10 && run.status === "playing"; turn++) {
          const pair = hint(run);
          if (!pair) break;
          // зеркало стартует с реальной расстановки: ящик и цепи место занимают,
          // хотя фишки под ними нет
          const occupied = new Set<number>();
          run.board.cells.forEach((cell, i) => {
            if (cell) occupied.add(i);
          });
          run.events.length = 0;
          swap(run, pair[0], pair[1]);
          const events = run.events.slice();
          // идём по порядку: снятие фишек и блока всегда предшествует тому
          // витку гравитации, который их заполняет
          const { bad, occupied: after } = gravityViolations(
            events,
            cols,
            occupied,
            `уровень ${level.id}, сид ${seed}, ход ${turn}`,
          );
          for (const batch of batches(events)) checked += moves(batch).size;
          expect(bad, bad.join("\n")).toEqual([]);
          // зеркало не расходится с полем: ни фантомных клеток, ни потерянных
          const board = new Set<number>();
          run.board.cells.forEach((cell, i) => {
            if (cell) board.add(i);
          });
          expect(
            [...after].sort((a, b) => a - b),
            `уровень ${level.id}, сид ${seed}, ход ${turn}`,
          ).toEqual([...board].sort((a, b) => a - b));
        }
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it("большой матч спецфишек не сажает фишки на живые клетки", () => {
    // Комбо (бомба + ракета) — отдельная ветка движка: там детонация снимает
    // фишки пачками и рождает новые на якорях. Замер в браузере показал на ней
    // полный overlap двух спрайтов, поэтому проверяем именно поток событий.
    const combos: [string, string][] = [
      ["bomb", "rocketH"],
      ["rocketH", "rocketV"],
      ["bomb", "bomb"],
      ["prism", "bomb"],
    ];
    const bad: string[] = [];
    for (const id of [17, 21]) {
      const level = LEVELS.find((l) => l.id === id)!;
      const cols = level.cols;
      for (const seed of [7, 99]) {
        for (const [ka, kb] of combos) {
          const run: RunState = createRun(level, { seed });
          for (let t = 0; t < 4 && run.status === "playing"; t++) {
            const pair = hint(run);
            if (!pair) break;
            run.events.length = 0;
            swap(run, pair[0], pair[1]);
          }
          let anchor: [number, number] | null = null;
          for (let r = 0; r < run.board.rows && !anchor; r++) {
            for (let c = 0; c + 1 < cols; c++) {
              if (run.board.cells[r * cols + c]?.kind && run.board.cells[r * cols + c + 1]?.kind) {
                anchor = [r, c];
                break;
              }
            }
          }
          if (!anchor) continue;
          const [r, c] = anchor;
          const label = `уровень ${id}, сид ${seed}, комбо ${ka}+${kb} в ${r},${c}`;
          run.board.cells[r * cols + c]!.special = ka as never;
          run.board.cells[r * cols + c + 1]!.special = kb as never;
          const before = liveCells(run);
          run.events.length = 0;
          swap(run, { r, c }, { r, c: c + 1 });
          const events = run.events.slice();
          const { bad: v, occupied } = gravityViolations(events, cols, before, label);
          bad.push(...v);
          const board = liveCells(run);
          if ([...occupied].sort((a, b) => a - b).join() !== [...board].sort((a, b) => a - b).join()) {
            bad.push(`${label}: зеркало разошлось с полем`);
          }
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it("ходы 17 и 21 уровней с ящиками и цепями покрыты проверкой", () => {
    for (const id of [17, 21]) {
      const level = LEVELS.find((l) => l.id === id);
      expect(level).toBeDefined();
      const kinds = new Set((level?.blockers ?? []).map((b) => b.kind));
      expect(kinds.has("crate") || kinds.has("chains")).toBe(true);
      let gravity = 0;
      for (const events of play(level!, 7, 12)) gravity += batches(events).length;
      expect(gravity).toBeGreaterThan(0);
    }
  });
});

/** Позиция фишки в рядах в момент t: до старта — на старте, после прилёта — на месте. */
function pos(m: Move, t: number): number {
  if (t <= 0) return m.from;
  if (t >= m.ms) return m.to;
  return m.from + (m.to - m.from) * sineInOut(t / m.ms);
}
