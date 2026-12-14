/**
 * Стоп-кадр персонального взрыва фишки: замораживаем цикл игры через ~250 мс
 * после появления партиклов fx_*, чтобы на скриншоте был виден характерный
 * разлёт (брызги яблока, осколки зеркала, лепестки розы…), а не пустая доска.
 * Запуск: node tools/fx-shot.mjs [url] [уровень] [каталог]
 */

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = process.argv[2] ?? "http://localhost:5183/";
const LEVEL = Number(process.argv[3] ?? 8);
const OUT = process.argv[4] ?? join(tmpdir(), "match3-fxshot");
const PORT = 9346;

mkdirSync(OUT, { recursive: true });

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

async function attach() {
  await waitForDevtools();
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((t) => t.type === "page");
  if (!page) throw new Error("нет страницы");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  return new Cdp(ws);
}

const cdp = await attach();

async function evalJs(expression, awaitPromise = false) {
  const res = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise });
  if (res.exceptionDetails) throw new Error(`eval: ${JSON.stringify(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text)}`);
  return res.result.value;
}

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

// Сколько партиклов fx_* сейчас живёт и в полёте (alpha между 0 и 1).
const FXCOUNT = `(() => { const s = window.__match3.game.scene.getScene('game');
  let n = 0;
  for (const o of s.children.list) {
    if (o.texture && String(o.texture.key).startsWith('fx_') && o.active && o.alpha > 0.05 && o.alpha < 0.99) n++;
  }
  return n; })()`;

// Заморозка: как только партиклы появились, считаем ~15 кадров (≈250 мс) и
// перестаём вызывать orig(t) — взрыв застывает в середине разлёта. Обёртку
// вешаем функцией window.__fxWrap: после loop.wake() TimeStep регистрирует
// requestAnimationFrame заново (step.bind(this)) и прежняя обёртка слетает.
await evalJs(`(() => {
  window.__fxWrap = function () {
    const g = window.__match3.game;
    const raf = g.loop.raf;
    if (raf.callback.__isFxWrap) return true;
    const orig = raf.callback;
    const wrapped = function (t) {
      if (window.__freeze) return;
      orig(t);
      if (!window.__fxArmed) return;
      const s = g.scene.getScene('game');
      if (!s || !s.run) return;
      let n = 0;
      for (const o of s.children.list) {
        if (o.texture && String(o.texture.key).startsWith('fx_') && o.active && o.alpha > 0.05 && o.alpha < 0.99) n++;
      }
      if (n > 0) {
        window.__fxHold = (window.__fxHold || 0) + 1;
        if (window.__fxHold >= 15) {
          window.__fxArmed = false; window.__fxHold = 0;
          window.__frozen = true; window.__freeze = true; g.loop.sleep();
        }
      }
    };
    wrapped.__isFxWrap = true;
    raf.callback = wrapped;
    return true;
  };
  return window.__fxWrap(); })()`);

// Габариты разлёта партиклов в координатах страницы — для крупного плана.
const FXBOX = `(() => { const g = window.__match3.game; const s = g.scene.getScene('game');
  const cv = g.canvas.getBoundingClientRect();
  const sx = cv.width / g.scale.width, sy = cv.height / g.scale.height;
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, n = 0;
  for (const o of s.children.list) {
    if (!(o.texture && String(o.texture.key).startsWith('fx_') && o.active && o.alpha > 0.05)) continue;
    n++;
    x0 = Math.min(x0, o.x - o.displayWidth / 2); y0 = Math.min(y0, o.y - o.displayHeight / 2);
    x1 = Math.max(x1, o.x + o.displayWidth / 2); y1 = Math.max(y1, o.y + o.displayHeight / 2);
  }
  if (!n) return null;
  const pad = 34;
  return { x: cv.left + (x0 - pad) * sx, y: cv.top + (y0 - pad) * sy, width: (x1 - x0 + pad * 2) * sx, height: (y1 - y0 + pad * 2) * sy, n }; })()`;

async function hintPair() {
  return evalJs(`(() => { const s = window.__match3.game.scene.getScene('game'); s.showHint();
    const p = s.hints.map(h => s.posAt(h.x, h.y)); s.clearHints(); return p; })()`);
}

let caught = 0;
for (let move = 1; move <= 12 && caught < 5; move++) {
  await evalJs(`(async () => { const s = window.__match3.game.scene.getScene('game');
    const t0 = Date.now(); while (s.busy && Date.now() - t0 < 8000) await new Promise(r => setTimeout(r, 40)); })()`, true);
  const [a, b] = await hintPair();
  if (!a || !b) break;
  await evalJs(`window.__fxArmed = true; true`);
  await evalJs(`(() => { const s = window.__match3.game.scene.getScene('game'); s.attemptSwap(${JSON.stringify(a)}, ${JSON.stringify(b)}); return true; })()`);
  for (let i = 0; i < 160; i++) {
    if (await evalJs(`!!window.__frozen`)) {
      const box = await evalJs(FXBOX);
      const file = await shot(`burst${++caught}`, box ? { x: Math.max(0, box.x), y: Math.max(0, box.y), width: box.width, height: box.height } : undefined);
      console.log(`стоп-кадр взрыва ${caught}: партиклов ${box ? box.n : '?'} · ${file}`);
      await evalJs(`window.__freeze = false; window.__frozen = false; window.__match3.game.loop.wake(); window.__fxWrap(); true`);
      break;
    }
    await sleep(25);
  }
}

console.log(caught ? `поймано стоп-кадров: ${caught}` : "взрыв не пойман");
chrome.kill();
process.exit(0);
