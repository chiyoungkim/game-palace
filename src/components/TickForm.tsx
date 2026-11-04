"use client";

import type { ReactNode } from "react";
import { toggleChoreItem } from "@/app/actions/chores";
import { currentTickingAs, type Person } from "@/components/CreditSelect";

/** One checklist item's tick button. Ticking pops the "+N GPP" toast when the "Ticking as" person earns points (unticking never does). */
export function TickForm({ children, ticked, value, people, meId }: { children: ReactNode; ticked: boolean; value: number | null; people: Person[]; meId: number }) {
  return (
    <form
      action={toggleChoreItem}
      onSubmit={() => {
        if (ticked || !value || people.length === 0) return;
        if (currentTickingAs(people, meId) !== "none") window.dispatchEvent(new CustomEvent("gp:gpp", { detail: { points: value } }));
      }}
    >
      {children}
    </form>
  );
}
