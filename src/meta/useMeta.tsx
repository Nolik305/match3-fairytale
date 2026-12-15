import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, type ReactNode } from "react";
import { DAY_MS, defaultMeta, loadMeta, msToNextEnergy, reduce, saveMeta, type MetaAction, type MetaState } from "./save";

interface MetaApi {
  state: MetaState;
  dispatch: (action: MetaAction) => void;
  /** До следующей единицы энергии в миллисекундах (0 — шкала полна). */
  nextEnergyIn: number;
  reset: () => void;
}

const Ctx = createContext<MetaApi | null>(null);

function init(now: number): MetaState {
  return typeof window === "undefined" ? defaultMeta(now) : loadMeta(now);
}

/** React ждёт редьюсер ровно из двух аргументов — хвостовый `now` подставляется здесь. */
function metaReducer(state: MetaState, action: MetaAction): MetaState {
  return reduce(state, action);
}

export function MetaProvider({ children }: { children: ReactNode }) {
  const [state, raw] = useReducer(metaReducer, Date.now(), init);
  const timer = useRef<number | undefined>(undefined);

  // Сейв пишем debounce'ом: на всплеске действий лишние JSON.stringify не нужны.
  useEffect(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => saveMeta(state), 250);
    return () => window.clearTimeout(timer.current);
  }, [state]);

  // Энергия копится по часам, пока вкладка открыта: будимся ровно в момент прибавки.
  const nextEnergyIn = msToNextEnergy(state);
  useEffect(() => {
    if (nextEnergyIn <= 0) return;
    const at = window.setTimeout(() => raw({ t: "tick" }), nextEnergyIn + 50);
    return () => window.clearTimeout(at);
  }, [nextEnergyIn]);

  // Полночь без единого действия тоже должна перекатывать задания и сезон:
  // тик будит редьюсер, а тот уже делает roll.
  useEffect(() => {
    const at = window.setTimeout(() => raw({ t: "tick" }), DAY_MS - (Date.now() % DAY_MS) + 500);
    return () => window.clearTimeout(at);
  }, [state.questDay]);

  // Ушёл в фон — записываем сейв сразу, вкладку могли закрыть без разгрузки.
  useEffect(() => {
    const flush = () => saveMeta(state);
    document.addEventListener("visibilitychange", flush);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", flush);
      window.removeEventListener("pagehide", flush);
    };
  }, [state]);

  const dispatch = useCallback((action: MetaAction) => raw(action), []);
  const reset = useCallback(() => raw({ t: "reset" }), []);

  const api = useMemo<MetaApi>(() => ({ state, dispatch, nextEnergyIn, reset }), [state, dispatch, reset, nextEnergyIn]);
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

export function useMeta(): MetaApi {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useMeta вызван вне MetaProvider");
  return ctx;
}
