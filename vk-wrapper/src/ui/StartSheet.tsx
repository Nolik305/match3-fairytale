import { useState } from "react";
import { createRun, objectiveProgress, starThresholds } from "../game/engine";
import { progressionIndex } from "../game/levels";
import type { LevelDef, SpecialKind } from "../game/types";
import { ENERGY_REFILL_GEMS } from "../meta/economy";
import { energyCap, EVENT_LEVEL_MIN, RESCUE_MOVES } from "../meta/save";
import { useMeta } from "../meta/useMeta";
import { showRewarded } from "../platform/vk";
import { ObjectiveIcon } from "./Sprite";
import { Sheet } from "./Sheet";
import { formatClock } from "./clock";

const PRE: { special: SpecialKind; stock: string; label: string; texture: string }[] = [
  { special: "rocketH", stock: "preRocket", label: "Ракета", texture: "sp_rocket_h" },
  { special: "bomb", stock: "preBomb", label: "Бомба", texture: "sp_bomb" },
  { special: "prism", stock: "prePrism", label: "Призма", texture: "sp_prism" },
];

/**
 * Предбоевой экран: цели, подсказка автора уровня и бустеры «до старта».
 * Энергия списывается на кнопке «Играть» — до этого игрок может выйти бесплатно.
 * Если прошлый забег прерван выходом, первым предлагаем «Продолжить» — он уже оплачен.
 */
