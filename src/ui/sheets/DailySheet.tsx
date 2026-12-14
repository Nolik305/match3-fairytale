import { dailyTable, nextStreak } from "../../meta/events";
import { STREAK_DAYS } from "../../meta/save";
import { useMeta } from "../../meta/useMeta";
import { Icon } from "../Sprite";
import { Sheet } from "../Sheet";

/** Календарь стрика: семь дней, на седьмой — щедрая награда, дальше цикл заново. */
export function DailySheet({ onClose }: { onClose: () => void }) {
  const { state, dispatch } = useMeta();
  const table = dailyTable();
  const claimedToday = !!state.dailyAt && new Date(state.dailyAt).toDateString() === new Date().toDateString();
  const day = Math.min(STREAK_DAYS, Math.max(1, claimedToday ? state.streak : nextStreak(state.streak, state.dailyAt)));
  const prize = table[day - 1];

  return (
    <Sheet title="Подарок сказочника" tone="candy" onClose={onClose}>
      <p className="mb-3 text-[14px] opacity-80">Заходи каждый день: на седьмой день — призовой набор.</p>
      <div className="mb-4 grid grid-cols-4 gap-2">
        {table.map((p) => {
          const isToday = p.day === day;
          const taken = p.day < day || (claimedToday && p.day === day);
          return (
            <div
              key={p.day}
              className={`flex flex-col items-center gap-1 rounded-[18px] border-2 p-2 ${
                taken ? "border-mint/60 bg-mint/15 opacity-60" : isToday ? "hot-ring" : "border-white/70 bg-white/60"
              }`}
            >
              <span className="text-[11px] font-black opacity-70">День {p.day}</span>
              <Icon kind="coin" px={26} />
              <span className="text-[12px] font-black text-gold-2">{p.coins}</span>
              {p.gems > 1 && (
                <>
                  <Icon kind="gem" px={22} />
                  <span className="text-[11px] font-black text-sky">{p.gems} ◆</span>
                </>
              )}
              {p.booster && (
                <>
                  <Icon kind={p.booster} px={24} />
                  <span className="text-[10px] opacity-80">бустер</span>
                </>
              )}
            </div>
          );
        })}
      </div>
      <button
        className="btn btn-gold btn-lg w-full btn-ready"
        disabled={claimedToday}
        onClick={() =>
          dispatch({
            t: "claimDaily",
            day,
            coins: prize.coins,
            gems: prize.gems,
            booster: prize.booster,
            streak: day >= STREAK_DAYS ? 1 : day + (claimedToday ? 0 : 1),
          })
        }
      >
        {claimedToday ? "Уже забрано" : `Забрать день ${day}`}
      </button>
    </Sheet>
  );
}
