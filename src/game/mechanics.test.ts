import { describe, expect, it } from "vitest";
import { createRun, deliveryLanes, hint, objectiveProgress, starThresholds, swap, useBooster } from "./engine";
import { at, canSwapCells, createBoard, findMatches, isDeliveryItem, isSolid, isSwappable } from "./board";
import { BLOCKERS_NO_TILE, cascadeMultiplier, ITEMS, SCORE } from "./constants";
import { blastOf, comboOf, shapeForGroup } from "./specials";
import { mulberry32 } from "./rng";
import { LEVELS } from "./levels";
import { eventLevel } from "../meta/events";
import {
  BOARD_COLS,
  BOARD_ROWS,
  type Board,
  type GameEvent,
  type ItemKind,
  type LevelDef,
  type Pos,
  type RunState,
  type SpecialKind,
  type TileKind,
} from "./types";

/**
 * Полигон механики: формы матчей, зоны взрыва, комбо, каскады, статичность
 * препятствий и пять типов целей-предметов. Всё прогоняется через живой движок на
 * доске 7×9, а не только через чистые функции, — иначе проверка расходится с тем,
 * что анимирует сцена.
 */

const CODE: Record<string, TileKind> = { a: "apple", c: "crown", m: "mirror", k: "key", p: "potion" };
const CODES = Object.keys(CODE);
const LETTER = new Map<TileKind, string>([
  ["apple", "a"],
  ["crown", "c"],
  ["mirror", "m"],
  ["key", "k"],
  ["potion", "p"],
]);

const ALL_SPECIALS: SpecialKind[] = ["rocketH", "rocketV", "bomb", "prism", "super", "star"];
const STATIC_ITEMS: ItemKind[] = ["mushroom", "honey", "lantern"];
const FLYING_ITEMS: ItemKind[] = ["acorn", "egg"];

function polygon(rows = BOARD_ROWS, cols = BOARD_COLS, extra: Partial<LevelDef> = {}): LevelDef {
  return {
    id: 500,
    chapter: 1,
    name: "полигон",
    rows,
    cols,
    moves: 40,
    kinds: ["apple", "crown", "mirror", "key", "potion"],
    objectives: [{ type: "score", target: 10_000_000 }],
    ...extra,
  };
}

/** Фон без единого совпадения: шаг 2 по модулю 5 различает цвета и по строке, и по столбцу. */
function baseRows(rows = BOARD_ROWS, cols = BOARD_COLS): string[] {
  const out: string[] = [];
  for (let r = 0; r < rows; r++) {
    let row = "";
    for (let c = 0; c < cols; c++) row += CODES[(c + 2 * r) % CODES.length];
    out.push(row);
  }
  return out;
}

function boardFrom(rows: string[]): Board {
  const board = createBoard(polygon(rows.length, rows[0].length), mulberry32(1));
  rows.forEach((row, r) =>
    row.split("").forEach((ch, c) => {
      const cell = board.cells[r * board.cols + c]!;
      cell.kind = CODE[ch];
      cell.special = null;
      cell.blocker = null;
      cell.item = null;
    }),
  );
  return board;
}

function exchanged(rows: string[], a: [number, number], b: [number, number]): string[] {
  const out = [...rows];
  const ca = out[a[0]][a[1]];
  const cb = out[b[0]][b[1]];
  out[a[0]] = out[a[0]].slice(0, a[1]) + cb + out[a[0]].slice(a[1] + 1);
  out[b[0]] = out[b[0]].slice(0, b[1]) + ca + out[b[0]].slice(b[1] + 1);
  return out;
}

/**
 * Перекрашивает случайные линии, возникшие на стыках фигуры с фоном. Клетки самой
 * фигуры (`keep`) не трогаются: если их нечем починить — тест обязан упасть, а не
 * молча проверить другую фигуру.
 */
function sanitize(rows: string[], keep: Set<string>): string[] {
  for (let pass = 0; pass < 300; pass++) {
    const groups = findMatches(boardFrom(rows));
    if (!groups.length) return rows;
    let touched = false;
    for (const g of groups) {
      for (const p of g.cells) {
        if (keep.has(`${p.r}:${p.c}`)) continue;
        const banned = new Set(
          [rows[p.r - 1]?.[p.c], rows[p.r + 1]?.[p.c], rows[p.r]?.[p.c - 1], rows[p.r]?.[p.c + 1]].filter(Boolean),
        );
        const pick = CODES.find((x) => !banned.has(x));
        if (!pick) continue;
        rows[p.r] = rows[p.r].slice(0, p.c) + pick + rows[p.r].slice(p.c + 1);
        touched = true;
      }
    }
    if (!touched) break;
  }
  throw new Error("фон не вычищается: фигура даёт совпадение сама в себе");
}

/** Прогон с раскрашенной доской: события стартовой сборки не мешают проверкам. */
function runOn(rows: string[], extra: Partial<LevelDef> = {}, seed = 7): RunState {
  const run = createRun(polygon(rows.length, rows[0].length, extra), { seed });
  rows.forEach((row, r) =>
    row.split("").forEach((ch, c) => {
      const cell = at(run.board, r, c)!;
      // Клетка с блокером или предметом авторская: красить её — значит подменять
      // то, что как раз и проверяем.
      if (cell.blocker || cell.item) return;
      cell.kind = CODE[ch];
      cell.special = null;
    }),
  );
  run.events = [];
  return run;
}

/** Краска, которая не достроит линию: отличается от всех четырёх соседей. */
function safeColor(rows: string[], r: number, c: number, banned: Set<string>): string {
  const around = new Set(
    [rows[r - 1]?.[c], rows[r + 1]?.[c], rows[r]?.[c - 1], rows[r]?.[c + 1]].filter((x): x is string => !!x),
  );
  const pick = CODES.find((x) => !around.has(x) && !banned.has(x));
  if (!pick) throw new Error(`не нашлось безопасной краски для ${r}:${c}`);
  return pick;
}

/**
 * Доска, где фигура собрана «почти»: клетки `cells` одного цвета, кроме дыры `gap`,
 * а недостающая фишка лежит рядом в `from`. Один своп закрывает дыру.
 *
 * Три правила сборки, без которых тест проверяет не то:
 * — дыра внутри фигуры, а не на краю: три краски подряд — уже готовое совпадение,
 *   и движок сначала resolver'ил бы его, а не ход игрока;
 * — ни одна клетка вне фигуры не красится её цветом, иначе линия растёт дальше
 *   задуманной (четыре дают призму, а не ракету);
 * — цвет дыры подбирается такой, чтобы уехавшая на её место плитка не достроила
 *   свою линию, и чтобы после свапа на поле была ровно одна группа нужной формы.
 */
function shapeRun(
  cells: [number, number][],
  gap: [number, number],
  from: [number, number],
  want: SpecialKind | null,
  kind: TileKind = "apple",
  extra: Partial<LevelDef> = {},
): RunState {
  const rows = baseRows(extra.rows ?? BOARD_ROWS, extra.cols ?? BOARD_COLS);
  const put = (r: number, c: number, ch: string) => {
    rows[r] = rows[r].slice(0, c) + ch + rows[r].slice(c + 1);
  };
  const L = LETTER.get(kind)!;
  const keep = new Set<string>();
  const painted = new Set<string>();
  for (const [r, c] of cells) {
    if (r === gap[0] && c === gap[1]) continue;
    put(r, c, L);
    painted.add(`${r}:${c}`);
    keep.add(`${r}:${c}`);
  }
  put(from[0], from[1], L);
  painted.add(`${from[0]}:${from[1]}`);
  keep.add(`${from[0]}:${from[1]}`);
  keep.add(`${gap[0]}:${gap[1]}`);
  for (const p of [...painted]) {
    const [pr, pc] = p.split(":").map(Number);
    for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
      const r = pr + dr;
      const c = pc + dc;
      if (r < 0 || c < 0 || r >= rows.length || c >= rows[0].length) continue;
      const k = `${r}:${c}`;
      if (painted.has(k) || keep.has(k) || rows[r][c] !== L) continue;
      put(r, c, safeColor(rows, r, c, new Set([L])));
      keep.add(k);
    }
  }
  put(gap[0], gap[1], safeColor(rows, gap[0], gap[1], new Set([L])));
  sanitize(rows, keep);
  const pick = CODES.find((ch) => {
    if (ch === L) return false;
    put(gap[0], gap[1], ch);
    if (findMatches(boardFrom(rows)).length) return false;
    const groups = findMatches(boardFrom(exchanged(rows, gap, from)));
    return groups.length === 1 && shapeForGroup(groups[0]) === want;
  });
  if (!pick) throw new Error(`фигуру ${String(want)} нельзя собрать одним свопом на этом фоне`);
  put(gap[0], gap[1], pick);
  const run = runOn(rows, extra);
  expect(findMatches(run.board), "до хода на поле уже есть готовое совпадение").toHaveLength(0);
  return run;
}

/** События первого витка разрешения: до плашки «combo» — каскады дальше не относятся к ходу. */
function wave1(run: RunState): GameEvent[] {
  const i = run.events.findIndex((e) => e.t === "combo");
  return i < 0 ? run.events : run.events.slice(0, i + 1);
}

