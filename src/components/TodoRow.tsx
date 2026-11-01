import Link from "next/link";
import { completeChore, skipChore, snoozeChore, toggleChoreItem } from "@/app/actions/chores";
import { CreditSelect, type Person } from "@/components/CreditSelect";
import { ChoreDone } from "@/components/ChoreDone";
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

/**
 * One line of the "This week" list. Server-rendered; every control is a plain form posting to an admin-only action.
 * Layout: title/meta on the left, the action cluster stacked on the right, and the checklist (toggle + items) on its own full-width
 * row underneath, so Done is never next to the checklist toggle.
 */
export function TodoRow({ item, assignee, compact = false, people = [], meId = 0 }: { item: TodoItem; assignee: string | null; compact?: boolean; people?: Person[]; meId?: number }) {
  const meta = [fmtKey(item.dueDay), item.area, item.minutes ? `${item.minutes} min` : null, item.kind === "cleaning" && item.guestName ? `for ${item.guestName}` : null].filter(Boolean).join(" · ");
  const doneCount = item.doneIds.filter((d) => item.checklist.some((c) => c.id === d)).length;
  const btn = "btn btn-sm min-h-10 w-full justify-center";
  return (
    <li className="py-3" data-testid="todo-row" data-kind={item.kind}>
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-2">
        <Initial name={assignee} />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium text-walnut">{item.title}</span>
            {item.kind === "cleaning" && <span className="badge bg-brand/15 text-brand" data-testid="guest-tag">{item.tag ?? "Guest cleaning"}</span>}
            {item.urgent && <span className="badge bg-danger/15 text-danger">urgent</span>}
            {item.group === "overdue" && <span className="badge bg-danger/15 text-danger">{item.overdueDays} day{item.overdueDays === 1 ? "" : "s"} overdue</span>}
            {item.conflict && <span className="badge bg-amber/25 text-walnut" data-testid="guest-conflict">guests here</span>}
          </div>
          <p className="text-xs text-muted">{meta}</p>
          {item.conflict && (
            <p className="mt-1 text-xs text-walnut">
              {item.conflict.suggestedDay ? `Guests are staying on ${fmtKey(item.dueDay)}. Next free day: ${fmtKey(item.conflict.suggestedDay)}.` : "Guests are staying, and no free day in the next 60 days."}
            </p>
          )}
        </div>
        {!compact && (
          <div className="flex w-40 shrink-0 flex-col items-end gap-2" data-testid="todo-actions">
            {item.kind === "chore" ? (
              <>
                <ChoreDone id={item.id} dueDay={item.dueDay} title={item.title} total={item.checklist.length} done={doneCount} people={people} meId={meId} points={item.points} />
                <details className="relative w-full">
                  <summary className={`${btn} cursor-pointer list-none`}>Done + note</summary>
                  <form action={completeChore} className="absolute right-0 z-10 mt-1 w-64 space-y-2 rounded-lg border border-line bg-white p-3 shadow-lg">
                    <Hidden name="id" value={item.id} />
                    <input type="hidden" name="forDate" value={item.dueDay} />
                    <input name="note" className="input" placeholder="Note (optional)" />
                    <input name="cost" inputMode="decimal" className="input" placeholder="Cost, e.g. 24.50 (optional)" />
                    <CreditSelect people={people} meId={meId} />
                    <button className="btn btn-primary btn-sm">Save as done</button>
                  </form>
                </details>
                <details className="relative w-full">
                  <summary className={`${btn} cursor-pointer list-none`}>Snooze</summary>
                  <div className="absolute right-0 z-10 mt-1 w-56 space-y-2 rounded-lg border border-line bg-white p-3 shadow-lg">
                    <form action={snoozeChore}><Hidden name="id" value={item.id} /><input type="hidden" name="preset" value="1d" /><button className="btn btn-sm w-full">1 day</button></form>
                    <form action={snoozeChore}><Hidden name="id" value={item.id} /><input type="hidden" name="preset" value="1w" /><button className="btn btn-sm w-full">1 week</button></form>
                    {item.conflict?.suggestedDay && (
                      <form action={snoozeChore}><Hidden name="id" value={item.id} /><input type="hidden" name="preset" value="date" /><input type="hidden" name="until" value={item.conflict.suggestedDay} /><button className="btn btn-sm w-full">Move to {fmtKey(item.conflict.suggestedDay)}</button></form>
                    )}
                    <form action={snoozeChore} className="flex gap-1.5"><Hidden name="id" value={item.id} /><input type="date" name="until" className="input min-w-0 flex-1" required aria-label="Snooze until" /><button className="btn btn-sm">Go</button></form>
                  </div>
                </details>
                {item.canSkip && (
                  <form action={skipChore} className="w-full"><Hidden name="id" value={item.id} /><ConfirmButton className={btn} message="Skip this time? It comes back on its next scheduled day.">Skip this time</ConfirmButton></form>
                )}
              </>
            ) : (
              <>
                <ChoreDone kind="cleaning" id={item.id} dueDay={item.dueDay} title={item.title} total={0} done={0} people={people} meId={meId} points={item.points} />
                <Link href="/chores?tab=cleaning" className={btn}>Open in Guest cleaning</Link>
              </>
            )}
          </div>
        )}
      </div>
      {item.kind === "chore" && item.checklist.length > 0 && (
        <details className="mt-4 pl-8" open={doneCount > 0 && doneCount < item.checklist.length} data-testid="chore-checklist">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-brand" data-testid="chore-progress">Checklist {doneCount}/{item.checklist.length}</summary>
          <ul className="mt-1 grid gap-x-4 sm:grid-cols-2">
            {item.checklist.map((c) => {
              const ticked = item.doneIds.includes(c.id);
              return (
                <li key={c.id}>
                  <form action={toggleChoreItem}>
                    <Hidden name="id" value={item.id} />
                    <input type="hidden" name="occurrence" value={item.dueDay} />
                    <input type="hidden" name="itemId" value={c.id} />
                    <button className="flex min-h-11 w-full items-center gap-2 rounded text-left text-sm hover:bg-black/5" aria-pressed={ticked}>
                      <span aria-hidden className={`grid size-6 shrink-0 place-items-center rounded border ${ticked ? "border-moss bg-moss text-white" : "border-line bg-white"}`}>{ticked ? "✓" : ""}</span>
                      <span className={ticked ? "text-muted line-through" : ""}>{c.text}</span>
                    </button>
                  </form>
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </li>
  );
}
