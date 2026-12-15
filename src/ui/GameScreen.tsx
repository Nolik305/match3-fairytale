import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getLevel } from "../game/levels";
import { createRun, objectiveProgress } from "../game/engine";
import type { LevelDef, SpecialKind } from "../game/types";
import { BOOSTER_PRICE, failReward, winReward } from "../meta/economy";
import { eventId } from "../meta/events";
import { dayIndex, EVENT_LEVEL_MIN } from "../meta/save";
import { useMeta } from "../meta/useMeta";
import { haptic, isVK } from "../platform/vk";
import { prewarmTextures } from "../phaser/BootScene";
import { GameCanvas, type BoardHandle } from "./GameCanvas";
import type { Hud, RunFinished } from "../phaser/GameScene";
import { BoosterBar, type RunBooster } from "./BoosterBar";
import { LoseSheet, WinSheet } from "./ResultSheet";
import { StartSheet } from "./StartSheet";
import { ObjectiveIcon, Icon } from "./Sprite";
import { TopBar } from "./TopBar";

const CONTINUE_COST = 220;

export function GameScreen({ level: initial, onExit }: { level: LevelDef; onExit: () => void }) {
  const { state, dispatch } = useMeta();
  const [level, setLevel] = useState(initial);
  const [phase, setPhase] = useState<"pre" | "play" | "won" | "lost">("pre");
  const [pre, setPre] = useState<SpecialKind[]>([]);
  const [runKey, setRunKey] = useState(0);
  const [hud, setHud] = useState<Hud | null>(null);
  const [result, setResult] = useState<{ stars: number; score: number; noReward: boolean } | null>(null);
  const [armed, setArmed] = useState<RunBooster | null>(null);
  const board = useRef<BoardHandle | null>(null);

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
      if (r.won) {
        const reward = winReward(level.id, r.stars);
        dispatch({ t: "win", result: { levelId: level.id, stars: r.stars, score: r.score, cascade: r.cascade }, eventId: eventId(), ...reward });
        const noReward = isEvent && (eventDoneToday || eventWonHere.current);
        eventWonHere.current = true;
        setResult({ stars: r.stars, score: r.score, noReward });
        setPhase("won");
        haptic("success");
      } else {
        dispatch({ t: "fail", levelId: level.id, energy: true });
        dispatch({ t: "watchAd", coins: failReward(level.id).coins });
        setPhase("lost");
        haptic("warning");
      }
    },
    [dispatch, level.id, isEvent, eventDoneToday],
  );

  const restart = (next: LevelDef = level, withPre: SpecialKind[] = []): void => {
    dispatch({ t: "spendEnergy", levelId: next.id });
    setLevel(next);
    setPre(withPre);
    setHud(null);
    setResult(null);
    setArmed(null);
    setRunKey((k) => k + 1);
    setPhase("play");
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

  const next = getLevel(level.id + 1);
  const reward = result ? winReward(level.id, result.stars) : null;

  return (
    <div className="flex h-dvh flex-col">
      {/* flex-wrap: в 390px три чипа с заголовком в одну строку не помещаются и
          уезжают за край — валюты переносятся на вторую строку */}
      <header className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 pt-safe">
        <button className="btn btn-ghost px-3 py-2" onClick={onExit} aria-label="Назад">
          ←
        </button>
        <div className="min-w-fit flex-1 text-center">
          <div className="text-[13px] font-black uppercase tracking-wide opacity-70">
            {isEvent ? "Ивент-день" : `Уровень ${level.id}`}
          </div>
          <div className="title-3d text-[17px] leading-tight">{level.name}</div>
        </div>
        <TopBar className="ml-auto" />
      </header>

      <div className="mx-3 mt-2 flex items-stretch gap-2">
        <div className="card flex min-w-[86px] flex-col items-center justify-center px-2 py-1">
          <span className="text-[11px] font-black uppercase opacity-70">Ходы</span>
          <span className={`text-[26px] font-black ${hud && hud.movesLeft <= 5 ? "text-candy" : "text-gold-2"}`}>
            {hud?.movesLeft ?? level.moves}
          </span>
        </div>
        <div className="card flex flex-1 items-center gap-2 overflow-x-auto px-2 py-1 no-scroll">
          {goals.map((o) => (
            <div key={o.label} className="flex shrink-0 flex-col items-center gap-1">
              <div className="relative">
                <ObjectiveIcon texture={o.texture} px={30} />
                {o.finished && (
                  <span className="absolute -right-1 -top-1 grid h-4 w-4 place-items-center rounded-full bg-mint text-[10px] text-ink">✓</span>
                )}
              </div>
              <div className="bar h-2 w-[54px]">
                <i style={{ width: `${Math.min(100, (o.done / o.target) * 100)}%` }} />
              </div>
              <span className="text-[10px] font-black opacity-80">
                {o.done}/{o.target}
              </span>
            </div>
          ))}
        </div>
        <div className="card flex min-w-[96px] flex-col items-center justify-center px-2 py-1">
          <span className="text-[11px] font-black uppercase opacity-70">Счёт</span>
          <span className="text-[18px] font-black text-gold-2">{(hud?.score ?? 0).toLocaleString("ru-RU")}</span>
        </div>
      </div>

      <div className="relative flex flex-1 items-center justify-center overflow-hidden">
        {phase === "play" && (
          <GameCanvas
            level={level}
            pre={pre}
            seed={seed}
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
      </div>

      {phase === "play" && <BoosterBar armed={armed} onArm={arm} onBuy={buy} />}

      {phase === "pre" && (
        <StartSheet
          level={level}
          onExit={onExit}
          onStart={(chosen) => {
            if (!isVK()) dispatch({ t: "seenPromo", id: "first-run" });
            restart(level, chosen);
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
          onNext={() => (next ? restart(next) : onExit())}
          onReplay={() => restart(level, [])}
          onHome={onExit}
        />
      )}
      {phase === "lost" && (
        <LoseSheet
          movesCost={CONTINUE_COST}
          onContinue={() => {
            dispatch({
              t: "buy",
              offer: { id: "continue", kind: "booster", boosters: { moves: 1 } },
              price: { coins: CONTINUE_COST },
              id: "continue",
            });
            board.current?.addMoves(5);
            setPhase("play");
          }}
          onReplay={() => restart(level, [])}
          onHome={onExit}
        />
      )}
      {phase === "play" && (
        <div className="px-3 pb-safe text-center text-[11px] opacity-55">
          <Icon kind="bolt" px={14} className="mr-1 inline-block align-[-2px]" />
          Перетяни фишку соседней — своп. Пустой клик снимает выбор.
        </div>
      )}
    </div>
  );
}
