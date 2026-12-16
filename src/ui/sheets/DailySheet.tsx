import { CHECKIN_CATCHUP, checkInTable } from "../../meta/events";
import { checkInToday, dayIndex } from "../../meta/save";
import { QUEST_CHEST } from "../../meta/quests";
import { useMeta } from "../../meta/useMeta";
import { Icon, ObjectiveIcon } from "../Sprite";
import { Sheet } from "../Sheet";

/**
 * Ежедневка жанра: три задания из реального геймплея + недельный календарь
 * входов. Пропущенный слот догоняется монетами, а не сгорает — за это
 * Royal Match хвалят, за это же держат серию.
 */
export function DailySheet({ onClose }: { onClose: () => void }) {
  const { state, dispatch } = useMeta();
  const table = checkInTable();
  const today = checkInToday();
  const doneCount = state.quests.filter((q) => q.claimed).length;
  const chestOpen = state.quests.length > 0 && doneCount === state.quests.length;
  const chestTaken = state.questChestDay === dayIndex();

  const takeCheckIn = (day: number, cost: number): void => {
    const r = table[day - 1];
    dispatch({ t: "claimCheckIn", day, coins: r.coins, gems: r.gems, booster: r.booster, count: r.count, cost });
  };

  return (
    <Sheet title="Дельце на сегодня" tone="candy" wide onClose={onClose}>
      <p className="mb-3 text-[14px] opacity-80">Три задания на день: прогресс идёт с любого забега, даже проигранного.</p>

      <div className="mb-3 flex flex-col gap-2">
        {state.quests.map((q) => (
          <div
            key={q.id}
            className={`grid min-w-0 grid-cols-[38px_minmax(0,1fr)] items-center gap-2 rounded-[20px] border-2 p-2 ${
              q.claimed ? "border-mint/60 bg-mint/15" : q.done ? "border-gold/70 bg-gold/10 hot-ring" : "b-line soft"
            }`}
          >
            <ObjectiveIcon texture={q.texture} px={38} />
            <div className="min-w-0">
              <div className="text-[13px] font-black leading-tight [overflow-wrap:anywhere]">{q.label}</div>
              <div className="mt-1 flex min-w-0 flex-wrap items-center gap-2">
                <div className="bar h-2 min-w-0 flex-[1_1_80px]">
                  <i style={{ width: `${Math.min(100, (q.progress / q.target) * 100)}%` }} />
                </div>
                <span className="min-w-0 max-w-full text-[11px] font-black opacity-75 [overflow-wrap:anywhere]">
                  {Math.min(q.progress, q.target)}/{q.target}
                </span>
              </div>
            </div>
            <div className="col-span-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <span className="flex items-center gap-1 text-[11px] font-black text-gold-2">
                <Icon kind="coin" px={18} />
                {q.coins}
              </span>
              <span className="flex items-center gap-1 text-[11px] font-black opacity-80">
                <Icon kind="star" px={16} />
                {q.xp} опы
              </span>
              {q.gems > 0 && (
                <span className="flex items-center gap-1 text-[11px] font-black text-sky">
                  <Icon kind="gem" px={16} />
                  {q.gems}
                </span>
              )}
              {q.claimed ? (
                <span className="ml-auto max-w-full text-[12px] font-black text-mint">Забрано ✓</span>
              ) : q.done ? (
                <button className="btn btn-gold btn-ready ml-auto min-w-0 max-w-full shrink-0 whitespace-normal px-3! py-1! text-[12px]!" onClick={() => dispatch({ t: "claimQuest", id: q.id })}>
                  Взять
                </button>
              ) : null}
            </div>
          </div>
        ))}
      </div>

      <div
        className={`mb-4 flex min-w-0 flex-wrap items-center gap-3 rounded-[20px] border-2 p-3 ${
          chestTaken ? "border-mint/60 bg-mint/15" : chestOpen ? "border-gold/70 bg-gold/10 hot-ring" : "b-line soft"
        }`}
      >
        <Icon kind="chest" px={44} className="shrink-0" />
        <div className="min-w-0 flex-[1_1_140px] [overflow-wrap:anywhere]">
          <div className="text-[14px] font-black">{QUEST_CHEST.label}</div>
          <div className="text-[12px] opacity-75">
            За все три задания · {QUEST_CHEST.coins} монет + {QUEST_CHEST.gems}◆ + {QUEST_CHEST.xp} опы
          </div>
        </div>
        {chestTaken ? (
          <span className="ml-auto max-w-full shrink-0 text-[12px] font-black text-mint">Открыт</span>
        ) : (
          <button className="btn btn-gold ml-auto min-w-0 max-w-full shrink-0 whitespace-normal px-3! py-2! text-[13px]!" disabled={!chestOpen} onClick={() => dispatch({ t: "claimQuestChest" })}>
            {chestOpen ? "Открыть" : `${doneCount}/3`}
          </button>
        )}
      </div>

      <div className="mb-1 text-[13px] font-black uppercase tracking-wide opacity-70">Календарь входов</div>
      <p className="mb-2 text-[12px] opacity-70">Сегодняшний день — бесплатно. Пропущенный можно догнать за {CHECKIN_CATCHUP} монет, серия не сгорает.</p>
      <div className="no-scroll mb-2 flex min-w-0 max-w-full gap-2 overflow-x-auto pb-1">
        {table.map((r) => {
          const taken = state.checkInDone.includes(r.day);
          const isToday = r.day === today;
          const past = r.day < today;
          return (
            <div
              key={r.day}
              className={`flex w-[78px] shrink-0 flex-col items-center gap-1 rounded-[18px] border-2 p-2 ${
                taken ? "border-mint/60 bg-mint/15" : isToday ? "border-gold/70 soft hot-ring" : past ? "border-candy/40 soft" : "b-line soft opacity-60"
              }`}
            >
              <span className="text-[10px] font-black uppercase opacity-70">{isToday ? "Сегодня" : `День ${r.day}`}</span>
              {r.coins > 0 && (
                <span className="flex items-center gap-1 text-[11px] font-black text-gold-2">
                  <Icon kind="coin" px={18} />
                  {r.coins}
                </span>
              )}
              {r.gems > 0 && (
                <span className="flex items-center gap-1 text-[11px] font-black text-sky">
                  <Icon kind="gem" px={16} />
                  {r.gems}
                </span>
              )}
              {r.booster && (
                <span className="flex items-center gap-0.5">
                  <Icon kind={r.booster} px={24} />
                  <span className="text-[10px] font-black">×{r.count}</span>
                </span>
              )}
              {taken ? (
                <span className="text-[12px] font-black text-mint">✓</span>
              ) : isToday ? (
                <button className="btn btn-gold w-full px-1 py-1 text-[11px]" onClick={() => takeCheckIn(r.day, 0)}>
                  Забрать
                </button>
              ) : past ? (
                <button
                  className="btn btn-candy w-full px-1 py-1 text-[11px]"
                  disabled={state.coins < CHECKIN_CATCHUP}
                  onClick={() => takeCheckIn(r.day, CHECKIN_CATCHUP)}
                >
                  Догнать · {CHECKIN_CATCHUP}
                </button>
              ) : (
                <Icon kind="lock" px={18} className="opacity-50" />
              )}
            </div>
          );
        })}
      </div>
      <div className="text-center text-[11px] opacity-55">Задания обновляются после полуночи.</div>
    </Sheet>
  );
}
