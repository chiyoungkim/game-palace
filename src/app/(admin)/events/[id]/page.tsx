import Link from "next/link";
import { notFound } from "next/navigation";
import { cancelOccurrence, cancelSeries, restoreOccurrence, saveOccurrence, setEventStatus } from "@/app/actions/events";
import { ActionForm, ConfirmButton, Submit } from "@/components/client";
import { Badge, Field, Hidden, PageHeader, Section } from "@/components/ui";
import { getDb, schema } from "@/db";
import { eq } from "drizzle-orm";
import { requireAdminPage } from "@/lib/authz";
import { SplitButton } from "@/components/SplitButton";
import { eventLink } from "@/lib/integration/split-data";
import { ensureSettings } from "@/lib/data";
import { fmtRange } from "@/lib/format";
import { loadEventWithOverrides, toOverride, toSeries } from "@/lib/occurrences";
import { describeRecurrence, expandOccurrences, nextOccurrence, occurrenceAt } from "@/lib/recurrence";
import { toInputValue } from "@/lib/time";
import { EventRsvps } from "@/components/EventRsvps";

export default async function EventDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ o?: string }> }) {
  const me = await requireAdminPage();
  const { id } = await params;
  const sp = await searchParams;
  const { event, overrides } = await loadEventWithOverrides(Number(id));
  if (!event) notFound();
  const tz = (await ensureSettings()).timezone;
  const db = await getDb();
  const gameLinks = await db.select({ name: schema.games.name }).from(schema.eventGames).innerJoin(schema.games, eq(schema.games.id, schema.eventGames.gameId)).where(eq(schema.eventGames.eventId, event.id));
  const series = toSeries(event);
  const ovr = overrides.map(toOverride);
  const recurring = event.recurrence !== "none";

  if (!recurring) {
    return (
      <>
        <PageHeader title={event.title} subtitle={fmtRange(event.startAt, event.endAt, tz)} />
        <Section title="Event">
          <div className="mb-3 flex gap-1.5"><Badge tone={event.status} /><Badge tone={event.visibility} /></div>
          {event.description && <p className="mb-2 text-sm">{event.description}</p>}
          {gameLinks.length > 0 && <p className="mb-2 text-sm text-muted">🎲 {gameLinks.map((g) => g.name).join(", ")}</p>}
          <div className="flex flex-wrap gap-2">
            <Link href={`/events?edit=${event.id}`} className="btn btn-sm">Edit</Link>
            {event.status !== "cancelled" ? (
              <form action={setEventStatus}><Hidden name="id" value={event.id} /><input type="hidden" name="status" value="cancelled" /><ConfirmButton message="Cancel this event?">Cancel event</ConfirmButton></form>
            ) : (
              <form action={setEventStatus}><Hidden name="id" value={event.id} /><input type="hidden" name="status" value="confirmed" /><button className="btn btn-sm">Reinstate</button></form>
            )}
            <SplitButton href={event.status === "confirmed" ? await eventLink(me, event.id, event.startAt) : null} />
            <Link href="/events" className="btn btn-sm">Back to events</Link>
          </div>
        </Section>
        <div className="mt-4"><EventRsvps eventId={event.id} occurrenceStart={event.startAt} expected={event.expectedHeadcount} /></div>
      </>
    );
  }

  const target = sp.o ? new Date(sp.o) : (nextOccurrence(series, ovr, new Date(), tz)?.originalStart ?? event.startAt);
  if (Number.isNaN(target.getTime())) notFound();
  const occ = occurrenceAt(series, ovr, target, tz);
  if (!occ) notFound();
  const iso = occ.originalStart.toISOString();
  const cancelled = occ.status === "cancelled";
  // neighbouring occurrences for quick navigation
  const around = expandOccurrences(series, ovr, { from: new Date(occ.originalStart.getTime() - 120 * 86400_000), to: new Date(occ.originalStart.getTime() + 120 * 86400_000) }, tz, { includeCancelled: true });
  const i = around.findIndex((x) => x.originalStart.getTime() === occ.originalStart.getTime());
  const prev = around[i - 1];
  const next = around[i + 1];
  return (
    <>
      <PageHeader title={occ.title} subtitle={`${fmtRange(occ.startAt, occ.endAt, tz)}${cancelled ? " · cancelled" : ""}`} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="This occurrence">
          <div className="mb-3 flex flex-wrap gap-1.5">
            <span className="badge bg-brand/15 text-brand">repeats</span>
            <Badge tone={cancelled ? "cancelled" : event.status} />
            <Badge tone={event.visibility} />
            {occ.status === "modified" && <span className="badge bg-amber/20 text-walnut">edited</span>}
          </div>
          <p className="mb-2 text-sm text-muted">{describeRecurrence(event, tz)}</p>
          {occ.description && <p className="mb-2 text-sm">{occ.description}</p>}
          {gameLinks.length > 0 && <p className="mb-2 text-sm text-muted">🎲 {gameLinks.map((g) => g.name).join(", ")}</p>}
          <div className="mb-3 flex flex-wrap gap-2 text-sm">
            {prev && <Link className="btn btn-sm" href={`/events/${event.id}?o=${encodeURIComponent(prev.originalStart.toISOString())}`}>← Previous</Link>}
            {next && <Link className="btn btn-sm" href={`/events/${event.id}?o=${encodeURIComponent(next.originalStart.toISOString())}`}>Next →</Link>}
          </div>
          <div className="flex flex-wrap gap-2" data-testid="occurrence-actions">
            {cancelled ? (
              <form action={restoreOccurrence}><Hidden name="id" value={event.id} /><input type="hidden" name="originalStart" value={iso} /><button className="btn btn-sm">Restore this occurrence</button></form>
            ) : (
              <form action={cancelOccurrence}><Hidden name="id" value={event.id} /><input type="hidden" name="originalStart" value={iso} /><ConfirmButton message="Cancel just this occurrence?">Cancel this occurrence</ConfirmButton></form>
            )}
            <Link href={`/events?edit=${event.id}`} className="btn btn-sm">Edit whole series</Link>
            <form action={cancelSeries}><Hidden name="id" value={event.id} /><ConfirmButton message="Cancel the series from the next occurrence on? Past occurrences stay.">Cancel series</ConfirmButton></form>
            <SplitButton href={!cancelled && event.status === "confirmed" ? await eventLink(me, event.id, occ.originalStart) : null} />
          </div>
        </Section>
        <Section title="Edit this occurrence">
          <ActionForm action={saveOccurrence} className="space-y-3">
            <Hidden name="id" value={event.id} />
            <input type="hidden" name="originalStart" value={iso} />
            <Field label="Title"><input name="title" className="input" defaultValue={occ.title} /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Starts"><input type="datetime-local" name="startAt" className="input" required defaultValue={toInputValue(occ.startAt, tz)} /></Field>
              <Field label="Ends"><input type="datetime-local" name="endAt" className="input" required defaultValue={toInputValue(occ.endAt, tz)} /></Field>
              <Field label="Expected headcount"><input type="number" min={0} name="expectedHeadcount" className="input" defaultValue={occ.expectedHeadcount ?? ""} /></Field>
            </div>
            <Field label="Description"><textarea name="description" rows={2} className="input" defaultValue={occ.description ?? ""} /></Field>
            <div className="flex gap-2"><Submit>Save this occurrence</Submit><Link href="/events" className="btn">Back to events</Link></div>
          </ActionForm>
        </Section>
        <EventRsvps eventId={event.id} occurrenceStart={occ.originalStart} expected={occ.expectedHeadcount} />
      </div>
    </>
  );
}
