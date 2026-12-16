import { EVENT_NAME, eventEndsAt, eventId, eventRivalScores, eventSteps } from "../../meta/events";
import { useMeta } from "../../meta/useMeta";
import { Icon } from "../Sprite";
import { Sheet } from "../Sheet";

function timeLeft(): string {
  const ms = Math.max(0, eventEndsAt() - Date.now());
  const d = Math.floor(ms / 86_400_000);
  const h = Math.floor((ms % 86_400_000) / 3_600_000);
  return d > 0 ? `${d} дн ${h} ч` : `${h} ч`;
}

/** Ивент-лестница: очки за победы, награды по порогам и таблица соперников. */
export function EventSheet({ onClose }: { onClose: () => void }) {
  const { state, dispatch } = useMeta();
  const steps = eventSteps();
  const id = eventId();
  const points = state.eventId === id ? state.eventPoints : 0;
  const top = steps[steps.length - 1].points;
  const rivals = eventRivalScores().sort((a, b) => b.score - a.score);
  const board = [...rivals, { name: "Вы", score: points }].sort((a, b) => b.score - a.score);

  return (
    <Sheet title={EVENT_NAME} tone="mint" wide onClose={onClose}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="chip">
          <Icon kind="bolt" px={20} /> до конца: {timeLeft()}
        </span>
        <span className="chip">
          <Icon kind="trophy" px={20} /> {points} / {top}
        </span>
      </div>
      <div className="bar mb-4">
        <i style={{ width: `${Math.min(100, (points / top) * 100)}%` }} />
      </div>

      <div className="no-scroll mb-4 flex gap-2 overflow-x-auto">
        {steps.map((step) => {
          const taken = state.eventId === id && state.eventClaimed.includes(step.step);
          const ready = points >= step.points;
          return (
            <button
              key={step.step}
              className={`w-[124px] shrink-0 rounded-[20px] border-2 p-2 text-center ${
                taken ? "border-mint/60 opacity-60" : ready ? "hot-ring" : "b-line"
              }`}
              disabled={!ready || taken}
              onClick={() =>
                dispatch({ t: "claimEvent", step: step.step, coins: step.coins, gems: step.gems, booster: step.booster, eventId: id })
              }
            >
              <div className="text-[12px] font-black opacity-70">{step.points} очков</div>
              <div className="my-1 grid place-items-center">
                <Icon kind={step.booster ?? "chest"} px={34} />
              </div>
              <div className="text-[12px] font-black text-gold-2">+{step.coins}</div>
              <div className="text-[11px] text-sky">{step.gems} ◆</div>
              <div className="mt-1 text-[11px] opacity-70">{taken ? "забрано" : ready ? "забрать" : "закрыто"}</div>
            </button>
          );
        })}
      </div>

      <div className="card p-3">
        <h3 className="mb-2 text-[15px] font-black">Соперники</h3>
        <ol className="space-y-1 text-[13px]">
          {board.slice(0, 7).map((row, i) => (
            <li key={`${row.name}-${i}`} className={`flex justify-between rounded-xl px-2 py-1 ${row.name === "Вы" ? "bg-gold/20 font-black" : ""}`}>
              <span>
                {i + 1}. {row.name}
              </span>
              <span>{row.score}</span>
            </li>
          ))}
        </ol>
      </div>
    </Sheet>
  );
}
