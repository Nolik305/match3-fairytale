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
 * Нативный лидерборд VK: контейнер сам хранит рекорды игроков и рисует вкладки
 * «Глобальный» / «Друзья» / «Боты» — свой бэкенд под таблицу не нужен. Метод
 * существует только внутри VK и требует включённого лидерборда в настройках
 * приложения; вне контейнера или при отказе возвращаем false, чтобы UI показал
 * подсказку, а не пустоту.
 */
export async function showLeaderBoard(userResult: number): Promise<boolean> {
  if (!inVK || !bridge.supports("VKWebAppShowLeaderBoardBox")) return false;
  try {
    const res = await bridge.send("VKWebAppShowLeaderBoardBox", {
      user_result: Math.max(0, Math.floor(userResult)),
    });
    return !!res.success;
  } catch {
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
