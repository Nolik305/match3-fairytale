/**
 * Проверка игры в настоящем браузере: headless Chrome + DevTools Protocol.
 * Скрипт открывает карту, заходит на уровень, тянет фишку пальцем (pointer
 * events), потом доигрывает партию подсказками движка и делает скриншоты.
 * Запуск: node tools/browser-check.mjs [url] [выходной каталог]
 */

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = process.argv[2] ?? "http://localhost:5183/";
const OUT = process.argv[3] ?? join(tmpdir(), "match3-shots");
const PORT = 9333;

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
    "--window-size=480,900",
    "--allow-file-access-from-files",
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
    this.events = [];
    this.handlers = new Map();
    ws.addEventListener("message", (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
        for (const h of this.handlers.get(msg.method) ?? []) h(msg.params);
      }
    });
  }
  send(method, params = {}) {
    const id = this.next++;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  on(method, handler) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(handler);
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

const errors = [];
const logs = [];

async function evalJs(cdp, expression, awaitPromise = false) {
  const res = await cdp.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise,
    allowUnsafeEvalBlocklist: true,
  });
  if (res.exceptionDetails) throw new Error(`eval: ${JSON.stringify(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text)}`);
  return res.result.value;
}

async function shot(cdp, name) {
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
  const file = join(OUT, `${name}.png`);
  const { writeFileSync } = await import("node:fs");
  writeFileSync(file, Buffer.from(data, "base64"));
  console.log("скриншот:", file);
}

const cdp = await attach();
cdp.on("Runtime.consoleAPICalled", (p) => {
  const text = p.args.map((a) => a.value ?? a.description ?? a.type).join(" ");
  logs.push(`${p.type}: ${text}`);
  if (p.type === "error") errors.push(text);
});
cdp.on("Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text));
cdp.on("Log.entryAdded", (p) => {
  if (p.entry.level === "error") errors.push(`${p.entry.source}: ${p.entry.text}${p.entry.url ? ` <${p.entry.url}>` : ""}`);
});

await cdp.send("Runtime.enable");
await cdp.send("Log.enable");
await cdp.send("Page.enable");
// Touch-эмуляцию включаем до навигации: Phaser определяет поддержку касаний на старте,
// и без maxTouchPoints просто игнорирует все touch-события канваса.
await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 460, height: 880, deviceScaleFactor: 1, mobile: true });

async function waitFor(cdp, expression, timeout = 12000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await evalJs(cdp, expression)) return true;
    await sleep(200);
  }
  return false;
}

