/**
 * Кадры каскада на заданном уровне в headless Chrome: сейв сеется сразу с
 * открытым уровнем (свежий профиль, чужой сейв не трогаем), после свапа
 * снимаем серию кадров и пишем, что в каждый момент летело и пряталось за
 * рамкой. Запуск: node tools/cascade-shot.mjs [url] [уровень] [каталог]
 */

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = process.argv[2] ?? "http://localhost:5183/";
const LEVEL = Number(process.argv[3] ?? 10);
const OUT = process.argv[4] ?? join(tmpdir(), "match3-cascade");
const PORT = 9344;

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
// Сейв сеется до скриптов страницы: свежий профиль chrome, сейв пользователя не читается.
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

/** Что происходит на поле в момент кадра: каскад, полёты, спрятанные за рамкой. */
const PROBE = `(() => { const s = window.__match3.game.scene.getScene('game');
  const tiles = [...s.tiles.values()];
  const top = s.plateTop();
  return { cascade: s.run.cascade, busy: s.busy,
    flying: tiles.filter(t => s.tweens.getTweensOf(t).length > 0).length,
    hidden: tiles.filter(t => t.alpha === 0).length,
    abovePlate: tiles.filter(t => t.alpha > 0 && t.y < top).length }; })()`;

async function hintPair() {
  return evalJs(`(() => { const s = window.__match3.game.scene.getScene('game'); s.showHint();
    const p = s.hints.map(h => s.posAt(h.x, h.y)); s.clearHints(); return p; })()`);
}

let done = false;

// Стоп-кадр: ловим момент, когда фишка наполовину выехала из-за рамки, и
// усыпляем цикл игры сразу после отрисовки этого кадра — иначе влёты
// длительностью в пару кадров не попадают ни в один скриншот. Вешаемся на
// raf.callback: TimeStep отдаёт в requestAnimationFrame bind(this.step),
// поэтому подмена loop.step ничего не перехватывает.
await evalJs(`(() => { const g = window.__match3.game;
  const raf = g.loop.raf;
  if (raf.__wrapped) return true;
  raf.__wrapped = true;
  const orig = raf.callback;
  raf.callback = function (t) {
    if (window.__freeze) return;
    orig(t);
    if (!window.__freezeArmed) return;
    const s = g.scene.getScene('game');
    if (!s || !s.run) return;
    const top = s.plateTop();
    const hit = [...s.tiles.values()].some((tl) => tl.alpha > 0.05 && tl.y > top - 2 && tl.y < top + s.cell * 0.8 && s.tweens.getTweensOf(tl).length > 0);
    if (hit) { window.__freezeArmed = false; window.__frozen = true; window.__freeze = true; g.loop.sleep(); }
  };
  return true; })()`);

async function catchEmerge(move) {
  for (let i = 0; i < 160; i++) {
    if (await evalJs(`!!window.__frozen`)) {
      const st = await evalJs(PROBE);
      const file = await shot(`move${move}-emerge`);
      console.log(`  стоп-кадр влёта: каскад ${st.cascade} · летит ${st.flying} · за рамкой ${st.hidden} · над доской ${st.abovePlate} · ${file}`);
      await evalJs(`window.__freeze = false; window.__frozen = false; window.__match3.game.loop.wake(); true`);
      return true;
    }
    await sleep(25);
  }
  return false;
}

for (let move = 1; move <= 10 && !done; move++) {
  await evalJs(`(async () => { const s = window.__match3.game.scene.getScene('game');
    const t0 = Date.now(); while (s.busy && Date.now() - t0 < 8000) await new Promise(r => setTimeout(r, 40)); })()`, true);
  const [a, b] = await hintPair();
  if (!a || !b) break;
  await evalJs(`window.__freezeArmed = true; true`);
  // Свап отпускаем без ожидания: кадры снимаем прямо посреди разбора хода.
  await evalJs(`(() => { const s = window.__match3.game.scene.getScene('game'); s.attemptSwap(${JSON.stringify(a)}, ${JSON.stringify(b)}); return true; })()`);
  await catchEmerge(move);
  const log = [];
  for (let f = 1; f <= 6; f++) {
    await sleep(110);
    const st = await evalJs(PROBE);
    const file = await shot(`move${move}-f${f}`);
    log.push({ f, ...st, file });
    if (st.cascade >= 1 && (st.flying > 0 || st.hidden > 0)) done = true;
  }
  console.log(`ход ${move} ${JSON.stringify([a, b])}:`);
  for (const l of log) console.log(`  кадр ${l.f}: каскад ${l.cascade} · летит ${l.flying} · за рамкой ${l.hidden} · над доской ${l.abovePlate} · ${l.file}`);
}

console.log(done ? "каскад с влётом пойман" : "каскад не пойман, смотри кадры последних ходов");
chrome.kill();
process.exit(0);
