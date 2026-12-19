import { useState } from "react";
import type { StoryScene } from "../../meta/story";
import { useMeta } from "../../meta/useMeta";
import { Icon } from "../Sprite";
import { Sheet } from "../Sheet";

/**
 * Диалог между главами: портрет говорящего, реплика, «Дальше». Закрытие (или
 * крестик, или «Пропустить») помечает сцену виденной — редьюсер хранит это в
 * storySeen, так что одна и та же сцена не всплывёт дважды.
 */
export function StorySheet({ scene, onClose }: { scene: StoryScene; onClose: () => void }) {
  const { dispatch } = useMeta();
  const [i, setI] = useState(0);
  const line = scene.lines[Math.min(i, scene.lines.length - 1)];
  const last = i === scene.lines.length - 1;
  const finish = (): void => {
    dispatch({ t: "seenStory", id: scene.id });
    onClose();
  };
  return (
    <Sheet title={scene.title} tone="sky" onClose={finish}>
      <div className="flex min-w-0 items-start gap-3">
        <span className="shine block h-16 w-16 shrink-0 min-[460px]:h-[92px] min-[460px]:w-[92px]">
          <Icon kind={line.icon.replace(/^ic_/, "")} px={92} className="block origin-top-left scale-[0.695652] min-[460px]:scale-100" />
        </span>
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <h3 className="text-[14px] font-black text-gold-2">{line.who}</h3>
          <p className="mt-0.5 text-[15px] leading-snug">{line.text}</p>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button className="btn btn-ghost min-w-0 max-w-full shrink-0 whitespace-normal px-2.5! py-1.5! text-[12px]!" onClick={finish}>
          Пропустить
        </button>
        <span className="min-w-0 flex-[1_1_32px] text-center text-[12px] font-black opacity-60">
          {i + 1} / {scene.lines.length}
        </span>
        <button className="btn btn-gold min-w-0 max-w-full flex-[1_1_140px] whitespace-normal px-3! [overflow-wrap:anywhere]" onClick={() => (last ? finish() : setI(i + 1))}>
          {last ? "Дальше в путь" : "Дальше →"}
        </button>
      </div>
    </Sheet>
  );
}
