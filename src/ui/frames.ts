/**
 * Координаты кадров из атласов нужны не только Phaser: иконки валют, бустеров и
 * подарков живут в DOM. Лист грузится один раз, а нужный кадр вырезается в
 * маленький canvas и отдаётся data-URL — так в разметке нет позиционирования
 * спрайта и каждый иконный `<img>` попадает в тот же атлас, что и поле.
 */

export interface FrameRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type AtlasName = "board" | "icons";

interface Sheet {
  canvas: HTMLCanvasElement;
  frames: Record<string, FrameRect>;
}

const sheets = new Map<AtlasName, Promise<Sheet>>();
const crops = new Map<string, string>();

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`не загрузился ${url}`));
    img.src = url;
  });
}

function sheet(atlas: AtlasName): Promise<Sheet> {
  const hit = sheets.get(atlas);
  if (hit) return hit;
  const base = `${import.meta.env.BASE_URL}assets/atlas/${atlas}`;
  const next = Promise.all([
    fetch(`${base}.json`).then((r) => r.json()),
    loadImage(`${base}.png`),
  ]).then(([json, img]: [unknown, HTMLImageElement]) => {
    const raw = json as { frames: Record<string, { frame: FrameRect }>; meta?: { size?: { w: number; h: number } } };
    const frames: Record<string, FrameRect> = {};
    for (const [name, entry] of Object.entries(raw.frames)) frames[name] = { ...entry.frame };
    const size = (raw.meta?.size as { w: number; h: number } | undefined) ?? { w: img.naturalWidth, h: img.naturalHeight };
    const canvas = document.createElement("canvas");
    canvas.width = size.w;
    canvas.height = size.h;
    canvas.getContext("2d")!.drawImage(img, 0, 0);
    return { canvas, frames };
  });
  sheets.set(atlas, next);
  return next;
}

/** Кадр в нужном размере как data-URL. Пустая строка, если атлас ещё не готов. */
export async function frameUrl(atlas: AtlasName, frame: string, px: number): Promise<string> {
  const key = `${atlas}:${frame}:${px}`;
  const cached = crops.get(key);
  if (cached) return cached;
  const { canvas, frames } = await sheet(atlas);
  const src = frames[frame];
  if (!src) return "";
  const out = document.createElement("canvas");
  out.width = px;
  out.height = Math.round((px * src.h) / src.w);
  const ctx = out.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(canvas, src.x, src.y, src.w, src.h, 0, 0, out.width, out.height);
  const url = out.toDataURL("image/png");
  crops.set(key, url);
  return url;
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