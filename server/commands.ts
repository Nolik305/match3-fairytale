import { ALL_KINDS } from "../src/game/constants";
import { PROGRESSION, progressionIndex } from "../src/game/levels";
import type { BoosterKind, TileKind } from "../src/game/types";
import { AD_COINS, BOOSTER_PRICE, ENERGY_REFILL_GEMS, SHARE_COINS, chests, winReward } from "../src/meta/economy";
import {
  CHECKIN_CATCHUP,
  PASS_STEP,
  SEASON_TIERS,
  checkInTable,
  dailyOffers,
  eventLevel,
  eventId,
  eventSteps,
  passTiers,
  pickWheelIndex,
  tierForXp,
  wheelPrizes,
  WHEEL_SPIN_GEMS,
  type WheelPrize,
} from "../src/meta/events";
import { dailyQuests } from "../src/meta/quests";
import {
  CHECKIN_DAYS,
  COIN_RUSH_AD_MAX,
  COIN_RUSH_CAP,
  DAY_MS,
  ENERGY_MAX,
  EVENT_LEVEL_MIN,
  RESCUE_AT,
  VIP_DAYS,
  checkInToday,
  dayIndex,
  normalize,
  reduce,
  totalStars,
  type MetaAction,
  type MetaState,
} from "../src/meta/save";

/**
 * Серверная сторона синхронизации: те же действия, что и у клиента, но проогнанные
 * через `reduce` с серверным часом и с пересчётом наград по своим таблицам.
 *
 * Смысл не в том, чтобы запретить клиенту считать, а в том, чтобы числам из
 * браузера не верили: победа платится по `winReward`, покупка — по цене витрины
 * дня, колесо — призом из сегодняшней таблицы, реклама и «поделиться» — в
 * суточном потолке. Часы устройства на результат не влияют вовсе.
 *
 * Правило для каждого действия одно: из запроса берётся только *что* игрок хочет
 * (номер уровня, тир, ступень, слот календаря), а *сколько за это полагается* —
 * сумма, цена и потолок — считает сервер. Действия, где награду диктовал клиент,
 * раньше проходили мимо проверки; теперь их список закрыт явными ветками.
 */

/** Потолки на сутки: накрутку рекламой и «поделиться» они останавливают. */
const DAY_CAPS = { win: 120, fail: 120, watchAd: 12, share: 3, adEnergy: 3, wheelPaid: 5 };
/** Разумный предел одного забега: счётчики квестов не могут быть бесконечными. */
const RUN = { perTile: 400, blockers: 400, specials: 200, boosters: 30, cascade: 30 };
const SCORE_CAP = 50_000;
const LAST_LEVEL_ID = PROGRESSION[PROGRESSION.length - 1].id;
/**
 * Ролик платит либо фиксированные AD_COINS, либо удвоение награды за победу —
 * на финальном уровне это больше сотни. Потолок обязан накрывать самый большой
 * честный куш, иначе сервер молча урежет «удвоить за просмотр» на поздних уровнях.
 */
const WATCH_AD_CAP = Math.max(AD_COINS, winReward(LAST_LEVEL_ID, 3).coins);
/** Забегов Coin Rush в сутки: один бесплатный и два за рекламу. */
const RUSH_MAX = COIN_RUSH_AD_MAX + 1;
/** Потолок серии побед: перенесённый сейв не может нести серию в миллион. */
const STREAK_CAP = 999;
/** Счётчик покупки в сейве: лимитов витрины больше быть не может. */
const PURCHASE_CAP = 99;
const MAX_BATCH = 200;
const NID_MAX = 64;
/** Платных спинов колеса в сутки: сектор выбирает клиент, потолок держит накрутку. */
export const WHEEL_PAID_MAX = DAY_CAPS.wheelPaid;

