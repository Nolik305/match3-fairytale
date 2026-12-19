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
 * На уровнях «на время» бустер «+ходы» скрыт: ходы там бесконечны.
 */
export function BoosterBar({
  armed,
  onArm,
  onBuy,
  timed = false,
}: {
  armed: RunBooster | null;
  onArm: (kind: RunBooster) => void;
  onBuy: (kind: RunBooster) => void;
  timed?: boolean;
}) {
  const { state } = useMeta();
  const bar = timed ? IN_RUN.filter(({ kind }) => kind !== "moves") : IN_RUN;
  return (
    <div className="flex shrink-0 items-center justify-center gap-2 px-3 pb-safe">
      {bar.map(({ kind, label }) => {
        const owned = state.boosts[kind] ?? 0;
        const price = BOOSTER_PRICE[kind].coins ?? 0;
        const affordable = state.coins >= price;
        return (
          <button
            key={kind}
            className={`relative grid h-[62px] w-[62px] place-items-center rounded-2xl border-2 transition ${
              armed === kind ? "border-gold bg-gold/40 -translate-y-1" : "b-line soft"
            }`}
            onClick={() => (owned > 0 ? onArm(kind) : onBuy(kind))}
            title={owned > 0 ? label : `${label} · ${price} монет`}
          >
            <Icon kind={kind} px={34} />
            {owned > 0 ? (
              <span className="badge">{owned}</span>
            ) : (
              <span className={`absolute bottom-0.5 text-[11px] font-black ${affordable ? "text-gold-2" : "text-candy"}`}>
                {price}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
