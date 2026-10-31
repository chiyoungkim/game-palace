import { requireAdminPage } from "@/lib/authz";
import Link from "next/link";
import { eq, asc } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { guestLabel, isLow, loadHouse, ruleContext, toStayLike } from "@/lib/data";
import { checkStay } from "@/lib/rules";
import { fmt, startOfDayTz } from "@/lib/time";
import { fmtShort, fmtDay } from "@/lib/format";
import { Badge, Empty, PageHeader, Section } from "@/components/ui";

export default async function Dashboard() {
  await requireAdminPage();
  const db = await getDb();
  const house = await loadHouse();
  const { settings, stays, userById, roomById } = house;
  const tz = settings.timezone;
  const now = new Date();
  const todayStart = startOfDayTz(now, tz);
  const tomorrowStart = startOfDayTz(new Date(startOfDayTz(now, tz).getTime() + 30 * 3600_000), tz);
  const in7 = new Date(now.getTime() + 7 * 86400_000);

  const tasks = await db.select().from(schema.cleaningTasks).where(eq(schema.cleaningTasks.status, "todo")).orderBy(asc(schema.cleaningTasks.dueAt));
  const dueTasks = tasks
    .filter((t) => t.dueAt < tomorrowStart)
    .sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.dueAt.getTime() - b.dueAt.getTime());
  const reqGames = await db.select().from(schema.gameRequests).where(eq(schema.gameRequests.status, "pending"));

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

  const warned = approved
    .filter((s) => s.departAt > now)
    .map((s) => ({ s, w: checkStay(toStayLike(s, userById), ruleContext(house, s)) }))
    .filter((x) => x.w.length > 0);

  return (
    <>
      <PageHeader title="Dashboard" subtitle={fmt(now, tz, "EEEE, MMMM d")} actions={<Link className="btn btn-primary" href="/stays/new">+ New stay</Link>} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Who's here now">
          {here.length === 0 ? (
            <Empty>Nobody is staying right now.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {here.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-3 py-2.5">
                  <Link href={`/stays/${s.id}`} className="font-medium hover:underline">{guestLabel(s, userById)}</Link>
                  <span className="text-right text-sm text-muted">
                    {s.roomId ? roomById.get(s.roomId)?.name : "No room"} · until {fmtShort(s.departAt, tz)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Pending requests" actions={<Link href="/stays?status=requested" className="link text-sm">View all</Link>}>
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
                  <span className="text-sm text-muted">{m.s.roomId ? roomById.get(m.s.roomId)?.name : "No room"}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Cleaning due" actions={<Link href="/cleaning" className="link text-sm">Open cleaning</Link>}>
          {dueTasks.length === 0 ? (
            <Empty>Nothing due today. 🎉</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {dueTasks.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-3 py-2.5">
                  <span className="flex items-center gap-2 font-medium">
                    {t.urgent && <Badge tone="urgent">urgent</Badge>}
                    {t.title}
                  </span>
                  <span className={`text-sm ${t.dueAt < todayStart ? "font-semibold text-danger" : "text-muted"}`}>
                    {t.dueAt < todayStart ? "overdue · " : ""}
                    {fmtShort(t.dueAt, tz)}
                  </span>
                </li>
              ))}
            </ul>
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
