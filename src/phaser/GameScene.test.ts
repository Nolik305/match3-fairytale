import { afterEach, describe, expect, it, vi } from "vitest";
import { createRun, hint } from "../game/engine";
import { getLevel } from "../game/levels";
import { FTUE_KEY, type RunInput } from "../game/resume";
import type { GameEvent, Pos, RunState } from "../game/types";
import { GameScene } from "./GameScene";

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
  inputs: RunInput[];
  tiles: Map<number, Sprite>;
  center(pos: Pos): { x: number; y: number };
  syncBoard(animate: boolean): void;
  onDown(pointer: { x: number; y: number; isDown: boolean }): void;
  onMove(pointer: { x: number; y: number; isDown: boolean }): void;
  attemptSwap(a: Pos, b: Pos): Promise<void>;
  replay(events: GameEvent[]): Promise<void>;
  afterMove(): void;
}

function makeScene(seed: number): SceneProbe {
  const scene = new GameScene() as unknown as SceneProbe;
  Object.assign(scene, {
    run: createRun(getLevel(1)!, { seed }),
    add: { image: (x: number, y: number) => new Sprite(x, y) },
    textures: { exists: () => false },
    tweens: { add: vi.fn(), killTweensOf: vi.fn(), getTweensOf: () => [] },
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

afterEach(() => vi.unstubAllGlobals());

describe("первый уровень: обучение", () => {
  it.each([0, 1, 42, 99])("отклонённые перетаскивания возвращают все фишки на клетки, сид %i", async (seed) => {
    const scene = makeScene(seed);
    const pair = scene.ftuePair!;
    const boardBefore = JSON.stringify(scene.run.board);
    const movesBefore = scene.run.movesLeft;
    for (const r of [0, 3, 6]) {
      const a = { r, c: 3 };
      const b = { r, c: 4 };
      if (pair.every((p) => p.r === r && (p.c === 3 || p.c === 4))) continue;
      const from = scene.center(a);
      const to = scene.center(b);
      scene.onDown({ ...from, isDown: true });
      scene.onMove({ ...to, isDown: true });
      await Promise.resolve();
      assertAligned(scene);
      expect(scene.busy).toBe(false);
      expect(scene.ftuePair).toEqual(pair);
      expect(scene.run.movesLeft).toBe(movesBefore);
      expect(JSON.stringify(scene.run.board)).toBe(boardBefore);
      expect(scene.inputs).toHaveLength(0);
    }
  });

  it("обучающий ход снимает ограничение и оставляет доступным следующий ход", async () => {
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
