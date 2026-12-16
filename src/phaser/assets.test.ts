import { describe, expect, it, vi } from "vitest";
import { ITEMS } from "../game/constants";
import { BootScene } from "./BootScene";

vi.mock("phaser", () => ({ default: { Scene: class {} } }));
vi.mock("./fx", () => ({ buildFxTextures: vi.fn(), cachedCanvas: vi.fn(), prewarmFxTextures: vi.fn() }));

/** Самописец вызовов загрузчика: BootScene preload больше ничего не трогает. */
function recorder(): { load: Record<string, (key: string, url: string) => void>; calls: { fn: string; key: string; url: string }[] } {
  const calls: { fn: string; key: string; url: string }[] = [];
  const load: Record<string, (key: string, url: string) => void> = { on: vi.fn() };
  for (const fn of ["atlas", "image", "svg"]) {
    load[fn] = (key: string, url: string) => calls.push({ fn, key, url });
  }
  return { load, calls };
}

function preloadCalls(): { fn: string; key: string; url: string }[] {
  const { load, calls } = recorder();
  BootScene.prototype.preload.call({ load } as unknown as ThisType<typeof BootScene.prototype.preload>);
  return calls;
}

describe("ассеты предметов", () => {
  it("каждая картинка — SVG с явными размерами 128×128", () => {
    for (const [kind, item] of Object.entries(ITEMS)) {
      expect(item.image.startsWith("data:image/svg+xml,"), `${kind}: не data-URL`).toBe(true);
      const svg = decodeURIComponent(item.image.slice("data:image/svg+xml,".length));
      // Без width/height Chrome растерует SVG дефолтным квадратом — текстура придёт не 128×128.
      expect(svg, `${kind}: нет width`).toContain('width="128"');
      expect(svg, `${kind}: нет height`).toContain('height="128"');
      expect(svg, `${kind}: нет viewBox`).toContain('viewBox="0 0 128 128"');
    }
  });

  it("data-URL грузится image-загрузчиком, а не svg", () => {
    const calls = preloadCalls();
    const items = calls.filter((c) => Object.keys(ITEMS).some((k) => `item_${k}` === c.key));
    expect(items.length, "предметы не встали в очередь загрузки").toBe(Object.keys(ITEMS).length);
    for (const c of items) {
      // Phaser 4 для data: в load.svg гонит адрес через atob и падает на
      // процентной кодировке: загрузчик замирает, поле не появляется вовсе.
      expect(c.fn, `${c.key}: грузится через ${c.fn}`).toBe("image");
      expect(c.url).toContain("%3Csvg");
    }
    expect(calls.filter((c) => c.fn === "svg").map((c) => c.key)).toEqual([]);
  });

  it("текстуры и атласы зарегистрированы под теми же ключами, что ждёт сцена", () => {
    const calls = preloadCalls();
    expect(calls.map((c) => c.key).sort()).toEqual(
      ["board", "icons", ...Object.values(ITEMS).map((i) => i.texture)].sort(),
    );
  });
});
