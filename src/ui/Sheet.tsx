import type { ReactNode } from "react";

/** Модальная шторка жанра: затемнение, «наклейка» по центру, крестик в углу. */
export function Sheet({
  title,
  tone = "gold",
  onClose,
  children,
  wide = false,
}: {
  title: string;
  tone?: "gold" | "candy" | "mint" | "sky";
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const accent = { gold: "var(--tone-gold)", candy: "var(--tone-candy)", mint: "var(--tone-mint)", sky: "var(--tone-sky)" }[tone];
  return (
    <div
      className="sheet-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section className="card card-solid sheet rise" style={{ width: wide ? "min(640px, 100%)" : undefined }}>
        <header className="mb-3 flex items-center gap-3">
          <span className="h-3 w-3 rounded-full" style={{ background: accent, boxShadow: `0 0 14px ${accent}` }} />
          <h2 className="sheet-title flex-1 text-[22px] leading-tight">{title}</h2>
          <button className="btn btn-ghost px-3 py-1 text-lg" onClick={onClose} aria-label="Закрыть">
            ✕
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}

export function Prize({ icon, value, label }: { icon: ReactNode; value?: string | number; label?: string }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <div className="inset grid h-12 w-12 place-items-center rounded-2xl">{icon}</div>
      {value !== undefined && <span className="text-[13px] font-black text-gold-2">{value}</span>}
      {label && <span className="text-[11px] opacity-70">{label}</span>}
    </div>
  );
}
