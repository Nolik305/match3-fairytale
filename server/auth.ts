import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Кто есть кто: внутри контейнера VK платформа сама передаёт параметры запуска
 * (`vk_user_id`, `vk_app_id`, `vk_ts`, …) и подпись `sign` — HMAC-SHA256 по
 * отсортированным параметрам от защитного ключа приложения, в base64url.
 *
 * Алгоритм совпадает с официальным примером VKCOM/vk-apps-launch-params: в канон
 * входят только параметры `vk_*`, отсортированные по ключу и склеенные как
 * `key=encodeURIComponent(value)`, а подпись — HMAC-SHA256 от этой строки в
 * base64url без выравнивания. Ключ живёт только на сервере, поэтому проверку
 * делает он, а не браузер.
 */

const enc = (v: string): string => encodeURIComponent(v);

/**
 * Каноническая строка для подписи: только параметры запуска `vk_*`, отсортированные
 * по ключу и склеенные как `key=encodeURIComponent(value)`. Именно так их считает
 * платформа — лишние параметры в строке (наш отладочный флаг, например) подпись
 * не ломают, а `sign` в канон не входит.
 */
export function canonicalQuery(search: string): string {
  const params = new URLSearchParams(search.replace(/^\?/, ""));
  return Array.from(params.entries())
    .filter(([k]) => k.startsWith("vk_"))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${enc(v)}`)
    .join("&");
}

export function signCanonical(canonical: string, secretKey: string): string {
  return createHmac("sha256", secretKey).update(canonical).digest("base64url");
}

export interface LaunchIdentity {
  userId: number;
  vkTs: number;
  platform: string;
  language: string;
}

export type VerifyResult = { ok: true; identity: LaunchIdentity } | { ok: false; reason: string };

/**
 * Проверка подписи плюс две свежестные проверки: номер приложения и возраст
 * `vk_ts`. Без возраста подписанную строку можно было бы переиспользовать в
 * бесконечность, а чужой app_id — авторизоваться под нашим приложением.
 *
 * `vk_ts` приходит в секундах и не на всех платформах: когда его нет, проверку
 * возраста пропускаем — иначе часть игроков осталась бы без синхронизации вовсе.
 */
export function verifyLaunch(
  search: string,
  opts: { secretKey: string; appId: number; maxAgeMs: number; now?: number },
): VerifyResult {
  const now = opts.now ?? Date.now();
  const params = new URLSearchParams(search.replace(/^\?/, ""));
  const sign = params.get("sign");
  if (!sign) return { ok: false, reason: "нет подписи sign — вне контейнера VK" };

  const appId = Number(params.get("vk_app_id"));
  if (appId !== opts.appId) return { ok: false, reason: `подписан чужой app_id ${appId}` };

  const vkTs = Number(params.get("vk_ts"));
  if (Number.isFinite(vkTs) && vkTs > 0) {
    const ageMs = Math.abs(now - vkTs * 1000);
    if (ageMs > opts.maxAgeMs) {
      return { ok: false, reason: `параметрам запуска ${Math.round(ageMs / 60000)} мин — подпись просрочена` };
    }
  }

  const userId = Number(params.get("vk_user_id"));
  if (!Number.isInteger(userId) || userId <= 0) return { ok: false, reason: "нет vk_user_id" };

  const expected = signCanonical(canonicalQuery(search), opts.secretKey);
  const a = Buffer.from(expected);
  const b = Buffer.from(sign);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: "подпись не сходится" };

  return {
    ok: true,
    identity: {
      userId,
      vkTs,
      platform: params.get("vk_platform") ?? "",
      language: params.get("vk_language") ?? "",
    },
  };
}

/** Подпись для тестов и отладочного инструмента: та же канонизация, что и у VK. */
export function signLaunchParams(params: Record<string, string | number | boolean>, secretKey: string): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    p.set(k, typeof v === "boolean" ? (v ? "1" : "0") : String(v));
  }
  const canonical = canonicalQuery(p.toString());
  return `${canonical}&sign=${signCanonical(canonical, secretKey)}`;
}

/* --- Сессии ------------------------------------------------------------- */

const b64url = (text: string): string => Buffer.from(text, "utf8").toString("base64url");

function hmac(secret: string, data: string): string {
  return createHmac("sha256", secret).update(data).digest("base64url");
}

/**
 * Число 0..1 из секретного ключа и строки-носа. Из него сервер выбирает сектор
 * колеса: игрок ключа не знает, поэтому подстроить выпадение выбором сектора в
 * запросе не выходит.
 */
export function rngFrom(secret: string, namespace: string): number {
  const hex = createHmac("sha256", secret).update(namespace).digest("hex").slice(0, 12);
  return parseInt(hex, 16) / 2 ** 48;
}

/**
 * Сессийный токен — компактный JWT (HS256) с id игрока и сроком жизни.
 * Внутри VK авторизация повторяется при каждом запуске, поэтому токен не
 * хранится вечно и его потеря не открывает чужой сейв надолго.
 */
export function issueToken(userId: number, secret: string, ttlMs: number, now = Date.now()): string {
  const head = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify({ sub: userId, exp: now + ttlMs, iat: now, jti: randomBytes(8).toString("hex") }));
  return `${head}.${body}.${hmac(secret, `${head}.${body}`)}`;
}

export function readToken(token: string, secret: string, now = Date.now()): number | null {
  const [head, body, sig] = token.split(".");
  if (!head || !body || !sig) return null;
  const expected = hmac(secret, `${head}.${body}`);
  const a = Buffer.from(expected);
  const b = Buffer.from(sig);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { sub?: number; exp?: number };
    if (typeof payload.sub !== "number" || typeof payload.exp !== "number") return null;
    if (payload.exp <= now) return null;
    return payload.sub;
  } catch {
    return null;
  }
}