import { useState } from "react";
import { progressionIndex } from "../game/levels";
import { AD_COINS, SHARE_COINS, ENERGY_REFILL_GEMS } from "../meta/economy";
import type { LoseReason } from "../game/types";
import { RESCUE_MOVES, STREAK_TIERS } from "../meta/save";
import { useMeta } from "../meta/useMeta";
import { share, showRewarded, haptic } from "../platform/vk";
import { Icon } from "./Sprite";
import { Sheet } from "./Sheet";

function Stars({ count }: { count: number }) {
  return (
    <div className="mb-2 flex justify-center gap-2">
      {[0, 1, 2].map((i) => (
        <span key={i} className={i < count ? "star-drop" : "opacity-25"} style={{ animationDelay: `${i * 160}ms` }}>
          <Icon kind="star" px={i === 1 ? 62 : 52} />
        </span>
      ))}
    </div>
  );
}

/** Победа: звёзды, награда и два крючка — «дальше» и «удвой за рекламу». */
export function WinSheet({
  levelId,
  stars,
  score,
  coins,
  gems,
  hasNext,
  nextLabel = "На карту →",
  onNext,
  onHome,
  onReplay,
  subtitle,
  finalLabel,
  hideReward,
}: {
  levelId: number;
  stars: number;
  score: number;
  coins: number;
  gems: number;
  hasNext: boolean;
  nextLabel?: string;
  onNext: () => void;
  onHome: () => void;
  onReplay: () => void;
  /** Чем заменить «уровень N» в подзаголовке (ивент-дни считают по-своему). */
  subtitle?: string;
  finalLabel?: string;
  /** Ивент уже пройден сегодня: награду не показываем — редьюсер её и не выдал. */
  hideReward?: boolean;
}) {
  const { state, dispatch } = useMeta();
  const [doubled, setDoubled] = useState(false);
  // Свежий забег стоит сердце: без него «Ещё раз» крутил бы уровень бесплатно.
  const canReplay = state.energy > 0 || state.rescueLevel === levelId;
  // Веха стрика начислена редьюсером на этом же побеге — показываем её один раз.
  const award = hideReward ? null : state.streakAward;
  const top = STREAK_TIERS[STREAK_TIERS.length - 1];
  const nextTier = state.streak < top.at ? STREAK_TIERS.find((t) => t.at > state.streak)?.at : Math.ceil((state.streak + 1) / top.at) * top.at;
  // Игрок видит номер узла на тропе, а id уровней идут не по порядку прохождения.
  const place = progressionIndex(levelId) + 1;
  return (
    <Sheet title="Уровень пройден!" onClose={onHome}>
      <Stars count={stars} />
      <p className="mb-3 text-center text-[15px] font-black text-gold-2">
        {score.toLocaleString("ru-RU")} очков · {subtitle ?? `уровень ${place}`}
      </p>
      {award && (
        <div className="inset mb-3 rounded-2xl px-3 py-2 text-center">
          <span className="flex items-center justify-center gap-1.5 text-[15px] font-black text-ember">
            <Icon kind="flame" px={24} /> Серия ×{award.at}!
          </span>
          <span className="mt-1 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[14px] font-black">
            <span className="flex items-center gap-1 text-gold-2">
              <Icon kind="coin" px={22} /> +{award.coins}
            </span>
            {award.gems > 0 && (
              <span className="flex items-center gap-1 text-sky">
                <Icon kind="gem" px={22} /> +{award.gems}
              </span>
            )}
            <span className="flex items-center gap-1">
              <Icon kind="crown" px={22} /> +{award.crowns}
            </span>
            {award.booster && (
              <span className="flex items-center gap-1">
                <Icon kind="star" px={20} /> бустер
              </span>
            )}
          </span>
        </div>
      )}
      {!award && nextTier && (
        <p className="mb-3 -mt-1 text-center text-[11px] opacity-60">
          <Icon kind="flame" px={13} /> до награды за серию ×{nextTier}: ещё {Math.max(1, nextTier - state.streak)}
        </p>
      )}
      {!hideReward && (
        <div className="mb-4 flex flex-wrap justify-center gap-3">
          <div className="card flex min-w-0 max-w-full items-center gap-2 px-3 py-2 [overflow-wrap:anywhere]">
            <Icon kind="coin" px={28} />
            <span className="min-w-0 text-[18px] font-black text-gold-2 [overflow-wrap:anywhere]">+{doubled ? coins * 2 : coins}</span>
          </div>
          {gems > 0 && (
            <div className="card flex min-w-0 max-w-full items-center gap-2 px-3 py-2 [overflow-wrap:anywhere]">
              <Icon kind="gem" px={28} />
              <span className="min-w-0 text-[18px] font-black text-sky [overflow-wrap:anywhere]">+{gems}</span>
            </div>
          )}
        </div>
      )}
      <div className="flex flex-col gap-2">
        {!doubled && !hideReward && (
          <button
            className="btn btn-mint"
            onClick={async () => {
              if (await showRewarded()) {
                dispatch({ t: "watchAd", coins });
                setDoubled(true);
                haptic("success");
              }
            }}
          >
            Удвоить за просмотр
          </button>
        )}
        {hasNext ? (
          <button className="btn btn-gold btn-lg btn-ready" onClick={onNext}>
            {nextLabel}
          </button>
        ) : (
          <button className="btn btn-gold btn-lg" onClick={onHome}>
            {finalLabel ?? "Кампания пройдена!"}
          </button>
        )}
        <div className="flex gap-2">
          <button
            className="btn btn-ghost min-w-0 flex-1 whitespace-normal px-3! [overflow-wrap:anywhere]"
            disabled={!canReplay}
            onClick={onReplay}
          >
            Ещё раз
          </button>
          <button className="btn btn-ghost min-w-0 flex-1 whitespace-normal px-3! [overflow-wrap:anywhere]" onClick={onHome}>
            В меню
          </button>
        </div>
        {!canReplay && (
          <p className="text-center text-[12px] opacity-60">
            <Icon kind="energy" px={15} /> Сердец нет — «Ещё раз» вернётся, когда накопится ♥.
          </p>
        )}
        <button
          className="btn btn-ghost"
          onClick={() => {
            void share("Сказочные кристаллы", `${place > 0 ? `${place} уровень` : "Терем дня"} — ${stars}★ и ${score} очков!`);
            dispatch({ t: "share", coins: SHARE_COINS });
          }}
        >
          Поделиться
        </button>
      </div>
    </Sheet>
  );
}

