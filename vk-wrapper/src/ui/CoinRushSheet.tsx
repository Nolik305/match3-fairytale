import { useEffect, useRef, useState } from "react";
import { sfx } from "../audio/sfx";
import { COIN_RUSH_AD_MAX, dayIndex } from "../meta/save";
import { useMeta } from "../meta/useMeta";
import { haptic, showRewarded } from "../platform/vk";
import { Icon, TileSprite } from "./Sprite";
import { Sheet } from "./Sheet";

type Kind = "coin" | "gem" | "bomb";
interface Ent {
  id: number;
  kind: Kind;
  /** Горизонталь в % арены, качается синусом от базы. */
  x: number;
  /** Вертикаль в %: 0 — вылетели сверху, 110 — утонули внизу. */
  y: number;
  vy: number;
  ph: number;
}
interface Pop {
  id: number;
  x: number;
  y: number;
  text: string;
}

const GAME_MS = 20_000;
const SPAWN_EVERY = 0.45;
const COIN_VALUE = 5;

function roll(): Kind {
  const r = Math.random();
  return r < 0.76 ? "coin" : r < 0.88 ? "gem" : "bomb";
}

/**
 * «Монетный поток»: ловим падающие монеты касанием. Бесплатный забег раз в
 * сутки, ещё два — за рекламу. Права забирает редьюсер (startRush), награду
 * режет по потолку (rushResult) — поле не договаривает даже своим же UI.
 */
