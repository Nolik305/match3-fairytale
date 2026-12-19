import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { setSound } from "./audio/sfx";
import type { LevelDef } from "./game/types";
import { MetaProvider, useMeta } from "./meta/useMeta";
import { LevelMap } from "./ui/LevelMap";

// Phaser весит больше половины бандла: карта не должна ждать его отрисовки.
// Экран игры подгружается отдельным чанком и прогревается, пока игрок на карте.
const GameScreen = lazy(() => import("./ui/GameScreen").then((m) => ({ default: m.GameScreen })));

function Shell() {
  const { state } = useMeta();
  const [level, setLevel] = useState<LevelDef | null>(null);
  // Во время игры frontier уже меняется, но камера помнит последнюю показанную карту.
  const lastMapLevel = useRef(state.level);
  useEffect(() => {
    if (!level) lastMapLevel.current = state.level;
  }, [level, state.level]);

  useEffect(() => {
    setSound(state.sound);
  }, [state.sound]);

  useEffect(() => {
    document.documentElement.dataset.theme = state.theme;
  }, [state.theme]);

  useEffect(() => {
    if (level) return;
    const t = setTimeout(() => void import("./ui/GameScreen"), 1200);
    return () => clearTimeout(t);
  }, [level]);

  return level ? (
    <Suspense fallback={<div className="grid h-dvh place-items-center text-[15px] font-black opacity-70">Терем строится…</div>}>
      <GameScreen key={level.id} level={level} onExit={() => setLevel(null)} />
    </Suspense>
  ) : (
    <LevelMap onPlay={setLevel} fromLevelId={lastMapLevel.current} />
  );
}

export default function App() {
  return (
    <MetaProvider>
      <main className="sky clouds-bg relative min-h-dvh w-full overflow-hidden">
        <Shell />
      </main>
    </MetaProvider>
  );
}