function created(run: RunState, events = run.events): Extract<GameEvent, { t: "specialCreated" }>[] {
  return events.filter((e) => e.t === "specialCreated") as Extract<GameEvent, { t: "specialCreated" }>[];
}

function keysOf(events: GameEvent[], cols: number): Set<number> {
  const out = new Set<number>();
  for (const e of events) if (e.t === "clear") for (const c of e.cells) out.add(c.pos.r * cols + c.pos.c);
  return out;
}

function clearedKeys(run: RunState, events = run.events): Set<number> {
  return keysOf(events, run.board.cols);
}

function fires(run: RunState): Extract<GameEvent, { t: "specialFire" }>[] {
  return run.events.filter((e) => e.t === "specialFire") as Extract<GameEvent, { t: "specialFire" }>[];
}

/** Ставит спецфишку в клетку, очищая клетку от авторских blocker/item: проверяем зону, а не блокировку. */
function putSpecial(run: RunState, pos: Pos, special: SpecialKind): void {
  const cell = at(run.board, pos.r, pos.c)!;
  cell.special = special;
  cell.blocker = null;
  cell.item = null;
}

const key = (p: Pos) => `${p.r}:${p.c}`;

describe("формы матчей через ход игрока", () => {
  it("тройка в ряд снимается без спецфишки", () => {
    const run = shapeRun([[4, 1], [4, 2], [4, 3]], [4, 2], [3, 2], null);
    expect(swap(run, { r: 3, c: 2 }, { r: 4, c: 2 })).toBe(true);
    expect(created(run, wave1(run))).toEqual([]);
    const cleared = clearedKeys(run, wave1(run));
    for (const [r, c] of [[4, 1], [4, 2], [4, 3]]) {
      expect(cleared.has(r * run.board.cols + c), `клетка ${r}:${c} не снесена`).toBe(true);
    }
  });

  it("четыре в ряд по горизонтали рождает ракету в клетке игрока", () => {
    const run = shapeRun([[4, 1], [4, 2], [4, 3], [4, 4]], [4, 2], [3, 2], "rocketH");
    expect(swap(run, { r: 3, c: 2 }, { r: 4, c: 2 })).toBe(true);
    const made = created(run, wave1(run));
    expect(made).toHaveLength(1);
    expect([made[0].special, made[0].pos.r, made[0].pos.c]).toEqual(["rocketH", 4, 2]);
    expect(made[0].source).toHaveLength(4);
  });

  it("четыре в ряд по вертикали рождает ракету по столбцу", () => {
    const run = shapeRun([[2, 3], [3, 3], [4, 3], [5, 3]], [3, 3], [3, 4], "rocketV");
    expect(swap(run, { r: 3, c: 4 }, { r: 3, c: 3 })).toBe(true);
    const made = created(run, wave1(run));
    expect(made).toHaveLength(1);
    expect([made[0].special, made[0].pos.r, made[0].pos.c]).toEqual(["rocketV", 3, 3]);
  });

  it("пять в ряд по горизонтали рождают призму", () => {
    const run = shapeRun([[4, 1], [4, 2], [4, 3], [4, 4], [4, 5]], [4, 3], [3, 3], "prism");
    expect(swap(run, { r: 3, c: 3 }, { r: 4, c: 3 })).toBe(true);
    const made = created(run, wave1(run));
    expect(made.map((m) => m.special)).toEqual(["prism"]);
  });

  it("пять в ряд по вертикали тоже рождают призму", () => {
    const run = shapeRun([[2, 3], [3, 3], [4, 3], [5, 3], [6, 3]], [4, 3], [4, 4], "prism");
    expect(swap(run, { r: 4, c: 4 }, { r: 4, c: 3 })).toBe(true);
    expect(created(run, wave1(run)).map((m) => m.special)).toEqual(["prism"]);
  });

  it("угол из трёх и трёх — одна группа и супер-ракета", () => {
    const run = shapeRun([[4, 1], [4, 2], [4, 3], [5, 3], [6, 3]], [4, 3], [3, 3], "super");
    expect(swap(run, { r: 3, c: 3 }, { r: 4, c: 3 })).toBe(true);
    const events = wave1(run);
    expect(created(run, events).map((m) => m.special)).toEqual(["super"]);
    // Четыре клетки группы снесены, пятая заняла место под выросшую спецфишку.
    expect(keysOf(events, run.board.cols).size).toBe(4);
  });

  it("фигура T даёт супер-ракету, а не две отдельные линии", () => {
    const run = shapeRun([[4, 2], [4, 3], [4, 4], [5, 3], [6, 3]], [4, 3], [3, 3], "super");
    expect(swap(run, { r: 3, c: 3 }, { r: 4, c: 3 })).toBe(true);
    const made = created(run, wave1(run));
    expect(made).toHaveLength(1);
    expect(made[0].source).toHaveLength(5);
  });

  it("квадрат 2×2 рождает бомбу", () => {
    const run = shapeRun([[4, 3], [4, 4], [5, 3], [5, 4]], [5, 4], [6, 4], "bomb");
    expect(swap(run, { r: 6, c: 4 }, { r: 5, c: 4 })).toBe(true);
    expect(created(run, wave1(run)).map((m) => m.special)).toEqual(["bomb"]);
  });

  it("блок 3×3 классифицируется мега-звездой", () => {
    // Свернуть 3×3 одним свопом нельзя: восемь клеток блока уже содержат линию из
    // трёх. Поэтому форма проверяется на классификаторе, а поведение звезды — в
    // блоках «зоны взрыва» и «комбо».
    const rows = baseRows();
    for (let r = 3; r <= 5; r++) for (let c = 2; c <= 4; c++) rows[r] = rows[r].slice(0, c) + "a" + rows[r].slice(c + 1);
    const groups = findMatches(boardFrom(rows));
    expect(groups).toHaveLength(1);
    expect(shapeForGroup(groups[0])).toBe("star");
    expect(groups[0].cells.length).toBeGreaterThanOrEqual(9);
  });

  it("крест из двух линий — одна группа с наивысшей наградой", () => {
    const rows = baseRows();
    for (let c = 1; c <= 5; c++) rows[4] = rows[4].slice(0, c) + "a" + rows[4].slice(c + 1);
    for (let r = 2; r <= 6; r++) rows[r] = rows[r].slice(0, 3) + "a" + rows[r].slice(4);
    const groups = findMatches(boardFrom(rows));
    expect(groups).toHaveLength(1);
    expect(shapeForGroup(groups[0])).toBe("prism");
  });

  it("фишка под замком не входит в линию", () => {
    const rows = baseRows();
    for (const c of [1, 2, 3, 4, 5]) rows[4] = rows[4].slice(0, c) + "a" + rows[4].slice(c + 1);
    const run = runOn(rows);
    expect(findMatches(run.board)).toHaveLength(1);
    at(run.board, 4, 3)!.blocker = { kind: "lock", layers: 1 };
    expect(findMatches(run.board), "замок обязан вырвать клетку из линии").toHaveLength(0);
  });
});

