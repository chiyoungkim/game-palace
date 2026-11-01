import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { Section } from "@/components/ui";

/** Admin-only RSVP list for one occurrence (full names) and headcount vs expected. Caller must be an admin page. */
export async function EventRsvps({ eventId, occurrenceStart, expected }: { eventId: number; occurrenceStart: Date; expected: number | null }) {
  const db = await getDb();
  const [rows, users] = await Promise.all([db.select().from(schema.eventRsvps).where(eq(schema.eventRsvps.eventId, eventId)), db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users)]);
  const name = new Map(users.map((u) => [u.id, u.name]));
  const mine = rows.filter((r) => r.occurrenceStart.getTime() === occurrenceStart.getTime());
  const by = (k: string) => mine.filter((r) => r.rsvp === k).map((r) => name.get(r.userId) ?? "Someone");
  const yes = by("yes");
  const maybe = by("maybe");
  const no = by("no");
  return (
    <Section title="RSVPs">
      <p className="text-sm" data-testid="rsvp-headcount">
        <b>{yes.length}</b> going{maybe.length ? ` + ${maybe.length} maybe` : ""}
        {expected != null && <> · expected {expected}{yes.length + maybe.length > expected ? " (over!)" : ""}</>}
      </p>
      <dl className="mt-2 space-y-1 text-sm" data-testid="rsvp-list">
        <div><dt className="inline font-medium">Going: </dt><dd className="inline">{yes.join(", ") || "nobody yet"}</dd></div>
        {maybe.length > 0 && <div><dt className="inline font-medium">Maybe: </dt><dd className="inline">{maybe.join(", ")}</dd></div>}
        {no.length > 0 && <div><dt className="inline font-medium">Can&apos;t: </dt><dd className="inline">{no.join(", ")}</dd></div>}
      </dl>
    </Section>
  );
}
