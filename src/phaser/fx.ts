import Phaser from "phaser";
import { TILES } from "../game/constants";
import type { TileKind } from "../game/types";

/**
 * Эффекты поля. Партиклы Phaser 4 переписаны относительно третьей версии, а
 * нам нужен предсказуемый результат на каскадах, поэтому всё собрано на
 * обычных спрайтах с твинами: мягкая точка, кольцо, осколок и вспышка.
 * Текстуры генерируются на канвасе — ни одного лишнего файла в атласе.
 */

export const FX = {
  dot: "fx_dot",
  ring: "fx_ring",
  shard: "fx_shard",
  spark: "fx_spark",
  glow: "fx_glow",
  petal: "fx_petal",
} as const;

/**
 * Сгенерированные канвасы живут на уровне модуля и переживают уничтожение Phaser.Game:
 * вход во второй уровень не перерисовывает пиксели заново, остаётся только
 * загрузить их в новый GL-контекст. Ключ — имя текстуры.
 */
const gen = new Map<string, HTMLCanvasElement>();

export function cachedCanvas(key: string, w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  let c = gen.get(key);
  if (!c) {
    c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    draw(c.getContext("2d")!);
    gen.set(key, c);
  }
  return c;
}

function radial(ctx: CanvasRenderingContext2D, size: number, inner: string, outer: string): void {
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(0.55, outer);
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
}

/** Вызывается из BootScene: рисует (или берёт из кеша) канвасы и вешает их на сцену. */
export function buildFxTextures(scene: Phaser.Scene): void {
  for (const s of SOURCES) {
    if (!scene.textures.exists(s.key)) scene.textures.addCanvas(s.key, cachedCanvas(s.key, s.size, s.size, s.draw));
  }
  for (const s of SHEETS) buildSheet(scene, s.key, s.fw, s.n, s.draw);
}

