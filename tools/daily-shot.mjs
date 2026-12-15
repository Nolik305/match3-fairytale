/**
 * Живая проверка новой ежедневки и сезона: лист заданий (взять награду, календарь),
 * лист пропуска (клик по тиру), и настоящий забег — сбор статистики с поля
 * должен долететь до сейва через onFinish → runStats. Профиль временный.
 * Запуск: node tools/daily-shot.mjs [url]
 */

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = process.argv[2] ?? "http://localhost:5183/";
const OUT = join(tmpdir(), "match3-daily");
const PORT = 9355;
const KEY = "skaz-kristally:save:v1";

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
  console.log("кадр:", file);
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
const save = () => evalJs(`JSON.parse(localStorage.getItem(${JSON.stringify(KEY)}))`);

await cdp.send("Runtime.enable");
await cdp.send("Log.enable");
await cdp.send("Page.enable");
await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await cdp.send("Page.navigate", { url: URL });
await waitFor(`document.querySelectorAll('.node').length > 0`);
await sleep(800);

// Подкручиваем сейв: готовое задание, середина сезона, монеты на догон.
// Штатный flush на pagehide перезаписал бы подделку «свежим» дефолтом, поэтому
// на время перезагрузки ставим setItem в нокаут.
await evalJs(`(() => {
  const os = localStorage.setItem.bind(localStorage);
  const s = JSON.parse(localStorage.getItem(${JSON.stringify(KEY)}));
  s.coins = 3000; s.gems = 40; s.passXp = 2600; s.passClaimed = [1, 2]; s.passPremium = false;
  s.quests = s.quests.map((q, i) => (i === 0 ? { ...q, progress: q.target, done: true } : q));
  s.checkInDone = [];
  localStorage.setItem = () => {};
  os(${JSON.stringify(KEY)}, JSON.stringify(s));
  location.reload();
})()`);
await waitFor(`document.querySelectorAll('.node').length > 0`);
await sleep(900);

const clickText = (t) => evalJs(`[...document.querySelectorAll('button')].find(b => b.textContent.includes(${JSON.stringify(t)}))?.click()`);

// ── лист заданий ─────────────────────────────────────────────────────────
await clickText("Ежедневка");
await waitFor(`document.body.textContent.includes('Дельце на сегодня')`);
await sleep(400);
await shot("daily-1");
const before = await save();
await clickText("Взять");
await sleep(600);
const afterClaim = await save();
console.log("квест:", before.quests[0].label, "награда:", before.quests[0].coins,
  "монеты:", before.coins, "→", afterClaim.coins,
  "опыт:", before.passXp, "→", afterClaim.passXp);
// Догон календаря: сегодняшний слот бесплатно, вчерашний — за 150.
const today = (Math.floor(Date.now() / 86_400_000) % 7) + 1;
await evalJs(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Забрать'))?.click()`);
await sleep(600);
const ci = await save();
console.log("чек-ин день", today, "->", ci.checkInDone, "опыт:", afterClaim.passXp, "→", ci.passXp);
if (today > 1) {
  await evalJs(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Догнать') && !b.disabled)?.click()`);
  await sleep(600);
  const catchUp = await save();
  console.log("догон:", catchUp.checkInDone, "монеты:", ci.coins, "→", catchUp.coins);
}
await shot("daily-2");
await evalJs(`[...document.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === 'Закрыть')?.click()`);
await sleep(300);

// ── лист сезона ──────────────────────────────────────────────────────────
await clickText("Сезон");
await waitFor(`document.body.textContent.includes('Сказочный сезон')`);
await sleep(500);
await shot("pass-1");
const claimed0 = (await save()).passClaimed.slice().sort((a, b) => a - b);
await evalJs(`[...document.querySelectorAll('button')].filter(b => b.className.includes('bg-gold/15') && !b.disabled)[0]?.click()`);
await sleep(600);
const claimed1 = (await save()).passClaimed.slice().sort((a, b) => a - b);
console.log("тир до клика:", JSON.stringify(claimed0), "после:", JSON.stringify(claimed1));
await evalJs(`[...document.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === 'Закрыть')?.click()`);
await sleep(300);

// ── настоящий забег: статистика с поля должна дойти до сейва ────────────
// Цели гасим заранее, а ход оставляем один: первый же удачный свап завершает
// забег ПОБЕДОЙ — проверяем и runStats, и ветку win в одном прогоне.
await evalJs(`[...document.querySelectorAll('.node:not(.node-lock)')].pop()?.click()`);
await waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent.includes('Играть'))`, 8000);
await evalJs(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Играть')).click()`);
await waitFor(`(() => { const g = window.__match3?.game; if (!g) return false; const s = g.scene.getScene('game'); return s.sys.isActive() && s.children.list.length > 20; })()`);
const runProbe = await evalJs(`(async () => {
  const g = window.__match3.game; const s = g.scene.getScene('game');
  const b = s.run.board;
  s.run.objectives = [];
  s.run.movesLeft = 1;
  const mid = { r: b.rows >> 1, c: b.cols >> 1 };
  void s.fireBooster('hammer', mid);
  await new Promise((r) => setTimeout(r, 1200));
  const start = s.run.score;
  outer: for (let r = 0; r < b.rows; r++) {
    for (let c = 0; c < b.cols - 1; c++) {
      if (s.busy) { await new Promise((x) => setTimeout(x, 250)); continue; }
      void s.attemptSwap({ r, c }, { r, c: c + 1 });
      await new Promise((x) => setTimeout(x, 450));
      if (s.run.score > start || s.run.status !== 'playing') break outer;
      await new Promise((x) => setTimeout(x, 500));
    }
  }
  return s.run.status;
})()`, true);
console.log("итог забега:", runProbe);
const sheet = await waitFor(`document.body.textContent.includes('Уровень пройден!') || document.body.textContent.includes('Ходы кончились')`, 12000);
console.log("лист финала открыт:", sheet);
const qstats = await evalJs(`JSON.stringify(window.__match3.game.scene.getScene('game').qstats)`);
console.log("qstats с поля:", qstats);
await sleep(2500); // onFinish → dispatch runStats → debounce сейва
const run = await save();
console.log("сейв после забега, задания:", JSON.stringify(run.quests.map((q) => [q.kind, q.progress, q.done, q.claimed])));
console.log("победа дошла:", { wins: run.wins, level: run.level, passXp: run.passXp });

chrome.kill();
const errors = cdp.events.filter((e) => e.method === "Log.entryAdded" && e.params.entry.level === "error");
console.log("ошибки консоли:", errors.length ? errors.map((e) => e.params.entry.text).join(" | ") : "нет");
process.exit(0);
