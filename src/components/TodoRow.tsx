import { ChecklistDetails } from "./ChecklistDetails";
import { TickForm } from "./TickForm";
import Link from "next/link";
import { completeChore, skipChore, snoozeChore } from "@/app/actions/chores";
import { setTaskStatus } from "@/app/actions/house";
import { CreditSelect, type Person } from "@/components/CreditSelect";
import { ChoreDone } from "@/components/ChoreDone";
import { OverflowMenu } from "@/components/OverflowMenu";
import { ConfirmButton } from "@/components/client";
import { Hidden } from "@/components/ui";
import { fmtKey } from "@/lib/chores";
import type { TodoItem } from "@/lib/chores-data";
import type { BeforeNote, DepNote } from "@/lib/chore-deps";

/** Amber "do this first" note; once the later task was ticked anyway it turns into a quiet, informational line. */
function AfterNotes({ notes, quiet }: { notes: DepNote[]; quiet: boolean }) {
  if (notes.length === 0) return null;
  return (
    <>
      {notes.map((n) => quiet ? (
        <p key={`${n.choreId}:${n.itemId ?? ""}`} className="mt-0.5 text-xs text-muted" data-testid="dep-quiet">{n.title} hasn&apos;t been done yet</p>
      ) : (
        <p key={`${n.choreId}:${n.itemId ?? ""}`} className="mt-1 inline-block rounded bg-amber/20 px-1.5 py-0.5 text-xs font-medium text-walnut" data-testid="dep-after">
          <span aria-hidden>⚠</span> <a href={n.href} className="underline underline-offset-2">{n.title}</a> first ({n.when})
        </p>
      ))}
    </>
  );
}
function BeforeNotes({ notes }: { notes: BeforeNote[] }) {
  return <>{notes.map((b) => <p key={`${b.choreId}:${b.itemId ?? ""}`} className="mt-0.5 text-xs text-muted" data-testid="dep-before">Do before: {b.label}</p>)}</>;
}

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

/** Progress ring: n of N checklist items (full = done); a plain dot for a chore without a checklist. */
function Ring({ done, total }: { done: number; total: number }) {
  if (total === 0) return <span aria-hidden className="mt-1 grid size-9 shrink-0 place-items-center"><span className="size-3 rounded-full bg-brand/40" /></span>;
  const r = 15;
  const c = 2 * Math.PI * r;
  const full = done >= total;
  return (
    <span className="mt-0.5 grid size-9 shrink-0 place-items-center" role="img" aria-label={`${done} of ${total} done`} data-testid="progress-ring">
      <svg viewBox="0 0 36 36" className="size-9 -rotate-90">
        <circle cx="18" cy="18" r={r} fill="none" strokeWidth="3.5" className="stroke-line" />
        <circle cx="18" cy="18" r={r} fill="none" strokeWidth="3.5" strokeLinecap="round" className={full ? "stroke-moss" : "stroke-brand"} strokeDasharray={`${(done / total) * c} ${c}`} />
      </svg>
      <span className="absolute text-[10px] font-semibold text-walnut">{full ? "✓" : done}</span>
    </span>
  );
}

const menuItem = "flex min-h-10 w-full items-center rounded-lg px-2 text-left hover:bg-black/5";

/**
 * One row of "This week". Ring + title/meta on the left; "Done" and a "⋯" menu on the right; the checklist toggle sits on its own
 * row under the meta, with the items in a compact grid. Server-rendered; every control posts to an admin-only action.
 */
