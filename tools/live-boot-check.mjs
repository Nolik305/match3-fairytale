/**
 * Диагностика запуска бандла с живого URL: headless Chrome, опрос готовности
 * вместо фиксированной паузы. Запуск: node tools/live-boot-check.mjs <url>
 */
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = process.argv[2];
if (!URL) {
  console.error("нужен URL");
  process.exit(1);
}
const PORT = 9349;
const profile = mkdtempSync(join(tmpdir(), "chrome-liveboot-"));
const chrome = spawn(
  CHROME,
  ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--enable-unsafe-swiftshader", "--window-size=390,844", "about:blank"],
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
const evalJs = async (expression) => {
  const res = await cdp.send("Runtime.evaluate", { expression, returnByValue: true });
  if (res.exceptionDetails) return `EXC: ${JSON.stringify(res.exceptionDetails).slice(0, 300)}`;
  return res.result.value;
};
await cdp.send("Runtime.enable");
await cdp.send("Page.enable");
await cdp.send("Log.enable");
const errors = [];
ws.addEventListener("message", (m) => {
  const msg = JSON.parse(m.data);
  if (msg.method === "Log.entryAdded") {
    const e = msg.params.entry;
    if (e.level === "error") errors.push(`${e.source}: ${String(e.text).slice(0, 200)}`);
  }
  if (msg.method === "Runtime.exceptionThrown") {
    errors.push(`EXC: ${JSON.stringify(msg.params.exceptionDetails?.exception?.description ?? "").slice(0, 200)}`);
  }
});
await cdp.send("Page.navigate", { url: URL });
let last = "";
for (let t = 1; t <= 40; t++) {
  await sleep(1000);
  const probe = await evalJs(
    `JSON.stringify({ready:document.readyState,title:document.title,sections:document.querySelectorAll('section').length,boot:!!document.getElementById('boot'),rootKids:document.getElementById('root')?.childElementCount??-1,scripts:document.scripts.length})`,
  );
  last = probe;
  const parsed = typeof probe === "string" && probe.startsWith("{") ? JSON.parse(probe) : {};
  if (parsed.sections > 0 || parsed.rootKids > 0 || t === 40) break;
  if (t % 5 === 0) console.log(`t=${t}s`, probe);
}
console.log("итог:", last);
console.log("ошибки:", errors.length ? errors.slice(0, 8) : "нет");
chrome.kill();
process.exit(0);
