import { BOOSTER_PRICE } from "../meta/economy";
import { useMeta } from "../meta/useMeta";
import { Icon } from "./Sprite";

/** Бустеры, которые применимы прямо в бою: «до старта» выбираются на предбоевом экране. */
export type RunBooster = "hammer" | "swap" | "shuffle" | "moves";

const IN_RUN: { kind: RunBooster; label: string }[] = [
  { kind: "hammer", label: "Молоток" },
  { kind: "swap", label: "Обмен" },
  { kind: "shuffle", label: "Переставить" },
  { kind: "moves", label: "+5 ходов" },
];

/**
 * Пояс бустеров в бою: свой бустер — тап, чужой — покупка за монеты в тот же тап.
 * Сцена сама решает, нужен ли ей прицел (молоток) или эффект мгновенный.
 */
export function BoosterBar({
  armed,
  onArm,
  onBuy,
}: {
  armed: RunBooster | null;
  onArm: (kind: RunBooster) => void;
  onBuy: (kind: RunBooster) => void;
}) {
  const { state } = useMeta();
  return (
    <div className="flex items-center justify-center gap-2 px-3 pb-2">
      {IN_RUN.map(({ kind, label }) => {
        const owned = state.boosts[kind] ?? 0;
        const price = BOOSTER_PRICE[kind].coins ?? 0;
        const affordable = state.coins >= price;
        return (
          <button
            key={kind}
            className={`relative grid h-[62px] w-[62px] place-items-center rounded-2xl border-2 transition ${
              armed === kind ? "border-gold bg-gold/25 -translate-y-1" : "border-white/20 bg-white/10"
            }`}
            onClick={() => (owned > 0 ? onArm(kind) : onBuy(kind))}
            title={owned > 0 ? label : `${label} · ${price} монет`}
          >
            <Icon kind={kind} px={34} />
            {owned > 0 ? (
              <span className="badge">{owned}</span>
            ) : (
              <span className={`absolute bottom-0.5 text-[11px] font-black ${affordable ? "text-gold-2" : "text-candy-2"}`}>
                {price}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
