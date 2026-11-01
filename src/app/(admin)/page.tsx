import { expandEvents, occHref } from "@/lib/occurrences";
import { TodoRow } from "@/components/TodoRow";
import { loadChores } from "@/lib/chores-data";
import { requireAdminPage } from "@/lib/authz";
import Link from "next/link";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { guestLabel, isLow, partySizeOf, stayPlace, loadHouse, ruleContext, toStayLike } from "@/lib/data";
import { checkStay } from "@/lib/rules";
import { likesLines } from "@/lib/favorites-data";
import { pendingRequestCount } from "@/lib/inbox";
import { unresolvedErrorCount } from "@/lib/errors";
import { loadOpenPolls } from "@/lib/polls-data";
import { fmt } from "@/lib/time";
import { fmtShort, fmtDay } from "@/lib/format";
import { Badge, Empty, PageHeader, Section } from "@/components/ui";
import { maybeSyncInBackground } from "@/lib/gcal-sync";

export default async function Dashboard() {
  await requireAdminPage();
  await maybeSyncInBackground();
  const db = await getDb();
  const house = await loadHouse();
  const { settings, stays, userById, roomById } = house;
  const tz = settings.timezone;
  const now = new Date();
  const in7 = new Date(now.getTime() + 7 * 86400_000);

  const inboxCount = await pendingRequestCount();
  const unresolvedErrors = await unresolvedErrorCount();
  const me = await requireAdminPage();
  const openPolls = await loadOpenPolls({ id: me.id, role: "admin" }, new Date());
  const reqGames = await db.select().from(schema.gameRequests).where(eq(schema.gameRequests.status, "pending"));
  const choreData = await loadChores(now);
  const todo = choreData.items;

  const upcomingEvents = expandEvents(house.events, house.overrides, { from: now, to: in7 }, tz);

  const approved = stays.filter((s) => s.status === "approved");
  const here = approved.filter((s) => s.arriveAt <= now && s.departAt > now);
  const pending = stays.filter((s) => s.status === "requested");
  const movements = approved
    .flatMap((s) => [
      { at: s.arriveAt, kind: "Arrives" as const, s },
      { at: s.departAt, kind: "Departs" as const, s },
    ])
    .filter((m) => m.at >= now && m.at <= in7)
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  const low = house.supplies.filter(isLow);
  const arrivalLikes = await likesLines(movements.filter((m) => m.kind === "Arrives").flatMap((m) => [m.s.guestId, m.s.partnerGuestId]).filter((x): x is number => !!x).map((id) => ({ id, name: userById.get(id)?.name ?? "" })));

  const warned = approved
    .filter((s) => s.departAt > now)
    .map((s) => ({ s, w: checkStay(toStayLike(s, userById, roomById), ruleContext(house, s)) }))
    .filter((x) => x.w.length > 0);

  return (
    <>
      <PageHeader title="Dashboard" subtitle={fmt(now, tz, "EEEE, MMMM d")} actions={<Link className="btn btn-primary" href="/stays/new">+ New stay</Link>} />
      {unresolvedErrors > 0 && (
        <Link href="/settings/errors" className="mb-4 flex items-center gap-2 rounded-xl border border-danger/30 bg-danger/10 px-4 py-2.5 text-sm text-danger" data-testid="health-line">
          <span aria-hidden>⚠️</span> {unresolvedErrors} unresolved error{unresolvedErrors === 1 ? "" : "s"}. Tap to review.
        </Link>
      )}
      <div className="grid gap-4 lg:grid-cols-2 min-[1800px]:grid-cols-3">
        <Section title="Who's here now">
          {here.length === 0 ? (
            <Empty>Nobody is staying right now.</Empty>
          ) : (
            <>
            <p className="mb-1 text-xs text-muted" data-testid="in-town">
              {here.reduce((n, s) => n + partySizeOf(s), 0)} in town · {here.filter((s) => stayPlace(s.roomId, roomById).place === "house").reduce((n, s) => n + partySizeOf(s), 0)} in the house (house max {settings.maxOccupancy})
            </p>
            <ul className="divide-y divide-line">
              {here.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-3 py-2.5">
                  <span>
                    <Link href={`/stays/${s.id}`} className="font-medium hover:underline">{guestLabel(s, userById)}</Link>
                    <span className="text-muted" data-testid="here-place"> · {stayPlace(s.roomId, roomById).label}{stayPlace(s.roomId, roomById).place === "external" ? " 📍" : ""}</span>
                  </span>
                  <span className="text-right text-sm text-muted">until {fmtShort(s.departAt, tz)}</span>
                </li>
              ))}
            </ul>
            </>
          )}
        </Section>

        {openPolls.length > 0 && (
          <Section title="Open polls" actions={<Link href="/polls" className="link text-sm">All polls</Link>}>
            <ul className="divide-y divide-line" data-testid="dash-polls">
              {openPolls.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-2.5"><Link href={`/polls/${p.id}`} className="font-medium hover:underline">{p.title}</Link><span className="text-xs text-muted">{p.voterCount} voted</span></li>
              ))}
            </ul>
          </Section>
        )}
        <Section title="Events this week" actions={<Link href="/events" className="link text-sm">All events</Link>}>
          {upcomingEvents.length === 0 ? (
            <Empty>No events in the next 7 days.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {upcomingEvents.map((o) => (
                <li key={`${o.event.id}-${o.originalStart.getTime()}`} className="flex items-center justify-between gap-3 py-2.5">
                  <Link href={o.recurring ? occHref("/events", o.event.id, o.originalStart) : `/events/${o.event.id}`} className="font-medium hover:underline">{o.title}</Link>
                  <span className="text-right text-sm text-muted">{fmtShort(o.startAt, tz)}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title={`Pending requests${inboxCount > 0 ? ` (${inboxCount})` : ""}`} actions={<Link href="/requests" className="link text-sm" data-testid="inbox-link">Open inbox</Link>}>
          {pending.length === 0 && reqGames.length === 0 ? (
            <Empty>No requests waiting.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {pending.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-3 py-2.5">
                  <Link href={`/stays/${s.id}`} className="font-medium hover:underline">{guestLabel(s, userById)}</Link>
                  <span className="text-sm text-muted">{fmtDay(s.arriveAt, tz)} – {fmtDay(s.departAt, tz)}</span>
                </li>
              ))}
              {reqGames.length > 0 && (
                <li className="py-2.5 text-sm">
                  <Link href="/library/requests" className="link">{reqGames.length} game request{reqGames.length === 1 ? "" : "s"} waiting</Link>
                </li>
              )}
            </ul>
          )}
        </Section>

        <Section title="Next 7 days" className="lg:col-span-2">
          {movements.length === 0 ? (
            <Empty>No arrivals or departures this week.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {movements.map((m) => (
                <li key={`${m.kind}-${m.s.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                  <span className="w-36 shrink-0 text-sm font-medium text-walnut">{fmtShort(m.at, tz)}</span>
                  <Badge tone={m.kind === "Arrives" ? "approved" : "todo"}>{m.kind}</Badge>
                  <Link href={`/stays/${m.s.id}`} className="font-medium hover:underline">{guestLabel(m.s, userById)}</Link>
                  <span className="text-sm text-muted">{stayPlace(m.s.roomId, roomById).label}</span>
                  {m.kind === "Arrives" && [m.s.guestId, m.s.partnerGuestId].filter((x): x is number => !!x).map((uid) => arrivalLikes.get(uid) && <span key={uid} className="basis-full pl-0 text-xs text-plum sm:pl-[10.5rem]" data-testid="likes-line">🔒 🛒 {arrivalLikes.get(uid)}</span>)}
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="To do this week" actions={<Link href="/chores" className="link text-sm">Open chores</Link>}>
          {todo.length === 0 ? (
            <Empty>Nothing due this week. 🎉</Empty>
          ) : (
            <>
              <ul className="divide-y divide-line" data-testid="dashboard-todo">
                {todo.slice(0, 8).map((i) => <TodoRow key={i.key} item={i} assignee={choreData.users.find((u) => u.id === i.assigneeId)?.name ?? null} compact />)}
              </ul>
              {todo.length > 8 && <p className="mt-2 text-sm text-muted">+ {todo.length - 8} more in <Link href="/chores" className="link">Chores</Link></p>}
            </>
          )}
        </Section>

        <Section title="Low stock" actions={<Link href="/supplies" className="link text-sm">Open supplies</Link>}>
          {low.length === 0 ? (
            <Empty>Everything is stocked.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {low.map((s) => (
                <li key={s.id} className="flex items-center justify-between py-2.5">
                  <span className="font-medium">{s.name}</span>
                  <Badge tone="low">{s.quantity} {s.unit ?? ""} left</Badge>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Active warnings" className="lg:col-span-2">
          {warned.length === 0 ? (
            <Empty>No warnings on approved stays.</Empty>
          ) : (
            <ul className="space-y-3">
              {warned.map(({ s, w }) => (
                <li key={s.id} className="rounded-lg border border-line p-3">
                  <Link href={`/stays/${s.id}`} className="font-medium hover:underline">
                    {guestLabel(s, userById)} · {fmtDay(s.arriveAt, tz)}
                  </Link>
                  <ul className="mt-1.5 space-y-1">
                    {w.map((x) => (
                      <li key={x.code} className="text-sm text-[#7a5200]">⚠️ <b className="text-xs">{x.code}</b> {x.message}</li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </>
  );
}
