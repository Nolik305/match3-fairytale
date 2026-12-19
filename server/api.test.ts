import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PROGRESSION } from "../src/game/levels";
import { winReward } from "../src/meta/economy";
import { WHEEL_SPIN_GEMS, wheelPrizes, type WheelPrize } from "../src/meta/events";
import { dayIndex, defaultMeta, type MetaState } from "../src/meta/save";
import { signLaunchParams } from "./auth";
import { WHEEL_PAID_MAX } from "./commands";
import { createServerApp } from "./index";
import { openStore, type Store } from "./store";

const KEY = "test-protective-key";
const APP = 54071180;
const level = PROGRESSION[0].id;

interface Booted {
  base: string;
  store: Store;
  close: () => Promise<void>;
}

/** Поднять сервис на свободном порту с своей базой: тесты не зависят друг от друга. */
async function boot(secureKey = KEY, trustProxy = false, extraOrigins: string[] = [], allowLocal = false): Promise<Booted> {
  const dir = mkdtempSync(join(tmpdir(), "skaz-sync-"));
  const store = openStore(join(dir, "saves.sqlite"));
  const handle = createServerApp(
    {
      port: 0,
      dbFile: join(dir, "saves.sqlite"),
      secureKey,
      appId: APP,
      sessionSecret: "секрет-сессий",
      sessionEphemeral: false,
      sessionTtlMs: 3_600_000,
      maxAgeMs: 3_600_000,
      extraOrigins,
      allowLocal,
      trustProxy,
    },
    store,
  );
  const server: Server = createServer((req, res) => {
    void handle(req, res);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    base: `http://127.0.0.1:${port}`,
    store,
    close: () =>
      new Promise<void>((done) => {
        server.close(() => done());
        store.close();
        rmSync(dir, { recursive: true, force: true });
      }),
  };
}

/** Подписанные параметры запуска «как из контейнера VK». */
function launch(userId = 494075): string {
  return signLaunchParams(
    {
      vk_app_id: APP,
      vk_user_id: userId,
      vk_ts: Math.floor(Date.now() / 1000),
      vk_platform: "desktop_web",
      vk_language: "ru",
      vk_is_app_user: 1,
    },
    KEY,
  );
}

async function signIn(base: string, userId = 494075): Promise<{ token: string; rev: number; created: boolean }> {
  const res = await fetch(`${base}/auth`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ search: launch(userId) }),
  });
  const body = (await res.json()) as { token?: string; rev?: number; created?: boolean };
  expect(res.status).toBe(200);
  return { token: String(body.token ?? ""), rev: Number(body.rev ?? 0), created: !!body.created };
}

function post(base: string, path: string, body: unknown, token?: string): Promise<Response> {
  return fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
}

let app: Booted;

beforeAll(async () => {
  app = await boot();
});

afterAll(async () => {
  await app.close();
});

