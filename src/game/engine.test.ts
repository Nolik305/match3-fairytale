import { describe, expect, it } from "vitest";
import { createRun, deliveryLanes, swap, useBooster, objectivesDone, objectiveProgress, hint, reshuffle, continueRun, tickTime, addTime, starThresholds, finaleBlast } from "./engine";
import { createBoard, findMatches, hasPossibleMove, isDeliveryItem, isSolid, isSwappable, at } from "./board";
import { BLOCKERS_NO_TILE, DEFAULT_CANDLE_BURN, ITEMS } from "./constants";
import { shapeForGroup, comboOf, blastOf, specialAnchor } from "./specials";
import { mulberry32 } from "./rng";
import type { RunInput } from "./resume";
import { eventLevel } from "../meta/events";
import { CHAPTERS, LEVELS, PROGRESSION, levelsOfChapter, mechanicsOf, nextLevelId, progressionIndex } from "./levels";
import { BOARD_COLS, BOARD_ROWS, type BlockerKind, type Board, type Cell, type LevelDef, type Pos, type RunState, type SpecialKind, type TileKind } from "./types";

/**
 * Клетка без фишки: заглушка (ящик, цепи, камень) или предмет. У статичного
 * предмета и у груза в шахте цвета нет вовсе — они не участвуют в линиях.
 */
function isFrameless(cell: Cell): boolean {
  return !!cell.item || (!!cell.blocker && BLOCKERS_NO_TILE.includes(cell.blocker.kind));
}

const LETTER: Record<string, TileKind> = {
  a: "apple",
  c: "crown",
  m: "mirror",
  k: "key",
  p: "potion",
  w: "wand",
  r: "rose",
};

/**
 * Фон без единого совпадения: шаг 2 по модулю 5 даёт разные цвета в любом окне
 * и по горизонтали, и по вертикали — на него можно рисовать проверяемую форму.
 */
function base(rows: number, cols: number): string[] {
  const out: string[] = [];
  for (let r = 0; r < rows; r++) {
    let row = "";
    for (let c = 0; c < cols; c++) row += "acmkp"[(c + 2 * r) % 5];
    out.push(row);
  }
  return out;
}

function levelOf(rows = 5, cols = 5, extra: Partial<LevelDef> = {}): LevelDef {
  return {
    id: 999,
    chapter: 1,
    name: "test",
    rows,
    cols,
    moves: 30,
    kinds: Object.values(LETTER),
    objectives: [{ type: "score", target: 1 }],
    ...extra,
  };
}

function paint(rows: string[], cells: [number, number, string][]): string[] {
  for (const [r, c, ch] of cells) rows[r] = rows[r].slice(0, c) + ch + rows[r].slice(c + 1);
  return rows;
}

/** Доска из текстовой сетки — формы совпадений проверяются без генератора. */
function boardOf(rows: string[]): Board {
  const board = createBoard(levelOf(rows.length, rows[0].length), mulberry32(1));
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < rows[r].length; c++) {
      const cell = board.cells[r * board.cols + c]!;
      cell.kind = LETTER[rows[r][c]];
      cell.special = null;
      cell.blocker = null;
    }
  }
  return board;
}

function shapeBoard(cells: [number, number, string][]): Board {
  return boardOf(paint(base(5, 5), cells));
}

function put(board: Board, r: number, c: number, special: SpecialKind): void {
  board.cells[r * board.cols + c]!.special = special;
}

function paintBoard(board: Board, cells: [number, number, TileKind][]): void {
  for (const [r, c, kind] of cells) {
    const cell = board.cells[r * board.cols + c]!;
    cell.kind = kind;
    cell.special = null;
    cell.blocker = null;
  }
}

function onlyShape(cells: [number, number, string][]) {
  const groups = findMatches(shapeBoard(cells));
  expect(groups).toHaveLength(1);
  return shapeForGroup(groups[0]);
}

/** Клетки, которые обязан снести виток: все элементы групп кроме якорей. */
function clearedPositions(run: RunState): Set<number> {
  const out = new Set<number>();
  for (const e of run.events) {
    if (e.t !== "clear") continue;
    for (const c of e.cells) out.add(c.pos.r * run.board.cols + c.pos.c);
  }
  return out;
}

describe("формы совпадений", () => {
  it("горизонтальная линия из четырёх даёт ракету", () => {
    expect(onlyShape([[2, 0, "a"], [2, 1, "a"], [2, 2, "a"], [2, 3, "a"]])).toBe("rocketH");
  });

  it("вертикальная линия из четырёх даёт ракету по столбцу", () => {
    expect(onlyShape([[0, 1, "a"], [1, 1, "a"], [2, 1, "a"], [3, 1, "a"]])).toBe("rocketV");
  });

  it("угол L даёт супер-ракету", () => {
    expect(onlyShape([[1, 1, "a"], [1, 2, "a"], [2, 1, "a"], [3, 1, "a"]])).toBe("super");
  });

  it("линия из пяти даёт призму", () => {
    expect(onlyShape([[2, 0, "a"], [2, 1, "a"], [2, 2, "a"], [2, 3, "a"], [2, 4, "a"]])).toBe("prism");
  });

  it("квадрат 2×2 даёт бомбу", () => {
    expect(onlyShape([[0, 0, "c"], [0, 1, "c"], [1, 0, "c"], [1, 1, "c"]])).toBe("bomb");
  });

  it("блок 3×3 даёт мега-звезду", () => {
    const cells: [number, number, string][] = [];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) cells.push([r, c, "c"]);
    expect(onlyShape(cells)).toBe("star");
  });

  it("простая тройка не рождает спецфишку", () => {
    const groups = findMatches(shapeBoard([[0, 0, "c"], [0, 1, "c"], [0, 2, "c"]]));
    expect(groups).toHaveLength(1);
    expect(shapeForGroup(groups[0])).toBeNull();
  });

  it("угол L — одна группа, а не две", () => {
    expect(findMatches(shapeBoard([[1, 1, "a"], [1, 2, "a"], [2, 1, "a"], [3, 1, "a"]]))).toHaveLength(1);
  });
});

describe("скрещивание спецфишек", () => {
  function comboOfPair(specs: [number, string][]): string | undefined {
    const board = shapeBoard([]);
    for (const [c, special] of specs) put(board, 2, c, special as SpecialKind);
    const a = { r: 2, c: specs[0][0] };
    const b = { r: 2, c: specs[1][0] };
    return comboOf(board, a, b, mulberry32(3))?.fx;
  }

  it("горизонтальная ракета с вертикальной дают крест", () => {
    const board = shapeBoard([]);
    put(board, 2, 2, "rocketH");
    put(board, 2, 3, "rocketV");
    expect(comboOf(board, { r: 2, c: 2 }, { r: 2, c: 3 }, mulberry32(3))?.fx).toBe("cross");
  });

  it("две горизонтальные ракеты дают три ряда", () => {
    expect(comboOfPair([[2, "rocketH"], [3, "rocketH"]])).toBe("rows3");
  });

  it("две вертикальные ракеты дают три столбца", () => {
    expect(comboOfPair([[2, "rocketV"], [3, "rocketV"]])).toBe("cols3");
  });

  it("две бомбы дают широкий взрыв", () => {
    expect(comboOfPair([[2, "bomb"], [3, "bomb"]])).toBe("blast5");
  });

  it("бомба с ракетой сносит три ряда", () => {
    expect(comboOfPair([[2, "bomb"], [3, "rocketH"]])).toBe("wideLine");
  });

  it("бомба с супер-ракетой даёт широкий взрыв", () => {
    expect(comboOfPair([[2, "bomb"], [3, "super"]])).toBe("blast5");
  });

  it("призма с бомбой зачищает цвет", () => {
    expect(comboOfPair([[2, "bomb"], [3, "prism"]])).toBe("sweep");
  });

  it("призма с ракетой тоже зачищает цвет", () => {
    expect(comboOfPair([[2, "prism"], [3, "rocketV"]])).toBe("sweep");
  });

  it("две призмы чистят поле", () => {
    const board = shapeBoard([]);
    put(board, 2, 2, "prism");
    put(board, 2, 3, "prism");
    const combo = comboOf(board, { r: 2, c: 2 }, { r: 2, c: 3 }, mulberry32(3));
    expect(combo?.fx).toBe("board");
    expect(combo?.cells).toHaveLength(board.rows * board.cols);
  });

  it("две звезды сносят всё поле", () => {
    expect(comboOfPair([[2, "star"], [3, "star"]])).toBe("mega");
  });

  it("звезда с ракетой даёт три ряда, а не всё поле", () => {
    expect(comboOfPair([[2, "star"], [3, "rocketH"]])).toBe("rows3");
  });

  it("звезда с вертикальной ракетой даёт три столбца", () => {
    expect(comboOfPair([[2, "star"], [3, "rocketV"]])).toBe("cols3");
  });

  it("звезда с призмой зачищает два цвета", () => {
    expect(comboOfPair([[2, "star"], [3, "prism"]])).toBe("sweep");
  });

  it("звезда с бомбой — широкий взрыв, но не всё поле", () => {
    const board = boardOf(base(7, 7));
    put(board, 2, 2, "star");
    put(board, 2, 3, "bomb");
    const combo = comboOf(board, { r: 2, c: 2 }, { r: 2, c: 3 }, mulberry32(3));
    expect(combo?.fx).toBe("blast5");
    expect(combo!.cells.length).toBeLessThan(board.rows * board.cols);
  });

  it("пара без спецфишек — не комбо", () => {
    const board = shapeBoard([]);
    expect(comboOf(board, { r: 2, c: 2 }, { r: 2, c: 3 }, mulberry32(3))).toBeNull();
  });

  it("взрыв не задевает камень", () => {
    const board = shapeBoard([]);
    board.cells[2 * board.cols + 2]!.immutable = true;
    const affected = blastOf(board, { r: 2, c: 2 }, "bomb", null, mulberry32(3));
    expect(affected.some((p) => p.r === 2 && p.c === 2)).toBe(false);
    expect(affected.length).toBe(8);
  });
});

describe("ход игрока", () => {
  const level = levelOf(7, 7, {
    id: 1,
    moves: 10,
    kinds: ["apple", "crown", "mirror", "key"],
    objectives: [{ type: "collect", kind: "apple", count: 3 }],
  });

  it("одинаковый сид даёт одинаковое поле", () => {
    const a = createRun(level, { seed: 42 });
    const b = createRun(level, { seed: 42 });
    expect(a.board.cells.map((c) => c?.kind).join("")).toBe(b.board.cells.map((c) => c?.kind).join(""));
  });

  it("стартовое поле без готовых совпадений", () => {
    for (const seed of [7, 8, 9, 10, 55]) expect(findMatches(createRun(level, { seed }).board)).toHaveLength(0);
  });

  it("стартовое поле всегда имеет ход", () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) expect(hint(createRun(level, { seed }))).not.toBeNull();
  });

  it("невалидный своп откатывается и не тратит ход", () => {
    const run = createRun(level, { seed: 11 });
    const before = run.movesLeft;
    const snapshot = run.board.cells.map((c) => c?.kind).join("");
    let rejected = false;
    for (let r = 0; r < run.board.rows && !rejected; r++) {
      for (let c = 0; c + 1 < run.board.cols && !rejected; c++) {
        rejected = !swap(run, { r, c }, { r, c: c + 1 });
      }
    }
    expect(rejected).toBe(true);
    expect(run.movesLeft).toBe(before);
    expect(run.board.cells.map((c) => c?.kind).join("")).toBe(snapshot);
    expect(run.events.some((e) => e.t === "swapBack")).toBe(true);
  });

  it("валидный своп очищает фишки, добавляет очки и тратит ход", () => {
    const run = createRun(level, { seed: 5 });
    const pair = hint(run)!;
    const scoreBefore = run.score;
    expect(swap(run, pair[0], pair[1])).toBe(true);
    expect(run.score).toBeGreaterThan(scoreBefore);
    expect(run.movesLeft).toBe(9);
  });

  it("несмежные клетки не меняются", () => {
    const run = createRun(level, { seed: 6 });
    expect(swap(run, { r: 0, c: 0 }, { r: 0, c: 3 })).toBe(false);
    expect(run.movesLeft).toBe(10);
  });

  it("после хода поле заполнено, события описывают каскад", () => {
    const run = createRun(level, { seed: 3 });
    const pair = hint(run)!;
    swap(run, pair[0], pair[1]);
    for (const cell of run.board.cells) {
      expect(cell).not.toBeNull();
      if (cell && !isFrameless(cell)) expect(cell.kind).not.toBeNull();
    }
    expect(run.events.some((e) => e.t === "fall")).toBe(true);
    expect(run.events.some((e) => e.t === "spawn")).toBe(true);
    expect(run.events.some((e) => e.t === "score")).toBe(true);
  });

  it("иденты фишек переживают падение — сцена анимирует, а не пересоздаёт", () => {
    const run = createRun(level, { seed: 12 });
    const pair = hint(run)!;
    swap(run, pair[0], pair[1]);
    const falls = run.events.filter((e) => e.t === "fall");
    expect(falls.length).toBeGreaterThan(0);
    const fall = falls[0];
    if (fall.t === "fall") {
      const landed = run.board.cells[fall.to.r * run.board.cols + fall.to.c];
      expect(landed?.id).toBe(fall.id);
    }
  });
});

