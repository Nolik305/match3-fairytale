import { afterEach, describe, expect, it, vi } from "vitest";
import { createRun, hint, swap } from "../game/engine";
import { getLevel } from "../game/levels";
import { FTUE_KEY, type RunInput } from "../game/resume";
import type { GameEvent, Pos, RunState } from "../game/types";
import { GameScene } from "./GameScene";
import { moveMs } from "./motion";

vi.mock("phaser", () => ({ default: { Scene: class {} } }));
vi.mock("./fx", async (original) => ({
  ...await original<typeof import("./fx")>(),
  banner: vi.fn(),
}));

class Sprite {
  active = true;
  width = 128;
  displayWidth = 0;
  displayHeight = 0;
  constructor(public x: number, public y: number) {}
  setPosition(x: number, y: number) { this.x = x; this.y = y; return this; }
  setDisplaySize(w: number, h: number) { this.displayWidth = w; this.displayHeight = h; return this; }
  setTexture() { return this; }
  setDepth() { return this; }
  setScale() { return this; }
  setAlpha() { return this; }
  destroy() { this.active = false; }
}

interface SceneProbe {
  run: RunState;
  ftuePair: [Pos, Pos] | null;
  busy: boolean;
  tempo: number;
  inputs: RunInput[];
  tiles: Map<number, Sprite>;
  colSettle: Map<number, number>;
  center(pos: Pos): { x: number; y: number };
  syncBoard(animate: boolean): void;
  onDown(pointer: { x: number; y: number; isDown: boolean }): void;
  onMove(pointer: { x: number; y: number; isDown: boolean }): void;
  onUp(pointer: { x: number; y: number; isDown: boolean }): void;
  attemptSwap(a: Pos, b: Pos): Promise<void>;
  replay(events: GameEvent[]): Promise<void>;
  afterMove(): void;
  animateSwap(a: Pos, b: Pos, ms: number): Promise<void>;
  tweenSwap(sprite: Sprite, to: { x: number; y: number }, off: { x: number; y: number }, ms: number): Promise<void>;
  moveSprite(from: Pos, to: Pos, id: number, ms: number): void;
  spawnSprite(to: Pos, id: number, kind: string): void;
  fireFx(event: GameEvent): void;
  beat(ms: number): Promise<void>;
  delay(ms: number): Promise<void>;
  runFinale(): Promise<void> | null;
}

function makeScene(seed: number): SceneProbe {
  const scene = new GameScene() as unknown as SceneProbe;
  Object.assign(scene, {
    run: createRun(getLevel(1)!, { seed }),
    add: { image: (x: number, y: number) => new Sprite(x, y) },
    textures: { exists: () => false },
    syncGlow: vi.fn(),
    tweens: { time: 0, add: vi.fn(), killTweensOf: vi.fn(), getTweensOf: () => [] },
    time: { delayedCall: vi.fn(() => ({ remove: vi.fn() })) },
  });
  scene.syncBoard(false);
  scene.ftuePair = hint(scene.run);
  return scene;
}

function assertAligned(scene: SceneProbe): void {
  for (let i = 0; i < scene.run.board.cells.length; i++) {
    const cell = scene.run.board.cells[i]!;
    const sprite = scene.tiles.get(cell.id)!;
    const point = scene.center({ r: Math.floor(i / scene.run.board.cols), c: i % scene.run.board.cols });
    expect(sprite.x).toBe(point.x);
    expect(sprite.y).toBe(point.y);
  }
}

function alternativePair(seed: number, valid: boolean): [Pos, Pos] {
  const level = getLevel(1)!;
  const pair = hint(createRun(level, { seed }))!;
  for (let r = 0; r < level.rows; r++) {
    for (let c = 0; c < level.cols; c++) {
      const a = { r, c };
      for (const b of [{ r, c: c + 1 }, { r: r + 1, c }]) {
        if (b.r >= level.rows || b.c >= level.cols) continue;
        if (pair.every((p) => (p.r === a.r && p.c === a.c) || (p.r === b.r && p.c === b.c))) continue;
        if (swap(createRun(level, { seed }), a, b) === valid) return [a, b];
      }
    }
  }
  throw new Error("Не найдена альтернативная пара на первом уровне");
}

function mockReplay(scene: SceneProbe): void {
  vi.spyOn(scene, "replay").mockImplementation(async () => { scene.syncBoard(false); });
  vi.spyOn(scene, "afterMove").mockImplementation(() => {});
}

afterEach(() => vi.unstubAllGlobals());

