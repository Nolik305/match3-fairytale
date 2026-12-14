/**
 * Проявление влёта: проверяем в живом браузере, где именно новая фишка
 * становится видимой — у кромки рамки (как задумано) или уже на клетке
 * назначения (жалоба «спаунится прямо на доске»). Заодно синтетический тест:
 * диспетчерится ли вообще config.onUpdate у твинов Phaser 4.
 * Запуск: node tools/spawn-probe.mjs [url] [уровень]
 */

import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = process.argv[2] ?? "http://localhost:5183/";
const LEVEL = Number(process.argv[3] ?? 8);
const PORT = 9345;

const profile = mkdtempSync(join(tmpdir(), "chrome-cdp-"));
const chrome = spawn(
  CHROME,
  [
    "--headless=new",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "--enable-unsafe-swiftshader",
    "--hide-scrollbars",
    "--window-size=390,844",
    "about:blank",
  ],
  { stdio: "ignore" },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForDevtools() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (res.ok) return res.json();
    } catch {
      /* ещё стартует */
    }
    await sleep(250);
  }
  throw new Error("chrome devtools не поднялся");
}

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

await waitForDevtools();
const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const page = list.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener("open", resolve, { once: true });
  ws.addEventListener("error", reject, { once: true });
});
const cdp = new Cdp(ws);

async function evalJs(expression, awaitPromise = false) {
  const res = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise });
  if (res.exceptionDetails) throw new Error(`eval: ${JSON.stringify(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text)}`);
  return res.result.value;
}

await cdp.send("Runtime.enable");
await cdp.send("Page.enable");
await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
  source: `localStorage.setItem('skaz-kristally:save:v1', JSON.stringify({ v: 1, level: ${LEVEL}, coins: 300, gems: 5, energy: 5, sound: false, music: false }));`,
});

await cdp.send("Page.navigate", { url: URL });
await sleep(2500);

async function waitFor(expression, timeout = 12000) {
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

// 1. Синтетика: fires ли config.onUpdate у твина Phaser 4 вообще.
await evalJs(`window.__updCount = 0; window.__updArgs = null; (() => { const s = window.__match3.game.scene.getScene('game');
  s.tweens.add({ targets: { v: 0 }, v: 100, duration: 300, onUpdate: function (tw, target, key, current) { window.__updCount++; window.__updArgs = [typeof tw, typeof target, key, Math.round(current)]; } });
  return true; })()`);
await sleep(600);
console.log("config.onUpdate: вызовов =", await evalJs(`window.__updCount`), "· аргументы =", JSON.stringify(await evalJs(`window.__updArgs`)));

// 2. Помечаем спрайты влёта и пишем, где (y) и когда (мс от старта) они проявились.
await evalJs(`(() => { const g = window.__match3.game;
  window.__revealLog = [];
  const proto = Object.getPrototypeOf(g.scene.getScene('game'));
  if (!proto.__flyWrapped) {
    proto.__flyWrapped = true;
    const of = proto.flyIn;
    proto.flyIn = function (sprite, to, ms) {
      sprite.__rev = { t0: performance.now(), dur: ms, destY: to.y, startY: sprite.y, shown: false };
      return of.call(this, sprite, to, ms);
    };
  }
  const raf = g.loop.raf;
  if (!raf.__revWrapped) {
    raf.__revWrapped = true;
    const orig = raf.callback;
    raf.callback = function (t) {
      orig(t);
      const s = g.scene.getScene('game');
      if (!s || !s.run) return;
      const top = s.plateTop();
      for (const tl of s.tiles.values()) {
        const rv = tl.__rev;
        if (!rv || rv.shown) continue;
        if (tl.alpha > 0.05) {
          rv.shown = true;
          window.__revealLog.push({ afterMs: Math.round(performance.now() - rv.t0), dur: rv.dur,
            revealYFromEdge: Math.round(tl.y - top), destFromEdge: Math.round(rv.destY - top), half: Math.round(rv.half) });
        } else if (performance.now() - rv.t0 > rv.dur + 2000) {
          rv.shown = true;
          window.__revealLog.push({ timeout: true, dur: rv.dur, destFromEdge: Math.round(rv.destY - top) });
        }
      }
    };
  }
  return true; })()`);

async function hintPair() {
  return evalJs(`(() => { const s = window.__match3.game.scene.getScene('game'); s.showHint();
    const p = s.hints.map(h => s.posAt(h.x, h.y)); s.clearHints(); return p; })()`);
}

for (let move = 1; move <= 6; move++) {
  await evalJs(`(async () => { const s = window.__match3.game.scene.getScene('game');
    const t0 = Date.now(); while (s.busy && Date.now() - t0 < 8000) await new Promise(r => setTimeout(r, 40)); })()`, true);
  const [a, b] = await hintPair();
  if (!a || !b) break;
  await evalJs(`window.__revealLog.length = 0; true`);
  await evalJs(`(() => { const s = window.__match3.game.scene.getScene('game'); s.attemptSwap(${JSON.stringify(a)}, ${JSON.stringify(b)}); return true; })()`);
  await sleep(1800);
  const log = await evalJs(`window.__revealLog`);
  console.log(`ход ${move} ${JSON.stringify([a, b])}: проявлений ${log.length}`);
  for (const r of log) console.log("  ", JSON.stringify(r));
}

chrome.kill();
process.exit(0);
