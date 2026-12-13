import Phaser from "phaser";
import { sfx } from "../audio/sfx";
import { createRun, hint, objectiveProgress, swap, useBooster } from "../game/engine";
import { BLOCKER_TEXTURES, COMBO_TITLES, SPECIAL_TEXTURES, TILES } from "../game/constants";
import type { BoosterKind, Cell, GameEvent, LevelDef, Pos, RunState, SpecialKind, TileKind } from "../game/types";
import { attachGlow, banner, beam, blast, flash, FX, pop, ring, scorePopup, sparkle, sparks } from "./fx";

export interface Hud {
  movesLeft: number;
  score: number;
  objectives: ReturnType<typeof objectiveProgress>;
  status: RunState["status"];
  stars: number;
  cascade: number;
}

export interface RunFinished {
  won: boolean;
  stars: number;
  score: number;
  cascade: number;
  movesLeft: number;
}

export interface GameData {
  level: LevelDef;
  pre?: SpecialKind[];
  seed?: number;
  onHud?: (hud: Hud) => void;
  onFinish?: (result: RunFinished) => void;
  /** Сцена тратит бустер из инвентаря только когда ход действительно удался. */
  onBooster?: (kind: BoosterKind) => void;
}

/** Зазор между сеткой и краем доски. */
const PAD = 10;

/**
 * Поле — единственный источник истины для анимации: движк уже посчитал ход,
 * сцена лишь проигрывает события. После прогона идёт сверка с board: даже если
 * какое-то событие анимировалось неточно, кадр заканчивается правильным полем.
 */
export class GameScene extends Phaser.Scene {
  constructor() {
    super("game");
  }

  private run!: RunState;
  private w = 560;
  private h = 660;
  private cell = 64;
  private plate!: Phaser.GameObjects.Rectangle;
  private cellSprites: Phaser.GameObjects.Image[] = [];
  private originX = 0;
  private originY = 0;
  private tiles = new Map<number, Phaser.GameObjects.Image>();
  private glows = new Map<number, Phaser.GameObjects.Image>();
  private blockers = new Map<number, Phaser.GameObjects.Image>();
  private marks = new Map<number, Phaser.GameObjects.Image>();
  /** Кадр → идентификатор фишки: по нему проигрываются fall/spawn без поиска по полю. */
  private at = new Map<number, number>();
  private selection: Pos | null = null;
  private selSprite: Phaser.GameObjects.Image | null = null;
  private hints: Phaser.GameObjects.Image[] = [];
  private idle: Phaser.Time.TimerEvent | null = null;
  private dragFrom: Pos | null = null;
  private pending: BoosterKind | null = null;
  private pendingSecond: Pos | null = null;
  private busy = false;
  private ended = false;
  private cb: GameData = { level: null as unknown as LevelDef };

  init(data: GameData): void {
    this.cb = data;
  }

  create(): void {
    const level = this.cb.level;
    if (!level) {
      this.scene.stop();
      return;
    }
    this.run = createRun(level, { pre: this.cb.pre, seed: this.cb.seed });
    const cols = level.cols;
    const rows = level.rows;
    this.measure();
    this.drawPlate();
    this.drawCells(cols, rows);
    this.syncBoard(false);

    this.input.on("pointerdown", this.onDown, this);
    this.input.on("pointerup", this.onUp, this);
    this.scale.on(Phaser.Scale.Events.RESIZE, this.onResize, this);
    this.events.once("shutdown", () => this.teardown());
    this.armIdle();
    this.emitHud();
  }

  /**
   * Поле во весь контейнер: на телефоне это портрет 9:16 без чёрных полос, на
   * десктопе — узкая колонка. Клетка считается из более узкого измерения, поэтому
   * сетка не вылезает за экран ни при каком соотношении сторон.
   */
  private measure(): void {
    const cols = this.run.board.cols;
    const rows = this.run.board.rows;
    this.w = Math.max(cols * 28, Math.floor(this.scale.width) || 560);
    this.h = Math.max(rows * 28, Math.floor(this.scale.height) || 660);
    this.cell = Math.floor(Math.min((this.w - PAD * 2) / cols, (this.h - PAD * 2) / rows));
    this.originX = (this.w - this.cell * cols) / 2;
    this.originY = (this.h - this.cell * rows) / 2;
    this.cameras.main.setSize(this.w, this.h);
  }

