import { useEffect, useState } from "react";
import { useMeta } from "../meta/useMeta";
import { ENERGY_MS, energyCap, isVip, msToNextEnergy } from "../meta/save";
import { Icon } from "./Sprite";

function mmss(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/**
 * Капсула валюты: гнездо с иконкой, число, при необходимости шкала и подпись.
 * Тоном (hud-coin / hud-gem / …) задаётся оправа — валюта читается по цвету
 * оправы быстрее, чем по подписи.
 */
function Chip({
  tone,
  kind,
  label,
  value,
  sub,
  fill,
  onClick,
}: {
  tone: string;
  kind: string;
  label: string;
  value: string;
  sub?: string;
  /** Заполнение шкалы 0…100; без шкалы — null. */
  fill?: number | null;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      className={`hud-chip ${tone}`}
      onClick={onClick}
      disabled={!onClick}
      title={sub ? `${label}: ${value} · ${sub}` : `${label}: ${value}`}
      aria-label={sub ? `${label}: ${value}, ${sub}` : `${label}: ${value}`}
    >
      <span className="hud-medal" aria-hidden="true">
        <Icon kind={kind} px={19} />
      </span>
      <span className="hud-stack">
        <span className="hud-value">{value}</span>
        {sub && <span className="hud-timer">{sub}</span>}
        {fill !== null && fill !== undefined && (
          <span className="hud-meter" aria-hidden="true">
            <i style={{ width: `${Math.round(fill * 100)}%` }} />
          </span>
        )}
      </span>
      {onClick && (
        <span className="hud-plus" aria-hidden="true">
          +
        </span>
      )}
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
  const full = state.energy >= cap;
  return (
    <div className={`hud-bar ${className}`}>
      <Chip tone="hud-coin" kind="coin" label="Монеты" value={state.coins.toLocaleString("ru-RU")} onClick={onAddCoins} />
      <Chip tone="hud-gem" kind="gem" label="Кристаллы" value={String(state.gems)} onClick={onAddCoins} />
      {(state.crowns > 0 || isVip(state)) && <Chip tone="hud-crown" kind="crown" label="Короны — валюта Чертога" value={String(state.crowns)} />}
      <Chip
        tone="hud-energy"
        kind="energy"
        label="Энергия"
        value={String(state.energy)}
        sub={full ? `макс ${cap}` : mmss(left)}
        fill={full ? 1 : 1 - left / ENERGY_MS}
        onClick={onAddEnergy}
      />
    </div>
  );
}
