import type { LevelDef } from "./types";

// Уровни 76–150 из tools/levelgen.mjs: id закреплён за слотом, из него выводятся сиды замера.
// После правки поля переснять числа: node tools/levelgen.mjs verify --file src/game/levelsGenerated.ts
export const GENERATED_LEVELS: LevelDef[] = [
  // ── глава 1 ──
  // слот 16 · lock ×10·2 сл. — боковины
  // приёмка: победа 100%, бюджет 13%, ★3
  {"id":76,"chapter":1,"name":"Росистая грядка","rows":9,"cols":7,"moves":24,"kinds":["apple","rose","potion","key"],"objectives":[{"type":"blocker","kind":"lock","count":7}],"blockers":[{"kind":"lock","cells":[[0,0],[1,0],[2,0],[3,0],[4,0],[5,0],[6,0],[7,0],[8,0],[0,6]],"layers":2}]},
  // слот 17 · ice ×16·2 сл. — ромб без сердцевины
  // приёмка: победа 100%, бюджет 16%, ★3
  {"id":77,"chapter":1,"name":"Кривая тропа","rows":9,"cols":7,"moves":25,"kinds":["apple","rose","potion","key"],"objectives":[{"type":"blocker","kind":"ice","count":10}],"blockers":[{"kind":"ice","cells":[[1,3],[2,2],[2,3],[2,4],[3,1],[3,2],[3,4],[3,5],[4,0],[4,1],[4,5],[4,6],[5,1],[5,2],[5,4],[5,5]],"layers":2}]},
  // слот 18 · ice ×15·2 сл. — боковины
  // приёмка: победа 100%, бюджет 13%, ★3
  {"id":78,"chapter":1,"name":"Подснежник","rows":9,"cols":7,"moves":23,"kinds":["apple","rose","potion","key"],"objectives":[{"type":"blocker","kind":"ice","count":11}],"blockers":[{"kind":"ice","cells":[[0,0],[1,0],[2,0],[3,0],[4,0],[5,0],[6,0],[7,0],[8,0],[0,6],[1,6],[2,6],[3,6],[4,6],[5,6]],"layers":2}]},
  // слот 19 · ice ×16·2 сл. — ромб · lock ×8·2 сл. — рамка
  // приёмка: победа 100%, бюджет 17%, ★3
  {"id":79,"chapter":1,"name":"Садовая арка","rows":9,"cols":7,"moves":23,"kinds":["apple","rose","potion","key","mirror"],"objectives":[{"type":"blocker","kind":"ice","count":8}],"blockers":[{"kind":"ice","cells":[[1,3],[2,2],[2,4],[3,1],[3,5],[4,0],[4,1],[4,2],[4,3],[4,4],[4,5],[4,6]],"layers":2}]},
  // слот 20 · ice ×14·2 сл. — боковины · lock ×10·2 сл. — ромб
  // приёмка: победа 100%, бюджет 16%, ★3
  {"id":80,"chapter":1,"name":"Спелая вишня","rows":9,"cols":7,"moves":25,"kinds":["apple","rose","potion","key","mirror"],"objectives":[{"type":"blocker","kind":"ice","count":7}],"blockers":[{"kind":"ice","cells":[[0,0],[1,0],[2,0],[5,0],[6,0],[7,0],[8,0],[0,6],[1,6],[2,6],[4,6]],"layers":2}]},
  // слот 21 · lock ×9·2 сл. — ромб без сердцевины
  // приёмка: победа 100%, бюджет 38%, ★3
  {"id":81,"chapter":1,"name":"Стеклянная клумба","rows":9,"cols":7,"moves":26,"kinds":["apple","rose","potion","key","mirror"],"objectives":[{"type":"blocker","kind":"lock","count":6},{"type":"collect","kind":"potion","count":27}],"blockers":[{"kind":"lock","cells":[[1,3],[2,2],[2,3],[2,4],[3,1],[3,2],[3,4],[3,5],[4,0]],"layers":2}]},
  // слот 22 · mushroom ×5·1 удара · lock ×9·2 сл. — боковины
  // приёмка: победа 100%, бюджет 32%, ★3
  {"id":82,"chapter":1,"name":"Грибной дождь","rows":9,"cols":7,"moves":25,"kinds":["apple","rose","potion","key","mirror"],"objectives":[{"type":"item","kind":"mushroom","count":5},{"type":"blocker","kind":"lock","count":6}],"blockers":[{"kind":"lock","cells":[[0,0],[1,0],[2,0],[3,0],[4,0],[5,0],[6,0],[7,0],[8,0]],"layers":2}],"items":[{"kind":"mushroom","cells":[[3,1],[1,6],[2,3],[4,6],[1,5]],"layers":1}]},
  // слот 23 · lock ×8·2 сл. — рамка
  // приёмка: победа 100%, бюджет 17%, ★3
  {"id":83,"chapter":1,"name":"Соловьиный сад","rows":9,"cols":7,"moves":24,"kinds":["apple","rose","potion","key","mirror"],"objectives":[{"type":"blocker","kind":"lock","count":5},{"type":"collect","kind":"key","count":21}],"blockers":[{"kind":"lock","cells":[[0,0],[0,1],[0,2],[0,3],[0,4],[0,5],[0,6],[1,0]],"layers":2}]},
  // слот 24 · mushroom ×6·1 удара · lock ×10·2 сл. — плашка
  // приёмка: победа 100%, бюджет 17%, ★3
  {"id":84,"chapter":1,"name":"Забытая лейка","rows":9,"cols":7,"moves":24,"kinds":["apple","rose","potion","key","mirror"],"objectives":[{"type":"item","kind":"mushroom","count":6},{"type":"blocker","kind":"lock","count":6}],"blockers":[{"kind":"lock","cells":[[2,2],[2,3],[2,4],[2,5],[3,2],[3,3],[3,4],[3,5],[4,3],[4,4]],"layers":2}],"items":[{"kind":"mushroom","cells":[[7,4],[2,6],[7,3],[7,5],[4,1],[4,2]],"layers":1}]},
  // слот 25 · mushroom ×6·1 удара · lock ×10·2 сл. — россыпь
  // приёмка: победа 88%, бюджет 33%, ★3
  {"id":85,"chapter":1,"name":"Кочка у забора","rows":9,"cols":7,"moves":24,"kinds":["apple","rose","potion","key","mirror"],"objectives":[{"type":"item","kind":"mushroom","count":6},{"type":"blocker","kind":"lock","count":6}],"blockers":[{"kind":"lock","cells":[[6,4],[2,6],[6,6],[6,0],[7,5],[7,2],[7,0],[3,0],[8,5],[0,1]],"layers":2}],"items":[{"kind":"mushroom","cells":[[0,3],[8,6],[4,5],[1,4],[4,1],[4,3]],"layers":1}]},
  // слот 26 · lock ×10·2 сл. — рамка · ice ×15·2 сл. — ромб без сердцевины
  // приёмка: победа 100%, бюджет 20%, ★3
  {"id":86,"chapter":1,"name":"Плетень","rows":9,"cols":7,"moves":25,"kinds":["apple","rose","potion","key","mirror"],"objectives":[{"type":"blocker","kind":"ice","count":10}],"blockers":[{"kind":"ice","cells":[[1,3],[2,2],[2,3],[2,4],[3,1],[3,2],[3,4],[3,5],[4,0],[4,1],[4,5],[4,6],[5,1],[5,2],[5,4]],"layers":2}]},
  // слот 27 · ice ×18·2 сл. — боковины · свечи ×1 — фитиль 21
  // приёмка: победа 100%, бюджет 27%, ★3
  {"id":87,"chapter":1,"name":"Розы у калитки","rows":9,"cols":7,"moves":26,"kinds":["apple","rose","potion","key","mirror"],"objectives":[{"type":"blocker","kind":"ice","count":12},{"type":"collect","kind":"mirror","count":28}],"blockers":[{"kind":"ice","cells":[[0,0],[1,0],[2,0],[3,0],[4,0],[5,0],[6,0],[7,0],[8,0],[0,6],[1,6],[2,6],[3,6],[4,6],[5,6],[6,6],[7,6],[8,6]],"layers":2},{"kind":"candle","cells":[[5,4]],"layers":1,"timer":21}]},
  // слот 28 · mushroom ×6·1 удара · lock ×3·2 сл. — углы · свечи ×1 — фитиль 21
  // приёмка: победа 100%, бюджет 23%, ★3
  {"id":88,"chapter":1,"name":"Тропинка между гряд","rows":9,"cols":7,"moves":26,"kinds":["apple","rose","potion","key","mirror"],"objectives":[{"type":"item","kind":"mushroom","count":6},{"type":"blocker","kind":"lock","count":2}],"blockers":[{"kind":"lock","cells":[[0,6],[8,0],[8,6]],"layers":2},{"kind":"candle","cells":[[0,2]],"layers":1,"timer":21}],"items":[{"kind":"mushroom","cells":[[2,4],[1,6],[1,3],[2,0],[6,2],[0,0]],"layers":1}]},
  // слот 29 · mushroom ×6·1 удара · lock ×14·2 сл. — боковины · свечи ×1 — фитиль 19
  // приёмка: победа 100%, бюджет 33%, ★3
  {"id":89,"chapter":1,"name":"Тёплый камень","rows":9,"cols":7,"moves":24,"kinds":["apple","rose","potion","key","mirror"],"objectives":[{"type":"item","kind":"mushroom","count":6},{"type":"blocker","kind":"lock","count":8}],"blockers":[{"kind":"lock","cells":[[0,0],[1,0],[2,0],[3,0],[4,0],[5,0],[7,0],[0,6],[1,6],[2,6],[3,6],[4,6],[5,6],[6,6]],"layers":2},{"kind":"candle","cells":[[0,3]],"layers":1,"timer":19}],"items":[{"kind":"mushroom","cells":[[5,2],[6,0],[8,0],[1,1],[6,3],[8,2]],"layers":1}]},
  // слот 30 · lock ×12·2 сл. — плашка · ice ×13·2 сл. — ромб без сердцевины
  // приёмка: победа 100%, бюджет 24%, ★3
  {"id":90,"chapter":1,"name":"Сад на рассвете","rows":9,"cols":7,"moves":25,"kinds":["apple","rose","potion","key","mirror"],"objectives":[{"type":"blocker","kind":"lock","count":5},{"type":"blocker","kind":"ice","count":6}],"blockers":[{"kind":"lock","cells":[[3,2],[3,3],[3,4],[3,5],[4,2],[4,3],[4,4],[4,5],[5,2],[5,3],[5,4],[5,5]],"layers":2},{"kind":"ice","cells":[[1,3],[2,2],[2,4],[3,1],[4,0],[4,6],[5,1],[6,2],[6,4],[7,3]],"layers":2}]},
  // ── глава 2 ──
  // слот 16 · honey ×5·2 удара · ice ×12·2 сл. — колонны
  // приёмка: победа 75%, бюджет 52%, ★3
  {"id":91,"chapter":2,"name":"Лестница вверх","rows":9,"cols":7,"moves":27,"kinds":["apple","crown","mirror","key","potion","wand"],"objectives":[{"type":"item","kind":"honey","count":4},{"type":"blocker","kind":"ice","count":6}],"blockers":[{"kind":"ice","cells":[[1,4],[2,4],[3,4],[4,4],[5,4],[6,4],[7,4],[8,4],[0,1],[1,1],[2,1],[3,1]],"layers":2}],"items":[{"kind":"honey","cells":[[1,0],[0,4],[0,3],[8,6],[6,6]],"layers":2}]},
  // слот 17 · ice ×13·2 сл. — рамка
  // приёмка: победа 100%, бюджет 33%, ★3
  {"id":92,"chapter":2,"name":"Зеркальный пролёт","rows":9,"cols":7,"moves":27,"kinds":["apple","crown","mirror","key","potion","wand"],"objectives":[{"type":"blocker","kind":"ice","count":7}],"blockers":[{"kind":"ice","cells":[[0,1],[0,2],[0,3],[0,4],[0,5],[1,0],[1,6],[2,0],[2,6],[3,0],[3,6]],"layers":2}]},
  // слот 18 · honey ×4·2 удара · lock ×8·2 сл. — колонны · bubble ×9 — рамка
  // приёмка: победа 75%, бюджет 37%, ★3
  {"id":93,"chapter":2,"name":"Пряничный чердак","rows":9,"cols":7,"moves":30,"kinds":["apple","crown","mirror","key","potion","wand"],"objectives":[{"type":"item","kind":"honey","count":4},{"type":"blocker","kind":"lock","count":5}],"blockers":[{"kind":"lock","cells":[[0,4],[2,4],[3,4],[4,4],[5,4],[6,4],[7,4],[8,4]],"layers":2}],"items":[{"kind":"honey","cells":[[8,0],[1,4],[5,0],[6,2]],"layers":2}]},
  // слот 19 · lock ×11·2 сл. — россыпь
  // приёмка: победа 88%, бюджет 33%, ★3
  {"id":94,"chapter":2,"name":"Башня с часами","rows":9,"cols":7,"moves":27,"kinds":["apple","crown","mirror","key","potion","wand"],"objectives":[{"type":"blocker","kind":"lock","count":7},{"type":"collect","kind":"potion","count":28}],"blockers":[{"kind":"lock","cells":[[8,1],[3,1],[8,0],[0,3],[1,6],[3,2],[7,4],[2,1],[6,3],[5,1],[7,5]],"layers":2}]},
  // слот 20 · ice ×17·2 сл. — шахматка
  // приёмка: победа 100%, бюджет 41%, ★3
  {"id":95,"chapter":2,"name":"Опаловая комната","rows":9,"cols":7,"moves":27,"kinds":["apple","crown","mirror","key","potion"],"objectives":[{"type":"blocker","kind":"ice","count":11},{"type":"collect","kind":"key","count":30}],"blockers":[{"kind":"ice","cells":[[0,1],[0,3],[0,5],[1,0],[1,2],[1,4],[1,6],[2,1],[2,3],[2,5],[3,0],[3,2],[3,4],[3,6],[4,1],[4,3],[4,5]],"layers":2}]},
  // слот 21 · honey ×5·2 удара · ice ×15·2 сл. — боковины · bubble ×6 — россыпь
  // приёмка: победа 100%, бюджет 26%, ★3
  {"id":96,"chapter":2,"name":"Королевская прачечная","rows":9,"cols":7,"moves":27,"kinds":["apple","crown","mirror","key","potion"],"objectives":[{"type":"item","kind":"honey","count":5},{"type":"blocker","kind":"ice","count":10}],"blockers":[{"kind":"ice","cells":[[0,0],[1,0],[2,0],[3,0],[4,0],[5,0],[7,0],[8,0],[0,6],[1,6],[3,6],[4,6],[5,6],[6,6]],"layers":2}],"items":[{"kind":"honey","cells":[[2,5],[1,2],[8,2],[6,0],[0,4]],"layers":2}]},
  // слот 22 · crate ×13·2 сл. — шахматка
  // приёмка: победа 100%, бюджет 31%, ★3
  {"id":97,"chapter":2,"name":"Стеклянный мост","rows":9,"cols":7,"moves":29,"kinds":["apple","crown","mirror","key","potion"],"objectives":[{"type":"blocker","kind":"crate","count":10}],"blockers":[{"kind":"crate","cells":[[0,0],[0,2],[0,4],[0,6],[1,1],[1,3],[1,5],[2,0],[2,2],[2,4],[2,6],[3,1],[3,3]],"layers":2}]},
  // слот 23 · honey ×5·2 удара · crate ×15·2 сл. — колонны
  // приёмка: победа 100%, бюджет 43%, ★3
  {"id":98,"chapter":2,"name":"Кладовая варенья","rows":9,"cols":7,"moves":28,"kinds":["apple","crown","mirror","key","potion"],"objectives":[{"type":"item","kind":"honey","count":5},{"type":"blocker","kind":"crate","count":9}],"blockers":[{"kind":"crate","cells":[[0,0],[1,0],[3,0],[5,0],[6,0],[7,0],[8,0],[0,2],[1,2],[2,2],[3,2],[4,2],[5,2],[6,2],[7,2]],"layers":2}],"items":[{"kind":"honey","cells":[[1,1],[2,3],[2,0],[4,0],[2,4]],"layers":2}]},
  // слот 24 · lock ×10·2 сл. — плашка · ice ×15·2 сл. — ромб · свечи ×2 — фитиль 23/19
  // приёмка: победа 100%, бюджет 27%, ★3
  {"id":99,"chapter":2,"name":"Тайная горница","rows":9,"cols":7,"moves":30,"kinds":["apple","crown","mirror","key","potion"],"objectives":[{"type":"blocker","kind":"ice","count":10}],"blockers":[{"kind":"ice","cells":[[1,3],[2,2],[2,4],[3,1],[4,0],[4,6],[5,1],[5,5],[6,2],[6,4],[7,3]],"layers":2},{"kind":"candle","cells":[[1,2]],"layers":1,"timer":23},{"kind":"candle","cells":[[3,0]],"layers":1,"timer":19}]},
  // слот 25 · honey ×5·2 удара · ice ×15·2 сл. — боковины · bubble ×7 — шахматка
  // приёмка: победа 50%, бюджет 28%, ★3
  {"id":100,"chapter":2,"name":"Хоровод свечей","rows":9,"cols":7,"moves":29,"kinds":["apple","crown","mirror","key","potion","wand"],"objectives":[{"type":"item","kind":"honey","count":5},{"type":"blocker","kind":"ice","count":7}],"blockers":[{"kind":"ice","cells":[[0,0],[2,0],[4,0],[6,0],[7,0],[8,0],[2,6],[3,6],[4,6],[5,6],[6,6],[7,6]],"layers":2}],"items":[{"kind":"honey","cells":[[1,1],[8,6],[2,4],[0,6],[5,0]],"layers":2}]},
  // слот 26 · honey ×4·2 удара · crate ×17·2 сл. — шахматка · свечи ×2 — фитиль 21/18
  // приёмка: победа 88%, бюджет 29%, ★3
  {"id":101,"chapter":2,"name":"Гербовый зал","rows":9,"cols":7,"moves":28,"kinds":["apple","crown","mirror","key","potion"],"objectives":[{"type":"item","kind":"honey","count":4},{"type":"blocker","kind":"crate","count":10}],"blockers":[{"kind":"crate","cells":[[0,1],[0,3],[0,5],[1,0],[1,2],[1,4],[1,6],[2,1],[2,3],[3,0],[3,2],[3,4],[3,6],[4,1],[4,3],[4,5],[5,0]],"layers":2},{"kind":"candle","cells":[[7,5]],"layers":1,"timer":21},{"kind":"candle","cells":[[7,2]],"layers":1,"timer":18}],"items":[{"kind":"honey","cells":[[2,6],[4,0],[2,5],[5,5]],"layers":2}]},
  // слот 27 · lock ×12·2 сл. — шахматка · свечи ×2 — фитиль 23/19
  // приёмка: победа 100%, бюджет 30%, ★3
  {"id":102,"chapter":2,"name":"Окошко под коньком","rows":9,"cols":7,"moves":30,"kinds":["apple","crown","mirror","key","potion"],"objectives":[{"type":"blocker","kind":"lock","count":7},{"type":"collect","kind":"apple","count":35}],"blockers":[{"kind":"lock","cells":[[0,0],[0,2],[0,4],[0,6],[1,1],[1,3],[1,5],[2,0],[2,2],[2,4],[2,6],[3,1]],"layers":2},{"kind":"candle","cells":[[8,4]],"layers":1,"timer":23},{"kind":"candle","cells":[[5,4]],"layers":1,"timer":19}]},
  // слот 28 · ice ×19·2 сл. — шахматка · bubble ×8 — боковины
  // приёмка: победа 100%, бюджет 32%, ★3
  {"id":103,"chapter":2,"name":"Принцесса в затворе","rows":9,"cols":7,"moves":31,"kinds":["apple","crown","mirror","key","potion"],"objectives":[{"type":"blocker","kind":"ice","count":11}],"blockers":[{"kind":"ice","cells":[[0,1],[0,3],[0,5],[1,0],[1,2],[1,4],[1,6],[2,1],[2,3],[2,5],[3,0],[3,2],[3,4],[3,6],[4,1],[4,3],[4,5],[5,0],[5,2]],"layers":2},{"kind":"bubble","cells":[[6,0],[7,0],[8,0]]}]},
  // слот 29 · crate ×19·2 сл. — шахматка · свечи ×2 — фитиль 22/19
  // приёмка: победа 100%, бюджет 41%, ★3
  {"id":104,"chapter":2,"name":"Ключ от башни","rows":9,"cols":7,"moves":29,"kinds":["apple","crown","mirror","key","potion"],"objectives":[{"type":"blocker","kind":"crate","count":12},{"type":"collect","kind":"crown","count":30}],"blockers":[{"kind":"crate","cells":[[0,1],[0,3],[0,5],[1,0],[1,2],[1,4],[1,6],[2,1],[2,3],[2,5],[3,0],[3,2],[3,4],[3,6],[4,1],[4,3],[4,5],[5,0],[5,2]],"layers":2},{"kind":"candle","cells":[[5,1]],"layers":1,"timer":22},{"kind":"candle","cells":[[7,3]],"layers":1,"timer":19}]},
  // слот 30 · lock ×15·2 сл. — ромб · bubble ×11 — колонны · свечи ×1 — фитиль 22
  // приёмка: победа 100%, бюджет 31%, ★3
  {"id":105,"chapter":2,"name":"Колокольня","rows":9,"cols":7,"moves":29,"kinds":["apple","crown","mirror","key","potion"],"objectives":[{"type":"blocker","kind":"lock","count":9}],"blockers":[{"kind":"lock","cells":[[1,3],[2,2],[2,3],[2,4],[3,1],[3,2],[3,3],[3,4],[3,5],[4,0],[4,1],[4,2],[4,3],[4,4],[4,5]],"layers":2},{"kind":"candle","cells":[[3,0]],"layers":1,"timer":22}]},
  // ── глава 3 ──
  // слот 16 · crate ×14·2 сл. — ромб
  // приёмка: победа 75%, бюджет 69%, ★2
  {"id":106,"chapter":3,"name":"Просека в тумане","rows":9,"cols":7,"moves":32,"kinds":["apple","crown","mirror","key","potion","wand"],"objectives":[{"type":"blocker","kind":"crate","count":8},{"type":"collect","kind":"potion","count":38}],"blockers":[{"kind":"crate","cells":[[1,3],[2,2],[2,3],[2,4],[3,1],[3,2],[3,3],[3,4],[3,5],[4,0],[4,1],[4,2],[4,3],[4,4]],"layers":2}]},
  // слот 17 · lantern ×3·3 удара · slime ×6 — шахматка
  // приёмка: победа 88%, бюджет 44%, ★3
  {"id":107,"chapter":3,"name":"Сторожка в бору","rows":9,"cols":7,"moves":32,"kinds":["apple","crown","mirror","key","potion","wand","rose"],"objectives":[{"type":"item","kind":"lantern","count":3},{"type":"blocker","kind":"slime","count":10}],"blockers":[{"kind":"slime","cells":[[0,0],[0,2],[0,4],[0,6],[1,3],[2,0]]}],"items":[{"kind":"lantern","cells":[[1,1],[5,0],[1,5]],"layers":3}],"slime":{"perMove":2}},
  // слот 18 · lantern ×5·3 удара
  // приёмка: победа 88%, бюджет 41%, ★3
  {"id":108,"chapter":3,"name":"Белка на сучке","rows":9,"cols":7,"moves":32,"kinds":["apple","crown","mirror","key","potion","wand"],"objectives":[{"type":"item","kind":"lantern","count":4},{"type":"collect","kind":"wand","count":32},{"type":"score","target":24800}],"items":[{"kind":"lantern","cells":[[1,4],[5,2],[8,6],[6,5],[5,1]],"layers":3}]},
  // слот 19 · lantern ×4·3 удара · chains ×5 — полосы · crate ×16·2 сл. — рамка · свечи ×2 — фитиль 23/18
  // приёмка: победа 38%, бюджет 53%, ★3, свеча сожгла 1 забегов из замера
  {"id":109,"chapter":3,"name":"Рубка валежника","rows":9,"cols":7,"moves":32,"kinds":["apple","crown","mirror","key","potion","wand","rose"],"objectives":[{"type":"item","kind":"lantern","count":4},{"type":"blocker","kind":"crate","count":8}],"blockers":[{"kind":"crate","cells":[[0,0],[0,1],[0,2],[0,3],[0,4],[0,5],[0,6],[1,0],[1,6],[2,0],[3,0],[3,6],[4,6],[5,0],[5,6],[6,0]],"layers":2},{"kind":"candle","cells":[[7,1]],"layers":1,"timer":23},{"kind":"candle","cells":[[6,3]],"layers":1,"timer":18}],"items":[{"kind":"lantern","cells":[[2,6],[6,5],[7,4],[7,3]],"layers":3}]},
  // слот 20 · lantern ×3·3 удара · chains ×5 — ромб · свечи ×2 — фитиль 23/18
  // приёмка: победа 75%, бюджет 56%, ★3, свеча сожгла 1 забегов из замера
  {"id":110,"chapter":3,"name":"Мшистый овраг","rows":9,"cols":7,"moves":32,"kinds":["apple","crown","mirror","key","potion","wand"],"objectives":[{"type":"item","kind":"lantern","count":3},{"type":"blocker","kind":"chains","count":4},{"type":"collect","kind":"potion","count":35}],"blockers":[{"kind":"chains","cells":[[1,3],[2,2],[2,3],[2,4],[3,1]]},{"kind":"candle","cells":[[7,6]],"layers":1,"timer":23},{"kind":"candle","cells":[[7,0]],"layers":1,"timer":18}],"items":[{"kind":"lantern","cells":[[8,3],[2,6],[2,0]],"layers":3}]},
  // слот 21 · lantern ×4·3 удара · chains ×5 — ромб без сердцевины · ice ×15·2 сл. — шахматка · свечи ×2 — фитиль 24/19
  // приёмка: победа 88%, бюджет 41%, ★3
  {"id":111,"chapter":3,"name":"Тропа лосихи","rows":9,"cols":7,"moves":34,"kinds":["apple","crown","mirror","key","potion","wand"],"objectives":[{"type":"item","kind":"lantern","count":4},{"type":"blocker","kind":"ice","count":14}],"blockers":[{"kind":"ice","cells":[[0,0],[0,2],[0,4],[0,6],[1,5],[2,6],[3,3],[3,5],[4,0],[4,4],[4,6],[5,1],[5,3],[5,5],[6,0]],"layers":2},{"kind":"candle","cells":[[7,1]],"layers":1,"timer":24},{"kind":"candle","cells":[[7,5]],"layers":1,"timer":19}],"items":[{"kind":"lantern","cells":[[2,0],[4,2],[1,1],[0,3]],"layers":3}]},
  // слот 22 · lantern ×5·3 удара · ice ×16·2 сл. — россыпь · crate ×7·2 сл. — рамка
  // приёмка: победа 63%, бюджет 56%, ★3
  {"id":112,"chapter":3,"name":"Дупло","rows":9,"cols":7,"moves":32,"kinds":["apple","crown","mirror","key","potion","wand"],"objectives":[{"type":"item","kind":"lantern","count":5},{"type":"blocker","kind":"ice","count":8}],"blockers":[{"kind":"ice","cells":[[5,4],[8,4],[3,2],[4,1],[6,4],[2,1],[7,1],[2,4],[7,4],[7,6],[8,6],[3,4],[4,2],[1,3],[5,5]],"layers":2}],"items":[{"kind":"lantern","cells":[[0,6],[0,2],[3,6],[8,2],[4,5]],"layers":3}]},
  // слот 23 · chains ×5 — россыпь · свечи ×2 — фитиль 25/19
  // приёмка: победа 38%, бюджет 80%, ★2
  {"id":113,"chapter":3,"name":"Родник под корнем","rows":9,"cols":7,"moves":35,"kinds":["apple","crown","mirror","key","potion","wand"],"objectives":[{"type":"blocker","kind":"chains","count":4},{"type":"collect","kind":"key","count":43},{"type":"score","target":34000}],"blockers":[{"kind":"chains","cells":[[8,1],[0,4],[8,6],[4,1],[7,6]]},{"kind":"candle","cells":[[3,5]],"layers":1,"timer":25},{"kind":"candle","cells":[[6,4]],"layers":1,"timer":19}]},
  // слот 24 · chains ×6 — плашка · slime ×10 — шахматка · свечи ×2 — фитиль 25/19
  // приёмка: победа 63%, бюджет 43%, ★3
  {"id":114,"chapter":3,"name":"Волчья ягода","rows":9,"cols":7,"moves":35,"kinds":["apple","crown","mirror","key","potion","wand","rose"],"objectives":[{"type":"blocker","kind":"slime","count":10},{"type":"blocker","kind":"chains","count":2},{"type":"collect","kind":"key","count":26}],"blockers":[{"kind":"chains","cells":[[2,1],[2,2],[2,3],[2,4],[3,1],[3,2]]},{"kind":"slime","cells":[[0,0],[0,2],[0,4],[0,6],[1,1],[1,3],[1,5],[2,0],[2,6],[3,3]]},{"kind":"candle","cells":[[6,3]],"layers":1,"timer":25},{"kind":"candle","cells":[[8,3]],"layers":1,"timer":19}],"slime":{"perMove":2}},
  // слот 25 · lantern ×4·3 удара · slime ×8 — полосы · свечи ×2 — фитиль 22/17
  // приёмка: победа 50%, бюджет 39%, ★3
  {"id":115,"chapter":3,"name":"Костёр лесника","rows":9,"cols":7,"moves":31,"kinds":["apple","crown","mirror","key","potion","wand","rose"],"objectives":[{"type":"item","kind":"lantern","count":3},{"type":"blocker","kind":"slime","count":10}],"blockers":[{"kind":"slime","cells":[[0,1],[0,2],[0,3],[0,4],[0,5],[0,6],[8,1],[8,2]]},{"kind":"candle","cells":[[6,0]],"layers":1,"timer":22},{"kind":"candle","cells":[[1,2]],"layers":1,"timer":17}],"items":[{"kind":"lantern","cells":[[4,1],[0,0],[8,0],[7,4]],"layers":3}],"slime":{"perMove":3}},
  // слот 26 · lantern ×4·3 удара · chains ×4 — россыпь · свечи ×2 — фитиль 24/19
  // приёмка: победа 75%, бюджет 50%, ★3
  {"id":116,"chapter":3,"name":"Ельник под снегом","rows":9,"cols":7,"moves":34,"kinds":["apple","crown","mirror","key","potion","wand"],"objectives":[{"type":"item","kind":"lantern","count":4},{"type":"blocker","kind":"chains","count":4}],"blockers":[{"kind":"chains","cells":[[5,5],[3,5],[5,0],[0,0]]},{"kind":"candle","cells":[[2,4]],"layers":1,"timer":24},{"kind":"candle","cells":[[8,1]],"layers":1,"timer":19}],"items":[{"kind":"lantern","cells":[[7,1],[0,4],[0,2],[3,3]],"layers":3}]},
  // слот 27 · chains ×4 — шахматка · stone ×5 — рамка · свечи ×2 — фитиль 24/19
  // приёмка: победа 63%, бюджет 53%, ★3
  {"id":117,"chapter":3,"name":"Поваленное дерево","rows":9,"cols":7,"moves":34,"kinds":["apple","crown","mirror","key","potion","wand"],"objectives":[{"type":"blocker","kind":"chains","count":3},{"type":"collect","kind":"potion","count":41}],"blockers":[{"kind":"chains","cells":[[0,1],[0,3],[0,5],[1,0]]},{"kind":"stone","cells":[[0,0],[0,2],[0,4],[0,6],[1,6]]},{"kind":"candle","cells":[[3,0]],"layers":1,"timer":24},{"kind":"candle","cells":[[6,4]],"layers":1,"timer":19}]},
  // слот 28 · slime ×10 — колонны · свечи ×2 — фитиль 23/18
  // приёмка: победа 75%, бюджет 53%, ★3
  {"id":118,"chapter":3,"name":"Сосновый бор","rows":9,"cols":7,"moves":32,"kinds":["apple","crown","mirror","key","potion","wand"],"objectives":[{"type":"blocker","kind":"slime","count":17},{"type":"collect","kind":"apple","count":41},{"type":"score","target":32000}],"blockers":[{"kind":"slime","cells":[[0,1],[1,1],[2,1],[3,1],[4,1],[5,1],[6,1],[7,1],[8,1],[0,6]]},{"kind":"candle","cells":[[3,3]],"layers":1,"timer":23},{"kind":"candle","cells":[[1,5]],"layers":1,"timer":18}],"slime":{"perMove":3}},
  // слот 29 · ice ×17·2 сл. — ромб · stone ×6 — рамка · свечи ×2 — фитиль 25/19
  // приёмка: победа 63%, бюджет 66%, ★2, свеча сожгла 2 забегов из замера
  {"id":119,"chapter":3,"name":"Тёс и лучина","rows":9,"cols":7,"moves":35,"kinds":["apple","crown","mirror","key","potion","wand"],"objectives":[{"type":"blocker","kind":"ice","count":7},{"type":"collect","kind":"wand","count":43}],"blockers":[{"kind":"ice","cells":[[1,3],[2,2],[2,4],[3,1],[3,5],[4,0],[4,2],[4,3],[4,4],[4,5],[4,6],[5,1]],"layers":2},{"kind":"stone","cells":[[0,0],[0,1],[0,2],[0,3],[0,4],[0,5]]},{"kind":"candle","cells":[[1,2]],"layers":1,"timer":25},{"kind":"candle","cells":[[8,0]],"layers":1,"timer":19}]},
  // слот 30 · lantern ×5·3 удара · chains ×4 — ромб без сердцевины · crate ×19·2 сл. — россыпь
  // приёмка: победа 50%, бюджет 57%, ★3
  {"id":120,"chapter":3,"name":"Грибная поляна","rows":9,"cols":7,"moves":35,"kinds":["apple","crown","mirror","key","potion","wand"],"objectives":[{"type":"item","kind":"lantern","count":5},{"type":"blocker","kind":"crate","count":9},{"type":"blocker","kind":"chains","count":3}],"blockers":[{"kind":"chains","cells":[[1,3],[2,2],[2,3],[2,4]]},{"kind":"crate","cells":[[8,0],[5,2],[6,5],[7,1],[4,0],[0,6],[2,1],[3,2],[0,0],[7,5],[4,2],[1,4],[5,5],[1,1],[1,0],[3,1],[3,4],[6,1],[7,2]],"layers":2}],"items":[{"kind":"lantern","cells":[[5,1],[8,1],[6,3],[7,0],[5,6]],"layers":3}]},
  // ── глава 4 ──
  // слот 16 · crate ×15·2 сл. — шахматка · свечи ×2 — фитиль 23/13
  // приёмка: победа 38%, бюджет 89%, ★1
  {"id":121,"chapter":4,"name":"Лавовая жила","rows":9,"cols":7,"moves":38,"kinds":["apple","mirror","key","potion","wand","rose"],"objectives":[{"type":"blocker","kind":"crate","count":7},{"type":"collect","kind":"rose","count":46},{"type":"score","target":41000}],"blockers":[{"kind":"crate","cells":[[0,0],[0,2],[0,4],[0,6],[1,1],[1,3],[1,5],[2,0],[2,2],[2,4],[2,6],[3,1],[3,3],[3,5],[4,0]],"layers":2},{"kind":"candle","cells":[[4,5]],"layers":1,"timer":23},{"kind":"candle","cells":[[8,2]],"layers":1,"timer":13}]},
  // слот 17 · доставка acorn шахта 5 · stone ×4 — боковины · свечи ×2 — фитиль 22/13
  // приёмка: победа 75%, бюджет 68%, ★2
  {"id":122,"chapter":4,"name":"Норка ящерицы","rows":9,"cols":7,"moves":37,"kinds":["apple","mirror","key","potion","wand","rose"],"objectives":[{"type":"item","kind":"acorn","count":1},{"type":"collect","kind":"apple","count":45}],"blockers":[{"kind":"stone","cells":[[0,0],[1,0],[2,0],[3,0]]},{"kind":"candle","cells":[[8,6]],"layers":1,"timer":22},{"kind":"candle","cells":[[4,2]],"layers":1,"timer":13}],"items":[{"kind":"acorn","cells":[[0,5]],"layers":1}],"exits":[5]},
  // слот 18 · доставка acorn шахта 3 · lock ×12·2 сл. — россыпь · свечи ×2 — фитиль 23/13
  // приёмка: победа 50%, бюджет 68%, ★2
  {"id":123,"chapter":4,"name":"Кристальный ход","rows":9,"cols":7,"moves":38,"kinds":["apple","mirror","key","potion","wand","rose"],"objectives":[{"type":"item","kind":"acorn","count":1},{"type":"blocker","kind":"lock","count":6},{"type":"collect","kind":"key","count":48}],"blockers":[{"kind":"lock","cells":[[0,4],[4,4],[0,6],[6,4],[5,6],[5,2],[6,3],[8,5],[7,3],[0,5],[4,2],[8,2]],"layers":2},{"kind":"candle","cells":[[3,5]],"layers":1,"timer":23},{"kind":"candle","cells":[[3,2]],"layers":1,"timer":13}],"items":[{"kind":"acorn","cells":[[0,3]],"layers":1}],"exits":[3]},
  // слот 19 · stone ×4 — шахматка · свечи ×2 — фитиль 22/13
  // приёмка: победа 75%, бюджет 57%, ★3
  {"id":124,"chapter":4,"name":"Драконье гнездо","rows":9,"cols":7,"moves":37,"kinds":["apple","mirror","key","potion","wand","rose"],"objectives":[{"type":"collect","kind":"mirror","count":38},{"type":"score","target":32000}],"blockers":[{"kind":"stone","cells":[[0,1],[0,3],[0,5],[1,0]]},{"kind":"candle","cells":[[7,6]],"layers":1,"timer":22},{"kind":"candle","cells":[[2,2]],"layers":1,"timer":13}]},
  // слот 20 · stone ×4 — шахматка · chains ×5 — колонны · свечи ×2 — фитиль 23/14
  // приёмка: победа 75%, бюджет 59%, ★3
  {"id":125,"chapter":4,"name":"Шахта под горой","rows":9,"cols":7,"moves":39,"kinds":["apple","mirror","key","potion","wand","rose"],"objectives":[{"type":"blocker","kind":"chains","count":4},{"type":"collect","kind":"apple","count":58}],"blockers":[{"kind":"stone","cells":[[0,0],[0,2],[0,4],[0,6]]},{"kind":"chains","cells":[[1,0],[2,0],[3,0],[4,0],[5,0]]},{"kind":"candle","cells":[[6,5]],"layers":1,"timer":23},{"kind":"candle","cells":[[2,1]],"layers":1,"timer":14}]},
  // слот 21 · доставка acorn шахта 2 · slime ×13·2 сл. — полосы · свечи ×2 — фитиль 23/13
  // приёмка: победа 75%, бюджет 39%, ★3
  {"id":126,"chapter":4,"name":"Котёл с золой","rows":9,"cols":7,"moves":38,"kinds":["apple","mirror","key","potion","wand","rose"],"objectives":[{"type":"item","kind":"acorn","count":1},{"type":"blocker","kind":"slime","count":34}],"blockers":[{"kind":"slime","cells":[[0,0],[0,1],[0,3],[0,4],[0,5],[0,6],[6,0],[6,1],[6,2],[6,3],[6,4],[6,5],[6,6]],"layers":2},{"kind":"candle","cells":[[3,6]],"layers":1,"timer":23},{"kind":"candle","cells":[[1,0]],"layers":1,"timer":13}],"items":[{"kind":"acorn","cells":[[0,2]],"layers":1}],"exits":[2],"slime":{"perMove":3}},
  // слот 22 · доставка acorn шахта 4 · свечи ×2 — фитиль 22/13
  // приёмка: победа 75%, бюджет 58%, ★3, свеча сожгла 1 забегов из замера
  {"id":127,"chapter":4,"name":"Тлеющий свод","rows":9,"cols":7,"moves":36,"kinds":["apple","mirror","key","potion","wand","rose"],"objectives":[{"type":"item","kind":"acorn","count":1},{"type":"collect","kind":"potion","count":44}],"blockers":[{"kind":"candle","cells":[[6,3]],"layers":1,"timer":22},{"kind":"candle","cells":[[8,0]],"layers":1,"timer":13}],"items":[{"kind":"acorn","cells":[[0,4]],"layers":1}],"exits":[4]},
  // слот 23 · доставка acorn шахта 3 · crate ×18·2 сл. — колонны · lock ×10·2 сл. — ромб без сердцевины
  // приёмка: победа 50%, бюджет 68%, ★2
  {"id":128,"chapter":4,"name":"Клад под камнем","rows":9,"cols":7,"moves":37,"kinds":["apple","mirror","key","potion","wand","rose"],"objectives":[{"type":"item","kind":"acorn","count":1},{"type":"blocker","kind":"crate","count":18}],"blockers":[{"kind":"crate","cells":[[0,0],[1,0],[2,0],[3,0],[4,0],[5,0],[6,0],[7,0],[8,0],[0,4],[1,4],[2,4],[3,4],[4,4],[5,4],[6,4],[7,4],[8,4]],"layers":2}],"items":[{"kind":"acorn","cells":[[0,3]],"layers":1}],"exits":[3]},
  // слот 24 · stone ×3 — полосы · свечи ×3 — фитиль 22/18/13
  // приёмка: победа 63%, бюджет 70%, ★2
  {"id":129,"chapter":4,"name":"Зубастая пасть","rows":9,"cols":7,"moves":37,"kinds":["apple","mirror","key","potion","wand","rose"],"objectives":[{"type":"collect","kind":"rose","count":40},{"type":"score","target":32800}],"blockers":[{"kind":"stone","cells":[[1,0],[1,6],[5,0]]},{"kind":"candle","cells":[[1,3]],"layers":1,"timer":22},{"kind":"candle","cells":[[6,2]],"layers":1,"timer":18},{"kind":"candle","cells":[[3,0]],"layers":1,"timer":13}]},
  // слот 25 · доставка acorn шахта 3 · slime ×18·2 сл. — ромб без сердцевины · свечи ×3 — фитиль 23/18/13
  // приёмка: победа 63%, бюджет 53%, ★3, свеча сожгла 2 забегов из замера
  {"id":130,"chapter":4,"name":"Серая глина","rows":9,"cols":7,"moves":38,"kinds":["apple","mirror","key","potion","wand","rose"],"objectives":[{"type":"item","kind":"acorn","count":1},{"type":"blocker","kind":"slime","count":33},{"type":"collect","kind":"potion","count":46}],"blockers":[{"kind":"slime","cells":[[1,3],[2,2],[2,3],[2,4],[3,1],[3,2],[3,4],[3,5],[4,0],[4,1],[4,5],[4,6],[5,1],[5,2],[5,4],[5,5],[6,2],[6,3]],"layers":2},{"kind":"candle","cells":[[0,6]],"layers":1,"timer":23},{"kind":"candle","cells":[[2,6]],"layers":1,"timer":18},{"kind":"candle","cells":[[6,6]],"layers":1,"timer":13}],"items":[{"kind":"acorn","cells":[[0,3]],"layers":1}],"exits":[3],"slime":{"perMove":3}},
  // слот 26 · slime ×20·2 сл. — ромб без сердцевины · свечи ×3 — фитиль 23/19/14
  // приёмка: победа 38%, бюджет 67%, ★2
  {"id":131,"chapter":4,"name":"Провал","rows":9,"cols":7,"moves":39,"kinds":["apple","mirror","key","potion","wand","rose"],"objectives":[{"type":"blocker","kind":"slime","count":36},{"type":"collect","kind":"apple","count":50},{"type":"score","target":43500}],"blockers":[{"kind":"slime","cells":[[1,3],[2,2],[2,3],[2,4],[3,1],[3,2],[3,4],[3,5],[4,0],[4,1],[4,5],[4,6],[5,1],[5,2],[5,4],[5,5],[6,2],[6,3],[6,4],[7,3]],"layers":2},{"kind":"candle","cells":[[6,0]],"layers":1,"timer":23},{"kind":"candle","cells":[[1,1]],"layers":1,"timer":19},{"kind":"candle","cells":[[3,3]],"layers":1,"timer":14}],"slime":{"perMove":3}},
  // слот 27 · crate ×19·2 сл. — россыпь · chains ×6 — ромб · свечи ×3 — фитиль 23/18/13
  // приёмка: победа 25%, бюджет 47%, ★3, свеча сожгла 6 забегов из замера
  {"id":132,"chapter":4,"name":"Угольная копь","rows":9,"cols":7,"moves":38,"kinds":["apple","mirror","key","potion","wand","rose"],"objectives":[{"type":"blocker","kind":"crate","count":11},{"type":"blocker","kind":"chains","count":5}],"blockers":[{"kind":"crate","cells":[[2,5],[0,2],[4,3],[2,0],[3,2],[1,1],[6,1],[7,0],[6,3],[4,6],[5,5],[0,5],[2,3],[1,0],[4,2],[8,2],[8,5],[8,4],[2,4]],"layers":2},{"kind":"chains","cells":[[1,3],[2,2],[3,1],[3,3],[3,4],[3,5]]},{"kind":"candle","cells":[[3,6]],"layers":1,"timer":23},{"kind":"candle","cells":[[8,1]],"layers":1,"timer":18},{"kind":"candle","cells":[[3,0]],"layers":1,"timer":13}]},
  // слот 28 · доставка acorn шахта 2 · lock ×13·2 сл. — ромб · ice ×3·2 сл. — плашка · свечи ×3 — фитиль 23/19/14
  // приёмка: победа 25%, бюджет 72%, ★2, свеча сожгла 5 забегов из замера
  {"id":133,"chapter":4,"name":"Пещера эха","rows":9,"cols":7,"moves":39,"kinds":["apple","mirror","key","potion","wand","rose"],"objectives":[{"type":"item","kind":"acorn","count":1},{"type":"blocker","kind":"lock","count":6},{"type":"blocker","kind":"ice","count":2}],"blockers":[{"kind":"lock","cells":[[1,3],[2,2],[2,3],[2,4],[3,1],[3,2],[3,3],[3,4],[3,5],[4,0],[4,1],[4,2],[4,3]],"layers":2},{"kind":"ice","cells":[[2,0],[2,1]],"layers":2},{"kind":"candle","cells":[[5,6]],"layers":1,"timer":23},{"kind":"candle","cells":[[1,4]],"layers":1,"timer":19},{"kind":"candle","cells":[[0,6]],"layers":1,"timer":14}],"items":[{"kind":"acorn","cells":[[0,2]],"layers":1}],"exits":[2]},
  // слот 29 · chains ×6 — россыпь · slime ×17·2 сл. — ромб без сердцевины · свечи ×3 — фитиль 24/19/14
  // приёмка: победа 75%, бюджет 73%, ★2
  {"id":134,"chapter":4,"name":"Раскалённый замок","rows":9,"cols":7,"moves":40,"kinds":["apple","mirror","key","potion","wand","rose"],"objectives":[{"type":"blocker","kind":"slime","count":31},{"type":"blocker","kind":"chains","count":5},{"type":"collect","kind":"wand","count":51}],"blockers":[{"kind":"chains","cells":[[5,5],[0,3],[4,3],[0,2],[2,2],[6,4]]},{"kind":"slime","cells":[[1,3],[2,3],[2,4],[3,1],[3,2],[3,4],[3,5],[4,0],[4,1],[4,5],[4,6],[5,1],[5,2],[5,4],[6,2],[6,3],[7,3]],"layers":2},{"kind":"candle","cells":[[2,6]],"layers":1,"timer":24},{"kind":"candle","cells":[[5,6]],"layers":1,"timer":19},{"kind":"candle","cells":[[6,0]],"layers":1,"timer":14}],"slime":{"perMove":3}},
  // слот 30 · slime ×18·2 сл. — ромб · lock ×10·2 сл. — боковины
  // приёмка: победа 75%, бюджет 55%, ★3
  {"id":135,"chapter":4,"name":"Жерло","rows":9,"cols":7,"moves":38,"kinds":["apple","mirror","key","potion","wand","rose"],"objectives":[{"type":"blocker","kind":"slime","count":33},{"type":"blocker","kind":"lock","count":5},{"type":"collect","kind":"key","count":47}],"blockers":[{"kind":"slime","cells":[[1,3],[2,2],[2,3],[2,4],[3,1],[3,2],[3,3],[3,4],[3,5],[4,0],[4,1],[4,2],[4,3],[4,4],[4,5],[4,6],[5,1],[5,2]],"layers":2},{"kind":"lock","cells":[[0,0],[1,0],[2,0],[3,0],[5,0],[6,0],[7,0],[8,0],[0,6],[1,6]],"layers":2}],"slime":{"perMove":3}},
  // ── глава 5 ──
  // слот 16 · доставка acorn шахта 1 · slime ×12·2 сл. — плашка · свечи ×2 — фитиль 26/16
  // приёмка: победа 13%, бюджет 87%, ★1
  {"id":136,"chapter":5,"name":"Первая башня","rows":9,"cols":7,"moves":38,"kinds":["apple","crown","mirror","key","potion","wand","rose"],"objectives":[{"type":"item","kind":"acorn","count":1},{"type":"blocker","kind":"slime","count":18},{"type":"collect","kind":"rose","count":42}],"blockers":[{"kind":"slime","cells":[[2,1],[2,2],[2,3],[2,4],[3,1],[3,2],[3,3],[3,4],[4,1],[4,2],[4,3],[4,4]],"layers":2},{"kind":"candle","cells":[[1,4]],"layers":1,"timer":26},{"kind":"candle","cells":[[6,4]],"layers":1,"timer":16}],"items":[{"kind":"acorn","cells":[[0,1]],"layers":1}],"exits":[1],"slime":{"perMove":3}},
  // слот 17 · доставка acorn шахта 2 · доставка egg шахта 5 · ice ×17·2 сл. — рамка · slime ×4·2 сл. — боковины · свечи ×2 — фитиль 27/16
  // приёмка: победа 63%, бюджет 56%, ★3
  {"id":137,"chapter":5,"name":"Тени на стене","rows":9,"cols":7,"moves":39,"kinds":["apple","crown","mirror","key","potion","wand","rose"],"objectives":[{"type":"item","kind":"acorn","count":1},{"type":"item","kind":"egg","count":1},{"type":"blocker","kind":"ice","count":10}],"blockers":[{"kind":"ice","cells":[[0,1],[0,3],[0,4],[0,6],[1,0],[1,6],[2,0],[2,6],[3,0],[3,6],[4,0],[4,6],[5,0],[5,6],[6,0],[6,6]],"layers":2},{"kind":"candle","cells":[[8,3]],"layers":1,"timer":27},{"kind":"candle","cells":[[2,4]],"layers":1,"timer":16}],"items":[{"kind":"acorn","cells":[[0,2]],"layers":1},{"kind":"egg","cells":[[0,5]],"layers":1}],"exits":[2,5],"slime":{"perMove":3}},
  // слот 18 · доставка acorn шахта 1 · crate ×4·2 сл. — углы · свечи ×2 — фитиль 28/17
  // приёмка: победа 50%, бюджет 56%, ★3, свеча сожгла 1 забегов из замера
  {"id":138,"chapter":5,"name":"Костяная лестница","rows":9,"cols":7,"moves":41,"kinds":["apple","crown","mirror","key","potion","wand","rose"],"objectives":[{"type":"item","kind":"acorn","count":1},{"type":"blocker","kind":"crate","count":2},{"type":"collect","kind":"wand","count":35}],"blockers":[{"kind":"crate","cells":[[0,0],[0,6],[8,0],[8,6]],"layers":2},{"kind":"candle","cells":[[1,4]],"layers":1,"timer":28},{"kind":"candle","cells":[[4,0]],"layers":1,"timer":17}],"items":[{"kind":"acorn","cells":[[0,1]],"layers":1}],"exits":[1]},
  // слот 19 · доставка acorn шахта 3 · ice ×18·2 сл. — боковины · свечи ×2 — фитиль 27/17
  // приёмка: победа 13%, бюджет 90%, ★1
  {"id":139,"chapter":5,"name":"Колдовской чулан","rows":9,"cols":7,"moves":40,"kinds":["apple","crown","mirror","key","potion","wand","rose"],"objectives":[{"type":"item","kind":"acorn","count":1},{"type":"blocker","kind":"ice","count":8},{"type":"collect","kind":"apple","count":52}],"blockers":[{"kind":"ice","cells":[[0,0],[1,0],[2,0],[3,0],[4,0],[5,0],[6,0],[7,0],[8,0],[0,6],[1,6],[2,6],[3,6],[4,6],[5,6],[6,6],[7,6],[8,6]],"layers":2},{"kind":"candle","cells":[[5,2]],"layers":1,"timer":27},{"kind":"candle","cells":[[6,4]],"layers":1,"timer":17}],"items":[{"kind":"acorn","cells":[[0,3]],"layers":1}],"exits":[3]},
  // слот 20 · доставка acorn шахта 5 · slime ×18·2 сл. — шахматка · chains ×5·2 сл. — ромб · свечи ×2 — фитиль 27/17
  // приёмка: победа 63%, бюджет 48%, ★3
  {"id":140,"chapter":5,"name":"Вороний двор","rows":9,"cols":7,"moves":40,"kinds":["apple","crown","mirror","key","potion","wand","rose"],"objectives":[{"type":"item","kind":"acorn","count":1},{"type":"blocker","kind":"slime","count":35}],"blockers":[{"kind":"slime","cells":[[0,0],[0,2],[0,4],[0,6],[1,1],[1,3],[1,5],[2,0],[2,2],[2,4],[2,6],[3,1],[3,3],[3,5],[4,0],[4,2],[4,4],[4,6]],"layers":2},{"kind":"candle","cells":[[6,6]],"layers":1,"timer":27},{"kind":"candle","cells":[[7,3]],"layers":1,"timer":17}],"items":[{"kind":"acorn","cells":[[0,5]],"layers":1}],"exits":[5],"slime":{"perMove":3}},
  // слот 21 · chains ×5·2 сл. — ромб без сердцевины · crate ×17·2 сл. — полосы · свечи ×2 — фитиль 27/17
  // приёмка: победа 13%, бюджет 65%, ★3, свеча сожгла 5 забегов из замера
  {"id":141,"chapter":5,"name":"Стена без двери","rows":9,"cols":7,"moves":40,"kinds":["apple","crown","mirror","key","potion","wand","rose"],"objectives":[{"type":"blocker","kind":"crate","count":7},{"type":"blocker","kind":"chains","count":2}],"blockers":[{"kind":"chains","cells":[[1,3],[2,2],[2,3],[2,4],[3,1]],"layers":2},{"kind":"crate","cells":[[0,0],[0,1],[0,2],[0,3],[0,4],[0,5],[0,6],[6,0],[6,1],[6,2],[6,3],[6,4],[6,5],[6,6],[2,0],[2,1],[2,5]],"layers":2},{"kind":"candle","cells":[[2,6]],"layers":1,"timer":27},{"kind":"candle","cells":[[1,2]],"layers":1,"timer":17}]},
  // слот 22 · доставка acorn шахта 5 · slime ×12·2 сл. — плашка · ice ×16·2 сл. — шахматка
  // приёмка: победа 38%, бюджет 65%, ★3
  {"id":142,"chapter":5,"name":"Зачарованный колодец","rows":9,"cols":7,"moves":40,"kinds":["apple","crown","mirror","key","potion","wand","rose"],"objectives":[{"type":"item","kind":"acorn","count":1},{"type":"blocker","kind":"ice","count":7},{"type":"blocker","kind":"slime","count":23}],"blockers":[{"kind":"slime","cells":[[3,1],[3,2],[3,3],[3,4],[4,1],[4,2],[4,3],[4,4],[5,1],[5,2],[5,3],[5,4]],"layers":2},{"kind":"ice","cells":[[0,0],[0,2],[0,4],[0,6],[1,1],[1,3],[1,5],[2,0],[2,2],[2,4],[2,6],[3,5],[4,0],[4,6],[5,5],[6,0]],"layers":2}],"items":[{"kind":"acorn","cells":[[0,5]],"layers":1}],"exits":[5],"slime":{"perMove":3}},
  // слот 23 · доставка acorn шахта 1 · chains ×5·2 сл. — полосы · crate ×16·2 сл. — шахматка · свечи ×3 — фитиль 27/22/17
  // приёмка: победа 25%, бюджет 98%, ★1, свеча сожгла 1 забегов из замера
  {"id":143,"chapter":5,"name":"Горгулья у карниза","rows":9,"cols":7,"moves":40,"kinds":["apple","crown","mirror","key","potion","wand","rose"],"objectives":[{"type":"item","kind":"acorn","count":1},{"type":"blocker","kind":"crate","count":7},{"type":"blocker","kind":"chains","count":2}],"blockers":[{"kind":"chains","cells":[[2,0],[2,2],[2,3],[2,4],[2,5]],"layers":2},{"kind":"crate","cells":[[0,0],[0,2],[0,4],[0,6],[1,3],[1,5],[2,6],[3,3],[3,5],[4,0],[4,2],[4,4],[4,6],[5,3],[5,5],[6,0]],"layers":2},{"kind":"candle","cells":[[8,6]],"layers":1,"timer":27},{"kind":"candle","cells":[[8,2]],"layers":1,"timer":22},{"kind":"candle","cells":[[5,6]],"layers":1,"timer":17}],"items":[{"kind":"acorn","cells":[[0,1]],"layers":1}],"exits":[1]},
  // слот 24 · доставка acorn шахта 5 · slime ×23·2 сл. — ромб · свечи ×3 — фитиль 29/23/18
  // приёмка: победа 50%, бюджет 50%, ★3
  {"id":144,"chapter":5,"name":"Трон из льда","rows":9,"cols":7,"moves":42,"kinds":["apple","crown","mirror","key","potion","wand","rose"],"objectives":[{"type":"item","kind":"acorn","count":1},{"type":"blocker","kind":"slime","count":45}],"blockers":[{"kind":"slime","cells":[[1,3],[2,2],[2,3],[2,4],[3,1],[3,2],[3,3],[3,4],[3,5],[4,0],[4,1],[4,2],[4,3],[4,4],[4,5],[4,6],[5,1],[5,2],[5,3],[5,4],[5,5],[6,2],[6,3]],"layers":2},{"kind":"candle","cells":[[8,0]],"layers":1,"timer":29},{"kind":"candle","cells":[[6,0]],"layers":1,"timer":23},{"kind":"candle","cells":[[0,1]],"layers":1,"timer":18}],"items":[{"kind":"acorn","cells":[[0,5]],"layers":1}],"exits":[5],"slime":{"perMove":3}},
  // слот 25 · slime ×21·2 сл. — россыпь · bubble ×7 — плашка
  // приёмка: победа 50%, бюджет 85%, ★1
  {"id":145,"chapter":5,"name":"Кощеева игла","rows":9,"cols":7,"moves":40,"kinds":["apple","crown","mirror","key","potion","wand","rose"],"objectives":[{"type":"blocker","kind":"slime","count":85},{"type":"blocker","kind":"bubble","count":2}],"blockers":[{"kind":"slime","cells":[[4,2],[2,1],[1,4],[8,3],[2,0],[1,5],[3,0],[2,6],[5,2],[7,5],[4,3],[8,6],[7,3],[3,5],[1,2],[2,4],[6,3],[7,2],[0,1],[0,3],[0,0]],"layers":2},{"kind":"bubble","cells":[[3,2],[3,3],[4,5],[5,4]]}],"slime":{"perMove":3}},
  // слот 26 · доставка acorn шахта 5 · доставка egg шахта 2 · lock ×12·2 сл. — плашка · bubble ×12 — шахматка · свечи ×3 — фитиль 29/24/18
  // приёмка: победа 13%, бюджет 47%, ★3, свеча сожгла 3 забегов из замера
  {"id":146,"chapter":5,"name":"Последний свет","rows":9,"cols":7,"moves":43,"kinds":["apple","crown","mirror","key","potion","wand","rose"],"objectives":[{"type":"item","kind":"acorn","count":1},{"type":"item","kind":"egg","count":1},{"type":"blocker","kind":"lock","count":5}],"blockers":[{"kind":"lock","cells":[[2,1],[2,2],[2,3],[2,4],[3,1],[3,2],[3,3],[3,4],[4,1],[4,2],[4,3],[4,4]],"layers":2},{"kind":"candle","cells":[[8,1]],"layers":1,"timer":29},{"kind":"candle","cells":[[6,0]],"layers":1,"timer":24},{"kind":"candle","cells":[[8,3]],"layers":1,"timer":18}],"items":[{"kind":"acorn","cells":[[0,5]],"layers":1},{"kind":"egg","cells":[[0,2]],"layers":1}],"exits":[5,2]},
  // слот 27 · bubble ×16 — ромб · lock ×12·2 сл. — боковины
  // приёмка: победа 13%, бюджет 95%, ★1
  {"id":147,"chapter":5,"name":"Хрустальный зал","rows":9,"cols":7,"moves":43,"kinds":["apple","crown","mirror","key","potion","wand","rose"],"objectives":[{"type":"blocker","kind":"lock","count":5},{"type":"blocker","kind":"bubble","count":8},{"type":"collect","kind":"rose","count":61}],"blockers":[{"kind":"bubble","cells":[[1,3],[2,2],[2,4],[3,1],[3,5],[4,1],[4,2],[4,3],[4,4],[4,5],[4,6]]},{"kind":"lock","cells":[[0,0],[1,0],[2,0],[3,0],[5,0],[6,0],[7,0],[8,0],[0,6],[1,6],[2,6],[3,6]],"layers":2}]},
  // слот 28 · доставка acorn шахта 4 · доставка egg шахта 5 · ice ×24·2 сл. — рамка · свечи ×3 — фитиль 28/23/17
  // приёмка: победа 38%, бюджет 59%, ★3, свеча сожгла 1 забегов из замера
  {"id":148,"chapter":5,"name":"Тьма под сводами","rows":9,"cols":7,"moves":41,"kinds":["apple","crown","mirror","key","potion","wand","rose"],"objectives":[{"type":"item","kind":"acorn","count":1},{"type":"item","kind":"egg","count":1},{"type":"blocker","kind":"ice","count":8}],"blockers":[{"kind":"ice","cells":[[0,1],[0,2],[0,3],[0,6],[1,0],[1,6],[2,0],[2,6],[3,0],[3,6],[4,0],[4,6],[5,0],[5,6],[6,0],[6,6],[7,0],[7,6],[8,1],[8,3],[8,4]],"layers":2},{"kind":"candle","cells":[[5,3]],"layers":1,"timer":28},{"kind":"candle","cells":[[7,2]],"layers":1,"timer":23},{"kind":"candle","cells":[[3,2]],"layers":1,"timer":17}],"items":[{"kind":"acorn","cells":[[0,4]],"layers":1},{"kind":"egg","cells":[[0,5]],"layers":1}],"exits":[4,5]},
  // слот 29 · chains ×7·2 сл. — ромб · slime ×14·2 сл. — ромб без сердцевины · свечи ×3 — фитиль 29/24/18
  // приёмка: победа 25%, бюджет 53%, ★3, свеча сожгла 4 забегов из замера
  {"id":149,"chapter":5,"name":"Привратник","rows":9,"cols":7,"moves":43,"kinds":["apple","crown","mirror","key","potion","wand","rose"],"objectives":[{"type":"blocker","kind":"slime","count":34},{"type":"blocker","kind":"chains","count":4}],"blockers":[{"kind":"chains","cells":[[1,3],[2,2],[2,3],[2,4],[3,1],[3,2],[3,3]],"layers":2},{"kind":"slime","cells":[[3,4],[3,5],[4,0],[4,1],[4,5],[4,6],[5,1],[5,2],[5,4],[5,5],[6,2],[6,3],[6,4],[7,3]],"layers":2},{"kind":"candle","cells":[[2,0]],"layers":1,"timer":29},{"kind":"candle","cells":[[1,5]],"layers":1,"timer":24},{"kind":"candle","cells":[[6,5]],"layers":1,"timer":18}],"slime":{"perMove":3}},
  // слот 30 · доставка acorn шахта 4 · bubble ×4 — углы · slime ×23·2 сл. — полосы · свечи ×1 — фитиль 29
  // приёмка: победа 63%, бюджет 60%, ★3
  {"id":150,"chapter":5,"name":"Сердце замка","rows":9,"cols":7,"moves":43,"kinds":["apple","crown","mirror","key","potion","wand","rose"],"objectives":[{"type":"item","kind":"acorn","count":1},{"type":"blocker","kind":"slime","count":66},{"type":"blocker","kind":"bubble","count":2}],"blockers":[{"kind":"bubble","cells":[[0,0],[0,6],[8,0],[8,6]]},{"kind":"slime","cells":[[0,1],[0,2],[0,3],[0,5],[4,0],[4,1],[4,2],[4,3],[4,4],[4,5],[4,6],[7,0],[7,1],[7,2],[7,3],[7,4],[7,5],[7,6],[6,0],[6,1],[6,2],[6,3],[6,4]],"layers":2},{"kind":"candle","cells":[[6,6]],"layers":1,"timer":29}],"items":[{"kind":"acorn","cells":[[0,4]],"layers":1}],"exits":[4],"slime":{"perMove":3}},
];
