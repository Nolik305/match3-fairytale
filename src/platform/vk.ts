import bridge from "@vkontakte/vk-bridge";

/**
 * Мост VK: игра работает и в обычном браузере, и внутри мини-аппа. Всё, что
 * требует контейнера, обёрнуто в try — на dev-странице мост просто отсутствует.
 */

let inVK = false;

export async function initVK(): Promise<boolean> {
  try {
    await bridge.send("VKWebAppInit");
    inVK = bridge.supports("VKWebAppGetUserInfo");
  } catch {
    inVK = false;
  }
  return inVK;
}

export function isVK(): boolean {
  return inVK;
}

/** Шаринг: в VK — системное окно отправки, вне — Web Share, иначе ничего. */
export async function share(title: string, text: string, link = "https://vk.com/app0000000"): Promise<void> {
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
 * Вознаграждаемая реклама. В каталоге VK она доступна не всем приложениям,
 * поэтому до подключения SDK это имитация с той же сигнатурой: UI не изменится,
 * когда появится реальный вызов.
 */
export function showRewarded(): Promise<boolean> {
  return new Promise((resolve) => window.setTimeout(() => resolve(true), 900));
}
