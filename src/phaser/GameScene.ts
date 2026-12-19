import Phaser from "phaser";
import { sfx } from "../audio/sfx";
import { isDeliveryItem, isSolid, isSwappable } from "../game/board";
import { createRun, continueRun, finaleBlast, giveMoves, hint, objectiveProgress, swap, tickTime, addTime, useBooster } from "../game/engine";
import { BLOCKER_TEXTURES, COMBO_TITLES, ITEMS, SPECIAL_TEXTURES, TILES } from "../game/constants";
import type { BoosterKind, Cell, GameEvent, ItemKind, LevelDef, LoseReason, Pos, RunState, SpecialKind, TileKind } from "../game/types";
import type { ResumeSnapshot, RunInput } from "../game/resume";
import { FTUE_KEY } from "../game/resume";
import { attachGlow, banner, beamSweep, blast, boxZone, buildFxAnims, burstFor, charge, flash, FX, FX_SLOW, lineFlash, pop, ring, rocketHead, scorePopup, sparkle, sparks, specialVanish, tileVanish, VANISH_MS } from "./fx";
import { computeLayout } from "./layout";
import { arcPoint, entryRow, moveMs, pocketAppearMs, SPECIAL_SCALE, swapArc, swapOffset, swapScale, TILE_SCALE } from "./motion";
import type { Point } from "./motion";
import { emptyRunStats, type RunStats } from "../meta/quests";

export interface Hud {
  movesLeft: number;
  /** Остаток времени на уровнях «на время»; React рисует таймер вместо ходов. */
  timeLeftMs?: number;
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
  /** Чем кончился забег: «ходы» или «свеча» — лист итога обязан сказать правду. */
  reason?: LoseReason;
  /** Собрано за забег: задания считаются и по проигранным забегам. */
  stats: RunStats;
}

export interface GameData {
  level: LevelDef;
  pre?: SpecialKind[];
  seed?: number;
  /** Недоигранный забег: сид + лог вводов проигрываются молча до первого кадра. */
  resume?: ResumeSnapshot;
  /** Первый уровень первого запуска: показываем один обязательный своп-подсказку. */
  ftue?: boolean;
  onHud?: (hud: Hud) => void;
  onFinish?: (result: RunFinished) => void;
  /** Сцена тратит бустер из инвентаря только когда ход действительно удался. */
  onBooster?: (kind: BoosterKind) => void;
}

/** Зазор между сеткой и краем доски. */
const PAD = 10;

/** Шаг тика часов уровня «на время»: 4 раза в секунду, HUD обновляется раз в секунду. */
const CLOCK_TICK_MS = 250;

/** Внутренний край золотой рамки: до него летящая фишка невидима. */
const FRAME_IN = 4;

/**
 * Потолок паузы на один виток каскада. События витка (совпадение, блокер,
 * спецфишка) относятся к одному удару и делят этот бюджет: если ждать каждое
 * целиком, совпадение рядом с четырьмя льдинками держит дыру пустой секунду.
 */
const PHASE_WAIT = 240;

/** Фитиль матча: шаг между клетками одного совпадения, мс. */
const FUSE_STEP = 34;

/** Пауза между отдельными совпадениями витка: два взрыва не сливаются в один. */
const FUSE_GAP = 60;

/** Потолок фитиля витка: длиннее — сжимается пропорционально, очередь остаётся. */
const FUSE_CAP = 340;