const SOURCES: { key: string; size: number; draw: (ctx: CanvasRenderingContext2D) => void }[] = [
  { key: FX.dot, size: 64, draw: (ctx) => radial(ctx, 64, "rgba(255,255,255,1)", "rgba(255,255,255,0.35)") },
  { key: FX.glow, size: 128, draw: (ctx) => radial(ctx, 128, "rgba(255,255,255,0.85)", "rgba(255,255,255,0.18)") },
  {
    key: FX.ring,
    size: 128,
    draw: (ctx) => {
      ctx.strokeStyle = "rgba(255,255,255,1)";
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(64, 64, 52, 0, Math.PI * 2);
      ctx.stroke();
    },
  },
  {
    key: FX.shard,
    size: 32,
    draw: (ctx) => {
      ctx.fillStyle = "rgba(255,255,255,1)";
      ctx.beginPath();
      ctx.moveTo(16, 2);
      ctx.lineTo(28, 24);
      ctx.lineTo(4, 24);
      ctx.closePath();
      ctx.fill();
    },
  },
  {
    key: FX.spark,
    size: 48,
    draw: (ctx) => {
      ctx.fillStyle = "rgba(255,255,255,1)";
      for (let i = 0; i < 4; i++) {
        ctx.save();
        ctx.translate(24, 24);
        ctx.rotate((i * Math.PI) / 2);
        ctx.beginPath();
        ctx.moveTo(0, -22);
        ctx.lineTo(6, -4);
        ctx.lineTo(0, 0);
        ctx.lineTo(-6, -4);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    },
  },
  // Лепесток розы: вытянутая капля, улетает, кувыркаясь, а не как искра.
  {
    key: FX.petal,
    size: 40,
    draw: (ctx) => {
      ctx.fillStyle = "rgba(255,255,255,1)";
      ctx.beginPath();
      ctx.moveTo(20, 2);
      ctx.bezierCurveTo(34, 14, 30, 34, 20, 38);
      ctx.bezierCurveTo(10, 34, 6, 14, 20, 2);
      ctx.closePath();
      ctx.fill();
    },
  },
];

/*
 * Спрайтовые последовательности взрывов: вместо роя твинов по объекту Sprite
 * проигрывает запечённый флапбук. На каскаде это меньше живых объектов и
 * твинов (было 13 на blast, стало ~8), а кадры рисованные — ядро, два кольца
 * и лучи, которых твинами не набрать. Пиксели белые: тон перемножает цвет,
 * альфа остаётся.
 */

export const FX_POP = "fx_pop_seq";
export const FX_BLAST = "fx_blast_seq";
const POP_F = 64;
const POP_N = 6;
const BLAST_F = 128;
const BLAST_N = 8;

function radialAt(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, a: number): void {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(255,255,255,${a})`);
  g.addColorStop(0.55, `rgba(255,255,255,${a * 0.4})`);
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

function drawPopFrame(ctx: CanvasRenderingContext2D, i: number): void {
  const t = i / (POP_N - 1);
  const ease = 1 - (1 - t) * (1 - t);
  ctx.save();
  ctx.translate(POP_F / 2, POP_F / 2);
  const coreA = Math.max(0, 1 - t * 1.7);
  if (coreA > 0) radialAt(ctx, 0, 0, 14 + ease * 14, coreA);
  const ringA = Math.max(0, 0.9 - t);
  if (ringA > 0) {
    ctx.strokeStyle = `rgba(255,255,255,${ringA})`;
    ctx.lineWidth = 7 * (1 - t) + 1;
    ctx.beginPath();
    ctx.arc(0, 0, 7 + ease * 22, 0, Math.PI * 2);
    ctx.stroke();
  }
  const shardA = Math.max(0, 1 - t * 1.3);
  if (shardA > 0) {
    ctx.fillStyle = `rgba(255,255,255,${shardA})`;
    for (let k = 0; k < 6; k++) {
      ctx.save();
      ctx.rotate((k / 6) * Math.PI * 2 + 0.6);
      ctx.translate(6 + ease * 22, 0);
      const sq = 1 - t * 0.55;
      ctx.scale(sq, sq);
      ctx.beginPath();
      ctx.moveTo(6, 0);
      ctx.lineTo(-4, 3.4);
      ctx.lineTo(-4, -3.4);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }
  ctx.restore();
}

function drawBlastFrame(ctx: CanvasRenderingContext2D, i: number): void {
  const t = i / (BLAST_N - 1);
  const ease = 1 - (1 - t) * (1 - t);
  ctx.save();
  ctx.translate(BLAST_F / 2, BLAST_F / 2);
  const coreA = Math.max(0, 1 - t * 1.9);
  if (coreA > 0) radialAt(ctx, 0, 0, 22 + ease * 16, coreA);
  const ringA = Math.max(0, 0.95 - t * 0.9);
  if (ringA > 0) {
    ctx.strokeStyle = `rgba(255,255,255,${ringA})`;
    ctx.lineWidth = 14 * (1 - t) + 2;
    ctx.beginPath();
    ctx.arc(0, 0, 14 + ease * 46, 0, Math.PI * 2);
    ctx.stroke();
  }
  const ring2 = Math.max(0, 0.8 - t * 1.1);
  if (ring2 > 0) {
    ctx.strokeStyle = `rgba(255,255,255,${ring2})`;
    ctx.lineWidth = 4 * (1 - t) + 1;
    ctx.beginPath();
    ctx.arc(0, 0, 6 + ease * 28, 0, Math.PI * 2);
    ctx.stroke();
  }
  const rayA = Math.max(0, 0.75 - t * 0.95);
  if (rayA > 0) {
    ctx.fillStyle = `rgba(255,255,255,${rayA})`;
    for (let k = 0; k < 8; k++) {
      ctx.save();
      ctx.rotate((k / 8) * Math.PI * 2 + 0.4);
      const r0 = 16 + ease * 18;
      const r1 = r0 + 10 + ease * 16;
      ctx.beginPath();
      ctx.moveTo(r0, -3.5);
      ctx.lineTo(r1, 0);
      ctx.lineTo(r0, 3.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }
  ctx.restore();
}

const SHEETS = [
  { key: FX_POP, fw: POP_F, n: POP_N, draw: drawPopFrame },
  { key: FX_BLAST, fw: BLAST_F, n: BLAST_N, draw: drawBlastFrame },
] as const;

function sheetCanvas(key: string, fw: number, n: number, draw: (ctx: CanvasRenderingContext2D, i: number) => void): HTMLCanvasElement {
  return cachedCanvas(key, fw * n, fw, (ctx) => {
    for (let i = 0; i < n; i++) {
      ctx.save();
      ctx.translate(i * fw, 0);
      draw(ctx, i);
      ctx.restore();
    }
  });
}

function buildSheet(scene: Phaser.Scene, key: string, fw: number, n: number, draw: (ctx: CanvasRenderingContext2D, i: number) => void): void {
  if (scene.textures.exists(key)) return;
  const canvas = sheetCanvas(key, fw, n, draw);
  const tex = scene.textures.create(key, canvas, fw * n, fw);
  if (!tex) return;
  tex.add("__BASE", 0, 0, 0, fw * n, fw);
  for (let i = 0; i < n; i++) tex.add(i, 0, i * fw, 0, fw, fw);
}

/**
 * Анимации живут в менеджере активной сцены — регистрируются в GameScene:
 * BootScene к моменту эффектов уже выгружена.
 */
export function buildFxAnims(scene: Phaser.Scene): void {
  const def = (key: string, sheet: string, n: number, ms: number): void => {
    if (scene.anims.exists(key)) return;
    scene.anims.create({ key, frames: scene.anims.generateFrameNumbers(sheet, { start: 0, end: n - 1 }), duration: ms });
  };
  def("fx-pop", FX_POP, POP_N, 180 * FX_SLOW);
  def("fx-blast", FX_BLAST, BLAST_N, 240 * FX_SLOW);
}

/** Без сцены и Phaser: только накрасить канвасы в модульный кеш (прогрев на карте). */
export function prewarmFxTextures(): void {
  for (const s of SOURCES) cachedCanvas(s.key, s.size, s.size, s.draw);
  for (const s of SHEETS) sheetCanvas(s.key, s.fw, s.n, s.draw);
}

type T = Phaser.Scene;

/**
 * Темп эффектов. Покадровая разметка эталонной записи (Candy Crush, 1220×2712,
 * ~88 к/с) даёт: гашение фишки ≈240 мс, вспышка кольца ≈200 мс, осколки
 * 300…500 мс. Прежнее 2× поднимало гашение до 360 мс, а вместе с ним и все
 * ожидания диспетчера — ход на 21-м уровне содержал ~900 мс неподвижного поля.
 * 1,5 — компромисс: эффекты ещё читаются на телефоне, но поле не висит.
 */
export const FX_SLOW = 1.5;

function tinted(scene: T, texture: string, x: number, y: number, color: number, size: number): Phaser.GameObjects.Image {
  const img = scene.add.image(x, y, texture).setTint(color).setBlendMode(Phaser.BlendModes.ADD);
  img.setScale(size / img.width);
  // Эффект поверх фишек (depth 10), иначе взрыв исчезает под живым тайлом.
  img.setDepth(12);
  return img;
}

/** Исчезает вместе с твином — иначе на длинных каскадах копятся невидимые объекты. */
function vanish(scene: T, obj: Phaser.GameObjects.Image | Phaser.GameObjects.Rectangle, delay: number): void {
  scene.tweens.add({
    targets: obj,
    alpha: 0,
    duration: delay,
    ease: "Sine.easeIn",
    onComplete: () => obj.destroy(),
  });
}

/** Один Sprite проигрывает флапбук и сам себя уничтожает; случайный поворот снимает повторяемость. */
function flip(scene: T, sheet: string, anim: string, x: number, y: number, color: number, size: number, blend: Phaser.BlendModes, delay = 0): void {
  if (!scene.anims.exists(anim) || !scene.textures.exists(sheet)) return;
  const s = scene.add.sprite(x, y, sheet, 0).setTint(color).setBlendMode(blend);
  s.setScale(size / s.frame.width).setRotation(Math.random() * Math.PI * 2);
  s.setDepth(12);
  s.once("animationcomplete", () => s.destroy());
  s.play({ key: anim, delay });
}

export function pop(scene: T, x: number, y: number, color: number, size: number): void {
  flip(scene, FX_POP, "fx-pop", x, y, color, size * 1.9, Phaser.BlendModes.ADD);
  sparks(scene, x, y, color, 3, size);
}

export function sparks(scene: T, x: number, y: number, color: number, count: number, reach: number): void {
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + Math.random();
    const s = tinted(scene, FX.shard, x, y, color, reach * (0.28 + Math.random() * 0.2));
    s.setRotation(a);
    scene.tweens.add({
      targets: s,
      x: x + Math.cos(a) * reach * (1.1 + Math.random()),
      y: y + Math.sin(a) * reach * (1.1 + Math.random()) + reach * 0.5,
      angle: 220 * (i % 2 ? 1 : -1),
      alpha: 0,
      duration: (200 + Math.random() * 140) * FX_SLOW,
      ease: "Cubic.easeOut",
      onComplete: () => s.destroy(),
    });
  }
}

/*
 * Персональные эффекты матча: у каждой фишки свой характер взрыва и
 * исчезновения — яблоко брызжет соком, зеркало колется стеклом, корона
 * осыпается золотым конфетти, зелье пускает пузыри, палочка — звёздная пыль,
 * роза роняет лепестки, ключ звенит металлом. Бюджет спрайтов на эффект
 * сопоставим с прежним универсальным pop (6 объектов), каскады не проседают.
 */

function droplets(scene: T, x: number, y: number, color: number, count: number, cell: number): void {
  for (let i = 0; i < count; i++) {
    const a = -Math.PI / 2 + (i - (count - 1) / 2) * 0.55 + (Math.random() - 0.5) * 0.3;
    const d = tinted(scene, FX.dot, x, y, color, cell * (0.18 + Math.random() * 0.14));
    scene.tweens.add({
      targets: d,
      x: x + Math.cos(a) * cell * (0.8 + Math.random() * 0.6),
      y: y + Math.sin(a) * cell * (0.9 + Math.random() * 0.5) + cell * 0.7,
      alpha: 0,
      duration: (230 + Math.random() * 120) * FX_SLOW,
      ease: "Quad.easeIn",
      onComplete: () => d.destroy(),
    });
  }
}

function confetti(scene: T, x: number, y: number, color: number, glow: number, count: number, cell: number): void {
  for (let i = 0; i < count; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.4;
    const c = tinted(scene, FX.shard, x, y, i % 2 ? color : glow, cell * (0.16 + Math.random() * 0.12));
    c.setRotation(Math.random() * Math.PI);
    scene.tweens.add({
      targets: c,
      x: x + Math.cos(a) * cell * 0.7,
      y: y - cell * (0.7 + Math.random() * 0.7),
      angle: c.angle + (Math.random() * 360 - 180),
      alpha: 0,
      duration: (250 + Math.random() * 140) * FX_SLOW,
      ease: "Cubic.easeOut",
      onComplete: () => c.destroy(),
    });
  }
}

function shatter(scene: T, x: number, y: number, glow: number, count: number, cell: number): void {
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + Math.random() * 0.4;
    const s = tinted(scene, FX.shard, x, y, i % 2 ? glow : 0xffffff, cell * (0.2 + Math.random() * 0.16));
    s.setRotation(a);
    scene.tweens.add({
      targets: s,
      x: x + Math.cos(a) * cell * (1.0 + Math.random() * 0.5),
      y: y + Math.sin(a) * cell * (1.0 + Math.random() * 0.5) + cell * 0.3,
      angle: s.angle + (i % 2 ? 320 : -320),
      alpha: 0,
      duration: (210 + Math.random() * 130) * FX_SLOW,
      ease: "Cubic.easeOut",
      onComplete: () => s.destroy(),
    });
  }
}

function bubbles(scene: T, x: number, y: number, color: number, glow: number, count: number, cell: number): void {
  for (let i = 0; i < count; i++) {
    const bx = x + (Math.random() - 0.5) * cell * 0.8;
    const b = tinted(scene, FX.ring, bx, y, i % 2 ? glow : color, cell * (0.16 + Math.random() * 0.14));
    b.setBlendMode(Phaser.BlendModes.SCREEN);
    scene.tweens.add({
      targets: b,
      x: bx + (Math.random() - 0.5) * cell * 0.4,
      y: y - cell * (0.6 + Math.random() * 0.7),
      scale: b.scale * 1.4,
      alpha: 0,
      duration: (260 + Math.random() * 150) * FX_SLOW,
      ease: "Sine.easeOut",
      onComplete: () => b.destroy(),
    });
  }
}

function stardust(scene: T, x: number, y: number, color: number, glow: number, count: number, cell: number): void {
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const s = tinted(scene, FX.spark, x, y, i % 2 ? glow : color, cell * (0.18 + Math.random() * 0.12));
    s.setRotation(Math.random() * Math.PI);
    const r = cell * (0.9 + Math.random() * 0.6);
    scene.tweens.add({
      targets: s,
      x: x + Math.cos(a) * r,
      y: y + Math.sin(a) * r,
      angle: s.angle + 220,
      scale: s.scale * 0.3,
      alpha: 0,
      duration: (230 + Math.random() * 140) * FX_SLOW,
      ease: "Cubic.easeOut",
      onComplete: () => s.destroy(),
    });
  }
}

function petals(scene: T, x: number, y: number, color: number, glow: number, count: number, cell: number): void {
  for (let i = 0; i < count; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.6;
    const p = tinted(scene, FX.petal, x, y, i % 2 ? glow : color, cell * (0.22 + Math.random() * 0.14));
    p.setBlendMode(Phaser.BlendModes.NORMAL);
    p.setRotation(Math.random() * Math.PI);
    scene.tweens.add({
      targets: p,
      x: x + Math.cos(a) * cell * 0.8 + (Math.random() - 0.5) * cell * 0.4,
      y: y + cell * (0.8 + Math.random() * 0.6),
      angle: p.angle + (Math.random() * 540 - 270),
      alpha: 0,
      duration: (300 + Math.random() * 180) * FX_SLOW,
      ease: "Sine.easeInOut",
      onComplete: () => p.destroy(),
    });
  }
}

/** Взрыв конкретной фишки вместо универсального pop. */
export function burstFor(scene: T, kind: TileKind, x: number, y: number, cell: number): void {
  const { color, glow } = TILES[kind];
  switch (kind) {
    case "apple":
      pop(scene, x, y, glow, cell);
      droplets(scene, x, y, color, 6, cell);
      break;
    case "crown":
      ring(scene, x, y, glow, cell * 0.6, 360);
      confetti(scene, x, y, color, glow, 8, cell);
      break;
    case "mirror": {
      const s = tinted(scene, FX.spark, x, y, 0xffffff, cell * 1.2);
      s.setRotation(Math.random() * Math.PI);
      scene.tweens.add({ targets: s, scale: s.scale * 1.8, alpha: 0, duration: 200 * FX_SLOW, ease: "Quad.easeOut", onComplete: () => s.destroy() });
      shatter(scene, x, y, glow, 7, cell);
      break;
    }
    case "key":
      ring(scene, x, y, glow, cell * 0.5, 240);
      ring(scene, x, y, 0xffffff, cell * 0.3, 180);
      sparks(scene, x, y, glow, 4, cell * 0.9);
      break;
    case "potion":
      pop(scene, x, y, glow, cell * 0.9);
      bubbles(scene, x, y, color, glow, 6, cell);
      break;
    case "wand":
      stardust(scene, x, y, color, glow, 8, cell);
      break;
    case "rose":
      pop(scene, x, y, glow, cell * 0.85);
      petals(scene, x, y, color, glow, 6, cell);
      break;
  }
}

/**
 * Сколько догорает самое долгое исчезновение (роза, 1,1 × 180·FX_SLOW).
 * Диспетчер ждёт его не целиком: гаснущий спрайт опущен под поле (depth 9),
 * поэтому падение стартует на 0,3 срока и садится на ещё растворяющийся кадр,
 * как в эталоне. Полных VANISH_MS ждут только проявления в карманах (0,45).
 */
export const VANISH_MS = Math.round(180 * FX_SLOW * 1.1);

/**
 * Первая фаза гашения обычной фишки — вжатие в шар. По покадровой разметке
 * эталона гашение не начинается с вспышки: сначала ~90 мс сжатия, и только на
 * её конце разлетаются осколки. Без паузы матч выглядит щелчком, а не взрывом.
 */
export const VANISH_IMPLODE_MS = 90;

/**
 * Характерное исчезновение самого спрайта: яблоко плющится и выплёскивается,
 * корона торжественно всплывает, зеркало колется с резким ростом, ключ
 * переворачивается, зелье всплескивает вверх, палочка кувыркается, роза
 * осыпается вниз. Уничтожает спрайт по завершении.
 *
 * `onPop` — момент, когда фишка реально лопнула: у обычной он наступает после
 * вжатия, у остальных сразу. Отсчёт ведётся твином, а не this.time: часы
 * таймеров и часы твинов расходятся, и частицы уходят в другую тактовку.
 */
export function tileVanish(
  scene: T,
  sprite: Phaser.GameObjects.Image,
  kind: TileKind | null,
  cascade: number,
  onPop?: () => void,
): void {
  const grow = 1.45 + Math.min(0.4, cascade * 0.05);
  const dur = 180 * FX_SLOW;
  const s = sprite.scale;
  const done = (): void => sprite.destroy();
  if (kind) onPop?.();
  switch (kind) {
    case "apple":
      scene.tweens.add({ targets: sprite, scaleX: s * 1.35, scaleY: s * 0.55, alpha: 0, duration: dur, ease: "Quad.easeOut", onComplete: done });
      break;
    case "crown":
      scene.tweens.add({ targets: sprite, y: sprite.y - sprite.displayHeight * 0.4, scale: s * grow, alpha: 0, duration: dur, ease: "Cubic.easeOut", onComplete: done });
      break;
    case "mirror":
      scene.tweens.add({ targets: sprite, scale: s * (grow + 0.15), angle: 12, alpha: 0, duration: dur * 0.8, ease: "Back.easeIn", onComplete: done });
      break;
    case "key":
      scene.tweens.add({ targets: sprite, angle: 180, scale: s * 0.6, alpha: 0, duration: dur, ease: "Cubic.easeIn", onComplete: done });
      break;
    case "potion":
      scene.tweens.add({ targets: sprite, scaleX: s * 0.7, scaleY: s * 1.5, alpha: 0, duration: dur, ease: "Quad.easeOut", onComplete: done });
      break;
    case "wand":
      scene.tweens.add({ targets: sprite, angle: 240, scale: s * grow, alpha: 0, duration: dur, ease: "Back.easeIn", onComplete: done });
      break;
    case "rose":
      scene.tweens.add({ targets: sprite, angle: -40, scale: s * 1.1, y: sprite.y + sprite.displayHeight * 0.25, alpha: 0, duration: dur * 1.1, ease: "Sine.easeIn", onComplete: done });
      break;
    default:
      scene.tweens.add({
        targets: sprite,
        scale: s * 0.62,
        duration: VANISH_IMPLODE_MS,
        ease: "Quad.easeIn",
        onComplete: () => {
          if (!sprite.active) return;
          onPop?.();
          scene.tweens.add({ targets: sprite, scale: s * grow, alpha: 0, angle: 25, duration: dur - VANISH_IMPLODE_MS, ease: "Back.easeIn", onComplete: done });
        },
      });
  }
}

export function ring(scene: T, x: number, y: number, color: number, radius: number, duration = 240): void {
  const r = tinted(scene, FX.ring, x, y, color, radius * 2);
  r.setBlendMode(Phaser.BlendModes.SCREEN);
  scene.tweens.add({
    targets: r,
    scale: r.scale * 1.9,
    alpha: 0,
    duration: duration * FX_SLOW,
    ease: "Cubic.easeOut",
    onComplete: () => r.destroy(),
  });
}

/** Взрыв бомбы: спрайтовый флапбук (ядро+кольца+лучи), россыпь и тряска камеры. */
export function blast(scene: T, x: number, y: number, radius: number, color = 0xffc837): void {
  flip(scene, FX_BLAST, "fx-blast", x, y, color, radius * 2.7, Phaser.BlendModes.SCREEN);
  flip(scene, FX_BLAST, "fx-blast", x, y, 0xffffff, radius * 1.7, Phaser.BlendModes.ADD, 90);
  sparks(scene, x, y, color, 6, radius * 0.7);
  scene.cameras.main.shake(140 * FX_SLOW, 0.006);
}

/** Полоса ракеты: растягиваемый блик по ряду или колонке. */
export function beam(scene: T, x: number, y: number, len: number, horizontal: boolean, color = 0x7ad4ff): void {
  const bar = scene.add.image(x, y, FX.dot).setTint(color).setBlendMode(Phaser.BlendModes.ADD);
  bar.setScale(horizontal ? len / bar.width : 0.16, horizontal ? 0.16 : len / bar.height);
  scene.tweens.add({
    targets: bar,
    scaleX: horizontal ? len / bar.width : 0.02,
    scaleY: horizontal ? 0.02 : len / bar.height,
    alpha: 0,
    duration: 280 * FX_SLOW,
    ease: "Cubic.easeOut",
    onComplete: () => bar.destroy(),
  });
}

/**
 * Луч, растущий из точки выстрела к краю поля: у ракеты видно ствол и
 * направление, у «просто вспыхнувшей полосы» направления нет.
 */
export function beamSweep(scene: T, from: { x: number; y: number }, to: { x: number; y: number }, thick: number, color = 0x7ad4ff): void {
  const horizontal = from.y === to.y;
  const len = horizontal ? Math.abs(to.x - from.x) : Math.abs(to.y - from.y);
  const bar = scene.add.image(from.x, from.y, FX.dot).setTint(color).setBlendMode(Phaser.BlendModes.ADD);
  // Выше фишек (depth 10): луч обязан лежать поверх ряда, иначе его перекрывают
  // ещё живые тайлы, и выстрел читается только по пустым клеткам.
  bar.setDepth(12);
  const sx = horizontal ? Math.max(1, len / bar.width) : thick / bar.width;
  const sy = horizontal ? thick / bar.height : Math.max(1, len / bar.height);
  scene.tweens.add({ targets: bar, x: to.x, y: to.y, scaleX: sx, scaleY: sy, duration: 150, ease: "Quad.easeOut" });
  scene.tweens.add({ targets: bar, alpha: 0, delay: 150, duration: 170, ease: "Sine.easeIn", onComplete: () => bar.destroy() });
}

/** Голова ракеты: яркий светляк летит из фишки к краю поля, хвост тянется следом. */
export function rocketHead(scene: T, from: { x: number; y: number }, to: { x: number; y: number }, color: number, cell: number): void {
  const head = tinted(scene, FX.dot, from.x, from.y, 0xffffff, cell * 0.55);
  head.setDepth(13);
  scene.tweens.add({
    targets: head,
    x: to.x,
    y: to.y,
    scale: head.scale * 1.5,
    duration: 190,
    ease: "Quad.easeIn",
    onComplete: () => head.destroy(),
  });
  const tail = tinted(scene, FX.dot, from.x, from.y, color, cell * 1.0);
  tail.setAlpha(0.5);
  tail.setDepth(13);
  scene.tweens.add({
    targets: tail,
    x: to.x,
    y: to.y,
    alpha: 0,
    duration: 280,
    ease: "Quad.easeIn",
    onComplete: () => tail.destroy(),
  });
}

/** Сгоревшая линия: полупрозрачная полоса вдоль ряда или столбца, гаснет волной. */
export function lineFlash(scene: T, from: { x: number; y: number }, to: { x: number; y: number }, color: number, thick: number): void {
  const horizontal = from.y === to.y;
  const w = horizontal ? Math.abs(to.x - from.x) : thick;
  const h = horizontal ? thick : Math.abs(to.y - from.y);
  const rect = scene.add
    .rectangle((from.x + to.x) / 2, (from.y + to.y) / 2, Math.max(1, w), Math.max(1, h), color)
    .setAlpha(0.42)
    .setBlendMode(Phaser.BlendModes.ADD)
    .setDepth(12);
  scene.tweens.add({ targets: rect, alpha: 0, duration: 340 * FX_SLOW, ease: "Sine.easeOut", onComplete: () => rect.destroy() });
}

/** Контур зоны взрыва: квадратная рамка под footprint бомбы или звезды. */
export function boxZone(scene: T, x: number, y: number, size: number, color: number): void {
  const rect = scene.add.rectangle(x, y, size, size).setStrokeStyle(Math.max(4, size * 0.05), color).setAlpha(0.9).setDepth(12);
  scene.tweens.add({
    targets: rect,
    scale: 1.18,
    alpha: 0,
    duration: 400 * FX_SLOW,
    ease: "Cubic.easeOut",
    onComplete: () => rect.destroy(),
  });
}

/**
 * Заряд спецфишки: перед взрывом она раздувается и белеет. Без этого момента
 * фишка просто исчезает вместе с соседями, и игрок не видит, что взорвалась
 * именно она.
 */
export function charge(scene: T, sprite: Phaser.GameObjects.Image, ms = 130): void {
  scene.tweens.killTweensOf(sprite);
  const base = sprite.displayWidth;
  sprite.setTint(0xffffff);
  scene.tweens.add({ targets: sprite, displayWidth: base * 1.45, displayHeight: base * 1.45, duration: ms, ease: "Back.easeIn" });
}

/** Смерть спецфишки: спрайтовая вспышка-звезда и цветные осколки из её центра. */
export function specialVanish(scene: T, sprite: Phaser.GameObjects.Image, color: number, cell: number): void {
  const x = sprite.x;
  const y = sprite.y;
  scene.tweens.add({
    targets: sprite,
    displayWidth: cell * 1.9,
    displayHeight: cell * 1.9,
    alpha: 0,
    duration: 210,
    ease: "Cubic.easeOut",
    onComplete: () => sprite.destroy(),
  });
  flip(scene, FX_POP, "fx-pop", x, y, 0xffffff, cell * 2.2, Phaser.BlendModes.ADD);
  flip(scene, FX_POP, "fx-pop", x, y, color, cell * 1.7, Phaser.BlendModes.ADD, 70);
  sparks(scene, x, y, color, 4, cell * 1.1);
}

export function sparkle(scene: T, x: number, y: number, size: number, color = 0xfff7e6): void {
  const s = tinted(scene, FX.spark, x, y, color, size);
  s.setRotation(Math.random() * Math.PI);
  scene.tweens.add({
    targets: s,
    angle: 90,
    scale: s.scale * 0.3,
    alpha: 0,
    duration: 320 * FX_SLOW,
    onComplete: () => s.destroy(),
  });
}

export function scorePopup(scene: T, x: number, y: number, text: string, color = 0xffe9a8): void {
  const t = scene.add
    .text(x, y, text, {
      fontFamily: "Nunito, system-ui, sans-serif",
      fontSize: "26px",
      fontStyle: "900",
      color: `#${color.toString(16).padStart(6, "0")}`,
      stroke: "#2a1046",
      strokeThickness: 5,
    })
    .setOrigin(0.5)
    .setDepth(30);
  scene.tweens.add({
    targets: t,
    y: y - 54,
    alpha: 0,
    scale: 1.25,
    duration: 620,
    ease: "Cubic.easeOut",
    onComplete: () => t.destroy(),
  });
}

