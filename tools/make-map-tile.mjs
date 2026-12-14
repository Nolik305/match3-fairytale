/**
 * Делает из сгенерированного листа главы бесшовный вертикальный тайл фона карты.
 *
 * Модель выдаёт рисунок с заметным периодом повторения, поэтому тайл кроится по
 * найденному периоду, а остаток шва гасится аддитивной затухающей поправкой:
 * верхняя полоса получает ровно ту разницу, которая отделяет её от последней
 * строки, и к концу полосы сливается с оригиналом.
 *
 * Заодно тайл сам себя описывает: из пикселей снимаются линия тропы и карта
 * типов земли, и уезжают в src/ui/mapTrail.ts. Узлы уровней и декор ставятся по
 * этим данным, а не по синусу — иначе фишки гуляют по газону мимо нарисованной
 * дорожки, а деревья липнут поверх воды и кустов.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";

const ROOT = process.cwd();
const NAME = process.argv[2] ?? "chapter1_garden";
const OUT_W = Number(process.argv[3] ?? 512);
const BAND = 20;

const src = join(ROOT, "raw_atlases", `${NAME}.png`);
const png = PNG.sync.read(readFileSync(src));
const { width: W, height: H, data } = png;

/** Строка как усреднённый по горизонтали профиль яркости + цвета колонок. */
const COLS = 160;
const step = Math.max(1, Math.floor(W / COLS));
const rows = [];
for (let y = 0; y < H; y++) {
  const v = new Float32Array(COLS * 3);
  for (let c = 0; c < COLS; c++) {
    const p = (y * W + c * step) * 4;
    v[c * 3] = data[p];
    v[c * 3 + 1] = data[p + 1];
    v[c * 3 + 2] = data[p + 2];
  }
  rows.push(v);
}

const cost = (a, b) => {
  const x = rows[a], y = rows[b];
  let s = 0;
  for (let i = 0; i < x.length; i++) s += Math.abs(x[i] - y[i]);
  return s / x.length;
};

let period = 0;
let best = Infinity;
for (let p = Math.floor(H * 0.22); p <= Math.floor(H * 0.62); p++) {
  let s = 0;
  let n = 0;
  for (let y = 0; y + p < H; y += 3) { s += cost(y, y + p); n++; }
  const avg = s / n;
  if (avg < best) { best = avg; period = p; }
}

let cut = 0;
let cutCost = Infinity;
for (let o = 0; o < period; o += 2) {
  const c = cost(o, o + period - 1);
  if (c < cutCost) { cutCost = c; cut = o; }
}

const tile = new PNG({ width: W, height: period });
for (let y = 0; y < period; y++) {
  for (let x = 0; x < W; x++) {
    const s = ((cut + y) * W + x) * 4;
    const d = (y * W + x) * 4;
    for (let c = 0; c < 4; c++) tile.data[d + c] = png.data[s + c];
  }
}

const seam = (a, b) => {
  let s = 0;
  for (let x = 0; x < W; x++) {
    for (let c = 0; c < 3; c++) s += Math.abs(tile.data[(a * W + x) * 4 + c] - tile.data[(b * W + x) * 4 + c]);
  }
  return s / (W * 3);
};

const before = seam(period - 1, 0);
const delta = new Float32Array(W * 3);
for (let x = 0; x < W; x++) {
  for (let c = 0; c < 3; c++) delta[x * 3 + c] = tile.data[((period - 1) * W + x) * 4 + c] - tile.data[x * 4 + c];
}
for (let y = 0; y < BAND; y++) {
  const k = 1 - y / (BAND - 1);
  for (let x = 0; x < W; x++) {
    for (let c = 0; c < 3; c++) {
      const p = (y * W + x) * 4 + c;
      tile.data[p] = Math.max(0, Math.min(255, Math.round(tile.data[p] + delta[x * 3 + c] * k)));
    }
  }
}
const after = seam(period - 1, 0);

const scale = OUT_W / W;
const outH = Math.round(period * scale);
const out = new PNG({ width: OUT_W, height: outH });
for (let y = 0; y < outH; y++) {
  const fy = (y + 0.5) / scale - 0.5;
  const y0 = Math.max(0, Math.min(period - 1, Math.floor(fy)));
  const y1 = Math.max(0, Math.min(period - 1, y0 + 1));
  const wy = Math.max(0, Math.min(1, fy - y0));
  for (let x = 0; x < OUT_W; x++) {
    const fx = (x + 0.5) / scale - 0.5;
    const x0 = Math.max(0, Math.min(W - 1, Math.floor(fx)));
    const x1 = Math.max(0, Math.min(W - 1, x0 + 1));
    const wx = Math.max(0, Math.min(1, fx - x0));
    for (let c = 0; c < 4; c++) {
      const at = (yy, xx) => tile.data[(yy * W + xx) * 4 + c];
      const v = (at(y0, x0) * (1 - wx) + at(y0, x1) * wx) * (1 - wy) + (at(y1, x0) * (1 - wx) + at(y1, x1) * wx) * wy;
      out.data[(y * OUT_W + x) * 4 + c] = Math.round(v);
    }
  }
}

const dir = join(ROOT, "public/assets/map");
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, `${NAME}.png`), PNG.sync.write(out));

