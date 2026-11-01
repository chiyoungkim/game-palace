"use client";

import { completeChore } from "@/app/actions/chores";

/** The quick "Done" button. With a checklist that isn't fully ticked it asks "Mark all done?" first. */
export function ChoreDone({ id, dueDay, title, total, done }: { id: number; dueDay: string; title: string; total: number; done: number }) {
  return (
    <form
      action={completeChore}
      onSubmit={(e) => {
        if (total > 0 && done < total) {
          if (!window.confirm(`${total - done} of ${total} checklist items aren't ticked. Mark all done?`)) return e.preventDefault();
          (e.currentTarget.elements.namedItem("markAll") as HTMLInputElement).value = "on";
        }
      }}
    >
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="forDate" value={dueDay} />
      <input type="hidden" name="markAll" defaultValue="" />
      <button className="btn btn-primary btn-sm" aria-label={`Done: ${title}`} data-testid="chore-done">Done</button>
    </form>
  );
}
