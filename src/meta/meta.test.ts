import { describe, expect, it } from "vitest";
import { getLevel } from "../game/levels";
import { dailyOffers, eventSteps, passTiers, tierForXp } from "./events";
import { canBuy, chestReady, chests, failReward, winReward } from "./economy";
import { applyRunStats, dailyQuests, emptyRunStats, QUEST_CHEST } from "./quests";
import {
  COIN_RUSH_CAP,
  COIN_RUSH_GEM_CAP,
  DAY_MS,
  ENERGY_MAX,
  ENERGY_MS,
  SEASON_DAYS,
  STREAK_TIERS,
  VIP_COST,
  VIP_DAYS,
  VIP_STIPEND,
  checkInToday,
  dayIndex,
  defaultMeta,
  energyCap,
  isVip,
  loadMeta,
  msToNextEnergy,
  normalize,
  reduce,
  seasonIdOf,
  streakAwardFor,
  totalStars,
} from "./save";
import type { MetaState } from "./save";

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

  it.each([[47, 9, 2], [54, 17, 3], [61, 25, 4], [68, 33, 5], [75, 75, 5]])(
    "после финала %i фронтир указывает на %i",
    (last, first, chapter) => {
      const state = { ...defaultMeta(T0), level: last };
      const failed = reduce(state, { t: "fail", levelId: last }, T0);
      expect(failed.level).toBe(last);

      const won = reduce(state, {
        t: "win",
        result: { levelId: last, stars: 3, score: 9000, cascade: 2 },
        ...winReward(last, 3),
        eventId: "marathon:test",
      }, T0);
      expect(won.level).toBe(first);
      expect(getLevel(won.level)?.chapter).toBe(chapter);
    },
  );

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

  it("задания дня deterministic, а прогресс капает и с проигранного забега", () => {
    expect(dailyQuests(123).map((q) => q.id)).toEqual(dailyQuests(123).map((q) => q.id));
    expect(defaultMeta(T0).quests.map((q) => q.id)).toEqual(dailyQuests(dayIndex(T0)).map((q) => q.id));
    const quests = dailyQuests(dayIndex(T0));
    const collect = quests.find((q) => q.kind === "collect");
    const s = emptyRunStats();
    if (collect?.tile) s.collected[collect.tile] = 10;
    s.blockers = 4;
    s.bestCascade = 3;
    const moved = applyRunStats(quests, s);
    for (const q of moved) {
      const before = quests.find((x) => x.id === q.id)!;
      if (before.kind === "collect" || before.kind === "blockers") {
        expect(q.progress).toBe(Math.min(before.target, before.progress + (before.kind === "collect" ? 10 : 4)));
      }
      if (before.kind === "cascade") expect(q.progress).toBe(3); // каскад — лучшее, не сумма
      if (before.kind === "wins") expect(q.progress).toBe(0); // проигранный забег победу не даёт
    }
  });

  it("забранное задание не отдаёт награду дважды, сундук — только за все три", () => {
    let state = {
      ...defaultMeta(T0),
      quests: defaultMeta(T0).quests.map((q) => ({ ...q, progress: q.target, done: true })),
    };
    const q0 = state.quests[0];
    const got = reduce(state, { t: "claimQuest", id: q0.id }, T0);
    expect(got.coins).toBe(state.coins + q0.coins);
    expect(got.passXp).toBe(state.passXp + q0.xp);
    expect(reduce(got, { t: "claimQuest", id: q0.id }, T0).coins).toBe(got.coins);
    // Сундук раньше времени не открывается.
    expect(reduce(got, { t: "claimQuestChest" }, T0).coins).toBe(got.coins);
    state = got;
    for (const q of state.quests.slice(1)) state = reduce(state, { t: "claimQuest", id: q.id }, T0);
    const chest = reduce(state, { t: "claimQuestChest" }, T0);
    expect(chest.coins).toBe(state.coins + QUEST_CHEST.coins);
    expect(reduce(chest, { t: "claimQuestChest" }, T0).coins).toBe(chest.coins);
  });

  it("календарь: сегодня бесплатно, прошлое — выкупом, дважды нельзя", () => {
    const today = checkInToday(T0);
    const base = { ...defaultMeta(T0), coins: 1000 };
    const took = reduce(base, { t: "claimCheckIn", day: today, coins: 150, gems: 0, count: 1, cost: 0 }, T0);
    expect(took.checkInDone).toContain(today);
    expect(took.coins).toBe(base.coins + 150);
    expect(reduce(took, { t: "claimCheckIn", day: today, coins: 150, gems: 0, count: 1, cost: 0 }, T0).coins).toBe(took.coins);
    // Будущий слот недоступен.
    if (today < 7) {
      expect(reduce(took, { t: "claimCheckIn", day: today + 1, coins: 0, gems: 0, count: 1, cost: 0 }, T0).checkInDone).toEqual(took.checkInDone);
    }
    if (today > 1) {
      // Прошлый день даром не отдаётся и без монет не продаётся.
      expect(reduce(took, { t: "claimCheckIn", day: today - 1, coins: 0, gems: 0, booster: "hammer", count: 2, cost: 0 }, T0).checkInDone).toEqual(took.checkInDone);
      const poor = { ...took, coins: 100 };
      expect(reduce(poor, { t: "claimCheckIn", day: today - 1, coins: 0, gems: 0, booster: "hammer", count: 2, cost: 150 }, T0).checkInDone).toEqual(took.checkInDone);
      const back = reduce(took, { t: "claimCheckIn", day: today - 1, coins: 0, gems: 0, booster: "hammer", count: 2, cost: 150 }, T0);
      expect(back.coins).toBe(took.coins - 150);
      expect(back.boosts.hammer).toBe(took.boosts.hammer + 2);
    }
  });

  it("смена сезона обнуляет колонки пропуска, а новый день — задания", () => {
    const stale = {
      ...defaultMeta(T0),
      passXp: 500,
      passClaimed: [1, -1],
      passPremium: true,
    };
    const nextSeason = (Math.floor(dayIndex(T0) / SEASON_DAYS) + 1) * SEASON_DAYS * DAY_MS;
    const after = reduce(
      stale,
      {
        t: "win",
        result: { levelId: 1, stars: 2, score: 1000, cascade: 1 },
        coins: 0,
        gems: 0,
        xp: 100,
        eventPoints: 0,
        eventId: "marathon:test",
      },
      nextSeason,
    );
    expect(after.season).toBe(seasonIdOf(nextSeason));
    expect(after.passXp).toBe(100);
    expect(after.passClaimed).toEqual([]);
    expect(after.passPremium).toBe(false);
    // Тот же тик — новые задания дня с нулевым прогрессом.
    expect(after.questDay).toBe(dayIndex(nextSeason));
    expect(after.quests.every((q) => q.progress === 0 && !q.claimed)).toBe(true);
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

describe("защита автора после серии поражений", () => {
  const winOn = (levelId: number) => ({
    t: "win" as const,
    result: { levelId, stars: 3, score: 100, cascade: 0 },
    coins: 0,
    gems: 0,
    xp: 0,
    eventPoints: 0,
    eventId: "",
  });

  it("утешительные монеты платит редьюсер, а сердце остаётся в силе", () => {
    const s: MetaState = { ...defaultMeta(T0), energy: 3, coins: 100 };
    const after = reduce(s, { t: "fail", levelId: 5 }, T0);
    // Раньше куш уходил отдельным «watchAd»: каждое поражение съедало лимит
    // настоящих роликов, а сумму диктовал экран.
    expect(after.coins).toBe(100 + failReward(5).coins);
    // Списано было ровно одно сердце — на старте попытки, а не на её провале.
    expect(after.energy).toBe(3);
  });

  it("три поражения на одном уровне выдают жетон и обнуляют серию", () => {
    let s = defaultMeta(T0);
    s = reduce(s, { t: "fail", levelId: 7 }, T0);
    s = reduce(s, { t: "fail", levelId: 7 }, T0);
    expect(s.rescueLevel).toBeNull();
    expect(s.failStreak).toBe(2);
    s = reduce(s, { t: "fail", levelId: 7 }, T0);
    expect(s.rescueLevel).toBe(7);
    expect(s.failStreak).toBe(0);
  });

  it("поражение на другом уровне начинает серию заново, победа гасит", () => {
    let s = defaultMeta(T0);
    s = reduce(s, { t: "fail", levelId: 3 }, T0);
    s = reduce(s, { t: "fail", levelId: 3 }, T0);
    s = reduce(s, { t: "fail", levelId: 4 }, T0);
    expect(s.failLevel).toBe(4);
    expect(s.failStreak).toBe(1);
    s = reduce(s, winOn(4), T0);
    expect(s.failStreak).toBe(0);
    expect(s.failLevel).toBeNull();
  });

  it("жетон сгорает на старте и теряется при победе", () => {
    let s: MetaState = { ...defaultMeta(T0), rescueLevel: 9 };
    s = reduce(s, { t: "consumeRescue" }, T0);
    expect(s.rescueLevel).toBeNull();
    for (let i = 0; i < 3; i++) s = reduce(s, { t: "fail", levelId: 9 }, T0);
    expect(s.rescueLevel).toBe(9);
    s = reduce(s, winOn(9), T0);
    expect(s.rescueLevel).toBeNull();
  });

  it("поражение сразу после выдачи не порождает конвейер защиты", () => {
    let s = defaultMeta(T0);
    for (let i = 0; i < 3; i++) s = reduce(s, { t: "fail", levelId: 11 }, T0);
    s = reduce(s, { t: "consumeRescue" }, T0);
    s = reduce(s, { t: "fail", levelId: 11 }, T0);
    expect(s.rescueLevel).toBeNull();
    expect(s.failStreak).toBe(1);
  });

  it("старый сейв без полей защиты дозаполняется нулями", () => {
    const old = normalize({ v: 1, coins: 10, level: 5 }, T0);
    expect(old.failStreak).toBe(0);
    expect(old.failLevel).toBeNull();
    expect(old.rescueLevel).toBeNull();
  });
});

describe("Coin Rush", () => {
  it("бесплатный забег — ровно один в сутки", () => {
    let s = defaultMeta(T0);
    s = reduce(s, { t: "startRush", free: true }, T0);
    expect(s.coinRushDay).toBe(dayIndex(T0));
    const again = reduce(s, { t: "startRush", free: true }, T0 + 60_000);
    expect(again).toBe(s); // тот же день — отказ без записи
    const tomorrow = reduce(s, { t: "startRush", free: true }, T0 + DAY_MS);
    expect(tomorrow.coinRushDay).toBe(dayIndex(T0 + DAY_MS));
  });

  it("рекламные допы ограничены двумя на день", () => {
    let s = defaultMeta(T0);
    s = reduce(s, { t: "startRush", free: false }, T0);
    s = reduce(s, { t: "startRush", free: false }, T0);
    expect(s.purchases[`rush-ad-${dayIndex(T0)}`]).toBe(2);
    expect(reduce(s, { t: "startRush", free: false }, T0)).toBe(s);
  });

  it("награда режется по потолку, рекорд пишется", () => {
    let s = defaultMeta(T0);
    s = reduce(s, { t: "rushResult", coins: 9999, gems: 99 }, T0);
    expect(s.coins).toBe(300 + COIN_RUSH_CAP);
    expect(s.gems).toBe(5 + COIN_RUSH_GEM_CAP);
    expect(s.coinRushBest).toBe(COIN_RUSH_CAP);
    s = reduce(s, { t: "rushResult", coins: 10, gems: 0 }, T0);
    expect(s.coinRushBest).toBe(COIN_RUSH_CAP); // хуже рекорда — не затирает
    const neg = reduce(s, { t: "rushResult", coins: -50, gems: -1 }, T0);
    expect(neg.coins).toBe(s.coins); // отрицательная «награда» не штраф
  });
});

describe("стрик побед", () => {
  const win = (s: MetaState) =>
    reduce(s, {
      t: "win",
      result: { levelId: 1, stars: 3, score: 100, cascade: 0 },
      coins: 0,
      gems: 0,
      xp: 0,
      eventPoints: 0,
      eventId: "marathon:test",
    }, T0);

  it("вехи лестницы выдают короны ровно на своих ступенях", () => {
    let s = defaultMeta(T0);
    const start = s.coins;
    for (let i = 1; i <= 3; i++) s = win(s);
    expect(s.streak).toBe(3);
    expect(s.streakBest).toBe(3);
    expect(s.crowns).toBe(1);
    expect(s.coins).toBe(start + STREAK_TIERS[0].coins);
    expect(s.streakAward?.at).toBe(3);
    // межвходовая победа награду не даёт и «вчерашнюю» плашку не держит
    s = win(s);
    expect(s.streak).toBe(4);
    expect(s.crowns).toBe(1);
    expect(s.streakAward).toBeNull();
    // пятая — следующая ступень
    s = win(s);
    expect(s.crowns).toBe(2);
    expect(s.gems).toBe(defaultMeta(T0).gems + 1);
    expect(s.streakAward?.at).toBe(5);
  });

  it("выше лестницы верхняя ступень повторяется каждую дюжину", () => {
    let s = defaultMeta(T0);
    const top = STREAK_TIERS[STREAK_TIERS.length - 1];
    for (let i = 0; i < 24; i++) s = win(s);
    expect(s.streak).toBe(24);
    expect(s.crowns).toBe(top.crowns * 2 + STREAK_TIERS[0].crowns + STREAK_TIERS[1].crowns + STREAK_TIERS[2].crowns);
    expect(s.boosts.prePrism).toBe((defaultMeta(T0).boosts.prePrism ?? 0) + 2);
    expect(s.streakAward?.at).toBe(12);
  });

  it("поражение гасит серию, рекорд остаётся", () => {
    let s = defaultMeta(T0);
    for (let i = 0; i < 3; i++) s = win(s);
    expect(s.streakAward).not.toBeNull();
    s = reduce(s, { t: "fail", levelId: 4 }, T0);
    expect(s.streak).toBe(0);
    expect(s.streakAward).toBeNull();
    expect(s.streakBest).toBe(3);
    expect(s.crowns).toBe(1); // выданное не отбирается
    s = win(s);
    expect(s.streak).toBe(1);
  });

  it("streakAwardFor: точные ступени и кратные дюжины", () => {
    expect(streakAwardFor(2)).toBeNull();
    expect(streakAwardFor(3)?.coins).toBe(200);
    expect(streakAwardFor(13)).toBeNull();
    expect(streakAwardFor(24)).not.toBeNull();
    expect(streakAwardFor(25)).toBeNull();
  });
});

describe("чертог", () => {
  it("покупка только за короны, срок суммируется от конца, а не от нуля", () => {
    let s = { ...defaultMeta(T0), crowns: VIP_COST };
    const bought = reduce(s, { t: "buyVip" }, T0);
    expect(bought.crowns).toBe(0);
    expect(bought.vipUntil).toBe(T0 + VIP_DAYS * DAY_MS);
    expect(isVip(bought, T0)).toBe(true);
    expect(isVip(bought, bought.vipUntil ?? 0)).toBe(false); // на исходе — уже нет
    // активный чертог продлевается от оставшегося срока
    const extended = reduce({ ...bought, crowns: VIP_COST }, { t: "buyVip" }, T0 + DAY_MS);
    expect(extended.vipUntil).toBe(T0 + 2 * VIP_DAYS * DAY_MS);
    // просроченный — отсчёт от текущего момента
    const revived = reduce({ ...bought, crowns: VIP_COST, vipUntil: T0 - DAY_MS }, { t: "buyVip" }, T0);
    expect(revived.vipUntil).toBe(T0 + VIP_DAYS * DAY_MS);
    // нехватка корон — отказ без списания
    const poor = reduce({ ...s, crowns: VIP_COST - 1 }, { t: "buyVip" }, T0);
    expect(poor.crowns).toBe(VIP_COST - 1);
    expect(poor.vipUntil).toBeNull();
  });

  it("чертог поднимает потолок энергии до 7 сердец", () => {
    const plain = defaultMeta(T0);
    expect(energyCap(plain, T0)).toBe(ENERGY_MAX);
    const vip = { ...plain, energy: 5, energyAt: T0, vipUntil: T0 + VIP_DAYS * DAY_MS };
    expect(energyCap(vip, T0)).toBe(ENERGY_MAX + 2);
    const full = normalize(vip, T0 + 4 * ENERGY_MS);
    expect(full.energy).toBe(ENERGY_MAX + 2);
    expect(msToNextEnergy(full, T0 + 4 * ENERGY_MS)).toBe(0);
    // трата из полного резерва перезапускает отсчёт
    const spent = reduce(vip, { t: "spendEnergy", levelId: 2 }, T0);
    expect(spent.energy).toBe(4);
    expect(spent.energyAt).toBe(T0);
  });

  it("жалованье платится только гостям чертога и только редьюсером", () => {
    const day = checkInToday(T0);
    const claim = (s: MetaState) => reduce(s, { t: "claimCheckIn", day, coins: 100, gems: 1, count: 1, cost: 0 }, T0);
    const plain = claim(defaultMeta(T0));
    expect(plain.coins).toBe(300 + 100);
    expect(plain.gems).toBe(5 + 1);
    const vip = claim({ ...defaultMeta(T0), vipUntil: T0 + VIP_DAYS * DAY_MS });
    expect(vip.coins).toBe(300 + 100 + VIP_STIPEND.coins);
    expect(vip.gems).toBe(5 + 1 + VIP_STIPEND.gems);
    const expired = claim({ ...defaultMeta(T0), vipUntil: T0 - 1 });
    expect(expired.coins).toBe(300 + 100);
  });

  it("старый сейв дозаполняется стриком и коронами", () => {
    const state = normalize({ v: 1, coins: 10, level: 3, stars: {} }, T0);
    expect(state.streak).toBe(0);
    expect(state.crowns).toBe(0);
    expect(state.vipUntil).toBeNull();
    expect(state.streakAward).toBeNull();
  });
});
