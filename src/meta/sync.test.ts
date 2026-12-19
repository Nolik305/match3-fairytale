import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultMeta, reduce, type MetaAction, type MetaState } from "./save";

vi.mock("../platform/vk", () => ({ launchSearch: () => "?vk_app_id=54071180&sign=test" }));

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

let sync: typeof import("./sync");
let local: MetaState;
const requests = vi.fn<typeof fetch>();
const adopt = vi.fn((state: MetaState) => { local = state; });
const hooks = { adopt, local: () => local };

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-19T12:00:00Z"));
  vi.stubEnv("VITE_SYNC_URL", "https://sync.example");
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
  });
  vi.stubGlobal("window", { setTimeout, clearTimeout, addEventListener: vi.fn() });
  vi.stubGlobal("fetch", requests);
  requests.mockReset();
  adopt.mockClear();
  local = defaultMeta();
  sync = await import("./sync");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function connect(save: MetaState | null = defaultMeta()): Promise<void> {
  requests.mockResolvedValueOnce(reply({ token: "test-token", userId: 42, rev: save ? 1 : 0, save }));
  await sync.start(hooks);
}

function dispatch(action: MetaAction): void {
  sync.enqueue(action);
  local = reduce(local, action);
}

function paths(): string[] {
  return requests.mock.calls.map(([url]) => new URL(String(url)).pathname);
}

function batch(call: number): { action: MetaAction }[] {
  return JSON.parse(String(requests.mock.calls[call][1]?.body)).actions;
}

