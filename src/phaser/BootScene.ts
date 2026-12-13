import Phaser from "phaser";
import { buildFxTextures } from "./fx";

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

export function buildSurfaceTextures(scene: Phaser.Scene, cell = 96): void {
  const make = (key: string, w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): void => {
    if (scene.textures.exists(key)) return;
    const tex = scene.textures.createCanvas(key, w, h);
    if (!tex) return;
    draw(tex.getContext());
    tex.refresh();
  };

  // Шахметная подложка клетки: едва заметная, чтобы фишки читались.
  make("cell_a", cell, cell, (ctx) => {
    ctx.fillStyle = "rgba(255,255,255,0.07)";
    roundRect(ctx, 3, 3, cell - 6, cell - 6, cell * 0.26);
    ctx.fill();
  });
  make("cell_b", cell, cell, (ctx) => {
    ctx.fillStyle = "rgba(255,255,255,0.13)";
    roundRect(ctx, 3, 3, cell - 6, cell - 6, cell * 0.26);
    ctx.fill();
  });
  // Рамка выделения: жирный золотой контур с внутренним бликом.
  make("sel", cell, cell, (ctx) => {
    ctx.strokeStyle = "rgba(255,233,168,0.95)";
    ctx.lineWidth = 7;
    roundRect(ctx, 6, 6, cell - 12, cell - 12, cell * 0.24);
    ctx.stroke();
    ctx.strokeStyle = "rgba(255,200,55,0.35)";
    ctx.lineWidth = 16;
    roundRect(ctx, 6, 6, cell - 12, cell - 12, cell * 0.24);
    ctx.stroke();
  });
  // Пульс подсказки: холодный контур, чтобы отличался от выбора.
  make("hint", cell, cell, (ctx) => {
    ctx.strokeStyle = "rgba(122,212,255,0.9)";
    ctx.lineWidth = 6;
    roundRect(ctx, 8, 8, cell - 16, cell - 16, cell * 0.22);
    ctx.stroke();
  });
  // «Тарелка» поля под шахматкой.
  make("plate", 64, 64, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 0, 64);
    g.addColorStop(0, "rgba(93,54,148,0.92)");
    g.addColorStop(1, "rgba(42,26,73,0.95)");
    ctx.fillStyle = g;
    roundRect(ctx, 0, 0, 64, 64, 22);
    ctx.fill();
  });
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
