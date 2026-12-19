import Phaser from "phaser";
import { ITEMS } from "../game/constants";
import { buildFxTextures, cachedCanvas, prewarmFxTextures } from "./fx";

/**
 * Генерируемые поверхности поля: подложка клетки, рамка выделения и «тарелка»
 * boards. Рисуются на канвасе, потому что закругление и внутренняя тень дешевле
 * весят в атласе, а палитра живёт в одном месте с темой DOM.
 */
function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const SURFACES: { key: string; w: number; h: number; draw: (ctx: CanvasRenderingContext2D, cell: number) => void }[] = [
  // Шахметная подложка клетки: едва заметная, чтобы фишки читались.
  {
    key: "cell_a",
    w: 96,
    h: 96,
    draw: (ctx, cell) => {
      ctx.fillStyle = "rgba(255,255,255,0.07)";
      roundRect(ctx, 3, 3, cell - 6, cell - 6, cell * 0.26);
      ctx.fill();
    },
  },
  {
    key: "cell_b",
    w: 96,
    h: 96,
    draw: (ctx, cell) => {
      ctx.fillStyle = "rgba(255,255,255,0.13)";
      roundRect(ctx, 3, 3, cell - 6, cell - 6, cell * 0.26);
      ctx.fill();
    },
  },
  // Рамка выделения: жирный золотой контур с внутренним бликом.
  {
    key: "sel",
    w: 96,
    h: 96,
    draw: (ctx, cell) => {
      ctx.strokeStyle = "rgba(255,233,168,0.95)";
      ctx.lineWidth = 7;
      roundRect(ctx, 6, 6, cell - 12, cell - 12, cell * 0.24);
      ctx.stroke();
      ctx.strokeStyle = "rgba(255,200,55,0.35)";
      ctx.lineWidth = 16;
      roundRect(ctx, 6, 6, cell - 12, cell - 12, cell * 0.24);
      ctx.stroke();
    },
  },
  // Пульс подсказки: холодный контур, чтобы отличался от выбора.
  {
    key: "hint",
    w: 96,
    h: 96,
    draw: (ctx, cell) => {
      ctx.strokeStyle = "rgba(122,212,255,0.9)";
      ctx.lineWidth = 6;
      roundRect(ctx, 8, 8, cell - 16, cell - 16, cell * 0.22);
      ctx.stroke();
    },
  },
  // «Тарелка» поля под шахматкой.
  {
    key: "plate",
    w: 64,
    h: 64,
    draw: (ctx) => {
      const g = ctx.createLinearGradient(0, 0, 0, 64);
      g.addColorStop(0, "rgba(93,54,148,0.92)");
      g.addColorStop(1, "rgba(42,26,73,0.95)");
      ctx.fillStyle = g;
      roundRect(ctx, 0, 0, 64, 64, 22);
      ctx.fill();
    },
  },
];

export function buildSurfaceTextures(scene: Phaser.Scene, cell = 96): void {
  for (const s of SURFACES) {
    const size = s.w === 96 ? cell : s.w;
    const key = cell === 96 ? s.key : `${s.key}@${cell}`;
    if (scene.textures.exists(key)) continue;
    scene.textures.addCanvas(key, cachedCanvas(key, size, size, (ctx) => s.draw(ctx, cell)));
  }
}

/** Прогрев без Phaser-инстанса: красим все генерируемые канвасы в модульный кеш. */
export function prewarmTextures(): void {
  prewarmFxTextures();
  for (const s of SURFACES) cachedCanvas(s.key, s.w, s.h, (ctx) => s.draw(ctx, 96));
}

/** Первый вход: атласы, эффекты, поверхности. Дальше сцена сама знает уровень. */
export class BootScene extends Phaser.Scene {
  constructor() {
    super("boot");
  }

  preload(): void {
    const base = `${import.meta.env.BASE_URL}assets/atlas/`;
    this.load.atlas("board", `${base}board.png`, `${base}board.json`);
    this.load.atlas("icons", `${base}icons.png`, `${base}icons.json`);
    // load.svg для data-URL не годится: Phaser гонит адрес через atob и падает на
    // процентной кодировке, заклинивая загрузчик — игра остаётся без поля.
    // Картинки предметов и так целиком лежат в URL, обычный image-загрузчик берёт их
    // элементом <img> и ничего не декодирует вручную.
    for (const item of Object.values(ITEMS)) this.load.image(item.texture, item.image);
    this.load.on("loaderror", () => {
      // Пустой атлас не должен вешать игру: поле дорисуется цветовыми плашками.
    });
  }

  create(): void {
    buildFxTextures(this);
    buildSurfaceTextures(this);
    const data = this.registry.get("run-data");
    this.scene.start("game", data ?? {});
  }
}
