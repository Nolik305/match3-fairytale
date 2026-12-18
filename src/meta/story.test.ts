import { describe, expect, it } from "vitest";
import { levelsOfChapter } from "../game/levels";
import { defaultMeta, normalize, reduce } from "./save";
import { chapterCleared, pendingStory, STORY_SCENES } from "./story";

const T0 = 1_700_000_000_000;

const clearChapters = (state: ReturnType<typeof defaultMeta>, upTo: number) => {
  const stars = { ...state.stars };
  for (let c = 1; c <= upTo; c++) for (const l of levelsOfChapter(c)) stars[l.id] = 3;
  return { ...state, stars, wins: 10 };
};

describe("сюжетные вставки", () => {
  it("новый герой получает пролог, просмотренный — нет", () => {
    const fresh = defaultMeta(T0);
    expect(pendingStory(fresh)?.id).toBe("ch1");
    const seen = reduce(fresh, { t: "seenStory", id: "ch1" }, T0);
    expect(pendingStory(seen)).toBeNull();
  });

  it("антракт главы открывается после её прохождения и по порядку", () => {
    let s = clearChapters(defaultMeta(T0), 1);
    expect(pendingStory(s)?.id).toBe("ch2");
    s = reduce(s, { t: "seenStory", id: "ch2" }, T0);
    expect(pendingStory(s)).toBeNull();
    s = clearChapters(s, 2);
    expect(pendingStory(s)?.id).toBe("ch3");
  });

  it("пропущенные сцены не догоняются пачкой: виден только ближайший непрожитый", () => {
    // все главы закрыты, ни одна сцена не смотрена (кроме пролога)
    const s = clearChapters({ ...defaultMeta(T0), storySeen: ["ch1"] }, 5);
    expect(pendingStory(s)?.id).toBe("ch2");
  });

  it("финал — после последней главы", () => {
    const seen = ["ch1", "ch2", "ch3", "ch4", "ch5"];
    const s = { ...clearChapters(defaultMeta(T0), 5), storySeen: seen };
    expect(pendingStory(s)?.id).toBe("fin");
    expect(pendingStory({ ...s, storySeen: [...seen, "fin"] })).toBeNull();
  });

  it("глава закрыта её финалом: пропущенные ветераном вставные уровни сцену не держат", () => {
    const s = defaultMeta(T0);
    const path = levelsOfChapter(1);
    const allButFinale = { ...s, stars: Object.fromEntries(path.slice(0, -1).map((l) => [l.id, 3])) };
    expect(chapterCleared(allButFinale, 1)).toBe(false);
    // Сейв кампании на 75 уровней: звёзды только на рукописных, финал пройден.
    const veteran = { ...s, wins: 15, storySeen: ["ch1"], stars: Object.fromEntries(path.filter((l) => l.id < 76).map((l) => [l.id, 3])) };
    expect(chapterCleared(veteran, 1)).toBe(true);
    expect(pendingStory(veteran)?.id).toBe("ch2");
  });

  it("seenStory идемпотентен, старый сейв дозаполняется", () => {
    const once = reduce(defaultMeta(T0), { t: "seenStory", id: "ch1" }, T0);
    const twice = reduce(once, { t: "seenStory", id: "ch1" }, T0);
    expect(twice.storySeen).toEqual(["ch1"]);
    expect(twice).toBe(once);
    const old = normalize({ v: 1, coins: 10, level: 3, stars: {} }, T0);
    expect(old.storySeen).toEqual([]);
  });

  it("в каждой сцене есть портрет и реплика, id уникальны", () => {
    expect(new Set(STORY_SCENES.map((s) => s.id)).size).toBe(STORY_SCENES.length);
    for (const s of STORY_SCENES) {
      expect(s.lines.length).toBeGreaterThan(1);
      for (const l of s.lines) {
        expect(l.icon.startsWith("ic_")).toBe(true);
        expect(l.text.length).toBeGreaterThan(10);
      }
    }
  });
});
