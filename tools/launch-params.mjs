import { readFileSync } from "node:fs";
import { join } from "node:path";
import { signLaunchParams } from "../server/auth.ts";

/**
 * Отладочный инструмент: подписанные параметры запуска для локальной проверки
 * сервиса сейвов. Подпись считается тем же кодом, что и на сервере
 * (server/auth.ts), а ключ берётся из server/.env — то есть из того, под которым
 * сервер её сверяет. Внутри VK параметры присылает платформа, здесь их приходится
 * сочинять.
 *
 *   node tools/launch-params.mjs --user 10001
 *   node tools/launch-params.mjs --user 10001 --url
 *   node tools/launch-params.mjs --user 10001 --key <защитный ключ>
 */

function readKey(flagKey) {
  const file = join(process.cwd(), "server", ".env");
  let fromFile = "";
  try {
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = /^\s*VK_SECURE_KEY\s*=\s*(.+?)\s*$/.exec(line);
      if (m) fromFile = m[1];
    }
  } catch {
    /* файла нет — остаётся то, что дали из строки */
  }
  return flagKey || process.env.VK_SECURE_KEY || fromFile;
}

const args = process.argv.slice(2);
const pick = (name) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : "";
};
const has = (name) => args.includes(name);

const userId = Number(pick("--user")) || 10001;
const appId = Number(pick("--app")) || 54071180;
const vkTs = Number(pick("--ts")) || Math.floor(Date.now() / 1000);
const key = readKey(pick("--key"));

if (!key) {
  console.error("Нет защитного ключа: заполните VK_SECURE_KEY в server/.env или дайте --key.");
  process.exit(1);
}

const query = signLaunchParams(
  {
    vk_app_id: appId,
    vk_user_id: userId,
    vk_ts: vkTs,
    vk_platform: pick("--platform") || "desktop_web",
    vk_language: pick("--lang") || "ru",
    vk_is_app_user: 1,
  },
  key,
);

console.log(has("--url") ? `http://localhost:${pick("--port") || 5183}/?${query}` : `?${query}`);
console.error(`игрок ${userId}, параметры подписаны на ${new Date(vkTs * 1000).toISOString()}`);