describe("спецфишки на поле", () => {
  const level = levelOf(5, 5, { id: 3, moves: 30, kinds: ["apple", "crown", "mirror", "key"] });

  it("ракета сносит ряд, поле снова заполнено", () => {
    const run = createRun(level, { seed: 14 });
    const row = 2;
    at(run.board, row, 2)!.special = "rocketH";
    useBooster(run, "hammer", { r: row, c: 2 });
    const fire = run.events.find((e) => e.t === "specialFire");
    expect(fire?.t === "specialFire" ? fire.special : null).toBe("rocketH");
    expect(fire?.t === "specialFire" ? fire.affected.length : 0).toBe(level.cols);
    for (let c = 0; c < run.board.cols; c++) expect(at(run.board, row, c)).not.toBeNull();
  });

  it("бомба даёт очков больше, чем одна фишка", () => {
    const run = createRun(level, { seed: 15 });
    const before = run.score;
    at(run.board, 2, 2)!.special = "bomb";
    useBooster(run, "hammer", { r: 2, c: 2 });
    expect(run.score - before).toBeGreaterThan(400);
  });

  it("своп, собравший линию из четырёх, оставляет ракету на поле", () => {
    const run = createRun(level, { seed: 17 });
    run.board = shapeBoard([[2, 0, "w"], [2, 1, "w"], [2, 3, "w"], [1, 2, "w"]]);
    expect(findMatches(run.board)).toHaveLength(0);
    expect(swap(run, { r: 1, c: 2 }, { r: 2, c: 2 })).toBe(true);
    const created = run.events.filter((e) => e.t === "specialCreated");
    expect(created).toHaveLength(1);
    expect(created[0].t === "specialCreated" ? created[0].special : null).toBe("rocketH");
    expect(at(run.board, 2, 2)?.special).toBe("rocketH");
  });

  it("своп, собравший квадрат 2×2, оставляет бомбу", () => {
    const run = createRun(level, { seed: 19 });
    run.board = shapeBoard([[0, 0, "w"], [0, 1, "w"], [1, 1, "w"], [2, 0, "w"]]);
    expect(findMatches(run.board)).toHaveLength(0);
    // (2,0) уезжает в (1,0) и добирает квадрат над (0,0)…(1,1)
    expect(swap(run, { r: 1, c: 0 }, { r: 2, c: 0 })).toBe(true);
    expect(at(run.board, 1, 0)?.special).toBe("bomb");
  });

  it("сверх-ракета сносит ряд и столбец", () => {
    const run = createRun(level, { seed: 20 });
    at(run.board, 2, 2)!.special = "super";
    useBooster(run, "hammer", { r: 2, c: 2 });
    const fire = run.events.find((e) => e.t === "specialFire");
    expect(fire?.t === "specialFire" ? fire.affected.length : 0).toBe(2 * level.cols - 1);
  });

  it("призма, меняемая с фишкой, сносит весь её цвет", () => {
    const prismLevel = levelOf(5, 5, {
      id: 24,
      kinds: ["apple", "crown", "mirror", "key", "potion"],
      objectives: [{ type: "collect", kind: "apple", count: 5 }],
    });
    const run = createRun(prismLevel, { seed: 16 });
    run.board = shapeBoard([[0, 1, "c"]]);
    // Фон «acmkp» с шагом 2 оставляет ровно пять яблок, и призма ставится рядом с одним.
    const apples = run.board.cells.filter((c) => c?.kind === "apple").length;
    expect(apples).toBe(5);
    put(run.board, 0, 1, "prism");
    expect(swap(run, { r: 0, c: 1 }, { r: 0, c: 0 })).toBe(true);
    expect(objectiveProgress(run)[0].done).toBe(apples);
  });
});

describe("блокеры", () => {
  const baseLevel = levelOf(7, 7, { id: 2, kinds: ["apple", "crown", "mirror", "key"] });

  it("лёд теряет слой от молотка, фишка под ним выживает", () => {
    const level: LevelDef = {
      ...baseLevel,
      objectives: [{ type: "blocker", kind: "ice", count: 1 }],
      blockers: [{ kind: "ice", cells: [[6, 0]], layers: 2 }],
    };
    const run = createRun(level, { seed: 21 });
    const cell = at(run.board, 6, 0)!;
    expect(cell.blocker?.kind).toBe("ice");
    useBooster(run, "hammer", { r: 6, c: 0 });
    const after = at(run.board, 6, 0)!;
    expect(after.id).toBe(cell.id);
    expect(after.blocker?.layers).toBe(1);
    expect(objectiveProgress(run)[0].done).toBe(0);
  });

  it("две атаки молотком снимают лёд и засчитывают цель", () => {
    const level: LevelDef = {
      ...baseLevel,
      objectives: [{ type: "blocker", kind: "ice", count: 1 }],
      blockers: [{ kind: "ice", cells: [[6, 0]], layers: 2 }],
    };
    const run = createRun(level, { seed: 22 });
    useBooster(run, "hammer", { r: 6, c: 0 });
    useBooster(run, "hammer", { r: 6, c: 0 });
    expect(at(run.board, 6, 0)?.blocker).toBeNull();
    expect(objectiveProgress(run)[0].done).toBe(1);
  });

  it("фишка подо льдом не входит в совпадение", () => {
    const board = boardOf(paint(base(7, 7), [[3, 1, "a"], [3, 2, "a"], [3, 3, "a"]]));
    board.cells[3 * board.cols + 3]!.blocker = { kind: "ice", layers: 1 };
    expect(findMatches(board)).toHaveLength(0);
  });

  it("лёд замораживает фишку: своп с ней не проходит", () => {
    const level = levelOf(7, 7, {
      kinds: ["apple", "crown", "mirror", "key"],
      objectives: [{ type: "blocker", kind: "ice", count: 1 }],
      blockers: [{ kind: "ice", cells: [[3, 3]], layers: 2 }],
    });
    const run = createRun(level, { seed: 41 });
    const frozen = at(run.board, 3, 3)!;
    expect(isSwappable(frozen)).toBe(false);
    expect(swap(run, { r: 3, c: 2 }, { r: 3, c: 3 })).toBe(false);
    expect(at(run.board, 3, 3)!.id).toBe(frozen.id);
    expect(at(run.board, 3, 2)!.blocker).toBeNull();
  });

  it("совпадение рядом снимает слой льда, не трогая фишку под ним", () => {
    const level = levelOf(7, 7, {
      kinds: ["apple", "crown", "mirror", "key"],
      objectives: [{ type: "blocker", kind: "ice", count: 1 }],
      blockers: [{ kind: "ice", cells: [[3, 3]], layers: 2 }],
    });
    const run = createRun(level, { seed: 42 });
    const under = at(run.board, 3, 3)!.id;
    // Столбец 2 сводится к линии из трёх поворотом (3,1)↔(3,2); средний его
    // клеткой является сосед льда, а сам лёд в линию не входит.
    paintBoard(run.board, [[2, 2, "apple"], [3, 1, "apple"], [3, 2, "crown"], [4, 2, "apple"]]);
    expect(swap(run, { r: 3, c: 1 }, { r: 3, c: 2 })).toBe(true);
    expect(at(run.board, 3, 3)?.blocker?.layers).toBe(1);
    expect(at(run.board, 3, 3)!.id).toBe(under);
    expect(objectiveProgress(run)[0].done).toBe(0);
  });

  it("цепи статичны: держат клетку пустой и делят колонку на отсеки", () => {
    const level: LevelDef = {
      ...baseLevel,
      objectives: [{ type: "blocker", kind: "chains", count: 1 }],
      blockers: [{ kind: "chains", cells: [[3, 3]], layers: 1 }],
    };
    const run = createRun(level, { seed: 23 });
    const cell = at(run.board, 3, 3)!;
    expect(cell.kind).toBeNull();
    expect(isSolid(cell), "любое препятствие — стена для гравитации").toBe(true);
    expect(isSwappable(cell)).toBe(false);
    // Разбиваем фишку под цепями: дыра закрывается спавном нижнего отсека, сама
    // клетка с цепями не уезжает. Гибнут цепи только от взрыва.
    useBooster(run, "hammer", { r: 4, c: 3 });
    expect(at(run.board, 3, 3)!.blocker?.kind, "цепи сползли с клетки").toBe("chains");
    expect(at(run.board, 4, 3)!.kind, "дыра под цепями осталась").not.toBeNull();
    const spawns: number[] = [];
    for (const e of run.events) if (e.t === "spawn" && e.to.c === 3) spawns.push(e.to.r);
    expect(spawns).toContain(4);
  });

  it("ящик не падает: дыра под ним закрывается верхом отсека", () => {
    const level: LevelDef = { ...baseLevel, objectives: [{ type: "blocker", kind: "crate", count: 1 }] };
    const run = createRun(level, { seed: 31 });
    // Ящик на (1,2) — клетка-заглушка, фишки под ним нет вовсе.
    run.board = shapeBoard([[2, 2, "a"], [3, 1, "a"], [3, 2, "c"], [3, 3, "a"], [3, 4, "k"]]);
    const crate = at(run.board, 1, 2)!;
    crate.kind = null;
    crate.special = null;
    crate.blocker = { kind: "crate", layers: 1 };

    expect(swap(run, { r: 2, c: 2 }, { r: 3, c: 2 })).toBe(true);
    expect(clearedPositions(run).has(3 * run.board.cols + 2)).toBe(true);

    // Ящик остаётся на своей строке: колонка ниже него — отдельный отсек, и
    // пустота заполняется новой фишкой на его верхней границе (строка 2).
    expect(at(run.board, 1, 2)!.blocker?.kind, "ящик уехал под гравитацией").toBe("crate");
    expect(at(run.board, 2, 2)!.kind, "клетка под ящиком осталась пустой").not.toBeNull();
    const spawns = run.events.flatMap((e) => (e.t === "spawn" && e.to.c === 2 ? [e.to.r] : []));
    expect(spawns).toContain(2);
    const crossed = run.events.some(
      (e) => e.t === "fall" && e.from.c === 2 && e.to.c === 2 && e.from.r <= 1 && e.to.r >= 2,
    );
    expect(crossed, "фишка провалилась сквозь ящик").toBe(false);
  });

  it("цепы выживают совпадение рядом, но гибнут от взрыва", () => {    const level = levelOf(5, 5, { id: 25, kinds: ["apple", "crown", "mirror", "key"], objectives: [{ type: "blocker", kind: "chains", count: 1 }] });
    const run = createRun(level, { seed: 18 });
    run.board = shapeBoard([[2, 0, "w"], [2, 1, "w"], [2, 3, "w"], [1, 2, "w"]]);
    const chains = at(run.board, 3, 2)!;
    chains.kind = null;
    chains.blocker = { kind: "chains", layers: 1 };
    swap(run, { r: 1, c: 2 }, { r: 2, c: 2 });
    expect(at(run.board, 3, 2)?.blocker?.kind).toBe("chains");
    expect(objectiveProgress(run)[0].done).toBe(0);
    useBooster(run, "hammer", { r: 3, c: 2 });
    expect(objectiveProgress(run)[0].done).toBe(1);
  });

  it("камень не двигается, не совпадает и не бьётся молотком", () => {
    const level: LevelDef = {
      ...baseLevel,
      blockers: [...(baseLevel.blockers ?? []), { kind: "stone", cells: [[3, 3]] }],
    };
    const run = createRun(level, { seed: 8 });
    expect(at(run.board, 3, 3)!.immutable).toBe(true);
    for (let i = 0; i < 12; i++) {
      const pair = hint(run);
      if (!pair) break;
      swap(run, pair[0], pair[1]);
      expect(at(run.board, 3, 3)?.immutable).toBe(true);
    }
    expect(useBooster(run, "hammer", { r: 3, c: 3 })).toBe(false);
  });

  it("ящик теряет слой от совпадения рядом", () => {
    const level = levelOf(5, 5, { id: 31, kinds: ["apple", "crown", "mirror", "key"], objectives: [{ type: "blocker", kind: "crate", count: 1 }] });
    const run = createRun(level, { seed: 19 });
    run.board = shapeBoard([[2, 0, "w"], [2, 1, "w"], [2, 3, "w"], [1, 2, "w"]]);
    const crate = at(run.board, 3, 2)!;
    crate.kind = null;
    crate.blocker = { kind: "crate", layers: 2 };
    swap(run, { r: 1, c: 2 }, { r: 2, c: 2 });
    expect(at(run.board, 3, 2)?.blocker?.layers).toBe(1);
    expect(objectiveProgress(run)[0].done).toBe(0);
  });

  it("ящик открывается двумя ударами", () => {
    const level = levelOf(5, 5, {
      id: 26,
      kinds: ["apple", "crown", "mirror", "key"],
      objectives: [{ type: "blocker", kind: "crate", count: 1 }],
    });
    const run = createRun(level, { seed: 27 });
    const crate = at(run.board, 4, 4)!;
    crate.kind = null;
    crate.blocker = { kind: "crate", layers: 2 };
    useBooster(run, "hammer", { r: 4, c: 4 });
    expect(at(run.board, 4, 4)?.blocker?.layers).toBe(1);
    expect(objectiveProgress(run)[0].done).toBe(0);
    useBooster(run, "hammer", { r: 4, c: 4 });
    expect(at(run.board, 4, 4)?.blocker).toBeNull();
    expect(objectiveProgress(run)[0].done).toBe(1);
  });
});

