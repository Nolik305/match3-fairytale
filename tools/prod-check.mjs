/**
 * Дым-тест готовой сборки по адресу с подкаталогом — так, как её раздаёт VK
 * hosting (https://…/app<id>/dev/index.html). Проверяет, что относительные пути
 * из base: "./" доезжают до assets, карта собирается, уровень запускается, и в
 * консоли нет ни одной ошибки. Запуск: node tools/prod-check.mjs [выходной каталог]
 */

import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const DIST = resolve(fileURLToPath(new URL(".", import.meta.url)), "..", "dist");
const OUT = process.argv[2] ?? join(tmpdir(), "match3-prod");
const SUBPATH = "/app54071180/dev/";
const PORT = 5199;
const APP_URL = `http://127.0.0.1:${PORT}${SUBPATH}`;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

const server = createServer((req, res) => {
  const rel = decodeURIComponent(req.url.split("?")[0]).replace(SUBPATH, "");
  const file = resolve(join(DIST, rel || "index.html"));
  if (!file.startsWith(DIST + sep) && file !== join(DIST, "index.html")) {
    res.writeHead(403).end();
    return;
  }
  try {
    const body = readFileSync(file);
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" }).end(body);
  } catch {
    res.writeHead(404).end("нет файла");
  }
});
await new Promise((r) => server.listen(PORT, r));

mkdirSync(OUT, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), "chrome-prod-"));
const chrome = spawn(
  CHROME,
  [
    "--headless=new",
    "--remote-debugging-port=9334",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "--enable-unsafe-swiftshader",
    "--hide-scrollbars",
    "--window-size=480,900",
    "about:blank",
  ],
  { stdio: "ignore" },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const failed = [];

async function attach() {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:9334/json/version`)).ok) break;
    } catch {
      /* ещё стартует */
    }
    await sleep(250);
  }
  const list = await (await fetch(`http://127.0.0.1:9334/json/list`)).json();
  const ws = new WebSocket(list.find((t) => t.type === "page").webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener("open", res, { once: true });
    ws.addEventListener("error", rej, { once: true });
  });
  return { ws, next: 1, pending: new Map() };
}

const cdp = await attach();
const send = (method, params = {}) =>
  new Promise((resolve_, reject) => {
    const id = cdp.next++;
    cdp.pending.set(id, { resolve: resolve_, reject });
    cdp.ws.send(JSON.stringify({ id, method, params }));
  });
cdp.ws.addEventListener("message", (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && cdp.pending.has(msg.id)) {
    const { resolve: r, reject } = cdp.pending.get(msg.id);
    cdp.pending.delete(msg.id);
    msg.error ? reject(new Error(JSON.stringify(msg.error))) : r(msg.result);
  } else if (msg.method === "Runtime.exceptionThrown") {
    errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
  } else if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") {
    errors.push(`${msg.params.entry.source}: ${msg.params.entry.text}`);
  } else if (msg.method === "Network.loadingFailed") {
    failed.push(msg.params.request);
  } else if (msg.method === "Network.responseReceived" && msg.params.response.status >= 400) {
    failed.push(`${msg.params.response.status} ${msg.params.response.url}`);
  }
});

const js = async (expression) => {
  const res = await send("Runtime.evaluate", { expression, returnByValue: true });
  if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails));
  return res.result.value;
};
const shot = async (name) => {
  const { data } = await send("Page.captureScreenshot", { format: "png" });
  const file = join(OUT, `${name}.png`);
  (await import("node:fs")).writeFileSync(file, Buffer.from(data, "base64"));
  console.log("скриншот:", file);
};

await send("Runtime.enable");
await send("Log.enable");
await send("Network.enable");
await send("Page.enable");
await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
await send("Emulation.setDeviceMetricsOverride", { width: 460, height: 880, deviceScaleFactor: 1, mobile: true });

console.log("адрес:", APP_URL);
await send("Page.navigate", { url: APP_URL });
await sleep(3000);

console.log("заголовок:", await js("document.title"));
console.log("узлов карты:", await js("document.querySelectorAll('.node').length"));
console.log("открыто узлов:", await js("document.querySelectorAll('.node:not(.node-lock)').length"));
console.log("чипов валюты:", await js("document.querySelectorAll('.chip').length"));
console.log(
  "помещается в экран:",
  await js(
    `(() => ({ шире_экрана: [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > innerWidth + 1).length,
      горизонтальный_сдвиг: document.documentElement.scrollWidth - innerWidth }))()`,
  ),
);
await shot("01-map-prod");

await js(`[...document.querySelectorAll('.node:not(.node-lock)')].pop()?.click()`);
await sleep(500);
await js(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Играть'))?.click()`);
for (let i = 0; i < 40; i++) {
  if (await js("!!document.querySelector('canvas')")) break;
  await sleep(250);
}
console.log(
  "поле:",
  await js(
    `(() => { const c = document.querySelector('canvas'); if (!c) return null; const r = c.getBoundingClientRect();
      return { есть: true, x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; })()`,
  ),
);
await sleep(1500);
await shot("02-board-prod");

console.log("\n--- запросы с ошибкой ---");
console.log(failed.length ? [...new Set(failed)].join("\n") : "нет");
console.log("--- ошибки консоли ---");
console.log(errors.length ? [...new Set(errors)].join("\n") : "нет");

chrome.kill();
server.close();
process.exit(failed.length || errors.length ? 1 : 0);
