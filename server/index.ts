import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { issueToken, readToken, rngFrom, verifyLaunch } from "./auth";
import { applyActions, clampSnapshot, WHEEL_PAID_MAX, type QueuedAction, type SyncCtx } from "./commands";
import { openStore, type Store } from "./store";
import { pickWheelIndex, wheelPrizes, WHEEL_SPIN_GEMS } from "../src/meta/events";
import { dayIndex, defaultMeta, type MetaState } from "../src/meta/save";

/**
 * Сервис серверных сейвов. GitHub Pages отдаёт только статику, поэтому бэкенд живёт
 * отдельно: свой домен, свой HTTPS, своя база. Наружу — шесть маршрутов: вход по
 * подписи параметров запуска, чтение сейва, первичный перенос локального сейва,
 * прогон очереди действий, сектор колеса и сброс по подтверждению игрока.
 *
 * Секреты (защитный ключ VK и ключ сессий) читаются из server/.env и в лог не
 * печатаются; в ответе наружу нет ничего, кроме сейва игрока и его ревизии.
 */

// Сервис запускается из корня репозитория (npm-скрипт или pm2), поэтому .env и
// базу ищем относительно рабочего каталога: сборка лежит в server/dist, и путь
// от неё к корню всё равно уткнулся бы в чужую папку.
const ROOT = process.cwd();
const MAX_BODY = 512 * 1024;
const PRUNE_EVERY_MS = 3600_000;
/** Сколько суток счётчиков держим: лимиты наград смотрят только на сегодняшние. */
const COUNTER_KEEP_DAYS = 14;

interface Config {
  port: number;
  dbFile: string;
  secureKey: string;
  appId: number;
  sessionSecret: string;
  /** Ключа нет в .env — подписали временным, после перезапуска сессии сбросятся. */
  sessionEphemeral: boolean;
  sessionTtlMs: number;
  maxAgeMs: number;
  extraOrigins: string[];
  /** Локальные отладочные источники (localhost/127.0.0.1): только если явно включено в .env. */
  allowLocal: boolean;
  /** Сервис стоит за прокси: адрес игрока берётся из X-Forwarded-For, а не из сокета. */
  trustProxy: boolean;
}

function readDotEnv(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(file)) return out;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z_]+)\s*=\s*(.+?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

function loadConfig(): Config {
  const file = readDotEnv(join(ROOT, "server", ".env"));
  const pick = (key: string, fallback = ""): string => process.env[key] ?? file[key] ?? fallback;
  const session = pick("SESSION_SECRET");
  return {
    port: Number(pick("PORT", "8787")) || 8787,
    dbFile: pick("SYNC_DB", join(ROOT, "server", "data", "saves.sqlite")),
    secureKey: pick("VK_SECURE_KEY"),
    appId: Number(pick("SYNC_APP_ID", "54071180")) || 54071180,
    // Без своего ключа подписываем временным: общий публичный секрет открыл бы
    // чужие сейвы, а временный просто сбросит сессии при перезапуске.
    sessionSecret: session || randomBytes(32).toString("hex"),
    sessionEphemeral: !session,
    sessionTtlMs: (Number(pick("SESSION_TTL_DAYS", "7")) || 7) * 86_400_000,
    maxAgeMs: (Number(pick("LAUNCH_MAX_AGE_MIN", "60")) || 60) * 60_000,
    extraOrigins: pick("CORS_ORIGINS")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    allowLocal: /^(1|true|да)$/i.test(pick("ALLOW_LOCAL_ORIGINS")),
    trustProxy: /^(1|true|да)$/i.test(pick("TRUST_PROXY")),
  };
}

/** Разрешённый источник: домены VK, явный список из .env и localhost при ALLOW_LOCAL_ORIGINS. */
function originAllowed(origin: string, extra: string[], allowLocal: boolean): boolean {
  if (extra.includes(origin)) return true;
  let host: string;
  try {
    host = new URL(origin).hostname;
  } catch {
    return false;
  }
  if (allowLocal && (host === "localhost" || host === "127.0.0.1" || host === "[::1]")) return true;
  return (
    host === "vk.com" || host === "vk.ru" || host === "vk-apps.ru" ||
    host.endsWith(".vk.com") || host.endsWith(".vk.ru") || host.endsWith(".vk-apps.ru")
  );
}

interface RateBucket {
  count: number;
  resetAt: number;
}

function rateLimited(buckets: Map<string, RateBucket>, key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    b = { count: 0, resetAt: now + windowMs };
    buckets.set(key, b);
  }
  b.count += 1;
  return b.count > limit;
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw Object.assign(new Error("тело больше предела"), { status: 413 });
    chunks.push(chunk as Buffer);
  }
  if (!size) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    throw Object.assign(new Error("тело не JSON"), { status: 400 });
  }
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(text) });
  res.end(text);
}

function bearer(req: IncomingMessage): string {
  const h = req.headers.authorization ?? "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
}

const IP_LIKE = /^[0-9a-fA-F.:]+$/;

