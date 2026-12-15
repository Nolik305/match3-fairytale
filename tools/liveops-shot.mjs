/**
 * Стоп-кадры живых акций: витрина карты с новыми плитками, кручение колеса
 * (бесплатный спин + выигрыш), подсказка «Лидеров» вне VK и запуск ивент-уровня.
 * Профиль — временный, реальный сейв не трогаем. Запуск:
 * node tools/liveops-shot.mjs [url] [каталог]
 */

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = process.argv[2] ?? "http://localhost:5183/";
const OUT = process.argv[3] ?? join(tmpdir(), "match3-liveops");
const PORT = 9351;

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
const click = (text) =>
  evalJs(`[...document.querySelectorAll('button')].find(b => b.textContent.includes(${JSON.stringify(text)}))?.click() ?? false`);
async function waitFor(expression, timeout = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await evalJs(expression)) return true;
    await sleep(200);
  }
  return false;
}

await cdp.send("Runtime.enable");
await cdp.send("Page.enable");
await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
await cdp.send("Page.navigate", { url: URL });
await waitFor(`document.body && [...document.querySelectorAll('button')].some(b => b.textContent.includes('Колесо'))`);
await sleep(600);
console.log("карта:", await shot("1-map"));
console.log("плитки:", await evalJs(`[...document.querySelectorAll('header button')].map(b => b.textContent.trim()).join(" | ")`));

// Колесо: бесплатный спин, ждём остановку (~3.6с) + выдачу награды.
await click("Колесо");
await waitFor(`document.body.textContent.includes('Колесо фей')`);
await sleep(400);
console.log("колесо открыто:", await shot("2-wheel"));
const gemsBefore = await evalJs(`JSON.parse(localStorage['skaz-kristally:save:v1']).gems ?? 5`);
await click("Крутить бесплатно");
await sleep(4300);
const meta = await evalJs(`(() => { const m = JSON.parse(localStorage['skaz-kristally:save:v1']); return { wheelDay: m.wheelDay, coins: m.coins, gems: m.gems, energy: m.energy }; })()`);
console.log("сейв после спина (до: gems", gemsBefore, "):", meta);
console.log("выигрыш:", await shot("3-prize"));
// Закрытие по крестику Sheets: кнопка с aria-label или «закрыть» — жмём оверлей-ESC.
await evalJs(`document.querySelector('[aria-label="Закрыть"], .sheet-close')?.click()`);
await sleep(300);

// Лидеры вне VK: открывается «Зал славы», нативная таблица — только подсказка.
await click("Лидеры");
await sleep(500);
console.log("зал славы:", await evalJs(`document.body.textContent.includes('Герои недели')`));
console.log("таблица:", await shot("4-leaders"));
await click("Таблица VK");
await click("Открыть таблицу VK");
await sleep(600);
console.log("подсказка:", await evalJs(`document.body.textContent.includes('Таблица открывается только внутри VK')`));
await evalJs(`document.querySelector('[aria-label="Закрыть"], .sheet-close')?.click()`);
await sleep(300);

// Терем дня: запускаем ивент-уровень и входим в игру.
await click("Терем дня");
await waitFor(`document.body.textContent.includes('Ивент-день') || [...document.querySelectorAll('button')].some(b => b.textContent.includes('Играть'))`);
await sleep(500);
await click("Играть");
const ready = await waitFor(`window.__match3?.game?.scene?.isActive('game') ?? false`, 20000);
console.log("ивент-сцена готова:", ready, await shot("5-event"));
console.log("шапка:", await evalJs(`document.querySelector('header')?.textContent?.slice(0, 60)`));
chrome.kill();
process.exit(0);