const KNOWN = new Set<MetaAction["t"]>([
  "win", "fail", "spendEnergy", "buy", "useBooster", "claimChest", "runStats", "claimQuest", "claimQuestChest",
  "claimCheckIn", "claimPass", "claimEvent", "claimTeam", "seenStory", "spinWheel", "watchAd", "share",
  "seenPromo", "settings", "topUpEnergy", "adEnergy", "startRush", "rushResult", "consumeRescue", "buyVip",
  // tick и reset перечислены нарочно: без них действие упало бы в ветку «по
  // умолчанию» и прогналось бы редьюсером, то есть обнуление сейва пришло бы с клиента.
  "tick", "reset",
]);

export interface SyncCtx {
  now: number;
  /** Id действия уже прогонялся: повтор после обрыва сети не удваивает награду. */
  seen(nid: string): boolean;
  remember(nid: string): void;
  /** Сколько раз начисляли по ключу в эти сутки. */
  counter(key: string, day: number): number;
  /** Прибавить к суточному счётчику и вернуть новую сумму. */
  bump(key: string, day: number, by: number): number;
  /** Число 0..1 из секретного ключа сервера: из него выбирается сектор колеса. */
  random(namespace: string): number;
}

export interface QueuedAction {
  nid: string;
  action: MetaAction;
}

export type Verdict = { ok: true; action: MetaAction } | { ok: false; reason: string };

export interface ApplyResult {
  state: MetaState;
  rev: number;
  applied: number;
  skipped: number;
  rejected: { nid: string; reason: string }[];
}

const bad = (reason: string): Verdict => ({ ok: false, reason });