describe("цели и исход", () => {
  it("победа фиксируется, когда все цели закрыты", () => {
    const level = levelOf(6, 6, {
      id: 4,
      moves: 40,
      kinds: ["apple", "crown", "mirror"],
      objectives: [{ type: "collect", kind: "apple", count: 3 }],
    });
    const run = createRun(level, { seed: 99 });
    let guard = 0;
    while (!objectivesDone(run) && guard++ < 80) {
      const pair = hint(run);
      if (!pair) break;
      swap(run, pair[0], pair[1]);
      if (run.status === "won") break;
    }
    expect(run.status).toBe("won");
    expect(run.stars).toBeGreaterThanOrEqual(1);
    expect(objectiveProgress(run)[0].finished).toBe(true);
  });

  it("поражение при исчерпанных ходах", () => {
    const level = levelOf(7, 7, {
      id: 5,
      moves: 1,
      kinds: ["apple", "crown", "mirror", "key", "potion", "wand"],
      objectives: [{ type: "collect", kind: "apple", count: 500 }],
    });
    const run = createRun(level, { seed: 101 });
    swap(run, ...hint(run)!);
    expect(run.movesLeft).toBe(0);
    expect(run.status).toBe("lost");
    expect(run.stars).toBe(0);
  });

  it("цель по очкам закрывается через score", () => {
    const level = levelOf(7, 7, {
      id: 30,
      moves: 30,
      kinds: ["apple", "crown", "mirror", "key"],
      objectives: [{ type: "score", target: 600 }],
    });
    const run = createRun(level, { seed: 103 });
    let guard = 0;
    while (!objectivesDone(run) && guard++ < 30) {
      const pair = hint(run);
      if (!pair) break;
      swap(run, pair[0], pair[1]);
    }
    expect(run.status).toBe("won");
    expect(objectiveProgress(run)[0].done).toBeGreaterThanOrEqual(600);
  });

  it("после победы ходы больше не принимаются", () => {
    const level = levelOf(6, 6, {
      id: 31,
      moves: 40,
      kinds: ["apple", "crown", "mirror"],
      objectives: [{ type: "collect", kind: "apple", count: 2 }],
    });
    const run = createRun(level, { seed: 107 });
    let guard = 0;
    while (run.status === "playing" && guard++ < 80) {
      const pair = hint(run);
      if (!pair) break;
      swap(run, pair[0], pair[1]);
    }
    expect(run.status).toBe("won");
    const score = run.score;
    expect(swap(run, ...hint(run)!)).toBe(false);
    expect(run.score).toBe(score);
  });

  it("бустер «+5 ходов» не трогает поле", () => {
    const level = levelOf(7, 7, { id: 6, moves: 3, kinds: ["apple", "crown", "mirror", "key"] });
    const run = createRun(level, { seed: 71 });
    const before = run.board.cells.map((c) => c?.id).join(",");
    expect(useBooster(run, "moves", { r: 0, c: 0 })).toBe(true);
    expect(run.movesLeft).toBe(8);
    expect(run.board.cells.map((c) => c?.id).join(",")).toBe(before);
  });

  it("перемешивание оставляет поле играбельным и без готовых линий", () => {
    const level = levelOf(8, 8, { id: 7, kinds: ["apple", "crown", "mirror", "key", "potion"] });
    const run = createRun(level, { seed: 73 });
    useBooster(run, "shuffle", { r: 0, c: 0 });
    expect(hint(run)).not.toBeNull();
    expect(findMatches(run.board)).toHaveLength(0);
  });

  it("своп-бустер меняет клетки местами вне очереди ходов", () => {
    const level = levelOf(7, 7, { id: 32, kinds: ["apple", "crown", "mirror", "key"] });
    const run = createRun(level, { seed: 75 });
    const moves = run.movesLeft;
    expect(useBooster(run, "swap", { r: 0, c: 0 }, { r: 0, c: 1 })).toBe(true);
    expect(run.movesLeft).toBe(moves);
    expect(run.events.some((e) => e.t === "booster" && e.kind === "swap")).toBe(true);
  });

  it("статичный предмет — не фишка: не падает, не свапается, цвета не имеет", () => {
    const level = levelOf(6, 6, {
      id: 8,
      chapter: 1,
      kinds: ["apple", "crown", "mirror", "key"],
      objectives: [{ type: "item", kind: "mushroom", count: 1 }],
      items: [{ kind: "mushroom", cells: [[2, 2]] }],
    });
    const run = createRun(level, { seed: 77 });
    const cell = at(run.board, 2, 2)!;
    expect(cell.item?.kind).toBe("mushroom");
    expect(cell.kind, "под предметом не должно быть фишки").toBeNull();
    expect(isSolid(cell)).toBe(true);
    expect(isSwappable(cell)).toBe(false);
    // Молоток выбивает фишку над грибом: колонка оседает, гриб стоит на месте.
    const id = cell.id;
    expect(useBooster(run, "hammer", { r: 0, c: 2 })).toBe(true);
    expect(at(run.board, 2, 2)!.id, "предмет уехал под гравитацией").toBe(id);
    expect(at(run.board, 2, 2)!.item?.kind).toBe("mushroom");
  });

  it("мёд держит два слоя, фонарь — три, цель засчитывается по разрушенным", () => {
    const level = levelOf(6, 6, {
      id: 8,
      chapter: 2,
      kinds: ["apple", "crown", "mirror", "key"],
      objectives: [{ type: "item", kind: "honey", count: 1 }, { type: "item", kind: "lantern", count: 1 }],
      items: [{ kind: "honey", cells: [[2, 1]] }, { kind: "lantern", cells: [[2, 4]] }],
    });
    const run = createRun(level, { seed: 91 });
    expect(at(run.board, 2, 1)!.item!.layers).toBe(2);
    expect(at(run.board, 2, 4)!.item!.layers).toBe(3);
    expect(useBooster(run, "hammer", { r: 2, c: 1 })).toBe(true);
    expect(at(run.board, 2, 1)!.item!.layers, "первый удар обязан оставить слой").toBe(1);
    expect(objectiveProgress(run)[0].done).toBe(0);
    useBooster(run, "hammer", { r: 2, c: 1 });
    expect(objectiveProgress(run)[0].done).toBe(1);
    expect(at(run.board, 2, 1)!.item).toBeNull();
    expect(isSwappable(at(run.board, 2, 1)!), "освобождённая клетка снова играбельна").toBe(true);
  });

  it("совпадение рядом и взрыв снимают слой предмета", () => {
    const level = levelOf(6, 6, {
      id: 8,
      chapter: 1,
      kinds: ["apple", "crown", "mirror", "key"],
      objectives: [{ type: "item", kind: "honey", count: 2 }],
      items: [{ kind: "honey", cells: [[2, 2], [4, 3]] }],
    });
    const run = createRun(level, { seed: 97 });
    // Три яблока столбцом рядом с горшочком: линия сама по себе, но удар достаёт до мёда.
    paintBoard(run.board, [[3, 1, "apple"], [4, 1, "apple"], [5, 1, "apple"]]);
    put(run.board, 2, 1, "bomb");
    useBooster(run, "hammer", { r: 2, c: 1 });
    expect(at(run.board, 2, 2)!.item!.layers, "бомба рядом обязана бить по предмету").toBe(1);
    expect(at(run.board, 4, 3)!.item, "горизонтальная линия рядом срабатывает так же").toBeDefined();
  });

  it("жёлудь спускают вертикальным свопом и он уходит за нижний край", () => {
    const level = levelOf(6, 5, {
      id: 8,
      chapter: 4,
      kinds: ["apple", "crown", "mirror", "key"],
      objectives: [{ type: "item", kind: "acorn", count: 1 }],
      items: [{ kind: "acorn", cells: [[0, 2]] }],
    });
    const run = createRun(level, { seed: 5 });
    expect(at(run.board, 0, 2)!.item?.kind).toBe("acorn");
    expect(swap(run, { r: 0, c: 2 }, { r: 0, c: 3 }), "доставляемый предмет ходит только по своей шахте").toBe(false);
    expect(at(run.board, 0, 2)!.item?.kind).toBe("acorn");
    expect(useBooster(run, "hammer", { r: 0, c: 2 }), "молоток не убивает то, что надо донести").toBe(false);
    for (let guard = 0; guard < run.board.rows; guard++) {
      const i = run.board.cells.findIndex((cell) => cell?.item?.kind === "acorn");
      if (i < 0) break;
      swap(run, { r: Math.floor(i / run.board.cols), c: 2 }, { r: Math.floor(i / run.board.cols) + 1, c: 2 });
    }
    expect(run.events.some((e) => e.t === "delivery"), "нет события доставки").toBe(true);
    expect(objectiveProgress(run)[0].done).toBe(1);
    expect(run.board.cells.filter((c) => c?.item?.kind === "acorn").length, "цель закрыта — новая шахта пуста").toBe(0);
  });

  it("в шахте не больше одного предмета и не больше остатка цели", () => {
    const level = levelOf(9, 3, {
      id: 8,
      chapter: 5,
      kinds: ["apple", "crown", "mirror", "key"],
      objectives: [{ type: "item", kind: "egg", count: 3 }],
      items: [{ kind: "egg", cells: [[0, 1]] }],
    });
    const run = createRun(level, { seed: 12 });
    expect(run.board.cells.filter((c) => c?.item?.kind === "egg").length).toBe(1);
    expect(at(run.board, 0, 1)!.item?.kind).toBe("egg");
  });

  it("слизь расползается, пока её не вычистили", () => {
    const level = levelOf(7, 7, {
      id: 9,
      chapter: 4,
      kinds: ["apple", "crown", "mirror", "key"],
      objectives: [{ type: "blocker", kind: "slime", count: 40 }],
      blockers: [{ kind: "slime", cells: [[3, 3]], layers: 1 }],
      slime: { perMove: 2 },
    });
    const count = (run: RunState) => run.board.cells.filter((c) => c?.blocker?.kind === "slime").length;
    const run = createRun(level, { seed: 79 });
    expect(count(run)).toBe(1);
    let guard = 0;
    while (run.status === "playing" && count(run) === 1 && guard++ < 20) swap(run, ...hint(run)!);
    expect(count(run)).toBeGreaterThan(1);
  });

  it("каскад множит очки, а не складывает", () => {
    const level = levelOf(6, 6, { id: 33, kinds: ["apple", "crown"] });
    const run = createRun(level, { seed: 81 });
    run.board = boardOf(["aaaaaa", "aaaaac", "aaaaaa", "aaaaac", "aaaaaa", "aaaaac"]);
    swap(run, ...hint(run)!);
    const scores = run.events.filter((e) => e.t === "score").length;
    expect(scores).toBeGreaterThan(6);
    expect(run.cascade).toBeGreaterThan(1);
  });
});

describe("уровни на время", () => {
  it("ходы бесконечны, тик тратит секунды и кончает забег", () => {
    const level = levelOf(7, 7, {
      id: 151,
      moves: 1,
      timeSec: 60,
      kinds: ["apple", "crown", "mirror", "key"],
      objectives: [{ type: "score", target: 999_999 }],
    });
    const run = createRun(level, { seed: 151 });
    expect(run.movesLeft).toBe(Number.POSITIVE_INFINITY);
    expect(run.timeLeftMs).toBe(60_000);
    tickTime(run, 30_000);
    expect(run.status).toBe("playing");
    expect(run.timeLeftMs).toBe(30_000);
    tickTime(run, 30_000);
    expect(run.status).toBe("lost");
    expect(run.lostBy).toBe("time");
    expect(run.stars).toBe(0);
    // Просроченные тики не двигают уже проигранный забег.
    tickTime(run, 5_000);
    expect(run.timeLeftMs).toBe(0);
    expect(run.status).toBe("lost");
  });

  it("докупленное время поднимает проигранный забег", () => {
    const level = levelOf(7, 7, {
      id: 152,
      moves: 1,
      timeSec: 10,
      kinds: ["apple", "crown", "mirror"],
      objectives: [{ type: "score", target: 999_999 }],
    });
    const run = createRun(level, { seed: 152 });
    tickTime(run, 10_000);
    expect(run.status).toBe("lost");
    addTime(run, 30_000);
    expect(run.status).toBe("playing");
    expect(run.lostBy).toBeUndefined();
    expect(run.timeLeftMs).toBe(30_000);
    // Ходы на таких уровнях не докупаются: giveMoves к бесконечности безразличен.
    addTime(run, 0);
    expect(run.timeLeftMs).toBe(30_000);
  });

  it("звёзды: потраченные секунды против порогов 75 % и 50 %", () => {
    const level = levelOf(7, 7, {
      id: 153,
      moves: 1,
      timeSec: 60,
      kinds: ["apple", "crown", "mirror", "key"],
      objectives: [{ type: "score", target: 100 }],
    });
    expect(starThresholds(level)).toEqual([0, 45, 30]);
    // Победа приходит первым свопом (цель — 100 очков, матч даёт не меньше 180);
    // остаток времени подставляем до хода: finalizeStars считает потраченные секунды.
    const winWith = (timeLeftMs: number, stars: number): void => {
      const run = createRun(level, { seed: 153 });
      run.timeLeftMs = timeLeftMs;
      swap(run, ...hint(run)!);
      expect(run.status, `остаток ${timeLeftMs} мс`).toBe("won");
      expect(run.stars).toBe(stars);
    };
    winWith(35_000, 3); // потрачено 25 с ≤ 30
    winWith(20_000, 2); // потрачено 40 с ≤ 45
    winWith(5_000, 1); // потрачено 55 с > 45
  });

  it("все десять уровней «на время» стоят в тропах своих глав", () => {
    const timed = LEVELS.filter((l) => l.timeSec !== undefined);
    expect(timed).toHaveLength(10);
    for (const level of timed) {
      expect(level.objectives.every((o) => o.type === "score"), `уровень ${level.id}: не только очки`).toBe(true);
      const path = levelsOfChapter(level.chapter);
      expect(path.map((l) => l.id)).toContain(level.id);
      expect(level.timeSec).toBeGreaterThan(30);
    }
  });
});

