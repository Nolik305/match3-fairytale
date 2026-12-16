import { describe, expect, it } from "vitest";
import { canonicalQuery, issueToken, readToken, signCanonical, signLaunchParams, verifyLaunch } from "./auth";

const KEY = "test-protective-key";
const APP = 54071180;
const HOUR = 3_600_000;

const opts = { secretKey: KEY, appId: APP, maxAgeMs: HOUR };

/** Подписанные параметры запуска «как из контейнера VK»: ключ тот же, что в opts. */
function signed(now = Date.now(), extra: Record<string, string | number> = {}): string {
  return signLaunchParams(
    {
      vk_app_id: APP,
      vk_user_id: 494075,
      vk_ts: Math.floor(now / 1000),
      vk_platform: "desktop_web",
      vk_language: "ru",
      vk_is_app_user: 1,
      ...extra,
    },
    KEY,
  );
}

describe("каноническая строка", () => {
  it("берёт только параметры vk_* и сортирует ключи", () => {
    expect(canonicalQuery("?vk_b=2&sign=abc&vk_a=1&utm=x")).toBe("vk_a=1&vk_b=2");
  });

  it("экранирует значения так же, как платформа", () => {
    expect(canonicalQuery("vk_language=ru%20RK&vk_a=1")).toBe("vk_a=1&vk_language=ru%20RK");
  });
});

describe("проверка подписи", () => {
  it("принимает параметры, подписанные защитным ключом", () => {
    const r = verifyLaunch(signed(), opts);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.identity.userId).toBe(494075);
      expect(r.identity.language).toBe("ru");
    }
  });

  it("выдаёт подпись в base64url без выравнивания", () => {
    const sign = signed().split("&sign=")[1];
    expect(sign).not.toContain("=");
    expect(sign).toBe(signCanonical(canonicalQuery(signed()), KEY));
  });

  it("не ломается на лишних параметрах в строке", () => {
    expect(verifyLaunch(`${signed()}&dev=1`, opts).ok).toBe(true);
  });

  it("отклоняет подделанный vk_user_id со старой подписью", () => {
    const [query, sign] = signed().split("&sign=");
    const forged = query.replace("vk_user_id=494075", "vk_user_id=999");
    const r = verifyLaunch(`${forged}&sign=${sign}`, opts);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("подпись не сходится");
  });

  it("отклоняет подпись чужого защитного ключа", () => {
    const r = verifyLaunch(signLaunchParams({ vk_app_id: APP, vk_user_id: 7, vk_ts: Math.floor(Date.now() / 1000) }, "чужой-ключ"), opts);
    expect(r.ok).toBe(false);
  });

  it("отклоняет чужой app_id", () => {
    const r = verifyLaunch(signed(Date.now(), { vk_app_id: 111 }), opts);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("чужой app_id");
  });

  it("отклоняет просроченные параметры", () => {
    const r = verifyLaunch(signed(Date.now() - 2 * HOUR), opts);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("просрочена");
  });

  it("не требует vk_ts: на части платформ его нет", () => {
    const r = verifyLaunch(
      signLaunchParams({ vk_app_id: APP, vk_user_id: 5, vk_platform: "ios", vk_language: "ru" }, KEY),
      opts,
    );
    expect(r.ok).toBe(true);
  });

  it("отклоняет строку без подписи", () => {
    const r = verifyLaunch(`?vk_app_id=${APP}&vk_user_id=1&vk_ts=${Math.floor(Date.now() / 1000)}`, opts);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("нет подписи");
  });

  it("отклоняет параметры без целого vk_user_id", () => {
    const r = verifyLaunch(signed(Date.now(), { vk_user_id: "abc" }), opts);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("vk_user_id");
  });
});

describe("сессийный токен", () => {
  const secret = "секрет-сессий";

  it("проходит круг входа", () => {
    const token = issueToken(42, secret, HOUR);
    expect(readToken(token, secret)).toBe(42);
  });

  it("не читается чужим секретом", () => {
    const token = issueToken(42, secret, HOUR);
    expect(readToken(token, "другой-секрет")).toBeNull();
  });

  it("не читается после подмены части токена", () => {
    const token = issueToken(42, secret, HOUR);
    const [head, , sig] = token.split(".");
    expect(readToken(`${head}.${Buffer.from('{"sub":7,"exp":9e15}').toString("base64url")}.${sig}`, secret)).toBeNull();
  });

  it("протухает", () => {
    const token = issueToken(42, secret, -1);
    expect(readToken(token, secret)).toBeNull();
  });
});