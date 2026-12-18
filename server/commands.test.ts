import { describe, expect, it } from "vitest";
import { ALL_KINDS } from "../src/game/constants";
import { PROGRESSION } from "../src/game/levels";
import { AD_COINS, BOOSTER_PRICE, SHARE_COINS, chests, winReward } from "../src/meta/economy";
import { WHEEL_SPIN_GEMS, dailyOffers, eventId, wheelPrizes } from "../src/meta/events";
import { dayIndex, defaultMeta, type MetaAction, type MetaState } from "../src/meta/save";
import { applyActions, clampSnapshot, sanitize, type SyncCtx } from "./commands";

/** Контекст прогона: счётчики суточных лимитов и уже виденные id живут в памяти. */
function ctx(now = Date.now()): SyncCtx {
  const seen = new Set<string>();
  const counters = new Map<string, number>();
  const key = (k: string, day: number) => `${k}:${day}`;
  return {
    now,
    seen: (nid) => seen.has(nid),
    remember: (nid) => void seen.add(nid),
    counter: (k, day) => counters.get(key(k, day)) ?? 0,
    bump(k, day, by) {
      const kk = key(k, day);
      const next = (counters.get(kk) ?? 0) + by;
      counters.set(kk, next);
      return next;
    },
    // 0.999 — край шкалы: pickWheelIndex всегда отдаёт последний сектор таблицы.
    random: () => 0.999,
  };
}

function win(levelId: number, stars = 3, coins = 0): MetaAction {
  return { t: "win", result: { levelId, stars, score: 1200, cascade: 3 }, coins, gems: 9, xp: 999, eventPoints: 999, eventId: "чужой" };
}

const first = PROGRESSION[0].id;
const locked = PROGRESSION[9].id;

