/**
 * Раскладка поля — чистая функция без Phaser, чтобы инварианты «сетка вписана
 * в контейнер, равные отступы со всех сторон, клетка из rows/cols» проверялись
 * юнит-тестами. Единственный источник размеров — контейнер: раньше w/h ещё
 * раздувались минимумом cols*28 / rows*28, и на узком контейнере камера
 * становилась больше холста — картинка несимметрично сжималась, а сетка
 * переставала соответствовать доступному пространству.
 */
export interface BoardLayout {
  w: number;
  h: number;
  cell: number;
  originX: number;
  originY: number;
}

export function computeLayout(rows: number, cols: number, canvasW: number, canvasH: number, pad: number): BoardLayout {
  // До усадки вёрстки scale бывает нулевым: берём дефолт, иначе cell уйдёт в ноль.
  const w = canvasW > 0 ? Math.floor(canvasW) : 560;
  const h = canvasH > 0 ? Math.floor(canvasH) : 660;
  const cell = Math.max(1, Math.floor(Math.min((w - pad * 2) / cols, (h - pad * 2) / rows)));
  return { w, h, cell, originX: (w - cell * cols) / 2, originY: (h - cell * rows) / 2 };
}
