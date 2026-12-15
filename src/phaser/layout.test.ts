import { describe, expect, it } from "vitest";
import { computeLayout } from "./layout";

/** Все размеры полей кампании: от 6 колодок до 12, портрет и ландшафт. */
const SIZES: [number, number][] = [
  [7, 7], [8, 8], [9, 9], [10, 10], [11, 11], [12, 6], [9, 7], [10, 8], [12, 11],
];

const CANVASES: [number, number][] = [
  [390, 620], // телефон между HUD-панелями
  [390, 300], // очень низкий контейнер (ландшафт телефона)
  [296, 540], // узкий телефон 320px с полями
  [320, 480], // старый маленький экран
  [560, 967], // десктопная колонка
  [280, 360], // минимумы GameCanvas
];

describe("раскладка поля", () => {
  for (const [rows, cols] of SIZES) {
    for (const [cw, ch] of CANVASES) {
      it(`${rows}×${cols} в ${cw}×${ch}: сетка вписана без обрезки`, () => {
        const l = computeLayout(rows, cols, cw, ch, 10);
        expect(l.cell, "клетка обязана быть положительной").toBeGreaterThan(0);
        expect(l.cell * cols, "сетка шире холста").toBeLessThanOrEqual(l.w);
        expect(l.cell * rows, "сетка выше холста").toBeLessThanOrEqual(l.h);
        expect(l.w, "камера шире контейнера").toBeLessThanOrEqual(cw);
        expect(l.h, "камера выше контейнера").toBeLessThanOrEqual(ch);
        expect(l.originX, "левый отступ").toBeGreaterThanOrEqual(0);
        expect(l.originY, "верхний отступ").toBeGreaterThanOrEqual(0);
        // Равные отступы с обеих сторон: центр поля совпадает с центром контейнера.
        expect(Math.abs(l.originX - (l.w - l.originX - l.cell * cols))).toBeLessThan(1);
        expect(Math.abs(l.originY - (l.h - l.originY - l.cell * rows))).toBeLessThan(1);
      });
    }
  }

  it("нулевой контейнер (вёрстка ещё не сошлась) даёт рабочую раскладку", () => {
    const l = computeLayout(10, 10, 0, 0, 10);
    expect(l.cell).toBeGreaterThan(0);
    expect(l.cell * 10).toBeLessThanOrEqual(l.w);
  });

  it("клетка растёт вместе с контейнером и не меняется от перекоса пропорций зря", () => {
    const narrow = computeLayout(10, 10, 300, 900, 10);
    const wide = computeLayout(10, 10, 560, 900, 10);
    expect(wide.cell, "более широкий контейнер обязан дать клетку не меньше").toBeGreaterThanOrEqual(narrow.cell);
    // Высота 900 не раздувает клетку сверх ширины: min-правило.
    expect(wide.cell * 10).toBeLessThanOrEqual(560);
  });
});
