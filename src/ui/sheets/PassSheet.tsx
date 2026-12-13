import { passTiers, tierForXp } from "../../meta/events";
import { useMeta } from "../../meta/useMeta";
import { Icon } from "../Sprite";
import { Sheet } from "../Sheet";

/** Боевой пропуск: опыт за победы, две колонки наград — обычная и премиум. */
export function PassSheet({ onClose }: { onClose: () => void }) {
  const { state, dispatch } = useMeta();
  const tiers = passTiers();
  const current = tierForXp(state.passXp);
  const nextTier = tiers[Math.min(tiers.length - 1, current)];
  const floorXp = current * 320;

  const claim = (tier: (typeof tiers)[number], premium: boolean): void => {
    const src = premium ? tier.premium : tier.free;
    dispatch({
      t: "claimPass",
      tier: premium ? -tier.tier : tier.tier,
      coins: src.coins,
      gems: src.gems ?? 0,
      booster: premium ? src.booster : undefined,
      premium,
    });
  };

  const claimed = (tier: number, premium: boolean): boolean => state.passClaimed.includes(premium ? -tier : tier);

  return (
    <Sheet title="Пропуск сказок" tone="sky" wide onClose={onClose}>
      <div className="mb-3 flex items-center gap-3">
        <span className="chip">
          <Icon kind="star" px={20} /> уровень {current}
        </span>
        <div className="bar flex-1">
          <i style={{ width: `${Math.min(100, ((state.passXp - floorXp) / Math.max(1, nextTier.xp - floorXp)) * 100)}%` }} />
        </div>
        <span className="text-[12px] font-black opacity-80">
          {state.passXp}/{nextTier.xp}
        </span>
      </div>

      {!state.passPremium && (
        <button
          className="btn btn-gold mb-3 w-full"
          disabled={state.gems < 12}
          onClick={() =>
            dispatch({ t: "buy", offer: { id: "pass:premium", kind: "pass", premium: true }, price: { gems: 12 }, id: "pass:premium" })
          }
        >
          Премиум · 12 ◆
        </button>
      )}

      <div className="no-scroll max-h-[52vh] overflow-y-auto">
        {tiers.map((tier) => {
          const open = current >= tier.tier;
          return (
            <div key={tier.tier} className="mb-2 flex items-center gap-2 rounded-[20px] border-2 border-white/12 bg-white/5 p-2">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-black/40 text-[13px] font-black text-gold-2">
                {tier.tier}
              </span>
              <button
                className="flex flex-1 items-center justify-between gap-2 rounded-2xl px-2 py-1 disabled:opacity-50"
                disabled={!open || claimed(tier.tier, false)}
                onClick={() => claim(tier, false)}
              >
                <span className="flex items-center gap-1 text-[13px] font-black">
                  <Icon kind="coin" px={22} /> +{tier.free.coins}
                </span>
                <span className="text-[11px] opacity-70">{claimed(tier.tier, false) ? "забрано" : "обычная"}</span>
              </button>
              <div className="h-8 w-px bg-white/15" />
              <button
                className={`flex flex-1 items-center justify-between gap-2 rounded-2xl px-2 py-1 ${state.passPremium ? "bg-gold/15" : "opacity-60"}`}
                disabled={!open || !state.passPremium || claimed(tier.tier, true)}
                onClick={() => claim(tier, true)}
              >
                <span className="flex items-center gap-1 text-[13px] font-black text-gold-2">
                  <Icon kind="gem" px={20} /> +{tier.premium.gems ?? 0}
                  {tier.premium.booster && <Icon kind={tier.premium.booster} px={20} />}
                </span>
                <span className="text-[11px] opacity-70">{state.passPremium ? "премиум" : "🔒"}</span>
              </button>
            </div>
          );
        })}
      </div>
    </Sheet>
  );
}
