import { ne } from "drizzle-orm";
import Link from "next/link";
import { requireUserPage } from "@/lib/authz";
import { attachGuests } from "@/lib/stay-guests";
import { Section } from "@/components/ui";
import { GoingLine, RsvpButtons } from "@/components/Rsvp";
import { getDb, schema } from "@/db";
import { fmtRange } from "@/lib/format";
import { loadHome } from "@/lib/portal-data";
import { buildSharedPlaces } from "@/lib/visitor";
import { dayKey, fmt } from "@/lib/time";

export const metadata = { title: "Home · Game Palace" };

function fmtDays(a: Date, b: Date, tz: string): string {
  const f = (d: Date, p: string) => fmt(d, tz, p);
  if (dayKey(a, tz) === dayKey(b, tz)) return f(a, "MMM d");
  return f(a, "MMM") === f(b, "MMM") ? `${f(a, "MMM d")}–${f(b, "d")}` : `${f(a, "MMM d")}–${f(b, "MMM d")}`;
}

const ACTIONS = [
  { href: "/request", label: "Request a stay", icon: "➕" },
  { href: "/welcome/events", label: "Browse events", icon: "🎉" },
  { href: "/shelf", label: "Game library", icon: "🎲" },
  { href: "/guide", label: "House guide", icon: "📖" },
];