/** Заголовок каскада поперёк поля — «Каскад!», «Невероятно!»… */
export function banner(scene: T, text: string, tone = 0xffc837): void {
  const cam = scene.cameras.main;
  const x = cam.midPoint.x;
  const y = cam.midPoint.y - 40;
  const plate = scene.add
    .image(x, y, FX.glow)
    .setTint(tone)
    .setBlendMode(Phaser.BlendModes.SCREEN)
    .setScale(5.4, 1.9)
    .setAlpha(0.55)
    .setDepth(31);
  const label = scene.add
    .text(x, y, text, {
      fontFamily: "Nunito, system-ui, sans-serif",
      fontSize: "40px",
      fontStyle: "900",
      color: "#fff7e6",
      stroke: "#431a6b",
      strokeThickness: 8,
    })
    .setOrigin(0.5)
    .setDepth(32);
  label.setScale(0.4);
  scene.tweens.add({
    targets: label,
    scale: 1,
    duration: 240,
    ease: "Back.easeOut",
    onComplete: () => {
      scene.tweens.add({
        targets: [label, plate],
        alpha: 0,
        y: y - 26,
        delay: 360,
        duration: 280,
        onComplete: () => {
          label.destroy();
          plate.destroy();
        },
      });
    },
  });
}

export function flash(scene: T, color = 0xffffff, alpha = 0.35): void {
  const cam = scene.cameras.main;
  const rect = scene.add
    .rectangle(cam.midPoint.x, cam.midPoint.y, cam.width, cam.height, color)
    .setAlpha(alpha)
    .setDepth(40)
    .setBlendMode(Phaser.BlendModes.ADD);
  vanish(scene, rect, 260 * FX_SLOW);
}

/** Мягкое свечение под спецфишкой: зацикленный пульс, снимаемый вместе со спрайтом. */
export function attachGlow(scene: T, target: Phaser.GameObjects.Image, color: number, size: number): Phaser.GameObjects.Image {
  const glow = scene.add
    .image(target.x, target.y, FX.glow)
    .setTint(color)
    .setBlendMode(Phaser.BlendModes.SCREEN)
    .setAlpha(0.5)
    .setDepth(target.depth - 1);
  glow.setScale(size / glow.width);
  scene.tweens.add({
    targets: glow,
    alpha: 0.18,
    scale: glow.scale * 1.18,
    duration: 900,
    yoyo: true,
    repeat: -1,
    ease: "Sine.easeInOut",
  });
  return glow;
}