/**
 * Адрес игрока для лимитера. За прокси (Caddy, nginx) сокет-адрес у всех запросов
 * один — адрес прокси, и общий лимит задалвил бы всю игру. При TRUST_PROXY берём
 * правую запись X-Forwarded-For: её дописывает сам прокси, а подставленная клиентом
 * остаётся в начале списка, поэтому правая — настоящая.
 */
function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  const socket = req.socket.remoteAddress ?? "?";
  if (!trustProxy) return socket;
  const header = req.headers["x-forwarded-for"];
  const list = (Array.isArray(header) ? header[0] : header) ?? "";
  const last = list.split(",").pop()?.trim() ?? "";
  return last && IP_LIKE.test(last) ? last : socket;
}

function log(line: string): void {
  console.log(new Date().toISOString(), line);
}

export function createServerApp(cfg: Config, store: Store) {
  const buckets = new Map<string, RateBucket>();
  let lastPrune = 0;
  let lastBucketPrune = 0;

  /** Контекст прогона: счётчики и идентификаторы живут в базе, ключ случайности — в конфиге. */
  const syncCtx = (userId: number, now: number): SyncCtx => ({
    now,
    seen: (nid) => store.seenNid(userId, nid),
    remember: (nid) => store.noteNid(userId, nid, now),
    counter: (key, day) => store.counter(userId, key, day),
    bump: (key, day, by) => store.bump(userId, key, day, by),
    random: (ns) => rngFrom(cfg.sessionSecret, `wheel:${userId}:${ns}`),
  });

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const now = Date.now();
    const url = new URL(req.url ?? "/", "http://localhost");
    const origin = req.headers.origin ?? "";
    if (origin && !originAllowed(origin, cfg.extraOrigins, cfg.allowLocal)) {
      send(res, 403, { error: "чужой источник" });
      return;
    }
    if (origin) {
      res.setHeader("access-control-allow-origin", origin);
      res.setHeader("vary", "Origin");
      res.setHeader("access-control-allow-headers", "authorization, content-type");
      res.setHeader("access-control-allow-methods", "GET, POST, PUT, OPTIONS");
      res.setHeader("access-control-max-age", "600");
    }
    if (req.method === "OPTIONS") {
      res.writeHead(204).end();
      return;
    }

    const ip = clientIp(req, cfg.trustProxy);
    const route = `${req.method} ${url.pathname}`;
    const limit = url.pathname === "/auth" ? 30 : url.pathname === "/actions" ? 240 : 600;
    if (now - lastBucketPrune > PRUNE_EVERY_MS) {
      lastBucketPrune = now;
      for (const [key, b] of buckets) if (b.resetAt <= now) buckets.delete(key);
    }
    if (rateLimited(buckets, `${ip}:${url.pathname}`, limit, 60_000)) {
      send(res, 429, { error: "слишком часто" });
      return;
    }

    try {
      if (req.method === "GET" && url.pathname === "/healthz") {
        send(res, 200, { ok: true, auth: !!cfg.secureKey });
        return;
      }

      if (req.method === "POST" && url.pathname === "/auth") {
        const body = await readJson(req);
        const search = typeof body.search === "string" ? body.search : "";
        if (!cfg.secureKey) {
          send(res, 503, { error: "защитный ключ VK не настроен" });
          return;
        }
        const verified = verifyLaunch(search, { secretKey: cfg.secureKey, appId: cfg.appId, maxAgeMs: cfg.maxAgeMs });
        if (!verified.ok) {
          log(`auth отказ ${ip}: ${verified.reason}`);
          send(res, 401, { error: verified.reason });
          return;
        }
        if (now - lastPrune > PRUNE_EVERY_MS) {
          store.pruneNids(now - 7 * 86_400_000);
          // Счётчики суточные: без чистки таблица росла бы по строке на игрока,
          // ключ и сутки — то есть бесконечно.
          store.pruneCounters(dayIndex(now) - COUNTER_KEEP_DAYS);
          lastPrune = now;
        }
        const player = store.read(verified.identity.userId, now);
        const token = issueToken(verified.identity.userId, cfg.sessionSecret, cfg.sessionTtlMs, now);
        log(`auth игрок ${verified.identity.userId} rev=${player?.rev ?? 0}`);
        send(res, 200, {
          token,
          userId: verified.identity.userId,
          created: !player,
          rev: player?.rev ?? 0,
          save: player?.save ?? null,
        });
        return;
      }

      // Дальше — только по сессийному токену.
      const userId = readToken(bearer(req), cfg.sessionSecret);
      if (userId === null) {
        send(res, 401, { error: "нужен вход через VK" });
        return;
      }

      if (req.method === "GET" && url.pathname === "/save") {
        const player = store.read(userId, now);
        if (!player) {
          send(res, 404, { error: "сейва ещё нет" });
          return;
        }
        send(res, 200, { rev: player.rev, save: player.save, updatedAt: player.updatedAt });
        return;
      }

      if (req.method === "PUT" && url.pathname === "/save") {
        const body = await readJson(req);
        const raw = body.save as MetaState | undefined;
        if (!raw || typeof raw !== "object") {
          send(res, 400, { error: "нет сейва в теле" });
          return;
        }
        const existing = store.read(userId, now);
        if (existing) {
          send(res, 409, { error: "сейв на сервере уже есть", rev: existing.rev, save: existing.save });
          return;
        }
        store.db.exec("BEGIN IMMEDIATE");
        let rev: number;
        try {
          rev = store.migrate(userId, clampSnapshot(raw, now), now).rev;
          for (const nid of Array.isArray(body.nids) ? body.nids : []) {
            if (typeof nid === "string" && nid) store.noteNid(userId, nid.slice(0, 64), now);
          }
          store.db.exec("COMMIT");
        } catch (e) {
          store.db.exec("ROLLBACK");
          throw e;
        }
        log(`перенос игрок ${userId} rev=${rev}`);
        send(res, 200, { rev, save: store.read(userId, now)?.save ?? null });
        return;
      }

      // Сброс по подтверждению игрока: стираем серверную копию, иначе следующий
      // вход вернул бы старый прогресс. Из очереди действий это не делается нарочно.
      if (req.method === "POST" && url.pathname === "/reset") {
        const existing = store.read(userId, now);
        if (!existing) {
          send(res, 404, { error: "сейва ещё нет" });
          return;
        }
        const save = defaultMeta(now);
        const rev = existing.rev + 1;
        store.write(userId, save, rev, now);
        log(`сброс игрок ${userId} rev=${rev}`);
        send(res, 200, { rev, save });
        return;
      }

      // Сектор колеса выдаёт сервер до прокрутки: иначе джекпот крутят подстановкой
      // приза в запрос. Запрос ничего не списывает — счётчик спинов двигает действие.
      if (req.method === "POST" && url.pathname === "/wheel") {
        const player = store.read(userId, now);
        if (!player) {
          send(res, 409, { error: "сначала перенесите локальный сейв" });
          return;
        }
        const day = dayIndex(now);
        const free = player.save.wheelDay !== day;
        const c = syncCtx(userId, now);
        if (!free && c.counter("wheelPaid", day) >= WHEEL_PAID_MAX) {
          send(res, 429, { error: "суточный потолок платных спинов" });
          return;
        }
        if (!free && player.save.gems < WHEEL_SPIN_GEMS) {
          send(res, 400, { error: "не хватает кристаллов на спин" });
          return;
        }
        const prizes = wheelPrizes(day);
        const index = pickWheelIndex(c.random(`spin:${day}:${c.counter("wheel", day)}`), prizes);
        send(res, 200, { index, prize: prizes[index], free });
        return;
      }

      if (req.method === "POST" && url.pathname === "/actions") {
        const body = await readJson(req);
        const player = store.read(userId, now);
        if (!player) {
          send(res, 409, { error: "сначала перенесите локальный сейв" });
          return;
        }
        const items = (Array.isArray(body.actions) ? body.actions : []) as QueuedAction[];
        store.db.exec("BEGIN IMMEDIATE");
        let result: ReturnType<typeof applyActions>;
        try {
          result = applyActions(player.save, items, syncCtx(userId, now), player.rev);
          if (result.applied || result.rejected.length) {
            store.write(userId, result.state, result.rev, now);
            if (result.rejected.length) log(`игрок ${userId} отклонено ${result.rejected.length}: ${result.rejected[0].reason}`);
          }
          store.db.exec("COMMIT");
        } catch (e) {
          store.db.exec("ROLLBACK");
          throw e;
        }
        send(res, 200, {
          rev: result.rev,
          save: result.state,
          applied: result.applied,
          skipped: result.skipped,
          rejected: result.rejected,
        });
        return;
      }

      send(res, 404, { error: "нет такого маршрута" });
    } catch (e) {
      const status = (e as { status?: number }).status ?? 500;
      if (status >= 500) log(`сбой ${route} ${ip}: ${(e as Error).message}`);
      send(res, status, { error: (e as Error).message });
    }
  };
}

