import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getLevel, nextLevelId, progressionIndex } from "../game/levels";
import { createRun, objectiveProgress } from "../game/engine";
import { clearRun, FTUE_KEY, loadRun, saveRun, type ResumeSnapshot } from "../game/resume";
import type { LevelDef, LoseReason, SpecialKind } from "../game/types";
import { BOOSTER_PRICE, winReward } from "../meta/economy";
import { eventId } from "../meta/events";
import { dayIndex, EVENT_LEVEL_MIN, RESCUE_AT, RESCUE_MOVES } from "../meta/save";
import { useMeta } from "../meta/useMeta";
import { shout as shoutVoice, type Voice } from "../meta/voices";
import { haptic, isVK } from "../platform/vk";
import { prewarmTextures } from "../phaser/BootScene";
import { GameCanvas, type BoardHandle } from "./GameCanvas";
import type { Hud, RunFinished } from "../phaser/GameScene";
import { BoosterBar, type RunBooster } from "./BoosterBar";
import { LoseSheet, WinSheet } from "./ResultSheet";
import { StartSheet } from "./StartSheet";
import { ObjectiveIcon, Icon } from "./Sprite";
import { Sheet } from "./Sheet";
import { formatClock } from "./clock";

const CONTINUE_COST = 220;
/** Сколько секунд даёт продолжение забега за монеты и защита автора — и на уровнях «на время». */
const CONTINUE_TIME_MS = 30_000;

function ftueDone(): boolean {
  try {
    return !!localStorage.getItem(FTUE_KEY);
  } catch {
    return true;
  }
}