function clampInt(v: unknown, min: number, max: number): number {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

/** Запас бустера не выходит за потолок прайса — ни у витрины дня, ни у прямой покупки. */
function stockOver(state: MetaState, boosters: Record<string, number>): string | null {
  for (const [kind, count] of Object.entries(boosters)) {
    const price = BOOSTER_PRICE[kind as BoosterKind];
    if (!price) return `бустера «${kind}» нет в ценах`;
    if ((state.boosts[kind] ?? 0) + count > (price.max ?? 9)) return `потолок бустера «${kind}»`;
  }
  return null;
}

function samePrize(a: WheelPrize, b: unknown): boolean {
  if (!b || typeof b !== "object") return false;
  const p = b as Partial<WheelPrize>;
  return (
    (p.coins ?? 0) === (a.coins ?? 0) &&
    (p.gems ?? 0) === (a.gems ?? 0) &&
    (p.booster ?? null) === (a.booster ?? null) &&
    !!p.energy === !!a.energy
  );
}

/**
 * Приводит действие к тому, что разрешено серверу. Возвращает либо действие с
 * пересчитанными наградами, либо причину отказа — исходное состояние при этом
 * не меняется.
 */
export function sanitize(action: MetaAction, state: MetaState, ctx: SyncCtx): Verdict {
  if (!action || typeof action !== "object" || typeof action.t !== "string") return bad("действие повреждено");
  if (!KNOWN.has(action.t as MetaAction["t"])) return bad(`действие «${action.t}» сервер не принимает`);
  const day = dayIndex(ctx.now);

  switch (action.t) {
    // Тик энергии и обнуление — локальные: первое сервер пересчитает само при чтении,
    // второе стёрло бы сейв игрока одной ошибкой клиента.
    case "tick":
      return bad("энергия пересчитывается сервером");
    case "reset":
      return bad("обнуление сейва с клиента запрещено");

    case "win": {
      const r = action.result;
      if (!r || !Number.isInteger(r.levelId) || r.levelId < 1) return bad("уровень не выбран");
      const stars = clampInt(r.stars, 1, 3);
      // Выдуманный номер уровня платил бы награду самого дорогого уровня кампании:
      // id вне тропы и не сегодняшний ивент-уровень сервер не принимает вовсе.
      if (r.levelId >= EVENT_LEVEL_MIN) {
        if (r.levelId !== eventLevel(ctx.now).id) return bad("ивент-уровень не сегодняшний");
      } else {
        if (progressionIndex(r.levelId) < 0) return bad("такого уровня нет в кампании");
        if (progressionIndex(r.levelId) > progressionIndex(state.level)) return bad(`уровень ${r.levelId} ещё не открыт`);
      }
      if (ctx.counter("win", day) >= DAY_CAPS.win) return bad("суточный потолок побед");
      const reward = winReward(r.levelId, stars);
      ctx.bump("win", day, 1);
      return {
        ok: true,
        action: {
          t: "win",
          result: {
            levelId: r.levelId,
            stars,
            score: clampInt(r.score, 0, SCORE_CAP),
            cascade: clampInt(r.cascade, 0, RUN.cascade),
          },
          coins: reward.coins,
          gems: reward.gems,
          xp: reward.xp,
          eventPoints: reward.eventPoints,
          eventId: eventId(day),
        },
      };
    }

    case "fail": {
      // Поражение не даёт ни звёзд, ни защиты сверх серии: куш редьюсер считает
      // сам по номеру уровня. Номер обязан быть настоящим и открытым, иначе
      // защита ушла на выдуманный уровень.
      const id = Number(action.levelId);
      if (!Number.isInteger(id) || id < 1) return bad("уровень не выбран");
      if (id >= EVENT_LEVEL_MIN) {
        if (id !== eventLevel(ctx.now).id) return bad("ивент-уровень не сегодняшний");
      } else {
        if (progressionIndex(id) < 0) return bad("такого уровня нет в кампании");
        if (progressionIndex(id) > progressionIndex(state.level)) return bad(`уровень ${id} ещё не открыт`);
      }
      // Куш за поражение платит редьюсер, значит ветка стала печатать монеты:
      // без счётчика бесконечные «сдался» на последнем открытом уровне кормили бы
      // быстрее честных побед.
      if (ctx.counter("fail", day) >= DAY_CAPS.fail) return bad("суточный потолок поражений");
      ctx.bump("fail", day, 1);
      return { ok: true, action: { t: "fail", levelId: id } };
    }

    case "runStats": {
      const s = action.stats;
      if (!s || typeof s !== "object") return bad("статистика забега повреждена");
      const collected: Partial<Record<TileKind, number>> = {};
      for (const kind of ALL_KINDS) {
        const n = clampInt((s.collected as Record<string, unknown> | undefined)?.[kind], 0, RUN.perTile);
        if (n > 0) collected[kind] = n;
      }
      return {
        ok: true,
        action: {
          t: "runStats",
          stats: {
            collected,
            blockers: clampInt(s.blockers, 0, RUN.blockers),
            specials: clampInt(s.specials, 0, RUN.specials),
            boosters: clampInt(s.boosters, 0, RUN.boosters),
            bestCascade: clampInt(s.bestCascade, 0, RUN.cascade),
            won: !!s.won,
          },
        },
      };
    }

    case "buy": {
      const offer = action.offer;
      if (!offer || typeof offer.id !== "string") return bad("оффер не выбран");
      const shop = dailyOffers(day).find((o) => o.id === action.id);
      if (shop) {
        // Витрина дня известна серверу: цена и содержимое берутся оттуда, а не из запроса.
        if (shop.limit > 0 && (state.purchases[shop.id] ?? 0) >= shop.limit) return bad(`оффер «${shop.title}» уже взят`);
        const over = shop.grant.boosters ? stockOver(state, shop.grant.boosters) : null;
        if (over) return bad(over);
        if (state.coins < (shop.price.coins ?? 0) || state.gems < (shop.price.gems ?? 0)) return bad("не хватает монет или кристаллов");
        return {
          ok: true,
          action: { t: "buy", offer: { ...shop.grant, id: shop.id, kind: shop.kind }, price: shop.price, id: shop.id },
        };
      }
      if (offer.kind === "booster" && action.id.startsWith("b-")) {
        // Прямая покупка из панели бустеров: количество умножается на цену прайса,
        // иначе девять молотков уходили бы по цене одного.
        const entries = Object.entries(offer.boosters ?? {});
        if (!entries.length) return bad("в оффере нет бустеров");
        const boosters: Record<string, number> = {};
        for (const [kind, count] of entries) {
          const price = BOOSTER_PRICE[kind as BoosterKind];
          if (!price || !Number.isInteger(count)) return bad("бустера нет в ценах");
          boosters[kind] = clampInt(count, 1, 9);
        }
        const over = stockOver(state, boosters);
        if (over) return bad(over);
        let coins = 0;
        let gems = 0;
        for (const [kind, count] of Object.entries(boosters)) {
          coins += (BOOSTER_PRICE[kind as BoosterKind].coins ?? 0) * count;
          gems += (BOOSTER_PRICE[kind as BoosterKind].gems ?? 0) * count;
        }
        if (state.coins < coins || state.gems < gems) return bad("не хватает монет или кристаллов");
        return { ok: true, action: { t: "buy", offer: { id: action.id, kind: "booster", boosters }, price: { coins, gems }, id: action.id } };
      }
      return bad("оффера нет на витрине сегодня");
    }

    case "claimChest": {
      const gift = chests().find((c) => c.starsAt === action.starsAt);
      if (!gift) return bad("подарка с такими звёздами нет");
      // Веха считается по звёздам кампейна: без проверки сундуки забирались бы
      // сразу после переноса сейва, ещё без единой звезды на карте.
      if (state.chests.includes(gift.starsAt)) return bad("подарок уже взят");
      if (totalStars(state) < gift.starsAt) return bad("мало звёзд для подарка");
      return { ok: true, action: { t: "claimChest", starsAt: gift.starsAt, coins: gift.coins, gems: gift.gems } };
    }

    case "watchAd": {
      if (ctx.counter("watchAd", day) >= DAY_CAPS.watchAd) return bad("суточный потолок рекламы");
      ctx.bump("watchAd", day, 1);
      return { ok: true, action: { t: "watchAd", coins: clampInt(action.coins, 0, WATCH_AD_CAP) } };
    }

    case "share": {
      if (ctx.counter("share", day) >= DAY_CAPS.share) return bad("суточный потолок «поделиться»");
      ctx.bump("share", day, 1);
      return { ok: true, action: { t: "share", coins: clampInt(action.coins, 0, SHARE_COINS) } };
    }

    case "spinWheel": {
      const prizes = wheelPrizes(day);
      // Сектор выбирает сервер по числу из секретного ключа: джекпот больше нельзя
      // достать подстановкой приза в запрос. Номер спина — суточный счётчик.
      const ordinal = ctx.counter("wheel", day);
      const prize = prizes[pickWheelIndex(ctx.random(`spin:${day}:${ordinal}`), prizes)];
      if (!samePrize(prize, action.prize)) return bad("сектор не совпал с серверным");
      if (action.free) {
        // Бесплатный спин — раз в сутки. Без этой строки повторный «бесплатный»
        // проходил проверку и двигал номер спина, ничего не платя: номера можно
        // было перебрать до джекпотного сектора, а купить его уже за кристаллы.
        if (state.wheelDay === day) return bad("бесплатный спин уже взят");
      } else {
        if (ctx.counter("wheelPaid", day) >= DAY_CAPS.wheelPaid) return bad("суточный потолок платных спинов");
        if (state.gems < WHEEL_SPIN_GEMS) return bad("не хватает кристаллов на спин");
        ctx.bump("wheelPaid", day, 1);
      }
      ctx.bump("wheel", day, 1);
      return { ok: true, action: { t: "spinWheel", free: !!action.free, gemsCost: action.free ? 0 : WHEEL_SPIN_GEMS, prize } };
    }

    case "settings": {
      const patch = action.patch ?? {};
      const out: Partial<Pick<MetaState, "sound" | "music" | "hints" | "theme">> = {};
      if (typeof patch.sound === "boolean") out.sound = patch.sound;
      if (typeof patch.music === "boolean") out.music = patch.music;
      if (typeof patch.hints === "boolean") out.hints = patch.hints;
      if (patch.theme === "light" || patch.theme === "dark") out.theme = patch.theme;
      return { ok: true, action: { t: "settings", patch: out } };
    }

    case "seenStory":
    case "seenPromo":
      return { ok: true, action: { ...action, id: String(action.id).slice(0, 64) } };

    // Календарь входов: из запроса берётся только номер слота, награда и цена
    // выкупа — из таблицы. Раньше сумму диктовал клиент.
    case "claimCheckIn": {
      const today = checkInToday(ctx.now);
      if (!Number.isInteger(action.day) || action.day < 1 || action.day > CHECKIN_DAYS) return bad("дня нет в календаре");
      if (action.day > today) return bad("день ещё не пришёл");
      const row = checkInTable()[action.day - 1];
      const cost = action.day === today ? 0 : CHECKIN_CATCHUP;
      if (cost > 0 && state.coins < cost) return bad("не хватает монет на выкуп");
      return { ok: true, action: { t: "claimCheckIn", day: row.day, coins: row.coins, gems: row.gems, booster: row.booster, count: row.count, cost } };
    }

    // Боевой пропуск: тир проверяется по заработанному опыту, награда — по таблице
    // сезона, премиум-колонка — только у купленного пропуска.
    case "claimPass": {
      const raw = Math.trunc(Number(action.tier));
      const premium = raw < 0 || !!action.premium;
      const tier = Math.abs(raw);
      if (!Number.isInteger(tier) || tier < 1 || tier > SEASON_TIERS) return bad("тира нет в пропуске");
      if (tierForXp(state.passXp) < tier) return bad("тир ещё не заработан по опыту");
      if (premium && !state.passPremium) return bad("премиум-колонка не куплена");
      const src = (premium ? passTiers()[tier - 1].premium : passTiers()[tier - 1].free) as { coins: number; gems?: number; booster?: string };
      return { ok: true, action: { t: "claimPass", tier: premium ? -tier : tier, coins: src.coins, gems: src.gems ?? 0, booster: src.booster, premium } };
    }

    // Марафон: ступень открывается очками, награда — из таблицы цикла.
    case "claimEvent": {
      const step = eventSteps().find((s) => s.step === action.step);
      if (!step) return bad("ступени нет в марафоне");
      if (state.eventId !== eventId(day)) return bad("марафон уже сменился");
      if (state.eventPoints < step.points) return bad("очков марафона не хватает");
      return { ok: true, action: { t: "claimEvent", step: step.step, coins: step.coins, gems: step.gems, booster: step.booster, eventId: eventId(day) } };
    }

    // Coin Rush: результат платится только за начатый сегодня забег и не чаще
    // числа забегов в сутки — иначе один `rushResult` повторялся бы бесконечно.
    case "rushResult": {
      if (state.coinRushDay !== day && (state.purchases[`rush-ad-${day}`] ?? 0) < 1) return bad("забег сегодня не начат");
      if (ctx.counter("rush", day) >= RUSH_MAX) return bad("суточный потолок забегов");
      ctx.bump("rush", day, 1);
      return { ok: true, action };
    }

    case "adEnergy": {
      if (ctx.counter("adEnergy", day) >= DAY_CAPS.adEnergy) return bad("суточный потолок рекламы энергии");
      ctx.bump("adEnergy", day, 1);
      return { ok: true, action };
    }

    case "topUpEnergy": {
      if (state.gems < ENERGY_REFILL_GEMS) return bad("не хватает кристаллов на дозаправку");
      return { ok: true, action };
    }

    default:
      // Остальные действия редьюсер уже проверяет сам: награды он берёт из своих
      // таблиц, а суточные и сезонные метки ставит по своему час.
      return { ok: true, action };
  }
}

/**
 * Прогон очереди действий от серверного сейва. Порядок сохраняется, каждое
 * действие либо применяется, либо отклоняется с причиной — целиком батч не ломается.
 */
export function applyActions(start: MetaState, items: QueuedAction[], ctx: SyncCtx, baseRev = 0): ApplyResult {
  let state = start;
  let rev = baseRev;
  let applied = 0;
  let skipped = 0;
  const rejected: { nid: string; reason: string }[] = [];
  const list = Array.isArray(items) ? items : [];

  for (const item of list.slice(0, MAX_BATCH)) {
    const nid = typeof item?.nid === "string" ? item.nid.slice(0, NID_MAX) : "";
    if (!nid) {
      rejected.push({ nid: "", reason: "у действия нет идентификатора" });
      continue;
    }
    if (ctx.seen(nid)) {
      skipped += 1;
      continue;
    }
    ctx.remember(nid);
    const verdict = sanitize(item.action, state, ctx);
    if (!verdict.ok) {
      rejected.push({ nid, reason: verdict.reason });
      continue;
    }
    state = reduce(state, verdict.action, ctx.now);
    rev += 1;
    applied += 1;
  }

  if (list.length > MAX_BATCH) {
    rejected.push({ nid: "", reason: `действий больше предела (${MAX_BATCH}) — остаток не принят` });
  }

  return { state, rev, applied, skipped, rejected };
}

/**
 * Приём локального сейва при первом переносе: числа зажимаются в разумные
 * пределы, чтобы чужая копия не приезжала с миллионом кристаллов. Зажимается не
 * только валюта: перенесённый сейв умеет принести и готовый запас бустеров,
 * опыт пропуска, очки марафона, срок Чертога и чужие задания — всё это либо
 * режется до табличного предела, либо строится заново из своих таблиц.
 */
export function clampSnapshot(raw: MetaState, now: number): MetaState {
  const state = normalize(raw, now);
  state.coins = clampInt(state.coins, 0, 5_000_000);
  state.gems = clampInt(state.gems, 0, 100_000);
  state.crowns = clampInt(state.crowns, 0, 1_000);
  // Фронтир — id на тропе, а не число: id идут не по порядку прохождения, поэтому
  // выдуманный номер зажимаем в конец кампании, а не в «самый большой id».
  const level = Math.floor(Number(state.level));
  state.level = progressionIndex(level) >= 0 ? level : level > 1 ? LAST_LEVEL_ID : 1;
  state.energy = clampInt(state.energy, 0, ENERGY_MAX + 2);
  state.wins = clampInt(state.wins, 0, 1_000_000);
  state.totalScore = clampInt(state.totalScore, 0, 100_000_000);
  state.weekScore = clampInt(state.weekScore, 0, 100_000_000);
  state.bestCascade = clampInt(state.bestCascade, 0, 200);
  state.passXp = clampInt(state.passXp, 0, SEASON_TIERS * PASS_STEP);
  state.eventPoints = clampInt(state.eventPoints, 0, eventSteps()[eventSteps().length - 1].points);
  state.streak = clampInt(state.streak, 0, STREAK_CAP);
  state.streakBest = clampInt(state.streakBest, 0, STREAK_CAP);
  state.failStreak = clampInt(state.failStreak, 0, RESCUE_AT);
  state.coinRushBest = clampInt(state.coinRushBest, 0, COIN_RUSH_CAP);
  // Чертог с переноса не может быть дольше, чем одна покупка срока.
  const vip = Number(state.vipUntil);
  state.vipUntil = Number.isFinite(vip) && vip > now ? Math.min(vip, now + VIP_DAYS * DAY_MS) : null;
  const boosts: Record<string, number> = {};
  for (const [kind, n] of Object.entries(state.boosts)) {
    const price = BOOSTER_PRICE[kind as BoosterKind];
    if (price) boosts[kind] = clampInt(n, 0, price.max ?? 9);
  }
  state.boosts = boosts;
  const purchases: Record<string, number> = {};
  for (const [id, n] of Object.entries(state.purchases)) purchases[id] = clampInt(n, 0, PURCHASE_CAP);
  state.purchases = purchases;
  // Задания дня строятся заново: награда берётся из таблицы, а не из перенесённого
  // сейва. Отметка «забрано» переносится, чтобы сундук не выдать дважды.
  const carried = state.quests;
  state.quests = dailyQuests(dayIndex(now)).map((q) => ({ ...q, claimed: !!carried.find((x) => x?.id === q.id)?.claimed }));
  // Звёзды вне тропы кампейна не переносим: выдуманный номер открывал бы все
  // сундуки карты сразу после переноса сейва.
  const stars: Record<number, number> = {};
  for (const [id, n] of Object.entries(state.stars)) {
    const key = Number(id);
    if (progressionIndex(key) >= 0) stars[key] = clampInt(n, 0, 3);
  }
  state.stars = stars;
  return state;
}