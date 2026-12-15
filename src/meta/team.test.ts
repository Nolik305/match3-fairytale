import { describe, expect, it } from "vitest";
import { TEAM_STEPS, teamMates, teamName, teamTotal, teamWeekId } from "./team";
import { DAY_MS, defaultMeta, normalize, reduce } from "./save";

const T0 = 1_700_000_000_000;
const week = teamWeekId(T0);

describe("дружина (логика)", () => {
  it("состав недели детерминирован и не повторяется внутри недели", () => {
    const a = teamMates(12_000, week, T0);
    const b = teamMates(12_000, week, T0);
    expect(a.map((m) => m.name)).toEqual(b.map((m) => m.name));
    expect(new Set(a.map((m) => m.name)).size).toBe(a.length);
    // другая неделя — другой набор
    const c = teamMates(12_000, teamWeekId(T0 + 7 * DAY_MS), T0 + 7 * DAY_MS);
    expect(c.map((m) => m.name)).not.toEqual(a.map((m) => m.name));
  });

  it("вклад соседей растёт с нашим размахом и с ходом недели", () => {
    // T0 — пятница недели 2810 (дни 19670..19676): сравниваем внутри недели.
    const monday = teamTotal(20_000, week, T0 - 4 * DAY_MS);
    const saturday = teamTotal(20_000, week, T0 + DAY_MS);
    expect(saturday).toBeGreaterThan(monday);
    expect(teamTotal(100_000, week, T0)).toBeGreaterThan(teamTotal(20_000, week, T0));
    // без наших очков соседи капают понемногу, но впереди нас не убегают
    const idle = teamTotal(0, week, T0);
    expect(idle).toBeGreaterThan(0);
    expect(idle).toBeLessThan(TEAM_STEPS[0].at);
  });

  it("ступени монотонны, название недели циклично", () => {
    expect(TEAM_STEPS.every((s, i) => i === 0 || s.at > TEAM_STEPS[i - 1].at)).toBe(true);
    expect(teamName(week)).toBe(teamName(week));
    expect(teamName("team-0")).not.toBe(teamName("team-1"));
  });
});

describe("дружина (редьюсер)", () => {
  const win = (s: ReturnType<typeof defaultMeta>, score: number, now = T0) =>
    reduce(s, {
      t: "win",
      result: { levelId: 1, stars: 3, score, cascade: 0 },
      coins: 0,
      gems: 0,
      xp: 0,
      eventPoints: 0,
      eventId: "marathon:test",
    }, now);

  it("очки недели копятся с побед и обнуляются с новой неделей", () => {
    let s = defaultMeta(T0);
    s = win(s, 1000);
    s = win(s, 2500);
    expect(s.weekScore).toBe(3500);
    const nextWeek = win(s, 700, T0 + 7 * DAY_MS);
    expect(nextWeek.weekScore).toBe(700);
    expect(nextWeek.teamWeek).toBe(teamWeekId(T0 + 7 * DAY_MS));
  });

  it("ступень открывается по общему очку и забирается один раз", () => {
    const s = { ...defaultMeta(T0), weekScore: 5_000 };
    const total = teamTotal(s.weekScore, s.teamWeek, T0);
    expect(total).toBeGreaterThanOrEqual(TEAM_STEPS[0].at);
    const claimed = reduce(s, { t: "claimTeam", step: 0 }, T0);
    expect(claimed.coins).toBe(s.coins + TEAM_STEPS[0].coins);
    expect(claimed.teamClaimed).toEqual([0]);
    expect(reduce(claimed, { t: "claimTeam", step: 0 }, T0).coins).toBe(claimed.coins);
    // далёкая ступень — отказ
    expect(reduce(s, { t: "claimTeam", step: 3 }, T0).coins).toBe(s.coins);
  });

  it("новая неделя снимает забранные ступени, но не награды", () => {
    const s = { ...defaultMeta(T0), weekScore: 20_000 };
    const claimed = reduce(s, { t: "claimTeam", step: 1 }, T0);
    expect(claimed.gems).toBe(s.gems + TEAM_STEPS[1].gems);
    const fresh = win(claimed, 100, T0 + 7 * DAY_MS);
    expect(fresh.teamClaimed).toEqual([]);
    expect(fresh.gems).toBe(claimed.gems); // выработанное не отбирается
  });

  it("старый сейв дозаполняется полями дружины", () => {
    const state = normalize({ v: 1, coins: 10, level: 3, stars: {} }, T0);
    expect(state.teamWeek).toBe(week);
    expect(state.weekScore).toBe(0);
    expect(state.teamClaimed).toEqual([]);
  });
});
