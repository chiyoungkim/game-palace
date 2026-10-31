import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { requireUserPage } from "@/lib/authz";
import { ensureSettings } from "@/lib/data";
import { fmtRange } from "@/lib/format";
import { loadEventWithOverrides, toOverride, toSeries } from "@/lib/occurrences";
import { nextOccurrence, occurrenceAt } from "@/lib/recurrence";
import { buildVisitorEvent } from "@/lib/visitor";

export default async function VisitorEventPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ o?: string }> }) {
  await requireUserPage();
  const { id } = await params;
  const sp = await searchParams;
  const { event, overrides } = await loadEventWithOverrides(Number(id));
  if (!event) notFound();
  const tz = (await ensureSettings()).timezone;
  const series = toSeries(event);
  const ovr = overrides.map(toOverride);
  const start = sp.o ? new Date(sp.o) : event.recurrence === "none" ? event.startAt : (nextOccurrence(series, ovr, new Date(), tz)?.originalStart ?? event.startAt);
  if (Number.isNaN(start.getTime())) notFound();
  const occ = occurrenceAt(series, ovr, start, tz);
  const db = await getDb();
  const games = await db.select({ name: schema.games.name }).from(schema.eventGames).innerJoin(schema.games, eq(schema.games.id, schema.eventGames.gameId)).where(eq(schema.eventGames.eventId, event.id));
  const view = buildVisitorEvent(occ && { ...occ, event }, games.map((g) => g.name));
  if (!view) notFound();
  return (
    <div className="space-y-4">
      <Link href="/welcome" className="text-sm text-brand hover:underline">← Back</Link>
      <h1 className="text-3xl font-semibold text-walnut">{view.title}</h1>
      <p className="text-muted">{fmtRange(view.startAt, view.endAt, tz)}{view.recurring ? " · repeats" : ""}</p>
      <p className="text-sm capitalize text-muted">{view.kind.replace("_", " ")}</p>
      {view.games.length > 0 && <p className="text-sm">🎲 {view.games.join(", ")}</p>}
    </div>
  );
}
