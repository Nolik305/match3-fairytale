import type { Rng } from "./rng";

export type TileKind = "apple" | "crown" | "mirror" | "key" | "potion" | "wand" | "rose";

export type SpecialKind = "rocketH" | "rocketV" | "bomb" | "prism" | "super" | "star";

export type BlockerKind = "lock" | "ice" | "chains" | "crate" | "stone" | "slime" | "bubble";

export interface Blocker {
  kind: BlockerKind;
  layers: number;
}

export interface Cell {
  /** Стабильный идентификатор фишки — по нему сцена понимает, что объект летит, а не появляется новый. */
  id: number;
  kind: TileKind | null;
  special: SpecialKind | null;
  blocker: Blocker | null;
  /** Камень: не совпадает, не двигается, не уничтожается. */
  immutable: boolean;
  /** Ингредиент: его нужно спустить на нижний ряд. */
  ingredient: boolean;
}

export interface Pos {
  r: number;
  c: number;
}

export type Objective =
  | { type: "collect"; kind: TileKind; count: number }
  | { type: "blocker"; kind: BlockerKind; count: number }
  | { type: "score"; target: number }
  | { type: "ingredient"; count: number };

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
  kinds: TileKind[];
  objectives: Objective[];
  /** Клетки-блокеры: [r, c] и число слоёв. */
  blockers?: { kind: BlockerKind; cells: [number, number][]; layers?: number }[];
  /** Клетки, куда спавнятся ингредиенты вместо случайных фишек. */
  ingredientCells?: [number, number][];
  /** Камень-подиум: клетки, через которые ингредиенты должны пройти. */
  gates?: [number, number][];
  slime?: { perMove: number };
  /** Порог звёзд в потраченных ходах; по умолчанию считается из уровня. */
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
  | { t: "fall"; from: Pos; to: Pos; id: number }
  | { t: "spawn"; to: Pos; id: number; kind: TileKind }
  | { t: "score"; delta: number; at: Pos }
  | { t: "combo"; level: number }
  | { t: "slimeSpread"; pos: Pos }
  /** Тупик: поле переставлено, `cells` — какие клетки сменили цвет. */
  | { t: "shuffle"; cells: Pos[] }
  | { t: "booster"; kind: BoosterKind; pos: Pos }
  | { t: "win" }
  | { t: "lose" };

export type BoosterKind = "hammer" | "swap" | "shuffle" | "moves" | "preRocket" | "preBomb" | "prePrism";

export interface RunState {
  level: LevelDef;
  board: Board;
  movesLeft: number;
  score: number;
  cascade: number;
  objectives: ObjectiveState[];
  events: GameEvent[];
  status: "playing" | "won" | "lost";
  stars: number;
  /** Один сид на весь забег: одинаковые ситы дают одинаковые каскады в тестах. */
  rng: Rng;
}

export interface Board {
  rows: number;
  cols: number;
  cells: (Cell | null)[];
  nextId: number;
}
