import Link from "next/link";
import { requireAdminPage } from "@/lib/authz";
import { deleteEvent, setEventStatus } from "@/app/actions/events";
import { ConfirmButton } from "@/components/client";
import { EventForm, emptyEvent, type EventFormValues } from "@/components/EventForm";
import { Badge, Empty, Hidden, PageHeader, Section } from "@/components/ui";
import { getDb, schema } from "@/db";
import { loadHouse } from "@/lib/data";
import { fmtDay, fmtShort } from "@/lib/format";
import { occHref, toSeries, toOverride, groupOverrides } from "@/lib/occurrences";
import { describeRecurrence, nextOccurrence } from "@/lib/recurrence";
import { toInputValue } from "@/lib/time";

export default async function EventsPage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  await requireAdminPage();
  const sp = await searchParams;
  const house = await loadHouse();
  const db = await getDb();
  const games = await db.select().from(schema.games);
  const links = await db.select().from(schema.eventGames);
  const tz = house.settings.timezone;
  const now = new Date();
  const byEvent = groupOverrides(house.overrides);
  const editing = sp.edit ? house.events.find((e) => e.id === Number(sp.edit)) : undefined;
  const initial: EventFormValues = editing
    ? {
        id: editing.id, title: editing.title, kind: editing.kind, startAt: toInputValue(editing.startAt, tz), endAt: toInputValue(editing.endAt, tz),
        expectedHeadcount: editing.expectedHeadcount, visibility: editing.visibility, description: editing.description ?? "",
        recurrence: editing.recurrence, recurrenceEndsOn: editing.recurrenceEndsOn ?? "", recurrenceCount: editing.recurrenceCount,
        gameIds: links.filter((l) => l.eventId === editing.id).map((l) => l.gameId),
      }
    : emptyEvent;
  const rows = house.events.map((e) => {
    const series = toSeries(e);
    const ovr = (byEvent.get(e.id) ?? []).map(toOverride);
    const next = e.recurrence === "none" ? null : nextOccurrence(series, ovr, now, tz);
    const sortKey = e.recurrence === "none" ? e.startAt.getTime() : (next?.startAt.getTime() ?? 0);
    const upcoming = e.recurrence === "none" ? e.endAt > now : !!next;
    return { e, next, sortKey, upcoming };
  });
  const upcoming = rows.filter((r) => r.upcoming && r.e.status !== "cancelled").sort((a, b) => a.sortKey - b.sortKey);
  const past = rows.filter((r) => !upcoming.includes(r)).sort((a, b) => b.sortKey - a.sortKey);
  const renderRow = ({ e, next }: (typeof rows)[number]) => {
    const g = links.filter((l) => l.eventId === e.id).map((l) => games.find((x) => x.id === l.gameId)?.name).filter(Boolean);
    const recurring = e.recurrence !== "none";
    return (
      <li key={e.id} className="py-3" data-testid={recurring ? "event-series" : "event-oneoff"}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link href={recurring && next ? occHref("/events", e.id, next.originalStart) : `/events/${e.id}`} className="font-semibold text-walnut hover:underline">{e.title}</Link>
          <div className="flex items-center gap-1.5">
            {recurring && <span className="badge bg-brand/15 text-brand">repeats</span>}
            <Badge tone={e.status} /><Badge tone={e.visibility} /><span className="badge bg-muted/15 text-muted">{e.kind.replace("_", " ")}</span>
          </div>
        </div>
        {recurring ? (
          <>
            <div className="text-sm text-muted">{describeRecurrence(e, tz)}</div>
            {next && <div className="text-sm text-walnut">Next: {fmtDay(next.startAt, tz)}</div>}
          </>
        ) : (
          <div className="text-sm text-muted">{fmtShort(e.startAt, tz)} → {fmtShort(e.endAt, tz)}{e.expectedHeadcount ? ` · ${e.expectedHeadcount} people` : ""}</div>
        )}
        {e.description && <p className="mt-1 text-sm">{e.description}</p>}
        {g.length > 0 && <p className="mt-1 text-sm text-muted">🎲 {g.join(", ")}</p>}
        <div className="mt-2 flex flex-wrap gap-2">
          <a href={`/events?edit=${e.id}`} className="btn btn-sm">{recurring ? "Edit series" : "Edit"}</a>
          {!recurring && (e.status !== "cancelled" ? (
            <form action={setEventStatus}><Hidden name="id" value={e.id} /><input type="hidden" name="status" value="cancelled" /><ConfirmButton message="Cancel this event?">Cancel</ConfirmButton></form>
          ) : (
            <form action={setEventStatus}><Hidden name="id" value={e.id} /><input type="hidden" name="status" value="confirmed" /><button className="btn btn-sm">Reinstate</button></form>
          ))}
          <form action={deleteEvent}><Hidden name="id" value={e.id} /><ConfirmButton message={recurring ? "Delete this whole series, including past occurrences?" : "Delete this event?"}>Delete</ConfirmButton></form>
        </div>
      </li>
    );
  };
  return (
    <>
      <PageHeader title="Events" subtitle="Game nights, D&D sessions, parties and activities. Recurring events show once here; click one to manage a single occurrence." />
      <div className="grid gap-4 lg:grid-cols-5">
        <div className="space-y-4 lg:col-span-3">
          <Section title="Upcoming & recurring">
            {upcoming.length === 0 ? <Empty>No upcoming events.</Empty> : <ul className="divide-y divide-line">{upcoming.map(renderRow)}</ul>}
          </Section>
          {past.length > 0 && (
            <Section title="Past & cancelled">
              <ul className="divide-y divide-line">{past.map(renderRow)}</ul>
            </Section>
          )}
        </div>
        <Section title={editing ? (editing.recurrence !== "none" ? "Edit whole series" : "Edit event") : "Add event"} className="lg:col-span-2 lg:self-start">
          <EventForm key={editing?.id ?? "new"} initial={initial} games={games.map((g) => ({ id: g.id, name: g.name }))} cancelHref={editing ? "/events" : undefined} />
        </Section>
      </div>
    </>
  );
}
