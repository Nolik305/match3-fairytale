import { useEffect, useRef, useState } from "react";
import mapTrails from "./mapTrails.json";
import { CHAPTERS, levelsOfChapter } from "../game/levels";
import type { LevelDef } from "../game/types";
import { chests } from "../meta/economy";
import { checkInToday, totalStars, dayIndex } from "../meta/save";
import { showLeaderBoard } from "../platform/vk";
import { dailyPromos, eventLevel, passTiers, tierForXp } from "../meta/events";
import { useMeta } from "../meta/useMeta";
import { CoinRushSheet } from "./CoinRushSheet";
import { DailySheet } from "./sheets/DailySheet";
import { EventSheet } from "./sheets/EventSheet";
import { PassSheet } from "./sheets/PassSheet";
import { SettingsSheet } from "./sheets/SettingsSheet";
import { ShopSheet } from "./sheets/ShopSheet";
import { WheelSheet } from "./sheets/WheelSheet";
import { Icon } from "./Sprite";
import { TopBar } from "./TopBar";

type Open = null | "daily" | "shop" | "event" | "pass" | "settings" | "wheel" | "rush";

/** Отступ первой фишки тропы: под шапкой главы (73px) остаётся зазор. */
const TRAIL_TOP = 96;
const TRAIL_STEP = 74;

/** Глава → бесшовный тайл фона (tools/make-map-tile.mjs). Нет ключа — остаётся градиент. */
const MAP_ART: Record<number, string> = {
  1: "chapter1_garden",
  2: "chapter2_tower",
  3: "chapter3_forest",
  4: "chapter4_cave",
  5: "chapter5_shadow",
};

/** Съёмка с тайла: линия тропы, её полуширина и карта типов земли по сетке. */
type Trail = { outW: number; outH: number; cols: number; rows: number; ground: string; trail: number[]; half: number[] };
const MAP_TRAIL = mapTrails as Record<string, Trail>;

/** Ширина секции до первого замера: 390px минус mx-3, чтобы трога не прыгала на первом кадре. */
const DESIGN_SECTION_W = 366;

/** Декор главы: нарезан из raw_atlases/decor_*.mjs в public/assets/sprites. */
const DECOR: Record<number, string[]> = {
  1: ["dc_tree", "dc_rose", "dc_lantern", "dc_shroom", "dc_fence", "dc_fountain", "dc_willow", "dc_arch"],
  2: ["dc2_turret", "dc2_banner", "dc2_topiary", "dc2_rail", "dc2_crate", "dc2_mirror", "dc2_throne", "dc2_swing"],
  3: ["dc3_pine", "dc3_cabin", "dc3_stump", "dc3_fire", "dc3_fence", "dc3_rock", "dc3_logs", "dc3_bridge"],
  4: ["dc4_crystal", "dc4_stalag", "dc4_skull", "dc4_treasure", "dc4_torch", "dc4_egg", "dc4_chest", "dc4_rubble"],
  5: ["dc5_tower", "dc5_gargoyle", "dc5_crystal", "dc5_tree", "dc5_portal", "dc5_well", "dc5_banner", "dc5_arch"],
};

/** Как «живёт» каждая декорация: крона качается, фонтан пульсирует, фонарь дышит светом. */
const DECOR_ANIM: Record<string, string> = {
  dc_tree: "dc-sway",
  dc_willow: "dc-sway",
  dc_rose: "dc-sway",
  dc_arch: "dc-sway",
  dc_fountain: "dc-bob",
  dc_lantern: "dc-glow",
  dc_shroom: "dc-bob",
  dc2_banner: "dc-sway",
  dc2_topiary: "dc-sway",
  dc2_swing: "dc-sway",
  dc2_mirror: "dc-glow",
  dc3_pine: "dc-sway",
  dc3_cabin: "dc-glow",
  dc3_fire: "dc-glow",
  dc4_crystal: "dc-glow",
  dc4_torch: "dc-glow",
  dc4_treasure: "dc-glow",
  dc4_egg: "dc-bob",
  dc5_tree: "dc-sway",
  dc5_banner: "dc-sway",
  dc5_crystal: "dc-glow",
  dc5_portal: "dc-glow",
};

const sprite = (name: string): string => `${import.meta.env.BASE_URL}assets/sprites/${name}.png`;

/** Детерминированный шум: один уровень всегда в одном месте, без пересъёмки при ре-рендере. */
function rand(seed: number): number {
  const x = Math.sin(seed * 127.1) * 43758.5453;
  return x - Math.floor(x);
}

/** Положение узла: раньше — синус, теперь по нарисованной тропе (см. nodePos). */
const TRAIL_FALLBACK = 30;

