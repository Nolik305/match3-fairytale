import bridge from "@vkontakte/vk-bridge";

/**
 * Мост VK: игра работает и в обычном браузере, и внутри мини-аппа. Всё, что
 * требует контейнера, обёрнуто в try — на dev-странице мост просто отсутствует.
 */

let inVK = false;
let loadingShown = false;
let hideQueued = false;

export const APP_ID = 54071180;
export const APP_LINK = `https://vk.com/app${APP_ID}`;

/**
 * VKWebAppShow/HideLoading живы в контейнере, но в типовой карте vk-bridge 3.1
 * их нет — отсюда нетипизированная обёртка.
 */
function sendLoading(event: "VKWebAppShowLoading" | "VKWebAppHideLoading"): void {
  (bridge.send as (e: string, p?: Record<string, never>) => Promise<unknown>)(event, {})
    .catch(() => undefined);
}

export async function initVK(): Promise<boolean> {
  try {
    await bridge.send("VKWebAppInit");
    inVK = bridge.supports("VKWebAppGetUserInfo");
  } catch {
    inVK = false;
  }
  if (inVK) {
    // Карта могла успеть отрисоваться раньше, чем мост поднялся, — тогда
    // спиннер показывать уже не за чем, и он бы остался висеть.
    if (hideQueued) hideQueued = false;
    else showVkLoading();
    await tuneContainer();
  }
  return inVK;
}

/**
 * Нативный лоадер VK: пока качается бандл и поднимается Phaser, main-тред
 * WebView занят, и клиент считает приложение зависшим. Спиннер клиента
 * закрывает этот период, а «зависло» не показывается.
 */
export function showVkLoading(): void {
  if (!inVK || loadingShown) return;
  loadingShown = true;
  sendLoading("VKWebAppShowLoading");
}

export function hideVkLoading(): void {
  if (loadingShown) {
    loadingShown = false;
    sendLoading("VKWebAppHideLoading");
  } else {
    hideQueued = true;
  }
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