export function CoinRushSheet({ onClose }: { onClose: () => void }) {
  const { state, dispatch } = useMeta();
  const [phase, setPhase] = useState<"idle" | "play" | "done">("idle");
  const [ents, setEnts] = useState<Ent[]>([]);
  const [pops, setPops] = useState<Pop[]>([]);
  const [timeLeft, setTimeLeft] = useState(GAME_MS / 1000);
  const [earned, setEarned] = useState(0);
  const [gems, setGems] = useState(0);
  const world = useRef({ ents: [] as Ent[], pops: [] as Pop[], elapsed: 0, spawnAcc: 0, earned: 0, gems: 0, nextId: 1 });
  const ended = useRef(false);

  const day = dayIndex();
  const freeLeft = state.coinRushDay !== day;
  const adUsed = state.purchases[`rush-ad-${day}`] ?? 0;

  useEffect(() => {
    if (phase !== "play") return;
    let last = Date.now();
    const timer = setInterval(() => {
      const w = world.current;
      // Кадр может припоздниться (фоновая вкладка троттлит таймеры) — скачок
      // времени отсекаем, иначе монеты перепрыгивают арену целиком.
      const dt = Math.min(Date.now() - last, 400) / 1000;
      last = Date.now();
      w.elapsed += dt * 1000;
      w.spawnAcc += dt;
      while (w.spawnAcc >= SPAWN_EVERY) {
        w.spawnAcc -= SPAWN_EVERY;
        const kind = roll();
        w.ents.push({
          id: w.nextId++,
          kind,
          x: 10 + Math.random() * 80,
          y: -8,
          vy: kind === "bomb" ? 26 + Math.random() * 10 : 30 + Math.random() * 18,
          ph: Math.random() * 6.28,
        });
      }
      for (const e of w.ents) e.y += e.vy * dt;
      w.ents = w.ents.filter((e) => e.y < 112);
      const t = performance.now();
      w.pops = w.pops.filter((p) => t - p.id < 700);
      setEnts([...w.ents]);
      setPops([...w.pops]);
      setTimeLeft(Math.max(0, Math.ceil((GAME_MS - w.elapsed) / 1000)));
      if (w.elapsed >= GAME_MS && !ended.current) {
        ended.current = true;
        dispatch({ t: "rushResult", coins: w.earned, gems: w.gems });
        setPhase("done");
      }
    }, 50);
    return () => clearInterval(timer);
  }, [phase, dispatch]);

  const begin = (): void => {
    const w = world.current;
    w.ents = [];
    w.pops = [];
    w.elapsed = 0;
    w.spawnAcc = SPAWN_EVERY; // первый поток — сразу, без пустой паузы
    w.earned = 0;
    w.gems = 0;
    ended.current = false;
    setEarned(0);
    setGems(0);
    setTimeLeft(GAME_MS / 1000);
    setPhase("play");
  };

  const tap = (id: number): void => {
    const w = world.current;
    const e = w.ents.find((x) => x.id === id);
    if (!e) return;
    w.ents = w.ents.filter((x) => x.id !== id);
    if (e.kind === "coin") {
      w.earned += COIN_VALUE;
      setEarned(w.earned);
      w.pops.push({ id: performance.now(), x: e.x, y: e.y, text: `+${COIN_VALUE}` });
      sfx.play("coin", w.earned / COIN_VALUE);
      haptic("impact");
    } else if (e.kind === "gem") {
      w.gems += 1;
      setGems(w.gems);
      w.pops.push({ id: performance.now(), x: e.x, y: e.y, text: "+1 ◆" });
      sfx.play("pop", 4);
      haptic("success");
    } else {
      w.elapsed += 2000;
      w.pops.push({ id: performance.now(), x: e.x, y: e.y, text: "−2 с" });
      sfx.play("tap");
      haptic("warning");
    }
    setPops([...w.pops]);
  };

  return (
    <Sheet title="Монетный поток" onClose={onClose}>
      {phase === "idle" && (
        <>
          <p className="mb-3 text-center text-[14px] opacity-80">Двадцать секунд ловим монеты. Бомба отнимает две секунды — не трогай её.</p>
          <div className="mb-4 flex flex-wrap justify-center gap-2 text-center text-[13px] font-black">
            <span className="chip">
              <Icon kind="coin" px={22} /> +{COIN_VALUE}
            </span>
            <span className="chip">
              <Icon kind="gem" px={22} /> +1 ◆
            </span>
            <span className="chip">
              <TileSprite kind="bomb" px={22} /> −2 с
            </span>
          </div>
          <p className="mb-4 text-center text-[13px] opacity-70">
            Рекорд: <span className="font-black text-gold-2">{state.coinRushBest}</span>
          </p>
          <div className="flex flex-col gap-2">
            <button
              className="btn btn-gold btn-lg btn-ready"
              disabled={!freeLeft}
              onClick={() => {
                dispatch({ t: "startRush", free: true });
                begin();
              }}
            >
              {freeLeft ? "Играть бесплатно" : "Бесплатно — завтра"}
            </button>
            <button
              className="btn btn-mint"
              disabled={adUsed >= COIN_RUSH_AD_MAX}
              onClick={async () => {
                if (!(await showRewarded())) return;
                dispatch({ t: "startRush", free: false });
                begin();
              }}
            >
              Реклама · ещё раз ({COIN_RUSH_AD_MAX - adUsed} осталось)
            </button>
          </div>
        </>
      )}

      {phase !== "idle" && (
        <div className="relative h-[clamp(200px,46dvh,360px)] min-w-0 max-w-full overflow-hidden rounded-3xl inset select-none touch-none">
          <div className="absolute inset-x-2 top-2 z-10 font-black">
            <div className="grid min-w-0 grid-cols-3 gap-1">
              <span className="chip min-w-0 justify-center gap-1! px-1! py-1! text-[11px]!">
                <Icon kind="bolt" px={18} /> <span className="min-w-0 [overflow-wrap:anywhere]">{timeLeft}</span>
              </span>
              <span className="chip min-w-0 justify-center gap-1! px-1! py-1! text-[11px]!">
                <Icon kind="coin" px={18} /> <span className="min-w-0 [overflow-wrap:anywhere]">{earned}</span>
              </span>
              <span className="chip min-w-0 justify-center gap-1! px-1! py-1! text-[11px]!">
                <Icon kind="gem" px={18} /> <span className="min-w-0 [overflow-wrap:anywhere]">{gems}</span>
              </span>
            </div>
            <div className="bar mt-2">
              <i style={{ width: `${Math.max(0, (timeLeft / (GAME_MS / 1000)) * 100)}%` }} />
            </div>
          </div>
          {phase === "play" &&
            ents.map((e) => (
              <button
                key={e.id}
                className="absolute -translate-x-1/2 -translate-y-1/2 active:scale-90"
                style={{ left: `${e.x + Math.sin(e.y / 9 + e.ph) * 5}%`, top: `${e.y}%` }}
                onPointerDown={() => tap(e.id)}
                onClick={() => tap(e.id)}
                aria-label={e.kind === "bomb" ? "бомба" : e.kind === "gem" ? "кристалл" : "монета"}
              >
                {e.kind === "bomb" ? <TileSprite kind="bomb" px={46} /> : <Icon kind={e.kind} px={44} />}
              </button>
            ))}
          {pops.map((p) => (
            <span key={p.id} className="rush-pop absolute z-10 -translate-x-1/2 text-[15px] font-black text-gold-2" style={{ left: `${p.x}%`, top: `${p.y}%` }}>
              {p.text}
            </span>
          ))}
          {phase === "done" && (
            <div className="absolute inset-0 z-20 grid min-w-0 place-items-center bg-void/55 p-2">
              <div className="card card-solid min-w-0 max-h-full max-w-full overflow-y-auto px-[clamp(12px,4vw,20px)] py-3 text-center [overflow-wrap:anywhere]">
                <div className="title-3d mb-1 text-[20px]">{earned >= state.coinRushBest && earned > 0 ? "Новый рекорд!" : "Поток сошёл"}</div>
                <div className="mb-1 text-[15px] font-black text-gold-2">
                  +{earned} <Icon kind="coin" px={20} className="inline-block align-[-3px]" />
                  {gems > 0 && (
                    <>
                      {" · "}+{gems} <Icon kind="gem" px={20} className="inline-block align-[-3px]" />
                    </>
                  )}
                </div>
                {earned > 0 && <div className="mb-3 text-[12px] opacity-70">Лучший результат: {state.coinRushBest}</div>}
                <button className="btn btn-gold mt-2 min-w-0 max-w-full whitespace-normal" onClick={onClose}>
                  Забрать
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}
