/**
 * Стоп-кадр активации спецфишек: подсовываем на доске готовую спецфишку,
 * свопаем её с соседом и замораживаем цикл в разгар эффекта (как fx-shot,
 * только цель — заряд + характерный луч/взрыв, а не просто разлёт фишек).
 * Запуск: node tools/fire-shot.mjs [url] [уровень] [каталог]
 */

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = process.argv[2] ?? "http://localhost:5183/";
const LEVEL = Number(process.argv[3] ?? 8);
const OUT = process.argv[4] ?? join(tmpdir(), "match3-fireshot");
const PORT = 9347;
const SPECIALS = ["rocketH", "rocketV", "bomb", "super", "prism"];

mkdirSync(OUT, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), "chrome-cdp-"));
const chrome = spawn(
  CHROME,
  ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--enable-unsafe-swiftshader", "--hide-scrollbars", "--window-size=390,844", "about:blank"],
  { stdio: "ignore" },
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.next = 1;
    this.pending = new Map();
    ws.addEventListener("message", (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = this.next++;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
}

for (let i = 0; i < 60; i++) {
  try {
    if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break;
  } catch { /* стартует */ }
  await sleep(250);
}
const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const ws = new WebSocket(list.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener("open", resolve, { once: true });
  ws.addEventListener("error", reject, { once: true });
});
const cdp = new Cdp(ws);
const evalJs = async (expression, awaitPromise = false) => {
  const res = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise });
  if (res.exceptionDetails) throw new Error(`eval: ${JSON.stringify(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text)}`);
  return res.result.value;
};
async function shot(name, clip) {
  const params = clip ? { format: "png", clip: { ...clip, scale: 2 } } : { format: "png" };
  const { data } = await cdp.send("Page.captureScreenshot", params);
  const file = join(OUT, `${name}.png`);
  writeFileSync(file, Buffer.from(data, "base64"));
  return file;
}

await cdp.send("Runtime.enable");
await cdp.send("Page.enable");
await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
  source: `localStorage.setItem('skaz-kristally:save:v1', JSON.stringify({ v: 1, level: ${LEVEL}, coins: 300, gems: 5, energy: 5, sound: false, music: false }));`,
});
await cdp.send("Page.navigate", { url: URL });

async function waitFor(expression, timeout = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await evalJs(expression)) return true;
    await sleep(200);
  }
  return false;
}

await waitFor(`document.querySelectorAll('.node').length > 0`);
await evalJs(`[...document.querySelectorAll('.node:not(.node-lock)')].pop().click()`);
await sleep(600);
await evalJs(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Играть')).click()`);
const ready = await waitFor(`window.__match3?.game?.scene?.isActive('game') ?? false`);
console.log(`уровень ${LEVEL}, сцена готова:`, ready);
if (!ready) { chrome.kill(); process.exit(1); }

// Обёртка TimeStep: не нужна — снимем серию кадров по таймеру, пока цикл жив.

// Рамка эффекта по всем fx_* + поднятым спрайтам — для крупного плана.
const FXBOX = `(() => { const g = window.__match3.game; const s = g.scene.getScene('game');
  const cv = g.canvas.getBoundingClientRect();
  const sx = cv.width / g.scale.width, sy = cv.height / g.scale.height;
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, n = 0;
  for (const o of s.children.list) {
    if (!(o.active && o.alpha > 0.05)) continue;
    const isFx = o.texture && String(o.texture.key).startsWith('fx_');
    const isCharged = o.depth >= 15;
    if (!isFx && !isCharged) continue;
    n++;
    x0 = Math.min(x0, o.x - o.displayWidth / 2); y0 = Math.min(y0, o.y - o.displayHeight / 2);
    x1 = Math.max(x1, o.x + o.displayWidth / 2); y1 = Math.max(y1, o.y + o.displayHeight / 2);
  }
  if (!n) return null;
  const pad = 30;
  return { x: cv.left + (x0 - pad) * sx, y: cv.top + (y0 - pad) * sy, width: (x1 - x0 + pad * 2) * sx, height: (y1 - y0 + pad * 2) * sy, n }; })()`;

let caught = 0;
for (const kind of SPECIALS) {
  // Спецфишки (кроме призмы/звезды) детонируют только от матча, поэтому бьём
  // молотком: движок сам ставит спецфишку в очередь взрыва, а сцена играет
  // штатный проигрыватель событий — тот же, что видит игрок.
  const started = await evalJs(`(async () => {
    const s = window.__match3.game.scene.getScene('game');
    const t0 = Date.now();
    while (s.busy && Date.now() - t0 < 8000) await new Promise(r => setTimeout(r, 40));
    const b = s.run.board;
    let best = null, bestD = 1e9;
    for (let r = 1; r < b.rows - 1; r++) {
      for (let c = 1; c < b.cols - 1; c++) {
        const x = b.cells[r * b.cols + c];
        if (!x || x.blocker || x.immutable || x.ingredient) continue;
        const d = Math.abs(r - (b.rows >> 1)) + Math.abs(c - (b.cols >> 1));
        if (d < bestD) { bestD = d; best = { r, c }; }
      }
    }
    if (!best) return false;
    const cell = b.cells[best.r * b.cols + best.c];
    cell.special = ${JSON.stringify(kind)};
    s.syncBoard(false);
    await new Promise(res => setTimeout(res, 150));
    void s.fireBooster("hammer", best);
    return true; })()`, true);
  if (!started) { console.log(`${kind}: не удалось поставить`); continue; }
  let lastAt = 0;
  for (const at of [300, 520, 700, 900, 1200, 1600]) {
    await sleep(Math.max(0, at - lastAt));
    lastAt = at;
    const bbox = await evalJs(FXBOX);
    await shot(`${kind}-t${at}`, bbox ? { x: Math.max(0, bbox.x), y: Math.max(0, bbox.y), width: bbox.width, height: bbox.height } : undefined);
    console.log(`${kind} @${at}мс: партиклов ${bbox ? bbox.n : "0"}`);
  }
  caught++;
  // Догоняем каскад до состояния покоя перед следующим экспериментом.
  await evalJs(`(async () => { const s = window.__match3.game.scene.getScene('game');
    const t0 = Date.now(); while (s.busy && Date.now() - t0 < 8000) await new Promise(r => setTimeout(r, 40)); return true; })()`, true);
}
console.log(caught ? `поймано активаций: ${caught}/${SPECIALS.length}` : "ни одна активация не снята");
chrome.kill();
process.exit(0);
