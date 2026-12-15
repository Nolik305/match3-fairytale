import { describe, expect, it } from "vitest";
import { boardRank, HALL_SIZE, hallRivals, mergeHall } from "./leaders";

describe("зал славы", () => {
  it("детерминирован: тот же день — та же таблица", () => {
    expect(hallRivals(5000, 20800)).toEqual(hallRivals(5000, 20800));
  });

  it("неделя задаёт состав: на новой неделе соперники другие", () => {
    expect(hallRivals(5000, 20797)).not.toEqual(hallRivals(5000, 20804));
  });

  it("имена в одной таблице не повторяются", () => {
    const names = hallRivals(5000, 20801).map((r) => r.name);
    expect(new Set(names).size).toBe(HALL_SIZE);
  });

  it("счёт соперников привязан к нашему: больше наши очки — выше таблица", () => {
    const small = hallRivals(10_000, 20801);
    const big = hallRivals(20_000, 20801);
    for (let i = 0; i < HALL_SIZE; i++) expect(big[i].score).toBeGreaterThan(small[i].score);
  });

  it("гонка разгоняется внутри недели: к воскресенью соперники сильнее понедельника", () => {
    const week = 20_797; // понедельник цикла
    const mon = hallRivals(5000, week);
    const sun = hallRivals(5000, week + 6);
    for (let i = 0; i < HALL_SIZE; i++) expect(sun[i].score).toBeGreaterThan(mon[i].score);
  });

  it("mergeHall сортирует по счёту, при равенстве — «Вы» впереди", () => {
    const rivals = [
      { key: "a", name: "А", score: 300 },
      { key: "b", name: "Б", score: 100 },
    ];
    const board = mergeHall({ key: "me", name: "Вы", score: 300, self: true }, rivals);
    expect(board.map((r) => r.key)).toEqual(["me", "a", "b"]);
  });

  it("boardRank считает места от единицы", () => {
    const board = mergeHall({ key: "me", name: "Вы", score: 250, self: true }, hallRivals(250, 20800));
    const rank = boardRank(board, "me");
    expect(rank).toBeGreaterThan(0);
    expect(rank).toBeLessThanOrEqual(HALL_SIZE + 1);
    expect(boardRank(board, "нет-такого")).toBe(0);
  });
});
