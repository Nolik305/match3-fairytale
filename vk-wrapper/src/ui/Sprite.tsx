import type { CSSProperties } from "react";
import { ITEMS } from "../game/constants";
import boardJson from "../../public/assets/atlas/board.json";
import iconsJson from "../../public/assets/atlas/icons.json";

/**
 * Координаты кадров атласов нужны не только Phaser: иконки валют, бустеров и
 * подарков живут в DOM. Раньше каждый кадр вырезался в canvas и кодировался в
 * data-URL — асинхронно, поэтому меню «доезжало» иконками по частям. Теперь
 * геометрия известна из JSON на этапе сборки, а кадр показывается CSS-спрайтом
 * синхронно: как только браузер декодировал PNG (он в preload'е index.html),
 * иконка уже на месте — без canvas, без кодирования, без фейда.
 */

interface AtlasJson {
  frames: Record<string, { frame: { x: number; y: number; w: number; h: number } }>;
  meta: { size: { w: number; h: number } };
}

export type AtlasName = "board" | "icons";

const base = `${import.meta.env.BASE_URL}assets/atlas/`;
const SHEETS: Record<AtlasName, { json: AtlasJson; url: string }> = {
  icons: { json: iconsJson as unknown as AtlasJson, url: `${base}icons.png` },
  board: { json: boardJson as unknown as AtlasJson, url: `${base}board.png` },
};

function spriteStyle(atlas: AtlasName, frame: string, px: number): CSSProperties | undefined {
  const { json, url } = SHEETS[atlas];
  const src = json.frames[frame]?.frame;
  if (!src) return undefined;
  const k = px / src.w;
  return {
    backgroundImage: `url("${url}")`,
    backgroundPosition: `${-src.x * k}px ${-src.y * k}px`,
    backgroundSize: `${json.meta.size.w * k}px ${json.meta.size.h * k}px`,
    backgroundRepeat: "no-repeat",
    width: px,
    height: Math.round((px * src.h) / src.w),
  };
}

export const ICON_NAMES: Record<string, string> = {
  coin: "ic_coin",
  gem: "ic_gem",
  energy: "ic_heart",
  star: "ic_star",
  hammer: "ic_hammer",
  swap: "ic_swap",
  shuffle: "ic_shuffle",
  moves: "ic_moves",
  gift: "ic_gift",
  chest: "ic_chest",
  trophy: "ic_trophy",
  bolt: "ic_bolt",
  wheel: "ic_wheel",
  settings: "ic_settings",
  leaders: "ic_leaders",
  lock: "ic_lock",
  terem: "ic_terem",
  crown: "ic_crown",
  flame: "ic_flame",
  shield: "ic_shield",
  key: "ic_key",
  pouch: "ic_pouch",
  medal: "ic_medal",
  firebird: "ic_firebird",
  koschei: "ic_koschei",
  princess: "ic_princess",
  yaga: "ic_yaga",
  dragon: "ic_dragon",
  cat: "ic_cat",
  preRocket: "ic_bolt",
  preBomb: "ic_bolt",
  prePrism: "ic_star",
};

export function iconFrame(kind: string): string {
  return ICON_NAMES[kind] ?? "ic_star";
}

/** Кадр фишки/блокера по имени цвета — для превью в разметке. */
export function tileFrame(kind: string): string {
  return kind.startsWith("tile_") || kind.startsWith("sp_") || kind.startsWith("bl_") ? kind : `tile_${kind}`;
}

function boardFrame(kind: string): string {
  if (kind.startsWith("tile_") || kind.startsWith("sp_") || kind.startsWith("bl_")) return kind;
  if (kind.startsWith("rocket")) return `sp_${kind}`;
  if (kind === "bomb" || kind === "prism" || kind === "super" || kind === "star") return `sp_${kind}`;
  return tileFrame(kind);
}

export function Icon({
  kind,
  px = 32,
  className = "",
  alt = "",
}: {
  kind: string;
  px?: number;
  className?: string;
  alt?: string;
}) {
  return (
    <span
      role="img"
      aria-label={alt}
      className={`inline-block shrink-0 ${className}`}
      style={spriteStyle("icons", iconFrame(kind), px)}
      draggable={false}
    />
  );
}

/** Кадр фишки или блокера с поля — для целей, легенды и превью бустеров. */
export function TileSprite({ kind, px = 44, className = "" }: { kind: string; px?: number; className?: string }) {
  return (
    <span
      className={`inline-block shrink-0 ${className}`}
      style={spriteStyle("board", boardFrame(kind), px)}
      draggable={false}
    />
  );
}

/** Иконка цели: у блокеров и фишек свой атлас, у монеты — иконки интерфейса. */
export function ObjectiveIcon({ texture, px = 34 }: { texture: string; px?: number }) {
  const item = Object.values(ITEMS).find((i) => i.texture === texture);
  if (item) return <img src={item.image} alt={item.label} width={px} height={px} className="inline-block shrink-0" draggable={false} />;
  if (texture.startsWith("ic_")) return <Icon kind={texture.replace(/^ic_/, "")} px={px} />;
  return <TileSprite kind={texture} px={px} />;
}
