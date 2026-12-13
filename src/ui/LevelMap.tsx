import { useState } from "react";
import { CHAPTERS, levelsOfChapter } from "../game/levels";
import type { LevelDef } from "../game/types";
import { chests } from "../meta/economy";
import { totalStars } from "../meta/save";
import { dailyPromos } from "../meta/events";
import { useMeta } from "../meta/useMeta";
import { DailySheet } from "./sheets/DailySheet";
import { EventSheet } from "./sheets/EventSheet";
import { PassSheet } from "./sheets/PassSheet";
import { SettingsSheet } from "./sheets/SettingsSheet";
import { ShopSheet } from "./sheets/ShopSheet";
import { Icon } from "./Sprite";
import { TopBar } from "./TopBar";

type Open = null | "daily" | "shop" | "event" | "pass" | "settings";

/** Положение узла на извилистой тропе главы: синус даёт «сказочную» дорожку. */
function nodePos(i: number): { left: number; top: number } {
  return { left: 50 + Math.sin(i * 1.05) * 30, top: 24 + i * 74 };
}

function ChapterBlock({
  chapter,
  unlocked,
  current,
  stars,
  onPlay,
}: {
  chapter: number;
  unlocked: number;
  current: number;
  stars: Record<number, number>;
  onPlay: (level: LevelDef) => void;
}) {
  const def = CHAPTERS.find((c) => c.id === chapter)!;
  const levels = levelsOfChapter(chapter);
  const height = 24 + levels.length * 74 + 30;
  const [from, to] = def.sky;
  const css = (n: number): string => `#${n.toString(16).padStart(6, "0")}`;
  return (
    <section className="relative mx-3 mb-4 overflow-hidden" style={{ height }}>
      <div
        className="absolute inset-0 rounded-[34px]"
        style={{ background: `linear-gradient(180deg, ${css(from)}22 0%, ${css(to)}55 100%), rgba(22,13,43,0.55)` }}
      />
      <header className="chapter-head relative z-10 mx-auto w-fit" style={{ background: `linear-gradient(180deg, ${css(from)}, ${css(to)})` }}>
        <div className="text-[18px]">{def.name}</div>
        <div className="text-[12px] opacity-80">{def.subtitle}</div>
      </header>
      <svg className="absolute inset-0 h-full w-full" viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden>
        <polyline
          points={levels.map((_, i) => `${nodePos(i).left},${nodePos(i).top}`).join(" ")}
          fill="none"
          stroke="rgba(255,233,168,0.45)"
          strokeWidth={2.5}
          strokeDasharray="4 4"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {levels.map((level, i) => {
        const isOpen = level.id <= unlocked;
        const done = (stars[level.id] ?? 0) > 0;
        const { left, top } = nodePos(i);
        return (
          <button
            key={level.id}
            className={`node absolute z-10 ${done ? "node-done" : ""} ${!isOpen ? "node-lock" : ""} ${level.id === current && isOpen ? "node-now" : ""}`}
            style={{ left: `${left}%`, top, transform: "translateX(-50%)" }}
            disabled={!isOpen}
            onClick={() => onPlay(level)}
            title={isOpen ? level.name : "Пройди предыдущий уровень"}
          >
            {isOpen ? level.id : "🔒"}
            {done && (
              <span className="absolute -bottom-4 left-1/2 flex -translate-x-1/2 gap-[1px] text-[10px] font-black text-gold">
                {"★".repeat(stars[level.id])}
              </span>
            )}
          </button>
        );
      })}
    </section>
  );
}

function Action({
  icon,
  glyph,
  label,
  badge,
  onClick,
  tone = "gold",
}: {
  icon?: string;
  glyph?: string;
  label: string;
  badge?: boolean;
  onClick: () => void;
  tone?: "gold" | "candy" | "mint" | "sky";
}) {
  const bg = { gold: "rgba(255,200,55,0.18)", candy: "rgba(255,95,162,0.18)", mint: "rgba(70,214,168,0.18)", sky: "rgba(122,212,255,0.18)" }[tone];
  return (
    <button
      className="relative grid h-[74px] w-full place-items-center rounded-[22px] border-2 border-white/20 text-[11px] font-black"
      style={{ background: bg }}
      onClick={onClick}
    >
      {icon ? <Icon kind={icon} px={32} /> : <span className="text-[28px] leading-[32px]">{glyph}</span>}
      <span className="mt-0.5">{label}</span>
      {badge && <span className="badge" />}
    </button>
  );
}

