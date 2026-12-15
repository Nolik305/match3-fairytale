import { useEffect, useState } from "react";
import { useMeta } from "../meta/useMeta";
import { energyCap, isVip, msToNextEnergy } from "../meta/save";
import { Icon } from "./Sprite";

function mmss(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function Chip({ kind, value, onClick, hint }: { kind: string; value: string; onClick?: () => void; hint?: string }) {
  return (
    <button className="chip shrink-0 whitespace-nowrap" onClick={onClick} disabled={!onClick} title={hint}>
      <span className="chip-icon grid h-[22px] w-[22px] place-items-center">
        <Icon kind={kind} px={22} />
      </span>
      <span>{value}</span>
      {onClick && <span className="on-gold ml-0.5 grid h-5 w-5 place-items-center rounded-full text-[13px]">+</span>}
    </button>
  );
}

/**
 * Шапка с валютами: счётчики энергии живут от реального времени — тик раз в
 * секунду нужен только пока шкала не полная.
 */
export function TopBar({ onAddCoins, onAddEnergy, className = "" }: { onAddCoins?: () => void; onAddEnergy?: () => void; className?: string }) {
  const { state } = useMeta();
  const [, tick] = useState(0);
  const cap = energyCap(state);
  useEffect(() => {
    if (state.energy >= cap) return;
    const at = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(at);
  }, [state.energy, cap]);

  const left = msToNextEnergy(state);
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <Chip kind="coin" value={state.coins.toLocaleString("ru-RU")} onClick={onAddCoins} hint="Монеты" />
      <Chip kind="gem" value={String(state.gems)} onClick={onAddCoins} hint="Кристаллы" />
      {(state.crowns > 0 || isVip(state)) && <Chip kind="crown" value={String(state.crowns)} hint="Короны — валюта Чертога" />}
      <Chip
        kind="energy"
        value={state.energy >= cap ? `${cap}` : `${state.energy} · ${mmss(left)}`}
        onClick={onAddEnergy}
        hint="Энергия"
      />
    </div>
  );
}
