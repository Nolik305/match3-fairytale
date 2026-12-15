/**
 * Снимает главное меню на двух ширинах: телефон (390x844) и десктоп (1280x800).
 * Свежий профиль chrome + сейв с прогрессом, чтобы были видны звёзды и замки.
 * Запуск: node tools/menu-shot.mjs [url]
 * Файлы: /tmp/menu-phone.png, /tmp/menu-pc.png
 */
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = process.argv[2] ?? "http://localhost:5183/";
const BASE_PORT = 9351;

const SAVE = JSON.stringify({
  v: 1,
  level: 6,
  wins: 9,
  stars: { 1: 3, 2: 2, 3: 3, 4: 1, 5: 2 },
  coins: 1240,
  gems: 12,
});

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

async function shot(port, width, height, out, scrollPx = 0) {
  const profile = mkdtempSync(join(tmpdir(), "chrome-menu-"));
  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--enable-unsafe-swiftshader",
      "--hide-scrollbars",
      `--window-size=${width},${height}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  try {
    for (let i = 0; i < 60; i++) {
      try {
        if ((await fetch(`http://127.0.0.1:${port}/json/version`)).ok) break;
      } catch {
        /* стартует */
      }
      await sleep(250);
    }
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const ws = new WebSocket(list.find((t) => t.type === "page").webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve, { once: true });
      ws.addEventListener("error", reject, { once: true });
    });
    const cdp = new Cdp(ws);
    await cdp.send("Page.enable");
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `localStorage["skaz-kristally:save:v1"] = ${JSON.stringify(SAVE)};`,
    });
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 500 });
    await cdp.send("Page.navigate", { url: URL });
    await sleep(3000);
    if (scrollPx) {
      await cdp.send("Runtime.evaluate", {
        expression: `document.querySelector(".flex-1.overflow-y-auto")?.scrollTo(0, ${scrollPx})`,
      });
      await sleep(600);
    }
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(out, Buffer.from(data, "base64"));
    console.log(`снимок → ${out}`);
    ws.close();
  } finally {
    chrome.kill();
  }
}

await shot(BASE_PORT, 390, 844, join(tmpdir(), "menu-phone.png"));
await shot(BASE_PORT + 2, 390, 844, join(tmpdir(), "menu-phone-scroll.png"), 640);
await shot(BASE_PORT + 1, 1280, 800, join(tmpdir(), "menu-pc.png"));