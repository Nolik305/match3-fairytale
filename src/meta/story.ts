import { CHAPTERS, levelsOfChapter } from "../game/levels";
import type { MetaState } from "./save";

/**
 * Сюжетные вставки между главами. Сцены читаются один раз (storySeen в сейве),
 * идут по порядку глав и не догоняют прошлое: если глава пройдена, а сцена
 * пропущена, игрок увидит её при следующем заходе на карту ровно один раз.
 */

export interface StoryLine {
  who: string;
  /** Кадр-портрет из атласа иконок (ic_*). */
  icon: string;
  text: string;
}

export interface StoryScene {
  id: string;
  title: string;
  lines: StoryLine[];
}

export const STORY_SCENES: StoryScene[] = [
  {
    id: "ch1",
    title: "Заколдованный сад",
    lines: [
      { who: "Жар-птица", icon: "ic_firebird", text: "Гляди, кристаллы в саду потухли. Кощей накрыл царство ледяной рукой — и даже яблоки зреют теперь в мороз." },
      { who: "Жар-птица", icon: "ic_firebird", text: "Три в ряд — вот тебе мое перо: складывай кристаллы в связки, и лёд треснет." },
      { who: "Кот учёный", icon: "ic_cat", text: "Я запишу. Скажу сразу: сказки кончаются хорошо, но только у тех, кто не бросает на середине." },
    ],
  },
  {
    id: "ch2",
    title: "Башня принцесс",
    lines: [
      { who: "Царевна", icon: "ic_princess", text: "Ты растопил сад! А в башне тем временем замки навесили — и не на дверях, а на целых площадях." },
      { who: "Царевна", icon: "ic_princess", text: "Мои сестры за зеркалами, сундуки под спудом. Разбейшь ящики — найдёшь и выход, и награду." },
      { who: "Кот учёный", icon: "ic_cat", text: "Глава вторая. Герой не сдается, герой домино уронит." },
    ],
  },
  {
    id: "ch3",
    title: "Лес лесоруба",
    lines: [
      { who: "Баба-Яга", icon: "ic_yaga", text: "Кто в моем лесу гряды ломает?! А, опять кристаллоскладыватель… Ну-ну." },
      { who: "Баба-Яга", icon: "ic_yaga", text: "Цепи на камнях — мои. Снимешь цепи — снимешь и вопрос: кто тут хозяин леса." },
      { who: "Жар-птица", icon: "ic_firebird", text: "Не спорь с ней, складывай. Камень тяжёл, но каскады тяжелее." },
    ],
  },
  {
    id: "ch4",
    title: "Пещера дракона",
    lines: [
      { who: "Горыныч", icon: "ic_dragon", text: "Ррраз! Узкие тропы, слизь по краям — моя кладка. Люди лезут за золотом и остаются в стене." },
      { who: "Горыныч", icon: "ic_dragon", text: "Ты, пернатый приятель Яги, опять всё рассыпал? Держи хвост: второй голова кивает — respect." },
      { who: "Кот учёный", icon: "ic_cat", text: "Дракон говорит «ррраз» и «respect» на двух разных языках. Записываю в обе лапы." },
    ],
  },
  {
    id: "ch5",
    title: "Замок теней",
    lines: [
      { who: "Кощей", icon: "ic_koschei", text: "Дошёл до моих покоев. Иголка, яйцо, ларец… всё сразу, всё в моих стенах." },
      { who: "Кощей", icon: "ic_koschei", text: "Твои кристаллы против моей тени? Ставки делаются, когда карты уже на столе." },
      { who: "Царевна", icon: "ic_princess", text: "Не слушай его. Тень боится ровно одного — когда рядом собираются все цвета сразу." },
    ],
  },
  {
    id: "fin",
    title: "Весна в кристаллах",
    lines: [
      { who: "Жар-птица", icon: "ic_firebird", text: "Ледяная рука Кощея растаяла. Смотри: яблоки в саду краснеют быстрее, чем мы успеем досчитать до трёх." },
      { who: "Кот учёный", icon: "ic_cat", text: "Глава последняя, а книга — нет. Впереди новые недели, дружины и колеса фей." },
      { who: "Царевна", icon: "ic_princess", text: "Сказка кончена, а кристаллы остались. Загляни как-нибудь: сад без тебя скучает." },
    ],
  },
];

/** По финалу, а не по всем уровням: ветеран оставил позади вставные, а прошлую главу карта уже не показывает. */
export function chapterCleared(state: MetaState, chapter: number): boolean {
  const levels = levelsOfChapter(chapter);
  return levels.length > 0 && (state.stars[levels[levels.length - 1].id] ?? 0) > 0;
}

/**
 * Сцена, которую пора показать: пролог для нового героя, иначе — антракт
 * первой непройденной главы, или финал. Все просмотренные — null.
 */
export function pendingStory(state: MetaState): StoryScene | null {
  const byId = (id: string) => STORY_SCENES.find((s) => s.id === id) ?? null;
  const seen = (id: string) => state.storySeen.includes(id);
  if (state.wins === 0 && !seen("ch1")) return byId("ch1");
  for (let c = 1; c < CHAPTERS.length; c++) {
    const id = `ch${c + 1}`;
    if (!seen(id) && chapterCleared(state, c)) return byId(id);
  }
  const last = CHAPTERS[CHAPTERS.length - 1].id;
  if (!seen("fin") && chapterCleared(state, last)) return byId("fin");
  return null;
}
