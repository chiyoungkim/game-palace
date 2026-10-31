import Link from "next/link";
import { completeChore, skipChore, snoozeChore } from "@/app/actions/chores";
import { setTaskStatus } from "@/app/actions/house";
import { ConfirmButton } from "@/components/client";
import { Hidden } from "@/components/ui";
import { fmtKey } from "@/lib/chores";
import type { TodoItem } from "@/lib/chores-data";

export function Initial({ name }: { name: string | null }) {
  return (
    <span
      className={`inline-flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${name ? "bg-brand/20 text-brand" : "bg-muted/15 text-muted"}`}
      title={name ?? "Anyone"}
      aria-label={name ? `Assigned to ${name}` : "Anyone"}
    >
      {name ? name.trim()[0]?.toUpperCase() : "·"}
    </span>
  );
}

/** One line of the "This week" list. Server-rendered; every control is a plain form posting to an admin-only action. */
export function TodoRow({ item, assignee, compact = false }: { item: TodoItem; assignee: string | null; compact?: boolean }) {
  const meta = [item.area, item.minutes ? `${item.minutes} min` : null, item.kind === "cleaning" ? "guest cleaning" : null].filter(Boolean).join(" · ");
  return (
    <li className="py-3" data-testid="todo-row" data-kind={item.kind}>
      <div className="flex items-start gap-2">
        <Initial name={assignee} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium text-walnut">{item.title}</span>
            {item.urgent && <span className="badge bg-danger/15 text-danger">urgent</span>}
            {item.group === "overdue" && <span className="badge bg-danger/15 text-danger">{item.overdueDays} day{item.overdueDays === 1 ? "" : "s"} overdue</span>}
            {item.conflict && <span className="badge bg-amber/25 text-walnut" data-testid="guest-conflict">guests here</span>}
          </div>
          {meta && <p className="text-xs text-muted">{meta}</p>}
          {item.conflict && (
            <p className="mt-1 text-xs text-walnut">
              {item.conflict.suggestedDay ? `Guests are staying on ${fmtKey(item.dueDay)}. Next free day: ${fmtKey(item.conflict.suggestedDay)}.` : "Guests are staying, and no free day in the next 60 days."}
            </p>
          )}
          {!compact && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {item.kind === "chore" ? (
                <>
                  <form action={completeChore}>
                    <Hidden name="id" value={item.id} />
                    <input type="hidden" name="forDate" value={item.dueDay} />
                    <button className="btn btn-primary btn-sm" aria-label={`Done: ${item.title}`}>Done</button>
                  </form>
                  <details className="relative">
                    <summary className="btn btn-sm cursor-pointer list-none">Done + note</summary>
                    <form action={completeChore} className="absolute left-0 z-10 mt-1 w-64 space-y-2 rounded-lg border border-line bg-white p-3 shadow-lg">
                      <Hidden name="id" value={item.id} />
                      <input type="hidden" name="forDate" value={item.dueDay} />
                      <input name="note" className="input" placeholder="Note (optional)" />
                      <input name="cost" inputMode="decimal" className="input" placeholder="Cost, e.g. 24.50 (optional)" />
                      <button className="btn btn-primary btn-sm">Save as done</button>
                    </form>
                  </details>
                  <details className="relative">
                    <summary className="btn btn-sm cursor-pointer list-none">Snooze</summary>
                    <div className="absolute left-0 z-10 mt-1 w-56 space-y-2 rounded-lg border border-line bg-white p-3 shadow-lg">
                      <form action={snoozeChore}><Hidden name="id" value={item.id} /><input type="hidden" name="preset" value="1d" /><button className="btn btn-sm w-full">1 day</button></form>
                      <form action={snoozeChore}><Hidden name="id" value={item.id} /><input type="hidden" name="preset" value="1w" /><button className="btn btn-sm w-full">1 week</button></form>
                      {item.conflict?.suggestedDay && (
                        <form action={snoozeChore}><Hidden name="id" value={item.id} /><input type="hidden" name="preset" value="date" /><input type="hidden" name="until" value={item.conflict.suggestedDay} /><button className="btn btn-sm w-full">Move to {fmtKey(item.conflict.suggestedDay)}</button></form>
                      )}
                      <form action={snoozeChore} className="flex gap-1.5"><Hidden name="id" value={item.id} /><input type="hidden" name="preset" value="date" /><input type="date" name="until" className="input min-w-0 flex-1" required aria-label="Snooze until" /><button className="btn btn-sm">Go</button></form>
                    </div>
                  </details>
                  {item.canSkip && (
                    <form action={skipChore}><Hidden name="id" value={item.id} /><ConfirmButton className="btn btn-sm" message="Skip this time? It comes back on its next scheduled day.">Skip this time</ConfirmButton></form>
                  )}
                </>
              ) : (
                <>
                  <form action={setTaskStatus}><Hidden name="id" value={item.id} /><input type="hidden" name="status" value="done" /><button className="btn btn-primary btn-sm" aria-label={`Done: ${item.title}`}>Done</button></form>
                  <Link href="/cleaning" className="btn btn-sm">Open in Cleaning</Link>
                </>
              )}
            </div>
          )}
        </div>
        <span className="shrink-0 text-xs text-muted">{fmtKey(item.dueDay)}</span>
      </div>
    </li>
  );
}
