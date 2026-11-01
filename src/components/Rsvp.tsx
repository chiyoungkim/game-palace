import { rsvpEvent } from "@/app/actions/portal";
import type { GuestEvent } from "@/lib/portal-data";

const OPTS: { v: "yes" | "maybe" | "no"; label: string }[] = [
  { v: "yes", label: "Going" },
  { v: "maybe", label: "Maybe" },
  { v: "no", label: "Can't" },
];

/** Three big tap targets. Tapping your current answer clears it. */
export function RsvpButtons({ ev }: { ev: Pick<GuestEvent, "eventId" | "occ" | "rsvp"> }) {
  return (
    <div className="flex gap-2" role="group" aria-label="RSVP">
      {OPTS.map((o) => {
        const on = ev.rsvp.mine === o.v;
        return (
          <form key={o.v} action={rsvpEvent} className="flex-1">
            <input type="hidden" name="eventId" value={ev.eventId} />
            <input type="hidden" name="occurrenceStart" value={ev.occ} />
            <input type="hidden" name="rsvp" value={on ? "clear" : o.v} />
            <button type="submit" aria-pressed={on} data-rsvp={o.v} className={`btn w-full ${on ? "btn-primary" : ""}`}>
              {o.label}
            </button>
          </form>
        );
      })}
    </div>
  );
}

export function GoingLine({ ev }: { ev: Pick<GuestEvent, "rsvp"> }) {
  const { yes, maybe } = ev.rsvp;
  if (yes.length === 0 && maybe.length === 0) return <p className="text-xs text-muted">No replies yet.</p>;
  return (
    <p className="text-xs text-muted" data-testid="going">
      {yes.length > 0 && <>Going: {yes.join(", ")}</>}
      {yes.length > 0 && maybe.length > 0 && " · "}
      {maybe.length > 0 && <>Maybe: {maybe.join(", ")}</>}
    </p>
  );
}