describe("финальный залп", () => {
  /** Победный забег: первый своп берёт цель в 100 очков, победа остаётся открытой. */
  function wonRun(extra: Partial<LevelDef>, seed = 7): RunState {
    const level = levelOf(7, 7, { id: 991, kinds: ["apple", "crown", "mirror", "key"], objectives: [{ type: "score", target: 100 }], ...extra });
    const run = createRun(level, { seed });
    swap(run, ...hint(run)!);
    expect(run.status).toBe("won");
    return run;
  }

  it("остаток ходов расстреливается спецфишками без единого матча", () => {
    const run = wonRun({ moves: 10 });
    expect(run.movesLeft).toBe(9);
    const before = run.score;
    run.events.length = 0;
    const fired = finaleBlast(run);
    expect(fired).toBe(9);
    expect(run.status).toBe("won");
    expect(run.score).toBeGreaterThan(before);
    // Залп — цепной взрыв, а не виток каскада: совпадений он не разрешает.
    expect(run.events.some((e) => e.t === "specialFire")).toBe(true);
    expect(run.events.some((e) => e.t === "combo")).toBe(false);
    // Все поставленные фишки рванули: на поле спецфишек не осталось.
    expect(run.board.cells.some((c) => c?.special)).toBe(false);
    expect(run.finaleDone).toBe(true);
    // Второй залп тот же остаток не тратит.
    expect(finaleBlast(run)).toBe(0);
  });

  it("потолок залпа — пятнадцать фишек, как бы много ходов осталось", () => {
    const run = wonRun({ moves: 40 });
    run.movesLeft = 40;
    expect(finaleBlast(run)).toBe(15);
  });

  it("на уровнях «на время» одна фишка за каждые три остаточные секунды", () => {
    const run = wonRun({ moves: 1, timeSec: 60 });
    run.timeLeftMs = 23_000;
    expect(finaleBlast(run)).toBe(7);
  });

  it("нулевой остаток залпа не даёт", () => {
    const spent = wonRun({ moves: 1 });
    expect(finaleBlast(spent)).toBe(0);
    const late = wonRun({ moves: 1, timeSec: 60 });
    late.timeLeftMs = 2_000;
    expect(finaleBlast(late)).toBe(0);
  });
});

describe("кампейн", () => {
  it("160 уровней собираются без готовых линий и с ходом", () => {
    expect(LEVELS).toHaveLength(160);
    expect(new Set(LEVELS.map((l) => l.id)).size).toBe(LEVELS.length);
    for (const level of LEVELS) {
      const run = createRun(level, { seed: level.id * 7919 });
      expect(run.board.cells).toHaveLength(level.rows * level.cols);
      expect(run.board.cells.filter((c) => !c).length, `уровень ${level.id}: дыры на старте`).toBe(0);
      expect(findMatches(run.board), `уровень ${level.id}: на старте уже есть совпадение`).toHaveLength(0);
      expect(hint(run), `уровень ${level.id}: нет ни одного хода`).not.toBeNull();
    }
  });

  it("координаты всех уровней и ежедневных полей находятся в единой сетке", () => {
    const days = Array.from({ length: 366 }, (_, i) => eventLevel(1_750_000_000_000 + i * 86_400_000));
    for (const level of [...LEVELS, ...days]) {
      expect([level.rows, level.cols]).toEqual([BOARD_ROWS, BOARD_COLS]);
      const occupied = new Set<string>();
      for (const spec of level.blockers ?? []) {
        for (const [r, c] of spec.cells) {
          expect(r, `уровень ${level.id}: строка ${r}`).toBeGreaterThanOrEqual(0);
          expect(r, `уровень ${level.id}: строка ${r}`).toBeLessThan(BOARD_ROWS);
          expect(c, `уровень ${level.id}: столбец ${c}`).toBeGreaterThanOrEqual(0);
          expect(c, `уровень ${level.id}: столбец ${c}`).toBeLessThan(BOARD_COLS);
          const key = `${r}:${c}`;
          expect(occupied.has(key), `уровень ${level.id}: блокеры пересекаются в ${key}`).toBe(false);
          occupied.add(key);
        }
      }
      for (const spec of level.items ?? []) {
        for (const [r, c] of spec.cells) {
          expect(r, `уровень ${level.id}: строка ${r}`).toBeGreaterThanOrEqual(0);
          expect(r, `уровень ${level.id}: строка ${r}`).toBeLessThan(BOARD_ROWS);
          expect(c, `уровень ${level.id}: столбец ${c}`).toBeGreaterThanOrEqual(0);
          expect(c, `уровень ${level.id}: столбец ${c}`).toBeLessThan(BOARD_COLS);
          expect(occupied.has(`${r}:${c}`), `уровень ${level.id}: предмет стоит на блокере ${r}:${c}`).toBe(false);
          occupied.add(`${r}:${c}`);
        }
      }
    }
  });

  it("число блокеров на поле покрывает цель", () => {
    // Замок, лёд и ящик держат по два слоя, но цель считается по разрушенным объектам.
    for (const level of LEVELS) {
      const run = createRun(level, { seed: level.id * 104729 });
      const placed = new Map<string, number>();
      for (const cell of run.board.cells) {
        const kind = cell?.blocker?.kind;
        if (kind) placed.set(kind, (placed.get(kind) ?? 0) + 1);
      }
      for (const o of level.objectives) {
        if (o.type !== "blocker" || o.kind === "slime") continue;
        const available = placed.get(o.kind) ?? 0;
        expect(available, `уровень ${level.id}: блокеров ${o.kind} (${available}) меньше цели ${o.count}`).toBeGreaterThanOrEqual(o.count);
      }
    }
  });

  it("цель по блокерам берётся разбиваемыми клетками", () => {
    // Замороженную фишку не повернуть и не поставить в линию, поэтому слой снимает
    // только соседнее совпадение. Клетка, обставленная такими же блокерами со всех
    // сторон, не разобьётся никогда — значит, цель должна накрываться достижимыми.
    for (const level of LEVELS) {
      const run = createRun(level, { seed: level.id * 7927 });
      const board = run.board;
      const reachable = new Map<string, number>();
      for (let r = 0; r < board.rows; r++) {
        for (let c = 0; c < board.cols; c++) {
          const cell = at(board, r, c);
          const kind = cell?.blocker?.kind;
          if (!kind || kind === "slime") continue;
          const open = [
            [-1, 0],
            [1, 0],
            [0, -1],
            [0, 1],
          ].some(([dr, dc]) => {
            const n = at(board, r + dr, c + dc);
            return !!n && !n.blocker;
          });
          if (open) reachable.set(kind, (reachable.get(kind) ?? 0) + 1);
        }
      }
      for (const o of level.objectives) {
        if (o.type !== "blocker" || o.kind === "slime") continue;
        const can = reachable.get(o.kind) ?? 0;
        expect(can, `уровень ${level.id}: ${o.kind} — разбиваемых ${can}, цель ${o.count}`).toBeGreaterThanOrEqual(o.count);
      }
    }
  });

  it("ни один уровень не превращает поле в непроходимую решётку", () => {
    const ceiling = Math.ceil(BOARD_ROWS * BOARD_COLS * 0.45);
    const crowded: string[] = [];
    for (const level of LEVELS) {
      const run = createRun(level, { seed: level.id * 7927 });
      const frozen = run.board.cells.filter((c) => c && !isSwappable(c)).length;
      if (frozen >= ceiling) crowded.push(`${level.id}: ${frozen}`);
    }
    expect(crowded, `уровни с ≥${ceiling} мёртвыми клетками из ${BOARD_ROWS * BOARD_COLS}: ${crowded.join(", ")}`).toEqual([]);
  });

  it("размер поля, число цветов и ходы согласованы", () => {
    for (const level of LEVELS) {
      expect(level.kinds.length).toBeGreaterThanOrEqual(4);
      // Уровни «на время» живут не ходами, а секундами: бюджет ходов им не нужен.
      if (level.timeSec === undefined) expect(level.moves).toBeGreaterThan(10);
      expect(level.rows).toBe(BOARD_ROWS);
      expect(level.cols).toBe(BOARD_COLS);
      expect(level.objectives.length).toBeGreaterThan(0);
      expect(level.chapter).toBeGreaterThanOrEqual(1);
      expect(level.chapter).toBeLessThanOrEqual(5);
    }
  });

  it("бот доигрывает каждый уровень до конца", () => {
    for (const level of LEVELS) {
      // Уровень «на время» ботом не доигрывается: его бюджет — реальное время,
      // а прогон здесь мгновенный, часы в движке не тикают сами.
      if (level.timeSec !== undefined) continue;
      const run = createRun(level, { seed: level.id * 15485863 });
      let guard = level.moves + 10;
      while (run.status === "playing" && guard-- > 0) {
        const pair = hint(run);
        if (!pair) break;
        swap(run, pair[0], pair[1]);
      }
      expect(run.status !== "playing", `уровень ${level.id} застрял: ${run.status}, ходов ${run.movesLeft}`).toBe(true);
      expect(Number.isFinite(run.score), `уровень ${level.id}: счёт NaN`).toBe(true);
      expect(run.board.cells.filter((c) => !c).length, `уровень ${level.id}: дыры после бота`).toBe(0);
    }
  });

  it("после любого хода на поле есть хотя бы один ход", () => {
    for (const level of LEVELS) {
      const run = createRun(level, { seed: level.id * 2237 });
      let guard = level.moves;
      while (run.status === "playing" && guard-- > 0) {
        const pair = hint(run);
        if (!pair) break;
        swap(run, pair[0], pair[1]);
        if (run.status === "playing") expect(hint(run), `уровень ${level.id}: тупик на ходу ${level.moves - guard}`).not.toBeNull();
      }
    }
  });

  it("цель «собрать» требует цвет, который вообще спавнится", () => {
    for (const level of LEVELS) {
      for (const o of level.objectives) {
        if (o.type !== "collect") continue;
        expect(level.kinds, `уровень ${level.id}: цель по ${o.kind}, а в наборе цветов его нет`).toContain(o.kind);
      }
    }
  });

  it("уровень с доставляемым предметом стартует с грузом в шахте", () => {
    for (const level of LEVELS) {
      const lanes = deliveryLanes(level);
      if (!lanes.length) continue;
      const run = createRun(level, { seed: level.id * 6151 });
      const cols = new Set(lanes.map((l) => l.col));
      const flying = run.board.cells.filter((cell, i) => isDeliveryItem(cell) && cols.has(i % run.board.cols));
      expect(flying.length, `уровень ${level.id}: ни одного предмета на поле`).toBeGreaterThan(0);
    }
  });

  it("шахта доставки не перекрыта вечной клеткой", () => {
    for (const level of LEVELS) {
      for (const lane of deliveryLanes(level)) {
        for (let r = 0; r < level.rows; r++) {
          const blocker = (level.blockers ?? []).find((spec) => spec.cells.some(([br, bc]) => br === r && bc === lane.col));
          const item = (level.items ?? []).find((spec) => spec.cells.some(([ir, ic]) => ir === r && ic === lane.col));
          // Слизь и пузырь снимаются игрой, камень/ящик/цепи и статичный предмет — вечные стены шахты.
          const permanent = blocker && ["stone", "crate", "chains"].includes(blocker.kind) ? blocker.kind : null;
          expect(permanent, `уровень ${level.id}: шахта ${lane.col} забита ${permanent} на строке ${r}`).toBeNull();
          const staticItem = item && !ITEMS[item.kind].delivery ? item.kind : null;
          expect(staticItem, `уровень ${level.id}: в шахте ${lane.col} стоит ${staticItem} на строке ${r}`).toBeNull();
        }
      }
    }
  });

  it("тропа идёт по главам, а не по id: финал главы открывает следующую", () => {
    expect(nextLevelId(47)).toBe(9);
    expect(nextLevelId(54)).toBe(17);
    expect(nextLevelId(61)).toBe(25);
    expect(nextLevelId(68)).toBe(33);
    expect(nextLevelId(75)).toBeNull();
    for (const c of CHAPTERS) {
      const path = levelsOfChapter(c.id);
      // 30 уровней плетения плюс два «на время» (id 151–160), вставленные в середину главы.
      expect(path, `глава ${c.id}`).toHaveLength(32);
      expect(path.every((l) => l.chapter === c.id)).toBe(true);
      // Рукописные — в прежнем порядке: фронт старого сейва оставляет позади ровно пройденные уроки.
      const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, k) => a + k);
      const hand = [...range((c.id - 1) * 8 + 1, c.id * 8), ...range(41 + (c.id - 1) * 7, 40 + c.id * 7)];
      expect(path.filter((l) => l.id < 76).map((l) => l.id), `глава ${c.id}: порядок уроков`).toEqual(hand);
      expect(path[path.length - 1].id, `глава ${c.id}: финал рукописный и последний`).toBe(hand[hand.length - 1]);
    }
    for (let i = 0; i < PROGRESSION.length; i++) {
      expect(nextLevelId(PROGRESSION[i].id)).toBe(PROGRESSION[i + 1]?.id ?? null);
    }
    // Позиции строго растут вдоль тропы независимо от id.
    expect(PROGRESSION.map((l) => progressionIndex(l.id))).toEqual(PROGRESSION.map((_, i) => i));
  });

  it("конвейер вплетён между уроками: без стены, без механик до урока, новинку сразу тренируют", () => {
    const taught = new Set<string>();
    let wall = 0;
    PROGRESSION.forEach((level, i) => {
      if (level.id < 76 || level.timeSec !== undefined) {
        // Уровень «на время» — рукописный, стену конвейера он прерывает, как урок.
        wall = 0;
        if (level.id < 76) {
          const fresh = mechanicsOf(level).filter((m) => !taught.has(m));
          fresh.forEach((m) => taught.add(m));
          for (const m of fresh) {
            const drills = levelsOfChapter(level.chapter).filter((l) => l.id >= 76 && mechanicsOf(l).includes(m));
            if (!drills.length) continue;
            const next = PROGRESSION.slice(i + 1, i + 4).filter((l) => l.id >= 76 && mechanicsOf(l).includes(m));
            expect(next.length, `урок ${level.id} (${m}): в трёх следующих нет тренировки`).toBeGreaterThan(0);
          }
        }
        return;
      }
      wall++;
      expect(wall, `перед уровнем ${level.id} стена конвейера`).toBeLessThanOrEqual(3);
      const unknown = mechanicsOf(level).filter((m) => !taught.has(m));
      expect(unknown, `уровень ${level.id} раньше урока`).toEqual([]);
    });
  });
});