describe("спецфишки: зоны взрыва", () => {
  it("горизонтальная ракета сносит весь ряд", () => {
    const run = runOn(baseRows());
    putSpecial(run, { r: 4, c: 2 }, "rocketH");
    expect(useBooster(run, "hammer", { r: 4, c: 2 })).toBe(true);
    const cleared = clearedKeys(run);
    for (const c of [0, 1, 3, 4, 5, 6]) expect(cleared.has(4 * run.board.cols + c), `клетка 4:${c} уцелела`).toBe(true);
    expect(cleared.has(3 * run.board.cols + 2), "ракета не обязана бить по своему столбцу").toBe(false);
    expect(fires(run)[0].affected).toHaveLength(BOARD_COLS);
  });

  it("вертикальная ракета сносит весь столбец", () => {
    const run = runOn(baseRows());
    putSpecial(run, { r: 4, c: 2 }, "rocketV");
    expect(useBooster(run, "hammer", { r: 4, c: 2 })).toBe(true);
    const cleared = clearedKeys(run);
    for (const r of [0, 1, 2, 3, 5, 6, 7, 8]) expect(cleared.has(r * run.board.cols + 2), `клетка ${r}:2 уцелела`).toBe(true);
    expect(cleared.has(4 * run.board.cols + 3)).toBe(false);
    expect(fires(run)[0].affected).toHaveLength(BOARD_ROWS);
  });

  it("бомба берёт квадрат 3×3 и не трогает клетки дальше", () => {
    const run = runOn(baseRows());
    putSpecial(run, { r: 4, c: 3 }, "bomb");
    expect(useBooster(run, "hammer", { r: 4, c: 3 })).toBe(true);
    const cleared = clearedKeys(run);
    for (const [r, c] of [[3, 2], [3, 4], [5, 2], [5, 4], [4, 2], [4, 4], [3, 3], [5, 3]]) {
      expect(cleared.has(r * run.board.cols + c), `клетка ${r}:${c} вне взрыва`).toBe(true);
    }
    expect(cleared.has(2 * run.board.cols + 2)).toBe(false);
  });

  it("супер-ракета сносит ряд и столбец разом", () => {
    const run = runOn(baseRows());
    putSpecial(run, { r: 4, c: 3 }, "super");
    expect(useBooster(run, "hammer", { r: 4, c: 3 })).toBe(true);
    const cleared = clearedKeys(run);
    expect(cleared.has(4 * run.board.cols + 0)).toBe(true);
    expect(cleared.has(4 * run.board.cols + 6)).toBe(true);
    expect(cleared.has(0 * run.board.cols + 3)).toBe(true);
    expect(cleared.has(8 * run.board.cols + 3)).toBe(true);
    expect(cleared.has(0 * run.board.cols + 0), "дальний угол не при чём").toBe(false);
  });

  it("призма, свапнутая с фишкой, сносит весь её цвет", () => {
    const run = runOn(baseRows());
    putSpecial(run, { r: 4, c: 3 }, "prism");
    const target = at(run.board, 4, 4)!.kind!;
    const victims: number[] = [];
    run.board.cells.forEach((cell, i) => {
      if (cell?.kind === target && !cell.special) victims.push(i);
    });
    expect(victims.length).toBeGreaterThan(3);
    expect(swap(run, { r: 4, c: 3 }, { r: 4, c: 4 })).toBe(true);
    const cleared = clearedKeys(run);
    for (const i of victims) expect(cleared.has(i), `фишка ${target} в клетке ${i} выжила`).toBe(true);
  });

  it("мега-звезда берёт площадь 5×5 плюс цвет", () => {
    const run = runOn(baseRows());
    putSpecial(run, { r: 4, c: 3 }, "star");
    const zone = new Set(blastOf(run.board, { r: 4, c: 3 }, "star", "apple", run.rng).map(key));
    expect(useBooster(run, "hammer", { r: 4, c: 3 })).toBe(true);
    const cleared = clearedKeys(run);
    expect(cleared.has(2 * run.board.cols + 1)).toBe(true);
    expect(cleared.has(6 * run.board.cols + 5)).toBe(true);
    expect(cleared.size).toBeLessThan(run.board.cells.length);
    expect(zone.size).toBeGreaterThan(20);
  });

  it("камень не сносится ни одним взрывом", () => {
    for (const special of ALL_SPECIALS) {
      const run = runOn(baseRows(), {
        blockers: [{ kind: "stone", cells: [[4, 2], [2, 3], [6, 3], [4, 4]], layers: 1 }],
      });
      putSpecial(run, { r: 4, c: 3 }, special);
      const before = run.board.cells.filter((c) => c?.immutable).map((c) => c!.id).sort();
      expect(useBooster(run, "hammer", { r: 4, c: 3 })).toBe(true);
      const after = run.board.cells.filter((c) => c?.immutable).map((c) => c!.id).sort();
      expect(after, `${special} сняла камень`).toEqual(before);
    }
  });

  it("доставляемый груз не гибнет от взрыва", () => {
    const run = runOn(baseRows(), {
      objectives: [{ type: "item", kind: "acorn", count: 2 }],
      items: [{ kind: "acorn", cells: [[0, 3]] }],
    });
    expect(isDeliveryItem(at(run.board, 0, 3)!)).toBe(true);
    // Второй груз ставим руками в зону взрыва: проверяем правило, а не раскладку.
    const cell = at(run.board, 4, 2)!;
    cell.kind = null;
    cell.item = { kind: "acorn", layers: 1 };
    const total = () => run.board.cells.filter((c) => c?.item?.kind === "acorn").length;
    expect(total()).toBe(2);
    putSpecial(run, { r: 4, c: 3 }, "bomb");
    expect(useBooster(run, "hammer", { r: 4, c: 3 })).toBe(true);
    expect(run.events.some((e) => e.t === "item"), "груз получил урон от взрыва").toBe(false);
    expect(total()).toBe(2);
    expect(objectiveProgress(run)[0].done).toBe(0);
  });

  it("цепочка: попавшая в взрыв спецфишка детонирует ровно один раз", () => {
    const run = runOn(baseRows());
    putSpecial(run, { r: 4, c: 3 }, "bomb");
    putSpecial(run, { r: 4, c: 4 }, "rocketH");
    putSpecial(run, { r: 4, c: 2 }, "bomb");
    expect(useBooster(run, "hammer", { r: 4, c: 3 })).toBe(true);
    const fired = fires(run).map((f) => key(f.pos)).sort();
    expect(fired).toEqual(["4:2", "4:3", "4:4"]);
  });

  it("ракета в ряду ракет утягивает за собой весь ряд", () => {
    const run = runOn(baseRows());
    for (const c of [0, 2, 4, 6]) putSpecial(run, { r: 4, c }, "rocketV");
    putSpecial(run, { r: 4, c: 3 }, "rocketH");
    expect(useBooster(run, "hammer", { r: 4, c: 3 })).toBe(true);
    const fired = fires(run);
    expect(fired).toHaveLength(5);
    for (const f of fired.filter((x) => x.special === "rocketV")) expect(f.affected).toHaveLength(BOARD_ROWS);
  });
});

describe("комбо спецфишек", () => {
  const a: Pos = { r: 4, c: 3 };
  const b: Pos = { r: 4, c: 4 };

  function comboRun(x: SpecialKind, y: SpecialKind): { run: RunState; combo: NonNullable<ReturnType<typeof comboOf>> } {
    const run = runOn(baseRows());
    putSpecial(run, a, x);
    putSpecial(run, b, y);
    const combo = comboOf(run.board, a, b, run.rng)!;
    return { run, combo };
  }

  it("каждая пара скрещивается одной зоной, а не двумя независимыми взрывами", () => {
    for (const x of ALL_SPECIALS) {
      for (const y of ALL_SPECIALS) {
        const names = `${x} + ${y}`;
        const { run, combo } = comboRun(x, y);
        expect(swap(run, a, b), `${names} не свапается`).toBe(true);
        const pair = fires(run).filter((f) => key(f.pos) === key(a) || key(f.pos) === key(b));
        expect(pair, `${names}: взрывов пары ${pair.length}, а должно быть 2`).toHaveLength(2);
        for (const f of pair) expect(f.affected.map(key).sort()).toEqual(combo.cells.map(key).sort());
        expect(run.events.some((e) => e.t === "combo" && e.level === combo.level), `${names}: плашка ${combo.label}`).toBe(true);
        const cleared = clearedKeys(run);
        for (const p of combo.cells) {
          const cell = run.board.cells[p.r * run.board.cols + p.c];
          if (cell?.immutable || isDeliveryItem(cell)) continue;
          expect(cleared.has(p.r * run.board.cols + p.c), `${combo.label}: клетка ${key(p)} в зоне, но цела`).toBe(true);
        }
      }
    }
  }, 120000);

  it("нерф держится: плашку «поле» получают только мега-пары", () => {
    const whole: string[] = [];
    for (const x of ALL_SPECIALS) {
      for (const y of ALL_SPECIALS) {
        const { combo } = comboRun(x, y);
        if (combo.fx === "board" || combo.fx === "mega") whole.push(`${x}+${y}`);
      }
    }
    expect(whole).toEqual(["prism+prism", "star+star"]);
  });

  it("пара без призмы не сносит больше двух третей поля", () => {
    const size = BOARD_ROWS * BOARD_COLS;
    for (const x of ALL_SPECIALS) {
      for (const y of ALL_SPECIALS) {
        if (x === "prism" || y === "prism" || (x === "star" && y === "star")) continue;
        const { combo } = comboRun(x, y);
        expect(combo.cells.length, `${x}+${y} занял ${combo.cells.length} из ${size}`).toBeLessThanOrEqual(
          Math.ceil(size * 0.65),
        );
      }
    }
  });

  it("призма с ракетой, бомбой или супер-ракетой вычищает не меньше половины поля", () => {
    const size = BOARD_ROWS * BOARD_COLS;
    for (const mate of ["rocketH", "rocketV", "bomb", "super"] as SpecialKind[]) {
      const { combo } = comboRun("prism", mate);
      expect(combo.fx, `prism+${mate}`).toBe("sweep");
      expect(combo.cells.length, `prism+${mate}`).toBeGreaterThanOrEqual(Math.floor(size / 2));
    }
  });

  it("класс плашки соответствует силе пары", () => {
    const level = (x: SpecialKind, y: SpecialKind) => comboRun(x, y).combo.level;
    const fx = (x: SpecialKind, y: SpecialKind) => comboRun(x, y).combo.fx;
    expect([fx("rocketH", "rocketV"), level("rocketH", "rocketV")]).toEqual(["cross", 3]);
    expect([fx("bomb", "rocketH"), level("bomb", "rocketH")]).toEqual(["wideLine", 3]);
    expect([fx("super", "rocketV"), level("super", "rocketV")]).toEqual(["cross", 3]);
    expect([fx("rocketH", "rocketH"), level("rocketH", "rocketH")]).toEqual(["rows3", 3]);
    // Нерф звезды: пара с ракетой — три ряда, а не половина поля.
    expect([fx("star", "rocketH"), level("star", "rocketH")]).toEqual(["rows3", 3]);
    expect([fx("bomb", "bomb"), level("bomb", "bomb")]).toEqual(["blast5", 4]);
    expect([fx("super", "super"), level("super", "super")]).toEqual(["blast5", 4]);
    expect([fx("bomb", "super"), level("bomb", "super")]).toEqual(["blast5", 4]);
    expect([fx("star", "bomb"), level("star", "bomb")]).toEqual(["blast5", 4]);
    expect([fx("prism", "bomb"), level("prism", "bomb")]).toEqual(["sweep", 4]);
    expect([fx("prism", "prism"), level("prism", "prism")]).toEqual(["board", 5]);
    expect([fx("star", "star"), level("star", "star")]).toEqual(["mega", 6]);
  });

  it("звезда с ракетой берёт три ряда, а не всё поле", () => {
    const { combo } = comboRun("star", "rocketH");
    expect(combo.fx).toBe("rows3");
    expect([...new Set(combo.cells.map((p) => p.r))].sort()).toEqual([3, 4, 5]);
    expect(combo.cells.length).toBe(BOARD_COLS * 3);
  });

  it("зона комбо не меньше зоны одиночки каждой из пары", () => {
    // Призма и звезда в паре меняют semantics: одиночный взрыв ищет цвет на поле,
    // комбо — самый частый цвет, поэтому сравнение геометрии для них не имеет смысла.
    const GEOMETRY: SpecialKind[] = ["rocketH", "rocketV", "bomb", "super"];
    for (const x of GEOMETRY) {
      const { run, combo } = comboRun(x, "bomb");
      const zone = new Set(combo.cells.map(key));
      const alone = new Set(blastOf(run.board, a, x, at(run.board, a.r, a.c + 1)!.kind, run.rng).map(key));
      for (const k of alone) expect(zone.has(k), `${x}+bomb потерял клетку ${k} одиночного взрыва`).toBe(true);
    }
  });

  it("обычная фишка в паре со спецфишкой — не комбо", () => {
    const run = runOn(baseRows());
    putSpecial(run, a, "star");
    expect(comboOf(run.board, a, b, run.rng)).toBeNull();
  });
});