function main(): void {
  const cfg = loadConfig();
  if (process.env.NODE_ENV === "production" && (!cfg.secureKey || cfg.sessionEphemeral)) {
    throw new Error("Для production нужны VK_SECURE_KEY и постоянный SESSION_SECRET");
  }
  const store = openStore(cfg.dbFile);
  const handle = createServerApp(cfg, store);
  const server = createServer((req, res) => {
    void handle(req, res).catch((e) => {
      log(`сбой обработчика: ${(e as Error).message}`);
      if (!res.headersSent) send(res, 500, { error: "внутренняя ошибка" });
      else res.end();
    });
  });
  server.listen(cfg.port, "127.0.0.1", () => {
    log(`сервис сейвов на ${cfg.port}, база ${cfg.dbFile}, подпись ${cfg.secureKey ? "настроена" : "НЕТ КЛЮЧА"}`);
    if (cfg.sessionEphemeral) log("ВНИМАНИЕ: SESSION_SECRET не задан — сессии сбросятся при перезапуске");
  });
  const stop = () => {
    server.close();
    store.close();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

// Модуль годится и к импорту в тестах: сервер поднимается только на прямом запуске.
const entry = process.argv[1] ? resolve(process.argv[1]) : "";
if (entry === fileURLToPath(import.meta.url)) main();