import Link from "next/link";
import { createSpacesFromAreas, deleteChore, deleteChoreCompletion, toggleChoreItem, unsnoozeChore } from "@/app/actions/chores";
import { ConfirmButton } from "@/components/client";
import { depTarget } from "@/lib/chore-deps";
import { ChoresAll, type ChoreCardItem, type ChoreFormValues } from "@/components/ChoresAll";
import { Initial, TodoRow } from "@/components/TodoRow";
import { Empty, Hidden, PageHeader, Section } from "@/components/ui";
import { requireAdminPage } from "@/lib/authz";
import { SplitButton } from "@/components/SplitButton";
import { adminOnlyLink } from "@/lib/integration/split-data";
import { coveredRoomIds } from "@/lib/chore-checklist";
import { describeSchedule, fmtKey } from "@/lib/chores";
import { loadChores, type TodoGroup, type TodoItem } from "@/lib/chores-data";
import { dayKey, fmt } from "@/lib/time";
import { TickingAs } from "@/components/CreditSelect";
import { PointsForms } from "@/components/PointsForms";
import { reassignCredit } from "@/app/actions/gpp";
import { reassignItemCredit } from "@/app/actions/chores";
import { loadPointsOverview } from "@/lib/gpp-data";
import { rewardsText } from "@/lib/gpp";
import { GuestCleaning } from "@/components/GuestCleaning";
import { setTaskStatus } from "@/app/actions/house";
import { CLEANING_TAG } from "@/lib/chores-data";

const TABS = [["week", "This week"], ["all", "All chores"], ["cleaning", "Guest cleaning"], ["history", "History"], ["points", "Points"]] as const;
const GROUPS: [TodoGroup, string][] = [["overdue", "Overdue"], ["today", "Today"], ["week", "Later this week"]];

function CreditForm({ type, id, current, people }: { type: "chore_completion" | "cleaning_task"; id: number; current: number | null; people: { id: number; name: string }[] }) {
  if (people.length === 0) return null;
  return (
    <form action={reassignCredit} className="mt-1 flex items-center gap-1.5 text-xs text-muted" data-testid="credit-form">
      <input type="hidden" name="type" value={type} /><input type="hidden" name="id" value={id} />
      <label className="flex items-center gap-1">Credited to <select name="credit" defaultValue={current ? String(current) : "none"} className="input w-auto py-0.5 text-xs">{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}<option value="none">No one</option></select></label>
      <button className="btn btn-sm py-0.5 text-xs">Change</button>
    </form>
  );
}

export const metadata = { title: "Chores · Game Palace" };