describe("каскады и счёт", () => {
  it("множитель каскада строго растёт", () => {
    expect(cascadeMultiplier(1)).toBe(1);
    expect(cascadeMultiplier(2)).toBeGreaterThan(cascadeMultiplier(1));
    expect(cascadeMultiplier(3)).toBeGreaterThan(cascadeMultiplier(2));
    expect(cascadeMultiplier(6)).toBeGreaterThan(cascadeMultiplier(5));
  });

  it("обвал собирает второй и третий витки каскада", () => {
    // Насыщенная доска: после первого взрыва фишки оседают и достраивают новые
    // линии — движок обязан вести каскад вверх, а не обрывать его на первом витке.
    const rows = [
      "aaaaaaa",
      "akakaka",
      "aaaaaaa",
      "kakakak",
      "aaaaaaa",
      "akakaka",
      "aaaaaaa",
      "kakakak",
      "aaaaaaa",
    ];
    const run = runOn(rows);
    expect(useBooster(run, "hammer", { r: 4, c: 3 })).toBe(true);
    const waves = [...new Set(run.events.filter((e) => e.t === "clear").map((e) => e.cascade))].sort((x, y) => x - y);
    expect(waves.length, `витков всего: ${waves.join(",")}`).toBeGreaterThanOrEqual(3);
    expect(run.cascade).toBeGreaterThanOrEqual(3);
  });

  it("счёт складаётся из событий и никогда не убывает", () => {
    const run = createRun(LEVELS[4], { seed: 11 });
    let total = 0;
    let last = 0;
    for (let guard = run.movesLeft; guard-- > 0 && run.status === "playing"; ) {
      const pair = hint(run);
      if (!pair) break;
      swap(run, pair[0], pair[1]);
      for (const e of run.events) if (e.t === "score") total += e.delta;
      run.events = [];
      expect(run.score).toBeGreaterThanOrEqual(last);
      last = run.score;
    }
    expect(run.score, "счёт разошёлся с событиями").toBe(total);
  });

  it("за ход одна и та же спецфишка срабатывает не больше одного раза", () => {
    const run = createRun(eventLevel(1_750_000_000_000), { seed: 31337 });
    for (let guard = run.movesLeft; guard-- > 0 && run.status === "playing"; ) {
      const pair = hint(run);
      if (!pair) break;
      swap(run, pair[0], pair[1]);
      const fired = fires(run).map((f) => key(f.pos));
      expect(new Set(fired).size, `повторный взрыв: ${fired.join(", ")}`).toBe(fired.length);
      run.events = [];
    }
  });
});

describe("отказ хода", () => {
  it("диагональ, выход за край и та же клетка — не ход", () => {
    const run = runOn(baseRows());
    const snapshot = run.board.cells.map((c) => c?.id).join(",");
    expect(swap(run, { r: 4, c: 3 }, { r: 5, c: 4 })).toBe(false);
    expect(swap(run, { r: 0, c: 0 }, { r: 9, c: 0 })).toBe(false);
    expect(swap(run, { r: 4, c: 3 }, { r: 4, c: 3 })).toBe(false);
    expect(swap(run, { r: 4, c: 3 }, { r: 4, c: 5 })).toBe(false);
    expect(run.board.cells.map((c) => c?.id).join(",")).toBe(snapshot);
    expect(run.movesLeft).toBe(40);
  });

  it("своп без совпадения откатывается и возвращает ход", () => {
    const run = runOn(baseRows());
    const before = run.board.cells.map((c) => c?.id).join(",");
    const moves = run.movesLeft;
    expect(swap(run, { r: 4, c: 3 }, { r: 4, c: 4 })).toBe(false);
    expect(run.board.cells.map((c) => c?.id).join(",")).toBe(before);
    expect(run.movesLeft).toBe(moves);
    expect(run.events.some((e) => e.t === "swapBack")).toBe(true);
  });

  it("замороженная, запертая и забитая клетка не свапаются", () => {
    for (const kind of ["ice", "lock", "crate", "chains", "bubble", "stone"] as const) {
      const run = runOn(baseRows());
      at(run.board, 4, 3)!.blocker = { kind, layers: 1 };
      if (kind === "stone") at(run.board, 4, 3)!.immutable = true;
      const before = run.board.cells.map((c) => c?.id).join(",");
      expect(canSwapCells(at(run.board, 4, 3), at(run.board, 4, 4), { r: 4, c: 3 }, { r: 4, c: 4 }), `${kind} свапается`).toBe(false);
      expect(swap(run, { r: 4, c: 3 }, { r: 4, c: 4 })).toBe(false);
      expect(run.board.cells.map((c) => c?.id).join(","), `${kind} сдвинулась`).toBe(before);
    }
  });

  it("слизь остаётся на клетке, а не уезжает с фишкой", () => {
    const run = runOn(baseRows(), {
      objectives: [{ type: "blocker", kind: "slime", count: 40 }],
      blockers: [{ kind: "slime", cells: [[4, 3]], layers: 1 }],
    });
    const cols = run.board.cols;
    expect(at(run.board, 4, 3)!.blocker?.kind).toBe("slime");
    expect(isSwappable(at(run.board, 4, 3)!), "фишка под слизью обязана быть играбельна").toBe(true);
    at(run.board, 4, 4)!.blocker = { kind: "slime", layers: 1 };
    // Своп без совпадения: клетки меняются местами и возвращаются, а пятна слизи
    // обязаны остаться на своих позициях оба раза.
    swap(run, { r: 4, c: 3 }, { r: 4, c: 4 });
    const slime = run.board.cells.map((c, i) => (c?.blocker?.kind === "slime" ? i : -1)).filter((i) => i >= 0);
    expect(slime.sort((x, y) => x - y), "слизь уехала вместе с фишкой").toEqual([4 * cols + 3, 4 * cols + 4]);
  });
});