/** Поражение — не наказание: докупить ходы дешевле, чем начинать заново. */
export function LoseSheet({
  movesCost,
  rescued = false,
  toRescue = 0,
  lostBy = "moves",
  onContinue,
  onReplay,
  onHome,
}: {
  movesCost: number;
  /** Жетон защиты уже выдан на этот уровень. */
  rescued?: boolean;
  /** Сколько поражений осталось до защиты (0 — не считать). */
  toRescue?: number;
  /** Чем кончился забег: пустая шкала ходов или сгоревшая свеча. */
  lostBy?: LoseReason;
  onContinue: () => void;
  onReplay: () => void;
  onHome: () => void;
}) {
  const { state, dispatch } = useMeta();
  // «Заново» — это новая попытка, а значит сердце; жетон защиты платит вместо него.
  const canReplay = state.energy > 0 || rescued;
  const byCandle = lostBy === "candle";
  const byTime = lostBy === "time";
  return (
    <Sheet title={byCandle ? "Свеча догорела" : byTime ? "Время вышло" : "Ходы кончились"} tone="candy" onClose={onHome}>
      <p className="mb-4 text-center text-[15px] opacity-85">
        {byCandle
          ? "Фитиль догорел — и сказка кончилась бы раньше времени. Возьми пять ходов: свеча разгорится заново, и её можно будет потушить."
          : byTime
            ? "Песок из часовой башни просыпался быстрее, чем собирались очки. Возьми тридцать секунд сверху — и добей цель."
            : "Чуть-чуть не хватило. Возьми пять ходов поверх — и добей цель."}
      </p>
      <div className="flex flex-col gap-2">
        <button className="btn btn-gold btn-lg" disabled={state.coins < movesCost} onClick={onContinue}>
          {byCandle ? "+5 ходов, свеча заново" : byTime ? "+30 секунд" : "+5 ходов"} · {movesCost} монет
        </button>
        <div className="flex gap-2">
          <button
            className="btn btn-mint min-w-0 flex-1 whitespace-normal px-3! [overflow-wrap:anywhere]"
            onClick={async () => {
              if (await showRewarded()) dispatch({ t: "watchAd", coins: AD_COINS });
            }}
          >
            Реклама · +{AD_COINS}
          </button>
          <button
            className="btn btn-ghost min-w-0 flex-1 whitespace-normal px-3! [overflow-wrap:anywhere]"
            disabled={state.gems < ENERGY_REFILL_GEMS}
            onClick={() => dispatch({ t: "topUpEnergy" })}
          >
            ♥ ∞ · {ENERGY_REFILL_GEMS} ◆
          </button>
        </div>
        <div className="flex gap-2">
          <button
            className="btn btn-ghost min-w-0 flex-1 whitespace-normal px-3! [overflow-wrap:anywhere]"
            disabled={!canReplay}
            onClick={onReplay}
          >
            Заново
          </button>
          <button className="btn btn-ghost min-w-0 flex-1 whitespace-normal px-3! [overflow-wrap:anywhere]" onClick={onHome}>
            В меню
          </button>
        </div>
      </div>
      {rescued ? (
        <p className="mt-3 rounded-2xl bg-gold/15 p-3 text-center text-[13px] leading-snug text-gold-2">
          <Icon kind="shield" px={16} /> Включилась защита автора: следующая попытка бесплатно и {byTime ? "с +30 секундами" : `с +${RESCUE_MOVES} ходами`}.
        </p>
      ) : toRescue > 0 && toRescue < 3 ? (
        <p className="mt-3 text-center text-[12px] opacity-60">
          Ещё {toRescue === 1 ? "одно поражение" : toRescue === 2 ? "два поражения" : `${toRescue} поражения`} — и включим защиту автора.
        </p>
      ) : (
        <p className="mt-3 text-center text-[12px] opacity-60">Сердца копятся сами: +1 ♥ каждые 10 минут, а пара сердец — за рекламу.</p>
      )}
    </Sheet>
  );
}
