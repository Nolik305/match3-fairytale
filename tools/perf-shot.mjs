/**
 * Замер производительности: настоящий GPU (не swiftshader), карта → уровень →
 * каскады. Пишет FPS по фазам, худшие кадры и число живых объектов/твинов.
 * Профиль временный. Запуск: node tools/perf-shot.mjs [url] [уровень]
 */

import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = process.argv[2] ?? "http://localhost:5183/";
const LEVEL = Number(process.argv[3] ?? 8);
// CPU_THROTTLE=6 — имитация среднего телефона: тот же код, медленнее CPU в 6 раз.
const THROTTLE = Number(process.env.CPU_THROTTLE ?? 1);
// Плотность экрана телефона: 1 — холст 1× (как было до суперсэмплинга), 2 — dpr 2.
const DSF = Number(process.env.DSF ?? 2);
const PORT = 9352;

const profile = mkdtempSync(join(tmpdir(), "chrome-cdp-"));
// Без --disable-gpu: headless=new берёт аппаратный WebGL, иначе цифры бессмысленны.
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
async function waitFor(expression, timeout = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await evalJs(expression)) return true;
    await sleep(200);
  }
  return false;
}

await cdp.send("Runtime.enable");
await cdp.send("Page.enable");
if (THROTTLE > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: THROTTLE });
await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: DSF, mobile: true });

// Счётчик кадров: свой rAF-цикл пишет дельты в window.__perf.
await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
  source: `
    window.__perf = { frames: [], on: false };
    (function tick(t) { if (window.__perf.on) window.__perf.frames.push(t); requestAnimationFrame(tick); })
    (performance.now());
    window.__perfStat = (ms) => new Promise((res) => {
      window.__perf.frames = []; window.__perf.on = true;
      setTimeout(() => {
        window.__perf.on = false;
        const f = window.__perf.frames; const d = [];
        for (let i = 1; i < f.length; i++) d.push(f[i] - f[i - 1]);
        d.sort((a, b) => a - b);
        res({ fps: +(1000 / (d.reduce((a, b) => a + b, 0) / Math.max(1, d.length) || 16.7)).toFixed(1),
              worstFrameMs: +(d[d.length - 1] ?? 0).toFixed(1),
              p95FrameMs: +(d[Math.floor(d.length * 0.95)] ?? 0).toFixed(1),
              frames: f.length });
      }, ms);
    });`,
});
await cdp.send("Page.navigate", { url: URL });
await waitFor(`document.querySelectorAll('.node').length > 0`);
await sleep(800);

console.log("GPU:", await evalJs(`(() => { const c = document.createElement('canvas'); const gl = c.getContext('webgl'); const e = gl && gl.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'нет webgl'; })()`));

console.log("карта (покой):", JSON.stringify(await evalJs("window.__perfStat(4000)", true)));
console.log("карта (скролл):", JSON.stringify(await evalJs(`(async () => {
  const sc = document.scrollingElement; let y = 0;
  const iv = setInterval(() => { y += 24; sc.scrollTop = y; }, 32);
  const r = await window.__perfStat(3000); clearInterval(iv); return r; })()`, true)));

await evalJs(`[...document.querySelectorAll('.node:not(.node-lock)')].pop().click()`);
await sleep(600);
await evalJs(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Играть')).click()`);
const ready = await waitFor(`window.__match3?.game?.scene?.isActive('game') ?? false`);
if (!ready) { console.log("сцена не поднялась"); chrome.kill(); process.exit(1); }
await sleep(1200);

console.log("игра (покой):", JSON.stringify(await evalJs("window.__perfStat(3000)", true)));
console.log("сцена в покое:", JSON.stringify(await evalJs(`(() => { const s = window.__match3.game.scene.getScene('game');
  return { children: s.children.list.length, tweens: s.tweens.getTweens().length }; })()`)));

// Каскад: ставим бомбу/ракету/призму рядом и бьём молотком по центру экрана.
if (process.env.PROFILE) await cdp.send("Profiler.enable").then(() => cdp.send("Profiler.start"));
const boom = await evalJs(`(async () => {
  const g = window.__match3.game; const s = g.scene.getScene('game'); const b = s.run.board;
  const mid = { r: b.rows >> 1, c: b.cols >> 1 };
  const kinds = ["bomb", "rocketH", "super", "prism"];
  const put = (dr, dc, k) => { const cell = b.cells[(mid.r + dr) * b.cols + mid.c + dc]; if (cell) cell.special = k; };
  put(0, 0, kinds[0]); put(1, 0, kinds[1]); put(0, 1, kinds[2]); put(1, 1, kinds[3]);
  s.syncBoard(false);
  await new Promise((r) => setTimeout(r, 200));
  const stat = window.__perfStat(2600);
  void s.fireBooster("hammer", mid);
  const out = await stat;
  out.objectsPeak = s.children.list.length;
  return out; })()`, true);
console.log("каскад спецфишек:", JSON.stringify(boom));
if (process.env.PROFILE) {
  const { profile } = await cdp.send("Profiler.stop");
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const self = new Map();
  const total = profile.samples.length;
  for (const id of profile.samples) self.set(id, (self.get(id) ?? 0) + 1);
  const top = [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([id, c]) => {
    const n = byId.get(id);
    const f = n?.callFrame ?? {};
    const file = String(f.url ?? "").split("/").pop() || "?";
    return `${((c / total) * 100).toFixed(1)}% ${f.functionName || "(anon)"} @${file}:${f.lineNumber ?? -1}`;
  });
  console.log("профиль каскада:\n  " + top.join("\n  "));
}

// Обычные свапы подряд: не проседает ли базовый цикл.
const swaps = await evalJs(`(async () => {
  const g = window.__match3.game; const s = g.scene.getScene('game');
  const stat = window.__perfStat(2500);
  const b = s.run.board;
  let n = 0;
  for (let r = 1; r < b.rows - 1 && n < 6; r++) {
    const a = b.cells[r * b.cols + 1], d = b.cells[r * b.cols + 2];
    if (a && d && !a.blocker && !d.blocker && !a.immutable && !d.immutable) { void s.attemptSwap(a, d); n++; await new Promise((x) => setTimeout(x, 700)); }
  }
  const out = await stat; out.swaps = n; return out; })()`, true);
console.log("свапы:", JSON.stringify(swaps));
chrome.kill();
process.exit(0);
