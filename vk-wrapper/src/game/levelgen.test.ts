import { describe, expect, it } from "vitest";
import { CHAPTER_PLANS, build, generateSlot, globalPosition, loadAt, planOf, sanity, type Load } from "./levelgen";
import { cellKey, checkStructure, frozenDeadCells, isSolidBlocker, occupiedCells, openCells } from "./levelKit";
import { LEVELS } from "./levels";
import { ITEMS } from "./constants";
import { bandAt, SEEDS } from "./balance";
import { createRun, hint, swap } from "./engine";
import { mulberry32, hashSeed } from "./rng";
import { BOARD_COLS, type LevelDef } from "./types";

/**
 * Генератор проверяется в три слоя: поле структурно живо (дёшево, без бота),
 * цели физически достижимы и каждая механика заряжена в цель, и только потом —
 * попадает ли готовый слот в окно сложности тем же ботом, что меряет кампанию.
 * Если падает второй слой, третий гонять бессмысленно.
 */

const PER = 30;
const campaignIds = new Set(LEVELS.map((l) => l.id));

function sweep(perSlot = 4): LevelDef[] {
  const out: LevelDef[] = [];
  for (const plan of CHAPTER_PLANS) {
    for (let slot = 16; slot <= PER; slot++) {
      for (let k = 0; k < perSlot; k++) out.push(build(plan.chapter, slot, PER, k).level);
    }
  }
  return out;
}