export default async function ChoresPage({ searchParams }: { searchParams: Promise<{ show?: string; tab?: string; who?: string; chore?: string; area?: string; person?: string }> }) {
  const me = await requireAdminPage();
  const sp = await searchParams;
  const tab = sp.tab === "all" || sp.tab === "history" || sp.tab === "cleaning" || sp.tab === "points" ? sp.tab : "week";
  const data = await loadChores();
  const gppPeople = data.users.filter((u) => u.gppEnabled && !u.disabled).map((u) => ({ id: u.id, name: u.name }));
  const nameOf = (id: number | null) => (id ? (data.users.find((u) => u.id === id)?.name ?? null) : null);
  const who = sp.who === "mine" || sp.who === "unassigned" ? sp.who : "all";
  const href = (t: string, extra: Record<string, string> = {}) => `/chores?${new URLSearchParams({ tab: t, ...extra }).toString()}`;

  return (
    <>
      <PageHeader title="Chores" subtitle="House jobs, guest cleaning and recurring chores in one place. Only admins can see this." actions={<Link className="btn" href="/chores/import">Import a list</Link>} />
      <nav className="mb-4 flex gap-1 border-b border-line" aria-label="Chores sections">
        {TABS.map(([key, label]) => (
          <Link key={key} href={href(key)} className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === key ? "border-brand text-brand" : "border-transparent text-muted hover:text-walnut"}`} aria-current={tab === key ? "page" : undefined}>{label}</Link>
        ))}
      </nav>

      {tab === "week" && (() => {
        const visible = data.items.filter((i) => (who === "mine" ? i.assigneeId === me.id : who === "unassigned" ? i.assigneeId == null : true));
        return (
          <div className="max-w-[1100px] space-y-4" data-testid="week-list">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter">
              {([["all", "Everyone"], ["mine", "Mine"], ["unassigned", "Unassigned"]] as const).map(([k, l]) => (
                <Link key={k} href={href("week", k === "all" ? {} : { who: k })} className={`btn btn-sm ${who === k ? "btn-primary" : ""}`}>{l}</Link>
              ))}
              <span className="ml-auto"><TickingAs people={gppPeople} meId={me.id} /></span>
            </div>
            {visible.length === 0 ? (
              <Empty>Nothing due this week. 🎉</Empty>
            ) : (
              GROUPS.map(([g, label]) => {
                const list = visible.filter((i: TodoItem) => i.group === g);
                if (!list.length) return null;
                return (
                  <Section key={g} title={`${label} (${list.length})${list.reduce((n, i) => n + (i.minutes ?? 0), 0) ? ` · ${list.reduce((n, i) => n + (i.minutes ?? 0), 0)} min` : ""}`}>
                    <ul className="divide-y divide-line">{list.map((i) => <TodoRow key={i.key} item={i} assignee={nameOf(i.assigneeId)} people={gppPeople} meId={me.id} />)}</ul>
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

      {tab === "points" && await (async () => {
        const o = await loadPointsOverview();
        const today = fmt(new Date(), data.tz, "yyyy-MM-dd");
        const ranked = [...o.cards].sort((a, b) => b.week - a.week || b.balance - a.balance);
        return (
          <div className="space-y-4" data-testid="points-tab">
            {o.cards.length === 0 ? (
              <Empty>Nobody earns Game Palace Points yet. Turn it on for a person under People → Edit → &quot;Earns Game Palace Points (GPP)&quot;.</Empty>
            ) : (
              <>
                <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="points-cards">
                  {o.cards.map((c) => (
                    <li key={c.id} className="card p-4" data-testid="points-card">
                      <div className="flex items-baseline justify-between gap-2"><h3 className="font-semibold text-walnut">{c.name}</h3><span className="text-2xl font-bold text-brand" data-testid="points-balance">{c.balance} <span className="text-xs font-medium text-muted">GPP</span></span></div>
                      <dl className="mt-2 grid grid-cols-3 gap-2 text-center text-xs text-muted">
                        <div><dt>This week</dt><dd className="text-sm font-semibold text-walnut">{c.week}</dd></div>
                        <div><dt>This month</dt><dd className="text-sm font-semibold text-walnut">{c.month}</dd></div>
                        <div><dt>All time</dt><dd className="text-sm font-semibold text-walnut">{c.all}</dd></div>
                      </dl>
                    </li>
                  ))}
                </ul>
                <PointsForms people={o.cards.map((c) => ({ id: c.id, name: c.name, balance: c.balance }))} rewards={o.rewards} today={today} allowNegative={!!o.settings?.gppAllowNegative} />
                <Section title="Leaderboard (this week)">
                  <ol className="divide-y divide-line text-sm" data-testid="leaderboard">
                    {ranked.map((c, i) => <li key={c.id} className="flex justify-between py-1.5"><span>{i + 1}. {c.name}</span><span className="font-medium">{c.week} GPP</span></li>)}
                  </ol>
                </Section>
                <Section title="Recent activity">
                  {o.recent.length === 0 ? <Empty>Nothing yet.</Empty> : (
                    <ul className="divide-y divide-line text-sm" data-testid="points-activity">
                      {o.recent.map((r) => (
                        <li key={r.id} className="flex items-start justify-between gap-3 py-2">
                          <span className="min-w-0"><span className="font-medium">{o.nameOf.get(r.userId)}</span> <span className="text-muted">· {r.kind}{r.note ? ` · ${r.note}` : ""} · {fmt(r.createdAt, data.tz, "MMM d, h:mm a")}</span></span>
                          <span className={`shrink-0 font-semibold ${r.delta < 0 ? "text-danger" : "text-moss"}`}>{r.delta > 0 ? "+" : ""}{r.delta}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
              </>
            )}
            <p className="text-xs text-muted">Points mode, defaults and rewards are in <Link className="link" href="/settings">Settings</Link>. {o.rewards.length ? `Rewards: ${rewardsText(o.rewards).replace(/\n/g, "; ")}` : ""}</p>
          </div>
        );
      })()}

      {tab === "cleaning" && <GuestCleaning showDone={sp.show === "all"} />}

      {tab === "all" && (() => {
        const legacy = [...new Set(data.chores.filter((c) => !c.roomId && c.area?.trim()).map((c) => c.area!.trim()))].sort();
        const roomNameOf = new Map(data.rooms.map((r) => [r.id, r.name]));
        const items: ChoreCardItem[] = data.states.map((s) => {
          const c = s.chore;
          const values: ChoreFormValues = {
            id: c.id, title: c.title, description: c.description ?? "", area: c.area ?? "", roomId: c.roomId, category: c.category, assigneeUserId: c.assigneeUserId,
            scheduleType: c.scheduleType, recurrence: c.recurrence ?? "weekly", weekdays: c.weekdays, intervalCount: c.intervalCount, intervalUnit: c.intervalUnit ?? "days",
            dayOfMonth: c.dayOfMonth, weekOfMonth: c.weekOfMonth, monthOfYear: c.monthOfYear, startDate: c.startDate ?? "", dueDate: c.dueDate ?? "", activeMonths: c.activeMonths,
            estimatedMinutes: c.estimatedMinutes, points: c.points, pointsPerItem: c.pointsPerItem, avoidWhenGuests: c.avoidWhenGuests, active: c.active, notes: c.notes ?? "", checklist: c.checklist,
            deps: data.deps.filter((d) => d.choreId === c.id).map((d) => ({ itemId: d.itemId, target: depTarget(d) })),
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
            <ChoresAll items={items} options={{ pointsMode: data.settings.pointsMode === "per_chore" ? "per_chore" : "per_item", defaultPoints: data.settings.defaultPoints, areas: [], rooms: data.rooms.filter((r) => r.kind !== "external").map((r) => ({ id: r.id, name: r.name, kind: r.kind as "house" | "space", floor: r.floor })), admins: data.admins.map((a) => ({ id: a.id, name: a.name })), depTargets: data.chores.flatMap((c) => [{ value: String(c.id), label: c.title, choreId: c.id }, ...c.checklist.map((i) => ({ value: `${c.id}:${i.id}`, label: `${c.title} › ${i.text}`, choreId: c.id }))]) }} />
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
        const cleaningRows = sp.chore || sp.person || sp.area ? [] : data.doneTasks.slice(0, 100);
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
            <Section title={`Completed (${rows.length + cleaningRows.length})`}>
              {rows.length + cleaningRows.length === 0 ? <Empty>Nothing in the history yet.</Empty> : (
                <ul className="divide-y divide-line" data-testid="history-list">
                  {cleaningRows.map((t) => (
                    <li key={`t${t.id}`} className="flex items-start justify-between gap-3 py-2.5" data-testid="history-cleaning">
                      <div className="min-w-0">
                        <div className="font-medium text-walnut">{t.title} <span className="badge bg-brand/15 text-brand">{CLEANING_TAG[t.kind] ?? "Cleaning"}</span></div>
                        <CreditForm type="cleaning_task" id={t.id} current={t.creditedUserId} people={gppPeople} />
                        <p className="text-xs text-muted">{t.doneAt ? fmt(t.doneAt, data.tz, "EEE MMM d, h:mm a") : ""}{t.roomId ? ` · ${data.rooms.find((r) => r.id === t.roomId)?.name ?? ""}` : ""}</p>
                      </div>
                      <form action={setTaskStatus}><Hidden name="id" value={t.id} /><input type="hidden" name="status" value="todo" /><button className="btn btn-sm">Reopen</button></form>
                    </li>
                  ))}
                  {rows.map((r) => {
                    const ch = choreById.get(r.choreId);
                    return (
                      <li key={r.id} className="flex items-start justify-between gap-3 py-2.5">
                        <div className="min-w-0">
                          <div className="font-medium text-walnut">{ch?.title ?? "Deleted chore"} {r.skipped && <span className="badge bg-muted/15 text-muted">skipped</span>}{r.autoCompleted && <span className="badge bg-moss/15 text-moss" data-testid="auto-badge">auto-completed</span>}</div>
                          <p className="text-xs text-muted">{fmt(r.doneAt, data.tz, "EEE MMM d, h:mm a")}{nameOf(r.doneByUserId) ? ` · ${nameOf(r.doneByUserId)}` : ""}{ch?.area ? ` · ${ch.area}` : ""}{r.cost != null ? ` · ${money(Number(r.cost))}` : ""}</p>
                          {r.note && !r.skipped && <p className="text-sm">{r.note}</p>}
                          {(() => {
                            if (r.skipped || !r.forDate || !ch || ch.checklist.length === 0) return null;
                            const ticks = data.progress.filter((p) => p.choreId === r.choreId && p.occurrenceKey === r.forDate && ch.checklist.some((i) => i.id === p.itemId));
                            const pts = (pid: number) => data.itemLedger.filter((l) => l.sourceId === pid).reduce((n, l) => n + l.delta, 0);
                            const per = new Map<number, number>();
                            for (const t of ticks) if (t.creditedUserId) per.set(t.creditedUserId, (per.get(t.creditedUserId) ?? 0) + pts(t.id));
                            if (r.creditedUserId && r.pointsAwarded) per.set(r.creditedUserId, (per.get(r.creditedUserId) ?? 0) + r.pointsAwarded);
                            const credited = ticks.filter((t) => t.creditedUserId);
                            if (per.size === 0 && credited.length === 0) return null;
                            return (
                              <details className="mt-1 text-xs" data-testid="item-credits">
                                <summary className="cursor-pointer text-muted" data-testid="item-credit-summary">{ch.title} — {fmt(new Date(`${r.forDate}T12:00:00Z`), "UTC", "EEE MMM d")}: {[...per.entries()].map(([u, n]) => `${nameOf(u) ?? "Someone"} ${n}`).join(" · ")}</summary>
                                <ul className="mt-1 space-y-1">
                                  {credited.map((t) => (
                                    <li key={t.id}>
                                      <form action={reassignItemCredit} className="flex flex-wrap items-center gap-1.5">
                                        <input type="hidden" name="id" value={t.id} />
                                        <span className="min-w-0 flex-1">{ch.checklist.find((i) => i.id === t.itemId)?.text} <span className="text-muted">({pts(t.id)} GPP)</span></span>
                                        <select name="credit" defaultValue={String(t.creditedUserId)} className="input w-auto py-0.5 text-xs" aria-label="Credited to">{gppPeople.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}<option value="none">No one</option></select>
                                        <button className="btn btn-sm py-0.5 text-xs">Change</button>
                                      </form>
                                    </li>
                                  ))}
                                </ul>
                              </details>
                            );
                          })()}
                          {r.autoCompleted && r.forDate && ch && ch.checklist.length > 0 && (
                            <details className="mt-1 text-xs" data-testid="auto-checklist">
                              <summary className="cursor-pointer text-muted">Checklist (untick an item to reopen this chore)</summary>
                              <ul className="mt-1 space-y-1">
                                {ch.checklist.map((i) => (
                                  <li key={i.id}>
                                    <form action={toggleChoreItem}>
                                      <Hidden name="id" value={ch.id} /><input type="hidden" name="occurrence" value={r.forDate as string} /><input type="hidden" name="itemId" value={i.id} />
                                      <button className="flex min-h-9 items-center gap-2 text-left" aria-pressed="true"><span aria-hidden className="grid size-5 place-items-center rounded border border-moss bg-moss text-white">✓</span>{i.text}</button>
                                    </form>
                                  </li>
                                ))}
                              </ul>
                            </details>
                          )}
                          {!r.skipped && <CreditForm type="chore_completion" id={r.id} current={r.creditedUserId} people={gppPeople} />}
                          {!r.skipped && r.cost != null && Number(r.cost) > 0 && <div className="mt-1"><SplitButton href={adminOnlyLink(me, "chore", r.id, ch?.title ?? "Chore", dayKey(r.doneAt, data.tz), Number(r.cost))} /></div>}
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
