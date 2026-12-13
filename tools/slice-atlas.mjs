/**
 * Нарезает сгенерированные AI-листы на отдельные спрайты и собирает атласы Phaser.
 *
 * Белый фон убирается flood-fill'ом от границы, поэтому белые блики *внутри*
 * спрайта выживают — они не соединены с фоном.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, basename } from "node:path";
import { PNG } from "pngjs";

const ROOT = process.cwd();
const RAW = join(ROOT, "raw_atlases");
const OUT_SPRITES = join(ROOT, "public/assets/sprites");
const OUT_ATLAS = join(ROOT, "public/assets/atlas");

/** Список листов: сетка, имена ячеек построчно, целевой размер среза. */
const SHEETS = [
  {
    file: "base_tiles.png",
    cols: 4,
    rows: 2,
    size: 128,
    names: ["tile_apple", "tile_crown", "tile_mirror", "tile_key", "tile_potion", "tile_wand", "tile_rose", null],
    group: "board",
  },
  {
    file: "special_tiles.png",
    cols: 3,
    rows: 2,
    size: 128,
    names: ["sp_rocket_h", "sp_rocket_v", "sp_bomb", "sp_prism", "sp_super", "sp_star"],
    group: "board",
  },
  {
    file: "blockers.png",
    cols: 4,
    rows: 2,
    size: 128,
    names: ["bl_lock", "bl_lock_cracked", "bl_ice", "bl_chains", "bl_crate", "bl_stone", "bl_slime", "bl_bubble"],
    group: "board",
  },
  {
    file: "meta_icons.png",
    cols: 4,
    rows: 3,
    size: 112,
    names: [
      "ic_coin", "ic_star", "ic_heart", "ic_gem",
      "ic_hammer", "ic_swap", "ic_shuffle", "ic_moves",
      "ic_gift", "ic_trophy", "ic_chest", "ic_bolt",
    ],
    group: "icons",
  },
];

function loadPng(path) {
  return PNG.sync.read(readFileSync(path));
}

function borderBackgroundColor(png) {
  const { width: w, height: h, data } = png;
  const bins = new Array(3).fill(0).map(() => new Map());
  const push = (x, y) => {
    const i = (y * w + x) * 4;
    for (let c = 0; c < 3; c++) {
      const v = data[i + c];
      bins[c].set(v, (bins[c].get(v) ?? 0) + 1);
    }
  };
  for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
  for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }
  return bins.map((b) => [...b.entries()].sort((a, z) => z[1] - a[1])[0][0]);
}

/** Заливка фона от границ: возвращает Uint8Array, 1 = фон. */
function floodBackground(png, tol = 46) {
  const { width: w, height: h, data } = png;
  const [br, bg, bb] = borderBackgroundColor(png);
  const isBg = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  let sp = 0;
  const seed = (idx) => {
    if (!isBg[idx]) { isBg[idx] = 1; stack[sp++] = idx; }
  };
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }

  const near = (i) => {
    const d = (data[i] - br) ** 2 + (data[i + 1] - bg) ** 2 + (data[i + 2] - bb) ** 2;
    return d < tol * tol;
  };

  while (sp > 0) {
    const idx = stack[--sp];
    const x = idx % w;
    const y = (idx / w) | 0;
    if (x > 0 && !isBg[idx - 1] && near((idx - 1) * 4)) { isBg[idx - 1] = 1; stack[sp++] = idx - 1; }
    if (x < w - 1 && !isBg[idx + 1] && near((idx + 1) * 4)) { isBg[idx + 1] = 1; stack[sp++] = idx + 1; }
    if (y > 0 && !isBg[idx - w] && near((idx - w) * 4)) { isBg[idx - w] = 1; stack[sp++] = idx - w; }
    if (y < h - 1 && !isBg[idx + w] && near((idx + w) * 4)) { isBg[idx + w] = 1; stack[sp++] = idx + w; }
  }
  return { isBg, bgRgb: [br, bg, bb] };
}

/**
 * Альфа-канал: 0 внутри залитого фона, 255 в теле спрайта, мягкий край там,
 * где тело граничит с фоном. Краевые пиксели дековерятся от белого, иначе
 * вокруг спрайтов остаётся светлая бахрома.
 */
