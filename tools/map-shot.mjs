/**
 * Снимает каждую секцию карты глав с живого dev-сервера: headless Chrome,
 * свежий профиль (реальный сейв пользователя не трогается), скролл к секции,
 * клип по её getBoundingClientRect. Запуск: node tools/map-shot.mjs [url]
 * Файлы: /tmp/map-shot-chapterN.png
 */
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = process.argv[2] ?? "http://localhost:5183/";
const PORT = 9348;

const profile = mkdtempSync(join(tmpdir(), "chrome-mapshot-"));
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
  } catch {
    /* стартует */
  }
  await sleep(250);
}
const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const ws = new WebSocket(list.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener("open", resolve, { once: true });
  ws.addEventListener("error", reject, { once: true });
});
const cdp = new Cdp(ws);
async function evalJs(expression) {
  const res = await cdp.send("Runtime.evaluate", { expression, returnByValue: true });
  if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails));
  return res.result.value;
}

await cdp.send("Runtime.enable");
await cdp.send("Page.enable");
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await cdp.send("Page.navigate", { url: URL });
await sleep(3500);

const n = await evalJs(`document.querySelectorAll('section').length`);
console.log("секций карты:", n);
for (let i = 0; i < n; i++) {
  const box = await evalJs(`(() => { const s = document.querySelectorAll('section')[${i}];
    s.scrollIntoView({ block: 'start' }); return null; })()`);
  await sleep(450);
  const rect = await evalJs(`(() => { const s = document.querySelectorAll('section')[${i}];
    const r = s.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
  const shot = await cdp.send("Page.captureScreenshot", {
    format: "png",
    clip: { x: rect.x, y: Math.max(0, rect.y), width: rect.w, height: Math.min(1600, rect.h), scale: 1 },
  });
  const file = join(tmpdir(), `map-shot-chapter${i + 1}.png`);
  writeFileSync(file, Buffer.from(shot.data, "base64"));
  console.log(`глава ${i + 1}: ${Math.round(rect.w)}x${Math.round(rect.h)} → ${file}`);
}
chrome.kill();
process.exit(0);