  private onResize = (): void => {
    if (!this.run) return;
    const cols = this.run.board.cols;
    const rows = this.run.board.rows;
    this.measure();
    this.placePlate();
    this.placeCells(cols, rows);
    this.clearSelection();
    this.syncBoard(false);
  };

  private teardown(): void {
    this.scale.off(Phaser.Scale.Events.RESIZE, this.onResize, this);
    this.tiles.clear();
    this.glows.clear();
    this.blockers.clear();
    this.marks.clear();
    this.at.clear();
  }

  // ── геометрия ────────────────────────────────────────────────────────────

  private keyOf(pos: Pos): number {
    return pos.r * this.run.board.cols + pos.c;
  }

  private center(pos: Pos): { x: number; y: number } {
    return { x: this.originX + pos.c * this.cell + this.cell / 2, y: this.originY + pos.r * this.cell + this.cell / 2 };
  }

  private posAt(x: number, y: number): Pos | null {
    const c = Math.floor((x - this.originX) / this.cell);
    const r = Math.floor((y - this.originY) / this.cell);
    if (r < 0 || c < 0 || r >= this.run.board.rows || c >= this.run.board.cols) return null;
    return { r, c };
  }

  /**
   * Доска обнимает сетку: холст прозрачный, поэтому всё, что не занято полем, —
   * это звёздное небо страницы, а не чёрная полоса.
   */
  private drawPlate(): void {
    this.plate = this.add
      .rectangle(0, 0, 0, 0, 0x150b28)
      .setStrokeStyle(6, 0x6a3fb5, 0.8)
      .setAlpha(0.9)
      .setDepth(-10)
      .setRounded(18);
    this.placePlate();
  }

  private placePlate(): void {
    const cols = this.run.board.cols;
    const rows = this.run.board.rows;
    this.plate
      .setPosition(this.originX + (cols * this.cell) / 2, this.originY + (rows * this.cell) / 2)
      .setSize(cols * this.cell + PAD * 2, rows * this.cell + PAD * 2);
  }

