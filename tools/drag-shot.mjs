/**
 * Проверка перетаскивания: пальцем тянем фишку к соседу и снимаем три кадра —
 * в начале хвата (подъём), на середине (толчок соседа) и после порога
 * фиксации (своп уже пошёл без отпускания). Запуск:
 * node tools/drag-shot.mjs [url] [уровень] [каталог]
 */

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = process.argv[2] ?? "http://localhost:5183/";
const LEVEL = Number(process.argv[3] ?? 8);
const OUT = process.argv[4] ?? join(tmpdir(), "match3-dragshot");
const PORT = 9350;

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
async function shot(name) {
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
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
console.log("сцена готова:", ready);
if (!ready) { chrome.kill(); process.exit(1); }

// Координаты страницы для двух соседних по горизонтали свободных клеток.
const pair = await evalJs(`(() => {
  const g = window.__match3.game; const s = g.scene.getScene('game');
  const cv = g.canvas.getBoundingClientRect();
  const sx = cv.width / g.scale.width, sy = cv.height / g.scale.height;
  const b = s.run.board;
  for (let r = 1; r < b.rows - 1; r++) {
    for (let c = 1; c < b.cols - 2; c++) {
      const a = b.cells[r * b.cols + c], d = b.cells[r * b.cols + c + 1];
      if (!a || !d || a.blocker || d.blocker || a.immutable || d.immutable) continue;
      const p = (cc) => ({ x: cv.left + (s.originX + cc * s.cell + s.cell / 2) * sx, y: cv.top + (s.originY + r * s.cell + s.cell / 2) * sy });
      return { from: p(c), to: p(c + 1), cell: s.cell * sx };
    }
  }
  return null; })()`);
if (!pair) { console.log("нет пары свободных клеток"); chrome.kill(); process.exit(1); }

const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });

// Хват.
await touch("touchStart", pair.from.x, pair.from.y);
await sleep(120);
// Чуть сдвигаем, чтобы сцена «подняла» фишку, и ждём подъёма.
await touch("touchMove", pair.from.x + pair.cell * 0.2, pair.from.y);
await sleep(160);
console.log("подъём:", await shot("1-lift"));
// Середина: фишка тянется за пальцем, сосед выдавлен.
await touch("touchMove", pair.from.x + pair.cell * 0.42, pair.from.y);
await sleep(160);
console.log("толчок:", await shot("2-push"));
// Порог фиксации: свои намерения сцена решает сама, не дожидаясь отпускания.
await touch("touchMove", pair.from.x + pair.cell * 0.62, pair.from.y);
await sleep(160);
const mid = await evalJs(`(() => { const s = window.__match3.game.scene.getScene('game');
  return { busy: s.busy, drag: !!s.dragSprite }; })()`);
console.log("после порога (своп идёт без отпускания):", mid);
console.log("фиксация:", await shot("3-commit"));
await touch("touchEnd", pair.from.x + pair.cell * 0.62, pair.from.y);
await sleep(900);
console.log("итог:", await shot("4-after"));
chrome.kill();
process.exit(0);
