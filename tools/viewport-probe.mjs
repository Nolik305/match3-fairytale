/**
 * Диагностика портретной вёрстки: открываем игру (dev-сервер или прод-сборку по
 * пути VK-хостинга) на телефенном вьюпорте и печатаем всю цепочку коробок до
 * холста плюс внутренности ScaleManager. Нужно понять, почему полотно ниже
 * контейнера и сверху/снизу остаются тёмные полосы.
 *
 *   node tools/viewport-probe.mjs [url] [ширина] [высота]
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { join, normalize, resolve, sep } from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const DIST = "C:/Users/prkde/Documents/match3-fairytale/dist";
const PORT = 5199;
const SUB = "/app54071180/dev/";
const TARGET = process.argv[2] || `http://127.0.0.1:${PORT}${SUB}`;
const VW = Number(process.argv[3] || 460);
const VH = Number(process.argv[4] || 880);
const SHOT = join("C:", "Users", "prkde", "AppData", "Local", "Temp", "match3-shots", `probe-${VW}x${VH}.png`);
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".json": "application/json",
  ".webp": "image/webp",
  ".mp3": "audio/mpeg",
};

let url = TARGET;
let server;
if (TARGET.startsWith("http://127.0.0.1:" + PORT)) {
  server = createServer((req, res) => {
    const rel = normalize(decodeURIComponent(req.url.slice(SUB.length)).split("?")[0] || "index.html");
    const file = resolve(DIST, rel);
    if (!file.startsWith(resolve(DIST) + sep) || !existsSync(file)) {
      res.writeHead(404);
      res.end("no");
      return;
    }
    res.writeHead(200, { "content-type": MIME[rel.slice(rel.lastIndexOf("."))] || "application/octet-stream" });
    res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(PORT, "127.0.0.1", r));
}

const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=9334", "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--hide-scrollbars", `--window-size=${VW},${VH}`, "about:blank"], { stdio: "ignore" });
let ws;
for (let i = 0; i < 60 && !ws; i++) {
  await new Promise((r) => setTimeout(r, 250));
  try {
    const list = await (await fetch("http://127.0.0.1:9334/json/list")).json();
    const page = list.find((t) => t.type === "page");
    if (page) ws = new WebSocket(page.webSocketDebuggerUrl);
  } catch {
    /* chrome ещё поднимается */
  }
}
if (!ws) {
  console.log("нет CDP");
  chrome.kill();
  server?.close();
  process.exit(1);
}
await new Promise((r) => ws.addEventListener("open", r));

let id = 0;
const pend = new Map();
const logs = [];
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.method === "Log.entryAdded") logs.push(m.params.entry.text.slice(0, 160));
  if (m.id && pend.has(m.id)) pend.get(m.id)(m);
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) return "ERR " + (r.result.exceptionDetails.exception?.description || "").split("\n")[0];
  return r.result?.result?.value;
};

await send("Runtime.enable");
await send("Log.enable");
await send("Emulation.setTouchEmulationEnabled", { enabled: true });
await send("Emulation.setDeviceMetricsOverride", { width: VW, height: VH, deviceScaleFactor: 2, mobile: true });
await send("Page.navigate", { url });
await new Promise((r) => setTimeout(r, 4500));
await ev(`document.querySelector('.node')?.click()`);
await new Promise((r) => setTimeout(r, 1200));
await ev(`[...document.querySelectorAll('button')].find(b=>/Играть/.test(b.textContent))?.click()`);
await new Promise((r) => setTimeout(r, 3500));

console.log(
  await ev(
    `JSON.stringify((() => {
      const c = document.querySelector('canvas');
      if (!c) return { canvas: null };
      const box = (el) => el ? [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)] : null;
      const g = window.__match3?.game;
      const s = g?.scale;
      return {
        inner: [innerWidth, innerHeight],
        doc: [document.documentElement.clientWidth, document.documentElement.scrollWidth, document.documentElement.scrollHeight],
        app: box(document.querySelector('.h-dvh')),
        header: box(document.querySelector('header')),
        hudRow: box(document.querySelector('header + div')),
        playBox: box(c.parentElement?.parentElement),
        phaserParent: box(c.parentElement),
        canvas: [c.getBoundingClientRect().width, c.getBoundingClientRect().height, c.width, c.height],
        canvasStyle: c.getAttribute('style'),
        bar: box(document.querySelector('.h-dvh > div:nth-child(4)')),
        scale: s ? {
          mode: s.scaleMode, autoCenter: s.autoCenter,
          parent: [s.parentWidth, s.parentHeight], game: [s.width, s.height],
          base: [s.gameSize?.width, s.gameSize?.height], canvasInParent: [s.canvas?.width, s.canvas?.height],
          display: [s.displaySize?.width, s.displaySize?.height],
          factor: [s.scaleFactorX, s.scaleFactorY],
        } : 'no-hook',
      };
    })(), null, 1)`,
  ),
);

const shot = await send("Page.captureScreenshot", { format: "png" });
mkdirSync(join("C:", "Users", "prkde", "AppData", "Local", "Temp", "match3-shots"), { recursive: true });
if (shot.result?.data) {
  writeFileSync(SHOT, Buffer.from(shot.result.data, "base64"));
  console.log("снимок:", SHOT);
}
console.log("--- консоль ---", logs.length ? "\n" + logs.join("\n") : "нет");
chrome.kill();
server?.close();
process.exit(0);
