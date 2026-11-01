import Link from "next/link";
import { GoingLine, RsvpButtons } from "@/components/Rsvp";
import { ProposeEvent } from "@/components/ProposeEvent";
import { Empty } from "@/components/ui";
import { requireUserPage } from "@/lib/authz";
import { fmtRange } from "@/lib/format";
import { ensureSettings } from "@/lib/data";
import { loadGuestEvents } from "@/lib/portal-data";

export const metadata = { title: "Events · Game Palace" };

export default async function GuestEvents() {
  const user = await requireUserPage();
  const tz = (await ensureSettings()).timezone;
  const events = await loadGuestEvents({ id: user.id, role: user.role, name: user.name }, new Date());
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h1 className="text-2xl font-semibold text-walnut sm:text-3xl">Events</h1>
        <ProposeEvent />
      </div>
      {events.length === 0 ? (
        <Empty>No events on the calendar yet. Propose one!</Empty>
      ) : (
        <ul className="space-y-3" data-testid="event-list">
          {events.map((e) => (
            <li key={`${e.eventId}${e.occ}`} className="card space-y-2 p-4" data-testid="event-card">
              <div>
                <Link className="text-lg font-semibold text-walnut hover:underline" href={`/welcome/events/${e.eventId}?o=${encodeURIComponent(e.occ)}`}>{e.title}</Link>
                <p className="text-sm text-muted">{fmtRange(e.startAt, e.endAt, tz)}{e.recurring ? " · repeats" : ""}</p>
              </div>
              <RsvpButtons ev={e} />
              <GoingLine ev={e} />
              <Link className="link text-sm" href={`/request?event=${encodeURIComponent(`${e.eventId}@${e.occ}`)}&arrive=${e.startAt.toISOString().slice(0, 10)}`}>Stay for this</Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
