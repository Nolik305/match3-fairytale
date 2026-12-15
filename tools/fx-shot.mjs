/**
 * Живая проверка спрайтовых эффектов: вход в уровень, зарядка спецфишек,
 * каскад от молотка, серия стоп-кадров по ходу вспышек + учёт объектов.
 * Профиль — временный, сейв не трогаем. Запуск: node tools/fx-shot.mjs [url] [уровень]
 */

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = process.argv[2] ?? "http://localhost:5183/";
const LEVEL = Number(process.argv[3] ?? 8);
const OUT = join(tmpdir(), "match3-fx");
const PORT = 9354;

mkdirSync(OUT, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), "chrome-cdp-"));
const chrome = spawn(
  CHROME,
  [`--headless=new`, `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--window-size=390,844", "about:blank"],
  { stdio: "ignore" },
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.next = 1;
    this.pending = new Map();
    this.events = [];
    ws.addEventListener("message", (m) => {
      const msg = JSON.parse(m.data);
      if (msg.method) this.events.push(msg);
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

for (let i = 0; i < 80; i++) {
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
async function waitFor(expression, timeout = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await evalJs(expression)) return true;
    await sleep(100);
  }
  return false;
}

await cdp.send("Runtime.enable");
await cdp.send("Log.enable");
await cdp.send("Page.enable");
await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await cdp.send("Page.navigate", { url: URL });
await waitFor(`document.querySelectorAll('.node').length > 0`);
await sleep(800);

// Вход в нужный уровень: узел с подписью уровня или последний открытый.
console.log("узлы:", await evalJs(`document.querySelectorAll('.node').length`), "кнопки:", await evalJs(`[...document.querySelectorAll('button')].map(b=>b.textContent.trim()).slice(0,12).join("|")`));
await evalJs(`[...document.querySelectorAll('.node:not(.node-lock)')].pop()?.click()`);
await waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent.includes('Играть'))`, 8000);
console.log("после клика по узлу:", await evalJs(`[...document.querySelectorAll('button')].map(b=>b.textContent.trim()).slice(0,12).join("|")`));
await evalJs(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Играть')).click()`);
const ready = await waitFor(`(() => { const g = window.__match3?.game; if (!g) return false; const s = g.scene.getScene('game'); return s.sys.isActive() && s.children.list.length > 20; })()`);
console.log("сцена готова:", ready);

console.log("анимации:", await evalJs(`(() => { const s = window.__match3.game.scene.getScene('game');
  return { pop: s.anims.exists("fx-pop"), blast: s.anims.exists("fx-blast"), texPop: s.textures.exists("fx_pop_seq"), texBlast: s.textures.exists("fx_blast_seq") }; })()`));

const boom = await evalJs(`(async () => {
  const g = window.__match3.game; const s = g.scene.getScene('game'); const b = s.run.board;
  const mid = { r: b.rows >> 1, c: b.cols >> 1 };
  const put = (dr, dc, k) => { const cell = b.cells[(mid.r + dr) * b.cols + mid.c + dc]; if (cell) cell.special = k; };
  put(0, 0, "bomb"); put(1, 0, "rocketH"); put(0, 1, "super"); put(1, 1, "prism");
  s.syncBoard(false);
  await new Promise((r) => setTimeout(r, 200));
  void s.fireBooster("hammer", mid);
  const peek = () => ({
    objects: s.children.list.length,
    tweens: s.tweens.getTweens().length,
    animating: s.children.list.filter((o) => o.anims && o.anims.isPlaying).length,
  });
  const out = [];
  for (let i = 0; i < 10; i++) { await new Promise((r) => setTimeout(r, 130)); out.push(peek()); }
  return out; })()`, true);
console.log("каскад, каждые 130 мс:", JSON.stringify(boom));

// Стоп-кадры прямо по каскаду: ловим фазы вспышек флапбука.
await evalJs(`(() => { const g = window.__match3.game; const s = g.scene.getScene('game'); s.scene.restart(); })()`);
await sleep(1600);
await evalJs(`(() => { const g = window.__match3.game; const s = g.scene.getScene('game'); const b = s.run.board;
  const mid = { r: b.rows >> 1, c: b.cols >> 1 };
  const put = (dr, dc, k) => { const cell = b.cells[(mid.r + dr) * b.cols + mid.c + dc]; if (cell) cell.special = k; };
  put(0, 0, "bomb"); put(1, 0, "rocketH"); put(0, 1, "super");
  s.syncBoard(false); void s.fireBooster("hammer", mid); })()`);
for (const [name, ms] of [["boom-150", 150], ["boom-350", 200], ["boom-600", 250], ["boom-1000", 400]]) {
  await sleep(ms);
  console.log("кадр:", await shot(name));
}
chrome.kill();

const errors = cdp.events.filter((e) => e.method === "Log.entryAdded" && e.params.entry.level === "error");
console.log("ошибки консоли:", errors.length ? errors.map((e) => e.params.entry.text).join(" | ") : "нет");
process.exit(0);