describe("генератор уровней", () => {
  it("тот же ключ собирает ровно то же поле", () => {
    // Приёмка держится на числах из отчёта: если сид перестал быть детерминированным,
    // отчёт врёт, а правки сложности становятся невоспроизводимыми.
    for (const plan of CHAPTER_PLANS) {
      const a = build(plan.chapter, 21, PER, 2).level;
      const b = build(plan.chapter, 21, PER, 2).level;
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    }
  });

  it("поле структурно живо: наложений, мёртвых заморозок и пустых шахт нет", () => {
    const fields = sweep();
    const problems: string[] = [];
    for (const level of fields) {
      for (const p of [...checkStructure(level), ...sanity(level)]) problems.push(`${level.chapter}-${level.name}#${level.id}: ${p}`);
    }
    expect(problems, `брак ${problems.length} из ${fields.length} полей:\n${problems.slice(0, 12).join("\n")}`).toEqual([]);
  }, 120000);

  it("каждая цель заряжена на механику, которая реально бьётся", () => {
    const problems: string[] = [];
    for (const level of sweep()) {
      const occupied = occupiedCells(level);
      for (const group of level.blockers ?? []) {
        if (group.kind !== "ice" && group.kind !== "bubble") continue;
        const dead = frozenDeadCells(group.cells, occupied);
        if (dead.length) problems.push(`${level.name}: ${group.kind} мёртвые клетки ${dead.map(cellKey)}`);
      }
      for (const o of level.objectives) {
        if (o.type === "blocker") {
          const cells = (level.blockers ?? []).filter((g) => g.kind === o.kind).reduce((a, g) => a + g.cells.length, 0);
          // Слизь расползается каждый ход — единственная цель, которой клеток может быть мало.
          // Остальные блокеры засчитываются только там, где рядом есть свободная клетка.
          const max = o.kind === "slime" ? cells + (level.slime?.perMove ?? 0) * level.moves : openCells(level, o.kind);
          if (cells === 0) problems.push(`${level.name}: цель по ${o.kind}, а на поле ни одной клетки`);
          if (o.count > max) problems.push(`${level.name}: ${o.kind} ×${o.count} при потолке ${max}`);
        }
        if (o.type === "item") {
          const group = (level.items ?? []).find((g) => g.kind === o.kind);
          if (!group) problems.push(`${level.name}: цель по грузу ${o.kind}, которого нет`);
          else if (o.count > group.cells.length) problems.push(`${level.name}: груз ${o.kind} ×${o.count} при ${group.cells.length} штуках`);
        }
      }
      if ((level.exits ?? []).length) {
        for (const col of level.exits!) {
          const blocked = (level.blockers ?? []).some((g) => isSolidBlocker(g.kind) && g.cells.some(([, c]) => c === col));
          if (blocked) problems.push(`${level.name}: шахта ${col} перебита заглушкой`);
        }
      }
    }
    expect(problems, problems.slice(0, 12).join("\n")).toEqual([]);
  }, 120000);

  it("шахта только у доставляемого груза, а груз не остаётся единственной целью", () => {
    for (const level of sweep()) {
      const deliveryCols = new Set((level.items ?? []).filter((g) => ITEMS[g.kind].delivery).flatMap((g) => g.cells.map(([, c]) => c)));
      for (const col of level.exits ?? []) expect(deliveryCols.has(col), `${level.name}: шахта ${col} без груза`).toBe(true);
      const solo = level.objectives.length === 1 ? level.objectives[0].type : "нет";
      expect(["item", "score"], `${level.name}: одиночная цель ${solo}`).not.toContain(solo);
    }
  });

  it("черновые id генератора не пересекаются с кампанией", () => {
    // Сейв держит прогресс по id: пересечение переписало бы пройденные уровни.
    const ids = sweep(1).map((l) => l.id);
    expect(ids.filter((id) => campaignIds.has(id))).toEqual([]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("палитра уровня не шире палитры главы и цветов хватает на живую линию", () => {
    for (const plan of CHAPTER_PLANS) {
      const level = build(plan.chapter, 24, PER, 1).level;
      expect(level.kinds.length).toBeGreaterThanOrEqual(4);
      expect(level.kinds.every((k) => plan.palette.includes(k))).toBe(true);
    }
  });

  it("нагрузка растёт вместе с кампанией: цветов, целей и слизи больше к финалу", () => {
    const rng = mulberry32(hashSeed("load-curve"));
    const at = (chapter: number, slot: number): Load => {
      const plan = planOf(chapter);
      const t = globalPosition(chapter, slot, PER);
      return loadAt(t, (slot - 1) / (PER - 1), plan, rng);
    };
    const early = at(1, 16);
    const late = at(5, 30);
    expect(late.moves).toBeGreaterThan(early.moves);
    expect(late.kindsCount).toBeGreaterThanOrEqual(early.kindsCount);
    expect(late.objectiveCount).toBeGreaterThanOrEqual(early.objectiveCount);
    expect(late.slime).toBeGreaterThan(early.slime);
  });

  it("сгенерированные поля проходят те же инварианты движка, что и кампания", () => {
    // Генератор не имеет права выдать поле, на котором игра ломается: тупик без
    // хода, цель по цвету вне палитры, груз вне шахты. Тот же прогон, что для
    // рукописных уровней, только на кандидатах генератора.
    const fields = sweep(1);
    expect(fields.length).toBeGreaterThan(50);
    for (const level of fields) {
      for (const o of level.objectives) {
        if (o.type === "collect") expect(level.kinds, `${level.name}: цель по ${o.kind} вне палитры`).toContain(o.kind);
      }
      for (const group of level.items ?? []) {
        if (!ITEMS[group.kind].delivery) continue;
        for (const [, c] of group.cells) expect(level.exits ?? [], `${level.name}: груз ${group.kind} в столбце ${c} без шахты`).toContain(c);
      }
      const run = createRun(level, { seed: level.id * 2237 });
      let guard = level.moves;
      while (run.status === "playing" && guard-- > 0) {
        const pair = hint(run);
        if (!pair) break;
        swap(run, pair[0], pair[1]);
        if (run.status === "playing") expect(hint(run), `${level.name}: тупик на ходу ${level.moves - guard}`).not.toBeNull();
      }
    }
  }, 240000);

  it("бот принимает сгенерированные слоты в окне сложности", () => {
    // По слоту на главу: конвейер обязан доводить поле до коридора не только в
    // учебной главе, но и в финальной, где рукописная кампания проседает.
    for (const chapter of [1, 3, 5]) {
      const cand = generateSlot(chapter, 24, { perChapter: PER, attempts: 6 });
      const t = globalPosition(chapter, 24, PER);
      const band = bandAt(t);
      expect(cand.broken ?? [], `${chapter}: ${cand.reasons}`).toEqual([]);
      expect(cand.ok, `${chapter}: win ${cand.winRate}, бюджет ${cand.spentRatio}, ★${cand.stars}, коридор ${band.winRate}×${band.spentRatio} — ${cand.reasons.join("; ")}`).toBe(true);
      // Проходимость — контракт кампании: хотя бы одна доска из пула выиграна.
      expect(cand.winRate * SEEDS.length, `${chapter}: ни одного выигрыша`).toBeGreaterThan(0);
      expect(cand.level.moves).toBeGreaterThanOrEqual(BOARD_COLS * 2);
    }
  }, 240000);
});
