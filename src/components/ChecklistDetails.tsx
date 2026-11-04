"use client";

import { useEffect, useState, type ReactNode } from "react";

const keyOf = (choreId: number, occurrence: string) => `gp-checklist-collapsed:${choreId}:${occurrence}`;

/**
 * The checklist of one This-week row. Expanded by default; a fully ticked chore starts collapsed. Collapsing or expanding by hand is
 * remembered on this device for that chore + occurrence (so it resets by itself at the next occurrence).
 */
export function ChecklistDetails({ choreId, occurrence, complete, label, children }: { choreId: number; occurrence: string; complete: boolean; label: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(!complete);
  /* reading localStorage has to wait until after hydration, so this one-off sync is intentional */
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    try {
      const v = localStorage.getItem(keyOf(choreId, occurrence));
      if (v === "1") setOpen(false);
      else if (v === "0") setOpen(true);
      else setOpen(!complete);
    } catch {
      setOpen(!complete);
    }
  }, [choreId, occurrence, complete]);
  /* eslint-enable react-hooks/set-state-in-effect */
  return (
    <details className="group mt-3 pl-12" open={open} data-testid="chore-checklist">
      <summary
        className="flex min-h-11 cursor-pointer list-none items-center gap-1 text-sm font-medium text-brand"
        data-testid="chore-progress"
        onClick={(e) => {
          e.preventDefault();
          const next = !open;
          setOpen(next);
          try { localStorage.setItem(keyOf(choreId, occurrence), next ? "0" : "1"); } catch { /* storage unavailable: just this view */ }
        }}
      >
        {label} <span aria-hidden className="text-xs transition-transform group-open:rotate-180 motion-reduce:transition-none">▾</span>
      </summary>
      {children}
    </details>
  );
}