describe("первый уровень: обучение", () => {
  it.each([0, 1, 42, 99])("принимает корректный свайп вне подсказки, сид %i", async (seed) => {
    const scene = makeScene(seed);
    mockReplay(scene);
    const [a, b] = alternativePair(seed, true);
    const movesBefore = scene.run.movesLeft;
    scene.onDown({ ...scene.center(a), isDown: true });
    scene.onMove({ ...scene.center(b), isDown: true });
    await Promise.resolve();
    assertAligned(scene);
    expect(scene.busy).toBe(false);
    expect(scene.ftuePair).toBeNull();
    expect(scene.run.movesLeft).toBe(movesBefore - 1);
    expect(scene.run.score).toBeGreaterThan(0);
    expect(scene.inputs).toEqual([{ t: "swap", a, b }]);
  });

  it.each(["отпускание", "два касания"])("принимает альтернативную пару через %s", async (input) => {
    const scene = makeScene(42);
    mockReplay(scene);
    const [a, b] = alternativePair(42, true);
    scene.onDown({ ...scene.center(a), isDown: true });
    if (input === "отпускание") scene.onUp({ ...scene.center(b), isDown: false });
    else {
      scene.onUp({ ...scene.center(a), isDown: false });
      scene.onDown({ ...scene.center(b), isDown: true });
    }
    await Promise.resolve();
    expect(scene.run.movesLeft).toBe(21);
    expect(scene.ftuePair).toBeNull();
    expect(scene.busy).toBe(false);
    expect(scene.inputs).toHaveLength(1);
    assertAligned(scene);
  });

  it.each([{ x: 0.49, y: 0 }, { x: -0.49, y: 0 }, { x: 0, y: 0.49 }, { x: 0, y: -0.49 }])("касание у края без движения не начинает обмен: %j", async (offset) => {
    const scene = makeScene(42);
    mockReplay(scene);
    const center = scene.center({ r: 3, c: 3 });
    const next = scene.center({ r: 3, c: 4 });
    const cell = next.x - center.x;
    const point = { x: center.x + offset.x * cell, y: center.y + offset.y * cell };
    scene.onDown({ ...point, isDown: true });
    scene.onMove({ ...point, isDown: true });
    scene.onUp({ ...point, isDown: false });
    await Promise.resolve();
    expect(scene.inputs).toHaveLength(0);
    expect(scene.run.movesLeft).toBe(22);
    expect(scene.busy).toBe(false);
    assertAligned(scene);
  });

  it("короткое движение от края не считается полным свайпом и не меняет размер фишки", async () => {
    const scene = makeScene(42);
    mockReplay(scene);
    const a = { r: 3, c: 3 };
    const center = scene.center(a);
    const cell = scene.center({ r: 3, c: 4 }).x - center.x;
    const sprite = scene.tiles.get(scene.run.board.cells[3 * scene.run.board.cols + 3]!.id)!;
    const size = sprite.displayWidth;
    const start = { x: center.x + cell * 0.49, y: center.y };
    const end = { x: start.x + cell * 0.02, y: start.y };
    scene.onDown({ ...start, isDown: true });
    scene.onMove({ ...end, isDown: true });
    expect(sprite.x).toBeCloseTo(center.x + cell * 0.02);
    expect(sprite.displayWidth).toBe(size);
    scene.onUp({ ...end, isDown: false });
    await Promise.resolve();
    expect(scene.inputs).toHaveLength(0);
    expect(scene.busy).toBe(false);
  });

  it("быстрый свайп начинает обмен без прыжка на полклетки", async () => {
    const scene = makeScene(42);
    const [a, b] = scene.ftuePair!;
    const start = scene.center(a);
    const sprite = scene.tiles.get(scene.run.board.cells[a.r * scene.run.board.cols + a.c]!.id)!;
    const positions: { x: number; y: number }[] = [];
    vi.spyOn(scene, "replay").mockImplementation(async () => {
      positions.push({ x: sprite.x, y: sprite.y });
      scene.syncBoard(false);
    });
    vi.spyOn(scene, "afterMove").mockImplementation(() => {});
    scene.onDown({ ...start, isDown: true });
    scene.onMove({ ...scene.center(b), isDown: true });
    await Promise.resolve();
    expect(positions).toEqual([start]);
    expect(scene.inputs).toEqual([{ t: "swap", a, b }]);
    expect(scene.busy).toBe(false);
    assertAligned(scene);
  });

  it("победа с остатком доигрывает финальный залп и только потом отпускает поле", async () => {
    const scene = makeScene(42);
    scene.run.status = "won";
    scene.run.movesLeft = 6;
    vi.spyOn(scene, "delay").mockResolvedValue(undefined);
    const replay = vi.spyOn(scene, "replay").mockImplementation(async () => { scene.syncBoard(false); });
    const finale = scene.runFinale();
    expect(finale).not.toBeNull();
    await finale;
    expect(replay).toHaveBeenCalledTimes(1);
    expect(scene.run.score).toBeGreaterThan(0);
    expect(scene.run.finaleDone).toBe(true);
    // Повторный залп тот же остаток не тратит.
    expect(scene.runFinale()).toBeNull();
  });

  it("не завершает обучение и не тратит ход, если матч не получился", async () => {
    const items = new Map<string, string>();
    vi.stubGlobal("localStorage", { setItem: (key: string, value: string) => items.set(key, value) });
    const scene = makeScene(42);
    mockReplay(scene);
    const pair = scene.ftuePair;
    const before = JSON.stringify(scene.run.board);
    await scene.attemptSwap(...alternativePair(42, false));
    expect(scene.run.movesLeft).toBe(22);
    expect(JSON.stringify(scene.run.board)).toBe(before);
    expect(scene.run.events.map((e) => e.t)).toEqual(["swap", "swapBack"]);
    expect(scene.ftuePair).toEqual(pair);
    expect(items.has(FTUE_KEY)).toBe(false);
    expect(scene.busy).toBe(false);
    assertAligned(scene);
  });

  it("обучающий ход оставляет доступным следующий ход", async () => {
    const items = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
    });
    const scene = makeScene(42);
    const replay = vi.spyOn(scene, "replay").mockResolvedValue(undefined);
    const afterMove = vi.spyOn(scene, "afterMove").mockImplementation(() => {});
    const movesBefore = scene.run.movesLeft;
    await scene.attemptSwap(...scene.ftuePair!);
    expect(scene.ftuePair).toBeNull();
    expect(scene.busy).toBe(false);
    expect(scene.run.movesLeft).toBe(movesBefore - 1);
    expect(scene.run.score).toBeGreaterThan(0);
    expect(localStorage.getItem(FTUE_KEY)).toBe("1");
    await scene.attemptSwap(...hint(scene.run)!);
    expect(scene.busy).toBe(false);
    expect(scene.inputs).toHaveLength(2);
    expect(replay).toHaveBeenCalledTimes(2);
    expect(afterMove).toHaveBeenCalledTimes(2);
  });
});