describe("аудит механики", () => {
  const level9 = LEVELS.find((l) => l.id === 9)!;

  function freePair(run: RunState): [Pos, Pos] {
    const b = run.board;
    for (let r = 0; r < b.rows; r++) {
      for (let c = 0; c + 1 < b.cols; c++) {
        const x = b.cells[r * b.cols + c];
        const y = b.cells[r * b.cols + c + 1];
        if (x?.kind && !x.blocker && y?.kind && !y.blocker) return [{ r, c }, { r, c: c + 1 }];
      }
    }
    throw new Error("нет пары");
  }

  it("две супер-ракеты скрещиваются, а не откатывают своп", () => {
    const run = createRun(level9, { seed: 11 });
    const [a, b] = freePair(run);
    put(run.board, a.r, a.c, "super");
    put(run.board, b.r, b.c, "super");
    const zone = comboOf(run.board, a, b, mulberry32(1));
    expect(zone?.fx).toBe("blast5");
    expect(swap(run, a, b)).toBe(true);
    expect(run.events.some((e) => e.t === "swapBack")).toBe(false);
    expect(run.events.filter((e) => e.t === "specialFire")).toHaveLength(2);
  });

  it("каждая пара спецфишек описана в таблице комбо", () => {
    const kinds: SpecialKind[] = ["rocketH", "rocketV", "bomb", "prism", "super", "star"];
    const board = createBoard(levelOf(7, 7), mulberry32(9));
    const missing: string[] = [];
    for (const sa of kinds) {
      for (const sb of kinds) {
        board.cells.forEach((c) => {
          if (c) c.special = null;
        });
        board.cells[3 * board.cols + 3]!.special = sa;
        board.cells[3 * board.cols + 4]!.special = sb;
        if (!comboOf(board, { r: 3, c: 3 }, { r: 3, c: 4 }, mulberry32(4))) missing.push(`${sa}+${sb}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("комбо сносит ровно свою зону, а не два независимых взрыва поверх", () => {
    const run = createRun(level9, { seed: 11 });
    const [a, b] = freePair(run);
    put(run.board, a.r, a.c, "prism");
    put(run.board, b.r, b.c, "bomb");
    const zone = comboOf(run.board, a, b, mulberry32(1))!;
    expect(swap(run, a, b)).toBe(true);
    const fires = run.events.filter((e) => e.t === "specialFire");
    expect(fires).toHaveLength(2);
    for (const f of fires) {
      expect(f.t === "specialFire" ? f.affected.length : -1).toBe(zone.cells.length);
    }
  });

  it("спецфишка растёт там, куда игрок поставил фишку", () => {
    const run = createRun(levelOf(5, 5), { seed: 21 });
    run.board = shapeBoard([[2, 0, "w"], [2, 2, "w"], [2, 3, "w"], [1, 1, "w"]]);
    expect(findMatches(run.board)).toHaveLength(0);
    // w из (1,1) приезжает в (2,1) и достраивает линию из четырёх
    expect(swap(run, { r: 1, c: 1 }, { r: 2, c: 1 })).toBe(true);
    expect(at(run.board, 2, 1)?.special).toBe("rocketH");
  });

  it("звёзды считаются от потраченных ходов, а не от счёта", () => {
    const lvl = levelOf(5, 5, { moves: 10, objectives: [{ type: "collect", kind: "apple", count: 1 }] });
    const run = createRun(lvl, { seed: 1 });
    run.board = shapeBoard([[2, 0, "a"], [2, 1, "a"], [1, 2, "a"]]);
    expect(findMatches(run.board)).toHaveLength(0);
    run.movesLeft = 4; // будто шесть ходов уже потрачено
    expect(swap(run, { r: 1, c: 2 }, { r: 2, c: 2 })).toBe(true);
    expect(run.status).toBe("won");
    expect(run.score).toBeGreaterThan(6);
    expect(run.stars).toBe(2); // 7 из 10: больше порога трёх, но в бюджете двух
  });

  it("взрыв засчитывает в цель и ту фишку, на которой стояла спецфишка", () => {
    const lvl = levelOf(5, 5, { objectives: [{ type: "collect", kind: "apple", count: 40 }] });
    const run = createRun(lvl, { seed: 2 });
    at(run.board, 2, 2)!.kind = "apple";
    put(run.board, 2, 2, "rocketH");
    expect(useBooster(run, "hammer", { r: 2, c: 2 })).toBe(true);
    let apples = 0;
    for (const e of run.events) {
      if (e.t === "clear") for (const c of e.cells) if (c.kind === "apple") apples++;
    }
    expect(apples).toBeGreaterThan(1);
    expect(objectiveProgress(run)[0].done).toBe(apples);
  });

  it("своп-бустер не переносит ящик", () => {
    const run = createRun(LEVELS.find((l) => l.id === 21)!, { seed: 8 });
    const board = run.board;
    let crate: Pos | null = null;
    let tile: Pos | null = null;
    for (let r = 0; r < board.rows && !(crate && tile); r++) {
      for (let c = 0; c < board.cols; c++) {
        const cell = board.cells[r * board.cols + c];
        if (!cell) continue;
        if (cell.blocker?.kind === "crate" && !crate) crate = { r, c };
        else if (!cell.blocker && cell.kind && !tile) tile = { r, c };
      }
    }
    expect(useBooster(run, "swap", crate!, tile!)).toBe(false);
    expect(board.cells[crate!.r * board.cols + crate!.c]?.blocker?.kind).toBe("crate");
  });

  it("своп-бустер скрещивает две спецфишки", () => {
    const run = createRun(levelOf(5, 5), { seed: 3 });
    put(run.board, 2, 2, "bomb");
    put(run.board, 2, 3, "bomb");
    expect(useBooster(run, "swap", { r: 2, c: 2 }, { r: 2, c: 3 })).toBe(true);
    expect(run.events.filter((e) => e.t === "specialFire")).toHaveLength(2);
  });
});

describe("инварианты поля и цепные реакции", () => {
  /** После каждого законченного хода поле должно быть целым: ни дыр, ни дублей. */
  function assertWhole(run: RunState, note: string): void {
    const ids = new Set<number>();
    for (const cell of run.board.cells) {
      expect(cell, `${note}: пустая клетка`).not.toBeNull();
      if (!cell) continue;
      expect(ids.has(cell.id), `${note}: фишка ${cell.id} в двух клетках`).toBe(false);
      ids.add(cell.id);
      if (!isFrameless(cell)) expect(cell.kind, `${note}: клетка без цвета`).not.toBeNull();
    }
  }

  it("один своп сносит обе независимые группы, а не одну из них", () => {
    const run = createRun(levelOf(5, 5), { seed: 4 });
    // a из (2,1) уезжает наверх и достраивает тройку по строке 1,
    // а c из (1,1) приезжает вниз и достраивает тройку по строке 2.
    run.board = shapeBoard([
      [2, 0, "c"], [2, 2, "c"], [2, 3, "m"],
      [1, 0, "a"], [1, 2, "a"], [1, 1, "c"], [1, 3, "k"], [2, 1, "a"],
    ]);
    expect(findMatches(run.board)).toHaveLength(0);
    expect(swap(run, { r: 1, c: 1 }, { r: 2, c: 1 })).toBe(true);
    const cleared = new Set<number>();
    for (const e of run.events) {
      if (e.t !== "clear") continue;
      for (const c of e.cells) cleared.add(c.pos.r * run.board.cols + c.pos.c);
    }
    for (const [r, c] of [[1, 0], [1, 1], [1, 2], [2, 0], [2, 1], [2, 2]]) {
      expect(cleared.has(r * run.board.cols + c), `клетка ${r}:${c} не снесена`).toBe(true);
    }
    assertWhole(run, "после двойного свипа");
  });

  it("спецфишка, попавшая в зону взрыва, детонирует ровно один раз", () => {
    const run = createRun(levelOf(5, 5), { seed: 5 });
    put(run.board, 2, 2, "bomb");
    put(run.board, 3, 2, "bomb");
    expect(useBooster(run, "hammer", { r: 2, c: 2 })).toBe(true);
    const fires = run.events.filter((e) => e.t === "specialFire");
    const key = (p: Pos) => `${p.r}:${p.c}`;
    const counts = new Map<string, number>();
    for (const f of fires) counts.set(key(f.pos), (counts.get(key(f.pos)) ?? 0) + 1);
    expect(counts.get("2:2")).toBe(1);
    expect(counts.get("3:2")).toBe(1);
    assertWhole(run, "после двойной детонации");
  });

  it("перемешка не оставляет готовых линий и тупиков", () => {
    for (const level of LEVELS) {
      const run = createRun(level, { seed: level.id * 977 });
      reshuffle(run);
      expect(findMatches(run.board), `уровень ${level.id}: готовая линия после перемешки`).toHaveLength(0);
      expect(hasPossibleMove(run.board), `уровень ${level.id}: тупик после перемешки`).toBe(true);
    }
  });

  it("клетку занимает один блокер, а не два наложившихся", () => {
    // Клетка-заглушка (камень, ящик, цепи) фишки не несёт: замок, лёд или слизь
    // поверх неё после поломки оставляют дыру, которую нечем заполнить. Раньше
    // такие пересечения в данных молча теряли блокера — последний перезаписывал
    // первый, и уровень 40 держал в углу камень с замком поверх: незыблемая пустота.
    for (const level of LEVELS) {
      const seen = new Map<string, BlockerKind>();
      for (const spec of level.blockers ?? []) {
        for (const [r, c] of spec.cells) {
          const k = `${r},${c}`;
          const prev = seen.get(k);
          expect(prev, `уровень ${level.id}: клетка ${k} занята дважды — ${prev} и ${spec.kind}`).toBeUndefined();
          seen.set(k, spec.kind);
        }
      }
    }
  });

  it("бот не плодит дыр и дублей фишек на длинной дистанции", () => {
    for (const level of LEVELS) {
      const run = createRun(level, { seed: level.id * 31337 });
      let guard = 12;
      while (run.status === "playing" && guard-- > 0) {
        const pair = hint(run);
        if (!pair) break;
        swap(run, pair[0], pair[1]);
        assertWhole(run, `уровень ${level.id}, ход ${12 - guard}`);
      }
    }
  });

  it("глубокие каскады встречаются и каждый виток оставляет поле целым", () => {
    let deepest = 0;
    const broken: string[] = [];
    for (const level of LEVELS) {
      for (const seed of [3, 17]) {
        const run = createRun(level, { seed: level.id * 100 + seed });
        let guard = level.moves;
        while (run.status === "playing" && guard-- > 0) {
          const pair = hint(run);
          if (!pair) break;
          swap(run, pair[0], pair[1]);
          deepest = Math.max(deepest, run.cascade);
          const ids = new Set<number>();
          for (const cell of run.board.cells) {
            if (!cell) broken.push(`уровень ${level.id}: пустая клетка`);
            else if (ids.has(cell.id)) broken.push(`уровень ${level.id}: дубль id ${cell.id}`);
            else ids.add(cell.id);
            if (cell && !isFrameless(cell) && !cell.kind) broken.push(`уровень ${level.id}: клетка без цвета`);
          }
        }
      }
    }
    expect(broken.slice(0, 5)).toEqual([]);
    expect(deepest, "каскады глубже двух не встречаются вовсе — тест каскадов пустой").toBeGreaterThanOrEqual(3);
  });
});

describe("правила L-, T- и крест-комбинаций", () => {
  it("L через своп: супер-ракета встаёт в угол, остальные четыре клетки сносятся", () => {
    const run = createRun(levelOf(5, 5), { seed: 6 });
    // Горизонт (2,0)-(2,1), вертикаль (0,2)-(1,2), угол (2,2); w приезжает из (3,2).
    run.board = shapeBoard([[2, 0, "w"], [2, 1, "w"], [0, 2, "w"], [1, 2, "w"], [3, 2, "w"]]);
    expect(findMatches(run.board)).toHaveLength(0);
    expect(swap(run, { r: 3, c: 2 }, { r: 2, c: 2 })).toBe(true);
    const made = run.events.find((e) => e.t === "specialCreated");
    expect(made && made.t === "specialCreated" && made.special === "super").toBe(true);
    expect(made && made.t === "specialCreated" && made.pos.r === 2 && made.pos.c === 2).toBe(true);
    const cleared = clearedPositions(run);
    for (const [r, c] of [[2, 0], [2, 1], [0, 2], [1, 2]]) {
      expect(cleared.has(r * 5 + c), `клетка L ${r}:${c} осталась на поле`).toBe(true);
    }
    expect(at(run.board, 2, 2)?.special).toBe("super");
  });

  it("T через своп: супер-ракета встаёт в пересечение, лучи сносятся", () => {
    const run = createRun(levelOf(5, 5), { seed: 7 });
    // Horizontal (2,1)-(2,3), vertical (0,2)-(1,2), stem (2,2); w arrives from (3,2).
    run.board = shapeBoard([[2, 1, "w"], [2, 3, "w"], [0, 2, "w"], [1, 2, "w"], [3, 2, "w"]]);
    expect(findMatches(run.board)).toHaveLength(0);
    expect(swap(run, { r: 3, c: 2 }, { r: 2, c: 2 })).toBe(true);
    const made = run.events.find((e) => e.t === "specialCreated");
    expect(made && made.t === "specialCreated" && made.special === "super").toBe(true);
    expect(made && made.t === "specialCreated" && made.pos.r === 2 && made.pos.c === 2).toBe(true);
    const cleared = clearedPositions(run);
    for (const [r, c] of [[2, 1], [2, 3], [0, 2], [1, 2]]) {
      expect(cleared.has(r * 5 + c), `клетка T ${r}:${c} осталась на поле`).toBe(true);
    }
    expect(at(run.board, 2, 2)?.special).toBe("super");
  });

  it("спецфишка внутри L детонирует, а супер-ракета всё равно рождается в углу", () => {
    const run = createRun(levelOf(5, 5), { seed: 8 });
    run.board = shapeBoard([[2, 0, "w"], [2, 1, "w"], [0, 2, "w"], [1, 2, "w"], [3, 2, "w"]]);
    put(run.board, 0, 2, "rocketH");
    expect(swap(run, { r: 3, c: 2 }, { r: 2, c: 2 })).toBe(true);
    const fire = run.events.find((e) => e.t === "specialFire");
    expect(fire && fire.t === "specialFire" && fire.pos.r === 0 && fire.pos.c === 2).toBe(true);
    const made = run.events.find((e) => e.t === "specialCreated");
    expect(made && made.t === "specialCreated" && made.pos.r === 2 && made.pos.c === 2).toBe(true);
    // Ракета сносит свой ряд: клетки горизонтали угла не должны пережить взрыв.
    const cleared = clearedPositions(run);
    expect(cleared.has(0 * 5 + 0), "ряд ракеты не снесён").toBe(true);
    expect(cleared.has(2 * 5 + 2), "угол L не должен сноситься — там рождается супер").toBe(false);
  });

  it("спецфишка, упавшая в новый матч, срабатывает в каскаде, а не в первом витке", () => {
    const run = createRun(levelOf(5, 5), { seed: 9 });
    // Виток 0: вертикаль столбца 2 (строки 2-4) после свова (4,3)↔(4,2).
    // Виток 1: в строку 3 падает ракета (0,2) и достраивает горизонт (3,1)-(3,3).
    run.board = shapeBoard([
      [0, 2, "w"], [1, 2, "w"],
      [3, 1, "w"], [3, 3, "w"],
      [3, 2, "c"],
    ]);
    put(run.board, 0, 2, "rocketH");
    expect(findMatches(run.board)).toHaveLength(0);
    expect(swap(run, { r: 4, c: 3 }, { r: 4, c: 2 })).toBe(true);
    const fire = run.events.find((e) => e.t === "specialFire");
    expect(fire, "ракета не сработала").toBeTruthy();
    expect(fire && fire.t === "specialFire" && fire.pos.r === 3 && fire.pos.c === 2).toBe(true);
    expect(fire && fire.t === "specialFire" && fire.cascade >= 1).toBe(true);
  });
});

describe("все ориентации L, T и креста: судьба передвинутой фишки", () => {
  interface Variant {
    name: string;
    /** Клетки фигуры до свова; передвинутая фишка приезжает в `to`. */
    paint: [number, number, string][];
    from: [number, number];
    to: [number, number];
    /** Все клетки фигуры после свова. */
    shape: [number, number][];
    special: SpecialKind | null;
  }

  const VARIANTS: Variant[] = [
    { name: "L угол, руки вправо и вверх", paint: [[3, 2, "w"], [2, 3, "w"], [2, 4, "w"], [1, 2, "w"], [0, 2, "w"]], from: [3, 2], to: [2, 2], shape: [[2, 2], [2, 3], [2, 4], [1, 2], [0, 2]], special: "super" },
    { name: "L угол, руки влево и вверх", paint: [[3, 2, "w"], [2, 1, "w"], [2, 0, "w"], [1, 2, "w"], [0, 2, "w"]], from: [3, 2], to: [2, 2], shape: [[2, 2], [2, 1], [2, 0], [1, 2], [0, 2]], special: "super" },
    { name: "L угол, руки вправо и вниз", paint: [[1, 2, "w"], [3, 2, "w"], [4, 2, "w"], [2, 3, "w"], [2, 4, "w"]], from: [1, 2], to: [2, 2], shape: [[2, 2], [3, 2], [4, 2], [2, 3], [2, 4]], special: "super" },
    { name: "L угол, руки влево и вниз", paint: [[1, 2, "w"], [3, 2, "w"], [4, 2, "w"], [2, 1, "w"], [2, 0, "w"]], from: [1, 2], to: [2, 2], shape: [[2, 2], [3, 2], [4, 2], [2, 1], [2, 0]], special: "super" },
    { name: "T переводом вверх (⊤)", paint: [[3, 2, "w"], [2, 1, "w"], [2, 3, "w"], [0, 2, "w"], [1, 2, "w"]], from: [3, 2], to: [2, 2], shape: [[2, 1], [2, 2], [2, 3], [0, 2], [1, 2]], special: "super" },
    { name: "T перевёрнутая (⊥)", paint: [[1, 2, "w"], [2, 1, "w"], [2, 3, "w"], [3, 2, "w"], [4, 2, "w"]], from: [1, 2], to: [2, 2], shape: [[2, 1], [2, 2], [2, 3], [3, 2], [4, 2]], special: "super" },
    { name: "T стволом влево (⊢)", paint: [[1, 3, "w"], [0, 2, "w"], [2, 2, "w"], [1, 0, "w"], [1, 1, "w"]], from: [1, 3], to: [1, 2], shape: [[0, 2], [1, 2], [2, 2], [1, 0], [1, 1]], special: "super" },
    { name: "T стволом вправо (⊣)", paint: [[1, 1, "w"], [0, 2, "w"], [2, 2, "w"], [1, 3, "w"], [1, 4, "w"]], from: [1, 1], to: [1, 2], shape: [[0, 2], [1, 2], [2, 2], [1, 3], [1, 4]], special: "super" },
    { name: "крест", paint: [[2, 1, "w"], [2, 3, "w"], [2, 4, "w"], [1, 2, "w"], [3, 2, "w"], [4, 2, "w"]], from: [2, 1], to: [2, 2], shape: [[2, 2], [2, 3], [2, 4], [1, 2], [3, 2], [4, 2]], special: "super" },
    { name: "простая линия трёх: передвинутая фишка сгорает", paint: [[3, 2, "w"], [2, 1, "w"], [2, 3, "w"]], from: [3, 2], to: [2, 2], shape: [[2, 1], [2, 2], [2, 3]], special: null },
    { name: "линия четырёх: ракета в клетке руки", paint: [[3, 2, "w"], [2, 0, "w"], [2, 1, "w"], [2, 3, "w"]], from: [3, 2], to: [2, 2], shape: [[2, 0], [2, 1], [2, 2], [2, 3]], special: "rocketH" },
    { name: "линия пяти: призма в клетке руки", paint: [[3, 2, "w"], [2, 0, "w"], [2, 1, "w"], [2, 3, "w"], [2, 4, "w"]], from: [3, 2], to: [2, 2], shape: [[2, 0], [2, 1], [2, 2], [2, 3], [2, 4]], special: "prism" },
  ];

  for (const v of VARIANTS) {
    it(`${v.name}`, () => {
      const run = createRun(levelOf(5, 5), { seed: 21 });
      run.board = shapeBoard(v.paint);
      expect(findMatches(run.board)).toHaveLength(0);
      const from = { r: v.from[0], c: v.from[1] };
      const to = { r: v.to[0], c: v.to[1] };
      const movedId = at(run.board, from.r, from.c)!.id;
      expect(swap(run, from, to)).toBe(true);

      const made = run.events.filter((e) => e.t === "specialCreated");
      if (v.special) {
        expect(made, "спецфишка не родилась").toHaveLength(1);
        const e = made[0];
        expect(e && e.t === "specialCreated" && e.special === v.special).toBe(true);
        expect(e && e.t === "specialCreated" && e.pos.r === to.r && e.pos.c === to.c).toBe(true);
        // Рука игрока вырастает в спецфишку под своим id и выживает: гравитация
        // могла утащить её вниз, но обычным тайлом она остаться не должна.
        const survivor = run.board.cells.find((c) => c?.id === movedId);
        expect(survivor, "передвинутая фишка не выжила как спецфишка").toBeTruthy();
        expect(survivor?.special).toBe(v.special);
      } else {
        expect(made, "спецфишка не обязана рождаться в простой линии").toHaveLength(0);
        // Передвинутая фишка того же цвета обязана сгореть вместе с линией.
        expect(run.board.cells.some((c) => c?.id === movedId), "передвинутая фишка осталась на поле").toBe(false);
      }

      const cleared = clearedPositions(run);
      for (const [r, c] of v.shape) {
        const k = r * 5 + c;
        if (v.special && r === to.r && c === to.c) {
          expect(cleared.has(k), "якорь не должен сноситься").toBe(false);
        } else {
          expect(cleared.has(k), `клетка ${v.name} ${r}:${c} осталась на поле`).toBe(true);
        }
      }
    });
  }
});

describe("свап спецфишки с обычной фишкой запускает её", () => {
  /** Пара соседних клеток, свап которой не даёт совпадения по цвету. */
  function cleanPair(): { run: RunState; a: Pos; b: Pos } {
    const run = createRun(levelOf(6, 6), { seed: 7 });
    const board = run.board;
    for (let r = 0; r < board.rows; r++) {
      for (let c = 0; c + 1 < board.cols; c++) {
        const ia = r * board.cols + c;
        const ib = r * board.cols + c + 1;
        const ca = board.cells[ia]!;
        const cb = board.cells[ib]!;
        board.cells[ia] = cb;
        board.cells[ib] = ca;
        const clean = findMatches(board).length === 0;
        board.cells[ia] = ca;
        board.cells[ib] = cb;
        if (clean) return { run, a: { r, c }, b: { r, c: c + 1 } };
      }
    }
    throw new Error("нет пары без совпадения");
  }

  const fireOf = (run: RunState) => run.events.find((e) => e.t === "specialFire");

  it("горизонтальная ракета сносит ряд своей новой клетки", () => {
    const { run, a, b } = cleanPair();
    put(run.board, a.r, a.c, "rocketH");
    expect(swap(run, a, b)).toBe(true);
    const fire = fireOf(run);
    expect(fire && fire.t === "specialFire" && fire.special).toBe("rocketH");
    expect(fire && fire.t === "specialFire" && fire.pos.r === b.r && fire.pos.c === b.c).toBe(true);
    expect(fire && fire.t === "specialFire" && fire.affected.every((p) => p.r === b.r)).toBe(true);
    expect(fire && fire.t === "specialFire" && fire.affected.length).toBe(run.board.cols);
  });

  it("вертикальная ракета сносит столбец своей новой клетки", () => {
    const { run, a, b } = cleanPair();
    put(run.board, a.r, a.c, "rocketV");
    expect(swap(run, a, b)).toBe(true);
    const fire = fireOf(run);
    expect(fire && fire.t === "specialFire" && fire.special).toBe("rocketV");
    expect(fire && fire.t === "specialFire" && fire.affected.every((p) => p.c === b.c)).toBe(true);
    expect(fire && fire.t === "specialFire" && fire.affected.length).toBe(run.board.rows);
  });

  it("бомба сносит квадрат 3x3 вокруг новой клетки", () => {
    const { run, a, b } = cleanPair();
    put(run.board, a.r, a.c, "bomb");
    expect(swap(run, a, b)).toBe(true);
    const fire = fireOf(run);
    expect(fire && fire.t === "specialFire" && fire.special).toBe("bomb");
    const board = run.board;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const r = b.r + dr;
        const c = b.c + dc;
        if (r < 0 || c < 0 || r >= board.rows || c >= board.cols) continue;
        expect(fire && fire.t === "specialFire" && fire.affected.some((p) => p.r === r && p.c === c)).toBe(true);
      }
    }
  });

  it("супер-ракета сносит ряд и столбец новой клетки", () => {
    const { run, a, b } = cleanPair();
    put(run.board, a.r, a.c, "super");
    expect(swap(run, a, b)).toBe(true);
    const fire = fireOf(run);
    expect(fire && fire.t === "specialFire" && fire.special).toBe("super");
    const board = run.board;
    for (let c = 0; c < board.cols; c++) {
      expect(fire && fire.t === "specialFire" && fire.affected.some((p) => p.r === b.r && p.c === c)).toBe(true);
    }
    for (let r = 0; r < board.rows; r++) {
      expect(fire && fire.t === "specialFire" && fire.affected.some((p) => p.r === r && p.c === b.c)).toBe(true);
    }
  });

  it("бустер переноса тоже запускает спецфишку", () => {
    const { run, a, b } = cleanPair();
    put(run.board, a.r, a.c, "rocketV");
    expect(useBooster(run, "swap", a, b)).toBe(true);
    const fire = fireOf(run);
    expect(fire && fire.t === "specialFire" && fire.special).toBe("rocketV");
    expect(fire && fire.t === "specialFire" && fire.pos.r === b.r && fire.pos.c === b.c).toBe(true);
    expect(fire && fire.t === "specialFire" && fire.affected.every((p) => p.c === b.c)).toBe(true);
  });

  it("две обычные фишки без совпадения по-прежнему откатываются", () => {
    const { run, a, b } = cleanPair();
    expect(swap(run, a, b)).toBe(false);
    expect(run.events.some((e) => e.t === "swapBack")).toBe(true);
  });
});

describe("аудит поля: размеры, якоря, 5+", () => {
  function assertIntact(run: RunState, note: string): void {
    const b = run.board;
    expect(b.rows, `${note}: rows`).toBe(run.level.rows);
    expect(b.cols, `${note}: cols`).toBe(run.level.cols);
    const ids = new Set<number>();
    for (let i = 0; i < b.cells.length; i++) {
      const cell = b.cells[i];
      expect(cell, `${note}: дыра в клетке ${i}`).not.toBeNull();
      if (!cell) continue;
      expect(ids.has(cell.id), `${note}: фишка ${cell.id} в двух клетках`).toBe(false);
      ids.add(cell.id);
      if (!isFrameless(cell)) expect(cell.kind, `${note}: клетка ${i} без цвета`).not.toBeNull();
    }
  }

  it("полная линия шести: виток сносит все клетки, кроме якоря-призмы", () => {
    const run = createRun(levelOf(7, 7), { seed: 31 });
    // Ряд шести готов на поле заранее; своп добирает тройку «c» — на витке
    // срабатывают обе группы, большая обязана отдать призму в свою клетку.
    run.board = boardOf(
      paint(base(7, 7), [
        [4, 0, "w"], [4, 1, "w"], [4, 2, "w"], [4, 3, "w"], [4, 4, "w"], [4, 5, "w"],
        [5, 1, "c"], [5, 2, "m"], [5, 3, "c"], [6, 2, "c"],
      ]),
    );
    expect(findMatches(run.board).some((g) => g.cells.length === 6)).toBe(true);
    expect(swap(run, { r: 6, c: 2 }, { r: 5, c: 2 })).toBe(true);
    const made = run.events.filter((e) => e.t === "specialCreated");
    expect(made).toHaveLength(1);
    expect(made[0].t === "specialCreated" && made[0].special).toBe("prism");
    const anchor = made[0].t === "specialCreated" ? made[0].pos : null;
    // Якорь — клетка самой линии: при равных расстояниях берётся первая из двух
    // центральных, важна принадлежность группе, а не выбор чётности.
    expect(anchor).not.toBeNull();
    expect(anchor!.r).toBe(4);
    expect(anchor!.c).toBeGreaterThanOrEqual(0);
    expect(anchor!.c).toBeLessThan(6);
    const cleared = clearedPositions(run);
    for (let c = 0; c < 6; c++) {
      if (anchor && anchor.r === 4 && anchor.c === c) continue;
      expect(cleared.has(4 * 7 + c), `клетка 4:${c} не снесена`).toBe(true);
    }
    assertIntact(run, "после линии шести");
  });

  it("полная линия десяти на 10×10: призма внутри строки, девять клеток снесены", () => {
    const run = createRun(levelOf(10, 10), { seed: 32 });
    const cells: [number, number, string][] = [];
    for (let c = 0; c < 10; c++) cells.push([4, c, "w"]);
    cells.push([5, 1, "c"], [5, 2, "m"], [5, 3, "c"], [6, 2, "c"]);
    run.board = boardOf(paint(base(10, 10), cells));
    const groups = findMatches(run.board);
    expect(groups.some((g) => g.cells.length === 10)).toBe(true);
    expect(swap(run, { r: 6, c: 2 }, { r: 5, c: 2 })).toBe(true);
    const made = run.events.filter((e) => e.t === "specialCreated");
    expect(made).toHaveLength(1);
    const e = made[0];
    expect(e && e.t === "specialCreated" && e.special).toBe("prism");
    // Якорь — клетка самой линии (округлённое средоточие), не соседняя строка.
    expect(e && e.t === "specialCreated" && e.pos.r).toBe(4);
    expect(e && e.t === "specialCreated" && e.pos.c >= 0 && e.pos.c < 10).toBe(true);
    const anchorKey = e && e.t === "specialCreated" ? e.pos.r * 10 + e.pos.c : -1;
    const cleared = clearedPositions(run);
    for (let c = 0; c < 10; c++) {
      if (4 * 10 + c === anchorKey) {
        expect(cleared.has(anchorKey), "якорь не должен сноситься").toBe(false);
        continue;
      }
      expect(cleared.has(4 * 10 + c), `клетка 4:${c} не снесена`).toBe(true);
    }
    assertIntact(run, "после линии десяти");
  });

  it("пересекающиеся 5+5: одна группа, один спец, ни одной клетки дважды", () => {
    const run = createRun(levelOf(7, 7), { seed: 33 });
    run.board = boardOf(
      paint(base(7, 7), [
        [1, 3, "w"], [2, 3, "w"], [3, 1, "w"], [3, 2, "w"], [3, 4, "w"], [3, 5, "w"], [4, 3, "w"],
      ]),
    );
    expect(findMatches(run.board)).toHaveLength(0);
    expect(swap(run, { r: 4, c: 3 }, { r: 3, c: 3 })).toBe(true);
    const made = run.events.filter((e) => e.t === "specialCreated");
    expect(made, "спецфишка должна быть одна").toHaveLength(1);
    expect(made[0].t === "specialCreated" && made[0].special).toBe("prism");
    const cleared = clearedPositions(run);
    for (const [r, c] of [[1, 3], [2, 3], [3, 1], [3, 2], [3, 4], [3, 5]]) {
      expect(cleared.has(r * 7 + c), `луч ${r}:${c} не снесён`).toBe(true);
    }
    expect(cleared.has(3 * 7 + 3), "пересечение-якорь не сносится").toBe(false);
    assertIntact(run, "после креста 5+5");
  });

  it("два независимых матча одного хода рождают две спецфишки в своих якорях", () => {
    const run = createRun(levelOf(5, 5), { seed: 34 });
    run.board = shapeBoard([
      [2, 0, "w"], [2, 1, "w"], [2, 3, "w"], [2, 2, "c"],
      [3, 0, "c"], [3, 1, "c"], [3, 3, "c"], [3, 2, "w"],
    ]);
    expect(findMatches(run.board)).toHaveLength(0);
    expect(swap(run, { r: 2, c: 2 }, { r: 3, c: 2 })).toBe(true);
    const made = run.events.filter((e) => e.t === "specialCreated");
    expect(made).toHaveLength(2);
    expect(at(run.board, 2, 2)?.special).toBe("rocketH");
    expect(at(run.board, 3, 2)?.special).toBe("rocketH");
    assertIntact(run, "после двух групп");
  });

  it("якорь любой формы лежит в клетках группы", () => {
    const boards = [
      // Блок 3×3: якорь — пересечение, но обязан остаться внутри блока.
      boardOf(paint(base(5, 5), [[1, 1, "c"], [1, 2, "c"], [1, 3, "c"], [2, 1, "c"], [2, 2, "c"], [2, 3, "c"], [3, 1, "c"], [3, 2, "c"], [3, 3, "c"]])),
      // Змейка из квадратов 2×2: форма без пересечения, якорь — из округлённого центра.
      boardOf(paint(base(5, 5), [[0, 0, "c"], [0, 1, "c"], [1, 0, "c"], [1, 1, "c"], [1, 1, "c"], [1, 2, "c"], [2, 1, "c"], [2, 2, "c"], [2, 2, "c"], [2, 3, "c"], [3, 2, "c"], [3, 3, "c"]])),
      // L из пяти: горизонталь и вертикаль через угол.
      boardOf(paint(base(5, 5), [[0, 0, "c"], [0, 1, "c"], [0, 2, "c"], [1, 2, "c"], [2, 2, "c"]])),
      // Линия шести: якорь — средоточие внутри линии.
      boardOf(paint(base(7, 7), [[3, 0, "c"], [3, 1, "c"], [3, 2, "c"], [3, 3, "c"], [3, 4, "c"], [3, 5, "c"]])),
    ];
    for (const board of boards) {
      for (const g of findMatches(board)) {
        if (!shapeForGroup(g)) continue;
        const a = specialAnchor(g, null);
        expect(g.cells.some((p) => p.r === a.r && p.c === a.c), `якорь ${a.r}:${a.c} вне группы`).toBe(true);
      }
    }
  });

  it("переход между уровнями сохраняет сетку 7×9", () => {
    const first = LEVELS.find((l) => l.id === 2)!;
    const later = LEVELS.find((l) => l.id === 24)!;
    expect([first.rows, first.cols]).toEqual([BOARD_ROWS, BOARD_COLS]);
    expect([later.rows, later.cols]).toEqual([BOARD_ROWS, BOARD_COLS]);
    for (const level of [first, later, first]) {
      const run = createRun(level, { seed: 777 });
      expect(run.board.rows).toBe(level.rows);
      expect(run.board.cols).toBe(level.cols);
      assertIntact(run, `старт уровня ${level.id}`);
      let guard = 6;
      while (run.status === "playing" && guard-- > 0) {
        const pair = hint(run);
        if (!pair) break;
        swap(run, pair[0], pair[1]);
        assertIntact(run, `уровень ${level.id}, ход ${6 - guard}`);
      }
    }
  });

  it("каскады на 7×9 не плодят дыр и дублей", () => {
    const level = LEVELS.find((l) => l.id === 24)!;
    let sawCascade = 0;
    for (const seed of [41, 42, 43]) {
      const run = createRun(level, { seed });
      let guard = level.moves;
      while (run.status === "playing" && guard-- > 0) {
        const pair = hint(run);
        if (!pair) break;
        swap(run, pair[0], pair[1]);
        if (run.cascade >= 3) sawCascade++;
        assertIntact(run, `уровень 24, seed ${seed}, ход ${level.moves - guard}`);
      }
    }
    expect(sawCascade, "на 7×9 ни разу не случилось каскада глубже двух").toBeGreaterThan(0);
  });
});

describe("объединение совпадений: короткий хвост не матч", () => {
  /**
   * «Вертикаль 2» считается с общей клеткой пересечения: угол + одна фишка
   * ниже — не матч, даже если угол уже входит в горизонтальную тройку.
   * Фигуры красим rose/wand: фон base() берёт только a,c,m,k,p, так что
   * ничего лишнего к форме не приклеивается.
   */
  function matchedKeys(board: Board): Set<number> {
    const out = new Set<number>();
    for (const g of findMatches(board)) for (const p of g.cells) out.add(p.r * board.cols + p.c);
    return out;
  }
  const keys = (cells: [number, number][]) => new Set(cells.map(([r, c]) => r * 5 + c));

  it("A: горизонталь 3 + вертикаль 2 → сгорают только 3 фишки", () => {
    const b = shapeBoard([
      [2, 1, "r"], [2, 2, "r"], [2, 3, "r"], // горизонталь
      [3, 1, "r"], // вертикаль через угол: всего 2 фишки
    ]);
    expect(matchedKeys(b)).toEqual(keys([[2, 1], [2, 2], [2, 3]]));
  });

  it("B: горизонталь 2 + вертикаль 3 → сгорают только 3 фишки", () => {
    const b = shapeBoard([
      [0, 2, "r"], [1, 2, "r"], [2, 2, "r"], // вертикаль
      [1, 3, "r"], // горизонталь через угол: всего 2 фишки
    ]);
    expect(matchedKeys(b)).toEqual(keys([[0, 2], [1, 2], [2, 2]]));
  });

  it("C: горизонталь 3 + вертикаль 3 с пересечением → 5 уникальных фишек", () => {
    const b = shapeBoard([
      [2, 1, "r"], [2, 2, "r"], [2, 3, "r"],
      [0, 2, "r"], [1, 2, "r"],
    ]);
    const m = matchedKeys(b);
    expect(m).toEqual(keys([[2, 1], [2, 2], [2, 3], [0, 2], [1, 2]]));
    expect(m.size).toBe(5);
  });

  it("D: горизонталь 4 + вертикаль 2 → сгорают только 4 фишки", () => {
    const b = shapeBoard([
      [2, 0, "r"], [2, 1, "r"], [2, 2, "r"], [2, 3, "r"],
      [3, 0, "r"],
    ]);
    expect(matchedKeys(b)).toEqual(keys([[2, 0], [2, 1], [2, 2], [2, 3]]));
  });

  it("E: горизонталь 2 + вертикаль 4 → сгорают только 4 фишки", () => {
    const b = shapeBoard([
      [0, 1, "r"], [1, 1, "r"], [2, 1, "r"], [3, 1, "r"],
      [0, 2, "r"],
    ]);
    expect(matchedKeys(b)).toEqual(keys([[0, 1], [1, 1], [2, 1], [3, 1]]));
  });

  it("F: горизонталь 2 + вертикаль 2 → матча нет", () => {
    const b = shapeBoard([
      [1, 1, "r"], [1, 2, "r"],
      [2, 1, "r"],
    ]);
    expect(findMatches(b)).toHaveLength(0);
  });

  it("G: две линии ≥3 с двумя пересечениями → одно объединение без дублей", () => {
    const b = shapeBoard([
      [2, 0, "r"], [2, 1, "r"], [2, 2, "r"], [2, 3, "r"], // H4
      [0, 2, "r"], [1, 2, "r"], // V3 через (2,2)
      [0, 3, "r"], [1, 3, "r"], // V3 через (2,3)
    ]);
    const groups = findMatches(b);
    const m = matchedKeys(b);
    expect(m).toEqual(keys([[2, 0], [2, 1], [2, 2], [2, 3], [0, 2], [1, 2], [0, 3], [1, 3]]));
    expect(m.size).toBe(8);
    // Клеток в группах не больше уникального множества: дублей нет.
    expect(groups.reduce((n, g) => n + g.cells.length, 0)).toBe(8);
  });

  it("H: две независимые тройки рядом обнаруживаются обе", () => {
    const b = shapeBoard([
      [1, 0, "r"], [1, 1, "r"], [1, 2, "r"],
      [3, 0, "w"], [3, 1, "w"], [3, 2, "w"],
    ]);
    const groups = findMatches(b);
    expect(groups).toHaveLength(2);
    expect(groups.reduce((n, g) => n + g.cells.length, 0)).toBe(6);
  });

  it("A-end-to-end: своп, собравший H3 с хвостом V2, сносит ровно 3 фишки", () => {
    const run = createRun(levelOf(5, 5), { seed: 3 });
    // Детерминированное поле: фон + форма, где угол ещё не на месте.
    const rows = paint(base(5, 5), [
      [2, 2, "r"], [2, 3, "r"], [3, 1, "r"], // пара и хвост ждут угол
      [1, 1, "r"], // эта фишка поедает на место угла свопом
      [2, 1, "m"],
    ]);
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        const cell = run.board.cells[r * 5 + c]!;
        cell.kind = LETTER[rows[r][c]];
        cell.special = null;
        cell.blocker = null;
      }
    }
    swap(run, { r: 1, c: 1 }, { r: 2, c: 1 });
    expect(clearedPositions(run)).toEqual(keys([[2, 1], [2, 2], [2, 3]]));
  });
});

describe("заклятая свеча", () => {
  /**
   * Поле со свечой на предсказуемом фоне: (1,2)↔(2,2) собирает линию четырёх,
   * остальное пусто и без совпадений. Цели заведомо недостижимы, чтобы поражение
   * наступало от фитиля, а не от пустого бюджета.
   */
  function candleRun(cells: [number, number][], timer: number, opts: { moves?: number; target?: number } = {}): RunState {
    const run = createRun(
      levelOf(5, 5, { moves: opts.moves ?? 10, objectives: [{ type: "score", target: opts.target ?? 1e9 }] }),
      { seed: 3 },
    );
    run.board = boardOf(paint(base(5, 5), [[2, 0, "w"], [2, 1, "w"], [2, 3, "w"], [1, 2, "w"]]));
    for (const [r, c] of cells) {
      const cell = run.board.cells[r * run.board.cols + c]!;
      cell.kind = null;
      cell.special = null;
      cell.blocker = { kind: "candle", layers: 1, timer };
    }
    return run;
  }

  const wick = (run: RunState, r: number, c: number) => at(run.board, r, c)?.blocker?.timer;
  const ticks = (run: RunState) => run.events.filter((e) => e.t === "candleTick").length;

  it("свеча держит клетку без фишки и считается плотной", () => {
    const run = candleRun([[0, 4]], 6);
    const cell = at(run.board, 0, 4)!;
    expect(cell.kind).toBeNull();
    expect(isSolid(cell)).toBe(true);
  });

  it("откатанный своп фитиль не тратит", () => {
    const run = candleRun([[0, 4]], 6);
    expect(swap(run, { r: 0, c: 0 }, { r: 0, c: 1 })).toBe(false);
    expect(ticks(run)).toBe(0);
    expect(wick(run, 0, 4)).toBe(6);
  });

  it("засчитанный ход снимает с фитиля ровно единицу", () => {
    const run = candleRun([[0, 4]], 6);
    expect(swap(run, { r: 1, c: 2 }, { r: 2, c: 2 })).toBe(true);
    expect(ticks(run)).toBe(1);
    expect(wick(run, 0, 4)).toBe(5);
  });

  it("совпадение рядом гасит свечу и освобождает клетку", () => {
    const run = candleRun([[2, 4]], 9);
    expect(swap(run, { r: 1, c: 2 }, { r: 2, c: 2 })).toBe(true);
    const hit = run.events.find((e) => e.t === "blocker" && e.kind === "candle");
    expect(hit && hit.t === "blocker" ? hit.destroyed : null).toBe(true);
    expect(at(run.board, 2, 4)?.blocker).toBeNull();
    expect(wick(run, 2, 4)).toBeUndefined();
  });

  it("молоток гасит свечу, не сжигая чужой ход", () => {
    const run = candleRun([[0, 4]], 6);
    expect(useBooster(run, "hammer", { r: 0, c: 4 })).toBe(true);
    expect(run.movesLeft).toBe(10);
    expect(ticks(run)).toBe(0);
    expect(at(run.board, 0, 4)?.blocker).toBeNull();
  });

  it("сгоревшая свеча роняет забег раньше пустого бюджета", () => {
    const run = candleRun([[0, 4]], 1);
    expect(swap(run, { r: 1, c: 2 }, { r: 2, c: 2 })).toBe(true);
    expect(run.status).toBe("lost");
    expect(run.lostBy).toBe("candle");
    expect(run.movesLeft).toBe(9);
    expect(run.events.some((e) => e.t === "lose" && e.reason === "candle")).toBe(true);
  });

  it("вторая свеча не прячет поражение: сгорела одна — забег кончен", () => {
    const run = candleRun([[0, 4], [4, 0]], 3);
    at(run.board, 0, 4)!.blocker!.timer = 1;
    expect(swap(run, { r: 1, c: 2 }, { r: 2, c: 2 })).toBe(true);
    expect(run.lostBy).toBe("candle");
    expect(wick(run, 4, 0)).toBe(2);
  });

  it("цель, закрытая тем же ходом, важнее сгоревшего фитиля", () => {
    const run = candleRun([[0, 4]], 1, { target: 10 });
    expect(swap(run, { r: 1, c: 2 }, { r: 2, c: 2 })).toBe(true);
    expect(run.status).toBe("won");
    expect(run.lostBy).toBeUndefined();
    expect(run.stars).toBeGreaterThan(0);
  });

  it("покупка ходов разжигает сгоревшую свечу и возвращает забег в игру", () => {
    const run = candleRun([[0, 4]], 1);
    swap(run, { r: 1, c: 2 }, { r: 2, c: 2 });
    expect(run.status).toBe("lost");
    continueRun(run, 5);
    expect(run.status).toBe("playing");
    expect(run.lostBy).toBeUndefined();
    expect(run.movesLeft).toBe(14);
    expect(wick(run, 0, 4)).toBe(DEFAULT_CANDLE_BURN);
  });

  it("реплей по логу вводов возвращает и фитиль, и купленные ходы", () => {
    // Фитиль заведомо переживает забег: проверяем не поражение от свечи, а то,
    // что реплей доигрывает до конца купленные ходы и не сбивает таймеры.
    const level = levelOf(7, 7, {
      moves: 3,
      objectives: [{ type: "collect", kind: "apple", count: 99 }],
      blockers: [{ kind: "candle", cells: [[2, 2], [5, 5]], timer: 9 }],
    });
    const run = createRun(level, { seed: 21 });
    expect(at(run.board, 2, 2)?.blocker).toEqual({ kind: "candle", layers: 1, timer: 9 });
    const inputs: RunInput[] = [];
    for (let i = 0; i < 3 && run.status === "playing"; i++) {
      const pair = hint(run);
      if (!pair) break;
      swap(run, pair[0], pair[1]);
      inputs.push({ t: "swap", a: pair[0], b: pair[1] });
    }
    expect(run.status).toBe("lost");
    expect(run.lostBy).toBe("moves");
    inputs.push({ t: "moves", n: 5 });
    continueRun(run, 5);
    expect(run.status).toBe("playing");

    const digest = (r: RunState) =>
      JSON.stringify({ cells: r.board.cells, movesLeft: r.movesLeft, status: r.status, score: r.score, lostBy: r.lostBy });
    const fresh = createRun(level, { seed: 21 });
    for (const it of inputs) {
      if (it.t === "swap") swap(fresh, it.a, it.b);
      else if (it.t === "moves") continueRun(fresh, it.n);
    }
    expect(fresh.status).toBe("playing");
    // Дайджест включает клетки: фитили протикали в реплее одинаково с живым забегом.
    expect(digest(fresh)).toBe(digest(run));
  });
});

describe("возобновление забега: реплей по логу вводов", () => {
  it("тот же сид + те же вводы дают то же поле, счёт и остаток ходов", () => {
    const level = LEVELS[7];
    const run = createRun(level, { seed: 42, pre: ["rocketH"] });
    const inputs: RunInput[] = [];
    for (let i = 0; i < 12 && run.status === "playing"; i++) {
      if (i === 3) {
        const idx = run.board.cells.findIndex((c) => isSwappable(c));
        const pos: Pos = { r: Math.floor(idx / level.cols), c: idx % level.cols };
        if (useBooster(run, "hammer", pos)) inputs.push({ t: "booster", kind: "hammer", pos });
      }
      const pair = hint(run);
      if (!pair) break;
      swap(run, pair[0], pair[1]);
      inputs.push({ t: "swap", a: pair[0], b: pair[1] });
    }
    expect(inputs.length).toBeGreaterThan(5);
    expect(run.status).toBe("playing");

    const digest = (r: RunState) =>
      JSON.stringify({
        cells: r.board.cells,
        score: r.score,
        movesLeft: r.movesLeft,
        status: r.status,
        stars: r.stars,
        objectives: r.objectives,
      });
    const before = digest(run);

    const fresh = createRun(level, { seed: 42, pre: ["rocketH"] });
    for (const it of inputs) {
      if (it.t === "swap") swap(fresh, it.a, it.b);
      else if (it.t === "booster") useBooster(fresh, it.kind, it.pos, it.second);
      else continueRun(fresh, it.n);
      fresh.events.length = 0;
    }
    expect(digest(fresh)).toBe(before);
  });
});
