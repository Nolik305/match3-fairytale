import type { BlockerKind, SpecialKind, TileKind } from "./types";

export interface TileDef {
  kind: TileKind;
  texture: string;
  /** Основной цвет для партиклов, свечения и всплывающего счёта. */
  color: number;
  glow: number;
  label: string;
}

export const TILES: Record<TileKind, TileDef> = {
  apple: { kind: "apple", texture: "tile_apple", color: 0xe5342f, glow: 0xff7a63, label: "Яблоко" },
  crown: { kind: "crown", texture: "tile_crown", color: 0xf2b21a, glow: 0xffe07a, label: "Корона" },
  mirror: { kind: "mirror", texture: "tile_mirror", color: 0xa05ad6, glow: 0xd7a6ff, label: "Зеркало" },
  key: { kind: "key", texture: "tile_key", color: 0x2f8fe0, glow: 0x8fd0ff, label: "Ключ" },
  potion: { kind: "potion", texture: "tile_potion", color: 0x46c02f, glow: 0x9cf07a, label: "Зелье" },
  wand: { kind: "wand", texture: "tile_wand", color: 0xef5fa8, glow: 0xffa8d4, label: "Палочка" },
  rose: { kind: "rose", texture: "tile_rose", color: 0x17b8a8, glow: 0x7cf0e4, label: "Роза" },
};

export const ALL_KINDS: TileKind[] = ["apple", "crown", "mirror", "key", "potion", "wand", "rose"];

export const SPECIAL_TEXTURES: Record<SpecialKind, string> = {
  rocketH: "sp_rocket_h",
  rocketV: "sp_rocket_v",
  bomb: "sp_bomb",
  prism: "sp_prism",
  super: "sp_super",
  star: "sp_star",
};

export const SPECIAL_LABEL: Record<SpecialKind, string> = {
  rocketH: "Ракета",
  rocketV: "Ракета",
  bomb: "Бомба",
  prism: "Призма",
  super: "Супер-ракета",
  star: "Мега-звезда",
};

export const BLOCKER_TEXTURES: Record<BlockerKind, string[]> = {
  lock: ["bl_lock", "bl_lock_cracked"],
  ice: ["bl_ice"],
  chains: ["bl_chains"],
  crate: ["bl_crate"],
  stone: ["bl_stone"],
  slime: ["bl_slime"],
  bubble: ["bl_bubble"],
};

export const BLOCKER_LABEL: Record<BlockerKind, string> = {
  lock: "Замок",
  ice: "Лёд",
  chains: "Цепи",
  crate: "Ящик",
  stone: "Камень",
  slime: "Слизь",
  bubble: "Пузырь",
};

/**
 * Блокер, который совпадения не берут — нужен взрыв. Ящик в этот список не
 * входит: он крошится от соседних совпадений, просто за два удара, как в
 * Toon Blast. Иначе на поле с полосой ящиков игрок остался бы без хода к цели.
 */
export const BLOCKERS_NEED_BLAST: BlockerKind[] = ["chains"];

/**
 * Блокер, который занимает клетку без фишки: под ним пустота, а не плитка.
 * Ящик и цепи — заглушка ячейки, как и камень; отличие от камня в гравитации
 * (см. BLOCKERS_SOLID).
 */
export const BLOCKERS_NO_TILE: BlockerKind[] = ["chains", "crate", "stone"];

/**
 * Блокер, через который не идёт гравитация. Ящиков и цепей здесь больше нет:
 * раньше они были полом, и дыра под разбитым ящиком заполнялась новой фишкой
 * на месте — «генерировалась», хотя должна была заполняться сверху. Теперь ящик
 * и цепи падают вместе с колонкой, как вода, а новая фишка рождается только на
 * верхнем краю столбца. Не двигается только камень (и любые immutable-клетки).
 */
export const BLOCKERS_SOLID: BlockerKind[] = ["stone"];

export const SCORE = {
  tile: 60,
  perCascade: 25,
  rocket: 320,
  bomb: 520,
  super: 900,
  prism: 1400,
  star: 2200,
  blocker: 180,
  ingredient: 800,
};

/** Множитель длины каскада: 1x, 1.5x, 2.25x, 3.4x… */
export function cascadeMultiplier(cascade: number): number {
  return Math.pow(1.5, Math.max(0, cascade - 1));
}

/**
 * Пороги звёзд считаются от запаса ходов, а не от очков: счёт растёт лавиной
 * из каскадов, и по очкам три звезды забрал бы любой, кто просто дожил до конца.
 * Две звезды — победить, потратив до 80 % бюджета, три — оставить себе 36 %.
 */
export const STAR_TWO_MULT = 0.8;
export const STAR_THREE_MULT = 0.64;

export const COMBO_TITLES = [
  "",
  "Хорошо!",
  "Отлично!",
  "Каскад!",
  "Волшебно!",
  "Невероятно!",
  "ЛЕГЕНДАРНО!",
];
