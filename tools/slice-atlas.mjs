/**
 * Нарезает сгенерированные AI-листы на отдельные спрайты и собирает атласы Phaser.
 *
 * Белый фон убирается flood-fill'ом от границы, поэтому белые блики *внутри*
 * спрайта выживают — они не соединены с фоном. Лист с `atlas: false` даёт только
 * файлы в public/assets/sprites (декор карты нужен DOM, а не Phaser).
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
    // Заклятая свеча: blockers.png заполнен восемью блокерами, поэтому свеча
    // едет отдельным листом. Нижний кадр — фитиль на исходе, пламя огарком.
    file: "blockers2.png",
    cols: 2,
    rows: 1,
    size: 128,
    names: ["bl_candle", "bl_candle_low"],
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
  {
    // Иконки главного меню: колесо, шестерня, подиум лидеров, замок и терем.
    file: "meta_icons2.png",
    cols: 3,
    rows: 2,
    size: 112,
    names: ["ic_wheel", "ic_settings", "ic_leaders", "ic_lock", "ic_terem", null],
    group: "icons",
  },
  {
    // Награды мета-слоя: короны (валюта), стрик, щит защиты, ключ чертога,
    // кошели жалованья и медаль зала славы.
    file: "meta_icons3.png",
    cols: 3,
    rows: 2,
    size: 112,
    names: ["ic_crown", "ic_flame", "ic_shield", "ic_key", "ic_pouch", "ic_medal"],
    group: "icons",
  },
  {
    // Портреты рассказчиков сюжетных вставок: золотые медальоны, лица читаемы
    // в диалоговом окне на 96–120px.
    file: "story_portraits.png",
    cols: 3,
    rows: 2,
    size: 128,
    names: ["ic_firebird", "ic_koschei", "ic_princess", "ic_yaga", "ic_dragon", "ic_cat"],
    group: "icons",
  },
  {
    // Русские чудища по обочине тропы: по одному на главу, живут в DOM-карте.
    file: "monsters.png",
    cols: 5,
    rows: 1,
    size: 176,
    names: ["mo_vodyanoy", "mo_soloy", "mo_kikimora", "mo_gorynych", "mo_likho"],
    group: "decor",
    atlas: false,
    grounded: true,
  },
];

/**
 * Тонировка чудища под палитру его главы: средний тон/насыщенность/светлота
 * замера (tools/out/style-fit.mjs) сверяются со средним декором главы. Тёплые
 * пиксели доворачиваются к тону главы (pull), остальные параметры — множитель
 * насыщенности и градиент светлоты. Водяной и Горыныч уже сидят в палитре глав
 * 1 и 4, поэтому их здесь нет.
 */
const TINTS = {
  // Башня: серо-зелёный птичий силуэт против насыщенного камня — поднять цвет и свет.
  mo_soloy: { hue: 8, sat: 4, litMul: 0.5, litAdd: 0.26 },
  // Лес: kikimora темнее и тусклее соснового декора — поднять свет и цвет.
  mo_kikimora: { hue: 10, sat: 1.5, litMul: 0.68, litAdd: 0.13 },
  // Замок теней: тёплое лихо против холодного фиолетового камня — довернуть тон.
  mo_likho: { pull: 230, sat: 1.4, litMul: 0.62, litAdd: 0.15 },
};

const rgbToHsl = (r, g, b) => {
  r /= 255;
  g /= 255;
  b /= 255;
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h = 0;
  if (mx === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (mx === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return [h * 360, s, l];
};

const hslToRgb = (h, s, l) => {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const [r, g, b] =
    hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
  const m = l - c / 2;
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
};

function tintSprite(png, t) {
  const { width: w, height: h, data } = png;
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    if (data[p + 3] === 0) continue;
    let [hh, s, l] = rgbToHsl(data[p], data[p + 1], data[p + 2]);
    const warm = hh < 90 || hh > 330;
    if (t.pull !== undefined && warm) hh = (hh + (((t.pull - hh + 540) % 360) - 180)) % 360;
    if (t.hue) hh = (hh + t.hue) % 360;
    if (t.sat) s = Math.min(0.88, s * t.sat);
    if (t.litMul !== undefined) l = Math.max(0, Math.min(1, l * t.litMul + t.litAdd));
    const [r, g, b] = hslToRgb(hh, s, l);
    data[p] = Math.round(r);
    data[p + 1] = Math.round(g);
    data[p + 2] = Math.round(b);
  }
}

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

/**
 * Посадка объекта в землю: контактная тень-овал под низом, нижняя кромка
 * притапливается в газон и цвет graded по высоте (верх светлее и теплее, низ
 * уходит в зелень фона). Вырезанный из листа объект без этого читается наклейкой.
 */
function groundSprite(png) {
  const { width: w, height: h, data } = png;
  let minX = w, maxX = -1, minY = h, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 200) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return png;
  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  const cx = (minX + maxX) / 2;
  const cy = maxY - bh * 0.02;
  const rx = bw * 0.56;
  const ry = Math.max(4, bw * 0.15);
  const sr = 18;
  const sg = 52;
  const sb = 26;

  for (let y = 0; y < h; y++) {
    // град: сверху немного подсвечиваем, снизу уводим в цвет травы
    const t = (y - minY) / Math.max(1, bh - 1);
    const k = Math.max(0, Math.min(1, t));
    const gr = 1.05 - 0.2 * k;
    const gg = 1.03 - 0.1 * k;
    const gb = 0.99 - 0.22 * k;
    const melt = k > 0.86 ? 1 - ((k - 0.86) / 0.14) * 0.45 : 1;
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const body = data[p + 3] / 255;
      let a = body * melt;
      let r = data[p];
      let g = data[p + 1];
      let b = data[p + 2];

      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < 1.35) {
        const sa = 0.36 * Math.max(0, Math.min(1, (1.35 - d) / 0.75)) * (1 - a);
        if (sa > 0) {
          const na = a + sa;
          r = (r * a + sr * sa) / na;
          g = (g * a + sg * sa) / na;
          b = (b * a + sb * sa) / na;
          a = na;
        }
      }

      if (a > 0) {
        data[p] = Math.max(0, Math.min(255, Math.round(r * gr)));
        data[p + 1] = Math.max(0, Math.min(255, Math.round(g * gg)));
        data[p + 2] = Math.max(0, Math.min(255, Math.round(b * gb)));
      }
      data[p + 3] = Math.max(0, Math.min(255, Math.round(a * 255)));
    }
  }
  return png;
}

/** Полочная упаковка: кадры в высоту сортируем и укладываем строками. */function pack(frames, atlasWidth = 1024, padding = 2) {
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
      // Под контактную тень нужен запас по низу кадра, иначе тень резалась краем.
      const pad = sheet.grounded ? Math.round(sheet.size * 0.18) : 0;
      const side = Math.max(cropped.width, cropped.height) + pad;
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
      if (TINTS[name]) tintSprite(final, TINTS[name]);
      if (sheet.grounded) groundSprite(final);
      // Личный PNG нужен только листам без атласа: чудища едут в DOM как <img>,
      // а кадры атласных групп уже упакованы в atlas/*.png — дубли мёртвый вес.
      if (sheet.atlas === false) writeFileSync(join(OUT_SPRITES, `${name}.png`), PNG.sync.write(final));
      frames.push({ name, width: sheet.size, height: sheet.size, png: final });
      report.push(`  ${name.padEnd(18)} ${sheet.size}px  заполнение ${(box.fill * 100).toFixed(1)}%`);
    }
  }

  if (sheet.atlas === false) continue;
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
