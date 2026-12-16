import { useState } from "react";
import { useMeta } from "../../meta/useMeta";
import { TEAM_STEPS, teamMates, teamName, teamTotal } from "../../meta/team";
import { dayIndex } from "../../meta/save";
import { inviteAll } from "../../platform/vk";
import { Icon } from "../Sprite";
import { Sheet } from "../Sheet";

/**
 * Недельная «Дружина»: общий зачёт недели (наши очки + вклад сказочных
 * соседей) открывает ступени наград. Соседи — не живые игроки: мост VK не
 * отдаёт чужие очки, так что состав детерминирован от недели, а позвать
 * реальных друзей можно в нативное окно приглашений.
 */
export function TeamSheet({ onClose }: { onClose: () => void }) {
  const { state, dispatch } = useMeta();
  const [note, setNote] = useState<string | null>(null);
  const mates = teamMates(state.weekScore, state.teamWeek);
  const total = teamTotal(state.weekScore, state.teamWeek);
  const board = [{ key: "me", name: "Вы", score: state.weekScore }, ...mates].sort((a, b) => b.score - a.score);
  const top = TEAM_STEPS[TEAM_STEPS.length - 1];
  const pct = Math.min(100, Math.round((total / top.at) * 100));
  const left = 7 - (dayIndex() % 7);

  return (
    <Sheet title="Дружина" tone="mint" wide onClose={onClose}>
      <p className="mb-2 text-[14px] font-black">{teamName(state.teamWeek)} · до конца недели {left === 7 ? "ровно неделя" : `${left} дн.`}</p>
      <div className="mb-1 h-3 overflow-hidden rounded-full bg-ink/10">
        <div className="h-full rounded-full bg-mint transition-[width] duration-500" style={{ width: `${pct}%` }} />
      </div>
      <p className="mb-3 text-[12px] opacity-70">
        <Icon kind="medal" px={16} /> Очко недели: {total.toLocaleString("ru-RU")} (ваши {state.weekScore.toLocaleString("ru-RU")} + соседи)
      </p>

      <div className="card mb-3 p-3">
        <h3 className="mb-2 text-[15px] font-black">Ступени награды</h3>
        <ul className="space-y-1.5">
          {TEAM_STEPS.map((s, i) => {
            const done = state.teamClaimed.includes(i);
            const ready = !done && total >= s.at;
            return (
              <li key={s.at} className="grid min-w-0 grid-cols-[min-content_minmax(0,1fr)_auto] items-center gap-2">
                <span className="text-[12px] font-black opacity-70">{(s.at / 1000).toLocaleString("ru-RU")}k</span>
                <span className="flex min-w-0 items-center gap-1.5 text-[13px] font-black">
                  <Icon kind={s.booster ? "star" : s.gems ? "gem" : "coin"} px={20} />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{s.label}</span>
                </span>
                {done ? (
                  <span className="shrink-0 text-[13px] font-black text-mint">✓</span>
                ) : (
                  <button
                    className={`btn ${ready ? "btn-gold" : "btn-ghost"} shrink-0 px-2.5! py-1! text-[12px]!`}
                    disabled={!ready}
                    onClick={() => dispatch({ t: "claimTeam", step: i })}
                  >
                    Забрать
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <div className="card p-3">
        <h3 className="mb-2 text-[15px] font-black">Состав</h3>
        <ul className="space-y-1">
          {board.map((m, i) => (
            <li key={m.key} className={`flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-2xl px-2 py-1 ${m.key === "me" ? "hot-ring bg-gold/15 font-black" : ""}`}>
              <span className="w-5 shrink-0 text-center text-[13px] font-black">{i + 1}</span>
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-white/70 bg-ink/10 text-[13px] font-black">
                {m.name.slice(0, 1)}
              </span>
              <span className="min-w-0 flex-[1_1_64px] truncate text-[13px]">{m.name}</span>
              <span className="ml-auto min-w-0 max-w-full shrink-0 text-right text-[13px] font-black text-gold-2 [overflow-wrap:anywhere]">{m.score.toLocaleString("ru-RU")}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-[11px] opacity-60">Соседи приходят со страниц сказки и прибавляют каждый день — состав недели постоянен.</p>
        <button
          className="btn btn-mint mt-2 w-full"
          onClick={() => {
            void inviteAll().then((ok) => {
              if (!ok) setNote("Окно приглашений открывается только внутри VK.");
            });
          }}
        >
          Позвать друзей
        </button>
        {note && <p className="inset mt-3 rounded-2xl px-3 py-2 text-[12px] font-bold">{note}</p>}
      </div>
    </Sheet>
  );
}
