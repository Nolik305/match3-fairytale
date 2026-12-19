import { useEffect, useRef, useState } from "react";
import mapTrails from "./mapTrails.json";
import { CHAPTERS, getLevel, levelsOfChapter, progressionIndex } from "../game/levels";
import type { LevelDef } from "../game/types";
import { chests } from "../meta/economy";
import { checkInToday, totalStars, dayIndex } from "../meta/save";
import { eventId, eventLevel, eventSteps, passTiers, tierForXp } from "../meta/events";
import { useMeta } from "../meta/useMeta";
import { CoinRushSheet } from "./CoinRushSheet";
import { DailySheet } from "./sheets/DailySheet";
import { EventSheet } from "./sheets/EventSheet";
import { LeadersSheet } from "./LeadersSheet";
import { TeamSheet } from "./sheets/TeamSheet";
import { StorySheet } from "./sheets/StorySheet";
import { pendingStory, STORY_SCENES, type StoryScene } from "../meta/story";
import { monsterLine } from "../meta/voices";
import { TEAM_STEPS, teamTotal } from "../meta/team";
import { PassSheet } from "./sheets/PassSheet";
import { SettingsSheet } from "./sheets/SettingsSheet";
import { ShopSheet } from "./sheets/ShopSheet";
import { WheelSheet } from "./sheets/WheelSheet";
import { Icon } from "./Sprite";
import { TopBar } from "./TopBar";
import { Sheet } from "./Sheet";

type Open = null | "events" | "more" | "chronicle" | "daily" | "shop" | "event" | "pass" | "settings" | "wheel" | "rush" | "leaders" | "team";

/** Отступ верхнего узла от верха секции и шаг тропы между узлами. */
const TRAIL_TOP = 96;
const TRAIL_STEP = 132;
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

const DESIGN_SECTION_W = 366;

/** Чудище обочины: своё на главу, смотрит на тропу (raw_atlases/monsters.png). */
const MONSTER: Record<number, string> = {
  1: "mo_vodyanoy",
  2: "mo_soloy",
  3: "mo_kikimora",
  4: "mo_gorynych",
  5: "mo_likho",
};

