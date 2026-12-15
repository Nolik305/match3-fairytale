import { useState } from "react";
import { useMeta } from "../../meta/useMeta";
import { isVK } from "../../platform/vk";
import { Sheet } from "../Sheet";

function Toggle({ label, hint, on, onChange }: { label: string; hint: string; on: boolean; onChange: (next: boolean) => void }) {
  return (
    <button className="row mb-2 flex w-full items-center gap-3 rounded-[20px] px-3 py-2 text-left" onClick={() => onChange(!on)}>
      <span className="flex-1">
        <span className="block text-[15px] font-black">{label}</span>
        <span className="block text-[12px] opacity-65">{hint}</span>
      </span>
      <span className={`relative h-8 w-14 rounded-full transition ${on ? "bg-mint" : "bg-ink/30"}`}>
        <span className={`knob absolute top-1 h-6 w-6 rounded-full transition-all ${on ? "left-7" : "left-1"}`} />
      </span>
    </button>
  );
}

export function SettingsSheet({ onClose }: { onClose: () => void }) {
  const { state, dispatch, reset } = useMeta();
  const [confirm, setConfirm] = useState(false);

  return (
    <Sheet title="Настройки" onClose={onClose}>
      <Toggle
        label="Звуки"
        hint="Щелчки свопов и взрывы"
        on={state.sound}
        onChange={(next) => dispatch({ t: "settings", patch: { sound: next } })}
      />
      <Toggle
        label="Музыка"
        hint="Тихая сказочная петля в меню"
        on={state.music}
        onChange={(next) => dispatch({ t: "settings", patch: { music: next } })}
      />
      <Toggle
        label="Подсказки"
        hint="Поле само покажет ход, если зависнуть"
        on={state.hints}
        onChange={(next) => dispatch({ t: "settings", patch: { hints: next } })}
      />

      <div className="row mb-2 flex items-center gap-3 rounded-[20px] px-3 py-2">
        <span className="flex-1">
          <span className="block text-[15px] font-black">Тема</span>
          <span className="block text-[12px] opacity-65">Тёмная — стиль «Бездны»</span>
        </span>
        {(["light", "dark"] as const).map((t) => (
          <button
            key={t}
            className={`btn ${state.theme === t ? "btn-gold" : "btn-ghost"} px-3! py-1.5! text-[12px]!`}
            onClick={() => dispatch({ t: "settings", patch: { theme: t } })}
          >
            {t === "light" ? "Светлая" : "Тёмная"}
          </button>
        ))}
      </div>

      <div className="inset mt-3 rounded-[20px] p-3 text-[12px] leading-relaxed opacity-80">
        Прогресс хранится локально{isVK() ? " и синхронизируется с аккаунтом VK" : ""}. Сейчас: уровень {state.level}, ★{" "}
        {Object.values(state.stars).reduce((a, b) => a + b, 0)}, побед {state.wins}, лучший каскад ×{state.bestCascade}.
      </div>

      <div className="mt-3 flex gap-2">
        <button className="btn btn-ghost flex-1" onClick={onClose}>
          Готово
        </button>
        {confirm ? (
          <button
            className="btn btn-candy flex-1"
            onClick={() => {
              reset();
              onClose();
            }}
          >
            Точно стереть?
          </button>
        ) : (
          <button className="btn btn-candy flex-1" onClick={() => setConfirm(true)}>
            Сбросить прогресс
          </button>
        )}
      </div>
    </Sheet>
  );
}
