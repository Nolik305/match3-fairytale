import { useEffect, useRef } from "react";
import { passTiers, SEASON_NAME, seasonEndsAt, tierProgress, PREMIUM_PASS_PRICE } from "../../meta/events";
import { DAY_MS } from "../../meta/save";
import { useMeta } from "../../meta/useMeta";
import { Icon } from "../Sprite";
import { Sheet } from "../Sheet";

/**
 * Сезонный пропуск: 20 тиров на три недели, опыт капает с побед, заданий и
 * входов. Колодка горизонтальная — так читается «путь сезона», а финальный
 * тир работает витриной: до него хочется дойти.
 */
export function PassSheet({ onClose }: { onClose: () => void }) {
  const { state, dispatch } = useMeta();
  const tiers = passTiers();
  const { level, into, step, maxed } = tierProgress(state.passXp);
  const daysLeft = Math.max(0, Math.ceil((seasonEndsAt() - Date.now()) / DAY_MS));
  const track = useRef<HTMLDivElement | null>(null);

  // Приходим и сразу видим текущий тир: двадцать колонок вправо тащить никто не должен.
  useEffect(() => {
    const el = track.current?.querySelector("[data-current]");
    el?.scrollIntoView({ inline: "center", block: "nearest" });
  }, []);

  const claim = (tier: number, premium: boolean): void => {
    const src = premium ? tiers[tier - 1].premium : tiers[tier - 1].free;
    dispatch({
      t: "claimPass",
      tier: premium ? -tier : tier,
      coins: src.coins,
      gems: src.gems ?? 0,
      booster: src.booster,
      premium,
    });
  };

  const claimed = (tier: number, premium: boolean): boolean => state.passClaimed.includes(premium ? -tier : tier);

  const slot = (tier: number, premium: boolean) => {
    const src = premium ? tiers[tier - 1].premium : tiers[tier - 1].free;
    const open = level >= tier;
    const taken = claimed(tier, premium);
    const lockedCol = premium && !state.passPremium;
    const ready = open && !taken && !lockedCol;
    return (
      <button
        className={`flex w-full flex-col items-center gap-0.5 rounded-2xl border-2 px-1 py-2 text-[11px] font-black ${
          taken
            ? "border-mint/60 bg-mint/15 opacity-70"
            : ready
              ? "border-gold/70 bg-gold/15"
              : lockedCol
                ? "border-white/60 bg-white/40 opacity-55"
                : "border-white/60 bg-white/50 opacity-60"
        }`}
        disabled={!ready}
        onClick={() => claim(tier, premium)}
      >
        {src.booster && <Icon kind={src.booster} px={24} />}
        <span className="flex items-center gap-1 text-gold-2">
          <Icon kind="coin" px={16} />
          {src.coins}
        </span>
        {(src.gems ?? 0) > 0 && (
          <span className="flex items-center gap-1 text-sky">
            <Icon kind="gem" px={14} />
            {src.gems}
          </span>
        )}
        <span className="opacity-70">{taken ? "✓" : !open ? <Icon kind="lock" px={18} className="opacity-70" /> : lockedCol ? "премиум" : src.label}</span>
      </button>
    );
  };

  return (
    <Sheet title={SEASON_NAME} tone="sky" wide onClose={onClose}>
      <div className="mb-2 flex items-center gap-3">
        <span className="chip">
          <Icon kind="star" px={20} /> уровень {level}/{tiers.length}
        </span>
        <span className="text-[12px] font-black opacity-80">{maxed ? "сезон пройден" : `${into}/${step}`}</span>
        <span className="chip ml-auto text-candy">⏳ {daysLeft} дн.</span>
      </div>
      <div className="bar mb-3 h-2 w-full">
        <i style={{ width: `${maxed ? 100 : (into / step) * 100}%` }} />
      </div>

      <p className="mb-3 text-[12px] opacity-75">
        Опыт — за победы, ежедневные задания и входы в календарь. Сезон обнулится сам, награды до конца сезона не сгорают, если забраны.
      </p>

      {!state.passPremium && (
        <button
          className="btn btn-gold mb-3 w-full"
          disabled={state.gems < PREMIUM_PASS_PRICE}
          onClick={() =>
            dispatch({
              t: "buy",
              offer: { id: "pass:premium", kind: "pass", premium: true },
              price: { gems: PREMIUM_PASS_PRICE },
              id: "pass:premium",
            })
          }
        >
          Премиум сезона · {PREMIUM_PASS_PRICE} ◆
        </button>
      )}

      <div ref={track} className="no-scroll mb-2 flex gap-2 overflow-x-auto pb-2">
        {tiers.map((t) => (
          <div key={t.tier} data-current={t.tier === Math.min(tiers.length, level + 1) ? true : undefined} className="flex w-[112px] shrink-0 flex-col gap-1">
            <div
              className={`grid h-8 place-items-center rounded-xl text-[13px] font-black ${
                level >= t.tier ? "bg-gold text-ink" : t.tier === tiers.length ? "bg-candy text-white" : "bg-ink/80 text-white"
              }`}
            >
              {t.tier === tiers.length ? "★ " : ""}
              {t.tier}
            </div>
            {slot(t.tier, false)}
            {slot(t.tier, true)}
          </div>
        ))}
      </div>
      <div className="text-center text-[11px] opacity-55">До конца сезона — {daysLeft} дн., потом тир и колонки начнутся заново.</div>
    </Sheet>
  );
}
