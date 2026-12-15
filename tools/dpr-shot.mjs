/**
 * A/B плотности холста на телефонном профиле (390×844, deviceScaleFactor 2):
 * один и тот же уровень снимается дважды — с подменённым dpr=1 (холст = CSS,
 * как было) и с настоящим dpr=2 (суперсэмплинг ×2). Кадры — в темп-папку.
 * Запуск: node tools/dpr-shot.mjs [url] [уровень]
 */

import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = process.argv[2] ?? "http://localhost:5183/";
const LEVEL = Number(process.argv[3] ?? 18);
const PORT = 9361;
const W = 390;
const H = 844;

const profile = mkdtempSync(join(tmpdir(), "chrome-cdp-"));
const chrome = spawn(
  CHROME,
  [`--headless=new`, `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", `--window-size=${W},${H}`, "about:blank"],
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

for (let i = 0; i < 80; i++) {
  try {
    if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break;
  } catch { /* ждём старт */ }
  await sleep(250);
}
const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const ws = new WebSocket(list.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener("open", resolve, { once: true });
  ws.addEventListener("error", reject, { once: true });
});
const cdp = new Cdp(ws);
const evalJs = async (expression) => {
  const res = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text));
  return res.result.value;
};

await cdp.send("Runtime.enable");
await cdp.send("Page.enable");
await cdp.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: true });
// Сейв с нужным фронтиром, чтобы не тратить дорогу и энергию на вход в уровень.
await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
  source: `localStorage.setItem('skaz-kristally:save:v1', JSON.stringify({v:1, level:${LEVEL}, stars:{}, coins:9999, gems:9, boosts:{}, energy:5, energyAt:Date.now(), wins:0, streak:0, seenStory:["ch1","ch2","ch3","ch4","ch5"]}));
    if (location.search.indexOf('k=1') >= 0) Object.defineProperty(window, 'devicePixelRatio', { value: 1 });`,
});

/** Один заход: перезагрузка с нужной плотностью, вход в уровень, полный кадр. */
const run = async (forceK1) => {
  await cdp.send("Page.navigate", { url: URL + (forceK1 ? "?k=1" : "?k=2") });
  await evalJs(`new Promise(r => { const iv = setInterval(() => { if (document.querySelectorAll('.node').length) { clearInterval(iv); r(true); } }, 200); setTimeout(() => { clearInterval(iv); r(false); }, 15000); })`);
  await sleep(600);
  const clicked = await evalJs(`(() => { const n=[...document.querySelectorAll('.node')].find(x=>x.textContent.trim()==='${LEVEL}'); if(!n) return false; n.click(); return true; })()`);
  if (!clicked) throw new Error("нет узла " + LEVEL);
  await sleep(1800);
  const play = await evalJs(`(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.indexOf('Играть')>=0); if(!b) return false; b.click(); return true; })()`);
  if (!play) throw new Error("нет «Играть»");
  const up = await evalJs(`new Promise(r => { const iv = setInterval(() => { const s = window.__match3?.game?.scene.getScene('game'); if (s && s.tiles.size > 0) { clearInterval(iv); r(true); } }, 200); setTimeout(() => { clearInterval(iv); r(false); }, 15000); })`);
  if (!up) throw new Error("поле не поднялось");
  await sleep(2400);
  const back = await evalJs(`window.__match3.game.canvas.width + 'x' + window.__match3.game.canvas.height`);
  const img = await cdp.send("Page.captureScreenshot", { format: "png" });
  const clip = await evalJs(`(() => { const g = window.__match3.game; const s = g.scene.getScene('game');
    const p = s.center({ r: 3, c: 3 }); const d = g.scale.displayScale.x; const r = g.canvas.getBoundingClientRect();
    return { x: r.left + p.x / d - s.cell / d * 1.6, y: r.top + p.y / d - s.cell / d * 1.6, width: s.cell / d * 3.2, height: s.cell / d * 3.2, scale: 3 }; })()`);
  const zoom = await cdp.send("Page.captureScreenshot", { format: "png", clip });
  return { back, png: Buffer.from(img.data, "base64"), cell: Buffer.from(zoom.data, "base64") };
};

const a = await run(true);
const b = await run(false);
console.log("холст при dpr=1 (как было):", a.back, "| холст при dpr=2 (суперсэмплинг):", b.back);
writeFileSync(join(tmpdir(), "dpr-k1.png"), a.png);
writeFileSync(join(tmpdir(), "dpr-k2.png"), b.png);
writeFileSync(join(tmpdir(), "dpr-cell-k1.png"), a.cell);
writeFileSync(join(tmpdir(), "dpr-cell-k2.png"), b.cell);
console.log("кадры:", join(tmpdir(), "dpr-k1.png"), a.png.length, "|", join(tmpdir(), "dpr-k2.png"), b.png.length);

chrome.kill();
process.exit(0);