describe("победа", () => {
  it("платит по серверной таблице, а не по числам клиента", () => {
    const state = defaultMeta();
    const r = sanitize(win(first, 3, 999_999), state, ctx());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const reward = winReward(first, 3);
    expect(r.action).toMatchObject({ t: "win", coins: reward.coins, gems: reward.gems, xp: reward.xp, eventPoints: reward.eventPoints });
    expect(r.action.t === "win" && r.action.eventId).toBe(eventId(dayIndex()));
  });

  it("звёзды зажимаются в диапазон от одной до трёх", () => {
    const r = sanitize(win(first, 99), defaultMeta(), ctx());
    expect(r.ok && r.action.t === "win" && r.action.result.stars).toBe(3);
    const low = sanitize(win(first, 0), defaultMeta(), ctx());
    expect(low.ok && low.action.t === "win" && low.action.result.stars).toBe(1);
  });

  it("закрытый уровень не принимается", () => {
    const r = sanitize(win(locked), defaultMeta(), ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("ещё не открыт");
  });

  it("суточный потолок побед держит накрутку", () => {
    const c = ctx();
    const day = dayIndex(c.now);
    for (let i = 0; i < 120; i += 1) c.bump("win", day, 1);
    const r = sanitize(win(first), defaultMeta(), c);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("потолок");
  });
});

describe("служебные действия", () => {
  it("tick и reset с клиента запрещены", () => {
    const state = defaultMeta();
    expect(sanitize({ t: "tick" }, state, ctx()).ok).toBe(false);
    const r = sanitize({ t: "reset" }, state, ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("запрещено");
  });

  it("серверное состояние клиент не диктует", () => {
    const r = sanitize({ t: "adopt", state: { ...defaultMeta(), coins: 1_000_000 } }, defaultMeta(), ctx());
    expect(r.ok).toBe(false);
  });

  it("неизвестное действие отклоняется", () => {
    const r = sanitize({ t: "hack" } as unknown as MetaAction, defaultMeta(), ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("не принимает");
  });
});

describe("статистика забега", () => {
  it("числа зажимаются в разумные пределы", () => {
    const action = {
      t: "runStats",
      stats: {
        collected: { [ALL_KINDS[0]]: 999_999, [ALL_KINDS[1]]: -5 },
        blockers: 1e9,
        specials: 1e9,
        boosters: 1e9,
        bestCascade: 1e9,
        won: true,
      },
    } as unknown as MetaAction;
    const r = sanitize(action, defaultMeta(), ctx());
    expect(r.ok).toBe(true);
    if (!r.ok || r.action.t !== "runStats") return;
    expect(r.action.stats.collected[ALL_KINDS[0]]).toBe(400);
    expect(r.action.stats.collected[ALL_KINDS[1]]).toBeUndefined();
    expect(r.action.stats.blockers).toBe(400);
    expect(r.action.stats.specials).toBe(200);
    expect(r.action.stats.boosters).toBe(30);
    expect(r.action.stats.bestCascade).toBe(30);
  });
});

describe("магазин", () => {
  it("цена и содержимое берутся с витрины дня", () => {
    const day = dayIndex();
    const offer = dailyOffers(day)[0];
    const r = sanitize(
      {
        t: "buy",
        id: offer.id,
        offer: { id: offer.id, kind: offer.kind, coins: 1e9, gems: 1e9 },
        price: { coins: 0, gems: 0 },
      },
      { ...defaultMeta(), coins: 100_000, gems: 100 },
      ctx(),
    );
    expect(r.ok).toBe(true);
    if (!r.ok || r.action.t !== "buy") return;
    expect(r.action.price).toEqual(offer.price);
    expect(r.action.offer).toMatchObject(offer.grant);
  });

  it("оффер, которого нет на витрине, отклоняется", () => {
    const r = sanitize(
      { t: "buy", id: "нет-такого", offer: { id: "нет-такого", kind: "coins", coins: 10 }, price: { coins: 10 } },
      defaultMeta(),
      ctx(),
    );
    expect(r.ok).toBe(false);
  });

  it("бустер требует монет по своей цене", () => {
    const state = { ...defaultMeta(), coins: 0 };
    const r = sanitize(
      { t: "buy", id: "b-hammer", offer: { id: "b-hammer", kind: "booster", boosters: { hammer: 1 } }, price: { coins: 0 } },
      state,
      ctx(),
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("не хватает");
  });

  it("потолок запаса бустера держит", () => {
    const price = BOOSTER_PRICE.hammer;
    const state: MetaState = { ...defaultMeta(), coins: 1e6, boosts: { ...defaultMeta().boosts, hammer: price.max ?? 9 } };
    const r = sanitize(
      { t: "buy", id: "b-hammer", offer: { id: "b-hammer", kind: "booster", boosters: { hammer: 1 } }, price: { coins: price.coins } },
      state,
      ctx(),
    );
    expect(r.ok).toBe(false);
  });
});

describe("подарки, реклама, колесо", () => {
  it("сундук платит по своей таблице", () => {
    const gift = chests()[1];
    // Веха — 30 звёзд: десять пройденных уровней по три звезды.
    const stars: Record<number, number> = {};
    for (let i = 1; i <= gift.starsAt / 3; i += 1) stars[i] = 3;
    const earned = { ...defaultMeta(), stars };
    const r = sanitize({ t: "claimChest", starsAt: gift.starsAt, coins: 1e9, gems: 1e9 }, earned, ctx());
    expect(r.ok).toBe(true);
    if (r.ok && r.action.t === "claimChest") {
      expect(r.action.coins).toBe(gift.coins);
      expect(r.action.gems).toBe(gift.gems);
    }
    expect(sanitize({ t: "claimChest", starsAt: 7, coins: 0, gems: 0 }, earned, ctx()).ok).toBe(false);
  });

  it("реклама ограничена потолком и суточным лимитом", () => {
    const c = ctx();
    const r = sanitize({ t: "watchAd", coins: 1e9 }, defaultMeta(), c);
    // Потолок = самый дорогой честный куш: удвоение победы финального уровня.
    expect(r.ok && r.action.t === "watchAd" && r.action.coins).toBe(winReward(PROGRESSION[PROGRESSION.length - 1].id, 3).coins);
    const day = dayIndex(c.now);
    for (let i = 0; i < 12; i += 1) c.bump("watchAd", day, 1);
    expect(sanitize({ t: "watchAd", coins: AD_COINS }, defaultMeta(), c).ok).toBe(false);
  });

  it("поражение платит по номеру уровня и упирается в суточный потолок", () => {
    const c = ctx();
    const state = { ...defaultMeta(), level: 30 };
    const r = sanitize({ t: "fail", levelId: 30 }, state, c);
    // Сумму диктует сервер: клиентские монеты за сдачу до редьюсера не доходят.
    expect(r.ok && r.action.t === "fail" && r.action.levelId).toBe(30);
    for (let i = 0; i < 120; i += 1) c.bump("fail", dayIndex(c.now), 1);
    expect(sanitize({ t: "fail", levelId: 30 }, state, c).ok).toBe(false);
  });

  it("«поделиться» платит не больше SHARE_COINS и не чаще трёх раз в сутки", () => {
    const c = ctx();
    const r = sanitize({ t: "share", coins: 1e9 }, defaultMeta(), c);
    expect(r.ok && r.action.t === "share" && r.action.coins).toBe(SHARE_COINS);
    const day = dayIndex(c.now);
    for (let i = 0; i < 3; i += 1) c.bump("share", day, 1);
    expect(sanitize({ t: "share", coins: SHARE_COINS }, defaultMeta(), c).ok).toBe(false);
  });

  it("колесо платит только тот сектор, который присудил сервер", () => {
    // Контекст теста всегда возвращает 0.999 — это последний сектор таблицы.
    const prize = wheelPrizes(dayIndex())[7];
    const shape = { coins: prize.coins, gems: prize.gems };

    const free = sanitize({ t: "spinWheel", free: true, gemsCost: 99, prize: shape }, defaultMeta(), ctx());
    expect(free.ok).toBe(true);
    if (free.ok && free.action.t === "spinWheel") expect(free.action.gemsCost).toBe(0);

    const paid = sanitize({ t: "spinWheel", free: false, gemsCost: 0, prize: shape }, defaultMeta(), ctx());
    expect(paid.ok).toBe(true);
    if (paid.ok && paid.action.t === "spinWheel") expect(paid.action.gemsCost).toBe(WHEEL_SPIN_GEMS);

    expect(sanitize({ t: "spinWheel", free: true, gemsCost: 0, prize: { coins: 1_000_000 } }, defaultMeta(), ctx()).ok).toBe(false);
  });

  it("настройки пропускают только известные поля", () => {
    const action = { t: "settings", patch: { sound: false, level: 999, theme: "dark" } } as unknown as MetaAction;
    const r = sanitize(action, defaultMeta(), ctx());
    expect(r.ok).toBe(true);
    if (r.ok && r.action.t === "settings") expect(r.action.patch).toEqual({ sound: false, theme: "dark" });
  });
});

describe("очередь и перенос", () => {
  it("повторный nid пропускается, ревизия растёт на принятое", () => {
    const c = ctx();
    const action = win(first);
    const one = applyActions(defaultMeta(), [{ nid: "x", action }], c);
    const two = applyActions(one.state, [{ nid: "x", action }], c);
    expect(one.rev).toBe(1);
    expect(two.skipped).toBe(1);
    expect(two.applied).toBe(0);
    expect(two.state.coins).toBe(one.state.coins);
  });

  it("отклонённое действие не ломает батч", () => {
    const c = ctx();
    const r = applyActions(defaultMeta(), [{ nid: "a", action: { t: "reset" } }, { nid: "b", action: win(first) }], c);
    expect(r.applied).toBe(1);
    expect(r.rejected).toHaveLength(1);
    expect(r.rev).toBe(1);
  });

  it("действий больше предела — остаток отклоняется", () => {
    const c = ctx();
    const items = Array.from({ length: 201 }, (_, i) => ({ nid: `n${i}`, action: { t: "settings", patch: {} } as MetaAction }));
    const r = applyActions(defaultMeta(), items, c);
    expect(r.applied).toBe(200);
    expect(r.rejected.at(-1)?.reason).toContain("предела");
  });

  it("перенесённый сейв зажимается по числам", () => {
    const state = clampSnapshot({ ...defaultMeta(), coins: 1e12, gems: 1e9, crowns: 1e6, level: 1e6, energy: 99, wins: 1e9 }, Date.now());
    expect(state.coins).toBe(5_000_000);
    expect(state.gems).toBe(100_000);
    expect(state.crowns).toBe(1_000);
    expect(state.level).toBe(PROGRESSION[PROGRESSION.length - 1].id);
    expect(state.energy).toBe(7);
    expect(state.wins).toBe(1_000_000);
  });

  it("фронтир переноса — id с тропы, а не самый большой номер", () => {
    const now = Date.now();
    expect(clampSnapshot({ ...defaultMeta(), level: 150 }, now).level).toBe(150);
    expect(clampSnapshot({ ...defaultMeta(), level: 47 }, now).level).toBe(47);
    expect(clampSnapshot({ ...defaultMeta(), level: 151 }, now).level).toBe(PROGRESSION[PROGRESSION.length - 1].id);
    expect(clampSnapshot({ ...defaultMeta(), level: -5 }, now).level).toBe(1);
    expect(clampSnapshot({ ...defaultMeta(), level: "x" as unknown as number }, now).level).toBe(1);
  });

  it("перенесённые звёзды зажимаются тройкой", () => {
    const state = clampSnapshot({ ...defaultMeta(), stars: { [String(first)]: 9, [String(locked)]: -3 } }, Date.now());
    expect(state.stars[first]).toBe(3);
    expect(state.stars[locked]).toBe(0);
  });
});