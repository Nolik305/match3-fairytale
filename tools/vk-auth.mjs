/**
 * Авторизация для VK Hosting без выкладки.
 *
 *   node tools/vk-auth.mjs
 *
 * Секрет приложения (VK_APP_SECRET) даёт только сервисный токен, а методы
 * хостинга принимают пользовательский токен владельца. Поэтому повторяем
 * device-поток официального CLI: получаем код, печатаем ссылку, ждём подтверждения
 * в браузере и пишем токен в .env.vk (файл в .gitignore). Токен не печатается.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ENV_FILE = join(ROOT, ".env.vk");
const OAUTH_HOST = "https://oauth.vk.ru/";
const DEPLOY_APP_ID = 6670517;
const TIMEOUT_MS = 1_500_000;

function appId() {
  if (!existsSync(ENV_FILE)) {
    console.error("Нет .env.vk — нужен VK_APP_ID.");
    process.exit(1);
  }
  const m = /^\s*VK_APP_ID\s*=\s*(\d+)/m.exec(readFileSync(ENV_FILE, "utf8"));
  if (!m) {
    console.error("В .env.vk нет VK_APP_ID.");
    process.exit(1);
  }
  return m[1];
}

/** Заменяем (или дописываем) VK_ACCESS_TOKEN, остальные строки не трогаем. */
function saveToken(token, expiresIn) {
  const text = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, "utf8") : "";
  const line = `VK_ACCESS_TOKEN=${token}`;
  const re = /^\s*#?\s*VK_ACCESS_TOKEN=.*$/m;
  const next = re.test(text)
    ? text.replace(re, line)
    : `${text.endsWith("\n") || text === "" ? "" : "\n"}${line}\n`;
  writeFileSync(ENV_FILE, next, "utf8");
  console.log(`Токен записан в .env.vk${expiresIn ? ` (живёт до ${new Date(Number(expiresIn) * 1000).toLocaleString("ru-RU")})` : ""}.`);
}

async function main() {
  const app = appId();
  const q = new URLSearchParams({ scope: "offline", client_id: String(DEPLOY_APP_ID), mini_app_id: app });
  const res = await fetch(`${OAUTH_HOST}get_auth_code?${q}`);
  const json = await res.json();
  if (json.error) {
    console.error("get_auth_code:", JSON.stringify(json.error));
    process.exit(1);
  }
  const { auth_code: code, device_id: device } = json;
  if (!code || !device) {
    console.error("VK не вернул код авторизации:", JSON.stringify(json));
    process.exit(1);
  }

  console.log("Откройте ссылку под аккаунтом — владельцем приложения и нажмите «Разрешить»:\n");
  console.log(`  ${OAUTH_HOST}code_auth?stage=check&code=${code}&revoke=1\n`);
  console.log(`Ждём подтверждения ${Math.round(TIMEOUT_MS / 60000)} мин…`);

  const until = Date.now() + TIMEOUT_MS;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 3000));
    const t = new URLSearchParams({ device_id: device, client_id: String(DEPLOY_APP_ID), mini_app_id: app });
    const r = await fetch(`${OAUTH_HOST}code_auth_token?${t}`);
    if (r.status === 200) {
      const j = await r.json();
      if (!j.access_token) {
        console.error("Ответ без токена:", JSON.stringify(j).slice(0, 200));
        process.exit(1);
      }
      saveToken(j.access_token, j.expires_in);
      console.log("Готово: npm run deploy выложит сборку без лишних вопросов.");
      return;
    }
    process.stdout.write(".");
  }
  console.error("\nВремя ожидания вышло. Запустите снова.");
  process.exit(1);
}

main().catch((e) => {
  console.error("Сбой:", e instanceof Error ? e.message : e);
  process.exit(1);
});