describe("синхронизация сохранений", () => {
  it("не объявляет онлайн после неудачного переноса", async () => {
    requests.mockResolvedValueOnce(reply({ token: "test-token", userId: 42, rev: 0, save: null }));
    requests.mockResolvedValueOnce(reply({ error: "unavailable" }, 500));
    await sync.start(hooks);
    expect(sync.status().phase).toBe("offline");
    expect(sync.status().error).toContain("500");
  });

  it("при конкурентном переносе принимает уже существующий серверный сейв", async () => {
    const saved = { ...defaultMeta(), theme: "dark" as const };
    requests.mockResolvedValueOnce(reply({ token: "test-token", userId: 42, rev: 0, save: null }));
    requests.mockResolvedValueOnce(reply({ rev: 3, save: saved }, 409));
    await sync.start(hooks);
    expect(local.theme).toBe("dark");
    expect(sync.status()).toMatchObject({ phase: "online", rev: 3 });
  });

  it("сохраняет новые действия во время отправки и не откатывает их отображение", async () => {
    await connect();
    const first = deferred<Response>();
    const second = deferred<Response>();
    requests.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    dispatch({ t: "settings", patch: { hints: false } });
    await vi.advanceTimersByTimeAsync(1500);
    dispatch({ t: "settings", patch: { theme: "dark" } });
    first.resolve(reply({ rev: 2, save: { ...defaultMeta(), hints: false } }));
    await vi.advanceTimersByTimeAsync(1500);
    expect(local.theme).toBe("dark");
    expect(sync.status().pending).toBe(1);
    expect(batch(1)).toEqual([{ nid: expect.any(String), action: { t: "settings", patch: { hints: false } } }]);
    expect(batch(2)).toEqual([{ nid: expect.any(String), action: { t: "settings", patch: { theme: "dark" } } }]);
    second.resolve(reply({ rev: 3, save: { ...defaultMeta(), hints: false, theme: "dark" } }));
    await vi.advanceTimersByTimeAsync(0);
    expect(sync.status()).toMatchObject({ phase: "online", pending: 0, rev: 3 });
  });

  it("повторяет неудачную отправку без нового действия игрока", async () => {
    await connect();
    requests.mockRejectedValueOnce(new Error("network unavailable"));
    dispatch({ t: "settings", patch: { theme: "dark" } });
    await vi.advanceTimersByTimeAsync(1500);
    expect(sync.status()).toMatchObject({ phase: "offline", pending: 1 });
    requests.mockResolvedValueOnce(reply({ rev: 2, save: { ...defaultMeta(), theme: "dark" } }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(sync.status()).toMatchObject({ phase: "online", pending: 0 });
    expect(local.theme).toBe("dark");
  });

  it("при первом входе переносит локальный сейв вместе с уже учтёнными действиями", async () => {
    const auth = deferred<Response>();
    requests.mockReturnValueOnce(auth.promise);
    const starting = sync.start(hooks);
    dispatch({ t: "settings", patch: { theme: "dark" } });
    requests.mockResolvedValueOnce(reply({ rev: 1, save: local }));
    auth.resolve(reply({ token: "test-token", userId: 42, rev: 0, save: null }));
    await starting;
    expect(paths()).toEqual(["/auth", "/save"]);
    expect(sync.status()).toMatchObject({ phase: "online", pending: 0 });
    expect(local.theme).toBe("dark");
  });

  it("отправляет действия, появившиеся после начала первичного переноса", async () => {
    const put = deferred<Response>();
    requests.mockResolvedValueOnce(reply({ token: "test-token", userId: 42, rev: 0, save: null }));
    requests.mockReturnValueOnce(put.promise);
    const starting = sync.start(hooks);
    await vi.advanceTimersByTimeAsync(0);
    dispatch({ t: "settings", patch: { theme: "dark" } });
    requests.mockResolvedValueOnce(reply({ rev: 2, save: { ...defaultMeta(), theme: "dark" } }));
    put.resolve(reply({ rev: 1, save: defaultMeta() }));
    await starting;
    expect(paths()).toEqual(["/auth", "/save", "/actions"]);
    expect(local.theme).toBe("dark");
    expect(sync.status().pending).toBe(0);
  });

  it("повторяет вход при истёкшем токене во время стартовой отправки", async () => {
    const auth = deferred<Response>();
    requests.mockReturnValueOnce(auth.promise);
    const starting = sync.start(hooks);
    dispatch({ t: "settings", patch: { hints: false } });
    requests.mockResolvedValueOnce(reply({}, 401));
    requests.mockResolvedValueOnce(reply({ token: "new-token", userId: 42, rev: 1, save: defaultMeta() }));
    requests.mockResolvedValueOnce(reply({ rev: 2, save: { ...defaultMeta(), hints: false } }));
    auth.resolve(reply({ token: "old-token", userId: 42, rev: 1, save: defaultMeta() }));
    await starting;
    await vi.advanceTimersByTimeAsync(1500);
    expect(paths()).toEqual(["/auth", "/actions", "/auth", "/actions"]);
    expect(sync.status()).toMatchObject({ phase: "online", pending: 0 });
  });

  it("не повторяет вход автоматически при отклонённой подписи", async () => {
    requests.mockResolvedValueOnce(reply({ error: "invalid signature" }, 401));
    await sync.start(hooks);
    await vi.advanceTimersByTimeAsync(10000);
    expect(sync.status()).toMatchObject({ phase: "error", error: "invalid signature" });
    expect(requests).toHaveBeenCalledTimes(1);
  });

  it("не обрезает офлайн-очередь до размера одного серверного батча", async () => {
    await connect();
    const first = deferred<Response>();
    requests.mockReturnValueOnce(first.promise);
    for (let i = 0; i < 205; i += 1) dispatch({ t: "settings", patch: { hints: false } });
    expect(sync.status().pending).toBe(205);
    await vi.advanceTimersByTimeAsync(1500);
    expect(batch(1)).toHaveLength(200);
    requests.mockResolvedValueOnce(reply({ rev: 206, save: { ...defaultMeta(), hints: false } }));
    first.resolve(reply({ rev: 201, save: { ...defaultMeta(), hints: false } }));
    await vi.advanceTimersByTimeAsync(1500);
    expect(batch(2)).toHaveLength(5);
    expect(sync.status().pending).toBe(0);
  });
});
