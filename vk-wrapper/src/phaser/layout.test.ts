import { describe, expect, it } from "vitest";
import { BOARD_COLS, BOARD_ROWS } from "../game/types";
import { computeLayout } from "./layout";

const CANVASES: [number, number][] = [
  [390, 620],
  [390, 300],
  [296, 540],
  [320, 480],
  [560, 967],
  [280, 360],
  [272, 300],
  [320, 90],
];

describe("раскладка поля 7×9", () => {
  for (const [cw, ch] of CANVASES) {
    it(`сетка в ${cw}×${ch} вписана без обрезки`, () => {
      const l = computeLayout(BOARD_ROWS, BOARD_COLS, cw, ch, 10);
      expect(l.cell).toBeGreaterThan(0);
      expect(l.cell * BOARD_COLS).toBeLessThanOrEqual(l.w);
      expect(l.cell * BOARD_ROWS).toBeLessThanOrEqual(l.h);
      expect(l.w).toBeLessThanOrEqual(cw);
      expect(l.h).toBeLessThanOrEqual(ch);
      expect(l.originX).toBeGreaterThanOrEqual(0);
      expect(l.originY).toBeGreaterThanOrEqual(0);
      expect(Math.abs(l.originX - (l.w - l.originX - l.cell * BOARD_COLS))).toBeLessThan(1);
      expect(Math.abs(l.originY - (l.h - l.originY - l.cell * BOARD_ROWS))).toBeLessThan(1);
    });
  }

  it("нулевой контейнер даёт рабочую раскладку", () => {
    const l = computeLayout(BOARD_ROWS, BOARD_COLS, 0, 0, 10);
    expect(l.cell).toBeGreaterThan(0);
    expect(l.cell * BOARD_COLS).toBeLessThanOrEqual(l.w);
    expect(l.cell * BOARD_ROWS).toBeLessThanOrEqual(l.h);
  });

  it("широкий контейнер не уменьшает клетку", () => {
    const narrow = computeLayout(BOARD_ROWS, BOARD_COLS, 300, 900, 10);
    const wide = computeLayout(BOARD_ROWS, BOARD_COLS, 560, 900, 10);
    expect(wide.cell).toBeGreaterThanOrEqual(narrow.cell);
    expect(wide.cell * BOARD_COLS).toBeLessThanOrEqual(560);
  });
});