export function StartSheet({
  level,
  onStart,
  onExit,
  resumable = false,
  onResume,
  rescue = false,
}: {
  level: LevelDef;
  /** false — старт не принят (нет сердец или двойной тап): бустеры не тратим. */
  onStart: (pre: SpecialKind[]) => boolean;
  onExit: () => void;
  resumable?: boolean;
  onResume: () => void;
  /** Жетон защиты после трёх поражений: попытка бесплатна и с бонусными ходами. */
  rescue?: boolean;
}) {
  const { state, dispatch } = useMeta();
  const [picked, setPicked] = useState<string[]>([]);
  const views = objectiveProgress(createRun(level, { seed: 1 }));
  const [, two, three] = starThresholds(level);
  const timed = level.timeSec !== undefined;
  const noEnergy = state.energy <= 0;

  const toggle = (stock: string): void => {
    if (picked.includes(stock)) return setPicked(picked.filter((s) => s !== stock));
    if ((state.boosts[stock] ?? 0) <= 0 || picked.length >= 2) return;
    setPicked([...picked, stock]);
  };

  const play = (): void => {
    const pre = PRE.filter((p) => picked.includes(p.stock));
    // Бустеры берём только когда старт принят: иначе двойной тап по «Играть»
    // списывал бы запасы, а забег начинался бы один раз.
    if (!onStart(pre.map((p) => p.special))) return;
    for (const p of pre) dispatch({ t: "useBooster", kind: p.stock as never });
  };

  return (
    <Sheet title={`${level.id >= EVENT_LEVEL_MIN ? "Терем дня" : `Уровень ${progressionIndex(level.id) + 1}`}. ${level.name}`} onClose={onExit}>
      <div className="mb-3 flex min-w-0 flex-wrap gap-2">
        {views.map((v) => (
          <div key={v.label} className="chip min-w-0 max-w-full">
            <ObjectiveIcon texture={v.texture} px={22} />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {v.label}: {v.target}
            </span>
          </div>
        ))}
      </div>
      <div className="mb-3 grid min-w-0 grid-cols-3 gap-2 text-center text-[clamp(9px,2.5vw,11px)] font-black [overflow-wrap:anywhere]">
        <div className="card min-w-0 px-[clamp(3px,1.2vw,7px)] py-2">
          <div className="whitespace-nowrap opacity-70">{timed ? "Время" : "Ходов"}</div>
          <div className="text-[clamp(16px,5vw,20px)] text-gold-2">
            {timed ? formatClock(level.timeSec! * 1000) : level.moves}
          </div>
        </div>
        <div className="card min-w-0 px-[clamp(3px,1.2vw,7px)] py-2">
          <div className="whitespace-nowrap opacity-70">{timed ? "Секунд на ★★" : "Ходов на ★★"}</div>
          <div className="text-[clamp(15px,4.6vw,19px)] text-gold-2">≤ {two}</div>
        </div>
        <div className="card min-w-0 px-[clamp(3px,1.2vw,7px)] py-2">
          <div className="whitespace-nowrap opacity-70">{timed ? "Секунд на ★★★" : "Ходов на ★★★"}</div>
          <div className="text-[clamp(15px,4.6vw,19px)] text-gold-2">≤ {three}</div>
        </div>
      </div>
      {level.hint && <p className="mb-3 rounded-2xl bg-gold/15 p-3 text-[14px] leading-snug text-gold-2">{level.hint}</p>}

      <div className="mb-4">
        <div className="mb-2 text-[13px] font-black uppercase tracking-wide opacity-70">Взять с собой</div>
        <div className="grid min-w-0 max-w-[220px] grid-cols-3 gap-2">
          {PRE.map((b) => {
            const owned = state.boosts[b.stock] ?? 0;
            const on = picked.includes(b.stock);
            return (
              <button
                key={b.stock}
                className={`grid h-[68px] min-w-0 w-full grid-cols-[minmax(0,1fr)] content-center place-items-center gap-0.5 rounded-2xl border-2 ${
                  on ? "-translate-y-1 border-gold bg-gold/25" : owned > 0 ? "slot" : "border-ink/10 bg-ink/5 opacity-50"
                }`}
                onClick={() => toggle(b.stock)}
                title={`${b.label} · в запасе ${owned}`}
              >
                <ObjectiveIcon texture={b.texture} px={32} />
                <span className="min-w-0 max-w-full text-[clamp(10px,3vw,11px)] font-black [overflow-wrap:anywhere]">{owned}</span>
              </button>
            );
          })}
        </div>
      </div>

      {resumable ? (
        <div className="space-y-2">
          <button className="btn btn-gold btn-lg btn-ready w-full" onClick={onResume}>
            Продолжить забег
          </button>
          <button className="btn btn-ghost w-full" onClick={play}>
            {rescue ? `Начать заново · бесплатно` : "Начать заново · 1 ♥"}
          </button>
        </div>
      ) : rescue ? (
        <div className="space-y-2">
          <p className="rounded-2xl bg-gold/15 p-3 text-center text-[14px] leading-snug text-gold-2">
            {timed
              ? "Включилась защита автора: на уровень «на время» прибавится 30 секунд, сердце не тратится."
              : `Включилась защита автора: ходов ${level.moves + RESCUE_MOVES} вместо ${level.moves}, сердце не тратится.`}
          </p>
          <button className="btn btn-gold btn-lg btn-ready w-full" onClick={play}>
            {timed ? "Играть · +30 секунд" : `Играть · +${RESCUE_MOVES} ходов`}
          </button>
        </div>
      ) : noEnergy ? (
        <div className="space-y-2">
          <p className="text-center text-[14px] opacity-80">Энергия кончилась — фишки не ходят. Сердце вернётся через пару минут.</p>
          <div className="flex flex-wrap justify-center gap-2">
            <button
              className="btn btn-mint"
              onClick={async () => {
                if (await showRewarded()) dispatch({ t: "adEnergy" });
              }}
            >
              Реклама · +2 ♥
            </button>
            <button className="btn btn-gold" disabled={state.gems < ENERGY_REFILL_GEMS} onClick={() => dispatch({ t: "topUpEnergy" })}>
              Все ♥ · {ENERGY_REFILL_GEMS} ◆
            </button>
            <button className="btn btn-ghost" onClick={onExit}>
              Позже
            </button>
          </div>
        </div>
      ) : (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <span className="chip min-w-0 max-w-full shrink-0">
            <ObjectiveIcon texture="ic_heart" px={20} />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {state.energy}/{energyCap(state)}
            </span>
          </span>
          <button className="btn btn-gold btn-lg btn-ready min-w-0 max-w-full flex-[1_1_160px] whitespace-normal px-[clamp(12px,4vw,34px)]! text-[clamp(16px,4.5vw,20px)]! [overflow-wrap:anywhere]" onClick={play}>
            Играть · 1 ♥
          </button>
        </div>
      )}
    </Sheet>
  );
}
