import { useState } from "react";
import { createRun, objectiveProgress, starThresholds } from "../game/engine";
import type { LevelDef, SpecialKind } from "../game/types";
import { ENERGY_REFILL_GEMS } from "../meta/economy";
import { energyCap, RESCUE_MOVES } from "../meta/save";
import { useMeta } from "../meta/useMeta";
import { showRewarded } from "../platform/vk";
import { ObjectiveIcon } from "./Sprite";
import { Sheet } from "./Sheet";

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
  onStart: (pre: SpecialKind[]) => void;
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
  const noEnergy = state.energy <= 0;

  const toggle = (stock: string): void => {
    if (picked.includes(stock)) return setPicked(picked.filter((s) => s !== stock));
    if ((state.boosts[stock] ?? 0) <= 0 || picked.length >= 2) return;
    setPicked([...picked, stock]);
  };

  const play = (): void => {
    const pre = PRE.filter((p) => picked.includes(p.stock));
    for (const p of pre) dispatch({ t: "useBooster", kind: p.stock as never });
    onStart(pre.map((p) => p.special));
  };

  return (
    <Sheet title={`Уровень ${level.id}. ${level.name}`} onClose={onExit}>
      <div className="mb-3 flex flex-wrap gap-2">
        {views.map((v) => (
          <div key={v.label} className="chip">
            <ObjectiveIcon texture={v.texture} px={22} />
            <span>
              {v.label}: {v.target}
            </span>
          </div>
        ))}
      </div>
      <div className="mb-3 grid grid-cols-3 gap-2 text-center text-[13px] font-black">
        <div className="card px-2 py-2">
          <div className="opacity-70">Ходов</div>
          <div className="text-[20px] text-gold-2">{level.moves}</div>
        </div>
        <div className="card px-2 py-2">
          <div className="opacity-70">★★ если ≤</div>
          <div className="text-[20px] text-gold-2">{two}</div>
        </div>
        <div className="card px-2 py-2">
          <div className="opacity-70">★★★ если ≤</div>
          <div className="text-[20px] text-gold-2">{three}</div>
        </div>
      </div>
      {level.hint && <p className="mb-3 rounded-2xl bg-gold/15 p-3 text-[14px] leading-snug text-gold-2">{level.hint}</p>}

      <div className="mb-4">
        <div className="mb-2 text-[13px] font-black uppercase tracking-wide opacity-70">Взять с собой</div>
        <div className="flex gap-2">
          {PRE.map((b) => {
            const owned = state.boosts[b.stock] ?? 0;
            const on = picked.includes(b.stock);
            return (
              <button
                key={b.stock}
                className={`grid h-[68px] w-[68px] place-content-center gap-0.5 rounded-2xl border-2 ${
                  on ? "-translate-y-1 border-gold bg-gold/25" : owned > 0 ? "slot" : "border-ink/10 bg-ink/5 opacity-50"
                }`}
                onClick={() => toggle(b.stock)}
                title={`${b.label} · в запасе ${owned}`}
              >
                <ObjectiveIcon texture={b.texture} px={32} />
                <span className="text-[11px] font-black">{owned}</span>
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
            Включилась защита автора: ходов {level.moves + RESCUE_MOVES} вместо {level.moves}, сердце не тратится.
          </p>
          <button className="btn btn-gold btn-lg btn-ready w-full" onClick={play}>
            Играть · +{RESCUE_MOVES} ходов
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
        <div className="flex items-center justify-between gap-3">
          <span className="chip">
            <ObjectiveIcon texture="ic_heart" px={20} />
            <span>
              {state.energy}/{energyCap(state)}
            </span>
          </span>
          <button className="btn btn-gold btn-lg btn-ready flex-1" onClick={play}>
            Играть · 1 ♥
          </button>
        </div>
      )}
    </Sheet>
  );
}