export function TodoRow({ item, assignee, compact = false, people = [], meId = 0 }: { item: TodoItem; assignee: string | null; compact?: boolean; people?: Person[]; meId?: number }) {
  const total = item.checklist.length;
  const doneCount = item.doneIds.filter((d) => item.checklist.some((c) => c.id === d)).length;
  const meta = [fmtKey(item.dueDay), item.area, item.minutes ? `${item.minutes} min` : null, assignee ? `for ${assignee}` : null].filter(Boolean).join(" · ");
  return (
    <li className="py-3" id={item.kind === "chore" ? `chore-${item.id}` : undefined} data-testid="todo-row" data-kind={item.kind}>
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3">
        <span className="relative"><Ring done={doneCount} total={total} /></span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium text-walnut">{item.title}</span>
            {item.kind === "cleaning" && <span className="badge bg-brand/15 text-brand" data-testid="guest-tag">{item.tag ?? "Guest cleaning"}</span>}
            {item.kind === "cleaning" && item.guestName && <span className="badge bg-muted/15 text-muted">{item.guestName}</span>}
            {item.urgent && <span className="badge bg-danger/15 text-danger">urgent</span>}
            {item.group === "overdue" && <span className="badge bg-danger/15 text-danger">{item.overdueDays} day{item.overdueDays === 1 ? "" : "s"} overdue</span>}
            {item.conflict && <span className="badge bg-amber/25 text-walnut" data-testid="guest-conflict">guests here</span>}
          </div>
          <p className="text-xs text-muted">{meta}{total > 0 ? ` · ${doneCount}/${total}` : ""}{item.worth != null && item.kind === "chore" ? <span data-testid="chore-worth"> · {item.worth} GPP</span> : null}</p>
          {total > 0 && <div className="mt-1 h-1 w-full max-w-xs overflow-hidden rounded-full bg-line" aria-hidden><div className="h-full rounded-full bg-brand" style={{ width: `${(doneCount / total) * 100}%` }} /></div>}
          <AfterNotes notes={item.dep.after} quiet={doneCount > 0} />
          <BeforeNotes notes={item.dep.before} />
          {item.conflict && (
            <p className="mt-1 text-xs text-walnut">
              {item.conflict.suggestedDay ? `Guests are staying on ${fmtKey(item.dueDay)}. Next free day: ${fmtKey(item.conflict.suggestedDay)}.` : "Guests are staying, and no free day in the next 60 days."}
            </p>
          )}
        </div>
        {!compact && (
          <div className="flex shrink-0 items-center gap-2" data-testid="todo-actions">
            <ChoreDone kind={item.kind} id={item.id} dueDay={item.dueDay} title={item.title} total={item.kind === "chore" ? total : 0} done={doneCount} people={people} meId={meId} points={item.points} />
            <OverflowMenu label={item.title}>
              {item.kind === "chore" ? (
                <>
                  <form action={completeChore} className="space-y-2">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted">Done + note</p>
                    <Hidden name="id" value={item.id} />
                    <input type="hidden" name="forDate" value={item.dueDay} />
                    <input name="note" className="input" placeholder="Note (optional)" />
                    <input name="cost" inputMode="decimal" className="input" placeholder="Cost, e.g. 24.50 (optional)" />
                    <CreditSelect people={people} meId={meId} label="Credit to" />
                    <button className="btn btn-primary btn-sm">Save as done</button>
                  </form>
                  <div className="space-y-1 border-t border-line pt-2">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted">Snooze</p>
                    <div className="grid grid-cols-2 gap-1.5">
                      <form action={snoozeChore}><Hidden name="id" value={item.id} /><input type="hidden" name="preset" value="1d" /><button className="btn btn-sm min-h-10 w-full">1 day</button></form>
                      <form action={snoozeChore}><Hidden name="id" value={item.id} /><input type="hidden" name="preset" value="1w" /><button className="btn btn-sm min-h-10 w-full">1 week</button></form>
                    </div>
                    {item.conflict?.suggestedDay && (
                      <form action={snoozeChore}><Hidden name="id" value={item.id} /><input type="hidden" name="preset" value="date" /><input type="hidden" name="until" value={item.conflict.suggestedDay} /><button className="btn btn-sm min-h-10 w-full">Move to {fmtKey(item.conflict.suggestedDay)}</button></form>
                    )}
                    <form action={snoozeChore} className="flex gap-1.5"><Hidden name="id" value={item.id} /><input type="date" name="until" className="input min-w-0 flex-1" required aria-label="Snooze until" /><button className="btn btn-sm">Pick</button></form>
                  </div>
                  <div className="border-t border-line pt-1">
                    {item.canSkip && (
                      <form action={skipChore}><Hidden name="id" value={item.id} /><ConfirmButton className={menuItem} message="Skip this time? It comes back on its next scheduled day.">Skip this time</ConfirmButton></form>
                    )}
                    <Link href="/chores?tab=all" className={menuItem}>Edit chore</Link>
                  </div>
                </>
              ) : (
                <>
                  <form action={setTaskStatus} className="space-y-2">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted">Done with credit</p>
                    <Hidden name="id" value={item.id} />
                    <input type="hidden" name="status" value="done" />
                    <CreditSelect people={people} meId={meId} label="Credit to" />
                    <button className="btn btn-primary btn-sm">Save as done</button>
                  </form>
                  <div className="border-t border-line pt-1"><Link href="/chores?tab=cleaning" className={menuItem}>Open in Guest cleaning</Link></div>
                </>
              )}
            </OverflowMenu>
          </div>
        )}
      </div>
      {item.kind === "chore" && total > 0 && (
        <ChecklistDetails choreId={item.id} occurrence={item.dueDay} complete={doneCount >= total} label={`Checklist ${doneCount}/${total}`}>
          <ul className="mt-1 grid max-w-[760px] gap-1.5 md:grid-cols-2 xl:grid-cols-3">
            {item.checklist.map((c) => {
              const ticked = item.doneIds.includes(c.id);
              return (
                <li key={c.id}>
                  <TickForm ticked={ticked} value={item.itemValues[c.id] ?? null} people={people} meId={meId}>
                    <Hidden name="id" value={item.id} />
                    <input type="hidden" name="occurrence" value={item.dueDay} />
                    <input type="hidden" name="itemId" value={c.id} />
                    <button className={`flex min-h-11 w-full items-center gap-2 rounded-lg border px-2 text-left text-sm hover:bg-black/5 ${ticked ? "border-moss/40 bg-moss/5" : "border-line bg-white"}`} aria-pressed={ticked}>
                      <span aria-hidden className={`grid size-6 shrink-0 place-items-center rounded border ${ticked ? "border-moss bg-moss text-white" : "border-line bg-white"}`}>{ticked ? "✓" : ""}</span>
                      <span className={`min-w-0 flex-1 ${ticked ? "text-muted line-through" : ""}`}>{c.text}</span>
                      {(ticked ? item.itemPaid[c.id] : item.itemValues[c.id]) != null && <span className="shrink-0 text-[11px] tabular-nums text-muted" data-testid="item-value" title={ticked ? "Awarded when ticked" : "GPP for ticking this"}>+{ticked ? item.itemPaid[c.id] : item.itemValues[c.id]}</span>}
                      {ticked && item.doneBy[c.id] && <span className="grid size-5 shrink-0 place-items-center rounded-full bg-brand/20 text-[10px] font-semibold text-brand" title="Ticked by" data-testid="ticked-by">{item.doneBy[c.id]}</span>}
                    </button>
                  </TickForm>
                  <div className="pl-1">
                    <AfterNotes notes={item.dep.itemAfter[c.id] ?? []} quiet={ticked} />
                    <BeforeNotes notes={item.dep.itemBefore[c.id] ?? []} />
                  </div>
                </li>
              );
            })}
          </ul>
        </ChecklistDetails>
      )}
    </li>
  );
}
