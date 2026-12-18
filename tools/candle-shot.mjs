/**
 * Живая съёмка заклятой свечи на рукописном уроке: реальные ходы через
 * attemptSwap, реальный проигрыватель событий, реальный лист поражения.
 * Снимает четыре момента — полный фитиль, огарок, тушение молотком, «Свеча
 * догорела» — в телефонной рамке 390×844 и крупным планом.
 * Запуск: node tools/candle-shot.mjs [url] [уровень] [каталог]
 */

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = process.argv[2] ?? "http://localhost:5183/";
const LEVEL = Number(process.argv[3] ?? 26);
const OUT = process.argv[4] ?? join(tmpdir(), "match3-candleshot");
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
async function shot(name, clip) {
  const params = clip ? { format: "png", clip: { ...clip, scale: 2 } } : { format: "png" };
  const { data } = await cdp.send("Page.captureScreenshot", params);
  const file = join(OUT, `${name}.png`);
  writeFileSync(file, Buffer.from(data, "base64"));
  console.log(`  → ${file}`);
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

async function waitFor(expression, timeout = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await evalJs(expression)) return true;
    await sleep(200);
  }
  return false;
}

const hasNode = await waitFor(`document.querySelectorAll('.node:not(.node-lock)').length > 0`);
console.log("тропа открыта:", hasNode);
await evalJs(`(() => { const n = [...document.querySelectorAll('.node:not(.node-lock)')].pop(); n?.click(); return !!n; })()`);
// Лист уровня появляется не сразу: ждать кнопку, а не фиксированные 600 мс.
const playable = await waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.includes('Играть'))`);
console.log("кнопка «Играть» есть:", playable);
await evalJs(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('Играть')); b?.click(); return !!b; })()`);
const ready = await waitFor(`(() => { const s = window.__match3?.game?.scene?.getScene('game'); return !!s && !!s.run && s.tiles.size > 0 && !s.busy; })()`);
console.log(`уровень ${LEVEL}, сцена готова: ${ready}`);
if (!ready) { chrome.kill(); process.exit(1); }

// Рамка вокруг свечей: кадры блока + бейджи фитиля, крупным планом.
const CANDLEBOX = `(() => { const g = window.__match3.game; const s = g.scene.getScene('game');
  const cv = g.canvas.getBoundingClientRect();
  const sx = cv.width / g.scale.width, sy = cv.height / g.scale.height;
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, n = 0;
  for (const o of s.children.list) {
    if (!(o.active && o.alpha > 0.05)) continue;
    const isCandle = o.texture && String(o.texture.key) === 'board' && /^bl_candle/.test(String(o.frame.name));
    const isBadge = o.type === 'Text' && /^\\d+$/.test(String(o.text));
    if (!isCandle && !isBadge) continue;
    n++;
    x0 = Math.min(x0, o.x - o.displayWidth / 2); y0 = Math.min(y0, o.y - o.displayHeight / 2);
    x1 = Math.max(x1, o.x + o.displayWidth / 2); y1 = Math.max(y1, o.y + o.displayHeight / 2);
  }
  if (!n) return null;
  const pad = 34;
  return { x: cv.left + (x0 - pad) * sx, y: cv.top + (y0 - pad) * sy, width: (x1 - x0 + pad * 2) * sx, height: (y1 - y0 + pad * 2) * sy, n }; })()`;

const clipOf = (b) => (b ? { x: Math.max(0, b.x), y: Math.max(0, b.y), width: b.width, height: b.height } : undefined);
const state = () => evalJs(`(() => { const s = window.__match3?.game?.scene?.getScene('game'); if (!s || !s.run) return null;
  const c = s.run.board.cells.map((x, i) => x && x.blocker && x.blocker.kind === 'candle' ? { i, t: x.blocker.timer } : null).filter(Boolean);
  const sprites = s.children.list.filter((o) => o.active && o.texture && String(o.texture.key) === 'board' && /^bl_candle/.test(String(o.frame.name)));
  return { status: s.run.status, lostBy: s.run.lostBy, moves: s.run.movesLeft, candles: c,
    badges: [...s.candleBadges.values()].map((b) => b.text + '@' + b.style.color),
    frames: sprites.map((o) => o.frame.name + ' ' + Math.round(o.displayWidth) + 'px') }; })()`);

console.log("старт:", JSON.stringify(await state()));
await shot("1-поле", undefined);
let box = await evalJs(CANDLEBOX);
await shot("1-поле-крупно", clipOf(box));