/** Как «живёт» каждое чудище: качается у воды, подаётся к тропе из засады. */
const MONSTER_ANIM: Record<string, string> = {
  mo_vodyanoy: "dc-bob",
  mo_soloy: "dc-sway",
  mo_kikimora: "dc-sway",
  mo_gorynych: "dc-bob",
  // Лихо не качается: оно подаётся к тропе и возвращается — читается как слежка.
  mo_likho: "dc-peek",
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
 * Посадка чудища: только на твёрдой земле, снаружи от тропы и целиком внутри
 * секции. Нет подходящего пятна — в этом пролёте чудища не будет: пустая
 * обочина выглядит естественно, дерево посреди пруда — нет.
 */
function roadsideSpot(
  levelId: number,
  tr: Trail,
  tileH: number,
  sectionW: number,
  nodeTop: number,
  opts: { min?: number; span?: number; push?: number } = {},
): { top: number; left: number; size: number; flip: boolean } | null {
  const size = (opts.min ?? 58) + Math.round(rand(levelId * 5.3) * (opts.span ?? 36));
  const w = size / sectionW;
  const first = rand(levelId * 7.7) > 0.5 ? 1 : -1;
  const y0 = nodeTop + TRAIL_STEP / 2;
  for (let attempt = 0; attempt < 6; attempt++) {
    const side = attempt % 2 === 0 ? first : -first;
    const push = (opts.push ?? 0.02) + Math.floor(attempt / 2) * 0.1;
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
  unlockedPos,
  current,
  stars,
  onPlay,
}: {
  chapter: number;
  unlockedPos: number;
  current: number;
  stars: Record<number, number>;
  onPlay: (level: LevelDef) => void;
}) {
  const def = CHAPTERS.find((c) => c.id === chapter)!;
  const levels = levelsOfChapter(chapter);
  const height = segHeight(levels.length);
  const topInset = "50dvh";
  const bottomInset = "50dvh";
  const [from, to] = def.sky;
  const css = (n: number): string => `#${n.toString(16).padStart(6, "0")}`;
  const art = MAP_ART[chapter];
  const tr = art ? MAP_TRAIL[art] ?? null : null;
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

  /** Чудища обочины: места считаются один раз, пузырь трепа висит на слот. */
  const monsterSpots =
    tr && MONSTER[chapter]
      ? [0, 1].map((k) => {
          const seed = chapter * 131 + k * 17;
          const idx = 1 + Math.floor(rand(seed) * Math.max(1, levels.length - 3));
          return roadsideSpot(seed, tr, tileH, sectionW, pos(idx).top, { min: 78, span: 28, push: 0.004 });
        })
      : [];
  const [chatter, setChatter] = useState<{ k: number; text: string; id: number } | null>(null);
  const chatterTurns = useRef([0, 0]);
  const chatterLast = useRef([0, 0]);
  const spotRefs = useRef<(HTMLSpanElement | null)[]>([]);
  // Чудище говорит, только когда игрок на него посмотрел: один показ на чудище
  // раз в пятнадцать секунд, реплики по кругу.
  useEffect(() => {
    const els = spotRefs.current.filter((x): x is HTMLSpanElement => !!x);
    if (!els.length) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          if (!en.isIntersecting) continue;
          const k = Number((en.target as HTMLElement).dataset.ch);
          const now = Date.now();
          if (now - chatterLast.current[k] < 15000) continue;
          const text = monsterLine(MONSTER[chapter], chatterTurns.current[k]++);
          if (!text) continue;
          chatterLast.current[k] = now;
          setChatter({ k, text, id: now });
          window.setTimeout(() => setChatter((c) => (c && c.id === now ? null : c)), 4500);
        }
      },
      { threshold: 0.35 },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [chapter]);

  return (
    <section
      id={`seg-${chapter}`}
      className="absolute inset-x-0 overflow-hidden"
      style={{ top: 0, height: `calc(${height}px + 100dvh)` }}
    >
      <div
        className="absolute inset-0"
        style={{ background: `linear-gradient(180deg, ${css(from)}33 0%, ${css(to)}55 100%), var(--chapter-base)` }}
      />
      {art && (
        <>
          <div
            className="chapter-art absolute inset-0"
            style={{ backgroundImage: `url(${import.meta.env.BASE_URL}assets/map/${art}.png)`, backgroundPositionY: topInset }}
          />
          <div className="chapter-tint absolute inset-0" style={{ background: `linear-gradient(180deg, ${css(from)}, ${css(to)})` }} />
          <div className="chapter-scrim absolute inset-0" />
          <div className="chapter-sheen absolute inset-0" />
          {[0, 1, 2, 3].map((m) => (
            <span
              key={m}
              className="mote"
              style={{
                left: `${8 + rand(chapter * 11 + m) * 84}%`,
                top: `calc(${TRAIL_TOP + rand(chapter * 17 + m) * (height - TRAIL_TOP - HEAD_H - 40)}px + ${topInset})`,
                animationDelay: `${(rand(chapter * 23 + m) * 6).toFixed(2)}s`,
              }}
            />
          ))}
          {/* Чудища стоят вплотную к обочине: игрок должен заметить, что за
              тропой кто-то есть, ещё не дойдя до узла. */}
          {monsterSpots.map((spot, k) => {
            if (!spot) return null;
            const kind = MONSTER[chapter];
            return (
              <span
                key={`m${chapter}-${k}`}
                ref={(el) => {
                  spotRefs.current[k] = el;
                }}
                data-ch={k}
                className={chatter?.k === k ? "decor decor-speaking" : "decor"}
                style={{
                  top: `calc(${spot.top}px + ${topInset})`,
                  left: `${spot.left}%`,
                  width: spot.size,
                  marginLeft: -spot.size / 2,
                  transform: spot.flip ? "scaleX(-1)" : undefined,
                }}
              >
                <img src={sprite(kind)} alt="" className={MONSTER_ANIM[kind]} draggable={false} />
                {chatter?.k === k && (
                  <span
                    className="chatter"
                    style={{ transform: `translate(-50%, 0)${spot.flip ? " scaleX(-1)" : ""}` }}
                  >
                    {chatter.text}
                  </span>
                )}
              </span>
            );
          })}
        </>
      )}
      <svg className="absolute inset-x-0 w-full" style={{ top: topInset, height }} viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden>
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
      <header className="chapter-head absolute left-1/2 z-10 w-max max-w-[calc(100%-24px)] -translate-x-1/2 text-center" style={{ bottom: `calc(12px + ${bottomInset})`, background: `linear-gradient(180deg, ${css(from)}, ${css(to)})` }}>
        <div className="text-[18px]">{def.name}</div>
        <div className="text-[12px] opacity-80">{def.subtitle}</div>
      </header>
      <div className="absolute inset-x-3 z-10 text-center" style={{ top: `calc(24px + ${topInset})` }}>
        <span className="chip inline-flex px-3 py-1 text-[11px] font-black">
          {chapter === CHAPTERS[CHAPTERS.length - 1].id ? "Финал истории" : "Финиш этапа"}
        </span>
      </div>
      {levels.map((level, i) => {
        const number = progressionIndex(level.id) + 1;
        const isOpen = number - 1 <= unlockedPos;
        const done = (stars[level.id] ?? 0) > 0;
        const isCurrent = level.id === current && isOpen;
        const isLast = i === levels.length - 1;
        const timed = level.timeSec !== undefined;
        const timedNote = timed ? ` На время: ${level.timeSec} секунд.` : "";
        const finishLabel = chapter === CHAPTERS[CHAPTERS.length - 1].id ? "Финал" : "Переход этапа";
        const { left, top: nodeTop } = pos(i);
        return (
          <button
            key={level.id}
            className={`node absolute z-10 ${done ? "node-done" : ""} ${!isOpen ? "node-lock" : ""} ${isCurrent ? "node-now" : ""} ${isLast ? "node-finish" : ""}`}
            style={{ left: `${left}%`, top: `calc(${nodeTop}px + ${topInset})` }}
            disabled={!isOpen}
            onClick={() => onPlay(level)}
            title={isOpen ? `Уровень ${number}: ${level.name}.${timedNote}` : `Уровень ${number}: пройди предыдущий уровень`}
            aria-label={`Уровень ${number}: ${level.name}, ${!isOpen ? "закрыт" : isCurrent ? "текущий" : done ? `пройден, ${stars[level.id]} звёзд` : "доступен"}${isLast ? `, ${finishLabel.toLowerCase()}` : ""}${timed ? ", уровень на время" : ""}`}
            aria-current={isCurrent ? "step" : undefined}
          >
            <span>{number}</span>
            {!isOpen && <Icon kind="lock" px={18} className="node-lock-icon absolute -right-1 -top-1" />}
            {(isLast || isCurrent) && (
              <span className="chip node-caption absolute left-1/2 -translate-x-1/2" aria-hidden="true">
                {isLast ? finishLabel : "Ты здесь"}
              </span>
            )}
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
  active = false,
  onClick,
  tone = "gold",
}: {
  icon: string;
  label: string;
  badge?: boolean;
  active?: boolean;
  onClick: () => void;
  tone?: "gold" | "candy" | "mint" | "sky" | "slate";
}) {
  return (
    <button
      className={`act-float act-${tone} ${active ? "map-nav-active" : ""}`}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      aria-label={`${label}${badge ? ", доступна награда" : ""}`}
    >
      <Icon kind={icon} px={26} className="act-icon" />
      <span className="map-nav-label">{label}</span>
      {badge && <span className="badge" aria-hidden="true" />}
    </button>
  );
}

function MenuAction({ icon, label, hint, badge, onClick }: {
  icon: string;
  label: string;
  hint: string;
  badge?: boolean;
  onClick: () => void;
}) {
  return (
    <button className="row map-menu-action" onClick={onClick} aria-label={`${label}. ${hint}`}>
      <span className="relative shrink-0">
        <Icon kind={icon} px={30} />
        {badge && <span className="badge map-menu-badge" aria-hidden="true" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-black">{label}</span>
        <span className="block text-[11px] leading-snug opacity-70">{hint}</span>
      </span>
      <span className="shrink-0 opacity-55" aria-hidden="true">›</span>
    </button>
  );
}

function frontierY(levelId: number): number {
  const def = getLevel(levelId);
  if (!def) return 0;
  const levels = levelsOfChapter(def.chapter);
  const i = levels.findIndex((l) => l.id === levelId);
  const segH = segHeight(levels.length);
  return segH - HEAD_H - (i + 1) * TRAIL_STEP;
}

export function LevelMap({ onPlay, fromLevelId }: { onPlay: (level: LevelDef) => void; fromLevelId?: number }) {
  const { state, dispatch } = useMeta();
  // Начальная точка нужна только при открытии карты, не на каждом тике меты.
  const initialFrom = useRef(fromLevelId);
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
  const passReady = passTiers().some(
    (t) => t.tier <= passLevel && (!state.passClaimed.includes(t.tier) || (state.passPremium && !state.passClaimed.includes(-t.tier))),
  );
  const wheelFree = state.wheelDay !== dayIndex();
  const rushFree = state.coinRushDay !== dayIndex();
  const eventTodo = state.eventLevelDay !== dayIndex();
  const currentEvent = state.eventId === eventId();
  const eventReady = eventSteps().some(
    (step) => currentEvent && state.eventPoints >= step.points && !state.eventClaimed.includes(step.step),
  );
  const eventsReady = dailyReady || wheelFree || rushFree || eventReady || passReady || eventTodo;
  // Бейдж «Дружины»: ступень открыта и ещё не забрана.
  const teamTotalNow = teamTotal(state.weekScore, state.teamWeek);
  const teamReady = TEAM_STEPS.some((s, i) => teamTotalNow >= s.at && !state.teamClaimed.includes(i));
  const gift = chests().find((c) => !state.chests.includes(c.starsAt));
  const ready = gift !== undefined && stars >= gift.starsAt;
  const chapter = getLevel(state.level)?.chapter ?? 1;
  const chapterDef = CHAPTERS.find((c) => c.id === chapter)!;
  const chapterLevels = levelsOfChapter(chapter);
  const chapterDone = chapterLevels.filter((l) => (state.stars[l.id] ?? 0) > 0).length;
  const canvasHeight = segHeight(chapterLevels.length);
  const chronicle = STORY_SCENES.filter((scene) => state.storySeen.includes(scene.id) || scene.id === story?.id);

  const mainRef = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const curY = frontierY(state.level);
  const camChapter = useRef<number | null>(null);
  const [far, setFar] = useState(false);
  const camTarget = (y = curY): number => {
    const el = mainRef.current;
    const header = headerRef.current;
    const nav = navRef.current;
    if (!el || !header || !nav) return 0;
    const top = header.getBoundingClientRect().bottom - el.getBoundingClientRect().top;
    const height = nav.getBoundingClientRect().top - header.getBoundingClientRect().bottom;
    return Math.max(0, y + el.clientHeight * 0.5 + NODE_R - top - height * 0.55);
  };
  // Возврат из игры: сначала показываем прежний узел, затем новый frontier.
  // В другую главу не едем: на карте существует только её собственная секция.
  useEffect(() => {
    const el = mainRef.current;
    const header = headerRef.current;
    const nav = navRef.current;
    if (!el || !header || !nav) return;
    let height = nav.getBoundingClientRect().top - header.getBoundingClientRect().bottom;
    let target = camTarget();
    let frame = 0;
    const glide = (): void => {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        el.scrollTop = target;
        return;
      }
      // Два кадра дают браузеру отрисовать начальную позицию до smooth scroll.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          frame = 0;
          el.scrollTo({ top: target, behavior: "smooth" });
        });
      });
    };
    const from = initialFrom.current;
    const returning = camChapter.current === null && from !== undefined && getLevel(from)?.chapter === chapter && frontierY(from) > curY;
    if (camChapter.current !== chapter) {
      camChapter.current = chapter;
      el.scrollTop = returning ? camTarget(frontierY(from!)) : target;
      if (returning) glide();
    } else {
      glide();
    }
    setFar(false);
    const resize = new ResizeObserver(() => {
      const nextTarget = camTarget();
      if (target === nextTarget) return;
      const nearby = Math.abs(el.scrollTop - target) <= height * 1.4;
      height = nav.getBoundingClientRect().top - header.getBoundingClientRect().bottom;
      target = nextTarget;
      if (nearby) {
        cancelAnimationFrame(frame);
        frame = 0;
        el.scrollTop = target;
        setFar(false);
      }
    });
    resize.observe(el);
    resize.observe(header);
    resize.observe(nav);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
    };
  }, [curY, chapter]);
  const onScroll = (): void => {
    const el = mainRef.current;
    const header = headerRef.current;
    const nav = navRef.current;
    if (!el || !header || !nav) return;
    const height = nav.getBoundingClientRect().top - header.getBoundingClientRect().bottom;
    setFar(Math.abs(el.scrollTop - camTarget()) > height * 1.4);
  };

  return (
    <div className="map-shell flex h-dvh w-full flex-col">
      <header ref={headerRef} className="map-header hud-plate">
        <TopBar onAddCoins={() => setOpen("shop")} onAddEnergy={() => setOpen("shop")} />
        <div className="map-stage-row">
          <div className="min-w-0 flex-1">
            <div className="map-stage-meta">
              <span className="map-stage-kicker">Этап {chapter}/{CHAPTERS.length}</span>
              <span className="map-stage-count">
                {chapterDone}/{chapterLevels.length} пройдено
              </span>
            </div>
            <h1 className="map-title title-3d" title={chapterDef.name}>{chapterDef.name}</h1>
            <div
              className="map-stage-progress"
              role="progressbar"
              aria-label="Пройдено уровней текущего этапа"
              aria-valuemin={0}
              aria-valuemax={chapterLevels.length}
              aria-valuenow={chapterDone}
            >
              {chapterLevels.map((l) => (
                <i key={l.id} className={(state.stars[l.id] ?? 0) > 0 ? "is-done" : l.id === state.level ? "is-current" : ""} />
              ))}
            </div>
          </div>
          {gift && (
            <button
              key={gift.starsAt}
              className={`map-chest ${ready ? "hot-ring shine" : ""}`}
              disabled={!ready}
              onClick={() => dispatch({ t: "claimChest", starsAt: gift.starsAt, coins: gift.coins, gems: gift.gems })}
              title={ready ? `${gift.label}: +${gift.coins} монет, +${gift.gems} кристаллов` : `Сундук за ${gift.starsAt} звёзд, осталось ${gift.starsAt - stars}`}
              aria-label={`Сундук за ${gift.starsAt} звёзд: ${ready ? "забрать награду" : `собрано ${stars}, осталось ${gift.starsAt - stars}`}`}
            >
              <span className="map-chest-face">
                <Icon kind="chest" px={22} />
                <span className="map-chest-count">{Math.min(stars, gift.starsAt)}/{gift.starsAt} ★</span>
                <span className="map-chest-label">{ready ? "Забрать" : "Сундук"}</span>
              </span>
              {ready && <span className="badge map-menu-badge" aria-hidden="true" />}
            </button>
          )}
        </div>
      </header>

      <div className="map-viewport absolute inset-0 overflow-hidden">
        <main ref={mainRef} onScroll={onScroll} aria-label={`Карта этапа ${chapter}: ${chapterDef.name}, ${chapterLevels.length} уровней`} className="no-scroll absolute inset-0 overflow-x-hidden overflow-y-auto">
          <div className="relative" style={{ height: `calc(${canvasHeight}px + 100dvh)` }}>
            <ChapterSegment
              key={chapter}
              chapter={chapter}
              unlockedPos={progressionIndex(state.level)}
              current={state.level}
              stars={state.stars}
              onPlay={onPlay}
            />
          </div>
        </main>
      </div>

      {far && (
        <button
          className="relative z-20 mx-auto mt-auto max-w-[calc(100%-24px)] rounded-full bg-gold-2 px-4 py-2 text-[12px] font-black text-[#6b3d00] shadow-lg"
          onClick={() => mainRef.current?.scrollTo({ top: camTarget(), behavior: "smooth" })}
        >
          ↑ К текущему уровню
        </button>
      )}

      <nav ref={navRef} className={`map-nav glass ${far ? "" : "mt-auto"}`} aria-label="Основные разделы">
        <FloatAction icon="terem" label="Карта" active onClick={() => mainRef.current?.scrollTo({ top: camTarget(), behavior: "smooth" })} tone="gold" />
        <FloatAction icon="trophy" label="События" badge={eventsReady} onClick={() => setOpen("events")} tone="sky" />
        <FloatAction icon="chest" label="Магазин" onClick={() => setOpen("shop")} tone="gold" />
        <FloatAction icon="shield" label="Дружина" badge={teamReady} onClick={() => setOpen("team")} tone="mint" />
        <FloatAction icon="settings" label="Ещё" onClick={() => setOpen("more")} tone="slate" />
      </nav>

      {open === "events" && (
        <Sheet title="События" tone="sky" onClose={() => setOpen(null)}>
          <div className="map-menu-list">
            <MenuAction icon="gift" label="Ежедневка" hint={dailyReady ? "Есть награда · задания и календарь" : "Задания и календарь подарков"} badge={dailyReady} onClick={() => setOpen("daily")} />
            <MenuAction icon="wheel" label="Колесо фей" hint={wheelFree ? "Бесплатное вращение сегодня" : "Бесплатное вращение — завтра"} badge={wheelFree} onClick={() => setOpen("wheel")} />
            <MenuAction icon="coin" label="Монетки" hint={rushFree ? "Монетный поток доступен сегодня" : "Сегодня сыграно · новый поток завтра"} badge={rushFree} onClick={() => setOpen("rush")} />
            <MenuAction icon="trophy" label="Сказочный марафон" hint={eventReady ? "Забери награду за очки" : "Копи очки за победы"} badge={eventReady} onClick={() => setOpen("event")} />
            <MenuAction icon="star" label="Сезон" hint={passReady ? "Есть открытая награда" : "Награды за опыт · бесплатные и премиум"} badge={passReady} onClick={() => setOpen("pass")} />
            <MenuAction icon="terem" label="Терем дня" hint={eventTodo ? "Награда за первую победу сегодня" : "Сегодня пройден · можно повторить"} badge={eventTodo} onClick={() => onPlay(eventLevel())} />
          </div>
        </Sheet>
      )}
      {open === "more" && (
        <Sheet title="Ещё" onClose={() => setOpen(null)}>
          <div className="inset mb-3 flex flex-wrap justify-center gap-x-4 gap-y-1 rounded-2xl px-3 py-2 text-[12px] font-black">
            <span><Icon kind="star" px={15} /> {stars} звёзд</span>
            <span>Побед: {state.wins}</span>
            {state.streak >= 2 && <span><Icon kind="flame" px={15} /> Серия ×{state.streak}</span>}
          </div>
          <div className="map-menu-list">
            <MenuAction icon="leaders" label="Лидеры" hint="Таблица героев и недельная гонка" onClick={() => setOpen("leaders")} />
            <MenuAction icon="cat" label="Хроника" hint={story ? "Новая история ждёт · прочитанные главы" : "Перечитай пройденные главы сказки"} onClick={() => setOpen("chronicle")} />
            <MenuAction icon="settings" label="Настройки" hint="Звук, подсказки, тема и сохранение" onClick={() => setOpen("settings")} />
          </div>
        </Sheet>
      )}
      {open === "chronicle" && (
        <Sheet title="Хроника" tone="sky" onClose={() => setOpen(null)}>
          <div className="map-menu-list">
            {chronicle.map((scene) => (
              <MenuAction key={scene.id} icon="cat" label={scene.title} hint={scene.id === story?.id ? "Новая глава истории" : "Прочитать ещё раз"} onClick={() => { setOpen(null); setStoryScene(scene); }} />
            ))}
            {chronicle.length === 0 && <p className="text-center text-[13px] opacity-70">История откроется по мере прохождения этапов.</p>}
          </div>
        </Sheet>
      )}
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