describe("разрушение блокеров", () => {
  function popped(run: RunState, events = run.events): Set<string> {
    const out = new Set<string>();
    for (const e of events) if (e.t === "blocker" && e.destroyed) out.add(key(e.pos));
    return out;
  }

  function layers(run: RunState, r: number, c: number): number | null {
    const cell = at(run.board, r, c)!;
    return cell.blocker?.layers ?? null;
  }

  it("лопнувший пузырь срывает весь связный кластер", () => {
    const run = runOn(baseRows(), { objectives: [{ type: "blocker", kind: "bubble", count: 20 }] });
    const cluster = [[3, 1], [3, 2], [3, 3], [2, 3], [4, 1]] as const;
    for (const [r, c] of cluster) at(run.board, r, c)!.blocker = { kind: "bubble", layers: 1 };
    at(run.board, 7, 6)!.blocker = { kind: "bubble", layers: 1 };
    // Ракета бьёт по столбцу 2 и задевает ровно один пузырь — дальше цепная реакция.
    putSpecial(run, { r: 6, c: 2 }, "rocketV");
    expect(useBooster(run, "hammer", { r: 6, c: 2 })).toBe(true);
    const gone = popped(run);
    for (const [r, c] of cluster) expect(gone.has(key({ r, c })), `пузырь ${r}:${c} не лопнул`).toBe(true);
    expect(gone.has(key({ r: 7, c: 6 })), "дальний пузырь через щель не задействован").toBe(false);
    const done = run.objectives.find((o) => o.objective.type === "blocker")!;
    expect(done.done, "цель считает и цепные лопнувшие пузыри").toBe(cluster.length);
  });

  it("цепочка идёт через весь кластер, а не только по соседям первой клетки", () => {
    const run = runOn(baseRows());
    const chain = [[1, 1], [2, 1], [3, 1], [3, 2], [3, 3], [2, 3], [1, 3], [1, 2]] as const;
    for (const [r, c] of chain) at(run.board, r, c)!.blocker = { kind: "bubble", layers: 1 };
    putSpecial(run, { r: 5, c: 1 }, "rocketV");
    expect(useBooster(run, "hammer", { r: 5, c: 1 })).toBe(true);
    const gone = popped(run);
    for (const [r, c] of chain) expect(gone.has(key({ r, c })), `пузырь ${r}:${c} пережил цепочку`).toBe(true);
  });

  it("пузырь с запасом слоя не запускает цепную реакцию", () => {
    const run = runOn(baseRows());
    at(run.board, 3, 2)!.blocker = { kind: "bubble", layers: 2 };
    at(run.board, 3, 3)!.blocker = { kind: "bubble", layers: 1 };
    putSpecial(run, { r: 5, c: 2 }, "rocketV");
    expect(useBooster(run, "hammer", { r: 5, c: 2 })).toBe(true);
    expect(layers(run, 3, 2), "первый слой только снят").toBe(1);
    expect(layers(run, 3, 3), "целый пузырь рядом лопатиться не обязан").toBe(1);
    expect(popped(run).size).toBe(0);
  });

  it("соседнее совпадение лопает кластер так же, как взрыв", () => {
    const run = shapeRun([[4, 1], [4, 2], [4, 3]], [4, 2], [3, 2], null, "apple", {
      objectives: [{ type: "blocker", kind: "bubble", count: 20 }],
    });
    // Пузыри под линией и один «хвостом» ниже: до взрыва дело не доходит.
    for (const [r, c] of [[5, 1], [5, 2], [5, 3], [6, 2]] as const) {
      at(run.board, r, c)!.blocker = { kind: "bubble", layers: 1 };
    }
    expect(swap(run, { r: 3, c: 2 }, { r: 4, c: 2 })).toBe(true);
    const gone = popped(run, wave1(run));
    for (const [r, c] of [[5, 1], [5, 2], [5, 3], [6, 2]] as const) {
      expect(gone.has(key({ r, c })), `пузырь ${r}:${c} не лопнул от соседнего матча`).toBe(true);
    }
  });

  it("лёд и замок не перетекают на соседей", () => {
    for (const kind of ["ice", "lock"] as const) {
      const run = runOn(baseRows(), { objectives: [{ type: "blocker", kind, count: 20 }] });
      for (const [r, c] of [[3, 1], [3, 2], [3, 3]] as const) {
        at(run.board, r, c)!.blocker = { kind, layers: 1 };
      }
      putSpecial(run, { r: 5, c: 2 }, "rocketV");
      expect(useBooster(run, "hammer", { r: 5, c: 2 })).toBe(true);
      const gone = popped(run);
      expect([...gone], `${kind}: цепочки быть не должно`).toEqual([key({ r: 3, c: 2 })]);
      expect(layers(run, 3, 1), `${kind} рядом обязана уцелеть`).toBe(1);
      expect(layers(run, 3, 3), `${kind} рядом обязана уцелеть`).toBe(1);
    }
  });
});

describe("статичность препятствий", () => {
  interface Stamp {
    idx: number;
    tag: string;
    layers: number;
  }

  function snapshot(run: RunState): Map<number, Stamp> {
    const out = new Map<number, Stamp>();
    run.board.cells.forEach((cell, i) => {
      if (!cell) return;
      if (cell.immutable) out.set(cell.id, { idx: i, tag: "stone", layers: 1 });
      else if (cell.blocker && cell.blocker.kind !== "slime") {
        out.set(cell.id, { idx: i, tag: `blocker:${cell.blocker.kind}`, layers: cell.blocker.layers });
      } else if (cell.item) {
        out.set(cell.id, { idx: i, tag: `${ITEMS[cell.item.kind].delivery ? "fly" : "item"}:${cell.item.kind}`, layers: cell.item.layers });
      }
    });
    return out;
  }

  /** Клетка всё ещё несёт то же препятствие: снятое — обычная фишка, ей можно ехать. */
  function stillCarries(cell: Board["cells"][number], tag: string): boolean {
    if (!cell) return false;
    if (tag === "stone") return cell.immutable;
    if (tag.startsWith("blocker:")) return cell.blocker?.kind === tag.slice(8);
    return cell.item?.kind === tag.slice(tag.indexOf(":") + 1);
  }

  /** Ни одно препятствие не сменило клетку; груз обязан спускаться по своей шахте вниз. */
  function assertStatic(before: Map<number, Stamp>, run: RunState, note: string, bad: string[]): void {
    const where = new Map<number, number>();
    run.board.cells.forEach((cell, i) => cell && where.set(cell.id, i));
    const cols = run.board.cols;
    for (const [id, stamp] of before) {
      const now = where.get(id);
      const was = { r: Math.floor(stamp.idx / cols), c: stamp.idx % cols };
      if (now === undefined || !stillCarries(run.board.cells[now], stamp.tag)) continue;
      const pos = { r: Math.floor(now / cols), c: now % cols };
      if (stamp.tag.startsWith("fly:")) {
        if (pos.c !== was.c) bad.push(`${note}: ${stamp.tag} сменил шахту ${was.c} → ${pos.c}`);
        if (pos.r < was.r) bad.push(`${note}: ${stamp.tag} поехал вверх ${was.r} → ${pos.r}`);
        continue;
      }
      if (now !== stamp.idx) bad.push(`${note}: ${stamp.tag} уехал ${was.r}:${was.c} → ${pos.r}:${pos.c}`);
    }
  }

  const OBSTACLES = ["lock", "ice", "chains", "crate", "stone", "bubble"] as const;

  it("любое препятствие и статичный предмет — граница для гравитации", () => {
    for (const kind of OBSTACLES) {
      const run = runOn(baseRows());
      const cell = at(run.board, 4, 3)!;
      cell.blocker = { kind, layers: 2 };
      if (kind === "stone") cell.immutable = true;
      expect(isSolid(cell), `${kind} не является стеной`).toBe(true);
    }
    for (const kind of STATIC_ITEMS) {
      const run = runOn(baseRows());
      const cell = at(run.board, 4, 3)!;
      cell.kind = null;
      cell.item = { kind, layers: ITEMS[kind].layers };
      expect(isSolid(cell), `${ITEMS[kind].label} не является стеной`).toBe(true);
    }
  });

  it("под клеткой-заглушкой нет фишки, а под льдом и замком есть", () => {
    const run = runOn(baseRows(), {
      blockers: [
        { kind: "crate", cells: [[2, 1], [4, 1]], layers: 2 },
        { kind: "chains", cells: [[6, 1]], layers: 1 },
        { kind: "stone", cells: [[8, 1]], layers: 1 },
        { kind: "ice", cells: [[0, 5]], layers: 1 },
        { kind: "lock", cells: [[2, 5]], layers: 1 },
      ],
      items: [{ kind: "mushroom", cells: [[4, 5]] }],
    });
    for (const [r, c] of [[2, 1], [4, 1], [6, 1], [8, 1]]) {
      expect(at(run.board, r, c)!.kind, `клетка ${r}:${c} держит фишку под заглушкой`).toBeNull();
    }
    for (const [r, c] of [[0, 5], [2, 5]]) {
      expect(at(run.board, r, c)!.kind, `клетка ${r}:${c} обязана нести фишку`).not.toBeNull();
    }
    expect(at(run.board, 4, 5)!.kind, "у гриба не должно быть фишки").toBeNull();
    expect(at(run.board, 4, 5)!.item?.kind).toBe("mushroom");
  });

  it("лёд и замок стоят на своём месте, пока их не разбили", () => {
    // Ровно то, на что жаловался игрок: лёд с фишкой внутри уезжал вниз как
    // обычная плитка, и «полоса льда» сползала к нижнему краю поля.
    for (const kind of ["ice", "lock", "bubble"] as const) {
      const run = runOn(baseRows(), {
        objectives: [{ type: "blocker", kind, count: 30 }],
        blockers: [{ kind, cells: [[0, 1], [0, 2], [0, 3], [0, 4], [0, 5]], layers: 2 }],
      });
      const before = snapshot(run);
      const cols = run.board.cols;
      expect(before.size).toBe(5);
      let guard = 12;
      while (guard-- > 0 && run.status === "playing") {
        const pair = hint(run);
        if (!pair) break;
        swap(run, pair[0], pair[1]);
        const bad: string[] = [];
        assertStatic(before, run, kind, bad);
        expect(bad, bad.join("\n")).toEqual([]);
      }
      const row0 = [1, 2, 3, 4, 5].map((c) => run.board.cells[c]?.blocker?.kind ?? null);
      expect(row0.filter((k) => k === kind).length, `${kind} разошёлся по верхней строке`).toBeGreaterThan(0);
      expect(run.board.cells.slice(4 * cols).some((c) => c?.blocker?.kind === kind), `${kind} всё же уполз`).toBe(false);
    }
  });

  it("бот не сдвигает препятствия на всех 75 уровнях", () => {
    const bad: string[] = [];
    for (const level of LEVELS) {
      const run = createRun(level, { seed: level.id * 4211 });
      const turns = Math.min(level.moves, 14);
      for (let guard = turns; guard-- > 0 && run.status === "playing"; ) {
        const pair = hint(run);
        if (!pair) break;
        const before = snapshot(run);
        swap(run, pair[0], pair[1]);
        assertStatic(before, run, `уровень ${level.id}, ход ${turns - guard}`, bad);
        run.events = [];
      }
    }
    expect(bad.slice(0, 8), bad.join("\n")).toEqual([]);
  }, 240000);

  it("слои препятствий только убывают и не отрастают на новом месте", () => {
    const bad: string[] = [];
    for (const level of [...LEVELS, eventLevel(1_750_000_000_000)]) {
      const run = createRun(level, { seed: level.id * 7919 });
      const start = snapshot(run);
      let guard = Math.min(level.moves, 10);
      while (guard-- > 0 && run.status === "playing") {
        const pair = hint(run);
        if (!pair) break;
        swap(run, pair[0], pair[1]);
      }
      const where = new Map<number, number>();
      run.board.cells.forEach((cell, i) => cell && where.set(cell.id, i));
      const cols = run.board.cols;
      for (const [id, stamp] of start) {
        const now = where.get(id);
        if (now === undefined || !stillCarries(run.board.cells[now], stamp.tag)) continue;
        if (Math.floor(now / cols) !== Math.floor(stamp.idx / cols) && !stamp.tag.startsWith("fly:")) {
          bad.push(`${level.id}: ${stamp.tag} сместился ${stamp.idx} → ${now}`);
        }
        const cell = run.board.cells[now]!;
        const layers = cell.blocker?.layers ?? cell.item?.layers ?? 1;
        if (layers > stamp.layers) bad.push(`${level.id}: ${stamp.tag} отрастил слои ${stamp.layers} → ${layers}`);
        if (stamp.tag.startsWith("fly:") && Math.floor(now / cols) < Math.floor(stamp.idx / cols)) {
          bad.push(`${level.id}: груз поехал вверх`);
        }
        if (stamp.tag.startsWith("fly:") && now % cols !== stamp.idx % cols) {
          bad.push(`${level.id}: груз сменил шахту ${stamp.idx % cols} → ${now % cols}`);
        }
      }
    }
    expect(bad.slice(0, 8), bad.join("\n")).toEqual([]);
  }, 240000);
});