describe("темп проигрывания хода", () => {
  it("останавливает возврат обеих фишек перед новым обменом", async () => {
    const scene = makeScene(42);
    const [a, b] = scene.ftuePair!;
    const sprites = [a, b].map((pos) => scene.tiles.get(scene.run.board.cells[pos.r * scene.run.board.cols + pos.c]!.id)!);
    const stopped: Sprite[] = [];
    Object.assign(scene, { tweens: { killTweensOf: (sprite: Sprite) => stopped.push(sprite) } });
    const animate = vi.spyOn(scene, "tweenSwap").mockImplementation(async (sprite) => {
      expect(stopped).toContain(sprite);
    });
    await scene.animateSwap(a, b, 180);
    expect(stopped).toEqual(sprites);
    expect(animate).toHaveBeenCalledTimes(2);
  });

  it("начинает обмен с обычной скоростью и ускоряет только текущую волну", async () => {
    const scene = makeScene(99);
    scene.run.cascade = 10;
    const animate = vi.spyOn(scene, "animateSwap").mockResolvedValue(undefined);
    const move = vi.spyOn(scene, "moveSprite").mockImplementation(() => {});
    const tempos: number[] = [];
    vi.spyOn(scene, "spawnSprite").mockImplementation(() => { tempos.push(scene.tempo); });
    vi.spyOn(scene, "fireFx").mockImplementation(() => {});
    vi.spyOn(scene, "beat").mockResolvedValue(undefined);
    vi.spyOn(scene, "delay").mockResolvedValue(undefined);
    const a = { r: 0, c: 0 };
    const b = { r: 1, c: 0 };
    await scene.replay([
      { t: "swap", a, b },
      { t: "fall", from: a, to: b, id: 1 },
      { t: "spawn", to: a, id: 2, kind: "apple" },
      { t: "combo", level: 2 },
      { t: "fall", from: a, to: b, id: 1 },
      { t: "spawn", to: a, id: 3, kind: "apple" },
      { t: "specialFire", pos: a, special: "bomb", affected: [], cascade: 10 },
      { t: "fall", from: a, to: b, id: 1 },
      { t: "spawn", to: a, id: 4, kind: "apple" },
    ]);
    expect(animate).toHaveBeenCalledWith(a, b, 180);
    expect(move.mock.calls.map((call) => call[3])).toEqual([moveMs(1), moveMs(1, 0.94), moveMs(1, 0.85)]);
    expect(tempos).toEqual([1, 0.94, 0.85]);
    await scene.replay([{ t: "swap", a, b }, { t: "swapBack", a, b }, { t: "spawn", to: a, id: 5, kind: "apple" }]);
    expect(animate).toHaveBeenLastCalledWith(b, a, 210);
    expect(tempos.at(-1)).toBe(1);
  });

  it("ждёт долгий полёт до открытия ввода", async () => {
    const scene = makeScene(99);
    const delay = vi.spyOn(scene, "delay").mockResolvedValue(undefined);
    vi.spyOn(scene, "moveSprite").mockImplementation(() => { scene.colSettle.set(0, 700); });
    await scene.replay([{ t: "fall", from: { r: 0, c: 0 }, to: { r: 8, c: 0 }, id: 1 }]);
    expect(delay).toHaveBeenLastCalledWith(700);
  });
});
