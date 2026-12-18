import bridge from "@vkontakte/vk-bridge";

/**
 * Мост VK: игра работает и в обычном браузере, и внутри мини-аппа. Всё, что
 * требует контейнера, обёрнуто в try — на dev-странице мост просто отсутствует.
 */

let inVK = false;

export const APP_ID = 54071180;
export const APP_LINK = `https://vk.com/app${APP_ID}`;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => window.setTimeout(() => reject(new Error("timeout")), ms))]);
}

/**
 * Подписанные launch-параметры в URL — верный признак, что мы внутри VK.
 * На нативных клиентах VKWebAppInit иногда висит молча (проверено на Bezdna
 * Idle), а параметры при этом на месте.
 */
function hasLaunchParams(): boolean {
  const q = window.location.search + window.location.hash;
  return /vk_app_id=/.test(q) && /(?:^|[&#])sign=/.test(q);
}

/**
 * Подписанные параметры запуска как есть — без разбора. Их отправляем на свой
 * сервис сейвов, а там проверяют подпись защитным ключом приложения: разбор на
 * клиенте ничего не стоит подделке, поэтому доверенным он быть не может.
 */
export function launchSearch(): string {
  const search = window.location.search;
  if (/vk_app_id=/.test(search)) return search;
  const hash = window.location.hash.replace(/^[#?]/, "");
  return /vk_app_id=/.test(hash) ? hash : "";
}

export async function initVK(): Promise<boolean> {
  inVK = hasLaunchParams();
  try {
    await withTimeout(bridge.send("VKWebAppInit"), 5000);
    inVK = true;
  } catch {
    /* bridge молчит — не повод считать, что мы вне VK: настройки всё равно шлём */
  }
  if (inVK) void tuneContainer().catch(() => undefined);
  return inVK;
}

/**
 * Настройка контейнера под игру: светлый статус-бар в цвет неба, такое же поле
 * навигации на Android и выключенный свайп-назад — иначе перетягивание фишки
 * влево выкидывает из уровня.
 */
async function tuneContainer(): Promise<void> {
  try {
    await bridge.send("VKWebAppSetViewSettings", {
      status_bar_style: "dark",
      action_bar_color: "#58b8f0",
      navigation_bar_color: "#58b8f0",
    });
  } catch {
    /* старые версии клиента не знают про navigation_bar_color */
    try {
      await bridge.send("VKWebAppSetViewSettings", { status_bar_style: "dark", action_bar_color: "#58b8f0" });
    } catch {
      /* и про action_bar_color тоже — не критично */
    }
  }
  if (bridge.supports("VKWebAppDisableSwipeBack")) {
    await bridge.send("VKWebAppDisableSwipeBack", {}).catch(() => undefined);
  }
}

export function isVK(): boolean {
  return inVK;
}

/**
 * Причина свежего провала VK-метода — для подсказок в UI. Пустая, если метод
 * ещё не звали или он прошёл: catch у моста молчит, и без этой строки игрок
 * видел бы одну и ту же догадку «надо внутри VK» при самом разных сбоях.
 */
let lastBridgeFailure: string | null = null;

export function bridgeFailure(): string | null {
  return lastBridgeFailure;
}

function bridgeErrorText(e: unknown): string {
  const typed = e as { error_type?: string } | null | undefined;
  if (typed?.error_type) return `VK отклонил запрос (${typed.error_type})`;
  if (e instanceof Error && e.message) return e.message === "timeout" ? "VK не ответил вовремя" : e.message;
  return "неизвестная ошибка моста";
}

/**
 * Нативный лидерборд VK: контейнер сам хранит рекорды игроков и рисует вкладки
 * «Глобальный» / «Друзья» / «Боты» — свой бэкенд под таблицу не нужен. Метод
 * существует только внутри VK и требует включённого лидерборда в настройках
 * приложения; вне контейнера или при отказе возвращаем false, чтобы UI показал
 * подсказку, а не пустоту.
 */
export async function showLeaderBoard(userResult: number): Promise<boolean> {
  lastBridgeFailure = null;
  if (!inVK) {
    lastBridgeFailure = "Игра открыта вне мини-аппа VK: нет подписанных launch-параметров.";
    return false;
  }
  if (!bridge.supports("VKWebAppShowLeaderBoardBox")) {
    lastBridgeFailure = "Клиент VK не поддерживает VKWebAppShowLeaderBoardBox — проверь, что лидерборд включён в настройках приложения.";
    return false;
  }
  try {
    const res = await bridge.send("VKWebAppShowLeaderBoardBox", {
      user_result: Math.max(0, Math.floor(userResult)),
    });
    if (!res.success) lastBridgeFailure = "VK вернул success: false — таблица не открылась.";
    return !!res.success;
  } catch (e) {
    lastBridgeFailure = bridgeErrorText(e);
    return false;
  }
}

/** Шаринг: в VK — системное окно отправки, вне — Web Share, иначе ничего. */
export async function share(title: string, text: string, link = APP_LINK): Promise<void> {
  if (inVK) {
    try {
      await bridge.send("VKWebAppShare", { link });
      return;
    } catch {
      // падаем на Web Share
    }
  }
  try {
    await navigator.share?.({ title, text, url: link });
  } catch {
    // Пользователь отменил — это не ошибка.
  }
}

export type HapticStyle = "impact" | "success" | "warning" | "selection";

export type VkMate = { id: number; name: string; photo: string };

/**
 * Текущий игрок: аватар и имя для строки «Вы». Вне VK, при отказе или таймауте —
 * null, таблица тогда обойдётся локальным именем.
 */
export async function getSelf(): Promise<VkMate | null> {
  if (!inVK || !bridge.supports("VKWebAppGetUserInfo")) return null;
  try {
    const u = await withTimeout(bridge.send("VKWebAppGetUserInfo", {}), 5000);
    const last = u.last_name ? `${u.last_name[0]}.` : "";
    return { id: u.id, name: `${u.first_name} ${last}`.trim(), photo: u.photo_200 ?? u.photo_100 ?? "" };
  } catch {
    return null;
  }
}

/**
 * Настоящие друзья VK: метод поднимает окно разрешения «доступ к друзьям» —
 * поэтому зовём только по нажатию, а не при открытии листа. Таймаут щедёрый:
 * игрок мог задуматься над согласием. Вне VK, при отказе или ошибке — null,
 * и вкладка «Друзья» честно исчезает, а не показывает пустышку.
 * Очков друзей здесь нет и быть не может: VK не отдаёт чужие данные без сервера,
 * их рисует нативная таблица (showLeaderBoard).
 */
export async function getFriends(): Promise<VkMate[] | null> {
  lastBridgeFailure = null;
  if (!inVK) {
    lastBridgeFailure = "Игра открыта вне мини-аппа VK: нет подписанных launch-параметров.";
    return null;
  }
  if (!bridge.supports("VKWebAppGetFriends")) {
    lastBridgeFailure = "Клиент VK не поддерживает VKWebAppGetFriends.";
    return null;
  }
  try {
    const res = await withTimeout(bridge.send("VKWebAppGetFriends", { multi: true }), 30_000);
    return res.users.map((u) => ({ id: u.id, name: `${u.first_name} ${u.last_name ? u.last_name[0] + "." : ""}`.trim(), photo: u.photo_200 ?? "" }));
  } catch (e) {
    lastBridgeFailure = bridgeErrorText(e);
    return null;
  }
}

/** Личное приглашение: VK открывает диалог с другом, игрок жмёт «отправить». */
export async function inviteMate(id: number, text: string): Promise<boolean> {
  if (!inVK || !bridge.supports("VKWebAppShowMessageBox")) return false;
  try {
    const r = await bridge.send("VKWebAppShowMessageBox", { peer_id: id, message: text });
    return !!r.result;
  } catch {
    return false;
  }
}

/** Общее приглашение: окно VK, вне контейнера — системный шаринг. */
export async function inviteAll(): Promise<boolean> {
  if (inVK && bridge.supports("VKWebAppShowInviteBox")) {
    try {
      const r = await bridge.send("VKWebAppShowInviteBox", {});
      return !!r.success;
    } catch {
      return false;
    }
  }
  try {
    if (navigator.share) {
      await navigator.share({ title: "Сказочные кристаллы", text: "Соберём кристаллы вместе!", url: APP_LINK });
      return true;
    }
  } catch {
    /* пользователь отменил — это не ошибка */
  }
  return false;
}

/** Виброотклик: у WebView он есть, у десктопного браузера — молчаливый отказ. */
export function haptic(style: HapticStyle = "impact"): void {
  const pattern = { impact: 12, success: [14, 40, 22], warning: [22, 30, 22], selection: 8 }[style];
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* устройство без вибро — не беда */
  }
}

/**
 * Вознаграждаемая реклама: в VK это VKWebAppShowNativeAds с форматом reward.
 * Вне контейнера остаётся имитация — локальная проверка кнопок. Если рекламы
 * нет или показ не удался, награду не выдаём: иначе «просмотр рекламы» печатал
 * бы монеты бесконечно, и экономика в каталоге рассыпается за вечер.
 */
export async function showRewarded(): Promise<boolean> {
  if (!inVK) return new Promise((resolve) => window.setTimeout(() => resolve(true), 900));
  if (!bridge.supports("VKWebAppCheckNativeAds")) return false;
  try {
    const check = await bridge.send("VKWebAppCheckNativeAds", { ad_format: "reward" });
    if (!check.result) return false;
    await bridge.send("VKWebAppShowNativeAds", { ad_format: "reward" });
    return true;
  } catch {
    return false;
  }
}