describe("предметы как цели", () => {
  for (const kind of STATIC_ITEMS) {
    it(`${ITEMS[kind].label}: слои, цель и освобождение клетки`, () => {
      const layers = ITEMS[kind].layers;
      const run = runOn(baseRows(), {
        objectives: [{ type: "item", kind, count: 2 }],
        items: [{ kind, cells: [[4, 2], [4, 4]] }],
      });
      for (const c of [2, 4]) {
        const cell = at(run.board, 4, c)!;
        expect(cell.item?.kind).toBe(kind);
        expect(cell.item?.layers).toBe(layers);
        expect(cell.kind, "под предметом не должно быть фишки").toBeNull();
        expect(isSwappable(cell)).toBe(false);
      }
      expect(objectiveProgress(run)[0].done).toBe(0);
      for (const c of [2, 4]) for (let n = 0; n < layers; n++) expect(useBooster(run, "hammer", { r: 4, c })).toBe(true);
      expect(objectiveProgress(run)[0].done).toBe(2);
      for (const c of [2, 4]) {
        const cell = at(run.board, 4, c)!;
        expect(cell.item).toBeNull();
        expect(cell.kind, "клетка не заполнилась фишкой").not.toBeNull();
      }
      const hits = run.events.filter((e) => e.t === "item") as Extract<GameEvent, { t: "item" }>[];
      expect(hits).toHaveLength(2 * layers);
      expect(hits.filter((e) => e.destroyed)).toHaveLength(2);
      // Удар считается по клетке: сосед с молотка цел.
      expect(hits.filter((e) => e.pos.c === 3)).toHaveLength(0);
    });
  }

  for (const kind of FLYING_ITEMS) {
    it(`${ITEMS[kind].label}: спавн сверху, спуск свопом, выход снизу`, () => {
      const run = runOn(baseRows(), {
        objectives: [{ type: "item", kind, count: 2 }],
        items: [{ kind, cells: [[0, 1], [0, 5]] }],
      });
      expect(deliveryLanes(run.level).map((l) => l.col).sort((x, y) => x - y)).toEqual([1, 5]);
      let delivered = 0;
      for (let guard = 0; guard < 90 && delivered < 2; guard++) {
        const i = run.board.cells.findIndex(isDeliveryItem);
        if (i < 0) break;
        const r = Math.floor(i / run.board.cols);
        const c = i % run.board.cols;
        if (r + 1 >= run.board.rows) break;
        if (!swap(run, { r, c }, { r: r + 1, c })) {
          // Пробитую шахту чистим молотком: тест про доставку, а не про везение.
          expect(useBooster(run, "hammer", { r: r + 1, c })).toBe(true);
          continue;
        }
        delivered = objectiveProgress(run)[0].done;
      }
      expect(delivered, `${ITEMS[kind].label} не донесён`).toBe(2);
      const events = run.events.filter((e) => e.t === "delivery") as Extract<GameEvent, { t: "delivery" }>[];
      expect(events).toHaveLength(2);
      for (const e of events) {
        expect(e.kind).toBe(kind);
        expect(e.pos.r).toBe(BOARD_ROWS - 1);
        expect([1, 5]).toContain(e.pos.c);
      }
      expect(run.board.cells.filter((c) => c?.item?.kind === kind).length, "цель закрыта — шахта обязана опустеть").toBe(0);
      expect(run.score).toBeGreaterThanOrEqual(SCORE.delivery * 2);
    });
  }

  it("груз спускают только вниз: вверх по шахте его не толкают", () => {
    const run = runOn(baseRows(), {
      objectives: [{ type: "item", kind: "acorn", count: 3 }],
      items: [{ kind: "acorn", cells: [[0, 3]] }],
    });
    const cols = run.board.cols;
    expect(Math.floor(run.board.cells.findIndex(isDeliveryItem) / cols)).toBe(0);
    // Спуск по шахте — самостоятельный ход.
    expect(swap(run, { r: 0, c: 3 }, { r: 1, c: 3 })).toBe(true);
    const row = Math.floor(run.board.cells.findIndex(isDeliveryItem) / cols);
    expect(row).toBeGreaterThanOrEqual(1);
    if (row > 1) expect(run.board.cells.findIndex(isDeliveryItem) % cols).toBe(3);
    // Обратный ход: ту же плитку вверх по той же шахте движок обязан отвергнуть.
    expect(swap(run, { r: row, c: 3 }, { r: row - 1, c: 3 })).toBe(false);
    expect(run.board.cells.findIndex(isDeliveryItem)).toBe(row * cols + 3);
  });

  it("предмет разрывает линию и не входит в группу", () => {
    const run = runOn(baseRows(), {
      objectives: [{ type: "item", kind: "mushroom", count: 1 }],
      items: [{ kind: "mushroom", cells: [[4, 3]] }],
    });
    for (const c of [1, 2, 4, 5]) at(run.board, 4, c)!.kind = "apple";
    expect(at(run.board, 4, 3)!.kind, "у гриба не должно быть фишки").toBeNull();
    expect(findMatches(run.board), "гриб замкнул линию в пять фишек").toHaveLength(0);
    at(run.board, 4, 1)!.kind = "crown";
    at(run.board, 4, 5)!.kind = "crown";
    const groups = findMatches(run.board);
    for (const g of groups) expect(g.cells.some((p) => p.r === 4 && p.c === 3), "гриб вошёл в группу").toBe(false);
  });

  it("доставляемый предмет не прыгает по колонкам и не берётся молотком", () => {
    const run = runOn(baseRows(), {
      objectives: [{ type: "item", kind: "acorn", count: 3 }],
      items: [{ kind: "acorn", cells: [[0, 3]] }],
    });
    const i = run.board.cells.findIndex(isDeliveryItem);
    const r = Math.floor(i / run.board.cols);
    const c = i % run.board.cols;
    expect(c).toBe(3);
    expect(swap(run, { r, c }, { r, c: c + 1 })).toBe(false);
    expect(swap(run, { r, c }, { r, c: c - 1 })).toBe(false);
    expect(useBooster(run, "hammer", { r, c })).toBe(false);
    expect(run.board.cells.filter(isDeliveryItem).length).toBe(1);
  });
});