function buildAlpha(png, isBg, bgRgb) {
  const { width: w, height: h, data } = png;
  const alpha = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) alpha[i] = isBg[i] ? 0 : 255;

  const edge = new Uint8Array(w * h);
  const touchesBg = (idx) => {
    const x = idx % w;
    const y = (idx / w) | 0;
    if (x > 0 && isBg[idx - 1]) return true;
    if (x < w - 1 && isBg[idx + 1]) return true;
    if (y > 0 && isBg[idx - w]) return true;
    if (y < h - 1 && isBg[idx + w]) return true;
    return false;
  };
  for (let i = 0; i < w * h; i++) if (alpha[i] === 255 && touchesBg(i)) edge[i] = 1;

  const [br, bgc, bb] = bgRgb;
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    if (edge[i]) {
      const d = Math.sqrt((data[p] - br) ** 2 + (data[p + 1] - bgc) ** 2 + (data[p + 2] - bb) ** 2);
      const a = Math.max(0, Math.min(255, Math.round((d / 46) * 320)));
      alpha[i] = Math.max(140, a);
    }
    if (alpha[i] < 255 && alpha[i] > 0) {
      const a = alpha[i] / 255;
      for (let c = 0; c < 3; c++) {
        const bgc2 = c === 0 ? br : c === 1 ? bgc : bb;
        data[p + c] = Math.max(0, Math.min(255, Math.round((data[p + c] - bgc2 * (1 - a)) / a)));
      }
    }
    data[p + 3] = alpha[i];
  }
  return alpha;
}

function bboxOfCell(png, alpha, x0, y0, x1, y1) {
  const w = png.width;
  let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1, count = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (alpha[y * w + x] > 24) {
        count++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  const area = (x1 - x0) * (y1 - y0);
  if (count / area < 0.02) return null; // пустая ячейка листа
  return { minX, minY, maxX, maxY, fill: count / area };
}

function cropCell(png, alpha, box) {
  const cw = box.maxX - box.minX + 1;
  const ch = box.maxY - box.minY + 1;
  const out = new PNG({ width: cw, height: ch });
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const src = ((box.minY + y) * png.width + (box.minX + x)) * 4;
      const dst = (y * cw + x) * 4;
      out.data[dst] = png.data[src];
      out.data[dst + 1] = png.data[src + 1];
      out.data[dst + 2] = png.data[src + 2];
      out.data[dst + 3] = alpha[(box.minY + y) * png.width + (box.minX + x)];
    }
  }
  return out;
}

/** Билинейное масштабирование — достаточно для даунскейла 1500px -> 128px. */
function resize(src, tw, th) {
  const out = new PNG({ width: tw, height: th });
  const sx = src.width / tw;
  const sy = src.height / th;
  for (let y = 0; y < th; y++) {
    const fy = (y + 0.5) * sy - 0.5;
    const y0 = Math.max(0, Math.floor(fy));
    const y1 = Math.min(src.height - 1, y0 + 1);
    const wy = fy - y0;
    for (let x = 0; x < tw; x++) {
      const fx = (x + 0.5) * sx - 0.5;
      const x0 = Math.max(0, Math.floor(fx));
      const x1 = Math.min(src.width - 1, x0 + 1);
      const wx = fx - x0;
      const d = (y * tw + x) * 4;
      for (let c = 0; c < 4; c++) {
        const p00 = src.data[(y0 * src.width + x0) * 4 + c];
        const p10 = src.data[(y0 * src.width + x1) * 4 + c];
        const p01 = src.data[(y1 * src.width + x0) * 4 + c];
        const p11 = src.data[(y1 * src.width + x1) * 4 + c];
        // Альфу интерполируем в прямом пространстве, цвет — в предумноженном,
        // иначе прозрачные края темнеют.
        let v;
        if (c === 3) {
          v = (p00 * (1 - wx) + p10 * wx) * (1 - wy) + (p01 * (1 - wx) + p11 * wx) * wy;
        } else {
          const w00 = p00 * src.data[(y0 * src.width + x0) * 4 + 3];
          const w10 = p10 * src.data[(y0 * src.width + x1) * 4 + 3];
          const w01 = p01 * src.data[(y1 * src.width + x0) * 4 + 3];
          const w11 = p11 * src.data[(y1 * src.width + x1) * 4 + 3];
          const num = (w00 * (1 - wx) + w10 * wx) * (1 - wy) + (w01 * (1 - wx) + w11 * wx) * wy;
          const den = (src.data[(y0 * src.width + x0) * 4 + 3] * (1 - wx) + src.data[(y0 * src.width + x1) * 4 + 3] * wx) * (1 - wy)
            + (src.data[(y1 * src.width + x0) * 4 + 3] * (1 - wx) + src.data[(y1 * src.width + x1) * 4 + 3] * wx) * wy;
          v = den > 0 ? num / den : 0;
        }
        out.data[d + c] = Math.max(0, Math.min(255, Math.round(v)));
      }
    }
  }
  return out;
}

