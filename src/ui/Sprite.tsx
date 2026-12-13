import { useEffect, useState } from "react";
import { frameUrl, iconFrame, tileFrame, type AtlasName } from "./frames";

/** Иконка из атласа как data-URL: первый рендер пустой, кадр приходит асинхронно. */
export function useSprite(atlas: AtlasName, frame: string, px: number): string {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let alive = true;
    frameUrl(atlas, frame, px).then((next) => {
      if (alive && next) setUrl(next);
    });
    return () => {
      alive = false;
    };
  }, [atlas, frame, px]);
  return url;
}

export function Icon({
  kind,
  px = 32,
  className = "",
  alt = "",
}: {
  kind: string;
  px?: number;
  className?: string;
  alt?: string;
}) {
  const url = useSprite("icons", iconFrame(kind), px);
  return (
    <img
      src={url || undefined}
      width={px}
      height={px}
      alt={alt}
      className={className}
      style={{ opacity: url ? 1 : 0, transition: "opacity 0.2s ease" }}
      draggable={false}
    />
  );
}

/** Кадр фишки или блокера с поля — для целей, легенды и превью бустеров. */
export function TileSprite({ kind, px = 44, className = "" }: { kind: string; px?: number; className?: string }) {
  const url = useSprite("board", boardFrame(kind), px);
  return <img src={url || undefined} width={px} height={px} alt="" className={className} draggable={false} />;
}

function boardFrame(kind: string): string {
  if (kind.startsWith("tile_") || kind.startsWith("sp_") || kind.startsWith("bl_")) return kind;
  if (kind.startsWith("rocket")) return `sp_${kind}`;
  if (kind === "bomb" || kind === "prism" || kind === "super" || kind === "star") return `sp_${kind}`;
  return tileFrame(kind);
}

/** Иконка цели: у блокеров и фишек свой атлас, у монеты — иконки интерфейса. */
export function ObjectiveIcon({ texture, px = 34 }: { texture: string; px?: number }) {
  if (texture.startsWith("ic_")) return <Icon kind={texture.replace(/^ic_/, "")} px={px} />;
  return <TileSprite kind={texture} px={px} />;
}
