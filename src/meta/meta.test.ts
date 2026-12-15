import { describe, expect, it } from "vitest";
import { dailyOffers, eventSteps, nextStreak, passTiers, tierForXp } from "./events";
import { canBuy, chestReady, chests, winReward } from "./economy";
import {
  DAY_MS,
  ENERGY_MAX,
  ENERGY_MS,
  dayIndex,
  defaultMeta,
  loadMeta,
  msToNextEnergy,
  normalize,
  reduce,
  totalStars,
} from "./save";

const T0 = 1_700_000_000_000;

describe("сейв", () => {
  it("дозаполняет поля, которых не было в старой версии", () => {
    const old = { v: 1, coins: 42, level: 7, stars: { 1: 3, 2: 2 } };
    const state = normalize(old, T0);
    expect(state.coins).toBe(42);
    expect(state.level).toBe(7);
    expect(state.energy).toBe(ENERGY_MAX);
    expect(state.boosts.hammer).toBeGreaterThan(0);
    expect(totalStars(state)).toBe(5);
  });

  it("ломаный JSON не роняет игру", () => {
    expect(() => loadMeta(T0)).not.toThrow();
  });

  it("энергия восстанавливается по прошествии времени, но не выше потолка", () => {
    const empty = { ...defaultMeta(T0), energy: 1, energyAt: T0 };
    const later = normalize(empty, T0 + 4 * ENERGY_MS);
    expect(later.energy).toBe(5);
    expect(msToNextEnergy(later, T0 + 4 * ENERGY_MS)).toBe(0);

    const partial = normalize({ ...empty, energy: 3 }, T0 + Math.floor(2.5 * ENERGY_MS));
    expect(partial.energy).toBe(5);
  });

  it("часы до следующей энергии показывают остаток, а не прошедшее", () => {
    const state = { ...defaultMeta(T0), energy: 2, energyAt: T0 };
    expect(msToNextEnergy(state, T0 + 90_000)).toBe(ENERGY_MS - 90_000);
  });

  it("повторное засчитывание победы не удваивает награды сундука", () => {
    const won = reduce(defaultMeta(T0), {
      t: "win",
      result: { levelId: 1, stars: 3, score: 9000, cascade: 2 },
      coins: 100,
      gems: 2,
      xp: 100,
      eventPoints: 50,
      eventId: "marathon:test",
    }, T0);
    expect(won.level).toBe(2);
    expect(totalStars(won)).toBe(3);
    expect(chestReady(won, totalStars(won))).toBe(false);

    const claimed = reduce(won, { t: "claimChest", starsAt: 15, coins: 150, gems: 1 }, T0);
    expect(totalStars(claimed)).toBe(3);
    expect(claimed.coins).toBe(won.coins + 150);
    // Тот же сундук второй раз не открывается.
    expect(reduce(claimed, { t: "claimChest", starsAt: 15, coins: 150, gems: 1 }, T0).coins).toBe(claimed.coins);
  });

  it("звёзды уровня хранят лучший результат, а не последний", () => {
    let state = reduce(defaultMeta(T0), {
      t: "win",
      result: { levelId: 5, stars: 3, score: 1, cascade: 0 },
      coins: 0,
      gems: 0,
      xp: 0,
      eventPoints: 0,
      eventId: "marathon:test",
    }, T0);
    state = reduce(state, {
      t: "win",
      result: { levelId: 5, stars: 1, score: 1, cascade: 0 },
      coins: 0,
      gems: 0,
      xp: 0,
      eventPoints: 0,
      eventId: "marathon:test",
    }, T0);
    expect(state.stars[5]).toBe(3);
    expect(state.wins).toBe(2);
  });

  it("бустер заканчивается ровно после последнего использования", () => {
    const state = { ...defaultMeta(T0), boosts: { ...defaultMeta(T0).boosts, hammer: 1 } };
    const used = reduce(state, { t: "useBooster", kind: "hammer" }, T0);
    expect(used.boosts.hammer).toBe(0);
    expect(reduce(used, { t: "useBooster", kind: "hammer" }, T0).boosts.hammer).toBe(0);
  });

  it("покупка списывает цену и выдаёт содержимое оффера", () => {
    const offer = dailyOffers(12)[0];
    const state = { ...defaultMeta(T0), coins: 5000, gems: 50 };
    const after = reduce(state, { t: "buy", offer: { ...offer.grant, id: offer.id, kind: offer.kind }, price: offer.price, id: offer.id }, T0);
    expect(after.coins).toBe(state.coins - (offer.price.coins ?? 0) + (offer.grant.coins ?? 0));
    expect(after.purchases[offer.id]).toBe(1);
  });

  it("оффер без лимита покупается столько раз, сколько хватает валюты", () => {
    const state = { ...defaultMeta(T0), coins: 100, gems: 10 };
    expect(canBuy(state, { gems: 3 }, { limit: 0, owned: 4 })).toBe(true);
    expect(canBuy(state, { gems: 3 }, { limit: 2, owned: 2 })).toBe(false);
    expect(canBuy(state, { coins: 400 }, { limit: 0, owned: 0 })).toBe(false);
  });

  it("прогресс ивента не переедает новый цикл", () => {
    const steps = eventSteps();
    const won = reduce({ ...defaultMeta(T0), eventId: "marathon:old", eventPoints: 900, eventClaimed: [1] }, {
      t: "win",
      result: { levelId: 2, stars: 2, score: 4000, cascade: 1 },
      coins: 0,
      gems: 0,
      xp: 0,
      eventPoints: 100,
      eventId: "marathon:new",
    }, T0);
    expect(won.eventId).toBe("marathon:new");
    expect(won.eventPoints).toBe(100);
    expect(won.eventClaimed).toEqual([]);
    // Старый цикл нельзя и закрыть: награды прошлой недели не выдаются заново.
    expect(reduce(won, { t: "claimEvent", step: steps[0].step, coins: 100, gems: 1, eventId: "marathon:old" }, T0).eventClaimed).toEqual([]);
  });

  it("пропуск считает уровень по опыту и выдаёт награду один раз", () => {
    const tiers = passTiers();
    expect(tierForXp(tiers[2].xp)).toBe(3);
    const state = { ...defaultMeta(T0), passXp: 1000 };
    const claimed = reduce(state, { t: "claimPass", tier: 1, coins: 200, gems: 1 }, T0);
    expect(claimed.passClaimed).toEqual([1]);
    expect(reduce(claimed, { t: "claimPass", tier: 1, coins: 200, gems: 1 }, T0).passClaimed).toEqual([1]);
  });

  it("ежедневная награда не выдаётся дважды в сутки, стрик растёт по дням", () => {
    const first = reduce(defaultMeta(T0), { t: "claimDaily", day: 1, coins: 100, gems: 1, streak: 1 }, T0);
    expect(first.coins).toBe(defaultMeta(T0).coins + 100);
    expect(reduce(first, { t: "claimDaily", day: 1, coins: 100, gems: 1, streak: 1 }, T0).coins).toBe(first.coins);
    // Сутки считаются по календарю, поэтому база — полночь, а не произвольный момент.
    const d0 = dayIndex(T0) * DAY_MS;
    expect(nextStreak(3, d0, d0 + 26 * 3600_000)).toBe(4);
    expect(nextStreak(3, d0, d0 + 3 * DAY_MS)).toBe(1);
    expect(nextStreak(7, d0, d0 + DAY_MS)).toBe(1);
  });

  it("награда за победу растёт со звёздами быстрее, чем с номером уровня", () => {
    const early3 = winReward(1, 3);
    const late1 = winReward(20, 1);
    expect(early3.coins).toBeLessThan(late1.coins);
    expect(winReward(5, 3).gems).toBeGreaterThan(winReward(5, 2).gems);
    expect(chests().length).toBe(8);
  });

  it("колесо: бесплатный спин раз в сутки, дальше — за кристаллы", () => {
    const base = { ...defaultMeta(T0), gems: 5 };
    const spun = reduce(base, { t: "spinWheel", free: true, gemsCost: 3, prize: { coins: 250 } }, T0);
    expect(spun.coins).toBe(base.coins + 250);
    expect(spun.gems).toBe(base.gems);
    expect(spun.wheelDay).toBe(dayIndex(T0));
    // Второй «бесплатный» в тот же день — не проход: колесо не печатает монеты.
    expect(reduce(spun, { t: "spinWheel", free: true, gemsCost: 3, prize: { coins: 250 } }, T0).coins).toBe(spun.coins);
    // Платный спин списывает цену; без кристаллов — отказ.
    const paid = reduce(spun, { t: "spinWheel", free: false, gemsCost: 3, prize: { gems: 2, energy: true } }, T0);
    expect(paid.gems).toBe(spun.gems - 3 + 2);
    expect(paid.energy).toBe(ENERGY_MAX);
    expect(reduce({ ...paid, gems: 1 }, { t: "spinWheel", free: false, gemsCost: 3, prize: { coins: 600 } }, T0).coins).toBe(paid.coins);
  });

  it("ивент-уровень не двигает кампанию и награждает один раз в день", () => {
    const win = (state: ReturnType<typeof defaultMeta>) =>
      reduce(state, {
        t: "win",
        result: { levelId: 9001, stars: 2, score: 3000, cascade: 1 },
        coins: 200,
        gems: 1,
        xp: 80,
        eventPoints: 40,
        eventId: "marathon:test",
      }, T0);
    const first = win(defaultMeta(T0));
    expect(first.level).toBe(1); // кампания не открыта победой на ивенте
    expect(first.eventLevelDay).toBe(dayIndex(T0));
    expect(first.eventPoints).toBe(40);
    const again = win(first);
    expect(again.coins).toBe(first.coins); // повтор в тот же день — без наград
    expect(again.eventPoints).toBe(first.eventPoints);
    expect(again.wins).toBe(first.wins + 1);
  });
});
