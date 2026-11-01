import Link from "next/link";
import { createSpacesFromAreas, deleteChore, deleteChoreCompletion, unsnoozeChore } from "@/app/actions/chores";
import { ConfirmButton } from "@/components/client";
import { ChoresAll, type ChoreCardItem, type ChoreFormValues } from "@/components/ChoresAll";
import { Initial, TodoRow } from "@/components/TodoRow";
import { Empty, Hidden, PageHeader, Section } from "@/components/ui";
import { requireAdminPage } from "@/lib/authz";
import { coveredRoomIds } from "@/lib/chore-checklist";
import { describeSchedule, fmtKey } from "@/lib/chores";
import { loadChores, type TodoGroup, type TodoItem } from "@/lib/chores-data";
import { fmt } from "@/lib/time";

const TABS = [["week", "This week"], ["all", "All chores"], ["history", "History"]] as const;
const GROUPS: [TodoGroup, string][] = [["overdue", "Overdue"], ["today", "Today"], ["week", "This week"]];

export const metadata = { title: "Chores · Game Palace" };

export default async function ChoresPage({ searchParams }: { searchParams: Promise<{ tab?: string; who?: string; chore?: string; area?: string; person?: string }> }) {
  const me = await requireAdminPage();
  const sp = await searchParams;
  const tab = sp.tab === "all" || sp.tab === "history" ? sp.tab : "week";
  const data = await loadChores();
  const nameOf = (id: number | null) => (id ? (data.users.find((u) => u.id === id)?.name ?? null) : null);
  const who = sp.who === "mine" || sp.who === "unassigned" ? sp.who : "all";
  const href = (t: string, extra: Record<string, string> = {}) => `/chores?${new URLSearchParams({ tab: t, ...extra }).toString()}`;

  return (
    <>
      <PageHeader title="Chores" subtitle="House maintenance and recurring jobs. Only admins can see this." actions={<Link className="btn" href="/chores/import">Import a list</Link>} />
      <nav className="mb-4 flex gap-1 border-b border-line" aria-label="Chores sections">
        {TABS.map(([key, label]) => (
          <Link key={key} href={href(key)} className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === key ? "border-brand text-brand" : "border-transparent text-muted hover:text-walnut"}`} aria-current={tab === key ? "page" : undefined}>{label}</Link>
        ))}
      </nav>

      {tab === "week" && (() => {
        const visible = data.items.filter((i) => (who === "mine" ? i.assigneeId === me.id : who === "unassigned" ? i.assigneeId == null : true));
        return (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter">
              {([["all", "Everyone"], ["mine", "Mine"], ["unassigned", "Unassigned"]] as const).map(([k, l]) => (
                <Link key={k} href={href("week", k === "all" ? {} : { who: k })} className={`btn btn-sm ${who === k ? "btn-primary" : ""}`}>{l}</Link>
              ))}
            </div>
            {visible.length === 0 ? (
              <Empty>Nothing due this week. 🎉</Empty>
            ) : (
              GROUPS.map(([g, label]) => {
                const list = visible.filter((i: TodoItem) => i.group === g);
                if (!list.length) return null;
                return (
                  <Section key={g} title={`${label} (${list.length})`}>
                    <ul className="divide-y divide-line">{list.map((i) => <TodoRow key={i.key} item={i} assignee={nameOf(i.assigneeId)} />)}</ul>
                  </Section>
                );
              })
            )}
            {data.states.filter((s) => s.due.state === "snoozed").length > 0 && (
              <Section title="Snoozed">
                <ul className="divide-y divide-line text-sm">
                  {data.states.filter((s) => s.due.state === "snoozed").map((s) => (
                    <li key={s.chore.id} className="flex items-center justify-between gap-2 py-2">
                      <span>{s.chore.title} <span className="text-muted">· back {s.due.dueDay ? fmtKey(s.due.dueDay) : ""}</span></span>
                      <form action={unsnoozeChore}><Hidden name="id" value={s.chore.id} /><button className="btn btn-sm">Bring back</button></form>
                    </li>
                  ))}
                </ul>
              </Section>
            )}
          </div>
        );
      })()}

      {tab === "all" && (() => {
        const legacy = [...new Set(data.chores.filter((c) => !c.roomId && c.area?.trim()).map((c) => c.area!.trim()))].sort();
        const roomNameOf = new Map(data.rooms.map((r) => [r.id, r.name]));
        const items: ChoreCardItem[] = data.states.map((s) => {
          const c = s.chore;
          const values: ChoreFormValues = {
            id: c.id, title: c.title, description: c.description ?? "", area: c.area ?? "", roomId: c.roomId, category: c.category, assigneeUserId: c.assigneeUserId,
            scheduleType: c.scheduleType, recurrence: c.recurrence ?? "weekly", weekdays: c.weekdays, intervalCount: c.intervalCount, intervalUnit: c.intervalUnit ?? "days",
            dayOfMonth: c.dayOfMonth, weekOfMonth: c.weekOfMonth, monthOfYear: c.monthOfYear, startDate: c.startDate ?? "", dueDate: c.dueDate ?? "", activeMonths: c.activeMonths,
            estimatedMinutes: c.estimatedMinutes, avoidWhenGuests: c.avoidWhenGuests, active: c.active, notes: c.notes ?? "", checklist: c.checklist,
          };
          const next = !c.active ? "inactive" : s.due.state === "done" ? "done" : s.due.dueDay ? `${s.due.state === "overdue" ? "overdue since" : "next"} ${fmtKey(s.due.dueDay)}` : "";
          const assignee = nameOf(c.assigneeUserId);
          return {
            id: `c${c.id}`,
            area: c.roomId && roomNameOf.get(c.roomId) ? (roomNameOf.get(c.roomId) as string) : coveredRoomIds(null, c.checklist).length > 1 ? "Several rooms" : c.area?.trim() ? `Legacy area: ${c.area.trim()}` : "Not tied to a room",
            values,
            summary: (
              <div className="flex items-start gap-2">
                <Initial name={assignee} />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-semibold text-walnut">{c.title}</span>
                    {!c.active && <span className="badge bg-muted/15 text-muted">inactive</span>}
                    {s.due.state === "overdue" && <span className="badge bg-danger/15 text-danger">overdue</span>}
                    {s.due.state === "snoozed" && <span className="badge bg-muted/15 text-muted">snoozed</span>}
                    {c.avoidWhenGuests && <span title="Avoid when guests are staying" aria-label="Avoid when guests are staying">🙈</span>}
                  </div>
                  <p className="truncate text-sm text-muted">{describeSchedule(c)}{next ? ` · ${next}` : ""}{c.checklist.length ? ` · ${c.checklist.length} item${c.checklist.length === 1 ? "" : "s"}` : ""}{!c.roomId && coveredRoomIds(null, c.checklist).length > 1 ? ` · ${coveredRoomIds(null, c.checklist).map((id) => roomNameOf.get(id)).filter(Boolean).join(", ")}` : ""}</p>
                </div>
              </div>
            ),
            deleteForm: <form action={deleteChore}><Hidden name="id" value={c.id} /><ConfirmButton message={`Delete ${c.title} and its history?`}>Delete chore</ConfirmButton></form>,
          };
        });
        return (
          <>
            {legacy.length > 0 && (
              <div className="card mb-4 border-amber/50 p-3 text-sm" data-testid="legacy-areas">
                <p className="font-medium text-walnut">{legacy.length} chore area{legacy.length === 1 ? "" : "s"} still use the old free-text label: {legacy.join(", ")}.</p>
                <form action={createSpacesFromAreas} className="mt-2 flex flex-wrap items-center gap-2">
                  <input type="hidden" name="confirm" value="yes" />
                  <ConfirmButton message={`Create a space for each of these areas (${legacy.join(", ")}) and move their chores onto them?`} className="btn btn-sm">Create spaces from areas</ConfirmButton>
                  <span className="text-xs text-muted">Nothing changes until you confirm. You can also reassign chores one by one.</span>
                </form>
              </div>
            )}
            <ChoresAll items={items} options={{ areas: [], rooms: data.rooms.filter((r) => r.kind !== "external").map((r) => ({ id: r.id, name: r.name, kind: r.kind as "house" | "space", floor: r.floor })), admins: data.admins.map((a) => ({ id: a.id, name: a.name })) }} />
          </>
        );
      })()}

      {tab === "history" && (() => {
        const choreById = new Map(data.chores.map((c) => [c.id, c]));
        const rows = data.completions.filter((c) => {
          const ch = choreById.get(c.choreId);
          if (sp.chore && String(c.choreId) !== sp.chore) return false;
          if (sp.area && (ch?.area ?? "") !== sp.area) return false;
          if (sp.person && String(c.doneByUserId ?? "") !== sp.person) return false;
          return true;
        });
        const areas = [...new Set(data.chores.map((c) => c.area).filter((a): a is string => !!a))].sort();
        const byMonth = new Map<string, number>();
        for (const r of rows) if (!r.skipped && r.cost != null) byMonth.set(fmt(r.doneAt, data.tz, "yyyy-MM"), (byMonth.get(fmt(r.doneAt, data.tz, "yyyy-MM")) ?? 0) + Number(r.cost));
        const months = [...byMonth.entries()].sort(([a], [b]) => b.localeCompare(a));
        const money = (n: number) => `$${n.toFixed(2)}`;
        return (
          <div className="space-y-4">
            <form className="flex flex-wrap items-end gap-2" action="/chores">
              <input type="hidden" name="tab" value="history" />
              <label className="text-xs text-muted">Chore<select name="chore" className="input" defaultValue={sp.chore ?? ""}><option value="">All</option>{data.chores.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>
              <label className="text-xs text-muted">Area<select name="area" className="input" defaultValue={sp.area ?? ""}><option value="">All</option>{areas.map((a) => <option key={a} value={a}>{a}</option>)}</select></label>
              <label className="text-xs text-muted">Person<select name="person" className="input" defaultValue={sp.person ?? ""}><option value="">All</option>{data.admins.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
              <button className="btn btn-sm">Filter</button>
            </form>
            {months.length > 0 && (
              <Section title="Spending by month">
                <ul className="divide-y divide-line text-sm" data-testid="cost-by-month">
                  {months.map(([m, total]) => <li key={m} className="flex justify-between py-1.5"><span>{fmt(new Date(`${m}-15T12:00:00Z`), "UTC", "MMMM yyyy")}</span><span className="font-medium">{money(total)}</span></li>)}
                </ul>
              </Section>
            )}
            <Section title={`Completed (${rows.length})`}>
              {rows.length === 0 ? <Empty>Nothing in the history yet.</Empty> : (
                <ul className="divide-y divide-line" data-testid="history-list">
                  {rows.map((r) => {
                    const ch = choreById.get(r.choreId);
                    return (
                      <li key={r.id} className="flex items-start justify-between gap-3 py-2.5">
                        <div className="min-w-0">
                          <div className="font-medium text-walnut">{ch?.title ?? "Deleted chore"} {r.skipped && <span className="badge bg-muted/15 text-muted">skipped</span>}</div>
                          <p className="text-xs text-muted">{fmt(r.doneAt, data.tz, "EEE MMM d, h:mm a")}{nameOf(r.doneByUserId) ? ` · ${nameOf(r.doneByUserId)}` : ""}{ch?.area ? ` · ${ch.area}` : ""}{r.cost != null ? ` · ${money(Number(r.cost))}` : ""}</p>
                          {r.note && !r.skipped && <p className="text-sm">{r.note}</p>}
                        </div>
                        <form action={deleteChoreCompletion}><Hidden name="id" value={r.id} /><ConfirmButton message="Remove this entry?" className="btn btn-sm">Remove</ConfirmButton></form>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Section>
          </div>
        );
      })()}
    </>
  );
}