async function run() {
await cdp.send("Page.navigate", { url: URL });
await sleep(2500);

console.log("заголовок:", await evalJs(cdp, "document.title"));
console.log("узлов карты:", await evalJs(cdp, "document.querySelectorAll('.node').length"));
console.log("открыто узлов:", await evalJs(cdp, "document.querySelectorAll('.node:not(.node-lock)').length"));
console.log("чипов валюты:", await evalJs(cdp, "document.querySelectorAll('.chip').length"));
console.log(
  "раскладка карты:",
  await evalJs(
    cdp,
    `(() => { const tiles = [...document.querySelectorAll('header button')].map(b => Math.round(b.getBoundingClientRect().right));
      const wide = [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > innerWidth + 1).length;
      return { правые_края_шапки: tiles, шире_экрана_элементов: wide, горизонтальный_сдвиг: document.documentElement.scrollWidth - innerWidth }; })()`,
  ),
);
await shot(cdp, "01-map");

// Все шторки меню: каждая открывается, показывает заголовок и закрывается.
for (const label of ["Ежедневка", "Магазин", "Ивент", "Пропуск", "Настройки"]) {
  await evalJs(cdp, `[...document.querySelectorAll('header button')].find(b => b.textContent.includes('${label}'))?.click()`);
  await sleep(450);
  const head = await evalJs(cdp, `document.querySelector('.sheet h2')?.textContent ?? '(нет шторки)'`);
  const rows = await evalJs(cdp, `document.querySelectorAll('.sheet button').length`);
  console.log(`шторка «${label}»: ${head} · кнопок ${rows}`);
  if (label === "Магазин") await shot(cdp, "07-shop");
  await evalJs(cdp, `document.querySelector('.sheet button[aria-label="Закрыть"]')?.click()`);
  await sleep(300);
}

// Вход в первый уровень: самый нижний доступный узел — текущий.
await evalJs(cdp, `[...document.querySelectorAll('.node:not(.node-lock)')].pop().click()`);
await sleep(600);
console.log("предбоевой экран:", await evalJs(cdp, `!!document.querySelector('.sheet')`));
await shot(cdp, "02-start");

await evalJs(cdp, `[...document.querySelectorAll('button')].find(b => b.textContent.includes('Играть')).click()`);
console.log("сцена готова:", await waitFor(cdp, `window.__match3?.game?.scene?.isActive('game') ?? false`));
console.log("канвас Phaser:", await evalJs(cdp, "!!document.querySelector('canvas')"));
console.log(
  "состояние поля:",
  await evalJs(
    cdp,
    `(() => { const s = window.__match3?.game?.scene.getScene('game'); return s ? { rows: s.run.board.rows, cols: s.run.board.cols, moves: s.run.movesLeft, tiles: s.tiles.size, status: s.run.status } : null; })()`,
  ),
);
await shot(cdp, "03-board");
console.log(
  "текстуры:",
  await evalJs(
    cdp,
    `(() => { const g = window.__match3.game, s = g.scene.getScene('game');
      const imgs = [...s.tiles.values()];
      return { keys: Object.keys(g.textures.list), тайлов_без_текстуры: imgs.filter(i => i.texture.key === '__MISSING').length,
               пример: imgs[0]?.texture.key, фрейм: imgs[0]?.textureFrame?.name }; })()`,
  ),
);

// Живой ввод: палец и мышь гоняем через DevTools, а не dispatchEvent — только
// так события проходят весь путь до слушателей Phaser, как у настоящего игрока.
async function canvasPoint(cdp, pos) {
  return evalJs(
    cdp,
    `(() => { const g = window.__match3.game; const s = g.scene.getScene('game'); const c = s.center(${JSON.stringify(pos)});
      const r = g.canvas.getBoundingClientRect();
      return [r.left + (c.x / g.scale.width) * r.width, r.top + (c.y / g.scale.height) * r.height]; })()`,
  );
}

async function settle(cdp, ms = 8000) {
  await evalJs(
    cdp,
    `(async () => { const s = window.__match3.game.scene.getScene('game'); const t0 = Date.now();
      while ((s.busy || !s.run) && Date.now() - t0 < ${ms}) await new Promise((r) => setTimeout(r, 50)); return true; })()`,
    true,
  );
}

/** Следующий подсказанный ход: пара позиций в координатах поля. */
async function nextPair(cdp) {
  return evalJs(
    cdp,
    `(() => { const s = window.__match3.game.scene.getScene('game'); s.showHint();
      const p = s.hints.map((h) => s.posAt(h.x, h.y)); s.clearHints(); return p; })()`,
  );
}

async function boardStats(cdp) {
  return evalJs(
    cdp,
    `(() => { const s = window.__match3.game.scene.getScene('game'); return { moves: s.run.movesLeft, score: s.run.score }; })()`,
  );
}

async function swipeTouch(from, to) {
  // Без явного id Chrome не генерирует touchend, и Phaser остаётся с нажат пальцем.
  const pt = (x, y) => ({ x, y, id: 1 });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pt(from[0], from[1])] });
  for (let i = 1; i <= 5; i++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [pt(from[0] + ((to[0] - from[0]) * i) / 5, from[1] + ((to[1] - from[1]) * i) / 5)],
    });
    await sleep(40);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

async function dragMouse(from, to) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: from[0], y: from[1], button: "left", clickCount: 1 });
  for (let i = 1; i <= 5; i++) {
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: from[0] + ((to[0] - from[0]) * i) / 5,
      y: from[1] + ((to[1] - from[1]) * i) / 5,
      button: "left",
    });
    await sleep(40);
  }
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: to[0], y: to[1], button: "left", clickCount: 1 });
}

