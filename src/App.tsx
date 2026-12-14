import { useEffect, useState } from "react";
import { setSound } from "./audio/sfx";
import type { LevelDef } from "./game/types";
import { MetaProvider, useMeta } from "./meta/useMeta";
import { GameScreen } from "./ui/GameScreen";
import { LevelMap } from "./ui/LevelMap";
import { initVK } from "./platform/vk";

function Shell() {
  const { state } = useMeta();
  const [level, setLevel] = useState<LevelDef | null>(null);

  useEffect(() => {
    setSound(state.sound);
  }, [state.sound]);

  return level ? (
    <GameScreen key={level.id} level={level} onExit={() => setLevel(null)} />
  ) : (
    <LevelMap onPlay={setLevel} />
  );
}

export default function App() {
  useEffect(() => {
    void initVK();
  }, []);

  return (
    <MetaProvider>
      <main className="sky clouds-bg relative min-h-dvh w-full overflow-hidden">
        <Shell />
      </main>
    </MetaProvider>
  );
}
