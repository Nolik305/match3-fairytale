import { dayIndex } from "./save";

/**
 * «Зал славы»: недельная таблица рекордов. Свой бэкенда под реальные очки всех
 * игроков нет, поэтому соперники — детерминированные герои сказок, а их счёт
 * привязан к нашему собственному: новичку unreachable-лидер не нужен, а ветеран
 * не должен смотреть на таблицу из ста очков. Друзья из VK показываются списком
 * без очков (VK не отдаёт чужие данные), их реальные места — в нативной таблице.
 */

export interface BoardRow {
  key: string;
  name: string;
  score: number;
  photo?: string;
  self?: boolean;
}

const HALL_NAMES = ["Марфуша", "Илейка", "Василиса", "Кощюшка", "Совёнок", "Лесун", "Русалка", "Байун", "Беловодка", "Змеевич"];
export const HALL_SIZE = 7;
export const HALL_DAYS = 7;

/** Детерминированный шум 0..1: тот же день и индекс — то же число. */
function noise(a: number, b: number): number {
  const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Соперники недели: имена ротируются циклом (без повторов в одной таблице),
 * множитель счёта закреплён за парой (неделя, слот). Внутри недели гонка
 * разгоняется: в понедельник соперники только набирают, к воскресенью — при
 * своём максимуме. Так таблица двигается каждый день без сервера.
 */
export function hallRivals(myScore: number, seed = dayIndex()): BoardRow[] {
  const week = Math.floor(seed / HALL_DAYS);
  const progress = ((seed % HALL_DAYS) + 0.5) / HALL_DAYS;
  return Array.from({ length: HALL_SIZE }, (_, i) => {
    const k = 0.35 + noise(week, i) * 1.0;
    return {
      key: `rival-${i}`,
      name: HALL_NAMES[(week * 3 + i) % HALL_NAMES.length],
      score: Math.max(10, Math.round(myScore * k * (0.4 + 0.6 * progress))),
    };
  });
}

/** Сборка таблицы: соперники + «Вы», по счёту сверху вниз; при равенстве мы впереди. */
export function mergeHall(self: BoardRow, rivals: BoardRow[]): BoardRow[] {
  return [...rivals, self].sort((a, b) => b.score - a.score || (b.self ? 1 : 0) - (a.self ? 1 : 0));
}

/** Место строки с ключом key (1..n), 0 если ключа нет. */
export function boardRank(board: BoardRow[], key: string): number {
  return board.findIndex((r) => r.key === key) + 1;
}
