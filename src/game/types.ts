import type { Rng } from "./rng";

export const BOARD_ROWS = 9;
export const BOARD_COLS = 7;

export type TileKind = "apple" | "crown" | "mirror" | "key" | "potion" | "wand" | "rose";
export type SpecialKind = "rocketH" | "rocketV" | "bomb" | "prism" | "super" | "star";
export type BlockerKind = "lock" | "ice" | "chains" | "crate" | "stone" | "slime" | "bubble" | "candle";
export type ItemKind = "mushroom" | "honey" | "lantern" | "acorn" | "egg";

export interface Blocker {
  kind: BlockerKind;
  layers: number;
  /** Тика свечи: −1 за каждый потраченный ход, нуль сжигает забег. */
  timer?: number;
}

export interface Item {
  kind: ItemKind;
  layers: number;
}

export interface Cell {
  id: number;
  kind: TileKind | null;
  special: SpecialKind | null;
  blocker: Blocker | null;
  immutable: boolean;
  item: Item | null;
}

export interface Pos {
  r: number;
  c: number;
}

export type Objective =
  | { type: "collect"; kind: TileKind; count: number }
  | { type: "blocker"; kind: BlockerKind; count: number }
  | { type: "score"; target: number }
  | { type: "item"; kind: ItemKind; count: number };

export interface ObjectiveState {
  objective: Objective;
  done: number;
}

export interface LevelDef {
  id: number;
  chapter: number;
  name: string;
  rows: number;
  cols: number;
  moves: number;
  /** Уровень на время: ходы бесконечны, но нужно успеть набрать очки за timeSec секунд. */
  timeSec?: number;
  kinds: TileKind[];
  objectives: Objective[];
  blockers?: { kind: BlockerKind; cells: [number, number][]; layers?: number; timer?: number }[];
  items?: { kind: ItemKind; cells: [number, number][]; layers?: number }[];
  exits?: number[];
  slime?: { perMove: number };
  stars?: { two: number; three: number };
  hint?: string;
}

export type GameEvent =
  | { t: "swap"; a: Pos; b: Pos }
  | { t: "swapBack"; a: Pos; b: Pos }
  | { t: "invalidSwap"; a: Pos; b: Pos }
  | { t: "clear"; cells: { pos: Pos; kind: TileKind | null; special: SpecialKind | null }[]; cascade: number }
  | { t: "specialCreated"; pos: Pos; id: number; kind: TileKind; special: SpecialKind; source: Pos[] }
  | { t: "specialFire"; pos: Pos; special: SpecialKind; affected: Pos[]; cascade: number }
  | { t: "blocker"; pos: Pos; kind: BlockerKind; layers: number; destroyed: boolean }
  | { t: "item"; pos: Pos; id: number; kind: ItemKind; layers: number; destroyed: boolean }
  | { t: "delivery"; pos: Pos; id: number; kind: ItemKind }
  | { t: "fall"; from: Pos; to: Pos; id: number }
  | { t: "spawn"; to: Pos; id: number; kind: TileKind | null; item?: ItemKind }
  | { t: "score"; delta: number; at: Pos }
  | { t: "combo"; level: number }
  | { t: "slimeSpread"; pos: Pos }
  | { t: "candleTick"; pos: Pos; timer: number }
  | { t: "shuffle"; cells: Pos[] }
  | { t: "booster"; kind: BoosterKind; pos: Pos }
  | { t: "win" }
  | { t: "lose"; reason: LoseReason };

/** Поражение наступает либо от хода, либо от свечи, либо от конца времени: лист итога обязан объяснить почему. */
export type LoseReason = "moves" | "candle" | "time";

export type BoosterKind = "hammer" | "swap" | "shuffle" | "moves" | "preRocket" | "preBomb" | "prePrism";

export interface RunState {
  level: LevelDef;
  board: Board;
  movesLeft: number;
  /** Остаток времени на уровнях «на время»; у обычных уровней поля нет. */
  timeLeftMs?: number;
  score: number;
  cascade: number;
  objectives: ObjectiveState[];
  events: GameEvent[];
  status: "playing" | "won" | "lost";
  /** Чем кончился забег: нужна сцена (баннер) и лист итога («Свеча догорела»). */
  lostBy?: LoseReason;
  stars: number;
  /** Финальный залп уже сыгран: второй раз остаток бюджета не тратится. */
  finaleDone?: boolean;
  rng: Rng;
}

export interface Board {
  rows: number;
  cols: number;
  cells: (Cell | null)[];
  nextId: number;
}