const prev = new PNG({ width: OUT_W, height: outH * 2 });
for (let copy = 0; copy < 2; copy++) {
  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < OUT_W; x++) {
      const s = (y * OUT_W + x) * 4;
      const d = ((y + copy * outH) * OUT_W + x) * 4;
      for (let c = 0; c < 4; c++) prev.data[d + c] = out.data[s + c];
    }
  }
}
const preview = join(tmpdir(), "map-tile-preview.png");
writeFileSync(preview, PNG.sync.write(prev));

/* ---------- съём тропы и типов земли с готового тайла ---------- */

/**
 * Тропа тёплого песка (сад, башня, лес, пещера) и холодного лунного камня
 * (замок теней) — сигнатура задаётся на лист, иначе лавандовая дорожка
 * последней главы не находится вовсе.
 */
const PATH_TESTS = {
  chapter5_shadow: (r, g, b) => r > 150 && g > 140 && b > 165 && b >= r && Math.max(r, g, b) - Math.min(r, g, b) < 75,
};
const isPath = PATH_TESTS[NAME] ?? ((r, g, b) => r > 200 && g > 185 && b < 190 && r - b > 40);

const cls = (x, y) => {
  const p = (y * OUT_W + x) * 4;
  const r = out.data[p];
  const g = out.data[p + 1];
  const b = out.data[p + 2];
  // тропа раньше воды: лавандовая дорожка формально «синее красного», но это тропа;
  // вода — только насыщенный голубой (b и g заметно больше r), иначе розовый
  // газон главы 2 целиком читался бы прудом и декор негде было бы сажать.
  if (isPath(r, g, b)) return "#";
  if (b > r + 30 && g > r + 30 && b > 140) return "~"; // вода
  if (r < 120 && g < 130 && b < 120) return "X"; // тёмная листва
  return "."; // трава
};

const SAMPLES = 72;
const trail = [];
const half = [];
let cx0 = 0.5;
let hw0 = 0.1;
for (let s = 0; s < SAMPLES; s++) {
  const y = Math.min(outH - 1, Math.round(((s + 0.5) * outH) / SAMPLES));
  let best = null;
  let start = -1;
  for (let x = 0; x <= OUT_W; x++) {
    const on = x < OUT_W && cls(x, y) === "#";
    if (on && start < 0) start = x;
    if (!on && start >= 0) {
      if (!best || x - start > best.len) best = { len: x - start, a: start, b: x - 1 };
      start = -1;
    }
  }
  if (best && best.len >= 6) {
    cx0 = (best.a + best.b) / 2 / OUT_W;
    hw0 = Math.max(0.04, (best.b - best.a) / 2 / OUT_W);
  }
  trail.push(cx0);
  half.push(hw0);
}
// тайл замкнут по вертикали, поэтому сглаживание круговое: иначе на шве тропа «ломается»
const smooth = (arr, rad) =>
  arr.map((_, i) => {
    let s = 0;
    for (let k = -rad; k <= rad; k++) s += arr[(i + k + arr.length) % arr.length];
    return s / (rad * 2 + 1);
  });
const trailS = smooth(trail, 2).map((v) => +v.toFixed(4));
const halfS = smooth(half, 3).map((v) => +v.toFixed(4));

const GCOLS = 24;
const GROWS = 48;
let ground = "";
for (let ry = 0; ry < GROWS; ry++) {
  for (let cx = 0; cx < GCOLS; cx++) {
    const bins = {};
    for (let k = 0; k < 9; k++) {
      const x = Math.min(OUT_W - 1, Math.floor(((cx + (k % 3 + 0.5) / 3) * OUT_W) / GCOLS));
      const y = Math.min(outH - 1, Math.floor(((ry + (((k / 3) | 0) + 0.5) / 3) * outH) / GROWS));
      const c = cls(x, y);
      bins[c] = (bins[c] || 0) + 1;
    }
    ground += Object.entries(bins).sort((a, z) => z[1] - a[1])[0][0];
  }
}

const TRAILS_FILE = join(ROOT, "src/ui/mapTrails.json");
const store = existsSync(TRAILS_FILE) ? JSON.parse(readFileSync(TRAILS_FILE, "utf8")) : {};
store[NAME] = { outW: OUT_W, outH, cols: GCOLS, rows: GROWS, ground, trail: trailS, half: halfS };
writeFileSync(TRAILS_FILE, JSON.stringify(store));

console.log(`${NAME}: период ${period}px, раскрой с y=${cut}, выход ${OUT_W}x${outH}`);
console.log(`шов до ${before.toFixed(2)} → после ${after.toFixed(2)}, средний соседний ряд ${best.toFixed(2)}`);
console.log(
  `тропа: центр ${(Math.min(...trailS) * 100).toFixed(0)}-${(Math.max(...trailS) * 100).toFixed(0)}% ширины, ` +
    `полувал ${(Math.min(...halfS) * 100).toFixed(0)}-${(Math.max(...halfS) * 100).toFixed(0)}%, ` +
    `земля: ${(ground.split(".").length - 1)} трава / ${(ground.split("#").length - 1)} тропа / ${(ground.split("~").length - 1)} вода / ${(ground.split("X").length - 1)} листва`
);
console.log(`→ ${join("public/assets/map", `${NAME}.png`)}  превью: ${preview}`);
console.log(`→ ${join("src/ui", "mapTrails.json")}`);
