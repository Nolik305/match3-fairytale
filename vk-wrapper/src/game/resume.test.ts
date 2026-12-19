import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRun, hint, swap } from "./engine";
import { getLevel } from "./levels";
import { loadRun, saveRun, type RunInput } from "./resume";
import { BOARD_COLS, BOARD_ROWS } from "./types";

beforeEach(() => {
  const items = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
    removeItem: (key: string) => items.delete(key),
  });
});

afterEach(() => vi.unstubAllGlobals());

describe("возобновление единого поля", () => {
  it("сохраняет геометрию 7×9 и воспроизводит реальные ходы", () => {
    const level = getLevel(1)!;
    const seed = 42;
    const run = createRun(level, { seed });
    const inputs: RunInput[] = [];
    for (let i = 0; i < 3 && run.status === "playing"; i++) {
      const [a, b] = hint(run)!;
      expect(swap(run, a, b)).toBe(true);
      inputs.push({ t: "swap", a, b });
    }
    saveRun(level.id, { seed, inputs });
    const stored = JSON.parse(localStorage.getItem("skaz:run:v1")!);
    expect([stored.rows, stored.cols]).toEqual([BOARD_ROWS, BOARD_COLS]);
    const saved = loadRun(level.id)!;
    expect(saved).not.toBeNull();
    const resumed = createRun(level, { seed: saved.seed });
    for (const input of saved.inputs) {
      if (input.t === "swap") swap(resumed, input.a, input.b);
    }
    expect(resumed.board).toEqual(run.board);
    expect(resumed.movesLeft).toBe(run.movesLeft);
    expect(resumed.score).toBe(run.score);
    expect(resumed.objectives).toEqual(run.objectives);
  });

  it.each([[7, 7], [8, 8], [12, 11], [undefined, undefined]])(
    "не воспроизводит старую геометрию %s×%s и не меняет прогресс",
    (rows, cols) => {
      const meta = JSON.stringify({ level: 18, coins: 1000, stars: { 1: 3 } });
      localStorage.setItem("skaz-kristally:save:v1", meta);
      localStorage.setItem("skaz:run:v1", JSON.stringify({
        levelId: 1, rows, cols, seed: 42, at: Date.now(),
        inputs: [{ t: "swap", a: { r: 0, c: 0 }, b: { r: 0, c: 1 } }],
      }));
      expect(loadRun(1)).toBeNull();
      expect(localStorage.getItem("skaz-kristally:save:v1")).toBe(meta);
    },
  );
});
