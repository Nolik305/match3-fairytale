import { useEffect, useId, useRef, type ReactNode } from "react";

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
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div
      className="sheet-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        className={`card card-solid sheet rise ${wide ? "sheet-wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onClose();
          }
          if (e.key !== "Tab") return;
          const targets = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(
            'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]',
          )).filter((el) => el.getClientRects().length > 0);
          const first = targets[0];
          const last = targets[targets.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last?.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first?.focus();
          }
        }}
      >
        <header className="sheet-header">
          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: accent, boxShadow: `0 0 14px ${accent}` }} />
          <h2 id={titleId} className="sheet-title min-w-0 flex-1 leading-tight">{title}</h2>
          <button ref={closeRef} className="btn btn-ghost sheet-close" onClick={onClose} aria-label="Закрыть">
            ✕
          </button>
        </header>
        <div className="sheet-body">{children}</div>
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