/** Одно совпадение (или блокер) внутри фитиля витка. */
interface FuseGroup {
  entries: { pos: Pos; fire: (ms: number) => void }[];
  delta: number;
  cascade: number;
  color: number;
  isClear?: boolean;
  /** Чистка самой спецфишки: её анимирует fireFx после «заряда», не фитиль. */
  defer?: boolean;
}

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
  /** Остаток фитиля свечи поверх блокера: число, а не ещё один спрайт блокера. */
  private candleBadges = new Map<number, Phaser.GameObjects.Text>();
  /** Кадр → идентификатор фишки: по нему проигрываются fall/spawn без поиска по полю. */
  private at = new Map<number, number>();
  /** Счётчик очереди появления новых фишек: «колонка:граница отсека» → порядок вылета. */
  private spawnOrder = new Map<string, number>();
  /** Пауза, уже розданная в текущем витке каскада: дальше события идут пачкой. */
  private phaseWait = 0;
  private selection: Pos | null = null;
  private selSprite: Phaser.GameObjects.Image | null = null;
  /** Фишка, ведома за пальцем: свап должен начинаться из видимого перетаскивания. */
  private dragSprite: Phaser.GameObjects.Image | null = null;
  private dragBase = 0;
  private dragHome: { x: number; y: number } | null = null;
  /** Сосед, которого раздвигают: чуть едет навстречу, показывая обмен заранее. */
  private pushSprite: Phaser.GameObjects.Image | null = null;
  private pushBase = 0;
  private pushHome: { x: number; y: number } | null = null;
  private pushKey = -1;
  /** Точка последнего specialFire: фитиль матча расходится от неё волной. */
  private lastBlast: Pos | null = null;
  /** Клетки, уже снятые со спрайтов в текущем проигрывании хода: второй раз эффект не идёт. */
  private clearedThisMove = new Set<number>();
  /** Индексы клеток, которые уже сыпали эффект в этом ходу (в т.ч. ставшие пустыми). */
  private burstCells = new Set<number>();
  private hints: Phaser.GameObjects.Image[] = [];
  /** Действия игрока в забеге: ими же воспроизводится поле при возобновлении. */
  private inputs: RunInput[] = [];
  private ftuePair: [Pos, Pos] | null = null;
  private runSeed = Number.NaN;
  private runPre?: SpecialKind[];
  private idle: Phaser.Time.TimerEvent | null = null;
  private dragFrom: Pos | null = null;
  private dragStart: Point | null = null;
  private pending: BoosterKind | null = null;
  private pendingSecond: Pos | null = null;
  private busy = false;
  private ended = false;
  /** Часы уровня «на время»: накопитель тика и момент последнего показа HUD. */
  private clockAcc = 0;
  private clockEmitAt = 0;
  /** Ускорение текущего витка каскада: влёта из коридора считает длительность по нему же. */
  private tempo = 1;
  /**
   * Момент (мс часов твинов), к которому колонка долетит: ждать следующий виток
   * нужно только своей колонке, иначе поле в 9 столбцов стоит полсекунды на
   * каждом каскаде.
   */
  private colSettle = new Map<number, number>();
  /**
   * Момент (мс часов твинов), к которому колонка ДОГОРЕЛА: все лопнувшие спрайты
   * в ней исчезли (VANISH_MS), а не просто долетели. Падение и влёт в колонку
   * стартуют не раньше этого срока — иначе приземлившаяся фишка накрывает ещё
   * играющееся исчезновение соседа, и матч читается как взрыв «под фишками».
   */
  private colBurnt = new Map<number, number>();
  private cb: GameData = { level: null as unknown as LevelDef };

  /**
   * Скидки событий в счётчик заданий: run.events вычищается перед каждым ходом,
   * поэтому накапливаем здесь, пока replay ещё видит полный список.
   */
  private qstats: RunStats = emptyRunStats();

  init(data: GameData): void {
    this.cb = data;
  }

  create(): void {
    const level = this.cb.level;
    if (!level) {
      this.scene.stop();
      return;
    }
    // Флапбуки взрывов живут в менеджере анимаций этой сцены (BootScene к этому
    // моменту уже выгружена), текстуры — общие, пересоздание игры дешёвое.
    buildFxAnims(this);
    // Сцену Phaser переиспользует: restart() не перезапускает инициализаторы
    // полей, поэтому состояние прошлого забега (замок ввода, очередь влёта,
    // картирование клеток) сбрасываем явно — иначе после победы поле встаёт.
    this.resetRunState();
    const resume = this.cb.resume;
    this.runSeed = resume?.seed ?? this.cb.seed ?? Number.NaN;
    this.runPre = resume ? resume.pre : this.cb.pre;
    this.run = createRun(level, { pre: this.runPre, seed: Number.isFinite(this.runSeed) ? this.runSeed : undefined });
    if (resume) this.replayInputs(resume.inputs);
    const cols = level.cols;
    const rows = level.rows;
    this.measure();
    this.drawPlate();
    this.drawCells(cols, rows);
    this.syncBoard(false);

    this.input.on("pointerdown", this.onDown, this);
    this.input.on("pointermove", this.onMove, this);
    this.input.on("pointerup", this.onUp, this);
    this.input.on("pointerupoutside", this.onUp, this);
    this.scale.on(Phaser.Scale.Events.RESIZE, this.onResize, this);
    this.events.once("shutdown", () => this.teardown());
    if (this.cb.ftue) this.ftuePair = hint(this.run);
    this.armIdle();
    this.emitHud();
    if (level.timeSec !== undefined) {
      this.time.addEvent({ delay: CLOCK_TICK_MS, loop: true, callback: this.tickClock, callbackScope: this });
    }
  }

  /**
   * Тик часов уровня «на время». Пока играет анимация (busy), время стоит:
   * каскад не должен «съедать» секунды забега. Когда время вышло — финал,
   * тот же путь, что и у поражения от ходов.
   */
  private tickClock(): void {
    if (this.ended || this.busy || this.run.status !== "playing") return;
    tickTime(this.run, CLOCK_TICK_MS);
    this.clockAcc += CLOCK_TICK_MS;
    if (this.run.status !== "playing") {
      this.emitHud();
      this.finishRun();
      return;
    }
    if (this.clockAcc - this.clockEmitAt >= 1000) {
      this.clockEmitAt = this.clockAcc;
      this.emitHud();
    }
  }

  /**
   * Поле во весь контейнер: на телефоне это портрет 9:16 без чёрных полос, на
   * десктопе — узкая колонка. Клетка считается из более узкого измерения, поэтому
   * сетка не вылезает за экран ни при каком соотношении сторон.
   */
  private measure(): void {
    const cols = this.run.board.cols;
    const rows = this.run.board.rows;
    const lay = computeLayout(rows, cols, Math.floor(this.scale.width), Math.floor(this.scale.height), PAD);
    this.w = lay.w;
    this.h = lay.h;
    this.cell = lay.cell;
    this.originX = lay.originX;
    this.originY = lay.originY;
    this.cameras.main.setSize(this.w, this.h);
  }

  private onResize = (): void => {
    if (!this.run) return;
    const cols = this.run.board.cols;
    const rows = this.run.board.rows;
    this.dragFrom = null;
    this.dragStart = null;
    this.resetDrag(false);
    this.measure();
    this.placePlate();
    this.placeCells(cols, rows);
    this.clearSelection();
    this.syncBoard(false);
  };

  private resetRunState(): void {
    this.qstats = emptyRunStats();
    this.inputs = [];
    this.ftuePair = null;
    this.busy = false;
    this.ended = false;
    this.clockAcc = 0;
    this.clockEmitAt = 0;
    this.selection = null;
    this.dragFrom = null;
    this.dragStart = null;
    this.dragSprite = null;
    this.dragBase = 0;
    this.dragHome = null;
    this.pushSprite = null;
    this.pushBase = 0;
    this.pushHome = null;
    this.pushKey = -1;
    this.lastBlast = null;
    this.pending = null;
    this.pendingSecond = null;
    this.phaseWait = 0;
    this.tempo = 1;
    this.colSettle.clear();
    this.hints = [];
    this.cellSprites = [];
    this.selSprite = null;
    this.idle = null;
    this.teardown();
  }

  private teardown(): void {
    this.scale.off(Phaser.Scale.Events.RESIZE, this.onResize, this);
    this.tiles.clear();
    this.glows.clear();
    this.blockers.clear();
    this.marks.clear();
    this.candleBadges.clear();
    this.at.clear();
    this.spawnOrder.clear();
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
   * это небо страницы, а не чёрная полоса. Синяя подложка с золотой рамкой
   * держит контраст фишек на ярком фоне в стиле Royal Match.
   */
  private drawPlate(): void {
    this.plate = this.add
      .rectangle(0, 0, 0, 0, 0x1d4a75)
      .setStrokeStyle(6, 0xffd94a, 0.9)
      .setAlpha(0.92)
      .setDepth(-10)
      .setRounded(18);
    this.placePlate();
  }

  private placePlate(): void {
    const cols = this.run.board.cols;
    const rows = this.run.board.rows;
    const w = cols * this.cell + PAD * 2;
    const cx = this.originX + (cols * this.cell) / 2;
    const top = this.originY - PAD;
    const bottom = this.originY + rows * this.cell + PAD;
    this.plate.setPosition(cx, (top + bottom) / 2).setSize(w, bottom - top);
  }

  /** Верхняя кромка доски (внутренний край рамки). Используется замерами в tools/. */
  plateTop(): number {
    return this.originY - PAD + FRAME_IN;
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
    // Предмет стоит в клетке вместо фишки: у него своя картинка, а не кадр атласа.
    if (cell.item) return ITEMS[cell.item.kind].texture;
    if (cell.kind) return TILES[cell.kind as TileKind]?.texture ?? null;
    return null;
  }

  private blockerFrame(cell: Cell): string {
    const blocker = cell.blocker!;
    // Замок трескается: второй слой — целая пластина, последний — надломленная.
    if (blocker.kind === "lock") return blocker.layers > 1 ? "bl_lock" : "bl_lock_cracked";
    // У свечи последний кадр — подгоревший огарок: по нему видно, что тик близок.
    if (blocker.kind === "candle") return (blocker.timer ?? 99) <= 2 ? "bl_candle_low" : "bl_candle";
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
            // Цель твина — масштаб относительно клетки: абсолютные 0.9/0.98
            // рисовали бы фишку в ~1.7 раза крупнее сетки (фрейм 128px, клетка 60–80px).
            const target = (this.cell * this.cellScale(cell)) / sprite.width;
            sprite.setScale(target * 0.4).setAlpha(0);
            this.tweens.add({ targets: sprite, alpha: 1, scale: target, duration: 180, ease: "Back.easeOut" });
          }
        }
        const { x, y } = this.center(pos);
        sprite.setTexture(...this.tex(frame));
        sprite.setDisplaySize(this.cell * this.cellScale(cell), this.cell * this.cellScale(cell));
        // Летящую фишку на место не ставим: teleport посреди твина и есть
        // «фишки наехали» — спрайт мгновенно оказывается там, где сосед ещё не
        // освободился. Доведёт твин, а финальная сверка после хода поправит остальное.
        if ((sprite.x !== x || sprite.y !== y) && !this.animating(sprite)) sprite.setPosition(x, y);
        this.syncGlow(cell, x, y);
      } else {
        this.dropGlow(cell.id);
      }
      this.syncBlocker(cell, pos, i);
      this.syncMark(cell, pos, i);
    }
    this.syncCandles();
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
        this.candleBadges.get(i)?.destroy();
        this.candleBadges.delete(i);
      }
    }
    for (const [i, sprite] of [...this.marks]) {
      if (!this.hasMarkAt(i)) {
        sprite.destroy();
        this.marks.delete(i);
      }
    }
  }

  /**
   * Перерисовать одной клетке: текстура спецфишки, трещина блокера, метка.
   * Полная сверка ради одной плитки запрещена — она пересобирает `at` по уже
   * финальному board и ставит спокойные спрайты в клетки, куда каскад ещё летит:
   * две фишки в одной клетке посреди большого матча были отсюда.
   */
  private refreshCell(pos: Pos): void {
    const i = this.keyOf(pos);
    const cell = this.run.board.cells[i];
    if (!cell) return;
    const { x, y } = this.center(pos);
    const frame = this.frameFor(cell);
    const id = this.at.get(i);
    const sprite = id === undefined ? undefined : this.tiles.get(id);
    if (frame && !sprite) {
      // Клетка на board есть, а спрайта нет: старый id стёрт чисткой, а клетку
      // пересоздали. Показываем правду board на месте — иначе спецфишка жила бы
      // невидимой до финальной сверки после хода.
      this.claim(i, cell.id);
      const fresh = this.add.image(x, y, ...this.tex(frame)).setDepth(10);
      this.tiles.set(cell.id, fresh);
      const size = this.cell * this.cellScale(cell);
      fresh.setDisplaySize(size * 0.5, size * 0.5).setAlpha(0);
      this.tweens.add({ targets: fresh, alpha: 1, displayWidth: size, displayHeight: size, duration: 160, ease: "Back.easeOut" });
      this.syncGlow(cell, x, y);
    }
    if (frame && sprite) {
      sprite.setTexture(...this.tex(frame));
      const s = this.cell * this.cellScale(cell);
      sprite.setDisplaySize(s, s);
      this.syncGlow(cell, x, y);
    }
    this.syncBlocker(cell, pos, i);
    this.syncMark(cell, pos, i);
    this.syncCandle(cell, i);
  }

  /**
   * Рождающаяся спецфишка: картинка и размер — из события, спрайт — по id клетки.
   * Спрайта может не быть вовсе: движок дописал фишку в пустую клетку якоря, либо
   * её стёрла предыдущая чистка. Тогда рисуем её на месте события и занимаем
   * клетку, иначе спецфишка жила бы невидимой до сверки после хода.
   */
  private showSpecial(e: Extract<GameEvent, { t: "specialCreated" }>): Phaser.GameObjects.Image | undefined {
    const frame = SPECIAL_TEXTURES[e.special];
    const size = this.cell * SPECIAL_SCALE;
    const { x, y } = this.center(e.pos);
    let sprite = this.tiles.get(e.id);
    if (!sprite) {
      sprite = this.add.image(x, y, ...this.tex(frame)).setDepth(10);
      this.tiles.set(e.id, sprite);
      this.claim(this.keyOf(e.pos), e.id);
    } else {
      sprite.setTexture(...this.tex(frame));
    }
    sprite.setDisplaySize(size, size);
    this.syncGlow({ id: e.id, kind: e.kind, special: e.special, blocker: null, immutable: false, item: null }, x, y);
    return sprite;
  }

  private cellScale(cell: Cell): number {
    // Спецфишки в жанре чуть крупнее обычной фишки — их видно в шуме каскада.
    return cell.special ? SPECIAL_SCALE : TILE_SCALE;
  }

  private animating(sprite: Phaser.GameObjects.Image): boolean {
    return this.tweens.getTweensOf(sprite).length > 0;
  }

  /**
   * Занять клетку за фишкой. Если в картировании под индексом ещё сидит другая
   * фишка, её спрайт — сирота: движок переставил board, а событие отработало по
   * устаревшему индексу и никто его не убрал. Такой дубль и остаётся навсегда
   * ровно под новой фишкой — «фишки наехали друг на друга» на большом матче.
   */
  private claim(i: number, id: number): void {
    const stale = this.at.get(i);
    this.at.set(i, id);
    if (stale === undefined || stale === id) return;
    const sprite = this.tiles.get(stale);
    this.tiles.delete(stale);
    this.dropGlow(stale);
    if (!sprite) return;
    this.tweens.add({
      targets: sprite,
      alpha: 0,
      scale: sprite.scale * 0.7,
      duration: 120,
      onComplete: () => sprite.destroy(),
    });
  }

  /** Снять все записи фишки кроме одной: id не может занимать две клетки. */
  private release(id: number, keep: number): void {
    for (const [i, mapped] of [...this.at]) {
      if (mapped === id && i !== keep) this.at.delete(i);
    }
  }

  private hasBlockerAt(i: number): boolean {
    const cell = this.run.board.cells[i];
    return !!cell?.blocker;
  }

  private hasMarkAt(i: number): boolean {
    const cell = this.run.board.cells[i];
    return isDeliveryItem(cell) || !!cell?.immutable;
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
    // Свеча в листе — узкая высокая фигура с пустыми полями по бокам, поэтому
    // берёт клетку с запасом: иначе рядом с камнем она выглядит мелкой свечкой.
    const kind = cell.blocker.kind;
    const s = kind === "slime" || kind === "ice" ? 1.02 : kind === "candle" ? 1.1 : 0.96;
    sprite.setDisplaySize(this.cell * s, this.cell * s).setPosition(x, y);
    sprite.setAlpha(cell.blocker.kind === "slime" ? 0.92 : 1);
  }

  /**
   * Число фитиля на свече: блок — в углу клетки, чтобы число читалось поверх
   * любого фона. Значок привязан к клетке, а не к фишке: под свечей её нет.
   */
  private syncCandles(): void {
    const board = this.run.board;
    for (let i = 0; i < board.cells.length; i++) {
      const cell = board.cells[i];
      if (cell) this.syncCandle(cell, i);
      else this.dropCandle(i);
    }
  }

  private syncCandle(cell: Cell, i: number): void {
    const candle = cell.blocker?.kind === "candle" ? cell.blocker : null;
    const timer = candle?.timer;
    if (!candle || timer === undefined) {
      this.dropCandle(i);
      return;
    }
    const { x, y } = this.center({ r: Math.floor(i / this.run.board.cols), c: i % this.run.board.cols });
    const text = String(Math.max(0, timer));
    let badge = this.candleBadges.get(i);
    if (!badge) {
      badge = this.add
        .text(0, 0, text, {
          fontFamily: "Verdana, sans-serif",
          fontSize: `${Math.round(this.cell * 0.34)}px`,
          fontStyle: "bold",
          color: "#fff6d6",
          stroke: "#0d0a1a",
          strokeThickness: 4,
          backgroundColor: "#1b1230d9",
          padding: { x: 4, y: 1 },
        })
        .setOrigin(0.5)
        .setDepth(16);
      this.candleBadges.set(i, badge);
    }
    if (badge.text !== text) badge.setText(text);
    badge.setPosition(x + this.cell * 0.28, y + this.cell * 0.3);
    badge.setScale(Math.max(0.72, this.cell / 64));
    badge.setColor(timer <= 2 ? "#ff6a6a" : "#fff6d6");
  }

  private dropCandle(i: number): void {
    const badge = this.candleBadges.get(i);
    if (!badge) return;
    this.tweens.killTweensOf(badge);
    badge.destroy();
    this.candleBadges.delete(i);
  }

  private syncMark(cell: Cell, pos: Pos, i: number): void {
    const existing = this.marks.get(i);
    const gold = isDeliveryItem(cell);
    if (!gold && !cell.immutable) {
      existing?.destroy();
      this.marks.delete(i);
      return;
    }
    const { x, y } = this.center(pos);
    const tint = gold ? 0xffe9a8 : 0x8f7bb5;
    if (!existing) {
      const ringSprite = this.add.image(x, y, FX.ring).setDepth(8).setTint(tint);
      ringSprite.setDisplaySize(this.cell * 1.05, this.cell * 1.05);
      this.tweens.add({ targets: ringSprite, alpha: 0.35, duration: 700, yoyo: true, repeat: -1 });
      this.marks.set(i, ringSprite);
      return;
    }
    existing.setPosition(x, y).setTint(tint);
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
      this.dragFrom = null;
      this.dragStart = null;
      this.clearSelection();
      this.resetDrag();
      return;
    }
    this.armIdle();
    if (this.pending) {
      void this.fireBooster(this.pending, pos);
      return;
    }
    this.dragFrom = pos;
    this.dragStart = { x: pointer.x, y: pointer.y };
    if (this.selection && this.isAdjacent(this.selection, pos)) {
      this.resetDrag(false);
      void this.attemptSwap(this.selection, pos);
      this.clearSelection();
      this.dragFrom = null;
      this.dragStart = null;
      return;
    }
    if (!isSwappable(this.run.board.cells[this.keyOf(pos)])) {
      // Лёд, замок и пузырь держат фишку: отвечаем на первом касании, а не после
      // тычка в соседа — иначе выглядит, что своп просто не сработал.
      this.dragFrom = null;
      this.dragStart = null;
      this.clearSelection();
      this.wobble(pos);
      return;
    }
    this.select(pos);
  }

  /**
   * Перетаскивание за пальцем в духе Royal Match: фишка приподнимается и едет
   * к соседу, сосед чуть раздвигается навстречу — «какую фишку я двигу» видно
   * в момент движения, а не после отпускания. Пересечение половины клетки
   * commitит свап сразу, без ожидания pointerup.
   */
  private onMove = (pointer: Phaser.Input.Pointer): void => {
    if (this.busy || this.ended || this.pending || !this.dragFrom || !this.dragStart || !pointer.isDown) return;
    const from = this.dragFrom;
    const c = this.center(from);
    const dx = pointer.x - this.dragStart.x;
    const dy = pointer.y - this.dragStart.y;
    const horiz = Math.abs(dx) >= Math.abs(dy);
    const raw = horiz ? dx : dy;
    const off = Math.min(Math.abs(raw), this.cell);
    const dir = Math.sign(raw);
    if (off < 1) {
      if (this.dragSprite) this.resetDrag();
      return;
    }
    const sprite = this.spriteAt(from);
    if (!sprite) {
      this.dragFrom = null;
      this.dragStart = null;
      return;
    }
    const to: Pos = { r: horiz ? from.r : from.r + dir, c: horiz ? from.c + dir : from.c };
    const inside = to.r >= 0 && to.c >= 0 && to.r < this.run.board.rows && to.c < this.run.board.cols;
    if (inside && off >= this.cell * 0.55) {
      this.dragFrom = null;
      this.dragStart = null;
      this.clearSelection();
      this.resetDrag(false);
      void this.attemptSwap(from, to);
      return;
    }
    if (this.dragSprite !== sprite) {
      this.resetDrag(false);
      this.tweens.killTweensOf(sprite);
      this.dragSprite = sprite;
      this.dragBase = sprite.displayWidth;
      this.dragHome = c;
      sprite.setDepth(17);
    }
    const k = Math.min(off, this.cell * 0.5);
    const shift = dir * k;
    sprite.setPosition(c.x + (horiz ? shift : 0), c.y + (horiz ? 0 : shift));
    const key = inside ? this.keyOf(to) : -1;
    if (this.pushKey !== key) {
      this.releasePush();
      const nb = key >= 0 ? this.spriteAt(to) : undefined;
      if (nb && nb !== sprite) {
        this.tweens.killTweensOf(nb);
        this.pushSprite = nb;
        this.pushBase = nb.displayWidth;
        this.pushHome = this.center(to);
        this.pushKey = key;
        nb.setDepth(15);
      }
    }
    if (this.pushSprite && this.pushHome) {
      this.pushSprite.setPosition(this.pushHome.x + (horiz ? shift * 0.35 : 0), this.pushHome.y + (horiz ? 0 : shift * 0.35));
    }
  };

  /** Снять «ведомую» фишку и раздвигаемого соседа. home=false — оставить где есть. */
  private resetDrag(home = true): void {
    const pairs: [Phaser.GameObjects.Image | null, number, { x: number; y: number } | null][] = [
      [this.dragSprite, this.dragBase, this.dragHome],
      [this.pushSprite, this.pushBase, this.pushHome],
    ];
    this.dragSprite = null;
    this.dragBase = 0;
    this.dragHome = null;
    this.pushSprite = null;
    this.pushBase = 0;
    this.pushHome = null;
    this.pushKey = -1;
    for (const [sprite, base, homePos] of pairs) {
      if (!sprite || !sprite.active) continue;
      this.tweens.killTweensOf(sprite);
      sprite.setDepth(10);
      if (home && homePos) {
        this.tweens.add({ targets: sprite, x: homePos.x, y: homePos.y, displayWidth: base, displayHeight: base, duration: 180, ease: "Sine.easeOut" });
      } else {
        sprite.setDisplaySize(base, base);
      }
    }
  }

  /** Сосед отпустил роль «раздвигаемого»: вернуть ему вид поля сразу. */
  private releasePush(): void {
    const n = this.pushSprite;
    this.pushSprite = null;
    this.pushKey = -1;
    if (!n || !n.active) return;
    this.tweens.killTweensOf(n);
    n.setDepth(10);
    if (this.pushHome) this.tweens.add({ targets: n, x: this.pushHome.x, y: this.pushHome.y, duration: 120, ease: "Sine.easeOut" });
  }

  private onUp(pointer: Phaser.Input.Pointer): void {
    if (this.busy || this.ended || !this.dragFrom || !this.dragStart) return;
    const from = this.dragFrom;
    const start = this.dragStart;
    this.dragFrom = null;
    this.dragStart = null;
    const dx = pointer.x - start.x;
    const dy = pointer.y - start.y;
    if (Math.abs(dx) < this.cell * 0.42 && Math.abs(dy) < this.cell * 0.42) {
      this.resetDrag();
      return;
    }
    const to: Pos =
      Math.abs(dx) > Math.abs(dy)
        ? { r: from.r, c: from.c + (dx > 0 ? 1 : -1) }
        : { r: from.r + (dy > 0 ? 1 : -1), c: from.c };
    if (to.r < 0 || to.c < 0 || to.r >= this.run.board.rows || to.c >= this.run.board.cols) {
      this.resetDrag();
      return;
    }
    this.clearSelection();
    this.resetDrag(false);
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

  /** Бездействия хватит на подсказку: 7 секунд — и поле само показывает ход. На обучении — сразу. */
  private armIdle(): void {
    this.clearHints();
    this.idle?.remove();
    this.idle = this.time.delayedCall(this.ftuePair ? 400 : 7000, () => this.showHint());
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
      this.inputs.push({ t: "booster", kind, pos, second });
      this.cb.onBooster?.(kind);
      await this.replay(this.run.events);
    } else {
      this.busy = false;
      this.pop(pos, 0xff5fa2);
      return;
    }
    const finale = this.runFinale();
    if (finale) await finale;
    this.busy = false;
    this.afterMove();
  }

  private async attemptSwap(a: Pos, b: Pos): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.clearHints();
    this.run.events.length = 0;
    const matched = swap(this.run, a, b);
    this.inputs.push({ t: "swap", a, b });
    await this.replay(this.run.events);
    if (this.ftuePair && matched) {
      this.ftuePair = null;
      try {
        localStorage.setItem(FTUE_KEY, "1");
      } catch {
        /* приватный режим: обучение просто повторится */
      }
      banner(this, "Отлично!", 0x46d6a8);
    }
    const finale = this.runFinale();
    if (finale) await finale;
    this.busy = false;
    this.afterMove();
  }

  private afterMove(): void {
    this.syncBoard();
    this.emitHud();
    this.armIdle();
    if (this.run.status !== "playing" && !this.ended) this.finishRun();
  }

  /**
   * Финальный залп победы: остаток ходов (или каждые три остаточные секунды на
   * уровнях «на время») превращается в случайные спецфишки и цепной взрыв.
   * Сыграется до листа итога, пока поле ещё занято, — очки доначисляются до onFinish.
   * Без залпа promise не создаётся: свайп-тесты дожимают цепочку одного микротика.
   */
  private runFinale(): Promise<void> | null {
    const fired = finaleBlast(this.run);
    if (!fired) return null;
    return this.finaleFx(fired);
  }

  private async finaleFx(fired: number): Promise<void> {
    banner(this, `Финальный залп ×${fired}!`, 0xffc837);
    await this.delay(240);
    await this.replay(this.run.events);
    this.run.events.length = 0;
  }

  /** Финал забега: короткая пауза на отскок поля и только потом лист итога. */
  private finishRun(): void {
    this.ended = true;
    this.time.delayedCall(420, () =>
      this.cb.onFinish?.({
        won: this.run.status === "won",
        stars: this.run.stars,
        score: this.run.score,
        cascade: this.run.cascade,
        movesLeft: this.run.movesLeft,
        reason: this.run.lostBy,
        stats: this.qstats,
      }),
    );
  }

  private emitHud(): void {
    this.cb.onHud?.({
      movesLeft: this.run.movesLeft,
      timeLeftMs: this.run.timeLeftMs,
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

  /** Часы твинов: Phaser крутит их от реального времени, таймеры — от своих. */
  private tweenClock(): number {
    return this.tweens.time * 1000;
  }

  /** Записать, когда долетит назначенное движение в своей колонке. */
  private trackFlight(col: number, ms: number): void {
    const until = this.tweenClock() + ms;
    this.colSettle.set(col, Math.max(this.colSettle.get(col) ?? 0, until));
  }

  /** Сколько ещё идти фишке в этой колонке: чужие столбцы ждать не обязаны. */
  private waitCol(col: number): number {
    return Math.max(0, (this.colSettle.get(col) ?? 0) - this.tweenClock());
  }

  /** Сколько ещё догорать исчезновениям в колонке: падение ждёт и их тоже. */
  private waitBurnt(col: number): number {
    return Math.max(0, (this.colBurnt.get(col) ?? 0) - this.tweenClock());
  }

  /**
   * Пауза внутри витка каскада: первая задержка получает всё, что осталось от
   * бюджета витка, остальные — ноль и анимируются вместе с ней.
   */
  private beat(ms: number): Promise<void> {
    const wait = Math.max(0, Math.min(ms, PHASE_WAIT - this.phaseWait));
    this.phaseWait += wait;
    return this.delay(wait);
  }

  /**
   * События идут в причинном порядке движка: сначала свершение, потом падение.
   * Каждый такт каскада слегка ускоряется — иначе пятый каскад выглядит тормозом.
   */
  private tallyStats(events: GameEvent[]): void {
    const s = this.qstats;
    for (const e of events) {
      switch (e.t) {
        case "clear":
          for (const c of e.cells) if (c.kind) s.collected[c.kind] = (s.collected[c.kind] ?? 0) + 1;
          s.bestCascade = Math.max(s.bestCascade, e.cascade);
          break;
        case "blocker":
          if (e.destroyed) s.blockers += 1;
          break;
        case "specialFire":
          s.specials += 1;
          break;
        case "booster":
          s.boosters += 1;
          break;
        case "win":
          s.won = true;
          break;
      }
    }
  }

  private async replay(events: GameEvent[]): Promise<void> {
    this.tallyStats(events);
    let pendingScore = 0;
    let scorePos: Pos | null = null;
    const popScore = (delta: number, at: Pos): void => {
      pendingScore += delta;
      scorePos = at;
      if (pendingScore >= 400 && scorePos) {
        scorePopup(this, ...this.xy(scorePos), `+${pendingScore}`);
        pendingScore = 0;
      }
    };
    this.spawnOrder.clear();
    this.phaseWait = 0;
    this.colSettle.clear();
    this.colBurnt.clear();
    this.clearedThisMove.clear();
    this.burstCells.clear();
    let i = 0;
    let wave = 0;
    while (i < events.length) {
      const e = events[i];
      if (e.t === "clear" || e.t === "specialFire") wave = e.cascade;
      else if (e.t === "combo") wave = e.level;
      const tempo = Math.max(0.85, 1 - wave * 0.03);
      this.tempo = tempo;
      if (e.t === "clear" || e.t === "blocker" || e.t === "item") {
        // Движок снимает фишки по одной, а читаться виток должен фитилём:
        // совпадение за совпаданием, клетки внутри совпадения — сверху вниз и
        // слева направо, с шагом в пару кадров. Одновременный залп не давал
        // понять, где что взорвалось; бесконечный фитиль тормозил бы каскад,
        // поэтому хвост длиннее FUSE_CAP сжимается пропорционально — порядок
        // очереди при этом сохраняется.
        const groups: FuseGroup[] = [];
        const cols = new Set<number>();
        while (i < events.length) {
          const g = events[i];
          if (g.t === "clear") {
            const first = g.cells[0];
            for (const c of g.cells) cols.add(c.pos.c);
            groups.push({
              isClear: true,
              entries: g.cells.map((c) => ({
                pos: c.pos,
                fire: (ms: number) => this.clearSprite(c.pos, c.kind, g.cascade, ms),
              })),
              delta: 0,
              cascade: g.cascade,
              color: first.kind ? TILES[first.kind].glow : 0xffe9a8,
            });
          } else if (g.t === "blocker") {
            cols.add(g.pos.c);
            groups.push({
              entries: [{ pos: g.pos, fire: (ms: number) => this.blockerFx(g, ms) }],
              delta: 0,
              cascade: 0,
              color: 0xffe9a8,
            });
          } else if (g.t === "item") {
            // Статичный предмет бьётся как блокер: слой — тряска, сбор — вспышка.
            cols.add(g.pos.c);
            groups.push({
              entries: [{ pos: g.pos, fire: (ms: number) => this.itemFx(g, ms) }],
              delta: 0,
              cascade: 0,
              color: 0xffe9a8,
            });
          } else if (g.t === "score") {
            const grp = groups[groups.length - 1];
            if (grp) grp.delta += g.delta;
            else popScore(g.delta, g.at);
          } else {
            break;
          }
          i++;
        }
        // Чистка самой спецфишки идёт прямо перед её specialFire: забираем её
        // у фитиля — фишка должна дожить до собственного «заряда», иначе
        // взрыв проигрывается на пустой клетке и непонятно, что рвануло.
        const nxt = events[i];
        if (nxt && nxt.t === "specialFire") {
          const last = groups[groups.length - 1];
          const en = last?.entries[0];
          if (last?.isClear && last.entries.length === 1 && en && en.pos.r === nxt.pos.r && en.pos.c === nxt.pos.c) {
            last.defer = true;
          }
        }
        // Виток начинается, только когда его колонки долетели: иначе волна
        // чисток срывает фишки с поля посреди полёта.
        let settle = 0;
        for (const c of cols) settle = Math.max(settle, this.waitCol(c));
        if (settle > 20) await this.delay(settle);
        // Волна после взрыва разбегается от эпицентра, а не по сетке:
        // порядок «сверху вниз» прятал, откуда пошёл залп.
        const blastPos = this.lastBlast;
        this.lastBlast = null;
        const dist = blastPos ? (p: Pos) => Math.abs(p.r - blastPos.r) + Math.abs(p.c - blastPos.c) : null;
        let t = 0;
        const starts: number[] = [];
        let rawLast = 0;
        for (const grp of groups) {
          grp.entries.sort(
            dist
              ? (a, b) => dist(a.pos) - dist(b.pos) || a.pos.r - b.pos.r || a.pos.c - b.pos.c
              : (a, b) => a.pos.r - b.pos.r || a.pos.c - b.pos.c,
          );
          starts.push(t);
          rawLast = t + (grp.entries.length - 1) * FUSE_STEP;
          t += Math.max(FUSE_GAP, grp.entries.length * FUSE_STEP);
        }
        const span = rawLast + FUSE_STEP;
        const scale = span > FUSE_CAP ? FUSE_CAP / span : 1;
        const colTail = new Map<number, number>();
        groups.forEach((grp, gi) => {
          const start = Math.round(starts[gi] * scale);
          grp.entries.forEach((en, k) => {
            const at = start + Math.round(k * FUSE_STEP * scale);
            // Хвост считается по колонке, а не по всему залпу: столбец, которого
            // каскад не коснулся, не обязан ждать соседний — в эталоне падения
            // идут паровозом по своей колонке, а не общим пакетом.
            colTail.set(en.pos.c, Math.max(colTail.get(en.pos.c) ?? 0, at));
            if (!grp.defer) en.fire(at);
          });
          const [rx, ry] = this.centroid(grp.entries.map((en) => en.pos));
          // Совпадение у края поля утянуло бы счёт за рамку: всплывает внутри доски.
          const px = Math.min(this.originX + this.run.board.cols * this.cell - 34, Math.max(this.originX + 34, rx));
          const { delta, color, cascade } = grp;
          this.time.delayedCall(start, () => {
            sfx.play("pop", cascade);
            if (delta > 0) scorePopup(this, px, ry, `+${delta}`, color);
          });
        });
        const tail = Math.round((span - FUSE_STEP) * scale);
        // Колонки заняты фитилём: следующий виток и проявление карманов ждут
        // хвост вспышек в СВОЕЙ колонке плюс половину догорающего взрыва,
        // иначе падения ложатся на ещё лопающиеся клетки.
        const now = this.tweenClock();
        for (const [c, at] of colTail) {
          const until = now + at + Math.round(VANISH_MS * 0.45);
          this.colSettle.set(c, Math.max(this.colSettle.get(c) ?? 0, until));
          // Догорание урезано до 0,3 × VANISH_MS и подкреплено глубиной: гаснущий
          // спрайт опущен под поле (clearSprite), поэтому приземлившейся фишке
          // не нужно ждать полного исчезновения соседа, чтобы сесть поверх него.
          const burnt = now + at + Math.round(VANISH_MS * 0.3);
          this.colBurnt.set(c, Math.max(this.colBurnt.get(c) ?? 0, burnt));
        }
        this.phaseWait += tail;
        // Шаг после залпа — свой, не FX_SLOW: это ритм диспетчера, а не
        // длительность эффекта. Пока колонки сами считают, когда им сесть
        // (colSettle/colBurnt по колонкам), длинная общая пауза только делала
        // каскад пакетом: 450…1050 мс неподвижного поля на замеренном ходе.
        await this.beat(60 * tempo);
        continue;
      }
      switch (e.t) {
        case "swap":
          await this.animateSwap(e.a, e.b, 180);
          break;
        case "swapBack":
          await this.animateSwap(e.b, e.a, 210);
          break;
        case "invalidSwap":
          this.wobble(e.a);
          await this.delay(140);
          break;
        case "specialCreated": {
          // Спецфишку рисуем по данным события, а не по полю: board к этому
          // моменту уже финальный, якорь мог уехать каскадом вниз, и refreshCell
          // ставил на его клетку обычную фишку — сначала показывалась рандомная
          // плитка, а спецфишка проявлялась только финальной сверкой.
          const sp = this.showSpecial(e);
          if (sp) {
            const b = sp.displayWidth;
            this.tweens.killTweensOf(sp);
            sp.setDisplaySize(b * 0.5, b * 0.5);
            this.tweens.add({ targets: sp, displayWidth: b * 1.25, displayHeight: b * 1.25, duration: 130, ease: "Sine.easeOut" });
            this.tweens.add({ targets: sp, displayWidth: b, displayHeight: b, duration: 150, delay: 130, ease: "Back.easeOut" });
          }
          sparkle(this, ...this.xy(e.pos), this.cell * 1.1);
          ring(this, ...this.xy(e.pos), 0xffe9a8, this.cell * 0.8);
          // Пересечение линий (L/T/крест) помечено второй волной того же тона:
          // якорь — единственная клетка, которую правила сохраняют, и рождение
          // спецфишки должно читаться как точка соединения, а не как обычный схиммер.
          const born = e.special === "prism" || e.special === "star" ? 0xffe9a8
            : e.special === "super" ? 0xff5fa2
            : 0x7ad4ff;
          this.time.delayedCall(160, () => ring(this, ...this.xy(e.pos), born, this.cell * 1.5, 400));
          await this.beat(150);
          break;
        }
        case "specialFire":
          this.fireFx(e);
          await this.beat(200 * tempo);
          break;
        case "slimeSpread":
          this.refreshCell(e.pos);
          ring(this, ...this.xy(e.pos), 0xff5fa2, this.cell * 0.7);
          await this.beat(90);
          break;
        case "candleTick":
          // Ход потрачен — фитиль короче. Пульс на значке и тряска flames:
          // игрок должен видеть, какая свеча догорает первой, без чтения чисел.
          this.refreshCell(e.pos);
          {
            const badge = this.candleBadges.get(this.keyOf(e.pos));
            if (badge) {
              const s = badge.scale;
              this.tweens.add({ targets: badge, scale: s * 1.35, duration: 90, yoyo: true });
            }
          }
          if (e.timer <= 2) flash(this, 0xff6a6a, 0.08);
          await this.beat(70);
          break;
        case "shuffle": {
          // Тупик раньше разбирался молча: движок переставлял цвета, а сцена
          // узнавала об этом только финальной сверкой — на хвосте каскада часть
          // фишек меняла цвет без всякой причины. Теперь у перестановки есть
          // событие, баннер и волна по затронутым клеткам.
          banner(this, "Нет ходов — поле перетасовано", 0x7ad4ff);
          flash(this, 0x7ad4ff, 0.2);
          e.cells.forEach((p, n) => {
            this.refreshCell(p);
            const sp = this.spriteAt(p);
            if (!sp) return;
            const s = sp.scale;
            this.tweens.add({ targets: sp, scale: s * 0.35, duration: 150, yoyo: true, delay: Math.min(300, n * 12) });
          });
          await this.delay(340);
          break;
        }
        case "fall": {
          // Ждём догорание в самом цикле, а не задержкой твина: следующий виток
          // каскада диспетчерится только после этого await, и его clearSprite не
          // схватит фишку, которая ещё не начала падать (исчезновение игралось
          // на старой клетке, а отложенный твин потом утаскивал гаснущий спрайт).
          const burn = this.waitBurnt(e.to.c);
          if (burn > 0) await this.delay(burn);
          this.moveSprite(e.from, e.to, e.id, moveMs(e.to.r - e.from.r, tempo));
          break;
        }
        case "spawn": {
          const burn = this.waitBurnt(e.to.c);
          if (burn > 0) await this.delay(burn);
          this.spawnSprite(e.to, e.id, e.kind, e.item);
          break;
        }
        case "delivery": {
          // Предмет ушёл за нижний край: доезжает до кромки поля и гаснет, а не
          // схлопывается на клетке — иначе «вынес» читается как «разбился».
          this.deliveryFx(e);
          await this.beat(180);
          break;
        }
        case "score":
          popScore(e.delta, e.at);
          break;
        case "combo":
          if (e.level >= 2) banner(this, COMBO_TITLES[Math.min(COMBO_TITLES.length - 1, e.level)] ?? "Каскад!", e.level >= 4 ? 0xff5fa2 : 0xffc837);
          if (e.level >= 4) flash(this, 0xffe9a8, 0.22);
          // Виток закрыт, дальше гравитация: бюджет обнуляем, чтобы следующий
          // match снова показал треснувший лёд, а не начался одновременно с ним.
          this.phaseWait = 0;
          // И очередь вылета: счётчик на весь ход поднимал вторую волну на
          // десятки рядов выше поля, и она летела сквозь уже стоящие фишки.
          this.spawnOrder.clear();
          await this.delay(e.level >= 2 ? 110 : 0);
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
          if (this.run.lostBy === "candle") banner(this, "Свеча догорела!", 0xff6a6a);
          this.cameras.main.shake(220, 0.008);
          await this.delay(180);
          break;
      }
      i++;
    }
    if (pendingScore > 0 && scorePos) scorePopup(this, ...this.xy(scorePos), `+${pendingScore}`);
    // Следующий ввод не должен прерывать ещё летящие фишки.
    let rest = 0;
    for (const c of this.colSettle.keys()) rest = Math.max(rest, this.waitCol(c));
    await this.delay(Math.max(60, rest));
    while ([...this.tiles.values()].some((sprite) => sprite.active && this.animating(sprite))) await this.delay(16);
  }

  private xy(pos: Pos): [number, number] {
    const { x, y } = this.center(pos);
    return [x, y];
  }

  /** Центр совпадения: оттуда всплывает его счёт, а не из последней клетки. */
  private centroid(positions: Pos[]): [number, number] {
    let x = 0;
    let y = 0;
    for (const p of positions) {
      const c = this.center(p);
      x += c.x;
      y += c.y;
    }
    return [x / positions.length, y / positions.length];
  }

  private async animateSwap(a: Pos, b: Pos, ms: number): Promise<void> {
    const sa = this.spriteAt(a);
    const sb = this.spriteAt(b);
    if (sa) this.tweens.killTweensOf(sa);
    if (sb) this.tweens.killTweensOf(sb);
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
    // Ведомая пальцем фишка (a — та, с которой начали мазу) идёт НАД второй,
    // как в эталоне: на пересечении траекторий видно, какую клетку тащат.
    // Прежние одинаковые 16/16 давали лотерею по порядку создания спрайтов.
    sa?.setDepth(17);
    sb?.setDepth(13);
    const land = (sprite: Phaser.GameObjects.Image | undefined): void => {
      sprite?.setDepth(10);
    };
    if (sa) jobs.push(this.tweenSwap(sa, pb, this.arcOff(a, b), ms).then(() => land(sa)));
    if (sb) jobs.push(this.tweenSwap(sb, pa, this.arcOff(b, a), ms).then(() => land(sb)));
    await Promise.all(jobs);
  }

  /**
   * При свапе соседние фишки не едут друг через друга: разворачиваются вбок.
   * Амплитуда — из motion.swapArc: на середине пути фишки оказываются на одной
   * линии, и только увод решает, перекроются они или разойдутся.
   */
  private arcOff(from: Pos, to: Pos): Point {
    return swapOffset(this.center(from), this.center(to), swapArc(this.cell));
  }

  private tweenSwap(sprite: Phaser.GameObjects.Image, to: { x: number; y: number }, off: { x: number; y: number }, ms: number): Promise<void> {
    return new Promise((resolve) => {
      const from = { x: sprite.x, y: sprite.y };
      const base = sprite.displayWidth;
      const t = { k: 0 };
      // Массив { value, duration } как значение свойства Phaser 4 не понимает:
      // твин получает duration 1000 и NaN по второй оси — секунда «зависшего»
      // свапа с пропавшей фишкой. Дугу поэтому считаем вручную из синуса.
      this.tweens.add({
        targets: t,
        k: 1,
        duration: ms,
        ease: "Sine.easeInOut",
        onUpdate: () => {
          const p = arcPoint(from, to, off, t.k);
          const size = base * swapScale(t.k);
          sprite.setPosition(p.x, p.y).setDisplaySize(size, size);
        },
        onComplete: () => {
          sprite.setDisplaySize(base, base);
          resolve();
        },
      });
    });
  }

  private tweenTo(sprite: Phaser.GameObjects.Image, to: { x: number; y: number }, ms: number, ease: string): Promise<void> {
    return new Promise((resolve) => {
      this.tweens.add({ targets: sprite, x: to.x, y: to.y, duration: ms, ease, onComplete: () => resolve() });
    });
  }

  private flyIn(sprite: Phaser.GameObjects.Image, to: { x: number; y: number }, ms: number): void {
    sprite.setAlpha(0);
    this.tweens.add({ targets: sprite, alpha: 1, duration: Math.min(130, ms * 0.45), ease: "Sine.easeOut" });
    void this.tweenTo(sprite, to, ms, "Sine.easeInOut");
  }

  private wobble(pos: Pos): void {
    // Пустая клетка под цепями/ящиком фишки не имеет — трясём блокер, иначе на
    // касание нет никакого ответа.
    const sprite = this.spriteAt(pos) ?? this.blockers.get(this.keyOf(pos));
    if (!sprite) return;
    this.tweens.add({ targets: sprite, x: sprite.x + 6, duration: 60, yoyo: true, repeat: 2, ease: "Sine.easeInOut" });
  }

  /**
   * Клетка освобождается в момент события, а лопнувший спрайт доигрывает через
   * `fx` мс: риппл большого матча не должен держать запись в `at`, иначе влёт
   * следующего витка приземляется фишке на голову (3 clash и полный overlap на
   * комбо бомба+ракета 17-го уровня).
   */
  private clearSprite(pos: Pos, kind: TileKind | null, cascade: number, fx = 0): void {
    const i = this.keyOf(pos);
    const id = this.at.get(i);
    // Одна фишка — один взрыв за ход: перекрывающиеся волны (спецфишка внутри
    // матча, детонация в каскаде) не должны гасить спрайт и сыпать эффекты дважды.
    // Без id (клетка уже пуста)/effects нечего дублировать — пропускаем.
    const sprite = id === undefined ? undefined : this.tiles.get(id);
    if (id !== undefined && sprite) {
      const dedupeKey = i * 65536 + id;
      if (this.clearedThisMove.has(dedupeKey)) return;
      this.clearedThisMove.add(dedupeKey);
      this.burstCells.add(i);
    } else if (this.burstCells.has(i)) {
      // Клетка уже сыпала эффект в этом ходу (волна на уже пустой клетке):
      // повторный pop — тот самый «повторный эффект на одной клетке».
      return;
    } else {
      this.burstCells.add(i);
    }
    const [x, y] = this.xy(pos);
    const color = kind ? TILES[kind].glow : 0xffe9a8;
    if (sprite && id !== undefined) {
      this.tiles.delete(id);
      this.at.delete(i);
      this.dropGlow(id);
    }
    const burst = (): void => {
      // Персональный взрыв под вид фишки; без вида (сгоревшая спецфишка,
      // ингредиент) — прежний универсальный pop.
      const boom = (): void => {
        if (kind) burstFor(this, kind, x, y, this.cell);
        else pop(this, x, y, color, this.cell);
      };
      if (sprite) {
        // Гаснущая фишка уходит ПОД поле: в эталоне упавшая плитка садится на
        // ещё растворяющийся кадр, а не висит над ним в ожидании конца анимации.
        // Тем же оправдано и урезанное ожидание догорания в colBurnt (0,4 срока).
        sprite.setDepth(9);
        tileVanish(this, sprite, kind, cascade, boom);
      } else boom();
    };
    if (fx > 0) this.time.delayedCall(fx, burst);
    else burst();
  }

  private moveSprite(from: Pos, to: Pos, id: number, ms: number): void {
    const sprite = this.tiles.get(id);
    const kFrom = this.keyOf(from);
    const kTo = this.keyOf(to);
    this.at.delete(kFrom);
    // Ящик и цепи теперь падают вместе с колонкой, но фишки под ними нет:
    // картирование `at` держит только плитки. Без этой проверки клетка ящика
    // числилась бы за «фишкой» без спрайта, и сверка после хода гасила бы
    // соседнюю плитку как сироту.
    if (sprite) this.claim(kTo, id);
    const target = this.center(to);
    if (sprite) {
      this.trackFlight(to.c, ms);
      const glow = this.glows.get(id);
      const cells = Math.abs(target.y - sprite.y) / this.cell;
      void this.tweenTo(sprite, target, ms, "Sine.easeInOut").then(() => this.settleLand(sprite, cells));
      if (glow) this.tweens.add({ targets: glow, x: target.x, y: target.y, duration: ms, ease: "Sine.easeInOut" });
    }
    // Лёд, замок и пузырь сидят на фишке и уезжают вместе с ней; без переноса
    // спрайт блокера остаётся на старом кадре и после сверки телепортируется.
    this.moveOverlay(this.blockers, kFrom, kTo, target, ms);
    this.moveOverlay(this.marks, kFrom, kTo, target, ms);
  }

  /**
   * Посадка после падения: на длинном пути фишка коротко плющится о клетку.
   * Покадровая разметка эталона даёт после прилёта заметный сплюс ~60 мс и
   * доводку ~110 мс; без них паровоз колонки дочитывается до последней клетки
   * как телепорт. Амплитуда ограничена 0,1: TILE_SCALE оставляет 5 % запаса на
   * сторону, больше — и соседние плитки начинают перекрываться.
   */
  private settleLand(sprite: Phaser.GameObjects.Image, cells: number): void {
    if (!sprite.active || cells < 2) return;
    const w = sprite.displayWidth;
    const h = sprite.displayHeight;
    const k = Math.min(0.1, 0.05 + cells * 0.012);
    this.tweens.add({ targets: sprite, displayWidth: w * (1 + k), displayHeight: h * (1 - k), duration: 60, ease: "Sine.easeOut" });
    this.tweens.add({ targets: sprite, displayWidth: w, displayHeight: h, duration: 110, delay: 60, ease: "Back.easeOut" });
  }

  private moveOverlay(map: Map<number, Phaser.GameObjects.Image>, from: number, to: number, target: { x: number; y: number }, ms: number): void {
    const sprite = map.get(from);
    if (!sprite) return;
    map.delete(from);
    map.get(to)?.destroy();
    map.set(to, sprite);
    this.tweens.add({ targets: sprite, x: target.x, y: target.y, duration: ms, ease: "Sine.easeInOut" });
  }

  /**
   * Строка, из которой выползают новые фишки отсека: ряд над верхней стенкой
   * столбца (твёрдый блокер) или над полем, если стенки нет.
   */
  private spawnShelfRow(r: number, c: number): number {
    const board = this.run.board;
    for (let i = r - 1; i >= 0; i--) {
      if (isSolid(board.cells[i * board.cols + c])) return i;
    }
    return -1;
  }

  /**
   * Новая фишка рисуется по данным события, а не по полю: к моменту
   * проигрывания board уже финальный, и фишка, родившаяся в конце каскада, могла
   * уехать вниз. Тогда refresh/spawn ставил на её клетку чужую текстуру, а цвет
   * «проявлялся» только финальной сверкой — та самая подмена фишек на хвосте
   * каскада.
   */
  private spawnSprite(to: Pos, id: number, kind: TileKind | null, item?: ItemKind): void {
    const frame = item ? ITEMS[item].texture : kind ? TILES[kind]?.texture ?? null : null;
    if (!frame) return;
    const scale = TILE_SCALE;
    // id уже может стоять на поле (пополнение ингредиента помечает существующую
    // фишку): лететь ей некуда — обновляем вид на месте, но старую клетку
    // освобождаем, иначе одна фишка числится в двух.
    const live = this.tiles.get(id);
    if (live) {
      this.release(id, this.keyOf(to));
      live.setTexture(...this.tex(frame));
      live.setDisplaySize(this.cell * scale, this.cell * scale);
      const p = this.center(to);
      live.setPosition(p.x, p.y);
      return;
    }
    this.claim(this.keyOf(to), id);
    // Очередь выезда: n-я новая фишка отсека стартует на n рядов выше верхней
    // клетки отсека, поэтому путь у всех в пачке одинаковый и паровоз едет
    // строем. Раньше стартовая высота считалась от кромки холста накопленным за
    // весь ход счётчиком, и во втором витке каскада фишка стартовала с y ≈ −350,
    // пролетая сквозь уже стоящие в столбце фишки.
    const shelf = this.spawnShelfRow(to.r, to.c);
    const key = to.c + ":" + shelf;
    const n = (this.spawnOrder.get(key) ?? 0) + 1;
    this.spawnOrder.set(key, n);
    const sprite = this.add.image(0, 0, ...this.tex(frame)).setDepth(10);
    this.tiles.set(id, sprite);
    const target = this.cell * scale;
    if (shelf >= 0) {
      // Карман под твёрдым блокером лететь может только сквозь сам блокер, а
      // это выглядит как «ящик едет». Фишки проявляются на своих местах — но
      // только когда прежняя хозяйка клетки действительно её освободила, иначе
      // новая плитка проступает прямо под уезжающей.
      const p = this.center(to);
      // Проступает не раньше, чем колонка долетит: падение из клетки выше идёт
      // ровно через этот ряд, и плитка, проявившаяся под ним, наезжает на
      // летящую фишку (f=0,82 на карманах 21-го уровня под ящиками).
      const fly = this.waitCol(to.c);
      sprite.setDisplaySize(target * 0.5, target * 0.5).setPosition(p.x, p.y).setAlpha(0);
      const appear = pocketAppearMs(n, fly);
      this.tweens.add({ targets: sprite, alpha: 1, scale: target / sprite.width, duration: 170, delay: appear, ease: "Back.easeOut" });
      // Проявление — не полёт: фишка уже стоит на своей клетке, и следующий
      // виток этой колонки ждёт только реальные падения, а не её фейд.
      return;
    }
    sprite.setDisplaySize(target, target);
    // +1 ряд к высоте паровоза: полёт над рамкой читается как падение сверху,
    // а не как появление на клетке. Интервал между тележками остаётся рядовым.
    const startRow = entryRow(shelf + 1, n) - 1;
    const startY = this.originY + startRow * this.cell + this.cell / 2;
    sprite.setPosition(this.originX + to.c * this.cell + this.cell / 2, startY);
    const dur = moveMs(to.r - startRow, this.tempo);
    this.flyIn(sprite, this.center(to), dur);
    this.trackFlight(to.c, dur);
  }

  private fireFx(e: Extract<GameEvent, { t: "specialFire" }>): void {
    const [x, y] = this.xy(e.pos);
    const cols = this.run.board.cols;
    const rows = this.run.board.rows;
    const cell = this.cell;
    // Следующий залп обязан разбегаться волной от этой точки.
    this.lastBlast = e.pos;
    const tone =
      e.special === "bomb" ? 0xff7a3d
      : e.special === "super" ? 0xff5fa2
      : e.special === "prism" || e.special === "star" ? 0xffe9a8
      : 0x7ad4ff;
    // Спецфишку снимаем с карт сами: её чистку фитиль делегировал сюда,
    // а во время «заряда» клетка на board уже пустая — сверка не вернёт.
    const i = this.keyOf(e.pos);
    const id = this.at.get(i);
    const sprite = id === undefined ? undefined : this.tiles.get(id);
    if (sprite && id !== undefined) {
      this.tiles.delete(id);
      this.at.delete(i);
      this.dropGlow(id);
    }
    const chargeMs = Math.round(120 * FX_SLOW);
    if (sprite) charge(this, sprite, chargeMs);
    const fire = (): void => {
      if (sprite) specialVanish(this, sprite, tone, cell);
      if (e.special === "prism" || e.special === "star") {
        // Сначала показать, КАКОЙ цвет стирается: каждая фишка цвета вспыхивает
        // белым по очереди, и только потом начинается взрыв.
        e.affected.forEach((p, i) => {
          const id = this.at.get(this.keyOf(p));
          const sp = id === undefined ? undefined : this.tiles.get(id);
          if (!sp) return;
          this.time.delayedCall(i * 26, () => {
            if (!sp.active) return;
            sp.setTint(0xffffff);
            this.time.delayedCall(150, () => sp.active && sp.clearTint());
          });
        });
      }
      switch (e.special) {
        case "rocketH":
          sfx.play("rocket");
          // Полоса ряда остаётся на мгновение: видно, что сгорел именно ряд,
          // а головы ракет летят к обоим краям — направление читается.
          lineFlash(this, { x: this.originX, y }, { x: this.originX + cols * cell, y }, tone, cell * 0.92);
          beamSweep(this, { x, y }, { x: this.originX, y }, cell * 0.75);
          beamSweep(this, { x, y }, { x: this.originX + cols * cell, y }, cell * 0.75);
          rocketHead(this, { x, y }, { x: this.originX, y }, tone, cell);
          rocketHead(this, { x, y }, { x: this.originX + cols * cell, y }, tone, cell);
          break;
        case "rocketV":
          sfx.play("rocket");
          lineFlash(this, { x, y: this.originY }, { x, y: this.originY + rows * cell }, tone, cell * 0.92);
          beamSweep(this, { x, y }, { x, y: this.originY }, cell * 0.75);
          beamSweep(this, { x, y }, { x, y: this.originY + rows * cell }, cell * 0.75);
          rocketHead(this, { x, y }, { x, y: this.originY }, tone, cell);
          rocketHead(this, { x, y }, { x, y: this.originY + rows * cell }, tone, cell);
          break;
        case "bomb":
          sfx.play("bomb");
          // Квадратная рамка совпадает с footprint 3x3: зона взрыва читается
          // как квадрат, а не как круглый пятно на всю клетку.
          boxZone(this, x, y, cell * 3, tone);
          blast(this, x, y, cell * 1.5, tone);
          break;
        case "super":
          sfx.play("bomb");
          lineFlash(this, { x: this.originX, y }, { x: this.originX + cols * cell, y }, tone, cell * 0.8);
          lineFlash(this, { x, y: this.originY }, { x, y: this.originY + rows * cell }, tone, cell * 0.8);
          beamSweep(this, { x, y }, { x: this.originX, y }, cell * 0.75, tone);
          beamSweep(this, { x, y }, { x: this.originX + cols * cell, y }, cell * 0.75, tone);
          beamSweep(this, { x, y }, { x, y: this.originY }, cell * 0.75, tone);
          beamSweep(this, { x, y }, { x, y: this.originY + rows * cell }, cell * 0.75, tone);
          rocketHead(this, { x, y }, { x: this.originX, y }, tone, cell);
          rocketHead(this, { x, y }, { x: this.originX + cols * cell, y }, tone, cell);
          rocketHead(this, { x, y }, { x, y: this.originY }, tone, cell);
          rocketHead(this, { x, y }, { x, y: this.originY + rows * cell }, tone, cell);
          ring(this, x, y, tone, cell * 1.8, 420);
          break;
        case "prism":
        case "star":
          sfx.play("prism");
          if (e.special === "star") boxZone(this, x, y, cell * 5, tone);
          flash(this, 0xffffff, 0.28);
          ring(this, x, y, tone, cell * 2.6, 520);
          sparks(this, x, y, 0xff5fa2, 14, cell * 1.6);
          break;
      }
      // Зона поражения читается точно: КАЖДАЯ затронутая клетка вспыхивает,
      // а не случайная доля — игрок должен видеть, что именно зацепил выстрел.
      // Задержка по расстоянию от эпицентра превращает список в нарастающую
      // волну; вспышки короче и тише общих эффектов, чтобы не закрывать поле.
      for (const p of e.affected) {
        const d = Math.abs(p.r - e.pos.r) + Math.abs(p.c - e.pos.c);
        const [px, py] = this.xy(p);
        this.time.delayedCall(Math.min(420, d * 26), () => {
          ring(this, px, py, tone, cell * 0.52, 260);
          sparkle(this, px, py, cell * 0.55, tone);
        });
      }
    };
    if (sprite) this.time.delayedCall(chargeMs, fire);
    else fire();
  }

  private blockerFx(e: Extract<GameEvent, { t: "blocker" }>, fx = 0): void {
    const [x, y] = this.xy(e.pos);
    const i = this.keyOf(e.pos);
    const sprite = this.blockers.get(i);
    const tone = e.destroyed ? 0xffe9a8 : 0xb9a6dd;
    if (sprite && e.destroyed) this.blockers.delete(i);
    const burst = (): void => {
      if (e.kind === "candle" && e.destroyed) {
        // Свеча не разлетается щебёнкой — она гаснет: дым кольцами вверх, значок догорает.
        this.dropCandle(i);
        for (let n = 0; n < 3; n++) {
          this.time.delayedCall(n * 90, () => ring(this, x, y - n * this.cell * 0.22, 0xcfd6ff, this.cell * (0.4 + n * 0.18), 320));
        }
      }
      if (sprite) {
        if (e.destroyed) {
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
    };
    if (fx > 0) this.time.delayedCall(fx, burst);
    else burst();
  }

  /**
   * Статичный предмет под ударом: слой — тряска, сбор — вспышка как у разбитого
   * блокера. Спрайт предмета лежит в `tiles` по id клетки, поэтому собранную
   * клетку отдаём общей чистке карт, иначе id останется висеть в картировании.
   */
  private itemFx(e: Extract<GameEvent, { t: "item" }>, fx = 0): void {
    const [x, y] = this.xy(e.pos);
    const sprite = this.tiles.get(e.id);
    const burst = (): void => {
      if (!sprite) {
        pop(this, x, y, 0xffe9a8, this.cell);
        return;
      }
      if (e.destroyed) {
        this.tiles.delete(e.id);
        this.at.delete(this.keyOf(e.pos));
        this.tweens.add({
          targets: sprite,
          scale: sprite.scale * 1.35,
          alpha: 0,
          duration: 210,
          onComplete: () => sprite.destroy(),
        });
        sparks(this, x, y, 0xffe9a8, 8, this.cell * 0.8);
      } else {
        this.tweens.add({ targets: sprite, x: x + 5, duration: 55, yoyo: true, repeat: 2 });
        sparkle(this, x, y, this.cell * 0.6, 0xffd27a);
      }
    };
    if (fx > 0) this.time.delayedCall(fx, burst);
    else burst();
  }

  /**
   * Донесённый предмет уходит ЗА нижний край: долетает до кромки поля и там гаснет.
   * На клетке он уже пуст (движок снял), поэтому спрайт снимаем с карт руками —
   * финальная сверка иначе убрала бы его раньше, чем он успел вывалиться.
   */
  private deliveryFx(e: Extract<GameEvent, { t: "delivery" }>): void {
    const [x, y] = this.xy(e.pos);
    const sprite = this.tiles.get(e.id);
    this.tiles.delete(e.id);
    this.at.delete(this.keyOf(e.pos));
    ring(this, x, y, 0x46d6a8, this.cell * 0.9, 320);
    scorePopup(this, x, y, "вынесен", 0x46d6a8);
    if (!sprite) return;
    const out = this.originY + this.run.board.rows * this.cell + this.cell;
    this.tweens.add({
      targets: sprite,
      y: out,
      alpha: 0.15,
      duration: 260,
      ease: "Quad.easeIn",
      onComplete: () => sprite.destroy(),
    });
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
    // Продолжение ведёт движок: он же и гасит статус поражения, и заново зажигает
    // сгоревшую свечу. Простое `movesLeft += n` оставляло забег проигранным.
    if (this.run.status === "lost") {
      continueRun(this.run, n);
      this.ended = false;
      this.armIdle();
      // Статистику проигранной части React уже получил в onFinish: без обнуления
      // собранные фишки и каскады ушли бы в задания второй раз поверх уже учтённых.
      this.qstats = emptyRunStats();
    } else {
      giveMoves(this.run, n);
    }
    this.inputs.push({ t: "moves", n });
    this.syncBoard(false);
    this.emitHud();
    banner(this, `+${n} ходов`, 0x46d6a8);
  }

  /** React говорит, что игрок докупил время на уровне «на время»: забег продолжается. */
  addTime(ms: number): void {
    const wasLost = this.run.status === "lost";
    addTime(this.run, ms);
    if (wasLost) {
      this.ended = false;
      this.armIdle();
      // Статистику проигранной части React уже получил в onFinish: без обнуления
      // собранные фишки и каскады ушли бы в задания второй раз.
      this.qstats = emptyRunStats();
    }
    this.clockAcc = 0;
    this.clockEmitAt = 0;
    this.syncBoard(false);
    this.emitHud();
    banner(this, `+${Math.round(ms / 1000)} секунд`, 0x46d6a8);
  }

  /** Молчаливый прогон сохранённых вводов: поле встаёт на момент выхода без единой анимации. */
  private replayInputs(list: RunInput[]): void {
    for (const it of list) {
      if (it.t === "swap") swap(this.run, it.a, it.b);
      else if (it.t === "booster") useBooster(this.run, it.kind, it.pos, it.second);
      // Купленные в прошлой сессии ходы возвращаются через движок: снимок мог быть
      // снят после продолжения, и без сброса статуса восстановленный забег остался
      // бы «проигранным» — все свопы отвергались бы молча.
      else continueRun(this.run, it.n);
      this.run.events.length = 0;
    }
    this.inputs = list.slice();
  }

  /** Снимок «продолжить забег»: null — если ходить ещё нечем (нет ходов или конец). */
  snapshot(): ResumeSnapshot | null {
    if (!this.inputs.length || this.run.status !== "playing" || !Number.isFinite(this.runSeed)) return null;
    return { seed: this.runSeed, pre: this.runPre, inputs: this.inputs.slice() };
  }
}
