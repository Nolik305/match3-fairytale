/**
 * Порядок «сначала исчезновение, потом падение»: на живом уровне замеряем по
 * каждой колонке, когда догорает последний лопнувший спрайт (clearSprite +
 * VANISH_MS) и когда реально стартует первая падающая/влетающая фишка
 * (tweenClock + delayMs). Если старт падения >= конца исчезновения — фишка
 * больше не садится поверх ещё гаснущей.
 * Запуск: node tools/order-probe.mjs [url] [уровень]
 */

import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = process.argv[2] ?? "http://localhost:5183/";
const LEVEL = Number(process.argv[3] ?? 17);
const PORT = 9347;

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
const consoleErrors = [];
cdp.ws.addEventListener("message", (m) => {
  const msg = JSON.parse(m.data);
  if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
    consoleErrors.push(msg.params.args?.map((a) => a.value ?? a.description ?? "").join(" "));
  }
  if (msg.method === "Runtime.exceptionThrown") {
    consoleErrors.push(String(msg.params?.exceptionDetails?.exception?.description ?? msg.params?.exceptionDetails?.text ?? ""));
  }
});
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

const unlockedOk = await waitFor(`document.querySelectorAll('.node:not(.node-lock)').length > 0`, 20000);
await sleep(400);
if (!unlockedOk) {
  const dump = await evalJs(`JSON.stringify({ url: location.href, nodes: document.querySelectorAll('.node').length, unlocked: document.querySelectorAll('.node:not(.node-lock)').length, bodyLen: document.body.innerHTML.length, save: localStorage.getItem('skaz-kristally:save:v1') })`);
  console.log("нет разблокированных узлов:", dump);
  console.log("ошибки консоли:", JSON.stringify(consoleErrors.slice(0, 8), null, 2));
  chrome.kill();
  process.exit(2);
}
await evalJs(`[...document.querySelectorAll('.node:not(.node-lock)')].pop().click()`);
const hasPlay = await waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent.includes('Играть'))`, 8000);
if (!hasPlay) {
  const dump = await evalJs(`JSON.stringify({ nodes: document.querySelectorAll('.node').length, unlocked: document.querySelectorAll('.node:not(.node-lock)').length, buttons: [...document.querySelectorAll('button')].map(b => b.textContent.trim()) })`);
  console.log("нет кнопки «Играть»:", dump);
}
await evalJs(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Играть'))?.click()`);
const ready = await waitFor(`window.__match3?.game?.scene?.isActive('game') ?? false`, 20000);
console.log(`уровень ${LEVEL}, сцена готова:`, ready);

// Ванish-длительность из fx.ts (роза — самая долгая, 1,1·180·FX_SLOW).
const VANISH = await evalJs(`(async () => { const m = await import('/src/phaser/fx.ts'); return m.VANISH_MS; })()`, true);
console.log("VANISH_MS =", VANISH);

// Оборачиваем clearSprite/moveSprite/flyIn на прототипе: пишем ПО КЛЕТКЕ
// интервал исчезновения [start, end] и момент старта падения в эту клетку.
// Пара «своя клетка» убирает путаницу между волнами каскада: падение в клетку X
// обязано стартовать не раньше, чем догорит исчезновение фишки, стоявшей в X.
await evalJs(`(() => { const g = window.__match3.game;
  const proto = Object.getPrototypeOf(g.scene.getScene('game'));
  if (proto.__ordWrapped) return true;
  proto.__ordWrapped = true;
  const kc = (p) => p.r * 100 + p.c;
  const oc = proto.clearSprite;
  proto.clearSprite = function (pos, kind, cascade, fx = 0) {
    const now = this.tweenClock();
    window.__ord.burn.push({ cell: kc(pos), start: now + (fx || 0), end: now + (fx || 0) + ${VANISH} });
    return oc.call(this, pos, kind, cascade, fx);
  };
  const om = proto.moveSprite;
  proto.moveSprite = function (from, to, id, ms, delayMs = 0) {
    window.__ord.fall.push({ cell: kc(to), start: this.tweenClock() + (delayMs || 0), dur: ms });
    return om.call(this, from, to, id, ms, delayMs);
  };
  const of = proto.flyIn;
  proto.flyIn = function (sprite, tgt, ms, delayMs = 0) {
    const c = Math.round((tgt.x - this.originX - this.cell / 2) / this.cell);
    const r = Math.round((tgt.y - this.originY - this.cell / 2) / this.cell);
    window.__ord.fall.push({ cell: r * 100 + c, start: this.tweenClock() + (delayMs || 0), dur: ms, fly: true });
    return of.call(this, sprite, tgt, ms, delayMs);
  };
  return true; })()`);
await evalJs(`window.__ord = { burn: [], fall: [] }; true`);

async function hintPair() {
  return evalJs(`(() => { const s = window.__match3.game.scene.getScene('game'); s.showHint();
    const p = s.hints.map(h => s.posAt(h.x, h.y)); s.clearHints(); return p; })()`);
}

let checked = 0;
let bad = 0;
for (let move = 1; move <= 6; move++) {
  await evalJs(`(async () => { const s = window.__match3.game.scene.getScene('game');
    const t0 = Date.now(); while (s.busy && Date.now() - t0 < 8000) await new Promise(r => setTimeout(r, 40)); })()`, true);
  const [a, b] = await hintPair();
  if (!a || !b) break;
  await evalJs(`window.__ord.burn.length = 0; window.__ord.fall.length = 0; true`);
  await evalJs(`(() => { const s = window.__match3.game.scene.getScene('game'); s.attemptSwap(${JSON.stringify(a)}, ${JSON.stringify(b)}); return true; })()`);
  await sleep(2600);
  // Для каждого падения: ближайшее ПРЕДШЕСТВУЮЩЕЕ исчезновение своей клетки.
  const res = await evalJs(`(() => { const o = window.__ord;
    const out = [];
    for (const f of o.fall) {
      let own = null;
      for (const b of o.burn) {
        if (b.cell !== f.cell || b.start > f.start + 8) continue;
        if (!own || b.start > own.start) own = b;
      }
      if (own) out.push({ cell: f.cell, fly: !!f.fly, burnEnd: Math.round(own.end), fallStart: Math.round(f.start) });
    }
    return out; })()`);
  console.log(`ход ${move} ${JSON.stringify([a, b])}: падений с собственной клеткой ${res.length}`);
  for (const r of res) {
    const ok = r.fallStart >= r.burnEnd - 8;
    checked++;
    if (!ok) bad++;
    console.log(`  клетка ${Math.floor(r.cell / 100)},${r.cell % 100}${r.fly ? " (влёт)" : ""}: догорает ${r.burnEnd} · старт ${r.fallStart} · ${ok ? "ok" : "НАЕЗД " + (r.burnEnd - r.fallStart) + "мс"}`);
  }
}

console.log(`\nпроверено падений: ${checked}, наездов на исчезновение: ${bad}`);
chrome.kill();
process.exit(bad > 0 ? 1 : 0);

