import { launchSearch } from "../platform/vk";
import type { WheelPrize } from "./events";
import { reduce, type MetaAction, type MetaState } from "./save";

/**
 * Синхронизация сейва с сервером. Локальный `localStorage` остаётся кэшем и
 * оффлайном: действия уходят в очередь, очередь — на сервис, а истина всегда та,
 * что вернул сервер. Вне контейнера VK (или без адреса сервиса) синхронизация
 * молча выключена, и игра живёт только на устройстве.
 *
 * Токен сессии держим в памяти, а не в хранилище: внутри VK параметры запуска
 * есть при каждом запуске, поэтому вход повторяется сам и долгоживущего секрета
 * в браузере не остаётся.
 */

const QUEUE_KEY = "skaz-kristally:queue:v1";
const BATCH_MAX = 200;
const FLUSH_DELAY = 1500;
const RETRY_DELAY = 5000;

export type SyncPhase = "off" | "auth" | "online" | "offline" | "error";

export interface SyncStatus {
  phase: SyncPhase;
  /** Сколько действий ждёт отправки. */
  pending: number;
  /** Ревизия серверного сейва. */
  rev: number;
  error: string | null;
  /** Id игрока VK; 0 — синхронизации нет. */
  userId: number;
}

export interface SyncHooks {
  /** Поставить серверное состояние вместо локального. */
  adopt(state: MetaState): void;
  /** Текущее локальное состояние — нужно один раз для переноса. */
  local(): MetaState;
}

interface Queued {
  nid: string;
  action: MetaAction;
}

let hooks: SyncHooks | null = null;
let booted = false;
let token = "";
let userId = 0;
let rev = 0;
let phase: SyncPhase = "off";
let error: string | null = null;
let queue: Queued[] = readQueue();
let flushing = false;
let initialized = false;
let authorizing = false;
let timer: number | undefined;
const listeners = new Set<(s: SyncStatus) => void>();

function readQueue(): Queued[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return Array.isArray(parsed) ? (parsed as Queued[]).filter((x) => x && typeof x.nid === "string" && x.action) : [];
  } catch {
    return [];
  }
}

function writeQueue(): void {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  } catch {
    /* приватный режим: очередь живёт до перезагрузки, это не поломка игры */
  }
}

