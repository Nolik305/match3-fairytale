import { useEffect, useMemo, useState } from "react";
import { boardRank, hallRivals, mergeHall, type BoardRow } from "../meta/leaders";
import { useMeta } from "../meta/useMeta";
import { APP_LINK, getFriends, getSelf, inviteAll, inviteMate, showLeaderBoard, type VkMate } from "../platform/vk";
import { Icon } from "./Sprite";
import { Sheet } from "./Sheet";

type Tab = "hall" | "mates" | "vkbox";

const MEDALS = ["#f4c430", "#c9d1d9", "#cd7f32"];
/** Друзей может быть сотни: показываем верх списка, лист и так скроллится. */
const MATES_SHOWN = 50;

function Avatar({ photo, name }: { photo?: string; name: string }) {
  if (photo) return <img src={photo} alt="" className="h-8 w-8 shrink-0 rounded-full border border-white/70 object-cover" />;
  return (
    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-white/70 bg-ink/10 text-[13px] font-black">
      {name.slice(0, 1)}
    </span>
  );
}

/**
 * Строка плотнее, чем кажется: на 320px колонка имени — это ~203 минус место,
 * аватар, разрывы и счёт. Длинным имениям хватало места только с запасом,
 * «Беловодка» на 14px уже лезла в многоточие.
 */
function Row({ row, place }: { row: BoardRow; place: number }) {
  return (
    <li className={`flex items-center gap-1.5 rounded-2xl px-2 py-1.5 ${row.self ? "hot-ring bg-gold/15 font-black" : ""}`}>
      <span className="w-5 shrink-0 text-center text-[13px] font-black" style={place <= 3 ? { color: MEDALS[place - 1] } : undefined}>
        {place}
      </span>
      <Avatar photo={row.photo} name={row.name} />
      <span className="min-w-0 flex-1 truncate text-[13px]">{row.name}</span>
      <span className="shrink-0 text-[13px] font-black text-gold-2">{row.score.toLocaleString("ru-RU")}</span>
    </li>
  );
}

/**
 * «Зал славы»: своя недельная таблица (соперники детерминированы от дня и
 * привязаны к нашему счёту), настоящие друзья из VK списком с личным
 * приглашением и вход в нативную таблицу VK — только там контейнер показывает реальные очки
 * друзей, аккаунт-в-аккаунт через VKWebAppGetFriends чужие результаты не отдаются.
 */
export function LeadersSheet({ onClose }: { onClose: () => void }) {
  const { state } = useMeta();
  const [tab, setTab] = useState<Tab>("hall");
  const [self, setSelf] = useState<VkMate | null>(null);
  const [mates, setMates] = useState<VkMate[] | null | undefined>(undefined);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    void getSelf().then(setSelf);
  }, []);

  const board = useMemo(() => {
    const me: BoardRow = { key: "me", name: self?.name ?? "Вы", score: state.totalScore, photo: self?.photo, self: true };
    return mergeHall(me, hallRivals(state.totalScore));
  }, [state.totalScore, self]);

  const tabs: { id: Tab; label: string }[] = [
    { id: "hall", label: "Неделя" },
    { id: "mates", label: "Друзья VK" },
    { id: "vkbox", label: "Таблица VK" },
  ];

  async function loadMates() {
    setNote(null);
    setMates(undefined);
    const fs = await getFriends();
    setMates(fs);
    if (!fs) setNote("VK не отдал друзей: окно разрешения нужно принять, а таблица доступна только внутри VK.");
  }

  return (
    <Sheet title="Зал славы" tone="sky" wide onClose={onClose}>
      <div className="mb-3 grid min-w-0 grid-cols-3 gap-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            className={`btn ${tab === t.id ? "btn-gold" : "btn-ghost"} min-w-0 whitespace-normal px-2! py-1.5! text-[12px]! [overflow-wrap:anywhere]`}
            onClick={() => {
              setTab(t.id);
              setNote(null);
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "hall" && (
        <div className="card p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[12px] font-black opacity-70">
            <span>Герои недели</span>
            <span>
              Ваше место: {boardRank(board, "me")} из {board.length}
            </span>
          </div>
          <ul className="space-y-1">
            {board.map((r, i) => (
              <Row key={r.key} row={r} place={i + 1} />
            ))}
          </ul>
          <p className="mt-2 text-[11px] opacity-60">Счёт соперников растёт вместе с неделей — таблица обновляется каждый день.</p>
        </div>
      )}

      {tab === "mates" && (
        <div className="card p-3">
          {mates === undefined && (
            <>
              <p className="mb-3 text-[13px] opacity-80">VK спросит разрешение на список друзей — покажем тех, с кем можно посоревноваться.</p>
              <button className="btn btn-gold" onClick={() => void loadMates()}>
                Показать друзей
              </button>
            </>
          )}
          {mates === null && <p className="text-[13px] opacity-80">Друзья доступны только внутри VK и после разрешения в диалоге.</p>}
          {mates && (
            <>
              <ul className="space-y-1">
                {mates.slice(0, MATES_SHOWN).map((m) => (
                  <li key={m.id} className="flex items-center gap-2 rounded-2xl px-2 py-1.5">
                    <Avatar photo={m.photo} name={m.name} />
                    <span className="min-w-0 flex-1 truncate text-[14px]">{m.name}</span>
                    <button
                      className="btn btn-mint shrink-0 px-2.5! py-1! text-[12px]!"
                      onClick={() => {
                        void inviteMate(m.id, `Помоги собрать кристаллы! ${APP_LINK}`);
                      }}
                    >
                      Позвать
                    </button>
                  </li>
                ))}
              </ul>
              {mates.length > MATES_SHOWN && <p className="mt-2 text-[11px] opacity-60">Показаны первые {MATES_SHOWN} из {mates.length}.</p>}
            </>
          )}
        </div>
      )}

      {tab === "vkbox" && (
        <div className="card p-3 text-center">
          <p className="mb-3 text-[13px] opacity-80">Нативная таблица VK хранит рекорды игроков сама: там видно реальное место среди всех и среди друзей.</p>
          <div className="flex flex-col gap-2">
            <button
              className="btn btn-gold"
              onClick={() => {
                void showLeaderBoard(state.totalScore).then((ok) => {
                  if (!ok) setNote("Таблица открывается только внутри VK, когда лидерборд включён в настройках приложения.");
                });
              }}
            >
              Открыть таблицу VK
            </button>
            <button
              className="btn btn-mint"
              onClick={() => {
                void inviteAll().then((ok) => {
                  if (!ok) setNote("Приглашение недоступно: внутри VK откроется окно друзей, в браузере — системный «Поделиться».");
                });
              }}
            >
              Пригласить друзей
            </button>
          </div>
        </div>
      )}

      {note && <p className="inset mt-3 rounded-2xl px-3 py-2 text-[12px] font-bold">{note}</p>}
      <div className="chip mx-auto mt-3 w-fit min-w-0 max-w-full flex-wrap justify-center text-center">
        <Icon kind="trophy" px={20} /> <span className="min-w-0 [overflow-wrap:anywhere]">мои очки: {state.totalScore.toLocaleString("ru-RU")}</span>
      </div>
    </Sheet>
  );
}
