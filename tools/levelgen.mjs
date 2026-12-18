/**
 * Офлайн-конвейер уровней: генерация кандидатов, замер жадным ботом, приёмка
 * по окну сложности. TS-модули игры поднимаются через Vite SSR — отдельного
 * сборщика для тулзы не нужно.
 *
 *   node tools/levelgen.mjs audit                     # замер рукописной кампании
 *   node tools/levelgen.mjs gen --chapter 1 --from 16 --to 30
 *   node tools/levelgen.mjs emit --chapter 1          # принятые в TS-черновик
 *   node tools/levelgen.mjs verify --file tools/out/levels-ch1.ts
 */
import { createServer } from "vite";
import { writeFileSync } from "node:fs";

const [mode = "audit", ...rest] = process.argv.slice(2);
const arg = (name, def = null) => {
  const i = rest.indexOf(`--${name}`);
  return i === -1 ? def : rest[i + 1];
};
const pct = (x) => `${(x * 100).toFixed(0)}%`;

// Нумерация конвейера закреплена навсегда: id = 76 + (глава − 1)·15 + (слот − 16).
// Слоты 1–15 главы — рукописные уровни с историческими id 1–75. Из id выводятся
// сиды замера, так что сдвиг нумерации поменял бы игру уже принятых уровней.
const FIRST_SLOT = 16;
const ID_BASE = 76;
const strideOf = (perChapter) => perChapter - FIRST_SLOT + 1;
const idFor = (chapter, slot, perChapter) => ID_BASE + (chapter - 1) * strideOf(perChapter) + (slot - FIRST_SLOT);
const slotOf = (id, perChapter) => {
  const n = id - ID_BASE;
  const stride = strideOf(perChapter);
  return n < 0 ? null : { chapter: Math.floor(n / stride) + 1, slot: FIRST_SLOT + (n % stride) };
};

const vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: "custom", logLevel: "error" });
try {
  if (mode === "audit") {
    const { PROGRESSION } = await vite.ssrLoadModule("/src/game/levels.ts");
    const { auditSeeds } = await vite.ssrLoadModule("/src/game/bot.ts");
    const { SEEDS, seedFor, bandAt, judge } = await vite.ssrLoadModule("/src/game/balance.ts");
    const { checkStructure } = await vite.ssrLoadModule("/src/game/levelKit.ts");

    const rows = PROGRESSION.map((level, i) => {
      const { wins, winRate } = auditSeeds(level, SEEDS.map((s) => seedFor(level.id, s)));
      const ratios = wins.map((w) => w.spent / level.moves).sort((a, b) => a - b);
      return {
        id: level.id,
        ch: level.chapter,
        slot: i,
        t: i / (PROGRESSION.length - 1),
        name: level.name,
        moves: level.moves,
        winRate,
        structure: checkStructure(level),
        spentBest: ratios.length ? ratios[0] : null,
        spentWorst: ratios.length ? ratios[ratios.length - 1] : null,
        stars: wins.length ? Math.max(...wins.map((w) => w.stars)) : 0,
        blockers: (level.blockers ?? []).reduce((a, b) => a + b.cells.length, 0),
        objectives: level.objectives.length,
        kinds: level.kinds.length,
        items: (level.items ?? []).reduce((a, b) => a + b.cells.length, 0),
        slime: level.slime?.perMove ?? 0,
      };
    });

    console.log("id  г   win   бюджет(лучш..худш)  ★  бл  цв  целей  коридор");
    let inside = 0;
    let broken = 0;
    for (const r of rows) {
      const budget = r.spentBest === null ? "—" : `${pct(r.spentBest)}..${pct(r.spentWorst)}`;
      const v = judge({ winRate: r.winRate, spentRatio: r.spentBest, stars: r.stars }, bandAt(r.t));
      if (v.ok) inside++;
      if (r.structure.length) broken++;
      console.log(
        `${String(r.id).padStart(3)} ${r.ch} ${pct(r.winRate).padStart(5)}  ${budget.padStart(13)}   ${r.stars}  ` +
          `${String(r.blockers).padStart(3)} ${r.kinds}   ${r.objectives}${r.items ? `  +${r.items}гр` : ""}${r.slime ? `  слиз${r.slime}` : ""}` +
          `   ${v.ok ? "ok" : `мимо: ${v.reasons.join("; ")}`}${r.structure.length ? `  | структура: ${r.structure.join("; ")}` : ""}`,
      );
    }
    console.log(`\nкампания в коридоре: ${inside}/${rows.length}, с браком структуры: ${broken}/${rows.length}`);

    const q = (list, p) => list[Math.min(list.length - 1, Math.floor(list.length * p))];
    console.log("\nглава | win: медиана / п10 / п90 | бюджет(лучш): медиана / п10 / п90 | ходы");
    for (const ch of [1, 2, 3, 4, 5]) {
      const list = rows.filter((r) => r.ch === ch);
      const win = list.map((r) => r.winRate).sort((a, b) => a - b);
      const spent = list.filter((r) => r.spentBest !== null).map((r) => r.spentBest).sort((a, b) => a - b);
      const moves = list.map((r) => r.moves).sort((a, b) => a - b);
      console.log(
        `  ${ch}   | ${pct(q(win, 0.5))} / ${pct(q(win, 0.1))} / ${pct(q(win, 0.9))} | ` +
          `${pct(q(spent, 0.5))} / ${pct(q(spent, 0.1))} / ${pct(q(spent, 0.9))} | ${moves[0]}..${moves[moves.length - 1]}`,
      );
    }

    const out = arg("json", "tools/out/campaign-audit.json");
    writeFileSync(out, JSON.stringify(rows, null, 1));
    console.log(`\nJSON: ${out} (${rows.length} уровней)`);
  } else if (mode === "gen") {
    const { generateSlot, planOf } = await vite.ssrLoadModule("/src/game/levelgen.ts");
    const chapter = Number(arg("chapter", 1));
    const perChapter = Number(arg("per", 30));
    const from = Number(arg("from", 1));
    const to = Number(arg("to", Math.min(perChapter, from + 4)));
    const attempts = Number(arg("attempts", 6));
    const plan = planOf(chapter);

    console.log(`глава ${chapter}: слоты ${from}..${to}, кандидатов на слот ${attempts}, палитра ${plan.palette.join(",")}`);
    const rows = [];
    for (let slot = from; slot <= to; slot++) {
      // Замер по боевому id: иначе разведка хвалит поле, которое emit потом отклонит.
      const cand = generateSlot(chapter, slot, { perChapter, attempts, id: idFor(chapter, slot, perChapter) });
      const l = cand.level;
      rows.push({ chapter, slot, ...cand });
      const shape = (l.blockers ?? []).map((b) => `${b.kind}×${b.cells.length}${b.layers ? `·${b.layers}сл` : ""}`).join(" ") || "чисто";
      const goals = l.objectives.map((o) => `${o.type}:${o.count ?? o.target}`).join(" ");
      console.log(
        `  ${String(slot).padStart(2)} ${(l.name ?? "").padEnd(20)} ${String(l.moves).padStart(2)}х ${shape.padEnd(24)} ${goals.padEnd(32)}` +
          ` win ${pct(cand.winRate).padStart(4)} бюджет ${cand.spentRatio === null ? "—" : pct(cand.spentRatio)} ★${cand.stars}` +
          `${cand.burned ? ` свеча#${cand.burned}` : ""} ${cand.ok ? "OK" : `мимо: ${cand.reasons.join("; ")}`}`,
      );
    }
    const okCount = rows.filter((r) => r.ok).length;
    console.log(`\nв коридоре: ${okCount}/${rows.length}`);
    const out = arg("json", `tools/out/gen-ch${chapter}.json`);
    writeFileSync(out, JSON.stringify(rows, null, 1));
    console.log(`JSON: ${out}`);
  } else if (mode === "emit") {
    const { generateSlot } = await vite.ssrLoadModule("/src/game/levelgen.ts");
    const chapter = Number(arg("chapter", 1));
    const perChapter = Number(arg("per", 30));
    const from = Number(arg("from", FIRST_SLOT));
    const to = Number(arg("to", perChapter));
    const attempts = Number(arg("attempts", 6));
    const out = arg("out", `tools/out/levels-ch${chapter}.ts`);

    // Id привязан к слоту, а не к очереди приёмки: отказ уровня сдвинул бы всю
    // нумерацию дальше, а вместе с ней и сиды замеров — приёмка меряла бы другую игру.
    const accepted = [];
    const missed = [];

    console.log(`глава ${chapter}: приёмка слотов ${from}..${to}, кандидатов на слот ${attempts}, id с ${idFor(chapter, from, perChapter)}`);
    for (let slot = from; slot <= to; slot++) {
      const id = idFor(chapter, slot, perChapter);
      const cand = generateSlot(chapter, slot, { perChapter, attempts, id });
      if (!cand.ok) {
        missed.push(`  слот ${slot} (#${id}): ${cand.reasons.join("; ")}`);
        continue;
      }
      const level = cand.level;
      accepted.push({ slot, level, cand });
      const goals = level.objectives.map((o) => `${o.type}:${o.count ?? o.target}`).join(" ");
      console.log(
        `  ${String(slot).padStart(2)} → #${level.id} ${(level.name ?? "").padEnd(20)} ${String(level.moves).padStart(2)}х ${goals.padEnd(28)}` +
          ` win ${pct(cand.winRate)} бюджет ${cand.spentRatio === null ? "—" : pct(cand.spentRatio)} ★${cand.stars}` +
          `${cand.burned ? ` свеча#${cand.burned}` : ""}`,
      );
    }

    const body = accepted
      .map(({ slot, level, cand }) =>
        `  // слот ${slot} · ${cand.why.join(" · ")}\n` +
        `  // приёмка: победа ${pct(cand.winRate)}, бюджет ${cand.spentRatio === null ? "—" : pct(cand.spentRatio)}, ★${cand.stars}` +
        `${cand.burned ? `, свеча сожгла ${cand.burned} забегов из замера` : ""}\n` +
        `  ${JSON.stringify(level)},`)
      .join("\n");

    writeFileSync(
      out,
      [
        'import type { LevelDef } from "./types";',
        "",
        "/**",
        " * Принято конвейером: node tools/levelgen.mjs emit --chapter " + chapter + ` --from ${from} --to ${to}`,
        " * Каждый уровень — лучший из кандидатов слота: структуру проверяет levelKit,",
        " * сложность меряет жадный бот на восьми досках по боевому id (сиды замера",
        " * выводятся из него). Числа в комментариях — это тот самый замер; после любой",
        " * правки поля их нужно переснять: node tools/levelgen.mjs verify --file <этот файл>.",
        " * В кампанию принятые строки переносятся в src/game/levelsGenerated.ts; тропу главы",
        " * (уроки по порядку, уровни конвейера вплетены между ними, финал последним)",
        " * собирает weave() в levels.ts, а не порядок в файле.",
        " */",
        `export const GENERATED_CHAPTER_${chapter}: LevelDef[] = [`,
        body,
        "];",
        "",
      ].join("\n"),
    );

    console.log(`\nпринято: ${accepted.length}/${to - from + 1}${accepted.length ? ` (${accepted[0].level.id}..${accepted[accepted.length - 1].level.id})` : ""}`);
    if (missed.length) console.log(`отклонено:\n${missed.join("\n")}`);
    console.log(`TS: ${out}`);
  } else if (mode === "verify") {
    const { auditSeeds } = await vite.ssrLoadModule("/src/game/bot.ts");
    const { SEEDS, seedFor, bandAt, judge, targetAt, rank } = await vite.ssrLoadModule("/src/game/balance.ts");
    const { checkStructure } = await vite.ssrLoadModule("/src/game/levelKit.ts");
    const { globalPosition } = await vite.ssrLoadModule("/src/game/levelgen.ts");
    const { LEVELS } = await vite.ssrLoadModule("/src/game/levels.ts");
    const { readFileSync } = await import("node:fs");

    const file = arg("file", "tools/out/levels-ch1.ts");
    const perChapter = Number(arg("per", 30));
    // Черновик пишется по уровню на строку, поэтому его можно прочитать без
    // сборщика: правка руками не должна зависеть от того, куда файл положат.
    const list = readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line.trim().startsWith("{"))
      .map((line) => JSON.parse(line.trim().replace(/,\s*$/, "")));

    // Слот выводится из id, а не из номера строки: после добора пропущенного
    // слота строки идут не подряд, а коридор зависит от места в кампании.
    const handIds = new Set(LEVELS.filter((l) => l.id < ID_BASE).map((l) => l.id));
    const seen = new Set();
    let passed = 0;
    console.log(`файл: ${file}, уровней: ${list.length}`);
    for (const level of list) {
      const pos = slotOf(level.id, perChapter);
      const dup = handIds.has(level.id) || seen.has(level.id);
      const misplaced = !pos || pos.chapter !== level.chapter;
      seen.add(level.id);
      const structure = checkStructure(level);
      const { wins, winRate } = auditSeeds(level, SEEDS.map((s) => seedFor(level.id, s)));
      const spent = wins.length ? Math.min(...wins.map((w) => w.spent / level.moves)) : null;
      const stars = wins.length ? Math.max(...wins.map((w) => w.stars)) : 0;
      const t = globalPosition(level.chapter, pos?.slot ?? FIRST_SLOT, perChapter);
      const v = judge({ winRate, spentRatio: spent, stars }, bandAt(t));
      const near = rank({ winRate, spentRatio: spent, stars }, targetAt(t));
      const good = v.ok && !structure.length && !dup && !misplaced;
      if (good) passed++;
      console.log(
        ` #${String(level.id).padStart(3)} ${(level.name ?? "").padEnd(20)} ${String(level.moves).padStart(2)}х t=${t.toFixed(2)}` +
          ` win ${pct(winRate).padStart(4)} бюджет ${spent === null ? "—" : pct(spent)} ★${stars}` +
          ` ${good ? "ok" : "брак"}${dup ? " id занят" : ""}${misplaced ? " id не из своей главы" : ""}${structure.length ? ` структура: ${structure.join("; ")}` : ""}${v.ok || structure.length ? "" : ` ${v.reasons.join("; ")}`}${!v.ok ? ` (дистанция ${near})` : ""}`,
      );
    }
    console.log(`\nв коридоре и без структурного брака: ${passed}/${list.length}`);
  } else {
    console.error(`неизвестный режим: ${mode}`);
    process.exitCode = 1;
  }
} finally {
  await vite.close();
}
