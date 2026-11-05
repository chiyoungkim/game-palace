import { requireAdminPage } from "@/lib/authz";
import { maybeSyncInBackground } from "@/lib/gcal-sync";
import Link from "next/link";
import { guestLabel, loadHouse, type Stay } from "@/lib/data";
import { dayKey, dayStarts, fmt, positionInDays, shiftDayKey } from "@/lib/time";
import { fmtShort } from "@/lib/format";
import { compactNames, guestNamesOf, partyOf } from "@/lib/stay-guests";
import { PageHeader } from "@/components/ui";
import { expandEvents, occHref } from "@/lib/occurrences";
import { FitDays } from "@/components/FitDays";

const DEFAULT_DAYS = 28;
const COL = 52;
const LABEL = 120;
const LANE = 30;

interface Bar {
  key: string;
  left: number;
  width: number;
  lane: number;
  node: { href?: string; className: string; title: string; text: string };
}

function layout(
  rawItems: { key: string; start: number; end: number; node: Bar["node"] }[],
  minDays = 0,
): { bars: Bar[]; lanes: number } {
  const items = rawItems.map((i) => ({ ...i, end: Math.max(i.end, i.start + minDays) }));
  const sorted = [...items].sort((a, b) => a.start - b.start || a.end - b.end);
  const laneEnds: number[] = [];
  const bars: Bar[] = [];
  for (const it of sorted) {
    let lane = laneEnds.findIndex((e) => e <= it.start + 0.001);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(0);
    }
    laneEnds[lane] = it.end;
    bars.push({ key: it.key, left: it.start * COL, width: Math.max((it.end - it.start) * COL - 2, 18), lane, node: it.node });
  }
  return { bars, lanes: Math.max(1, laneEnds.length) };
}

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ start?: string; days?: string }> }) {
  await requireAdminPage();
  await maybeSyncInBackground();
  const sp = await searchParams;
  const reqDays = Number(sp.days);
  const DAYS = Number.isInteger(reqDays) && reqDays >= 28 && reqDays <= 70 ? reqDays : DEFAULT_DAYS;
  const STEP = Math.floor(DAYS / 7) * 7;
  const dq = DAYS === DEFAULT_DAYS && !sp.days ? "" : `&days=${DAYS}`;
  const house = await loadHouse();
  const tz = house.settings.timezone;
  const todayKey = dayKey(new Date(), tz);
  const startKey = sp.start && /^\d{4}-\d{2}-\d{2}$/.test(sp.start) ? sp.start : shiftDayKey(todayKey, -3);
  const starts = dayStarts(startKey, DAYS, tz);
  const rangeStart = starts[0];
  const rangeEnd = new Date(starts[DAYS - 1].getTime() + 25 * 3600_000);
  const width = DAYS * COL;

  const visible = house.stays.filter((s) => (s.status === "approved" || s.status === "requested") && s.arriveAt < rangeEnd && s.departAt > rangeStart);
  const stayItem = (s: Stay) => {
    const lock = s.visibility === "private" ? "🔒 " : "";
    const dog = s.bringingDog ? " 🐕" : "";
    return {
      key: `s${s.id}`,
      start: positionInDays(s.arriveAt, starts),
      end: positionInDays(s.departAt, starts),
      node: {
        href: `/stays/${s.id}`,
        title: `${guestLabel(s, house.userById)} · ${fmtShort(s.arriveAt, tz)} → ${fmtShort(s.departAt, tz)} (${s.status}${s.visibility === "private" ? ", private" : ""})`,
        className:
          s.status === "approved"
            ? "bg-walnut-2 text-white shadow-sm"
            : "border-2 border-dashed border-amber bg-amber/15 text-[#7a5200]",
        text: `${lock}${partyOf(s) > 1 ? compactNames(guestNamesOf(s, house.userById, { firstOnly: true })) : guestLabel(s, house.userById)}${dog}`,
      },
    };
  };

  const rows: { id: string; name: string; sub?: string; external?: boolean; items: ReturnType<typeof stayItem>[] }[] = house.rooms
    .filter((r) => r.active || visible.some((s) => s.roomId === r.id))
    .map((r) => ({ id: `r${r.id}`, name: r.name, external: r.kind === "external", sub: r.kind === "external" ? `📍 ${r.locationLabel ?? "elsewhere"}${r.sleeps != null ? ` · sleeps ${r.sleeps}` : ""}` : `sleeps ${r.sleeps}${r.dogFriendly ? " · 🐕" : ""}`, items: visible.filter((s) => s.roomId === r.id).map(stayItem) }));
  const unassigned = visible.filter((s) => !s.roomId);
  if (unassigned.length) rows.push({ id: "none", name: "Unassigned", sub: "needs a room", items: unassigned.map(stayItem) });
  // house rooms first, then the separate "Elsewhere" section
  rows.sort((a, b) => Number(!!a.external) - Number(!!b.external));
  const firstExternal = rows.findIndex((r) => r.external);

  const events = expandEvents(house.events, house.overrides, { from: rangeStart, to: rangeEnd }, tz);
  const eventLayout = layout(
    events.map((o) => ({
      key: `e${o.event.id}-${o.originalStart.getTime()}`,
      start: positionInDays(o.startAt, starts),
      end: positionInDays(o.endAt, starts),
      node: {
        href: o.recurring ? occHref("/events", o.event.id, o.originalStart) : `/events/${o.event.id}`,
        title: `${o.title} · ${fmtShort(o.startAt, tz)}${o.event.status === "proposed" ? " (proposed)" : ""}${o.recurring ? " · repeats" : ""}`,
        className: o.event.status === "proposed" ? "border-2 border-dashed border-plum bg-plum/10 text-plum" : "bg-plum text-white",
        text: `🎲 ${o.title}`,
      },
    })),
    2.4,
  );
  const blocks = house.availability.filter((a) => a.startAt < rangeEnd && a.endAt > rangeStart).map((a) => ({
    id: a.id,
    kind: a.kind,
    left: positionInDays(a.startAt, starts) * COL,
    width: (positionInDays(a.endAt, starts) - positionInDays(a.startAt, starts)) * COL,
    note: a.note,
  }));
  const todayIdx = starts.findIndex((s, i) => dayKey(s, tz) === todayKey && i < DAYS);

  const shading = (
    <>
      {blocks.map((b) => (
        <div key={b.id} className={`tl-away ${b.kind === "not_hosting" ? "tl-nothosting" : ""}`} style={{ left: b.left, width: b.width }} title={`${b.kind === "away" ? "Hosts away" : "Not hosting"}${b.note ? `: ${b.note}` : ""}`} />
      ))}
      {todayIdx >= 0 && <div className="pointer-events-none absolute bottom-0 top-0 w-0.5 bg-brand/70" style={{ left: (todayIdx + 0.5) * COL }} />}
    </>
  );

  return (
    <>
      <PageHeader
        title="Room timeline"
        subtitle={`${fmt(starts[0], tz, "MMM d")} – ${fmt(starts[DAYS - 1], tz, "MMM d, yyyy")}`}
        actions={
          <>
            <Link className="btn btn-sm" href={`/calendar?start=${shiftDayKey(startKey, -STEP)}${dq}`}>← Prev {STEP / 7} weeks</Link>
            <Link className="btn btn-sm" href={`/calendar${dq ? `?${dq.slice(1)}` : ""}`}>Today</Link>
            <Link className="btn btn-sm" href={`/calendar?start=${shiftDayKey(startKey, STEP)}${dq}`}>Next {STEP / 7} weeks →</Link>
          </>
        }
      />
      <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <span><i className="mr-1 inline-block h-3 w-5 rounded bg-walnut-2 align-middle" />Approved</span>
        <span><i className="mr-1 inline-block h-3 w-5 rounded border-2 border-dashed border-amber bg-amber/15 align-middle" />Requested</span>
        <span>🔒 Private</span>
        <span><i className="mr-1 inline-block h-3 w-5 align-middle" style={{ background: "repeating-linear-gradient(45deg, rgba(120,100,80,.35), rgba(120,100,80,.35) 4px, rgba(120,100,80,.12) 4px, rgba(120,100,80,.12) 8px)" }} />Away</span>
        <span><i className="mr-1 inline-block h-3 w-5 align-middle" style={{ background: "repeating-linear-gradient(45deg, rgba(176,48,42,.4), rgba(176,48,42,.4) 4px, rgba(176,48,42,.15) 4px, rgba(176,48,42,.15) 8px)" }} />Not hosting</span>
      </div>
      <FitDays label={LABEL} col={COL} current={DAYS} />
      <div className="card overflow-x-auto" data-testid="timeline">
        <div style={{ width: LABEL + width, ["--col" as string]: `${COL}px` }}>
          {/* header */}
          <div className="flex border-b border-line bg-[#f3eadb]">
            <div className="sticky left-0 z-20 shrink-0 border-r border-line bg-[#f3eadb] px-3 py-2 text-xs font-semibold uppercase text-muted" style={{ width: LABEL }}>Room</div>
            <div className="flex">
              {starts.map((d, i) => {
                const dow = fmt(d, tz, "EEEEE");
                const weekend = ["Sa", "Su"].includes(fmt(d, tz, "EEEEEE").slice(0, 2));
                return (
                  <div key={i} className={`border-r border-line py-1 text-center text-[11px] leading-tight ${dayKey(d, tz) === todayKey ? "bg-brand/15 font-bold text-brand" : weekend ? "bg-black/5" : ""}`} style={{ width: COL }}>
                    <div className="text-muted">{dow}</div>
                    <div className="font-semibold">{fmt(d, tz, "d")}</div>
                    {fmt(d, tz, "d") === "1" || i === 0 ? <div className="text-[10px] text-muted">{fmt(d, tz, "MMM")}</div> : <div className="text-[10px]">&nbsp;</div>}
                  </div>
                );
              })}
            </div>
          </div>
          {/* events row */}
          <div className="flex border-b border-line">
            <div className="sticky left-0 z-20 shrink-0 border-r border-line bg-card px-3 py-2 text-sm font-semibold text-plum" style={{ width: LABEL }}>Events</div>
            <div className="tl-track relative" style={{ width, minHeight: eventLayout.lanes * LANE + 6 }}>
              {shading}
              {eventLayout.bars.map((b) => (
                <Link key={b.key} href={b.node.href!} title={b.node.title} className={`tl-bar ${b.node.className}`} style={{ left: b.left, width: b.width, top: 3 + b.lane * LANE }}>
                  {b.node.text}
                </Link>
              ))}
            </div>
          </div>
          {rows.map((row, idx) => {
            const l = layout(row.items);
            return (
              <div key={row.id}>
              {idx === firstExternal && (
                <div className="flex border-b border-line bg-sky/10" data-testid="elsewhere-header">
                  <div className="sticky left-0 z-20 bg-[#e6eef2] px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-sky">📍 Elsewhere</div>
                </div>
              )}
              <div className={`flex border-b border-line last:border-b-0 ${row.external ? "bg-sky/[0.06]" : ""}`} data-room-row={row.name} data-external={row.external ? "true" : undefined}>
                <div className={`sticky left-0 z-20 shrink-0 border-r border-line px-3 py-2 ${row.external ? "bg-[#f1f6f8]" : "bg-card"}`} style={{ width: LABEL }}>
                  <div className="text-sm font-semibold leading-tight text-walnut">{row.external && "📍 "}{row.name}</div>
                  <div className="text-[11px] text-muted">{row.sub}</div>
                </div>
                <div className="tl-track relative" style={{ width, minHeight: Math.max(44, l.lanes * LANE + 8) }}>
                  {shading}
                  {l.bars.map((b) => (
                    <Link key={b.key} href={b.node.href!} title={b.node.title} data-lane={b.lane} className={`tl-bar ${b.node.className}`} style={{ left: b.left + 1, width: b.width, top: 5 + b.lane * LANE }}>
                      {b.node.text}
                    </Link>
                  ))}
                </div>
              </div>
              </div>
            );
          })}
        </div>
      </div>
      <p className="mt-2 text-xs text-muted sm:hidden">Swipe sideways to scroll the timeline.</p>
    </>
  );
}
