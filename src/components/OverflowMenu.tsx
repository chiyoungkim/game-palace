"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/** The "⋯" menu on a This week row. Esc and an outside click close it; submitting a form inside it closes it too. */
export function OverflowMenu({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    const onDown = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("mousedown", onDown); };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button type="button" className="btn size-10 justify-center px-0 text-lg leading-none" aria-haspopup="menu" aria-expanded={open} aria-label={`More actions for ${label}`} onClick={() => setOpen((o) => !o)} data-testid="row-menu">⋯</button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-30 mt-1 w-72 max-w-[85vw] space-y-3 rounded-xl border border-line bg-white p-3 text-sm shadow-xl" onSubmit={() => setTimeout(() => setOpen(false), 0)} data-testid="row-menu-panel">
          {children}
        </div>
      )}
    </div>
  );
}