describe("детерминизм и целостность событий", () => {
  function trace(level: LevelDef, seed: number): string[] {
    const run = createRun(level, { seed });
    const out: string[] = [];
    for (let guard = level.moves; guard-- > 0 && run.status === "playing"; ) {
      const pair = hint(run);
      if (!pair) break;
      swap(run, pair[0], pair[1]);
      for (const e of run.events) {
        out.push(JSON.stringify(e.t === "spawn" || e.t === "fall" || e.t === "specialCreated" ? { ...e, id: 0 } : e));
      }
    }
    return out;
  }

  it("один сид и одна последовательность ходов дают один поток событий", () => {
    for (const level of [LEVELS[0], LEVELS[16], LEVELS[47]]) {
      expect(trace(level, 4242)).toEqual(trace(level, 4242));
    }
  });

  it("разные сиды дают разные поля", () => {
    const a = createRun(LEVELS[20], { seed: 1 }).board.cells.map((c) => c?.kind).join(",");
    const b = createRun(LEVELS[20], { seed: 2 }).board.cells.map((c) => c?.kind).join(",");
    expect(a).not.toBe(b);
  });

  it("ни один ход не оставляет дыр, дублей и призрачных спрайтов", () => {
    const bad: string[] = [];
    for (const level of [...LEVELS, eventLevel(1_750_000_000_000)]) {
      const run = createRun(level, { seed: level.id * 7717 });
      let guard = Math.min(level.moves, 12);
      while (guard-- > 0 && run.status === "playing") {
        const pair = hint(run);
        if (!pair) break;
        // Теневая сетка id: спавн и падение обязаны попадать в пустую клетку, а
        // чистка — в занятую. Иначе сцена рисует два спрайта в одной клетке.
        const grid: (number | null)[] = run.board.cells.map((c) => c?.id ?? null);
        swap(run, pair[0], pair[1]);
        const cols = run.board.cols;
        const index = (p: Pos) => p.r * cols + p.c;
        const roll = (p: Pos, q: Pos) => {
          const k = index(p);
          const m = index(q);
          const t = grid[k];
          grid[k] = grid[m];
          grid[m] = t;
        };
        for (const e of run.events) {
          if (e.t === "swap" || e.t === "swapBack") roll(e.a, e.b);
          else if (e.t === "spawn") {
            const k = index(e.to);
            if (grid[k] !== null) bad.push(`${level.id}: spawn в занятую ${key(e.to)} (там id ${grid[k]})`);
            grid[k] = e.id;
          } else if (e.t === "fall") {
            const from = index(e.from);
            const to = index(e.to);
            if (grid[to] !== null) bad.push(`${level.id}: fall в занятую ${key(e.to)} (там id ${grid[to]}, ждали #${e.id})`);
            if (grid[from] !== e.id) bad.push(`${level.id}: fall из чужой ${key(e.from)} (там id ${grid[from]}, ждали #${e.id})`);
            grid[to] = e.id;
            grid[from] = null;
          } else if (e.t === "clear") {
            for (const c of e.cells) {
              const k = index(c.pos);
              if (grid[k] === null) bad.push(`${level.id}: clear пустой ${key(c.pos)}`);
              grid[k] = null;
            }
          } else if (e.t === "delivery") {
            const k = index(e.pos);
            if (grid[k] !== e.id) bad.push(`${level.id}: доставка из чужой ${key(e.pos)} (id ${grid[k]})`);
            grid[k] = null;
          } else if (e.t === "specialCreated") {
            const k = index(e.pos);
            if (grid[k] === null) grid[k] = e.id;
            else if (grid[k] !== e.id) bad.push(`${level.id}: спецфишка выросла в чужой клетке ${key(e.pos)}`);
          } else if (e.t === "blocker" || e.t === "item") {
            // Клетка без фишки под блокером (ящик, цепи, свеча) при разрушении
            // пустеет целиком; под льдом и замком фишка живёт.
            const empty = e.t === "blocker" ? BLOCKERS_NO_TILE.includes(e.kind) : e.destroyed;
            if (e.destroyed && empty) grid[index(e.pos)] = null;
          }
        }
        const ids = run.board.cells.map((c) => c?.id);
        if (ids.some((x) => x === undefined)) bad.push(`${level.id}: дыра в поле`);
        if (new Set(ids).size !== ids.length) bad.push(`${level.id}: фишка в двух клетках`);
        run.events = [];
      }
    }
    expect(bad.slice(0, 8), bad.join("\n")).toEqual([]);
  }, 240000);

  it("каждое событие ссылается на клетку поля", () => {
    const run = createRun(LEVELS[62], { seed: 9 });
    for (let guard = run.movesLeft; guard-- > 0 && run.status === "playing"; ) {
      const pair = hint(run);
      if (!pair) break;
      swap(run, pair[0], pair[1]);
      for (const e of run.events) {
        const pts: Pos[] =
          e.t === "clear" ? e.cells.map((c) => c.pos)
          : e.t === "fall" ? [e.from, e.to]
          : e.t === "spawn" ? [e.to]
          : e.t === "specialFire" ? [e.pos, ...e.affected]
          : e.t === "swap" || e.t === "swapBack" || e.t === "invalidSwap" ? [e.a, e.b]
          : e.t === "win" || e.t === "lose" || e.t === "combo" ? []
          : e.t === "shuffle" ? e.cells
          : e.t === "score" ? [e.at]
          : "pos" in e ? [e.pos]
          : [];
        for (const p of pts) {
          expect(p.r >= 0 && p.r < run.board.rows, `${e.t}: строка ${p.r}`).toBe(true);
          expect(p.c >= 0 && p.c < run.board.cols, `${e.t}: столбец ${p.c}`).toBe(true);
        }
      }
    }
  });
});

describe("слизь расползается", () => {
  const around = (p: Pos): Pos[] =>
    [
      { r: p.r - 1, c: p.c },
      { r: p.r + 1, c: p.c },
      { r: p.r, c: p.c - 1 },
      { r: p.r, c: p.c + 1 },
    ].filter((q) => q.r >= 0 && q.c >= 0 && q.r < BOARD_ROWS && q.c < BOARD_COLS);

  function slimeCells(run: RunState): Set<string> {
    const out = new Set<string>();
    run.board.cells.forEach((cell, i) => {
      if (cell?.blocker?.kind === "slime") out.add(`${Math.floor(i / run.board.cols)}:${i % run.board.cols}`);
    });
    return out;
  }

  function spreads(run: RunState): Pos[] {
    return run.events.flatMap((e) => (e.t === "slimeSpread" ? [e.pos] : []));
  }

  /**
   * Ход-отсчёт: удар молотком в дальний угол. Единственный способ появление слизи
   * рядом с источником — разлив, а не совпадение, которое её же и снимает.
   */
  function tickFar(run: RunState): void {
    run.events = [];
    expect(useBooster(run, "hammer", { r: BOARD_ROWS - 1, c: BOARD_COLS - 1 })).toBe(true);
  }

  it("за ход добавляется ровно perMove клеток, все — соседями источника", () => {
    for (const perMove of [1, 2, 3]) {
      for (const seed of [1, 2, 3, 5, 8, 13]) {
        const run = runOn(
          baseRows(),
          { slime: { perMove }, blockers: [{ kind: "slime", cells: [[1, 1]], layers: 1 }] },
          seed,
        );
        tickFar(run);
        const got = spreads(run);
        expect(got.length, `perMove=${perMove}, сид ${seed}`).toBe(perMove);
        const seen = new Set(got.map(key));
        expect(seen.size, "одна клетка не замазывается дважды").toBe(got.length);
        for (const p of got) {
          expect(around({ r: 1, c: 1 }).some((n) => n.r === p.r && n.c === p.c), `слизь легла в ${key(p)}`).toBe(true);
          expect(slimeCells(run).has(key(p)), `событие есть, а слизи в ${key(p)} нет`).toBe(true);
        }
        expect(slimeCells(run).size, "источник + разлив").toBe(1 + perMove);
      }
    }
  });

  it("разлив идёт только по свободным клеткам: блокеры, предметы и спецфишки не замазывает", () => {
    const run = runOn(baseRows(), { blockers: [{ kind: "slime", cells: [[4, 3]], layers: 1 }] });
    at(run.board, 3, 3)!.blocker = { kind: "stone", layers: 2 };
    at(run.board, 4, 2)!.blocker = { kind: "ice", layers: 1 };
    at(run.board, 4, 4)!.item = { kind: "mushroom", layers: 1 };
    at(run.board, 5, 3)!.special = "bomb";
    tickFar(run);
    expect(spreads(run), "все четыре соседа заняты — растекаться некуда").toEqual([]);
    expect(at(run.board, 4, 4)!.item?.kind, "предмет под слизью не прячется").toBe("mushroom");
    expect(at(run.board, 5, 3)!.special, "слизь не глушит спецфишку").toBe("bomb");

    // Освобождаем один сосед — и разлив обязан пойти ровно в него.
    at(run.board, 5, 3)!.special = null;
    run.events = [];
    expect(useBooster(run, "hammer", { r: BOARD_ROWS - 1, c: BOARD_COLS - 1 })).toBe(true);
    expect(spreads(run).map(key), "слизь выбрала не единственную свободную клетку").toEqual([key({ r: 5, c: 3 })]);
    expect(at(run.board, 3, 3)!.blocker?.kind).toBe("stone");
    expect(at(run.board, 4, 2)!.blocker?.kind).toBe("ice");
  });

  it("без слизи разлив не появляется, а полностью зажато не растекается вовсе", () => {
    const clean = runOn(baseRows());
    tickFar(clean);
    expect(spreads(clean), "на поле без слизи событий разлива быть не должно").toEqual([]);

    const boxed = runOn(baseRows(), { slime: { perMove: 3 }, blockers: [{ kind: "slime", cells: [[0, 0]], layers: 1 }] });
    at(boxed.board, 0, 1)!.blocker = { kind: "stone", layers: 2 };
    at(boxed.board, 1, 0)!.blocker = { kind: "crate", layers: 2 };
    tickFar(boxed);
    expect(spreads(boxed), "угловая слизь между двумя заглушками обязана остаться на месте").toEqual([]);
    expect(slimeCells(boxed).size).toBe(1);
  });

  it("на боевых уровнях разлив не ломает баланс слизи", () => {
    const bad: string[] = [];
    const levels = LEVELS.filter((l) => l.slime);
    expect(levels.length, "уровни со слизью должны быть в кампании").toBeGreaterThan(0);
    for (const level of levels) {
      const run = createRun(level, { seed: level.id * 6151 });
      for (let guard = Math.min(10, level.moves); guard-- > 0 && run.status === "playing"; ) {
        const pair = hint(run);
        if (!pair) break;
        const before = slimeCells(run);
        run.events = [];
        swap(run, pair[0], pair[1]);
        const got = spreads(run);
        if (got.length > (level.slime?.perMove ?? 1)) {
          bad.push(`${level.id}: разлил ${got.length} клеток за ход при perMove=${level.slime?.perMove}`);
        }
        const destroyed = run.events.filter((e) => e.t === "blocker" && e.kind === "slime" && e.destroyed).length;
        const after = slimeCells(run);
        for (const p of got) {
          const cell = at(run.board, p.r, p.c);
          if (cell?.blocker?.kind !== "slime") {
            bad.push(`${level.id}: slimeSpread без слизи в ${key(p)}`);
          } else if (!around(p).some((n) => before.has(key(n)) || after.has(key(n)))) {
            bad.push(`${level.id}: слизь в ${key(p)} легла в отрыве от источника`);
          }
        }
        if (before.size + got.length - destroyed !== after.size) {
          bad.push(`${level.id}: баланс слизи сошёл — ${before.size} + ${got.length} − ${destroyed} ≠ ${after.size}`);
        }
      }
    }
    expect(bad.slice(0, 8), bad.join("\n")).toEqual([]);
  }, 180000);

  it("слизь под выросшей спецфишкой засчитывается в цель, а не исчезает молча", () => {
    const run = shapeRun([[4, 1], [4, 2], [4, 3], [4, 4]], [4, 2], [3, 2], "rocketH", "apple", {
      objectives: [{ type: "blocker", kind: "slime", count: 20 }],
    });
    at(run.board, 4, 2)!.blocker = { kind: "slime", layers: 1 };
    expect(swap(run, { r: 3, c: 2 }, { r: 4, c: 2 })).toBe(true);
    const made = created(run, wave1(run));
    expect(made.length, "ракета не выросла").toBe(1);
    expect(key(made[0].pos)).toBe(key({ r: 4, c: 2 }));
    const popped = run.events.filter(
      (e) => e.t === "blocker" && e.kind === "slime" && e.destroyed,
    ) as Extract<GameEvent, { t: "blocker" }>[];
    expect(popped.map((e) => key(e.pos)), "слизь под якорем убитой не объявлена").toEqual([key({ r: 4, c: 2 })]);
    const goal = run.objectives.find((o) => o.objective.type === "blocker")!;
    expect(goal.done, "цель по слизи не досчиталась хода").toBe(1);
    expect(at(run.board, 4, 2)!.blocker, "слизь осталась сидеть под спецфишкой").toBeNull();
  });

  it("разлив не двигает ни одну фишку со своего места", () => {
    const run = runOn(baseRows(), { slime: { perMove: 2 }, blockers: [{ kind: "slime", cells: [[1, 1]], layers: 1 }] });
    const ids = run.board.cells.map((c) => c?.id ?? null);
    tickFar(run);
    // Слизь — наложение на позицию: она появляется, а состав поля не меняется.
    // Кроме столбца под молотком: там гравитация обязана поработать.
    ids.forEach((id, i) => {
      const r = Math.floor(i / run.board.cols);
      const c = i % run.board.cols;
      if (c === BOARD_COLS - 1) return;
      expect(run.board.cells[i]?.id ?? null, `фишка #${id} уехала из ${r}:${c}`).toBe(id);
    });
    expect(spreads(run).length).toBe(2);
  });
});