/**
 * Обход кругового массива: тайл замкнут по вертикали, тропу интерполием по
 * т ∈ [0,1) без разрыва на шве.
 */
function cycle(arr: number[], t: number): number {
  const n = arr.length;
  const f = ((((t % 1) + 1) % 1) * n);
  const i = Math.floor(f);
  const k = f - i;
  return arr[i] * (1 - k) + arr[(i + 1) % n] * k;
}

/** Тип земли в точке тайла: x — доля ширины секции, y — доля высоты тайла. */
function groundAt(tr: Trail, x: number, y: number): string {
  const c = Math.max(0, Math.min(tr.cols - 1, Math.floor((((x % 1) + 1) % 1) * tr.cols)));
  const r = Math.max(0, Math.min(tr.rows - 1, Math.floor((((y % 1) + 1) % 1) * tr.rows)));
  return tr.ground[r * tr.cols + c];
}

/** Доля высоты тайла, которую занимает позиция y внутри секции. */
const tileT = (y: number, tileH: number): number => y / tileH;

/** Узел центруется по left через margin, поэтому тропу снимаем с его центра. */
const NODE_R = 31;

/** Узел стоит на тропе: без данных главы остаётся синусоидальная дорожка. */
function nodePos(i: number, tr: Trail | null, tileH: number): { left: number; top: number } {
  const top = TRAIL_TOP + i * TRAIL_STEP;
  if (!tr || !tileH) return { left: 50 + Math.sin(i * 1.05) * TRAIL_FALLBACK, top };
  return { left: cycle(tr.trail, tileT(top + NODE_R, tileH)) * 100, top };
}

/**
 * Посадка декора: только на траве/кустах, снаружи от тропы и целиком внутри
 * секции. Нет подходящего пятна — в этом пролёте реквизита не будет: пустой
 * газон выглядит естественно, дерево посреди пруда — нет.
 */
