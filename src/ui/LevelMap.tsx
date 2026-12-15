import { useEffect, useRef, useState } from "react";
import mapTrails from "./mapTrails.json";
import { CHAPTERS, getLevel, levelsOfChapter, progressionIndex } from "../game/levels";
import type { LevelDef } from "../game/types";
import { chests } from "../meta/economy";
import { checkInToday, totalStars, dayIndex } from "../meta/save";
import { dailyPromos, eventLevel, passTiers, tierForXp } from "../meta/events";
import { useMeta } from "../meta/useMeta";
import { CoinRushSheet } from "./CoinRushSheet";
import { DailySheet } from "./sheets/DailySheet";
import { EventSheet } from "./sheets/EventSheet";
import { LeadersSheet } from "./LeadersSheet";
import { TeamSheet } from "./sheets/TeamSheet";
import { StorySheet } from "./sheets/StorySheet";
import { pendingStory, type StoryScene } from "../meta/story";
import { TEAM_STEPS, teamTotal } from "../meta/team";
import { PassSheet } from "./sheets/PassSheet";
import { SettingsSheet } from "./sheets/SettingsSheet";
import { ShopSheet } from "./sheets/ShopSheet";
import { WheelSheet } from "./sheets/WheelSheet";
import { Icon } from "./Sprite";
import { TopBar } from "./TopBar";

type Open = null | "daily" | "shop" | "event" | "pass" | "settings" | "wheel" | "rush" | "leaders" | "team";

/** Отступ верхнего узла от верха секции и шаг тропы между узлами. */
const TRAIL_TOP = 96;
const TRAIL_STEP = 74;
/** Пояс таблички главы: стоит внизу секции, игрок входит в главу снизу. */
const HEAD_H = 96;

const segHeight = (n: number): number => TRAIL_TOP + n * TRAIL_STEP + HEAD_H;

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

/** Положение узла: по нарисованной тропе (см. nodePos). */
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

/**
 * Узел стоит на тропе и поднимается: нулевой — у таблички внизу секции,
 * последний — под крышей, откуда начинается следующая глава.
 */