// Хелперы страницы: ход подальше от свечей (невалидные свопы хода не тратят,
// поэтому перебор безопасен) и постановка свечи на свободную клетку.
await evalJs(`window.__far = async () => { const s = window.__match3.game.scene.getScene('game'); const b = s.run.board;
  const rest = async () => { const w = Date.now(); while (s.busy && Date.now() - w < 9000) await new Promise(r => setTimeout(r, 40)); };
  const candles = () => b.cells.map((x, i) => x && x.blocker && x.blocker.kind === 'candle' ? i : -1).filter((i) => i >= 0);
  const near = (p) => candles().some((i) => Math.abs(Math.floor(i / b.cols) - p.r) + Math.abs((i % b.cols) - p.c) <= 1);
  for (let r = 0; r < b.rows; r++) for (let c = 0; c < b.cols; c++) for (const d of [[0, 1], [1, 0]]) {
    const rr = r + d[0], cc = c + d[1];
    if (rr >= b.rows || cc >= b.cols) continue;
    const a = b.cells[r * b.cols + c], z = b.cells[rr * b.cols + cc];
    if (!a || !z || !a.kind || !z.kind || a.blocker || z.blocker || a.immutable || z.immutable) continue;
    if (near({ r, c }) || near({ r: rr, c: cc })) continue;
    const before = s.run.movesLeft;
    void s.attemptSwap({ r, c }, { r: rr, c: cc });
    await new Promise((res) => setTimeout(res, 60));
    await rest();
    if (s.run.movesLeft < before) return { swap: [r, c, rr, cc], moves: s.run.movesLeft, status: s.run.status, lostBy: s.run.lostBy, timers: candles().map((i) => b.cells[i].blocker.timer) };
  }
  return null; };
window.__arm = (timer) => { const s = window.__match3.game.scene.getScene('game'); const b = s.run.board;
  for (let i = 0; i < b.cells.length; i++) { const x = b.cells[i];
    if (!x || !x.kind || x.blocker || x.item || x.immutable) continue;
    x.kind = null; x.special = null; x.blocker = { kind: 'candle', layers: 1, timer };
    s.syncBoard(false); return i;
  }
  return -1; }; true`);

// Один настоящий ход: бейдж обязан протикать сам, без подстановки таймера.
const tick = await evalJs(`window.__far()`, true);
console.log("после первого хода:", JSON.stringify(tick));
box = await evalJs(CANDLEBOX);
await shot("1b-тик", clipOf(box));

// Огарок: кадр и бейдж снимает тот же syncBoard, что играет свеча после тика,
// поэтому фитиль подставляем руками — правило тика проверяют тесты движка.
await evalJs(`(() => { const s = window.__match3?.game?.scene?.getScene('game'); if (!s || !s.run) return null;
  let n = 0;
  for (const x of s.run.board.cells) if (x && x.blocker && x.blocker.kind === 'candle') { x.blocker.timer = 2; n++; }
  if (!n) { if (window.__arm(2) < 0) return null; } else { s.syncBoard(false); }
  return n; })()`);
console.log("огарок:", JSON.stringify(await state()));
box = await evalJs(CANDLEBOX);
await shot("2-огарок", clipOf(box));

// Догоревшая свеча настоящим ходом: фитиль в 1, затем первый валидный своп
// подальше от свечей.
const burnout = await evalJs(`(async () => { const s = window.__match3?.game?.scene?.getScene('game'); if (!s || !s.run) return null;
  const b = s.run.board;
  let n = 0;
  for (const x of b.cells) if (x && x.blocker && x.blocker.kind === 'candle') { x.blocker.timer = 1; n++; }
  const armed = n ? null : window.__arm(1);
  const move = await window.__far();
  return { existing: n, armed, move, status: s.run.status, lostBy: s.run.lostBy }; })()`, true);
console.log("итог забега:", JSON.stringify(burnout));
await sleep(700);
await shot("3-лист-поражения", undefined);
console.log("текст листа:", await evalJs(`document.body.innerText.replace(/\\n+/g, ' | ').slice(0, 400)`));

// Рестарт тем же уровнем: на свежем поле показываем тушение взрывом.
const restarted = await evalJs(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('Заново')); if (!b) return false; b.click(); return true; })()`);
console.log("кнопка «Заново» нажата:", restarted);
const again = await waitFor(`(() => { const s = window.__match3?.game?.scene?.getScene('game'); return !!s && !!s.run && s.run.status === 'playing' && s.tiles.size > 0 && !s.busy; })()`);
console.log("после «Заново» поле готово:", again, JSON.stringify(await state()));

// Тушение настоящим бустером: молоток бьёт по самой свече — блокер держит удар
// и снимает слой, свеча именно так и гаснет от взрыва.
const out = await evalJs(`(async () => { const s = window.__match3?.game?.scene?.getScene('game'); if (!s || !s.run) return null;
  const b = s.run.board;
  const at = b.cells.findIndex((x) => x && x.blocker && x.blocker.kind === 'candle');
  if (at < 0) return null;
  const target = { r: (at / b.cols) | 0, c: at % b.cols };
  void s.fireBooster('hammer', target);
  return target; })()`, true);
console.log("тушение свечи молотком:", JSON.stringify(out));
await sleep(240);
await shot("4-тушение", undefined);
await evalJs(`(async () => { const s = window.__match3?.game?.scene?.getScene('game'); if (!s || !s.run) return null;
  const w = Date.now(); while (s.busy && Date.now() - w < 9000) await new Promise(r => setTimeout(r, 40)); return true; })()`, true);
await sleep(300);
console.log("после тушения:", JSON.stringify(await state()));
box = await evalJs(CANDLEBOX);
await shot("5-после-тушения", clipOf(box));

chrome.kill();
process.exit(0);
