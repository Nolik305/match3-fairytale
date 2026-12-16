import { useRef, useState } from "react";
import { WHEEL_SPIN_GEMS, pickWheelIndex, wheelPrizes, type WheelPrize } from "../../meta/events";
import { dayIndex } from "../../meta/save";
import { requestWheelSpin } from "../../meta/sync";
import { useMeta } from "../../meta/useMeta";
import { Icon } from "../Sprite";
import { Sheet } from "../Sheet";

const SECTIONS = 8;
const STEP = 360 / SECTIONS;
/** Полусектор: сектор 0 центрирован вверх при rot = 0. */
const OFFSET = -STEP / 2;
const SPIN_MS = 3600;

const CONIC = `conic-gradient(${[
  "#f6d36b", "#f19a8d", "#7ecbff", "#8fe3b0",
  "#f6d36b", "#f19a8d", "#7ecbff", "#8fe3b0",
].join(", ")})`;

interface Slot {
  prize: WheelPrize;
  angle: number;
}

/**
 * Колесо фортуны: бесплатный спин раз в сутки, дальше — за кристаллы.
 * Секторы — CSS conic-gradient, подписи повёрнуты вместе с колесом; остановка
 * считается так, чтобы указатель сверху попал ровно в выбранный сектор.
 */
export function WheelSheet({ onClose }: { onClose: () => void }) {
  const { state, dispatch } = useMeta();
  const prizes = wheelPrizes();
  const slots: Slot[] = prizes.map((prize, i) => ({ prize, angle: OFFSET + i * STEP }));
  const free = state.wheelDay !== dayIndex();

  const [rot, setRot] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [won, setWon] = useState<WheelPrize | null>(null);
  /** Пока сектор спрашивают у сервера, второй спин не запускаем. */
  const busy = useRef(false);

  function spin() {
    if (spinning || busy.current) return;
    if (!free && state.gems < WHEEL_SPIN_GEMS) return;
    busy.current = true;
    void (async () => {
      try {
        // Сектор присуждает сервер: приз в запросе игроку не верим, а указатель
        // должен остановиться ровно на том секторе, который сервер назвал.
        const spun = await requestWheelSpin();
        const idx = spun?.index ?? pickWheelIndex(Math.random(), prizes);
        const prize = spun?.prize ?? prizes[idx];
        // Бесплатность берём у сервера: локальное состояние могло устареть, а цена
        // в действии обязана совпадать с той, что спишет редьюсер.
        const paid = !(spun?.free ?? free);
        setWon(null);
        setSpinning(true);
        // Целых 4 оборота + доводка до нужного сектора от текущего угла.
        const base = rot - Math.floor(rot / 360) * 360;
        const target = (360 - slots[idx].angle - 0.4) % 360; // чуть левее центра — указатель «прошёл» сектор
        const delta = (target - base + 360) % 360;
        setRot(rot + 4 * 360 + delta);
        window.setTimeout(() => {
          setSpinning(false);
          setWon(prize);
          dispatch({ t: "spinWheel", free: !paid, gemsCost: paid ? WHEEL_SPIN_GEMS : 0, prize });
        }, SPIN_MS);
      } finally {
        busy.current = false;
      }
    })();
  }

  const prizeText = won
    ? won.energy
      ? "Энергия восстановлена!"
      : [
          won.coins ? `${won.coins} монет` : null,
          won.gems ? `${won.gems} кристаллов` : null,
          won.booster ? "бустер" : null,
        ].filter(Boolean).join(" + ")
    : null;

  return (
    <Sheet title="Колесо фей" tone="gold" onClose={onClose}>
      <p className="mb-3 text-[14px] opacity-80">
        {free ? "Бесплатное кручение сегодня доступно." : `Бесплатный спин уже взят. Повтор — за ${WHEEL_SPIN_GEMS} ◆.`}
      </p>
      <div className="mb-4 flex flex-col items-center">
        <div className="wheel-face relative aspect-square w-full max-w-[266px]">
          {/* указатель */}
          <div
            className="absolute left-1/2 top-[-6px] z-20 -translate-x-1/2"
            style={{
              width: 0,
              height: 0,
              borderLeft: "12px solid transparent",
              borderRight: "12px solid transparent",
              borderTop: "22px solid #e0537f",
            }}
          />
          <div
            className="absolute inset-0 overflow-hidden rounded-full border-4 border-gold-2 shadow-[0_8px_24px_rgba(80,40,10,.25)]"
            style={{
              background: CONIC,
              transform: `rotate(${rot}deg)`,
              transition: spinning ? `transform ${SPIN_MS}ms cubic-bezier(0.16, 0.9, 0.24, 1)` : "none",
            }}
          >
            {/* границы секторов */}
            {slots.map((s, i) => (
              <div
                key={i}
                className="absolute left-1/2 top-1/2 h-1/2 w-[2px] origin-top -translate-x-1/2 bg-white/50"
                style={{ transform: `translateX(-50%) rotate(${s.angle + STEP / 2}deg)` }}
              />
            ))}
            {slots.map((s, i) => (
              <div
                key={i}
                className="absolute left-1/2 top-1/2 flex flex-col items-center gap-0.5"
                style={{ transform: `translate(-50%,-50%) rotate(${s.angle}deg) translateY(calc(var(--wheel-size) * -0.33)) rotate(${-s.angle}deg)` }}
              >
                <Icon kind={s.prize.icon} px={26} />
                <span className="text-[11px] font-black" style={{ color: "rgba(34,54,79,0.8)" }}>{s.prize.label}</span>
              </div>
            ))}
            <div className="absolute left-1/2 top-1/2 h-12 w-12 -translate-x-1/2 -translate-y-1/2 rounded-full border-4 b-line bg-gold-2" />
          </div>
        </div>
        {prizeText && (
          <div className="mt-3 rounded-full bg-mint/20 px-4 py-1.5 text-[14px] font-black text-mint">
            Выигрыш: {prizeText}
          </div>
        )}
      </div>
      <button
        className="btn btn-gold btn-lg w-full btn-ready"
        disabled={spinning || (!free && state.gems < WHEEL_SPIN_GEMS)}
        onClick={spin}
      >
        {spinning ? "Крутится…" : free ? "Крутить бесплатно" : `Крутить за ${WHEEL_SPIN_GEMS} ◆`}
      </button>
    </Sheet>
  );
}
