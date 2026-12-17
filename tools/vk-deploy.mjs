/**
 * Выкладка в VK Hosting. Секрет лежит в .env.vk (файл в .gitignore), поэтому в
 * репозиторий не попадает ничего лишнего, а токены не печатаются в лог.
 *
 *   node tools/vk-deploy.mjs --check   проверить доступ, ничего не загружая
 *   node tools/vk-deploy.mjs           собрать и выложить на dev-контур
 *   node tools/vk-deploy.mjs --prod    выложить на production
 *
 * Важный нюанс VK: сервисного токена (client_id + secret) для хостинга хватает
 * только на чтение настроек — apps.getGoHostingUploadServer требует пользовательский
 * токен владельца приложения. Поэтому приоритет такой:
 *   1) VK_ACCESS_TOKEN из .env.vk — готовый пользовательский токен, выкладка молча;
 *   2) иначе CLI сам поднимает device-авторизацию: печатает ссылку, её надо открыть
 *      в браузере под тем аккаунтом, которому принадлежит приложение.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv } from "vite";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const API_HOST = "https://api.vk.ru/method/";
const VERSION = "5.131";
const ENV_DEV = 1;
const ENV_PROD = 2;

function readEnv() {
  const file = join(ROOT, ".env.vk");
  if (!existsSync(file)) {
    console.error("Нет .env.vk — положите туда VK_APP_ID и VK_APP_SECRET (файл в .gitignore).");
    process.exit(1);
  }
  const out = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z_]+)\s*=\s*(.+?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2];
  }
  if (!out.VK_APP_ID) {
    console.error("В .env.vk нужен VK_APP_ID.");
    process.exit(1);
  }
  return out;
}

/** Сервисный токен: его VK выдаёт по секрету приложения, expires_in у него 0. */
async function serviceToken({ VK_APP_ID, VK_APP_SECRET }) {
  if (!VK_APP_SECRET) return null;
  const q = new URLSearchParams({
    client_id: VK_APP_ID,
    client_secret: VK_APP_SECRET,
    grant_type: "client_credentials",
  });
  const r = await fetch(`https://oauth.vk.ru/access_token?${q}`);
  const j = await r.json();
  if (!j.access_token) {
    console.error("VK не выдал сервисный токен:", JSON.stringify(j));
    console.error("Проверьте «Ключ приложения» на https://vk.com/apps?act=manage");
    return null;
  }
  return j.access_token;
}

async function api(method, token, params = {}) {
  // cli_version обязателен для методов хостинга: без него VK отвечает 100.
  const q = new URLSearchParams({ ...params, cli_version: "2", access_token: token, v: VERSION });
  const r = await fetch(`${API_HOST}${method}?${q}`);
  return r.json();
}

/**
 * apps.getGoHostingUploadServer — единственный метод, который безопасно дёргать
 * до выкладки: он проверяет, что токен принят и хостинг приложения доступен, но
 * ничего не меняет. Ответ не печатаем целиком: в upload_url зашит ключ.
 */
async function probeHosting(appId, token, environment) {
  const res = await api("apps.getGoHostingUploadServer", token, { app_id: appId, environment });
  if (res.error) return { ok: false, error: res.error };
  const url = res.response?.upload_url || res.upload_url;
  if (!url) return { ok: false, error: { error_code: 0, error_msg: `пустой ответ: ${JSON.stringify(res).slice(0, 120)}` } };
  // В upload_url зашит JWT-ключ загрузки — наружу отдаём только хост.
  return { ok: true, host: new URL(url).host };
}

async function main() {
  const args = process.argv.slice(2);
  if (!args.includes("--check")) {
    const syncUrl = loadEnv("production", ROOT, "VITE_").VITE_SYNC_URL;
    let api;
    try {
      api = new URL(syncUrl);
    } catch {
      throw new Error("Перед выкладкой задайте публичный HTTPS-адрес сервиса в VITE_SYNC_URL");
    }
    const host = api.hostname.toLowerCase();
    if (
      api.protocol !== "https:" || api.username || api.password || api.search || api.hash || api.pathname !== "/" ||
      !host.includes(".") || host.endsWith(".localhost") || host.endsWith(".local") ||
      /^(127\.|0\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
    ) {
      throw new Error("VITE_SYNC_URL должен указывать на публичный HTTPS-сервис, не на localhost");
    }
    let healthy = false;
    try {
      const res = await fetch(new URL("/healthz", api), { signal: AbortSignal.timeout(10_000) });
      const body = await res.json();
      healthy = res.ok && body.ok === true && body.auth === true;
    } catch {
      healthy = false;
    }
    if (!healthy) throw new Error("Сервис сохранений недоступен по HTTPS или вход VK не настроен; выкладка остановлена");
  }
  const env = readEnv();
  const environment = args.includes("--prod") ? ENV_PROD : ENV_DEV;
  const named = environment === ENV_PROD ? "production" : "dev";

  let token = env.VK_ACCESS_TOKEN || null;
  let kind = token ? "пользовательский из .env.vk" : null;

  if (!token) {
    const svc = await serviceToken(env);
    if (svc) {
      const check = await probeHosting(env.VK_APP_ID, svc, environment);
      if (check.ok) {
        token = svc;
        kind = "сервисный";
        console.log(`Сервисный токен принят, загрузка на ${check.host}/…`);
      } else {
        console.log(
          `Сервисный токен получен (длина ${svc.length}), но хостинг его отверг: ` +
            `${check.error.error_code} ${check.error.error_msg}`,
        );
        console.log("Для выкладки нужен пользовательский токен владельца приложения.");
      }
    }
  } else {
    const check = await probeHosting(env.VK_APP_ID, token, environment);
    if (!check.ok) {
      console.error(`VK отверг VK_ACCESS_TOKEN: ${JSON.stringify(check.error)}`);
      console.error(
        check.error.error_code === 5
          ? "Токен не принадлежит этому приложению или протух — перезапустите npm run vk:auth."
          : "Метод хостинга недоступен: проверьте, что в настройках приложения включён режим Mini App.",
      );
      process.exit(1);
    }
    console.log(`Пользовательский токен принят, загрузка на ${check.host}/…`);
  }

  if (args.includes("--check")) {
    console.log(
      token
        ? `Доступ к хостингу есть (контур ${named}, токен: ${kind}).`
        : `Доступа нет: CLI пойдёт в device-авторизацию — надо открыть ссылку в браузере.`,
    );
    return;
  }

  console.log("\nСборка…");
  const build = spawnSync("npm", ["run", "build"], { cwd: ROOT, stdio: "inherit", shell: true });
  if (build.status !== 0) process.exit(build.status ?? 1);

  console.log(`\nВыкладка на контур ${named}…`);
  if (!token) {
    console.log("Токена нет — vk-miniapps-deploy сам попросит открыть ссылку авторизации.");
  }
  const deploy = spawnSync("npx", ["vk-miniapps-deploy"], {
    cwd: ROOT,
    stdio: "inherit",
    shell: true,
    env: {
      ...process.env,
      ...(token ? { MINI_APPS_ACCESS_TOKEN: token } : {}),
      MINI_APPS_APP_ID: env.VK_APP_ID,
      MINI_APPS_ENVIRONMENT: named,
    },
  });
  process.exit(deploy.status ?? 1);
}

main().catch((e) => {
  console.error("Сбой:", e instanceof Error ? e.message : e);
  process.exit(1);
});
