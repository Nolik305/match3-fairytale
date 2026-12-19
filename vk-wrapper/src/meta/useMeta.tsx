import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { DAY_MS, defaultMeta, loadMeta, msToNextEnergy, reduce, saveMeta, type MetaAction, type MetaState } from "./save";
import { enqueue, flushNow, resetServer, start as startSync, status as syncStatus, subscribe, type SyncStatus } from "./sync";

interface MetaApi {
  state: MetaState;
  dispatch: (action: MetaAction) => void;
  /** До следующей единицы энергии в миллисекундах (0 — шкала полна). */
  nextEnergyIn: number;
  reset: () => void;
  /** Состояние сервиса сейвов: вход, очередь, ревизия. */
  sync: SyncStatus;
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
  const [sync, setSync] = useState<SyncStatus>(syncStatus);
  const timer = useRef<number | undefined>(undefined);
  /** Свежий сейв под рукой: сервис спрашивает его один раз, при переносе. */
  const live = useRef(state);
  live.current = state;

  // Сейв пишем debounce'ом: на всплеске действий лишние JSON.stringify не нужны.
  useEffect(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => saveMeta(state), 250);
    return () => window.clearTimeout(timer.current);
  }, [state]);

  // Вход в сервис сейвов один раз при старте. Подписку ставим до входа: первая
  // смена фазы случается сразу, ещё до первого ожидания, и её нельзя пропустить.
  useEffect(() => {
    const off = subscribe(setSync);
    void startSync({ adopt: (next) => raw({ t: "adopt", state: next }), local: () => live.current });
    return off;
  }, []);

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
  // Очередь действий уходит следом: fetch с keepalive доживает запрос.
  useEffect(() => {
    const flush = () => {
      saveMeta(state);
      flushNow();
    };
    document.addEventListener("visibilitychange", flush);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", flush);
      window.removeEventListener("pagehide", flush);
    };
  }, [state]);

  const dispatch = useCallback((action: MetaAction) => {
    // Тик — служебный: энергию сервер пересчитает по своим часам. Adopt пришёл
    // с сервера, отправлять его обратно смысла нет.
    if (action.t !== "tick" && action.t !== "adopt") enqueue(action);
    raw(action);
  }, []);
  const reset = useCallback(() => {
    raw({ t: "reset" });
    // Стирать надо и серверную копию: истина хранится там, иначе следующий вход
    // вернёт старый прогресс.
    void resetServer();
  }, []);

  const api = useMemo<MetaApi>(
    () => ({ state, dispatch, nextEnergyIn, reset, sync }),
    [state, dispatch, reset, nextEnergyIn, sync],
  );
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

export function useMeta(): MetaApi {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useMeta вызван вне MetaProvider");
  return ctx;
}