/** Visitor home. Every piece of data here comes from loadHome() / buildSharedPlaces(). */
export default async function Welcome({ searchParams }: { searchParams: Promise<{ joined?: string }> }) {
  const sp = await searchParams;
  const user = await requireUserPage();
  const now = new Date();
  const h = await loadHome({ id: user.id, role: user.role, name: user.name }, now);
  const db = await getDb();
  const [allStays, allRooms, detailViewers, userRows] = await Promise.all([db.select().from(schema.stays).then((r) => attachGuests(r)), db.select().from(schema.rooms).where(ne(schema.rooms.kind, "space")).then((r) => r as import("@/lib/data").Room[]), db.select().from(schema.roomDetailViewers), db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users)]);
  const shared = buildSharedPlaces({ id: user.id, role: user.role }, allStays, allRooms, detailViewers, new Map(userRows.map((u) => [u.id, u.name])), now);
  const { tz, nextStay: n } = h;
  const pendingCount = h.pending.stays.length + h.pending.changes.length + h.pending.games + h.pending.events.length;
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold text-walnut sm:text-3xl">Hi {user.name.split(" ")[0]} 👋</h1>
        <p className="mt-0.5 text-sm text-muted">Welcome to {h.houseName}.</p>
      </div>

      {sp.joined === "1" && (
        <section className="card border-brand/40 bg-brand/5 p-4" role="status" data-testid="welcome-banner">
          <h2 className="text-base font-semibold text-walnut">Welcome to the Game Palace!</h2>
          <p className="mt-1 text-sm text-muted">Your account is ready. Take a minute to <Link href="/profile" className="link font-medium">complete your profile</Link> (phone, dog, allergies and dietary notes) so the hosts can plan for you.</p>
        </section>
      )}

      {h.polls.length > 0 && (
        <section className="card p-4" aria-label="Polls to vote on" data-testid="home-polls">
          <h2 className="mb-1 text-base font-semibold text-walnut">🗳 Vote</h2>
          <ul className="divide-y divide-line">
            {h.polls.slice(0, 4).map((p) => (
              <li key={p.id}><Link href={`/welcome/polls/${p.id}`} className="flex items-center justify-between gap-3 py-2.5" data-testid="home-poll">
                <span className="font-medium">Vote: {p.title}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${p.iVoted ? "bg-moss/15 text-moss" : "bg-amber/20 text-amber"}`}>{p.iVoted ? "Voted" : "Open"}</span>
              </Link></li>
            ))}
          </ul>
        </section>
      )}

      {n ? (
        <section className="card overflow-hidden" aria-label="Your next stay" data-testid="your-stays">
          <div className="bg-walnut px-4 py-3 text-[#f6ead4]">
            <p className="text-xs uppercase tracking-wide text-[#cdbb9c]">{h.here ? "You're here" : "Your next stay"}</p>
            <p className="text-lg font-semibold" data-testid="countdown">
              {h.here ? "Enjoy your stay!" : h.countdown === 0 ? "Today!" : h.countdown === 1 ? "Tomorrow" : `In ${h.countdown} days`}
            </p>
          </div>
          <div className="space-y-2 p-4" data-testid="my-stay">
            <p className="font-semibold text-walnut">{fmtRange(n.arriveAt, n.departAt, tz)}</p>
            <p className="text-sm text-muted">{n.external ? "📍 " : "🏠 "}{n.place}{n.withPartner ? ` · with ${n.withPartner}` : ""}</p>
            {n.details && (
              <dl className="space-y-1 text-sm" data-testid="stay-details">
                {n.details.address && <div><dt className="inline font-medium">Address: </dt><dd className="inline">{n.details.address}{n.details.mapsUrl && <> · <a className="link" href={n.details.mapsUrl} target="_blank" rel="noreferrer">Open in Google Maps</a></>}</dd></div>}
                {n.details.hostContact && <div><dt className="inline font-medium">Host contact: </dt><dd className="inline">{n.details.hostContact}</dd></div>}
                {n.details.link && <div><dt className="inline font-medium">Listing: </dt><dd className="inline"><a className="link" href={n.details.link} target="_blank" rel="noreferrer">{n.details.link}</a></dd></div>}
              </dl>
            )}
            <div className="flex flex-wrap gap-2 pt-1">
              <Link className="btn btn-primary btn-sm" href={`/my-stays/${n.id}`}>Stay details</Link>
              <Link className="btn btn-sm" href="/guide">House guide</Link>
              <a className="btn btn-sm" href={`/api/stays/${n.id}/ics`}>Add to calendar</a>
            </div>
          </div>
        </section>
      ) : (
        <section className="card p-4" aria-label="No upcoming stay" data-testid="your-stays">
          <p className="font-semibold text-walnut">No stay planned yet</p>
          <p className="mt-1 text-sm text-muted">Pick some dates and ask the hosts. It takes a minute.</p>
          <Link className="btn btn-primary mt-3" href="/request">Request a stay</Link>
        </section>
      )}

      <nav aria-label="Quick actions" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {ACTIONS.map((a) => (
          <Link key={a.href} href={a.href} className="card flex min-h-16 flex-col items-center justify-center gap-1 p-3 text-center text-sm font-medium hover:bg-[#f3eadb]">
            <span aria-hidden className="text-2xl">{a.icon}</span>
            {a.label}
          </Link>
        ))}
      </nav>

      {pendingCount > 0 && (
        <Section title="Waiting on the hosts">
          <ul className="space-y-2 text-sm" data-testid="pending-items">
            {h.pending.stays.map((p) => (
              <li key={`s${p.id}`} className="flex items-center justify-between gap-2"><span>Stay request · {fmtDays(p.arriveAt, p.departAt, tz)}</span><Link className="link" href={`/my-stays/${p.id}`}>Open</Link></li>
            ))}
            {h.pending.changes.map((c) => (
              <li key={`c${c.id}`} className="flex items-center justify-between gap-2"><span>{c.cancel ? "Cancellation" : "Change"} request</span><Link className="link" href={`/my-stays/${c.stayId}`}>Open</Link></li>
            ))}
            {h.pending.events.map((e) => <li key={`e${e.id}`}>Event proposal · {e.title}</li>)}
            {h.pending.games > 0 && <li className="flex items-center justify-between gap-2"><span>{h.pending.games} game request{h.pending.games === 1 ? "" : "s"}</span><Link className="link" href="/shelf">Open</Link></li>}
          </ul>
        </Section>
      )}

      <Section title="Who's in town this week" actions={<Link className="link text-sm" href="/welcome/calendar">Calendar</Link>}>
        {h.inTown.length === 0 ? (
          <p className="text-sm text-muted">Nobody visiting this week. The house is quiet.</p>
        ) : (
          <ul className="divide-y divide-line text-sm" data-testid="in-town">
            {h.inTown.map((p, i) => (
              <li key={i} className="flex flex-wrap items-center justify-between gap-1 py-2">
                <span className="font-medium">{p.mine ? "You" : p.names}</span>
                <span className="text-muted">{p.external ? `📍 ${p.place}` : "🏠 At the Palace"} · {fmtDays(p.arriveAt, p.departAt, tz)}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Coming up" actions={<Link className="link text-sm" href="/welcome/events">All events</Link>}>
        {h.events.length === 0 ? (
          <p className="text-sm text-muted">Nothing scheduled yet. <Link className="link" href="/welcome/events">Propose something!</Link></p>
        ) : (
          <ul className="space-y-4" data-testid="home-events">
            {h.events.map((e) => (
              <li key={`${e.eventId}${e.occ}`} className="space-y-2">
                <div>
                  <Link className="font-semibold text-walnut hover:underline" href={`/welcome/events/${e.eventId}?o=${encodeURIComponent(e.occ)}`}>{e.title}</Link>
                  <p className="text-sm text-muted">{fmtRange(e.startAt, e.endAt, tz)}</p>
                </div>
                <RsvpButtons ev={e} />
                <GoingLine ev={e} />
              </li>
            ))}
          </ul>
        )}
      </Section>

      {shared.length > 0 && (
        <section aria-label="Places shared with you" data-testid="shared-places">
          <h2 className="mb-3 text-xl font-semibold text-walnut">Places shared with you</h2>
          <ul className="space-y-3">
            {shared.map((pl) => (
              <li key={pl.roomId} className="card p-4" data-testid="shared-place">
                <p className="font-semibold text-walnut">📍 {pl.label}</p>
                <dl className="mt-1 space-y-1 text-sm">
                  {pl.details.address && <div><dt className="inline font-medium">Address: </dt><dd className="inline">{pl.details.address}{pl.details.mapsUrl && <> · <a className="link" href={pl.details.mapsUrl} target="_blank" rel="noreferrer">Open in Google Maps</a></>}</dd></div>}
                  {pl.details.hostContact && <div><dt className="inline font-medium">Host contact: </dt><dd className="inline">{pl.details.hostContact}</dd></div>}
                  {pl.details.link && <div><dt className="inline font-medium">Listing: </dt><dd className="inline"><a className="link" href={pl.details.link} target="_blank" rel="noreferrer">{pl.details.link}</a></dd></div>}
                </dl>
                <p className="mt-2 text-sm text-muted">{pl.stays.map((x) => `${x.names} · ${fmtDays(x.arriveAt, x.departAt, tz)}`).join(" · ")}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
