"use client";

import { completeChore } from "@/app/actions/chores";
import { setTaskStatus } from "@/app/actions/house";
import { currentTickingAs, type Person } from "@/components/CreditSelect";

/** The quick "Done" button. With a checklist that isn't fully ticked it asks "Mark all done?" first. Also does guest-cleaning tasks. */
export function ChoreDone({ id, dueDay, title, total, done, kind = "chore", people = [], meId = 0, points = 0 }: { id: number; dueDay: string; title: string; total: number; done: number; kind?: "chore" | "cleaning"; people?: Person[]; meId?: number; points?: number }) {
  return (
    <form
      action={kind === "chore" ? completeChore : setTaskStatus}
      className="flex items-center"
      onSubmit={(e) => {
        if (kind === "chore" && total > 0 && done < total) {
          if (!window.confirm(`${total - done} of ${total} checklist items aren't ticked. Mark all done?`)) return e.preventDefault();
          (e.currentTarget.elements.namedItem("markAll") as HTMLInputElement).value = "on";
        }
        // Done uses the device's "Ticking as" person (the cookie carries it to the server)
        const credit = currentTickingAs(people, meId);
        if (points > 0 && people.length > 0 && credit !== "none") window.dispatchEvent(new CustomEvent("gp:gpp", { detail: { points } }));
      }}
    >
      <input type="hidden" name="id" value={id} />
      {kind === "chore" ? <input type="hidden" name="forDate" value={dueDay} /> : <input type="hidden" name="status" value="done" />}
      <input type="hidden" name="markAll" defaultValue="" />
      <button className="btn btn-primary min-h-10 min-w-20" aria-label={`Done: ${title}`} data-testid="chore-done">Done</button>
    </form>
  );
}