  private drawCells(cols: number, rows: number): void {
    this.cellSprites = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        this.cellSprites.push(this.add.image(0, 0, (r + c) % 2 ? "cell_b" : "cell_a").setDepth(-5));
      }
    }
    this.placeCells(cols, rows);
  }

  private placeCells(cols: number, rows: number): void {
    let i = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const sprite = this.cellSprites[i++];
        sprite.setPosition(this.originX + c * this.cell + this.cell / 2, this.originY + r * this.cell + this.cell / 2);
        sprite.setScale(this.cell / 96);
      }
    }
  }

  // ── отрисовка фишек ─────────────────────────────────────────────────────

  /**
   * Имя картинки → пара (текстура, кадр). Фишки, спецэффекты и блокировщики лежат
   * в атласе «board», остальное — сгенерированные текстуры целиком.
   */
  private tex(name: string): [string, string | undefined] {
    return this.textures.exists(name) ? [name, undefined] : ["board", name];
  }

  private frameFor(cell: Cell): string | null {
    if (cell.special) return SPECIAL_TEXTURES[cell.special];
    if (cell.kind) return TILES[cell.kind as TileKind]?.texture ?? null;
    return null;
  }

  private blockerFrame(cell: Cell): string {
    const blocker = cell.blocker!;
    // Замок трескается: второй слой — целая пластина, последний — надломленная.
    if (blocker.kind === "lock") return blocker.layers > 1 ? "bl_lock" : "bl_lock_cracked";
    return BLOCKER_TEXTURES[blocker.kind][0];
  }

  /** Полная сверка вида с board: лишние спрайты долой, недостающие — на место. */
  private syncBoard(animate = true): void {
    const board = this.run.board;
    const live = new Set<number>();
    this.at.clear();
    for (let i = 0; i < board.cells.length; i++) {
      const cell = board.cells[i];
      if (!cell) continue;
      const pos = { r: Math.floor(i / board.cols), c: i % board.cols };
      const frame = this.frameFor(cell);
      if (frame) {
        live.add(cell.id);
        this.at.set(i, cell.id);
        let sprite = this.tiles.get(cell.id);
        if (!sprite) {
          sprite = this.add.image(0, 0, ...this.tex(frame)).setDepth(10);
          this.tiles.set(cell.id, sprite);
          if (animate) {
            sprite.setScale(this.cellScale(cell) * 0.4).setAlpha(0);
            this.tweens.add({ targets: sprite, alpha: 1, scale: this.cellScale(cell), duration: 180, ease: "Back.easeOut" });
          }
        }
        const { x, y } = this.center(pos);
        sprite.setTexture(...this.tex(frame));
        sprite.setDisplaySize(this.cell * this.cellScale(cell), this.cell * this.cellScale(cell));
        if (sprite.x !== x || sprite.y !== y) sprite.setPosition(x, y);
        this.syncGlow(cell, x, y);
      } else {
        this.dropGlow(cell.id);
      }
      this.syncBlocker(cell, pos, i);
      this.syncMark(cell, pos, i);
    }
    for (const [id, sprite] of [...this.tiles]) {
      if (!live.has(id)) {
        sprite.destroy();
        this.tiles.delete(id);
        this.dropGlow(id);
      }
    }
    for (const [i, sprite] of [...this.blockers]) {
      if (!this.hasBlockerAt(i)) {
        sprite.destroy();
        this.blockers.delete(i);
      }
    }
    for (const [i, sprite] of [...this.marks]) {
      if (!this.hasMarkAt(i)) {
        sprite.destroy();
        this.marks.delete(i);
      }
    }
  }

  private cellScale(cell: Cell): number {
    // Спецфишки в жанре чуть крупнее обычной фишки — их видно в шуме каскада.
    return cell.special ? 0.98 : 0.9;
  }

  private hasBlockerAt(i: number): boolean {
    const cell = this.run.board.cells[i];
    return !!cell?.blocker;
  }

  private hasMarkAt(i: number): boolean {
    const cell = this.run.board.cells[i];
    return !!cell?.ingredient || !!cell?.immutable;
  }

  private syncBlocker(cell: Cell, pos: Pos, i: number): void {
    if (!cell.blocker) return;
    const { x, y } = this.center(pos);
    let sprite = this.blockers.get(i);
    if (!sprite) {
      sprite = this.add.image(x, y, ...this.tex("bl_stone")).setDepth(14);
      this.blockers.set(i, sprite);
    }
    sprite.setTexture(...this.tex(this.blockerFrame(cell)));
    const s = cell.blocker.kind === "slime" || cell.blocker.kind === "ice" ? 1.02 : 0.96;
    sprite.setDisplaySize(this.cell * s, this.cell * s).setPosition(x, y);
    sprite.setAlpha(cell.blocker.kind === "slime" ? 0.92 : 1);
  }

  private syncMark(cell: Cell, pos: Pos, i: number): void {
    const existing = this.marks.get(i);
    if (!cell.ingredient && !cell.immutable) {
      existing?.destroy();
      this.marks.delete(i);
      return;
    }
    const { x, y } = this.center(pos);
    if (!existing) {
      const ringSprite = this.add.image(x, y, FX.ring).setDepth(8).setTint(cell.ingredient ? 0xffe9a8 : 0x8f7bb5);
      ringSprite.setDisplaySize(this.cell * 1.05, this.cell * 1.05);
      this.tweens.add({ targets: ringSprite, alpha: 0.35, duration: 700, yoyo: true, repeat: -1 });
      this.marks.set(i, ringSprite);
      return;
    }
    existing.setPosition(x, y).setTint(cell.ingredient ? 0xffe9a8 : 0x8f7bb5);
  }

  private syncGlow(cell: Cell, x: number, y: number): void {
    if (!cell.special) {
      this.dropGlow(cell.id);
      return;
    }
    const hit = this.glows.get(cell.id);
    if (hit) {
      hit.setPosition(x, y);
      return;
    }
    const color = cell.special === "prism" || cell.special === "star" ? 0xffe9a8 : cell.special === "bomb" ? 0xff7a3d : 0x7ad4ff;
    this.glows.set(cell.id, attachGlow(this, this.tiles.get(cell.id)!, color, this.cell * 1.5));
  }

  private dropGlow(id: number): void {
    const glow = this.glows.get(id);
    if (!glow) return;
    this.tweens.killTweensOf(glow);
    glow.destroy();
    this.glows.delete(id);
  }

  // ── ввод ────────────────────────────────────────────────────────────────

  private onDown(pointer: Phaser.Input.Pointer): void {
    if (this.busy || this.ended) return;
    const pos = this.posAt(pointer.x, pointer.y);
    if (!pos) {
      this.clearSelection();
      return;
    }
    this.armIdle();
    if (this.pending) {
      void this.fireBooster(this.pending, pos);
      return;
    }
    this.dragFrom = pos;
    if (this.selection && this.isAdjacent(this.selection, pos)) {
      void this.attemptSwap(this.selection, pos);
      this.clearSelection();
      this.dragFrom = null;
      return;
    }
    this.select(pos);
  }

  private onUp(pointer: Phaser.Input.Pointer): void {
    if (this.busy || this.ended || !this.dragFrom) return;
    const from = this.dragFrom;
    this.dragFrom = null;
    const dx = pointer.x - this.center(from).x;
    const dy = pointer.y - this.center(from).y;
    if (Math.abs(dx) < this.cell * 0.42 && Math.abs(dy) < this.cell * 0.42) return;
    const to: Pos =
      Math.abs(dx) > Math.abs(dy)
        ? { r: from.r, c: from.c + (dx > 0 ? 1 : -1) }
        : { r: from.r + (dy > 0 ? 1 : -1), c: from.c };
    if (to.r < 0 || to.c < 0 || to.r >= this.run.board.rows || to.c >= this.run.board.cols) return;
    this.clearSelection();
    void this.attemptSwap(from, to);
  }

  private isAdjacent(a: Pos, b: Pos): boolean {
    return Math.abs(a.r - b.r) + Math.abs(a.c - b.c) === 1;
  }

  private select(pos: Pos): void {
    this.clearSelection();
    this.selection = pos;
    const { x, y } = this.center(pos);
    this.selSprite = this.add.image(x, y, "sel").setDepth(20).setScale(this.cell / 96);
    this.tweens.add({ targets: this.selSprite, scale: this.cell / 96 * 1.08, duration: 260, yoyo: true, repeat: -1 });
  }

  private clearSelection(): void {
    if (this.selSprite) {
      this.tweens.killTweensOf(this.selSprite);
      this.selSprite.destroy();
      this.selSprite = null;
    }
    this.selection = null;
    this.clearHints();
  }

  private clearHints(): void {
    for (const h of this.hints) {
      this.tweens.killTweensOf(h);
      h.destroy();
    }
    this.hints = [];
  }

  /** Бездействия хватит на подсказку: 7 секунд — и поле само показывает ход. */
  private armIdle(): void {
    this.clearHints();
    this.idle?.remove();
    this.idle = this.time.delayedCall(7000, () => this.showHint());
  }

  private showHint(): void {
    if (this.busy || this.ended || this.selection) return;
    const pair = hint(this.run);
    if (!pair) return;
    for (const pos of pair) {
      const { x, y } = this.center(pos);
      const mark = this.add.image(x, y, "hint").setDepth(19).setScale(this.cell / 96).setAlpha(0);
      this.tweens.add({ targets: mark, alpha: 1, scale: this.cell / 96 * 1.12, duration: 420, yoyo: true, repeat: -1 });
      this.hints.push(mark);
    }
  }

  // ── ходы ────────────────────────────────────────────────────────────────

  /** Бустер из DOM: молоток и обмен требуют цель, перетасовка и ходы — нет. */
  setBooster(kind: BoosterKind): void {
    if (kind === "shuffle" || kind === "moves") {
      void this.fireBooster(kind, { r: 0, c: 0 });
      return;
    }
    this.pending = kind;
    this.clearSelection();
  }

  cancelBooster(): void {
    this.pending = null;
    this.pendingSecond = null;
  }

  private async fireBooster(kind: BoosterKind, pos: Pos): Promise<void> {
    if (this.busy) return;
    if (kind === "swap" && !this.pendingSecond) {
      this.pendingSecond = pos;
      this.select(pos);
      return;
    }
    const second = kind === "swap" ? this.pendingSecond! : undefined;
    this.pending = null;
    this.pendingSecond = null;
    this.clearSelection();
    this.busy = true;
    this.run.events.length = 0;
    const ok = useBooster(this.run, kind, pos, second);
    if (ok) {
      this.cb.onBooster?.(kind);
      await this.replay(this.run.events);
    } else {
      this.busy = false;
      this.pop(pos, 0xff5fa2);
      return;
    }
    this.busy = false;
    this.afterMove();
  }

  private async attemptSwap(a: Pos, b: Pos): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.clearHints();
    this.run.events.length = 0;
    swap(this.run, a, b);
    await this.replay(this.run.events);
    this.busy = false;
    this.afterMove();
  }

  private afterMove(): void {
    this.syncBoard();
    this.emitHud();
    this.armIdle();
    if (this.run.status !== "playing" && !this.ended) {
      this.ended = true;
      this.time.delayedCall(420, () =>
        this.cb.onFinish?.({
          won: this.run.status === "won",
          stars: this.run.stars,
          score: this.run.score,
          cascade: this.run.cascade,
          movesLeft: this.run.movesLeft,
        }),
      );
    }
  }

  private emitHud(): void {
    this.cb.onHud?.({
      movesLeft: this.run.movesLeft,
      score: this.run.score,
      objectives: objectiveProgress(this.run),
      status: this.run.status,
      stars: this.run.stars,
      cascade: this.run.cascade,
    });
  }

  // ── проигрывание событий ───────────────────────────────────────────────

  private spriteAt(pos: Pos): Phaser.GameObjects.Image | undefined {
    const id = this.at.get(this.keyOf(pos));
    return id === undefined ? undefined : this.tiles.get(id);
  }

  private pop(pos: Pos, color: number): void {
    const { x, y } = this.center(pos);
    pop(this, x, y, color, this.cell);
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => this.time.delayedCall(ms, resolve));
  }

  /**
   * События идут в причинном порядке движка: сначала свершение, потом падение.
   * Каждый такт каскада слегка ускоряется — иначе пятый каскад выглядит тормозом.
   */
  private async replay(events: GameEvent[]): Promise<void> {
    let pendingScore = 0;
    let scorePos: Pos | null = null;
    for (const e of events) {
      const tempo = Math.max(0.55, 1 - this.run.cascade * 0.07);
      switch (e.t) {
        case "swap":
          await this.animateSwap(e.a, e.b, 120 * tempo);
          break;
        case "swapBack":
          await this.animateSwap(e.b, e.a, 150 * tempo);
          break;
        case "invalidSwap":
          this.wobble(e.a);
          await this.delay(140);
          break;
        case "clear": {
          sfx.play("pop", e.cascade);
          for (const c of e.cells) this.clearSprite(c.pos, c.kind, e.cascade);
          await this.delay(170 * tempo);
          break;
        }
        case "specialCreated":
          this.syncBoard(false);
          sparkle(this, ...this.xy(e.pos), this.cell * 1.1);
          ring(this, ...this.xy(e.pos), 0xffe9a8, this.cell * 0.8);
          await this.delay(160);
          break;
        case "specialFire":
          this.fireFx(e);
          await this.delay(210 * tempo);
          break;
        case "blocker":
          this.blockerFx(e);
          await this.delay(130 * tempo);
          break;
        case "slimeSpread":
          this.syncBoard(false);
          ring(this, ...this.xy(e.pos), 0xff5fa2, this.cell * 0.7);
          await this.delay(90);
          break;
        case "fall": {
          this.moveSprite(e.from, e.to, e.id, 190 * tempo);
          break;
        }
        case "spawn":
          this.spawnSprite(e.to, e.id);
          break;
        case "score":
          pendingScore += e.delta;
          scorePos = e.at;
          if (pendingScore >= 400) {
            scorePopup(this, ...this.xy(scorePos), `+${pendingScore}`);
            pendingScore = 0;
          }
          break;
        case "combo":
          if (e.level >= 2) banner(this, COMBO_TITLES[Math.min(COMBO_TITLES.length - 1, e.level)] ?? "Каскад!", e.level >= 4 ? 0xff5fa2 : 0xffc837);
          if (e.level >= 4) flash(this, 0xffe9a8, 0.22);
          await this.delay(120);
          break;
        case "booster":
          this.boosterFx(e.kind, e.pos);
          await this.delay(150);
          break;
        case "win":
          sfx.play("win");
          flash(this, 0xffe9a8, 0.3);
          this.celebrate();
          await this.delay(260);
          break;
        case "lose":
          sfx.play("lose");
          this.cameras.main.shake(220, 0.008);
          await this.delay(180);
          break;
      }
    }
    if (pendingScore > 0 && scorePos) scorePopup(this, ...this.xy(scorePos), `+${pendingScore}`);
    await this.delay(60);
  }

  private xy(pos: Pos): [number, number] {
    const { x, y } = this.center(pos);
    return [x, y];
  }

  private async animateSwap(a: Pos, b: Pos, ms: number): Promise<void> {
    const sa = this.spriteAt(a);
    const sb = this.spriteAt(b);
    const ka = this.keyOf(a);
    const kb = this.keyOf(b);
    const ia = this.at.get(ka);
    const ib = this.at.get(kb);
    if (ia !== undefined) this.at.set(kb, ia);
    else this.at.delete(kb);
    if (ib !== undefined) this.at.set(ka, ib);
    else this.at.delete(ka);
    const pa = this.center(a);
    const pb = this.center(b);
    const jobs: Promise<void>[] = [];
    if (sa) jobs.push(this.tweenTo(sa, pb, ms, "Quad.easeOut"));
    if (sb) jobs.push(this.tweenTo(sb, pa, ms, "Quad.easeOut"));
    await Promise.all(jobs);
  }

  private tweenTo(sprite: Phaser.GameObjects.Image, to: { x: number; y: number }, ms: number, ease: string): Promise<void> {
    return new Promise((resolve) => {
      this.tweens.add({ targets: sprite, x: to.x, y: to.y, duration: ms, ease, onComplete: () => resolve() });
    });
  }

  private wobble(pos: Pos): void {
    const sprite = this.spriteAt(pos);
    if (!sprite) return;
    this.tweens.add({ targets: sprite, x: sprite.x + 6, duration: 60, yoyo: true, repeat: 2, ease: "Sine.easeInOut" });
  }

  private clearSprite(pos: Pos, kind: TileKind | null, cascade: number): void {
    const i = this.keyOf(pos);
    const id = this.at.get(i);
    const sprite = id === undefined ? undefined : this.tiles.get(id);
    const [x, y] = this.xy(pos);
    const color = kind ? TILES[kind].glow : 0xffe9a8;
    if (sprite && id !== undefined) {
      this.tiles.delete(id);
      this.at.delete(i);
      this.dropGlow(id);
      this.tweens.add({
        targets: sprite,
        scale: sprite.scale * (1.45 + Math.min(0.4, cascade * 0.05)),
        alpha: 0,
        angle: 25,
        duration: 180,
        ease: "Back.easeIn",
        onComplete: () => sprite.destroy(),
      });
    }
    pop(this, x, y, color, this.cell);
  }

  private moveSprite(from: Pos, to: Pos, id: number, ms: number): void {
    const sprite = this.tiles.get(id);
    this.at.delete(this.keyOf(from));
    this.at.set(this.keyOf(to), id);
    if (!sprite) return;
    const glow = this.glows.get(id);
    const target = this.center(to);
    void this.tweenTo(sprite, target, ms, "Cubic.easeIn");
    if (glow) this.tweens.add({ targets: glow, x: target.x, y: target.y, duration: ms, ease: "Cubic.easeIn" });
  }

  private spawnSprite(to: Pos, id: number): void {
    const cell = this.run.board.cells[this.keyOf(to)];
    const frame = cell ? this.frameFor(cell) : null;
    if (!cell || !frame) return;
    const scale = this.cellScale(cell);
    this.at.set(this.keyOf(to), id);
    const sprite = this.add.image(this.originX + to.c * this.cell + this.cell / 2, this.originY - this.cell, ...this.tex(frame)).setDepth(10);
    sprite.setDisplaySize(this.cell * scale, this.cell * scale);
    this.tiles.set(id, sprite);
    void this.tweenTo(sprite, this.center(to), 200, "Cubic.easeIn");
  }

  private fireFx(e: Extract<GameEvent, { t: "specialFire" }>): void {
    const [x, y] = this.xy(e.pos);
    const cols = this.run.board.cols;
    const rows = this.run.board.rows;
    switch (e.special) {
      case "rocketH":
        sfx.play("rocket");
        beam(this, x, y, cols * this.cell, true);
        break;
      case "rocketV":
        sfx.play("rocket");
        beam(this, x, y, rows * this.cell, false);
        break;
      case "bomb":
      case "super":
        sfx.play("bomb");
        blast(this, x, y, this.cell * (e.special === "super" ? 2.2 : 1.5), e.special === "super" ? 0xff5fa2 : 0xff7a3d);
        break;
      case "prism":
      case "star":
        sfx.play("prism");
        flash(this, 0xffffff, 0.28);
        ring(this, x, y, 0xffe9a8, this.cell * 2.6, 520);
        sparks(this, x, y, 0xff5fa2, 14, this.cell * 1.6);
        break;
    }
    for (const pos of e.affected) {
      if (Math.random() > 0.45) continue;
      sparkle(this, ...this.xy(pos), this.cell * 0.6);
    }
  }

  private blockerFx(e: Extract<GameEvent, { t: "blocker" }>): void {
    const [x, y] = this.xy(e.pos);
    const i = this.keyOf(e.pos);
    const sprite = this.blockers.get(i);
    const tone = e.destroyed ? 0xffe9a8 : 0xb9a6dd;
    if (sprite) {
      if (e.destroyed) {
        this.blockers.delete(i);
        this.tweens.add({
          targets: sprite,
          scale: sprite.scale * 1.3,
          alpha: 0,
          angle: 18,
          duration: 200,
          onComplete: () => sprite.destroy(),
        });
        sparks(this, x, y, tone, 7, this.cell * 0.8);
      } else {
        this.tweens.add({ targets: sprite, x: x + 5, duration: 55, yoyo: true, repeat: 2 });
        sparkle(this, x, y, this.cell * 0.55, tone);
      }
    }
    if (e.kind === "slime") ring(this, x, y, 0xff5fa2, this.cell * 0.6, 260);
  }

  private boosterFx(kind: BoosterKind, pos: Pos): void {
    const [x, y] = this.xy(pos);
    if (kind === "hammer") {
      flash(this, 0xffc837, 0.16);
      blast(this, x, y, this.cell * 0.9, 0xffc837);
    }
    if (kind === "shuffle") {
      flash(this, 0x7ad4ff, 0.22);
      this.syncBoard(false);
      this.tiles.forEach((sprite, id) => {
        const scale = sprite.scale;
        this.tweens.add({ targets: sprite, scale: scale * 0.2, duration: 180, yoyo: true, delay: (id % 9) * 22 });
      });
    }
    if (kind === "moves") scorePopup(this, x, y, "+5 ходов", 0x46d6a8);
    if (kind === "swap") ring(this, x, y, 0x46d6a8, this.cell * 0.8);
  }

  private celebrate(): void {
    const cols = this.run.board.cols;
    for (let i = 0; i < 26; i++) {
      const x = this.originX + Math.random() * cols * this.cell;
      const y = this.originY + Math.random() * this.run.board.rows * this.cell;
      this.time.delayedCall(i * 26, () => sparkle(this, x, y, this.cell * (0.5 + Math.random()), 0xffe9a8));
    }
  }

  /** React говорит, что игрок докупил ходы сверх бюджета: забег продолжается. */
  addMoves(n: number): void {
    this.run.movesLeft += n;
    if (this.run.status === "lost") {
      this.run.status = "playing";
      this.ended = false;
      this.armIdle();
    }
    this.emitHud();
    banner(this, `+${n} ходов`, 0x46d6a8);
  }
}
