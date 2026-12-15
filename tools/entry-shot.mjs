/**
 * Замер входа в уровень: клик «Играть» → сцена готова. Отдельно первый вход
 * (кэш HTTP холодный, WebGL создаётся) и повторный. Профиль — временный.
 * Запуск: node tools/entry-shot.mjs [url]
 */

import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = process.argv[2] ?? "http://localhost:5183/";
const PORT = 9353;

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
async function waitFor(expression, timeout = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await evalJs(expression)) return Date.now() - t0;
    await sleep(15);
  }
  return -1;
}

await cdp.send("Runtime.enable");
await cdp.send("Page.enable");
await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await cdp.send("Network.enable");

// Полная картина по сети: когда атласы реально докачались.
const net = [];
ws.addEventListener("message", (m) => {
  const msg = JSON.parse(m.data);
  if (msg.method === "Network.loadingFinished" && msg.params.encodedDataLength > 1000) {
    net.push({ id: msg.params.requestId, bytes: Math.round(msg.params.encodedDataLength / 1024) });
  }
  if (msg.method === "Network.responseReceived" && /atlas|phaser/.test(msg.params.response.url)) {
    msg.params.response._url = msg.params.response.url.split("/").pop();
    net.push({ id: msg.params.requestId, url: msg.params.response._url });
  }
});

const t0 = Date.now();
await cdp.send("Page.navigate", { url: URL });
await waitFor(`document.querySelectorAll('.node').length > 0`);
console.log("карта готова через:", Date.now() - t0, "мс");
await sleep(1500); // дать догрузиться тому, что карта потянула сама

const enter = async (label) => {
  await evalJs(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Играть'))?.click() ?? null`);
  const ms = await waitFor(`window.__match3?.game?.scene?.isActive('game') ?? false`);
  const ready2 = await waitFor(`(() => { const s = window.__match3?.game?.scene.getScene('game'); return !!s && s.sys.isActive() && s.children.list.length > 20; })()`);
  console.log(`${label}: сцена активна через ${ms} мс, поле отрисовано через ${ready2} мс`);
  return ms;
};

// Первый вход: узел кампании открыт модалкой? Идём стандартным путём стопа.
await evalJs(`[...document.querySelectorAll('.node:not(.node-lock)')].pop()?.click() ?? null`);
await sleep(600);
await enter("вход #1 (холодный)");

// Выход на карту и повторный вход — что кэшируется между инстансами Phaser.
await evalJs(`document.querySelector('[aria-label="Назад"]')?.click() ?? null`);
await sleep(600);
const hasMap = await evalJs(`document.querySelectorAll('.node').length > 0`);
if (hasMap) {
  await evalJs(`[...document.querySelectorAll('.node:not(.node-lock)')].pop()?.click() ?? null`);
  await sleep(600);
  await enter("вход #2 (тёплый HTTP-кэш)");
} else {
  console.log("повторный вход пропущен: не вернулись на карту");
}

console.log("сеть (>1КБ):", JSON.stringify(net.slice(0, 20)));
chrome.kill();
process.exit(0);