describe("вход", () => {
  it("отвечает на проверку живости", async () => {
    const res = await fetch(`${app.base}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, auth: true });
  });

  it("без защитного ключа вход не принимается", async () => {
    const keyless = await boot("");
    try {
      const res = await post(keyless.base, "/auth", { search: launch() });
      expect(res.status).toBe(503);
    } finally {
      await keyless.close();
    }
  }, 20_000);

  it("отклоняет параметры с чужой подписью", async () => {
    const res = await post(app.base, "/auth", { search: `${launch()}&vk_user_id=999` });
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("подпись");
  });

  it("выдаёт токен и говорит, что сейва ещё нет", async () => {
    const { token, created, rev } = await signIn(app.base, 111);
    expect(token.split(".")).toHaveLength(3);
    expect(created).toBe(true);
    expect(rev).toBe(0);
  });

  it("чужой источник не проходит", async () => {
    const res = await fetch(`${app.base}/healthz`, { headers: { origin: "https://chuzhoy.example" } });
    expect(res.status).toBe(403);
  });

  it("localhost проходит только с флагом ALLOW_LOCAL_ORIGINS", async () => {
    const denied = await fetch(`${app.base}/healthz`, { headers: { origin: "http://localhost:5173" } });
    expect(denied.status).toBe(403);

    const dev = await boot(KEY, false, [], true);
    try {
      const allowed = await fetch(`${dev.base}/healthz`, { headers: { origin: "http://localhost:5173" } });
      expect(allowed.status).toBe(200);
    } finally {
      await dev.close();
    }
  }, 20_000);

  it("разрешает preflight с Pages только при явном добавлении источника", async () => {
    const fresh = await boot(KEY, true, ["https://nolik305.github.io"]);
    try {
      const res = await fetch(`${fresh.base}/auth`, {
        method: "OPTIONS",
        headers: { origin: "https://nolik305.github.io", "access-control-request-method": "POST", "access-control-request-headers": "content-type" },
      });
      expect(res.status).toBe(204);
      expect(res.headers.get("access-control-allow-origin")).toBe("https://nolik305.github.io");
      expect((await fetch(`${fresh.base}/auth`, { method: "OPTIONS", headers: { origin: "https://other.github.io" } })).status).toBe(403);
    } finally {
      await fresh.close();
    }
  });

  it("без входа не раскрывает даже чужой маршрут", async () => {
    const res = await fetch(`${app.base}/нет-такого`);
    expect(res.status).toBe(401);
  });

  it("входивший получает 404 на неизвестный маршрут", async () => {
    const { token } = await signIn(app.base, 777);
    const res = await fetch(`${app.base}/нет-такого`, { headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(404);
  });
});

describe("сейв игрока", () => {
  it("переносится один раз, повтор отклоняется", async () => {
    const { token } = await signIn(app.base, 222);
    const put = (save: unknown) =>
      fetch(`${app.base}/save`, {
        method: "PUT",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ save }),
      });
    const first = await put(defaultMeta());
    expect(first.status).toBe(200);
    const second = await put({ ...defaultMeta(), coins: 1e9 });
    expect(second.status).toBe(409);
  });

  it("не применяет повторно действия, уже включённые в перенесённый снимок", async () => {
    const { token } = await signIn(app.base, 558);
    const migrated = await fetch(`${app.base}/save`, {
      method: "PUT",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ save: { ...defaultMeta(), theme: "dark" }, nids: ["imported-theme"] }),
    });
    expect(migrated.status).toBe(200);
    const res = await post(app.base, "/actions", { actions: [{ nid: "imported-theme", action: { t: "settings", patch: { theme: "light" } } }] }, token);
    expect(await res.json()).toMatchObject({ applied: 0, skipped: 1, rev: 1, save: { theme: "dark" } });
    const other = await signIn(app.base, 559);
    expect((await fetch(`${app.base}/save`, { headers: { authorization: `Bearer ${other.token}` } })).status).toBe(404);
  });

  it("без токена сейв не читается", async () => {
    const res = await fetch(`${app.base}/save`);
    expect(res.status).toBe(401);
  });

  it("победа платится по серверной таблице и поднимает ревизию", async () => {
    const { token } = await signIn(app.base, 333);
    const put = await fetch(`${app.base}/save`, {
      method: "PUT",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ save: defaultMeta() }),
    });
    const migrated = (await put.json()) as { rev: number };
    const action = {
      t: "win",
      result: { levelId: level, stars: 3, score: 100, cascade: 1 },
      coins: 999_999,
      gems: 99,
      xp: 999,
      eventPoints: 999,
      eventId: "чужой",
    };
    const res = await post(app.base, "/actions", { actions: [{ nid: "w-1", action }] }, token);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rev: number; applied: number; save: { coins: number; gems: number } };
    expect(body.applied).toBe(1);
    expect(body.rev).toBe(migrated.rev + 1);
    expect(body.save.coins).toBe(defaultMeta().coins + winReward(level, 3).coins);
    expect(body.save.gems).toBe(defaultMeta().gems + winReward(level, 3).gems);
  });

  it("повторный nid не платит второй раз", async () => {
    const { token } = await signIn(app.base, 333);
    const action = { t: "settings", patch: { hints: false } };
    const first = await post(app.base, "/actions", { actions: [{ nid: "s-1", action }] }, token);
    expect(first.status).toBe(200);
    const again = await post(app.base, "/actions", { actions: [{ nid: "s-1", action }] }, token);
    const body = (await again.json()) as { applied: number; skipped: number };
    expect(body.applied).toBe(0);
    expect(body.skipped).toBe(1);
  });

  it("обнуление сейва с клиента не проходит", async () => {
    const { token } = await signIn(app.base, 444);
    await fetch(`${app.base}/save`, {
      method: "PUT",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ save: defaultMeta() }),
    });
    const res = await post(app.base, "/actions", { actions: [{ nid: "r-1", action: { t: "reset" } }] }, token);
    const body = (await res.json()) as { applied: number; rejected: { reason: string }[]; save: { coins: number } };
    expect(body.applied).toBe(0);
    expect(body.rejected[0].reason).toContain("запрещено");
    expect(body.save.coins).toBe(defaultMeta().coins);
  });

  it("сброс по подтверждению игрока стирает сейв", async () => {
    const { token } = await signIn(app.base, 444);
    const res = await post(app.base, "/reset", {}, token);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { save: { coins: number } };
    expect(body.save.coins).toBe(defaultMeta().coins);
  });

  it("ошибка записи не подтверждает действие и позволяет безопасный повтор", async () => {
    const fresh = await boot();
    try {
      const { token } = await signIn(fresh.base, 556);
      await fetch(`${fresh.base}/save`, {
        method: "PUT",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ save: defaultMeta() }),
      });
      const actions = [{ nid: "atomic-theme", action: { t: "settings", patch: { theme: "dark" } } }];
      vi.spyOn(fresh.store, "write").mockImplementationOnce(() => { throw new Error("write interrupted"); });
      const failed = await post(fresh.base, "/actions", { actions }, token);
      expect(failed.status).toBe(500);
      expect(fresh.store.seenNid(556, "atomic-theme")).toBe(false);
      expect(fresh.store.read(556, Date.now())?.save.theme).toBe("light");
      const retried = await post(fresh.base, "/actions", { actions }, token);
      expect(retried.status).toBe(200);
      expect(await retried.json()).toMatchObject({ applied: 1, rev: 2, save: { theme: "dark" } });
    } finally {
      await fresh.close();
    }
  });

  it("действия без перенесённого сейва не принимаются", async () => {
    const { token } = await signIn(app.base, 555);
    const res = await post(app.base, "/actions", { actions: [{ nid: "z-1", action: { t: "settings", patch: {} } }] }, token);
    expect(res.status).toBe(409);
  });
});
describe("лимитер запросов", () => {
  const auth = (base: string, forwarded?: string) =>
    fetch(`${base}/auth`, {
      method: "POST",
      headers: forwarded ? { "content-type": "application/json", "x-forwarded-for": forwarded } : { "content-type": "application/json" },
      body: JSON.stringify({ search: "" }),
    });

  it("с TRUST_PROXY правая запись X-Forwarded-For делит лимит по игрокам", async () => {
    const app = await boot(KEY, true);
    try {
      for (let i = 0; i < 30; i += 1) await auth(app.base, "9.9.9.9");
      expect((await auth(app.base, "9.9.9.9")).status).toBe(429);
      expect((await auth(app.base, "8.8.8.8")).status).toBe(401);
    } finally {
      await app.close();
    }
  });

  it("без TRUST_PROXY подставленный заголовок лимит не обходит", async () => {
    const app = await boot(KEY, false);
    try {
      for (let i = 0; i < 30; i += 1) await auth(app.base);
      expect((await auth(app.base, "7.7.7.7")).status).toBe(429);
    } finally {
      await app.close();
    }
  });
});

describe("сектор колеса", () => {
  async function migrate(token: string, save: MetaState): Promise<void> {
    const res = await fetch(`${app.base}/save`, {
      method: "PUT",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ save }),
    });
    expect(res.status).toBe(200);
  }

  it("без входа маршрут закрыт", async () => {
    expect((await post(app.base, "/wheel", {}, undefined)).status).toBe(401);
  });

  it("сервер называет сектор из сегодняшней таблицы и держит его до спина", async () => {
    const { token } = await signIn(app.base, 777);
    await migrate(token, defaultMeta());
    const res = await post(app.base, "/wheel", {}, token);
    expect(res.status).toBe(200);
    const first = (await res.json()) as { index: number; prize: WheelPrize; free: boolean };
    const second = (await (await post(app.base, "/wheel", {}, token)).json()) as { index: number };
    const prizes = wheelPrizes(dayIndex());
    expect(first.index).toBeGreaterThanOrEqual(0);
    expect(first.index).toBeLessThan(prizes.length);
    expect(first.prize).toEqual(prizes[first.index]);
    expect(second.index).toBe(first.index);
    expect(first.free).toBe(true);
  });

  it("спин с названным сервером сектором проходит, а потолок платных спинов держит", async () => {
    const { token } = await signIn(app.base, 778);
    await migrate(token, { ...defaultMeta(), gems: 100 });
    let paid = 0;
    for (let i = 0; i < 8; i += 1) {
      const reveal = await post(app.base, "/wheel", {}, token);
      if (reveal.status === 429) break;
      expect(reveal.status).toBe(200);
      const { index, prize, free } = (await reveal.json()) as { index: number; prize: WheelPrize; free: boolean };
      expect(wheelPrizes(dayIndex())[index]).toEqual(prize);
      const res = await post(
        app.base,
        "/actions",
        { actions: [{ nid: `wh-${i}`, action: { t: "spinWheel", free, gemsCost: free ? 0 : WHEEL_SPIN_GEMS, prize } }] },
        token,
      );
      const body = (await res.json()) as { applied: number; save: { wheelDay: number } };
      expect(body.applied).toBe(1);
      expect(body.save.wheelDay).toBe(dayIndex());
      if (!free) paid += 1;
    }
    expect(paid).toBe(WHEEL_PAID_MAX);
    expect((await post(app.base, "/wheel", {}, token)).status).toBe(429);
  });

  it("бесплатный спин второй раз не принимается и номер спина не двигает", async () => {
    const { token } = await signIn(app.base, 779);
    await migrate(token, { ...defaultMeta(), wheelDay: dayIndex() });
    const reveal = (await (await post(app.base, "/wheel", {}, token)).json()) as { index: number; prize: WheelPrize; free: boolean };
    expect(reveal.free).toBe(false);
    const res = await post(
      app.base,
      "/actions",
      { actions: [{ nid: "wf-1", action: { t: "spinWheel", free: true, gemsCost: 0, prize: reveal.prize } }] },
      token,
    );
    const body = (await res.json()) as { applied: number; rejected: { reason: string }[] };
    expect(body.applied).toBe(0);
    expect(body.rejected[0]?.reason).toContain("бесплатный");
    // Отказ не счёл спин: сектор тот же, платный спин по-прежнему доступен.
    const again = (await (await post(app.base, "/wheel", {}, token)).json()) as { index: number };
    expect(again.index).toBe(reveal.index);
  });
});

describe("чистка базы", () => {
  it("старые суточные счётчики выпадают, сегодняшний — нет", async () => {
    const fresh = await boot();
    try {
      const old = dayIndex() - 30;
      fresh.store.bump(780, "win", old, 3);
      fresh.store.bump(780, "win", dayIndex(), 1);
      expect(fresh.store.counter(780, "win", old)).toBe(3);
      // Чистка идёт на входе, а первый вход чистит базу всегда.
      await signIn(fresh.base, 780);
      expect(fresh.store.counter(780, "win", old)).toBe(0);
      // Потолок сегодняшнего дня не обнуляется: иначе лимиты сбросились бы сами.
      expect(fresh.store.counter(780, "win", dayIndex())).toBe(1);
    } finally {
      await fresh.close();
    }
  });
});