export function GameScreen({ level: initial, onExit }: { level: LevelDef; onExit: () => void }) {
  const { state, dispatch } = useMeta();
  const [level, setLevel] = useState(initial);
  const [phase, setPhase] = useState<"pre" | "play" | "won" | "lost">("pre");
  const [pre, setPre] = useState<SpecialKind[]>([]);
  const [runKey, setRunKey] = useState(0);
  const [hud, setHud] = useState<Hud | null>(null);
  const [result, setResult] = useState<{ stars: number; score: number; noReward: boolean } | null>(null);
  /** Поражение наступило от хода или от сгоревшей свечи — лист итога говорит разное. */
  const [lostBy, setLostBy] = useState<LoseReason>();
  const [armed, setArmed] = useState<RunBooster | null>(null);
  const [askExit, setAskExit] = useState(false);
  // Недоигранный забег с прошлого входа: стартовый лист предложит продолжить.
  const [saved, setSaved] = useState<ResumeSnapshot | null>(() => loadRun(initial.id));
  const [canvasResume, setCanvasResume] = useState<ResumeSnapshot | null>(null);
  // Признак обучения фиксируется на попытку: обновление HUD не должно пересоздавать Phaser.
  const [ftue, setFtue] = useState(false);
  // Защита активна в текущем забеге: жетон одноразовый, а бонус живёт до конца попытки.
  const [rescueOn, setRescueOn] = useState(false);
  /** Выкрик героя в забеге: пузырь над полем, четыре секунды и вон. */
  const [shoutV, setShoutV] = useState<{ v: Voice; id: number } | null>(null);
  const shoutTimer = useRef(0);
  const shouted = useRef<Set<string>>(new Set());
  const board = useRef<BoardHandle | null>(null);
  /** Замок на один тик: снимается, когда новый забег уже смонтирован. */
  const lock = useRef(false);
  useEffect(() => {
    lock.current = false;
  }, [phase, runKey]);

  // Пока игрок читает стартовый лист, красим генерируемые текстуры в общий кеш:
  // боот уровня тогда только вешает готовые канвасы на новый GL-контекст.
  useEffect(() => {
    const t = setTimeout(prewarmTextures, 200);
    return () => clearTimeout(t);
  }, []);

  const isEvent = level.id >= EVENT_LEVEL_MIN;
  // Снимок на момент входа: ивент, закрытый сегодня, награды больше не даёт —
  // это решение редьюсера, и плашка победы обязана врать одинаково с ним.
  const eventDoneToday = useState(() => initial.id >= EVENT_LEVEL_MIN && state.eventLevelDay === dayIndex())[0];
  const eventWonHere = useRef(false);

  const seed = useMemo(() => (Date.now() ^ (level.id * 7919)) >>> 0, [level.id, runKey]);

  /** Уровень «на время»: HUD показывает таймер, бустер «+ходы» скрыт, забег не сохраняется. */
  const timed = level.timeSec !== undefined;

  // Движок берёт число ходов из определения уровня — защита докупает их именно здесь,
  // а не в UI-обвязке, чтобы HUD, звёздные пороги и реплей видели одно и то же поле.
  // На уровнях «на время» защита докупает секунды: ходы там бесконечны.
  const playLevel = useMemo(
    () =>
      rescueOn
        ? timed
          ? { ...level, timeSec: level.timeSec! + CONTINUE_TIME_MS / 1000 }
          : { ...level, moves: level.moves + RESCUE_MOVES }
        : level,
    [level, rescueOn, timed],
  );

  /* Цели с нулевым прогрессом нужны, чтобы строка HUD не подпрыгнула на пару
     пикселей, когда придёт первый кадр: Phaser в RESIZE менят размер холста
     только по window resize, а не по ResizeObserver, и поле осталось бы с
     «доигровым» холстом. */
  const preview = useMemo(() => objectiveProgress(createRun(level, { seed: 1 })), [level]);
  const goals = hud?.objectives ?? preview;

  const finish = useCallback(
    (r: RunFinished) => {
      // Прогресс заданий капает и с проигранного забега — раньше dispatch, чем
      // любые награды, чтобы статистика не зависела от исхода.
      dispatch({ t: "runStats", stats: r.stats });
      // Забег доигран — слот возобновления больше не нужен ни за победу, ни за поражение.
      clearRun();
      setSaved(null);
      if (r.won) {
        const reward = winReward(level.id, r.stars);
        dispatch({ t: "win", result: { levelId: level.id, stars: r.stars, score: r.score, cascade: r.cascade }, eventId: eventId(), ...reward });
        const noReward = isEvent && (eventDoneToday || eventWonHere.current);
        eventWonHere.current = true;
        setResult({ stars: r.stars, score: r.score, noReward });
        setPhase("won");
        haptic("success");
      } else {
        setLostBy(r.reason ?? "moves");
        dispatch({ t: "fail", levelId: level.id });
        setPhase("lost");
        haptic("warning");
      }
    },
    [dispatch, level.id, isEvent, eventDoneToday],
  );

  const say = useCallback((kind: Parameters<typeof shoutVoice>[0]) => {
    const v = shoutVoice(kind);
    const id = Date.now();
    setShoutV({ v, id });
    window.clearTimeout(shoutTimer.current);
    shoutTimer.current = window.setTimeout(() => setShoutV((c) => (c && c.id === id ? null : c)), 4000);
  }, []);

  // На новый забег выкрики копятся заново: один на тип события, иначе фитиль
  // кричал бы на каждом тике HUD.
  useEffect(() => {
    shouted.current = new Set();
    setShoutV(null);
  }, [runKey]);
  useEffect(() => () => window.clearTimeout(shoutTimer.current), []);

  // Выкрик слушает HUD: свеча в начале забега, огарок фитиля, последние ходы, каскад.
  useEffect(() => {
    if (phase !== "play" || !hud) return;
    const fire = (kind: Parameters<typeof shoutVoice>[0]): void => {
      if (shouted.current.has(kind)) return;
      shouted.current.add(kind);
      say(kind);
    };
    const candles = (playLevel.blockers ?? []).filter((b) => b.kind === "candle");
    if (candles.length) fire("candleStart");
    if (hud.movesLeft <= 3) fire("lastMoves");
    if (candles.length) {
      const minWick = Math.min(...candles.map((c) => c.timer ?? 99));
      if (minWick - (playLevel.moves - hud.movesLeft) <= 3) fire("wickLow");
    }
    if (hud.cascade >= 4) fire("bigCascade");
  }, [hud, phase, playLevel, say]);

  const restart = (next: LevelDef = level, withPre: SpecialKind[] = [], resume: ResumeSnapshot | null = null): boolean => {
    // Продолжение уже оплачено прошлым стартом: энергия списывается только за свежую попытку.
    // Защищённая попытка бесплатна — вместо сердца сгорает одноразовый жетон.
    const rescue = resume ? !!resume.rescue : state.rescueLevel === next.id;
    // Сердца кончились — платная попытка не начинается: иначе «Ещё раз» на пустой
    // шкале крутил бы уровень бесплатно, и энергия переставала быть ограничителем.
    if (!resume && !rescue && state.energy <= 0) return false;
    // Замок от двойного тапа: оба клика доходят до обработчика до перерисовки листа,
    // и без него один старт стоил бы двух сердец (плюс два предбоевых бустера).
    if (lock.current) return false;
    lock.current = true;
    if (!resume) {
      if (rescue) dispatch({ t: "consumeRescue" });
      else dispatch({ t: "spendEnergy", levelId: next.id });
    }
    setRescueOn(rescue);
    setFtue(next.id === 1 && !resume && !ftueDone());
    clearRun();
    setSaved(null);
    setCanvasResume(resume);
    setLevel(next);
    setPre(withPre);
    setHud(null);
    setResult(null);
    setLostBy(undefined);
    setArmed(null);
    setRunKey((k) => k + 1);
    setPhase("play");
    return true;
  };

  const leave = (): void => {
    const snap = phase === "play" ? board.current?.snapshot() : null;
    // Без флага защиты возобновлённый забег потерял бы докупленные ходы: движок
    // строит поле по определению уровня. Уровни «на время» не сохраняются вовсе:
    // реплей вводов вернул бы поле, но не время — забег пришлось бы начинать заново.
    if (snap && !timed) saveRun(level.id, { ...snap, rescue: rescueOn || undefined });
    onExit();
  };

  const arm = (kind: RunBooster): void => {
    if (armed === kind) {
      board.current?.cancelBooster();
      setArmed(null);
      return;
    }
    board.current?.setBooster(kind);
    setArmed(kind);
  };

  const buy = (kind: RunBooster): void => {
    const price = BOOSTER_PRICE[kind];
    if (state.coins < (price.coins ?? 0)) return;
    dispatch({ t: "buy", offer: { id: `b-${kind}`, kind: "booster", boosters: { [kind]: 1 } }, price: { coins: price.coins }, id: `b-${kind}` });
    arm(kind);
  };

  const nextId = nextLevelId(level.id);
  const next = nextId === null ? undefined : getLevel(nextId);
  const changesChapter = next !== undefined && next.chapter !== level.chapter;
  const reward = result ? winReward(level.id, result.stars) : null;
  // Листы показываются после редьюсера: к этому моменту fail/win уже посчитали серию.
  const rescued = state.rescueLevel === level.id;
  const toRescue = Math.max(0, RESCUE_AT - (state.failLevel === level.id ? state.failStreak : 0));

  return (
    <div className="game-screen mx-auto flex h-dvh w-full flex-col overflow-hidden">
      <header className="game-header">
        <button className="btn btn-ghost game-back" onClick={() => (phase === "play" ? setAskExit(true) : onExit())} aria-label="Назад на карту">
          ←
        </button>
        <div className="game-header-title min-w-0 text-center">
          <div className="text-[10px] font-black uppercase tracking-wide opacity-70">
            {isEvent ? "Терем дня" : `Уровень ${progressionIndex(level.id) + 1}`}
          </div>
          <div className="title-3d game-level-name" title={level.name}>{level.name}</div>
        </div>
        <span className="hud-chip hud-energy game-header-hearts">
          <span className="hud-medal" aria-hidden="true">
            <Icon kind="energy" px={19} />
          </span>
          <span className="hud-value">{state.energy}</span>
          <span className="sr-only"> сердец осталось</span>
        </span>
      </header>

      <div className="game-hud">
        {timed ? (
          <div
            className="hud-plate game-moves"
            aria-label={`Осталось времени: ${formatClock(hud?.timeLeftMs ?? level.timeSec! * 1000)}`}
          >
            <span className="text-[11px] font-black uppercase opacity-70">Время</span>
            <span
              className={`game-moves-count ${
                (hud?.timeLeftMs ?? Infinity) <= 10_000 ? "text-candy-2" : "text-gold-2"
              }`}
            >
              {formatClock(hud?.timeLeftMs ?? level.timeSec! * 1000)}
            </span>
          </div>
        ) : (
          <div className="hud-plate game-moves" aria-label={`Осталось ходов: ${hud?.movesLeft ?? playLevel.moves}`}>
            <span className="text-[11px] font-black uppercase opacity-70">Ходы</span>
            <span className={`game-moves-count ${hud && hud.movesLeft <= 5 ? "text-candy-2" : "text-gold-2"}`}>
              {hud?.movesLeft ?? playLevel.moves}
            </span>
          </div>
        )}
        <div className="hud-plate game-objectives">
          <div className="flex min-w-0 items-center justify-between gap-2">
            <span className="text-[11px] font-black uppercase opacity-70">Цели</span>
            <span className="game-score">Счёт: {(hud?.score ?? 0).toLocaleString("ru-RU")}</span>
          </div>
          <div className="game-goals" role="group" aria-label="Цели уровня">
            {goals.map((o) => (
              <div key={o.label} className="game-goal" title={`${o.label}: ${o.done}/${o.target}`} aria-label={`${o.label}: ${o.done} из ${o.target}${o.finished ? ", выполнено" : ""}`}>
                <div className="relative">
                  <ObjectiveIcon texture={o.texture} px={30} />
                  {o.finished && (
                    <span className="on-mint absolute -right-1 -top-1 grid h-4 w-4 place-items-center rounded-full text-[10px]" aria-hidden="true">✓</span>
                  )}
                </div>
                <div className="bar game-goal-bar" aria-hidden="true">
                  <i style={{ width: `${Math.min(100, (o.done / o.target) * 100)}%` }} />
                </div>
                <span className="game-goal-count">{o.done}/{o.target}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="game-board relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
        {/* Холст живёт до закрытия листа: «+5 ходов» продолжает этот же забег, а
            не собирает новый с нуля — иначе докупка хода стирала бы весь прогресс. */}
        {phase !== "pre" && (
          <GameCanvas
            level={playLevel}
            pre={pre}
            seed={seed}
            resume={canvasResume}
            ftue={ftue}
            handle={board}
            onHud={setHud}
            onFinish={finish}
            onBooster={(kind) => dispatch({ t: "useBooster", kind })}
          />
        )}
        {/* Первые кадры Phaser грузят атлас в новый контекст: пустоту закрываем
            плашкой, чтобы вход не выглядел зависанием. */}
        {phase === "play" && !hud && (
          <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center">
            <span className="card px-4 py-2 text-[14px] font-black">Терем строится…</span>
          </div>
        )}
        {armed && (
          <div className="pointer-events-none absolute inset-x-0 bottom-2 text-center text-[13px] font-black text-gold-2 drop-shadow">
            Выбери фишку —{" "}
            {armed === "hammer"
              ? "молот ударит по ней"
              : armed === "swap"
                ? "первый из пары обмена"
                : armed === "shuffle"
                  ? "перетасовка"
                  : "пять ходов сверху"}
          </div>
        )}
        {shoutV && phase === "play" && (
          <div className="shout-wrap" key={shoutV.id}>
            <Icon kind={shoutV.v.icon.replace(/^ic_/, "")} px={40} />
            <span className="shout">{shoutV.v.text}</span>
          </div>
        )}
      </div>

      {phase === "play" && <BoosterBar armed={armed} onArm={arm} onBuy={buy} timed={timed} />}

      {phase === "pre" && (
        <StartSheet
          level={level}
          onExit={onExit}
          resumable={!!saved}
          rescue={rescued}
          onResume={() => saved && restart(level, saved.pre ?? [], saved)}
          onStart={(chosen) => {
            const started = restart(level, chosen);
            if (started && !isVK()) dispatch({ t: "seenPromo", id: "first-run" });
            return started;
          }}
        />
      )}
      {phase === "won" && reward && result && (
        <WinSheet
          levelId={level.id}
          stars={result.stars}
          score={result.score}
          coins={reward.coins}
          gems={reward.gems}
          hasNext={!!next}
          subtitle={isEvent ? "ивент-день" : undefined}
          finalLabel={isEvent ? (result.noReward ? "Награды — завтра" : "Терем дня пройден!") : undefined}
          hideReward={result.noReward}
          nextLabel={changesChapter ? "Следующий этап →" : undefined}
          onNext={onExit}
          onReplay={() => restart(level, [])}
          onHome={onExit}
        />
      )}
      {phase === "lost" && (
        <LoseSheet
          movesCost={CONTINUE_COST}
          lostBy={lostBy}
          rescued={rescued}
          toRescue={toRescue}
          onContinue={() => {
            // Монеты берём только если есть что продолжать: без живого холста
            // addMoves/addTime — пустой вызов, и игрок заплатил бы за ничего.
            const live = board.current;
            if (!live || lock.current) return;
            lock.current = true;
            dispatch({
              t: "buy",
              offer: { id: "continue", kind: "booster", boosters: { moves: 1 } },
              price: { coins: CONTINUE_COST },
              id: "continue",
            });
            if (timed) live.addTime(CONTINUE_TIME_MS);
            else live.addMoves(5);
            setPhase("play");
          }}
          onReplay={() => restart(level, [])}
          onHome={onExit}
        />
      )}
      {askExit && (
        <Sheet title="Выйти из уровня?" onClose={() => setAskExit(false)}>
          <p className="mb-4 text-center text-[14px] opacity-80">
            {timed
              ? "Энергия и предбоевые бустеры уже списаны, а уровень «на время» не сохраняется — с карты можно попробовать заново."
              : "Энергия и предбоевые бустеры уже списаны, но забег сохранится — с карты можно продолжить с того же места."}
          </p>
          <div className="flex flex-col gap-2">
            <button className="btn btn-gold" onClick={() => setAskExit(false)}>
              Остаться
            </button>
            <button className="btn btn-ghost" onClick={leave}>
              Всё равно выйти
            </button>
          </div>
        </Sheet>
      )}
      {phase === "play" && (
        <div className="px-3 pb-safe text-center text-[11px] opacity-55">
          <Icon kind="bolt" px={14} className="mr-1 inline-block align-[-2px]" />
          {ftue && !ftueDone()
            ? "Собери три в ряд: перетяни фишку к соседней. Подсветка — лишь подсказка."
            : "Перетяни фишку соседней — своп. Пустой клик снимает выбор."}
        </div>
      )}
    </div>
  );
}
