import { canBuy, ENERGY_REFILL_GEMS, AD_COINS, SHARE_COINS } from "../../meta/economy";
import { dailyOffers, type Offer } from "../../meta/events";
import { energyCap, isVip, STREAK_TIERS, VIP_COST, VIP_DAYS, VIP_STIPEND } from "../../meta/save";
import { useMeta } from "../../meta/useMeta";
import { showRewarded, haptic, share } from "../../platform/vk";
import { Icon } from "../Sprite";
import { Sheet } from "../Sheet";

function OfferCard({ offer, onBuy, bought, disabled }: { offer: Offer; onBuy: () => void; bought: number; disabled: boolean }) {
  const price = offer.price;
  return (
    <article className={`card relative flex min-w-0 flex-col gap-2 p-3 ${offer.hot ? "hot-ring shine" : ""}`}>
      <div className="flex min-w-0 items-center gap-2">
        <Icon kind={offer.icon.replace(/^ic_/, "")} px={38} className="shrink-0" />
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <h3 className="text-[15px] font-black leading-tight">{offer.title}</h3>
          <p className="text-[12px] opacity-70">{offer.note}</p>
        </div>
        {offer.limit > 0 && <span className="badge">{Math.max(0, offer.limit - bought)}</span>}
      </div>
      <div className="flex flex-wrap gap-1 text-[12px] font-black">
        {offer.grant.coins ? (
          <span className="chip min-w-0 max-w-full flex-wrap [overflow-wrap:anywhere]">
            <Icon kind="coin" px={18} /> +{offer.grant.coins}
          </span>
        ) : null}
        {offer.grant.gems ? (
          <span className="chip min-w-0 max-w-full flex-wrap [overflow-wrap:anywhere]">
            <Icon kind="gem" px={18} /> +{offer.grant.gems}
          </span>
        ) : null}
        {Object.entries(offer.grant.boosters ?? {}).map(([kind, n]) => (
          <span key={kind} className="chip min-w-0 max-w-full flex-wrap [overflow-wrap:anywhere]">
            <Icon kind={kind} px={18} /> +{n}
          </span>
        ))}
      </div>
      <button className="btn btn-gold w-full" disabled={disabled} onClick={onBuy}>
        {price.coins ? `${price.coins} монет` : ""}
        {price.coins && price.gems ? " · " : ""}
        {price.gems ? `${price.gems} ◆` : ""}
      </button>
    </article>
  );
}

/**
 * Витрина за игровые валюты. VK-платежи здесь не подключены намеренно:
 * каталог требует договор и проверку, а геймплей не должен от них зависеть.
 */
export function ShopSheet({ onClose }: { onClose: () => void }) {
  const { state, dispatch } = useMeta();
  const offers = dailyOffers();

  const buy = (offer: Offer): void => {
    dispatch({ t: "buy", offer: { ...offer.grant, id: offer.id, kind: offer.kind }, price: offer.price, id: offer.id });
    haptic("success");
  };

  return (
    <Sheet title="Лавка сказок" wide onClose={onClose}>
      <div className="mb-3 grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))] gap-2">
        {offers.map((offer) => {
          const bought = state.purchases[offer.id] ?? 0;
          const spent = offer.limit > 0 && bought >= offer.limit;
          return (
            <OfferCard
              key={offer.id}
              offer={offer}
              bought={bought}
              disabled={spent || !canBuy(state, offer.price, { limit: offer.limit, owned: bought })}
              onBuy={() => buy(offer)}
            />
          );
        })}
      </div>

      <div className="card mb-3 p-3">
        <div className="mb-2 flex min-w-0 flex-wrap items-center gap-2">
          <Icon kind="key" px={34} className="shrink-0" />
          <div className="min-w-0 flex-[1_1_160px] [overflow-wrap:anywhere]">
            <h3 className="text-[15px] font-black">Чертог</h3>
            <p className="text-[12px] opacity-70">
              {isVip(state)
                ? `Жалованье идёт до ${new Date(state.vipUntil ?? 0).toLocaleDateString("ru-RU")}.`
                : "Короны не продаются — только сериями побед. Коллекция: " + STREAK_TIERS.map((t) => `×${t.at}`).join(", ") + "."}
            </p>
          </div>
          <span className="chip min-w-0 max-w-full flex-wrap">
            <Icon kind="crown" px={20} /> <span className="min-w-0 [overflow-wrap:anywhere]">{state.crowns}</span>
          </span>
        </div>
        <div className="mb-2 flex min-w-0 flex-wrap gap-1 text-[12px] font-black">
          <span className="chip min-w-0 max-w-full flex-wrap">
            <Icon kind="energy" px={18} /> +2 ♥ к потолку
          </span>
          <span className="chip min-w-0 max-w-full">
            <Icon kind="pouch" px={18} className="shrink-0" />
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">жалованье: {VIP_STIPEND.coins} монет и {VIP_STIPEND.gems} ◆ в день</span>
          </span>
        </div>
        <button
          className={`btn min-w-0 w-full flex-wrap whitespace-normal ${isVip(state) ? "btn-mint" : "btn-gold"}`}
          disabled={state.crowns < VIP_COST}
          onClick={() => {
            dispatch({ t: "buyVip" });
            haptic("success");
          }}
        >
          {isVip(state) ? "Продлить" : "Открыть"} · {VIP_COST} <Icon kind="crown" px={20} /> · {VIP_DAYS} дн.
        </button>
      </div>

      <div className="card min-w-0 p-3">
        <h3 className="mb-2 text-[15px] font-black">Бесплатно</h3>
        <div className="flex min-w-0 flex-wrap gap-2">
          <button
            className="btn btn-mint min-w-0 max-w-full flex-wrap whitespace-normal [overflow-wrap:anywhere]"
            onClick={async () => {
              if (await showRewarded()) dispatch({ t: "watchAd", coins: AD_COINS });
            }}
          >
            <Icon kind="bolt" px={22} /> Реклама · +{AD_COINS}
          </button>
          <button
            className="btn btn-sky min-w-0 max-w-full flex-wrap whitespace-normal [overflow-wrap:anywhere]"
            onClick={() => {
              void share("Сказочные кристаллы", "Три в ряд с русскими сказками — играй со мной!");
              dispatch({ t: "share", coins: SHARE_COINS });
            }}
          >
            Поделиться · +1 ◆
          </button>
          <button
            className="btn btn-mint min-w-0 max-w-full flex-wrap whitespace-normal [overflow-wrap:anywhere]"
            disabled={state.energy >= energyCap(state)}
            onClick={async () => {
              if (await showRewarded()) dispatch({ t: "adEnergy" });
            }}
          >
            <Icon kind="energy" px={22} /> Реклама · +2 ♥
          </button>
          <button
            className="btn btn-ghost min-w-0 max-w-full flex-wrap whitespace-normal [overflow-wrap:anywhere]"
            disabled={state.gems < ENERGY_REFILL_GEMS || state.energy >= energyCap(state)}
            onClick={() => dispatch({ t: "topUpEnergy" })}
          >
            <Icon kind="energy" px={22} /> Все ♥ · {ENERGY_REFILL_GEMS} ◆
          </button>
        </div>
      </div>
    </Sheet>
  );
}
