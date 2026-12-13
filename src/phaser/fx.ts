import Phaser from "phaser";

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
} as const;

function radial(ctx: CanvasRenderingContext2D, size: number, inner: string, outer: string): void {  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(0.55, outer);
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
}

/** Вызывается один раз из BootScene. */
export function buildFxTextures(scene: Phaser.Scene): void {
  const make = (key: string, size: number, draw: (ctx: CanvasRenderingContext2D) => void): void => {
    if (scene.textures.exists(key)) return;
    const tex = scene.textures.createCanvas(key, size, size);
    if (!tex) return;
    const ctx = tex.getContext();
    ctx.clearRect(0, 0, size, size);
    draw(ctx);
    tex.refresh();
  };

  make(FX.dot, 64, (ctx) => radial(ctx, 64, "rgba(255,255,255,1)", "rgba(255,255,255,0.35)"));
  make(FX.glow, 128, (ctx) => radial(ctx, 128, "rgba(255,255,255,0.85)", "rgba(255,255,255,0.18)"));
  make(FX.ring, 128, (ctx) => {
    ctx.strokeStyle = "rgba(255,255,255,1)";
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(64, 64, 52, 0, Math.PI * 2);
    ctx.stroke();
  });
  make(FX.shard, 32, (ctx) => {
    ctx.fillStyle = "rgba(255,255,255,1)";
    ctx.beginPath();
    ctx.moveTo(16, 2);
    ctx.lineTo(28, 24);
    ctx.lineTo(4, 24);
    ctx.closePath();
    ctx.fill();
  });
  make(FX.spark, 48, (ctx) => {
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
  });
}

type T = Phaser.Scene;

function tinted(scene: T, texture: string, x: number, y: number, color: number, size: number): Phaser.GameObjects.Image {
  const img = scene.add.image(x, y, texture).setTint(color).setBlendMode(Phaser.BlendModes.ADD);
  return img.setScale(size / img.width);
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

export function pop(scene: T, x: number, y: number, color: number, size: number): void {
  const dot = tinted(scene, FX.dot, x, y, color, size * 1.6);
  scene.tweens.add({
    targets: dot,
    scale: dot.scale * 1.9,
    alpha: 0,
    duration: 260,
    ease: "Back.easeOut",
    onComplete: () => dot.destroy(),
  });
  sparks(scene, x, y, color, 5, size);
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
      duration: 340 + Math.random() * 220,
      ease: "Cubic.easeOut",
      onComplete: () => s.destroy(),
    });
  }
}

export function ring(scene: T, x: number, y: number, color: number, radius: number, duration = 420): void {
  const r = tinted(scene, FX.ring, x, y, color, radius * 2);
  r.setBlendMode(Phaser.BlendModes.SCREEN);
  scene.tweens.add({
    targets: r,
    scale: r.scale * 1.9,
    alpha: 0,
    duration,
    ease: "Cubic.easeOut",
    onComplete: () => r.destroy(),
  });
}

/** Взрыв бомбы: кольцо, россыпь и тряска камеры. */
export function blast(scene: T, x: number, y: number, radius: number, color = 0xffc837): void {
  ring(scene, x, y, color, radius);
  ring(scene, x, y, 0xffffff, radius * 0.6, 300);
  const glow = tinted(scene, FX.glow, x, y, color, radius * 2.6);
  glow.setBlendMode(Phaser.BlendModes.SCREEN);
  scene.tweens.add({ targets: glow, alpha: 0, scale: glow.scale * 0.6, duration: 340, onComplete: () => glow.destroy() });
  sparks(scene, x, y, color, 10, radius * 0.7);
  scene.cameras.main.shake(140, 0.006);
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
    duration: 280,
    ease: "Cubic.easeOut",
    onComplete: () => bar.destroy(),
  });
}

export function sparkle(scene: T, x: number, y: number, size: number, color = 0xfff7e6): void {
  const s = tinted(scene, FX.spark, x, y, color, size);
  s.setRotation(Math.random() * Math.PI);
  scene.tweens.add({
    targets: s,
    angle: 90,
    scale: s.scale * 0.3,
    alpha: 0,
    duration: 320,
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
  vanish(scene, rect, 260);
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