export function LevelMap({ onPlay }: { onPlay: (level: LevelDef) => void }) {
  const { state, dispatch } = useMeta();
  const [open, setOpen] = useState<Open>(null);
  const stars = totalStars(state);
  const dailyAvailable = !state.dailyAt || new Date(state.dailyAt).toDateString() !== new Date().toDateString();
  const gifts = chests().filter((c) => c.starsAt <= stars + 15).slice(0, 5);

  return (
    <div className="flex h-dvh flex-col">
      <header className="px-3 pt-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h1 className="title-3d text-[22px] leading-none">Сказочные кристаллы</h1>
            <p className="text-[12px] opacity-70">★ {stars} · пройдено {state.wins}</p>
          </div>
          <TopBar
            onAddCoins={() => setOpen("shop")}
            onAddEnergy={() => setOpen("shop")}
          />
        </div>
        <div className="mt-2 grid grid-cols-5 gap-2">
          <Action icon="gift" label="Ежедневка" badge={dailyAvailable} onClick={() => setOpen("daily")} tone="candy" />
          <Action icon="chest" label="Магазин" onClick={() => setOpen("shop")} />
          <Action icon="trophy" label="Ивент" badge onClick={() => setOpen("event")} tone="mint" />
          <Action icon="star" label="Пропуск" badge={state.passPremium === false} onClick={() => setOpen("pass")} tone="sky" />
          <Action glyph="⚙" label="Настройки" onClick={() => setOpen("settings")} />
        </div>
      </header>

      <div className="no-scroll mt-2 flex shrink-0 gap-2 overflow-x-auto px-3 pb-1">
        {gifts.map((gift) => {
          const claimed = state.chests.includes(gift.starsAt);
          const ready = stars >= gift.starsAt;
          return (
            <button
              key={gift.starsAt}
              className={`shine relative flex shrink-0 items-center gap-2 rounded-[20px] border-2 px-3 py-2 ${
                ready && !claimed ? "hot-ring" : "border-white/15"
              } ${claimed ? "opacity-45" : ""}`}
              style={{ background: "rgba(13,6,28,0.5)" }}
              disabled={!ready || claimed}
              onClick={() => {
                dispatch({ t: "claimChest", starsAt: gift.starsAt, coins: gift.coins, gems: gift.gems });
              }}
              title={claimed ? "Уже открыт" : ready ? gift.label : `Нужно ${gift.starsAt} ★`}
            >
              <Icon kind="chest" px={30} />
              <span className="text-left text-[12px] font-black leading-tight">
                {gift.starsAt} ★<br />
                <span className="opacity-70">{claimed ? "открыт" : ready ? "забрать" : "закрыт"}</span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="no-scroll flex shrink-0 gap-2 overflow-x-auto px-3 pb-2">
        {dailyPromos().map((promo) => (
          <button
            key={promo.id}
            className="hot-ring relative flex w-[186px] shrink-0 items-center gap-2 overflow-hidden rounded-[22px] px-3 py-2 text-left"
            onClick={() => {
              dispatch({ t: "seenPromo", id: promo.id });
              setOpen(promo.icon === "ic_trophy" ? "event" : promo.icon === "ic_star" ? "pass" : "shop");
            }}
          >
            <Icon kind={promo.icon.replace(/^ic_/, "")} px={34} />
            <span className="text-[12px] font-black leading-tight">
              {promo.title}
              <br />
              <span className="opacity-70">{promo.sub}</span>
            </span>
          </button>
        ))}
      </div>

      <div className="no-scroll flex-1 overflow-y-auto pb-6">
        {CHAPTERS.map((c) => (
          <ChapterBlock key={c.id} chapter={c.id} unlocked={state.level} current={state.level} stars={state.stars} onPlay={onPlay} />
        ))}
      </div>

      {open === "daily" && <DailySheet onClose={() => setOpen(null)} />}
      {open === "shop" && <ShopSheet onClose={() => setOpen(null)} />}
      {open === "event" && <EventSheet onClose={() => setOpen(null)} />}
      {open === "pass" && <PassSheet onClose={() => setOpen(null)} />}
      {open === "settings" && <SettingsSheet onClose={() => setOpen(null)} />}
    </div>
  );
}