describe("звёзды за экономию ходов", () => {
  it("пороги по умолчанию — 80 % и 64 % бюджета, авторский override важнее", () => {
    const base = (extra: Partial<LevelDef>) => polygon(BOARD_ROWS, BOARD_COLS, extra);
    expect(starThresholds(base({ moves: 30 }))).toEqual([0, 24, 19]);
    expect(starThresholds(base({ moves: 17 }))).toEqual([0, 14, 11]);
    expect(starThresholds(base({ moves: 44 }))).toEqual([0, 35, 28]);
    expect(starThresholds(base({ moves: 30, stars: { two: 10, three: 5 } }))).toEqual([0, 10, 5]);
  });

  it("пороги всей кампании упорядочены и влезают в бюджет", () => {
    for (const level of LEVELS) {
      // У уровней «на время» бюджет — секунды, а не ходы.
      const budget = level.timeSec ?? level.moves;
      const [, two, three] = starThresholds(level);
      expect(three, `уровень ${level.id}: три звезды не должны стоить дороже двух`).toBeLessThanOrEqual(two);
      expect(two, `уровень ${level.id}: две звезды требуют весь бюджет`).toBeLessThan(budget);
      expect(three, `уровень ${level.id}: три звезды достаются любому`).toBeGreaterThan(0);
    }
  });

  /**
   * Победа одним ходом при выставленном остатке: `spent` — сколько ходов реально
   * потрачено к моменту фиксации результата. Пороги проверяются на самих границах.
   */
  function winAfter(spent: number, extra: Partial<LevelDef> = {}): RunState {
    const run = shapeRun([[4, 1], [4, 2], [4, 3]], [4, 2], [3, 2], null, "apple", {
      moves: 30,
      objectives: [{ type: "score", target: 1 }],
      ...extra,
    });
    // Ход тратится свопом, поэтому остаток ставится на один больше нужного.
    run.movesLeft = run.level.moves - spent + 1;
    expect(swap(run, { r: 3, c: 2 }, { r: 4, c: 2 })).toBe(true);
    expect(run.status).toBe("won");
    return run;
  }

  it("границы порогов включительно: 19 → 3★, 20 и 24 → 2★, 25 → 1★", () => {
    expect(winAfter(1).stars).toBe(3);
    expect(winAfter(19).stars).toBe(3);
    expect(winAfter(20).stars).toBe(2);
    expect(winAfter(24).stars).toBe(2);
    expect(winAfter(25).stars).toBe(1);
    expect(winAfter(29).stars).toBe(1);
  });

  it("override уровня двигает и пороги, и вердикт", () => {
    const strict = { stars: { two: 10, three: 5 } };
    expect(winAfter(5, strict).stars).toBe(3);
    expect(winAfter(9, strict).stars).toBe(2);
    expect(winAfter(10, strict).stars).toBe(2);
    expect(winAfter(11, strict).stars).toBe(1);
    // Тот же расход ходов на обычных порогах — оценка выше: звёзды задаёт уровень, а не движок.
    expect(winAfter(11).stars).toBe(3);
  });

  it("до победы звёзд нет, поражение обнуляет рейтинг", () => {
    const unreachable: Partial<LevelDef> = { objectives: [{ type: "score", target: 10_000_000 }] };
    const playing = shapeRun([[4, 1], [4, 2], [4, 3]], [4, 2], [3, 2], null, "apple", { moves: 30, ...unreachable });
    expect(swap(playing, { r: 3, c: 2 }, { r: 4, c: 2 })).toBe(true);
    expect(playing.status).toBe("playing");
    expect(playing.score, "очки есть, а звёзд ещё нет").toBeGreaterThan(0);
    expect(playing.stars).toBe(0);

    const lost = shapeRun([[4, 1], [4, 2], [4, 3]], [4, 2], [3, 2], null, "apple", { moves: 1, ...unreachable });
    expect(swap(lost, { r: 3, c: 2 }, { r: 4, c: 2 })).toBe(true);
    expect(lost.movesLeft).toBe(0);
    expect(lost.status).toBe("lost");
    expect(lost.stars, "проигранная партия не получает утешительных звёзд").toBe(0);
    expect(lost.events.some((e) => e.t === "lose")).toBe(true);
  });

  it("победа на реальных уровнях всегда даёт от одной до трёх звёзд", () => {
    for (const level of [LEVELS[0], LEVELS[9], LEVELS[32], LEVELS[54], LEVELS[74]]) {
      const run = createRun(level, { seed: level.id * 104729 });
      for (let guard = level.moves; guard-- > 0 && run.status === "playing"; ) {
        const pair = hint(run);
        if (!pair) break;
        swap(run, pair[0], pair[1]);
      }
      if (run.status === "won") {
        expect(run.stars, `уровень ${level.id}: ноль звёзд при победе`).toBeGreaterThanOrEqual(1);
        expect(run.stars, `уровень ${level.id}: больше трёх звёзд`).toBeLessThanOrEqual(3);
        const spent = level.moves - run.movesLeft;
        const [, two, three] = starThresholds(level);
        expect(run.stars, `уровень ${level.id}: ${spent} ходов не соответствуют ${run.stars}★`).toBe(
          spent <= three ? 3 : spent <= two ? 2 : 1,
        );
      } else {
        expect(run.stars, `уровень ${level.id}: поражение со звёздами`).toBe(0);
      }
    }
  }, 180000);
});
