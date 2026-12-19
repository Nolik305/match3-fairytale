import { BOARD_COLS, BOARD_ROWS, type BoosterKind, type Pos, type SpecialKind } from "./types";

/** Одно действие игрока: теми же вызовами движок воспроизводит забег точь-в-точь. */
export type RunInput =
  | { t: "swap"; a: Pos; b: Pos }
  | { t: "booster"; kind: BoosterKind; pos: Pos; second?: Pos }
  | { t: "moves"; n: number };

export interface ResumeSnapshot {
  seed: number;
  pre?: SpecialKind[];
  inputs: RunInput[];
  /** Защищённая попытка («защита автора»): поле играется с +5 ходами, реплей обязан их вернуть. */
  rescue?: boolean;
}

const RUN_KEY = "skaz:run:v1";
/** Отмечает, что игрок совершил первый обучающий своп. */
export const FTUE_KEY = "skaz:ftue:v1";
/** Сутки: дольше «недоигранного» уровня в ленте быть не должно. */
const TTL_MS = 24 * 60 * 60 * 1000;

interface StoredRun extends ResumeSnapshot {
  levelId: number;
  rows: number;
  cols: number;
  at: number;
}

export function saveRun(levelId: number, snap: ResumeSnapshot): void {
  try {
    localStorage.setItem(RUN_KEY, JSON.stringify({ ...snap, levelId, rows: BOARD_ROWS, cols: BOARD_COLS, at: Date.now() } satisfies StoredRun));
  } catch {
    /* приватный режим WebView: забег просто не сохранится */
  }
}

export function loadRun(levelId: number): ResumeSnapshot | null {
  try {
    const raw = localStorage.getItem(RUN_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as StoredRun;
    if (s.rows !== BOARD_ROWS || s.cols !== BOARD_COLS) return null;
    if (s.levelId !== levelId || Date.now() - s.at > TTL_MS || !Array.isArray(s.inputs) || !s.inputs.length) return null;
    if (typeof s.seed !== "number") return null;
    return { seed: s.seed, pre: s.pre, inputs: s.inputs, rescue: s.rescue };
  } catch {
    return null;
  }
}

export function clearRun(): void {
  try {
    localStorage.removeItem(RUN_KEY);
  } catch {
    /* нет доступа — и не надо */
  }
}