/** Полочная упаковка: кадры в высоту сортируем и укладываем строками. */
function pack(frames, atlasWidth = 1024, padding = 2) {
  const sorted = [...frames].sort((a, b) => b.height - a.height);
  const rows = [];
  let cx = padding, cy = padding, rowH = 0;
  for (const f of sorted) {
    if (cx + f.width + padding > atlasWidth) {
      cx = padding;
      cy += rowH + padding;
      rowH = 0;
      rows.push(cy);
    }
    f.x = cx;
    f.y = cy;
    cx += f.width + padding;
    rowH = Math.max(rowH, f.height);
  }
  const height = cy + rowH + padding;
  const canvas = new PNG({ width: atlasWidth, height });
  for (const f of sorted) {
    for (let y = 0; y < f.height; y++) {
      for (let x = 0; x < f.width; x++) {
        const s = (y * f.width + x) * 4;
        const d = ((f.y + y) * atlasWidth + (f.x + x)) * 4;
        canvas.data[d] = f.png.data[s];
        canvas.data[d + 1] = f.png.data[s + 1];
        canvas.data[d + 2] = f.png.data[s + 2];
        canvas.data[d + 3] = f.png.data[s + 3];
      }
    }
  }
  return { canvas, frames: sorted };
}

function toPhaserJson(name, width, height, frames) {
  const out = { frames: {}, meta: { image: `${name}.png`, size: { w: width, h: height }, scale: "1" } };
  for (const f of frames) {
    out.frames[f.name] = {
      frame: { x: f.x, y: f.y, w: f.width, h: f.height },
      rotated: false,
      trimmed: true,
      sourceSize: { w: f.width, h: f.height },
      spriteSourceSize: { x: 0, y: 0, w: f.width, h: f.height },
      pivot: { x: 0.5, y: 0.5 },
    };
  }
  return out;
}

mkdirSync(OUT_SPRITES, { recursive: true });
mkdirSync(OUT_ATLAS, { recursive: true });

const byGroup = new Map();
const report = [];

for (const sheet of SHEETS) {
  const src = join(RAW, sheet.file);
  if (!existsSync(src)) {
    console.warn(`пропущен: ${sheet.file}`);
    continue;
  }
  const png = loadPng(src);
  const { isBg, bgRgb } = floodBackground(png);
  const alpha = buildAlpha(png, isBg, bgRgb);
  const cellW = Math.floor(png.width / sheet.cols);
  const cellH = Math.floor(png.height / sheet.rows);
  const frames = [];

  for (let r = 0; r < sheet.rows; r++) {
    for (let c = 0; c < sheet.cols; c++) {
      const i = r * sheet.cols + c;
      const name = sheet.names[i];
      if (!name) continue;
      const box = bboxOfCell(png, alpha, c * cellW, r * cellH, Math.min(png.width, (c + 1) * cellW), Math.min(png.height, (r + 1) * cellH));
      if (!box) {
        report.push(`  ${name.padEnd(18)} ПУСТО`);
        continue;
      }
      const cropped = cropCell(png, alpha, box);
      const side = Math.max(cropped.width, cropped.height);
      const square = new PNG({ width: side, height: side });
      const ox = Math.floor((side - cropped.width) / 2);
      const oy = Math.floor((side - cropped.height) / 2);
      for (let y = 0; y < cropped.height; y++) {
        for (let x = 0; x < cropped.width; x++) {
          const s = (y * cropped.width + x) * 4;
          const d = ((y + oy) * side + (x + ox)) * 4;
          square.data[d] = cropped.data[s];
          square.data[d + 1] = cropped.data[s + 1];
          square.data[d + 2] = cropped.data[s + 2];
          square.data[d + 3] = cropped.data[s + 3];
        }
      }
      const final = resize(square, sheet.size, sheet.size);
      writeFileSync(join(OUT_SPRITES, `${name}.png`), PNG.sync.write(final));
      frames.push({ name, width: sheet.size, height: sheet.size, png: final });
      report.push(`  ${name.padEnd(18)} ${sheet.size}px  заполнение ${(box.fill * 100).toFixed(1)}%`);
    }
  }

  if (!byGroup.has(sheet.group)) byGroup.set(sheet.group, []);
  byGroup.get(sheet.group).push(...frames);
}

for (const [group, frames] of byGroup) {
  const { canvas, frames: placed } = pack(frames, 1024);
  const pngPath = join(OUT_ATLAS, `${group}.png`);
  const jsonPath = join(OUT_ATLAS, `${group}.json`);
  writeFileSync(pngPath, PNG.sync.write(canvas));
  writeFileSync(jsonPath, JSON.stringify(toPhaserJson(group, canvas.width, canvas.height, placed), null, 2));
  console.log(`атлас ${group}: ${placed.length} кадров, ${canvas.width}x${canvas.height}`);
}

console.log(`\nисточник фона: rgb(${borderBackgroundColor(loadPng(join(RAW, SHEETS[0].file))).join(", ")})`);
console.log(report.join("\n"));
console.log(`\nготово → ${basename(OUT_ATLAS)} + ${basename(OUT_SPRITES)}`);
