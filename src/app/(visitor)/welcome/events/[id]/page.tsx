import Link from "next/link";
import { notFound } from "next/navigation";
import { GoingLine, RsvpButtons } from "@/components/Rsvp";
import { requireUserPage } from "@/lib/authz";
import { SplitButton } from "@/components/SplitButton";
import { eventLink } from "@/lib/integration/split-data";
import { ensureSettings } from "@/lib/data";
import { fmtRange } from "@/lib/format";
import { loadGuestEvent } from "@/lib/portal-data";

/** Public confirmed occurrences only; anything private, proposed or cancelled is a 404. */
export default async function VisitorEventPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ o?: string }> }) {
  const user = await requireUserPage();
  const { id } = await params;
  const sp = await searchParams;
  const eid = Number(id);
  if (!Number.isInteger(eid)) notFound();
  const tz = (await ensureSettings()).timezone;
  if (sp.o && Number.isNaN(new Date(sp.o).getTime())) notFound();
  const d = await loadGuestEvent({ id: user.id, role: user.role, name: user.name }, eid, sp.o ?? null, new Date());
  if (!d) notFound();
  const { ev } = d;
  return (
    <div className="space-y-4">
      <Link href="/welcome/events" className="text-sm text-brand hover:underline">← Events</Link>
      <h1 className="text-2xl font-semibold text-walnut sm:text-3xl">{ev.title}</h1>
      <p className="text-muted">{fmtRange(ev.startAt, ev.endAt, tz)}{ev.recurring ? " · repeats" : ""}</p>
      <p className="text-sm capitalize text-muted">{ev.kind.replace("_", " ")}</p>
      {d.games.length > 0 && <p className="text-sm">🎲 {d.games.join(", ")}</p>}
      <div className="card space-y-2 p-4">
        <RsvpButtons ev={ev} />
        <GoingLine ev={ev} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Link className="btn btn-primary" href={`/request?event=${encodeURIComponent(`${ev.eventId}@${ev.occ}`)}&arrive=${ev.startAt.toISOString().slice(0, 10)}`}>Stay for this</Link>
        <SplitButton href={await eventLink(user, ev.eventId, new Date(ev.occ))} className="btn" />
      </div>
    </div>
  );
}