function decorSpot(
  levelId: number,
  tr: Trail,
  tileH: number,
  sectionW: number,
  nodeTop: number,
): { top: number; left: number; size: number; flip: boolean } | null {
  const size = 58 + Math.round(rand(levelId * 5.3) * 36);
  const w = size / sectionW;
  const first = rand(levelId * 7.7) > 0.5 ? 1 : -1;
  const y0 = nodeTop + TRAIL_STEP / 2;
  for (let attempt = 0; attempt < 6; attempt++) {
    const side = attempt % 2 === 0 ? first : -first;
    const push = 0.02 + Math.floor(attempt / 2) * 0.1;
    const y = y0 + (rand(levelId * 2.9 + attempt) - 0.5) * 26;
    const t = tileT(y, tileH);
    const x = cycle(tr.trail, t) + side * (cycle(tr.half, t) + w / 2 + push);
    if (x - w / 2 < 0.03 || x + w / 2 > 0.97) continue;
    const on = (px: number, py: number): boolean => {
      const g = groundAt(tr, px, py);
      return g === "." || g === "X";
    };
    const heel = t + size / 2 / tileH;
    if (!on(x - w * 0.34, heel) || !on(x, heel) || !on(x + w * 0.34, heel)) continue;
    if (!on(x, t - size / 2 / tileH)) continue;
    return { top: y - size / 2, left: x * 100, size, flip: side > 0 };
  }
  return null;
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
  const height = TRAIL_TOP + levels.length * TRAIL_STEP + 24;
  const [from, to] = def.sky;
  const css = (n: number): string => `#${n.toString(16).padStart(6, "0")}`;
  const art = MAP_ART[chapter];
  const tr = art ? MAP_TRAIL[art] ?? null : null;
  const pool = DECOR[chapter] ?? DECOR[1];
  const host = useRef<HTMLElement>(null);
  // Ширина секции нужна, чтобы переводить пиксели тропы в проценты: тайл
  // рисуется на всю ширину, поэтому его высота = ширина × пропорция PNG.
  const [sectionW, setSectionW] = useState(DESIGN_SECTION_W);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => setSectionW(Math.round(entries[0].contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const tileH = tr ? (sectionW * tr.outH) / tr.outW : 0;

  return (
    <section ref={host} className="relative mx-3 mb-4 overflow-hidden" style={{ height }}>
      <div
        className="absolute inset-0 rounded-bubble"
        style={{ background: `linear-gradient(180deg, ${css(from)}33 0%, ${css(to)}55 100%), var(--chapter-base)` }}
      />
      {art && (
        <>
          <div
            className="chapter-art absolute inset-0 rounded-[34px]"
            style={{ backgroundImage: `url(${import.meta.env.BASE_URL}assets/map/${art}.png)` }}
          />
          <div className="chapter-tint absolute inset-0 rounded-[34px]" style={{ background: `linear-gradient(180deg, ${css(from)}, ${css(to)})` }} />
          <div className="chapter-scrim absolute inset-0 rounded-[34px]" />
          <div className="chapter-sheen absolute inset-0 rounded-[34px]" />
          {[0, 1, 2, 3].map((m) => (
            <span
              key={m}
              className="mote"
              style={{
                left: `${8 + rand(chapter * 11 + m) * 84}%`,
                top: TRAIL_TOP + rand(chapter * 17 + m) * (height - TRAIL_TOP - 40),
                animationDelay: `${(rand(chapter * 23 + m) * 6).toFixed(2)}s`,
              }}
            />
          ))}
          {tr &&
            levels.slice(0, -1).map((level, i) => {
              const spot = decorSpot(level.id, tr, tileH, sectionW, nodePos(i, tr, tileH).top);
              if (!spot) return null;
              const kind = pool[Math.floor(rand(level.id * 9.1) * pool.length) % pool.length];
              return (
                <span
                  key={`d${level.id}`}
                  className="decor"
                  style={{
                    top: spot.top,
                    left: `${spot.left}%`,
                    width: spot.size,
                    marginLeft: -spot.size / 2,
                    transform: spot.flip ? "scaleX(-1)" : undefined,
                  }}
                >
                  <img src={sprite(kind)} alt="" className={DECOR_ANIM[kind]} draggable={false} />
                </span>
              );
            })}
        </>
      )}
      <header className="chapter-head relative z-10 mx-auto w-fit" style={{ background: `linear-gradient(180deg, ${css(from)}, ${css(to)})` }}>
        <div className="text-[18px]">{def.name}</div>
        <div className="text-[12px] opacity-80">{def.subtitle}</div>
      </header>
      <svg className="absolute inset-0 h-full w-full" viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden>
        {/* Пунктир — только намёк на маршрут: под ним уже нарисована тропа, две
            жирные линии читались как две разные дорожки. */}
        <polyline
          points={levels.map((_, i) => `${nodePos(i, tr, tileH).left},${nodePos(i, tr, tileH).top + NODE_R}`).join(" ")}
          fill="none"
          stroke="rgba(122,84,44,0.42)"
          strokeWidth={2}
          strokeDasharray="3 7"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {levels.map((level, i) => {
        const isOpen = level.id <= unlocked;
        const done = (stars[level.id] ?? 0) > 0;
        const { left, top } = nodePos(i, tr, tileH);
        return (
          <button
            key={level.id}
            className={`node absolute z-10 ${done ? "node-done" : ""} ${!isOpen ? "node-lock" : ""} ${level.id === current && isOpen ? "node-now" : ""}`}
            style={{ left: `${left}%`, top }}
            disabled={!isOpen}
            onClick={() => onPlay(level)}
            title={isOpen ? level.name : "Пройди предыдущий уровень"}
          >
            {isOpen ? level.id : <Icon kind="lock" px={26} className="node-lock-icon" />}
            {done && (
              <span className="node-stars absolute -bottom-4 left-1/2 flex -translate-x-1/2 gap-[1px]">
                {Array.from({ length: stars[level.id] }, (_, i) => (
                  <Icon key={i} kind="star" px={13} />
                ))}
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
  label,
  badge,
  onClick,
  tone = "gold",
}: {
  icon: string;
  label: string;
  badge?: boolean;
  onClick: () => void;
  tone?: "gold" | "candy" | "mint" | "sky" | "slate";
}) {
  return (
    <button className={`act act-${tone}`} onClick={onClick}>
      <Icon kind={icon} px={34} className="act-icon" />
      <span className="mt-0.5">{label}</span>
      {badge && <span className="badge" />}
    </button>
  );
}

export function LevelMap({ onPlay }: { onPlay: (level: LevelDef) => void }) {
  const { state, dispatch } = useMeta();
  const [open, setOpen] = useState<Open>(null);
  const [lbNote, setLbNote] = useState<string | null>(null);
  const stars = totalStars(state);
  // Бейдж «Ежедневки» — только то, что реально взять сейчас: готовое задание,
  // сундук за все три или бесплатный сегодняшний слот календаря.
  const dailyReady =
    state.quests.some((q) => q.done && !q.claimed) ||
    (state.quests.length > 0 && state.quests.every((q) => q.claimed) && state.questChestDay !== dayIndex()) ||
    !state.checkInDone.includes(checkInToday());
  const passLevel = tierForXp(state.passXp);
  const passReady =
    !state.passPremium ||
    passTiers().some(
      (t) => t.tier <= passLevel && (!state.passClaimed.includes(t.tier) || (state.passPremium && !state.passClaimed.includes(-t.tier))),
    );
  const wheelFree = state.wheelDay !== dayIndex();
  const rushFree = state.coinRushDay !== dayIndex();
  const eventTodo = state.eventLevelDay !== dayIndex();
  const gifts = chests().filter((c) => c.starsAt <= stars + 15).slice(0, 5);

  /** Нативное окно VK: вне контейнера или при выключенном лидерборде — подсказка. */
  function openLeaders() {
    void showLeaderBoard(state.totalScore).then((ok) => {
      if (ok) return;
      setLbNote("Лидерборд доступен внутри VK и должен быть включён в настройках приложения.");
      window.setTimeout(() => setLbNote(null), 4000);
    });
  }

  return (
    // На ПК колонка не растягивается на всю ширину окна: карта глав нарисована
    // под телефонную секцию ~390px, на широком экране она превращается в полосу.
    <div className="mx-auto flex h-dvh w-full max-w-[560px] flex-col">
      <header className="px-3 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          {/* min-w-fit: на телефоне шапка валют уходит на вторую строку, а не
              сжимает заголовок в нечитаемую колонку */}
          <div className="min-w-fit flex-1">
            <h1 className="title-3d text-[22px] leading-none">Сказочные кристаллы</h1>
            <p className="flex items-center gap-1 text-[12px] opacity-70">
              <Icon kind="star" px={14} /> {stars} · пройдено {state.wins}
            </p>
          </div>
          <TopBar
            className="ml-auto"
            onAddCoins={() => setOpen("shop")}
            onAddEnergy={() => setOpen("shop")}
          />
        </div>
        {/* 5 колонок: с «Монетками» девять активаторов, ряды 5+4 вместо трехэтажных 3×3 */}
        <div className="mt-2 grid grid-cols-5 gap-2">
          <Action icon="gift" label="Ежедневка" badge={dailyReady} onClick={() => setOpen("daily")} tone="candy" />
          <Action icon="wheel" label="Колесо" badge={wheelFree} onClick={() => setOpen("wheel")} tone="gold" />
          <Action icon="coin" label="Монетки" badge={rushFree} onClick={() => setOpen("rush")} tone="mint" />
          <Action icon="trophy" label="Ивент" badge onClick={() => setOpen("event")} tone="mint" />
          <Action icon="star" label="Сезон" badge={passReady} onClick={() => setOpen("pass")} tone="sky" />
          <Action icon="chest" label="Магазин" onClick={() => setOpen("shop")} />
          <Action icon="terem" label="Терем дня" badge={eventTodo} onClick={() => onPlay(eventLevel())} tone="candy" />
          <Action icon="leaders" label="Лидеры" onClick={openLeaders} tone="sky" />
          <Action icon="settings" label="Настройки" onClick={() => setOpen("settings")} tone="slate" />
        </div>
        {lbNote && (
          <p className="soft mt-2 rounded-2xl px-3 py-2 text-[12px] font-bold text-ink shadow-sm">{lbNote}</p>
        )}
      </header>

      <div className="no-scroll mt-2 flex shrink-0 gap-2 overflow-x-auto px-3 pb-1">
        {gifts.map((gift) => {
          const claimed = state.chests.includes(gift.starsAt);
          const ready = stars >= gift.starsAt;
          return (
            <button
              key={gift.starsAt}
              className={`shine soft relative flex shrink-0 items-center gap-2 rounded-[20px] border-2 px-3 py-2 ${
                ready && !claimed ? "hot-ring" : "b-line"
              } ${claimed ? "opacity-45" : ""}`}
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
              setOpen(
                promo.icon === "ic_trophy" ? "event" : promo.icon === "ic_star" ? "pass" : promo.icon === "ic_bolt" ? "wheel" : "shop",
              );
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
          <ChapterBlock
            key={c.id}
            chapter={c.id}
            unlocked={state.level}
            current={state.level}
            stars={state.stars}
            onPlay={onPlay}
          />
        ))}
      </div>

      {open === "daily" && <DailySheet onClose={() => setOpen(null)} />}
      {open === "shop" && <ShopSheet onClose={() => setOpen(null)} />}
      {open === "event" && <EventSheet onClose={() => setOpen(null)} />}
      {open === "pass" && <PassSheet onClose={() => setOpen(null)} />}
      {open === "wheel" && <WheelSheet onClose={() => setOpen(null)} />}
      {open === "rush" && <CoinRushSheet onClose={() => setOpen(null)} />}
      {open === "settings" && <SettingsSheet onClose={() => setOpen(null)} />}
    </div>
  );
}