function nodePos(i: number, count: number, segH: number, tr: Trail | null, tileH: number): { left: number; top: number } {
  const top = segH - HEAD_H - (i + 1) * TRAIL_STEP;
  if (!tr || !tileH) return { left: 50 + Math.sin((count - i) * 1.05) * TRAIL_FALLBACK, top };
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

function ChapterSegment({
  chapter,
  top,
  unlockedPos,
  current,
  stars,
  onPlay,
}: {
  chapter: number;
  top: number;
  unlockedPos: number;
  current: number;
  stars: Record<number, number>;
  onPlay: (level: LevelDef) => void;
}) {
  const def = CHAPTERS.find((c) => c.id === chapter)!;
  const levels = levelsOfChapter(chapter);
  const height = segHeight(levels.length);
  const [from, to] = def.sky;
  const css = (n: number): string => `#${n.toString(16).padStart(6, "0")}`;
  const art = MAP_ART[chapter];
  const tr = art ? MAP_TRAIL[art] ?? null : null;
  const pool = DECOR[chapter] ?? DECOR[1];
  // Ширина секции нужна, чтобы переводить пиксели тропы в проценты: тайл
  // рисуется на всю ширину, поэтому его высота = ширина × пропорция PNG.
  const [sectionW, setSectionW] = useState(DESIGN_SECTION_W);
  useEffect(() => {
    const el = document.getElementById(`seg-${chapter}`);
    if (!el) return;
    const ro = new ResizeObserver((entries) => setSectionW(Math.round(entries[0].contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [chapter]);
  const tileH = tr ? (sectionW * tr.outH) / tr.outW : 0;
  const pos = (i: number): { left: number; top: number } => nodePos(i, levels.length, height, tr, tileH);

  return (
    <section
      id={`seg-${chapter}`}
      className="absolute inset-x-3 overflow-hidden rounded-bubble"
      style={{ top, height }}
    >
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
                top: TRAIL_TOP + rand(chapter * 17 + m) * (height - TRAIL_TOP - HEAD_H - 40),
                animationDelay: `${(rand(chapter * 23 + m) * 6).toFixed(2)}s`,
              }}
            />
          ))}
          {tr &&
            levels.slice(1).map((level, i) => {
              const spot = decorSpot(level.id, tr, tileH, sectionW, pos(i).top);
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
      <svg className="absolute inset-0 h-full w-full" viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden>
        {/* Пунктир — только намёк на маршрут: под ним уже нарисована тропа, две
            жирные линии читались как две разные дорожки. */}
        <polyline
          points={levels.map((_, i) => `${pos(i).left},${pos(i).top + NODE_R}`).join(" ")}
          fill="none"
          stroke="rgba(122,84,44,0.42)"
          strokeWidth={2}
          strokeDasharray="3 7"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <header className="chapter-head absolute bottom-3 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap" style={{ background: `linear-gradient(180deg, ${css(from)}, ${css(to)})` }}>
        <div className="text-[18px]">{def.name}</div>
        <div className="text-[12px] opacity-80">{def.subtitle}</div>
      </header>
      {levels.map((level, i) => {
        const isOpen = progressionIndex(level.id) <= unlockedPos;
        const done = (stars[level.id] ?? 0) > 0;
        const { left, top: nodeTop } = pos(i);
        return (
          <button
            key={level.id}
            className={`node absolute z-10 ${done ? "node-done" : ""} ${!isOpen ? "node-lock" : ""} ${level.id === current && isOpen ? "node-now" : ""}`}
            style={{ left: `${left}%`, top: nodeTop }}
            disabled={!isOpen}
            onClick={() => onPlay(level)}
            title={isOpen ? level.name : "Пройди предыдущий уровень"}
          >
            {isOpen ? level.id : <Icon kind="lock" px={26} className="node-lock-icon" />}
            {done && (
              <span className="node-stars absolute -bottom-4 left-1/2 flex -translate-x-1/2 gap-[1px]">
                {Array.from({ length: stars[level.id] }, (_, s) => (
                  <Icon key={s} kind="star" px={13} />
                ))}
              </span>
            )}
          </button>
        );
      })}
    </section>
  );
}

function FloatAction({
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
    <button className={`act-float act-${tone}`} onClick={onClick}>
      <Icon kind={icon} px={30} className="act-icon" />
      <span className="text-[9.5px] leading-none">{label}</span>
      {badge && <span className="badge" />}
    </button>
  );
}

/** Высота полотна: все главы суммарно — карта одна, главы идут участками снизу вверх. */
const SEG_H = CHAPTERS.map((c) => segHeight(levelsOfChapter(c.id).length));
const SEG_GAP = 16;
const CANVAS_H = SEG_H.reduce((a, b) => a + b, 0) + SEG_GAP * (CHAPTERS.length - 1) + 40;
const SEG_TOP: Record<number, number> = {};
{
  let acc = 24;
  for (let i = CHAPTERS.length - 1; i >= 0; i--) {
    SEG_TOP[CHAPTERS[i].id] = acc;
    acc += SEG_H[i] + SEG_GAP;
  }
}

/** Пиксельная высота текущего узла во всём полотне (для камеры). */
function frontierY(levelId: number): number {
  const def = getLevel(levelId);
  if (!def) return 0;
  const levels = levelsOfChapter(def.chapter);
  const i = levels.findIndex((l) => l.id === levelId);
  const segH = segHeight(levels.length);
  // nodePos без тайла: вертикаль от неё не зависит, тропа влияет только на left.
  return SEG_TOP[def.chapter] + segH - HEAD_H - (i + 1) * TRAIL_STEP;
}

export function LevelMap({ onPlay }: { onPlay: (level: LevelDef) => void }) {
  const { state, dispatch } = useMeta();
  const [open, setOpen] = useState<Open>(null);
  const story = pendingStory(state);
  const [storyScene, setStoryScene] = useState<StoryScene | null>(null);
  // Автостарт только один за заход: у ветерана с непрожитыми главами иначе
  // выстроилась бы очередь из пяти диалогов подряд. Остальные — через «Хронику».
  const storyAuto = useRef(false);
  useEffect(() => {
    if (story && !storyAuto.current) {
      storyAuto.current = true;
      setStoryScene(story);
    }
  }, [story]);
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
  // Бейдж «Дружины»: ступень открыта и ещё не забрана.
  const teamTotalNow = teamTotal(state.weekScore, state.teamWeek);
  const teamReady = TEAM_STEPS.some((s, i) => teamTotalNow >= s.at && !state.teamClaimed.includes(i));
  const gifts = chests().filter((c) => c.starsAt <= stars + 15).slice(0, 5);

  const mainRef = useRef<HTMLElement>(null);
  const curY = frontierY(state.level);
  const camFirst = useRef(true);
  const [far, setFar] = useState(false);
  // Камера: при входе встаём на текущем узле, после победы едем вверх к новому.
  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const target = Math.max(0, curY - el.clientHeight * 0.55);
    if (camFirst.current) {
      camFirst.current = false;
      el.scrollTop = target;
    } else {
      el.scrollTo({ top: target, behavior: "smooth" });
    }
    setFar(false);
  }, [curY]);
  const camTarget = (): number => {
    const el = mainRef.current;
    return el ? Math.max(0, curY - el.clientHeight * 0.55) : 0;
  };
  const onScroll = (): void => {
    const el = mainRef.current;
    if (!el) return;
    setFar(Math.abs(el.scrollTop - camTarget()) > el.clientHeight * 1.4);
  };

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
              {state.streak >= 2 && (
                <span className="ml-1 inline-flex items-center gap-0.5 rounded-full bg-ember/15 px-1.5 py-0.5 text-[11px] font-black text-ember">
                  <Icon kind="flame" px={12} /> ×{state.streak}
                </span>
              )}
              {story && (
                <button
                  className="ml-1 inline-flex items-center gap-0.5 rounded-full bg-sky/15 px-1.5 py-0.5 text-[11px] font-black text-sky"
                  onClick={() => setStoryScene(story)}
                >
                  ✦ Хроника
                </button>
              )}
            </p>
          </div>
          <TopBar
            className="ml-auto"
            onAddCoins={() => setOpen("shop")}
            onAddEnergy={() => setOpen("shop")}
          />
        </div>
        {/* Сундуки и промо — одна тонкая лента: карта забрала себе весь остальной экран */}
        <div className="no-scroll mt-2 flex gap-2 overflow-x-auto pb-1">
          {gifts.map((gift) => {
            const claimed = state.chests.includes(gift.starsAt);
            const ready = stars >= gift.starsAt;
            return (
              <button
                key={gift.starsAt}
                className={`shine soft relative flex shrink-0 items-center gap-2 rounded-[20px] border-2 px-3 py-1.5 ${
                  ready && !claimed ? "hot-ring" : "b-line"
                } ${claimed ? "opacity-45" : ""}`}
                disabled={!ready || claimed}
                onClick={() => {
                  dispatch({ t: "claimChest", starsAt: gift.starsAt, coins: gift.coins, gems: gift.gems });
                }}
                title={claimed ? "Уже открыт" : ready ? gift.label : `Нужно ${gift.starsAt} ★`}
              >
                <Icon kind="chest" px={26} />
                <span className="text-left text-[11px] font-black leading-tight">
                  {gift.starsAt} ★<br />
                  <span className="opacity-70">{claimed ? "открыт" : ready ? "забрать" : "закрыт"}</span>
                </span>
              </button>
            );
          })}
          {dailyPromos().map((promo) => (
            <button
              key={promo.id}
              className="hot-ring relative flex w-[170px] shrink-0 items-center gap-2 overflow-hidden rounded-[22px] px-3 py-1.5 text-left"
              onClick={() => {
                dispatch({ t: "seenPromo", id: promo.id });
                setOpen(
                  promo.icon === "ic_trophy" ? "event" : promo.icon === "ic_star" ? "pass" : promo.icon === "ic_bolt" ? "wheel" : "shop",
                );
              }}
            >
              <Icon kind={promo.icon.replace(/^ic_/, "")} px={30} />
              <span className="text-[11px] font-black leading-tight">
                {promo.title}
                <br />
                <span className="opacity-70">{promo.sub}</span>
              </span>
            </button>
          ))}
        </div>
      </header>

      <div className="relative mt-1 flex-1 overflow-hidden">
        <main ref={mainRef} onScroll={onScroll} className="no-scroll absolute inset-0 overflow-y-auto">
          <div className="relative" style={{ height: CANVAS_H }}>
            {CHAPTERS.map((c) => (
              <ChapterSegment
                key={c.id}
                chapter={c.id}
                top={SEG_TOP[c.id]}
                unlockedPos={progressionIndex(state.level)}
                current={state.level}
                stars={state.stars}
                onPlay={onPlay}
              />
            ))}
          </div>
        </main>

        {/* Плавающие плитки: закреплены поверх полотна, карта скроллится под ними */}
        <div className="pointer-events-none absolute inset-0 z-20">
          <div className="pointer-events-auto absolute left-2 top-2 flex flex-col gap-2">
            <FloatAction icon="gift" label="Ежедневка" badge={dailyReady} onClick={() => setOpen("daily")} tone="candy" />
            <FloatAction icon="wheel" label="Колесо" badge={wheelFree} onClick={() => setOpen("wheel")} tone="gold" />
            <FloatAction icon="coin" label="Монетки" badge={rushFree} onClick={() => setOpen("rush")} tone="mint" />
          </div>
          <div className="pointer-events-auto absolute right-2 top-2 flex flex-col gap-2">
            <FloatAction icon="trophy" label="Ивент" badge onClick={() => setOpen("event")} tone="mint" />
            <FloatAction icon="star" label="Сезон" badge={passReady} onClick={() => setOpen("pass")} tone="sky" />
            <FloatAction icon="shield" label="Дружина" badge={teamReady} onClick={() => setOpen("team")} tone="mint" />
          </div>
          <div className="pointer-events-auto absolute bottom-2 left-2 flex gap-2">
            <FloatAction icon="chest" label="Магазин" onClick={() => setOpen("shop")} />
            <FloatAction icon="leaders" label="Лидеры" onClick={() => setOpen("leaders")} tone="sky" />
          </div>
          <div className="pointer-events-auto absolute bottom-2 right-2 flex gap-2">
            <FloatAction icon="terem" label="Терем" badge={eventTodo} onClick={() => onPlay(eventLevel())} tone="candy" />
            <FloatAction icon="settings" label="Настройки" onClick={() => setOpen("settings")} tone="slate" />
          </div>
          {far && (
            <button
              className="pointer-events-auto absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-gold-2 px-4 py-1.5 text-[12px] font-black text-[#6b3d00] shadow-lg"
              onClick={() => mainRef.current?.scrollTo({ top: camTarget(), behavior: "smooth" })}
            >
              ↑ К текущему уровню
            </button>
          )}
        </div>
      </div>

      {open === "daily" && <DailySheet onClose={() => setOpen(null)} />}
      {open === "shop" && <ShopSheet onClose={() => setOpen(null)} />}
      {open === "event" && <EventSheet onClose={() => setOpen(null)} />}
      {open === "pass" && <PassSheet onClose={() => setOpen(null)} />}
      {open === "wheel" && <WheelSheet onClose={() => setOpen(null)} />}
      {open === "rush" && <CoinRushSheet onClose={() => setOpen(null)} />}
      {open === "leaders" && <LeadersSheet onClose={() => setOpen(null)} />}
      {open === "team" && <TeamSheet onClose={() => setOpen(null)} />}
      {storyScene && <StorySheet scene={storyScene} onClose={() => setStoryScene(null)} />}
      {open === "settings" && <SettingsSheet onClose={() => setOpen(null)} />}
    </div>
  );
}