for (const [name, drag] of [["тап пальцем", swipeTouch], ["мышь", dragMouse]]) {
  const [a, b] = await nextPair(cdp);
  const before = await boardStats(cdp);
  await drag(await canvasPoint(cdp, a), await canvasPoint(cdp, b));
  await settle(cdp);
  const after = await boardStats(cdp);
  console.log(`${name}: ${JSON.stringify([a, b])} ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
}
await shot(cdp, "04-after-drag");

// Доигрываем партию подсказками: проверка каскадов, целей и финального экрана.
const play = await evalJs(
  cdp,
  `(async () => {
    const s = window.__match3.game.scene.getScene('game');
    const step = () => {
      s.showHint();
      const pair = s.hints.map((h) => s.posAt(h.x, h.y));
      s.clearHints();
      return pair;
    };
    let moves = 0;
    while (s.run.status === 'playing' && moves < 60) {
      const [a, b] = step();
      if (!a || !b) break;
      await s.attemptSwap(a, b);
      moves++;
      const t0 = Date.now();
      while (s.busy && Date.now() - t0 < 8000) await new Promise((r) => setTimeout(r, 40));
    }
    return { moves, status: s.run.status, stars: s.run.stars, score: s.run.score, objectives: s.run.objectives.map((o) => [o.objective.type, o.done]) };
  })()`,
  true,
);
console.log("партия:", JSON.stringify(play));
await sleep(1200);
await shot(cdp, "05-finish");
console.log("текст финала:", await evalJs(cdp, `document.querySelector('.sheet h2')?.textContent ?? '(нет шторки)'`));
console.log("монет после партии:", await evalJs(cdp, `[...document.querySelectorAll('.chip')].map(c => c.textContent).join(' | ')`));

// Бустер в бою: настоящий тап по кнопке пояса, потом прицел касанием поля.
const replay = await evalJs(
  cdp,
  `(async () => {
    const again = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Заново') || b.textContent.includes('Ещё раз'));
    again?.click();
    return !!again;
  })()`,
  true,
);
console.log("кнопка повторного захода:", replay);
// Игра после «Заново» пересоздаётся целиком: ждём, пока сцена снова станет активной.
console.log("сцена после рестарта:", await waitFor(cdp, `window.__match3?.game?.scene?.isActive('game') ?? false`));
const armDom = await evalJs(
  cdp,
  `(() => { const b = [...document.querySelectorAll('button')].find(x => (x.title || '').startsWith('Молоток')); b?.click(); return !!b; })()`,
);
console.log("пояс молотка кликнулся:", armDom);
await sleep(200);
const hammered = await evalJs(
  cdp,
  `(() => {
    const s = window.__match3.game.scene.getScene('game');
    if (!s || !s.run) return { skipped: true, hasScene: !!s };
    const pos = { r: Math.floor(s.run.board.rows / 2), c: Math.floor(s.run.board.cols / 2) };
    return { before: s.run.score, armed: s.pending ?? null, pos };
  })()`,
);
console.log("прицел молотка:", JSON.stringify(hammered));
if (hammered?.skipped) throw new Error(`после рестарта сцена не вернулась: ${JSON.stringify(hammered)}`);
const p = await canvasPoint(cdp, hammered.pos);
await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: p[0], y: p[1], id: 1 }] });
await sleep(60);
await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
await settle(cdp);
console.log(
  "молоток:",
  JSON.stringify({
    ...hammered,
    after: await evalJs(cdp, "window.__match3.game.scene.getScene('game').run.score"),
    status: await evalJs(cdp, "window.__match3.game.scene.getScene('game').run.status"),
  }),
);
await shot(cdp, "06-hammer");

// «+5 ходов» из того же пояса: мгновенный бустер, прицела не требует.
const movesBoost = await evalJs(
  cdp,
  `(() => {
    const s = window.__match3.game.scene.getScene('game');
    const b = [...document.querySelectorAll('button')].find(x => (x.title || '').startsWith('+5 ходов'));
    if (!b || !s) return { skipped: true };
    const before = s.run.movesLeft;
    b.click();
    return { before };
  })()`,
);
await settle(cdp);
console.log("пять ходов:", JSON.stringify({ ...movesBoost, after: await evalJs(cdp, "window.__match3.game.scene.getScene('game').run.movesLeft") }));
}

async function dump() {
  const unique = [...new Set(errors)];
  console.log("\n--- консоль ---");
  for (const line of [...new Set(logs)].slice(-12)) console.log(line);
  console.log("--- ошибки ---");
  console.log(unique.length ? unique.join("\n") : "нет");
}

try {
  await run();
} catch (err) {
  console.log("ПАДЕНИЕ:", String(err).slice(0, 600));
  await shot(cdp, "99-fail").catch(() => undefined);
  await dump();
  chrome.kill();
  process.exit(1);
}

await dump();
chrome.kill();
process.exit(new Set(errors).size ? 1 : 0);
