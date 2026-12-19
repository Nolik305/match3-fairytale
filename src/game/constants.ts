import type { BlockerKind, ItemKind, SpecialKind, TileKind } from "./types";

function itemImage(body: string): string {
  // width/height обязательны: без собственных размеров <img> растерует SVG дефолтным
  // квадратом Chrome, и текстура приходит не 128×128.
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><ellipse cx="64" cy="112" rx="37" ry="7" fill="#382149" opacity=".18"/><g stroke="#664148" stroke-width="4" stroke-linejoin="round" stroke-linecap="round">${body}</g></svg>`)}`;
}

export const ITEMS: Record<ItemKind, { label: string; texture: string; image: string; delivery: boolean; layers: number }> = {
  mushroom: {
    label: "Гриб", texture: "item_mushroom", delivery: false, layers: 1,
    image: itemImage('<path d="M51 65h26l8 36q-21 18-42 0z" fill="#ffe3ba"/><path d="M15 65Q21 13 64 16q43-3 49 49Q64 83 15 65Z" fill="#e66c77"/><path d="M24 57Q34 25 65 25" fill="none" stroke="#ffb3a7" stroke-width="7"/><ellipse cx="43" cy="49" rx="10" ry="8" fill="#fff1d5" stroke="none"/><ellipse cx="81" cy="40" rx="8" ry="6" fill="#fff1d5" stroke="none"/><ellipse cx="87" cy="62" rx="7" ry="5" fill="#fff1d5" stroke="none"/>'),
  },
  honey: {
    label: "Медовый горшочек", texture: "item_honey", delivery: false, layers: 2,
    image: itemImage('<path d="M31 45h66l9 42q0 25-42 25T22 87z" fill="#63bdb1"/><path d="M32 48q3-20 32-20t32 20l-10 9q-7-12-14 4t-17-5q-5-12-14 2Z" fill="#efb947"/><ellipse cx="64" cy="77" rx="23" ry="16" fill="#ffe6a3"/><path d="m53 78 8 7 14-16" fill="none" stroke="#b88035"/><path d="m35 72-3 15" stroke="#b4ecce" stroke-width="6"/><path d="m83 18 16 15" stroke="#b88035" stroke-width="9"/>'),
  },
  lantern: {
    label: "Фонарь", texture: "item_lantern", delivery: false, layers: 3,
    image: itemImage('<path d="M49 26v-9q15-16 30 0v9" fill="none" stroke="#876392" stroke-width="8"/><path d="M35 38h58l6 60H29z" fill="#ffe5a3"/><path d="M35 38 47 24h34l12 14M29 98l-5 12h80l-5-12" fill="#876392"/><path d="M64 87q-25-7 0-41-4 18 10 19 12 17-10 22Z" fill="#ed9756" stroke="none"/><path d="M39 40v57m50-57v57" stroke="#876392" stroke-width="7"/><path d="m48 48-3 33" stroke="#fff7d9" stroke-width="5"/>'),
  },
  acorn: {
    label: "Жёлудь", texture: "item_acorn", delivery: true, layers: 1,
    image: itemImage('<path d="M32 54h64q-2 47-32 57Q34 101 32 54Z" fill="#d8a662"/><path d="M27 56q-2-31 37-31t37 31Q64 71 27 56Z" fill="#916a55"/><path d="m64 26 3-13" stroke="#916a55" stroke-width="8"/><path d="m35 47 10-13m5 17 12-16m7 17 10-14m6 17 6-10" stroke="#c89b79" stroke-width="4"/><path d="M47 76q0 14 9 20" fill="none" stroke="#f5d49b" stroke-width="6"/><path d="M70 23Q87 4 106 13 94 32 70 23Z" fill="#83b785"/>'),
  },
  egg: {
    label: "Драконье яйцо", texture: "item_egg", delivery: true, layers: 1,
    image: itemImage('<path d="M64 14q29 5 39 55 12 41-39 44T25 69Q35 19 64 14Z" fill="#b399d3"/><path d="M49 32Q33 54 35 69" fill="none" stroke="#dfcef0" stroke-width="7"/><ellipse cx="78" cy="48" rx="10" ry="13" fill="#77c7b0"/><ellipse cx="48" cy="83" rx="12" ry="10" fill="#77c7b0"/><ellipse cx="82" cy="93" rx="8" ry="6" fill="#77c7b0"/>'),
  },
};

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
  candle: ["bl_candle", "bl_candle_low"],
};

export const BLOCKER_LABEL: Record<BlockerKind, string> = {
  lock: "Замок",
  ice: "Лёд",
  chains: "Цепи",
  crate: "Ящик",
  stone: "Камень",
  slime: "Слизь",
  bubble: "Пузырь",
  candle: "Свеча",
};

/**
 * Блокер, который совпадения не берут — нужен взрыв. Ящик в этот список не
 * входит: он крошится от соседних совпадений, просто за два удара, как в
 * Toon Blast. Иначе на поле с полосой ящиков игрок остался бы без хода к цели.
 */
export const BLOCKERS_NEED_BLAST: BlockerKind[] = ["chains"];

export const BLOCKERS_NO_TILE: BlockerKind[] = ["chains", "crate", "stone", "candle"];

/**
 * Свеча горит ровно столько ходов, сколько ей выставлено в уровне: −1 за каждый
 * потраченный ход. Тикает только за ход — откатанный своп и бустеры не тратят
 * фитиль, иначе свеча съела бы бесплатные действия.
 */
export const DEFAULT_CANDLE_BURN = 8;

export const SCORE = {
  tile: 60,
  perCascade: 25,
  rocket: 320,
  bomb: 520,
  super: 900,
  prism: 1400,
  star: 2200,
  blocker: 180,
  item: 400,
  delivery: 800,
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

/**
 * На уровнях «на время» звёзды считаются так же — от потраченной доли бюджета,
 * только бюджет это секунды: две звезды — уложиться в 75 % времени, три — в 50 %.
 */
export const TIME_STAR_TWO_MULT = 0.75;
export const TIME_STAR_THREE_MULT = 0.5;

/**
 * Финальный залп: побеждённый уровень с остатком бюджета расстреливает его
 * спецфишками. На уровнях «на время» одна фишка приходит за каждые
 * FINALE_SEC_PER_SPECIAL остаточных секунд; потолок — FINALE_MAX_SPECIALS.
 */
export const FINALE_SEC_PER_SPECIAL = 5;
export const FINALE_MAX_SPECIALS = 15;

export const COMBO_TITLES = [
  "",
  "Хорошо!",
  "Отлично!",
  "Каскад!",
  "Волшебно!",
  "Невероятно!",
  "ЛЕГЕНДАРНО!",
];