function newId(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function apiBase(): string {
  return (import.meta.env.VITE_SYNC_URL ?? "").replace(/\/+$/, "");
}

export function syncEnabled(): boolean {
  return !!apiBase();
}

export function status(): SyncStatus {
  return { phase, pending: queue.length, rev, error, userId };
}

export function subscribe(fn: (s: SyncStatus) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit(): void {
  const s = status();
  for (const fn of listeners) fn(s);
}

function setPhase(next: SyncPhase, err: string | null = null): void {
  phase = next;
  error = err;
  emit();
}

function schedule(delay = FLUSH_DELAY): void {
  if (phase === "off" || phase === "error") return;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void (initialized && token ? push() : reauth()), delay);
}

function adoptRemote(save: MetaState): void {
  const now = Date.now();
  hooks?.adopt(queue.reduce((state, item) => reduce(state, item.action, now), save));
}

async function post(path: string, body: unknown, keepalive = false): Promise<Response> {
  return fetch(`${apiBase()}${path}`, {
    method: "POST",
    headers: token ? { "content-type": "application/json", authorization: `Bearer ${token}` } : { "content-type": "application/json" },
    body: JSON.stringify(body),
    keepalive,
  });
}

async function push(keepalive = false): Promise<void> {
  if (!initialized || !token || !queue.length || flushing) return;
  flushing = true;
  const sent = queue.slice(0, BATCH_MAX);
  try {
    const res = await post("/actions", { actions: sent }, keepalive);
    if (res.status === 401) {
      token = "";
      initialized = false;
      setPhase("auth");
      if (authorizing) schedule(0);
      else void reauth();
      return;
    }
    if (!res.ok) throw new Error(`сервис сейвов ответил ${res.status}`);
    const data = (await res.json()) as { rev?: number; save?: MetaState; rejected?: { nid: string; reason: string }[] };
    rev = typeof data.rev === "number" ? data.rev : rev;
    const sentIds = new Set(sent.map((item) => item.nid));
    queue = queue.filter((item) => !sentIds.has(item.nid));
    writeQueue();
    if (data.save) adoptRemote(data.save);
    setPhase("online", data.rejected?.length ? `часть действий не принята: ${data.rejected[0].reason}` : null);
  } catch (e) {
    setPhase("offline", (e as Error).message);
  } finally {
    flushing = false;
    if (phase === "offline") schedule(RETRY_DELAY);
    else if (phase === "online" && queue.length) schedule(0);
  }
}

/**
 * Вход и первичная синхронизация. Вызывается один раз при старте приложения:
 * параметры запуска есть только в контейнере VK, поэтому вне его это no-op.
 * Повторный вход (истёкшая сессия, второй монтаж провайдера в отладке) гасится
 * флагом: лишний запрос к /auth только тратит лимит и плодит 409 при переносе.
 */
export async function start(h: SyncHooks): Promise<void> {
  if (booted) return;
  booted = true;
  hooks = h;
  const base = apiBase();
  if (!base) {
    setPhase("off");
    return;
  }
  const search = launchSearch();
  if (!search) {
    setPhase("off");
    return;
  }
  window.addEventListener("online", () => {
    if (phase === "offline" || queue.length) schedule(0);
  });
  await authorize(search);
}

/** Вход заново после отказа сервиса: параметры запуска те же, токен новый. */
async function reauth(): Promise<void> {
  const search = launchSearch();
  if (!search || !apiBase()) {
    setPhase("off");
    return;
  }
  await authorize(search);
}

async function authorize(search: string): Promise<void> {
  if (authorizing) return;
  authorizing = true;
  initialized = false;
  token = "";
  setPhase("auth");
  try {
    const res = await post("/auth", { search });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      const message = body.error ?? `вход не прошёл (${res.status})`;
      if (res.status >= 500) throw new Error(message);
      setPhase("error", message);
      return;
    }
    const data = (await res.json()) as { token?: string; userId?: number; rev?: number; save?: MetaState | null };
    token = String(data.token ?? "");
    userId = Number(data.userId ?? 0);
    rev = Number(data.rev ?? 0);
    if (!token) {
      setPhase("error", "сервис не выдал токен");
      return;
    }
    if (data.save) {
      initialized = true;
      if (queue.length) await push();
      else {
        adoptRemote(data.save);
        setPhase("online");
      }
      return;
    }
    const migratedIds = new Set(queue.map((item) => item.nid));
    // Снимок уже включает эти действия; nid защищают от повтора при потере ответа.
    const put = await fetch(`${apiBase()}/save`, {
      method: "PUT",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ save: hooks?.local() ?? ({} as MetaState), nids: [...migratedIds] }),
    });
    if (!put.ok && put.status !== 409) throw new Error(`перенос сейва не прошёл (${put.status})`);
    const back = (await put.json()) as { rev?: number; save?: MetaState };
    rev = typeof back.rev === "number" ? back.rev : rev;
    if (put.ok) {
      queue = queue.filter((item) => !migratedIds.has(item.nid));
      writeQueue();
    }
    initialized = true;
    if (back.save) adoptRemote(back.save);
    if (queue.length) await push();
    else setPhase("online");
  } catch (e) {
    setPhase("offline", (e as Error).message);
  } finally {
    authorizing = false;
    if (phase === "offline") schedule(RETRY_DELAY);
  }
}

/** Поставить действие в очередь: отправку пробует через полторы секунды. */
export function enqueue(action: MetaAction): void {
  if (phase === "off") return;
  queue.push({ nid: newId(), action });
  writeQueue();
  emit();
  schedule();
}

/** Записать остаток очереди при уходе страницы: fetch с keepalive доживает запрос. */
export function flushNow(): void {
  if (phase === "off" || !queue.length) return;
  void push(true);
}

/**
 * Стереть сейв и на сервере тоже: истина хранится там, поэтому локальное обнуление
 * без запроса вернуло бы старый прогресс при следующем входе. Очередь при этом
 * сбрасывается независимо от ответа — действия до сброса игроку не нужны.
 */
export async function resetServer(): Promise<void> {
  if (!token) return;
  queue = [];
  writeQueue();
  try {
    const res = await post("/reset", {});
    if (!res.ok) {
      setPhase("error", `сервис сейвов ответил ${res.status}`);
      return;
    }
    const data = (await res.json()) as { rev?: number; save?: MetaState };
    rev = typeof data.rev === "number" ? data.rev : rev;
    if (data.save) hooks?.adopt(data.save);
    setPhase("online");
  } catch (e) {
    setPhase("offline", (e as Error).message);
  }
}
/**
 * Сектор колеса спрашиваем у сервера до прокрутки: приз в запросе игроку не
 * веришь, поэтому выбор делает сервер по своему ключу. Null значит, что
 * синхронизации нет или сервис молчит — тогда колесо крутится местным числом.
 */
export async function requestWheelSpin(): Promise<{ index: number; prize: WheelPrize; free: boolean } | null> {
  if (!token) return null;
  try {
    const res = await post("/wheel", {});
    if (!res.ok) return null;
    return (await res.json()) as { index: number; prize: WheelPrize; free: boolean };
  } catch {
    return null;
  }
}
