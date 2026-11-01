import Link from "next/link";
import type { PalaceItem, PalaceItemType } from "@/lib/palace";

const TONE: Record<PalaceItemType, { chip: string; dot: string; icon: string }> = {
  event: { chip: "bg-plum/15 text-plum", dot: "bg-plum", icon: "🎲" },
  stay: { chip: "bg-moss/15 text-moss", dot: "bg-moss", icon: "🏠" },
  away: { chip: "bg-muted/20 text-muted", dot: "bg-muted", icon: "✈️" },
  not_hosting: { chip: "bg-danger/15 text-danger", dot: "bg-danger", icon: "🚫" },
  game: { chip: "bg-sky/15 text-sky", dot: "bg-sky", icon: "♟" },
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function parts(key: string) {
  const [y, m, d] = key.split("-").map(Number);
  return { y, m, d };
}
const weekday = (key: string) => {
  const { y, m, d } = parts(key);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const shiftMonth = (month: string, n: number) => {
  const { y, m } = parts(month + "-01");
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
};

/**
 * Shared "what's planned" calendar. Pure presentation over pre-built items, so the
 * Phase 3 guest portal can reuse it with the same (already privacy-filtered) data.
 */
export function PalaceCalendar({
  items,
  month,
  view,
  today,
  basePath,
  houseMax,
}: {
  items: Record<string, PalaceItem[]>;
  /** yyyy-MM */
  month: string;
  view: "month" | "agenda";
  /** yyyy-MM-dd in the house timezone */
  today: string;
  basePath: string;
  /** When given (admin only), shown as the HOUSE capacity next to the in-town count. */
  houseMax?: number;
}) {
  const { y, m } = parts(month + "-01");
  const first = `${month}-01`;
  const lead = weekday(first);
  const total = daysInMonth(y, m);
  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: total }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`)];
  while (cells.length % 7 !== 0) cells.push(null);
  const q = (over: Record<string, string>) => `${basePath}?${new URLSearchParams({ view, m: month, ...over }).toString()}`;

  const agendaDays = Array.from({ length: total }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`).filter((d) => items[d]?.length);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Link className="btn btn-sm" href={q({ m: shiftMonth(month, -1) })} aria-label="Previous month">←</Link>
          <h2 className="min-w-40 text-center text-xl font-semibold text-walnut" data-testid="month-title">{MONTHS[m - 1]} {y}</h2>
          <Link className="btn btn-sm" href={q({ m: shiftMonth(month, 1) })} aria-label="Next month">→</Link>
          <Link className="btn btn-sm" href={`${basePath}?view=${view}`}>Today</Link>
        </div>
        <div className="flex gap-1" role="group" aria-label="View">
          <Link className={`btn btn-sm ${view === "month" ? "btn-primary" : ""}`} href={q({ view: "month" })}>Month</Link>
          <Link className={`btn btn-sm ${view === "agenda" ? "btn-primary" : ""}`} href={q({ view: "agenda" })}>Agenda</Link>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {(Object.keys(TONE) as PalaceItemType[]).map((t) => (
          <span key={t} className="flex items-center gap-1">
            <i className={`inline-block size-2.5 rounded-full ${TONE[t].dot}`} />
            {{ event: "Events & activities", stay: "Friends staying", away: "Hosts away", not_hosting: "Not hosting", game: "Game reservations" }[t]}
          </span>
        ))}
      </div>

      {view === "month" ? (
        <div className="card overflow-hidden" data-testid="month-grid">
          <div className="month-grid border-b border-line bg-[#f3eadb] text-center text-xs font-semibold uppercase text-muted">
            {WEEKDAYS.map((d) => (
              <div key={d} className="py-1.5">{d}</div>
            ))}
          </div>
          <div className="month-grid">
            {cells.map((day, i) => {
              if (!day) return <div key={i} className="min-h-16 border-b border-r border-line bg-black/[0.03] sm:min-h-28" />;
              const list = items[day] ?? [];
              const isToday = day === today;
              return (
                <Link
                  key={i}
                  href={q({ view: "agenda" }) + `#day-${day}`}
                  data-day={day}
                  className={`min-h-16 border-b border-r border-line p-1 hover:bg-[#f7efdf] sm:min-h-28 sm:p-1.5 ${isToday ? "bg-brand/10" : ""}`}
                >
                  <div className={`text-xs font-semibold ${isToday ? "grid size-5 place-items-center rounded-full bg-brand text-white" : "text-muted"}`}>{parts(day).d}</div>
                  {/* phones: dots */}
                  <div className="mt-1 flex flex-wrap gap-0.5 sm:hidden">
                    {list.slice(0, 6).map((it) => (
                      <i key={it.key} className={`size-2 rounded-full ${TONE[it.type].dot}`} />
                    ))}
                  </div>
                  {/* larger screens: chips */}
                  <div className="mt-1 hidden space-y-0.5 sm:block">
                    {list.slice(0, 3).map((it) => (
                      <div key={it.key} className={`truncate rounded px-1 py-0.5 text-[11px] leading-tight ${TONE[it.type].chip}`} title={it.label}>
                        {it.label}
                      </div>
                    ))}
                    {list.length > 3 && <div className="px-1 text-[11px] text-muted">+{list.length - 3} more</div>}
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="space-y-3" data-testid="agenda">
          {agendaDays.length === 0 && <p className="rounded-lg border border-dashed border-line px-4 py-8 text-center text-sm text-muted">Nothing planned this month.</p>}
          {agendaDays.map((day) => {
            const { y: yy, m: mm, d } = parts(day);
            return (
              <section key={day} id={`day-${day}`} className={`card scroll-mt-20 p-3.5 ${day === today ? "border-brand" : ""}`}>
                <h3 className="mb-2 text-sm font-semibold text-walnut">
                  {WEEKDAYS[weekday(day)]}, {MONTHS[mm - 1]} {d}{yy !== y ? ` ${yy}` : ""}
                  {day === today && <span className="badge ml-2 bg-brand text-white">today</span>}
                </h3>
                {(() => {
                  const list = items[day];
                  const stays = list.filter((i) => i.type === "stay");
                  const others = list.filter((i) => i.type !== "stay");
                  const inHouse = stays.filter((i) => i.place !== "external");
                  const nearby = stays.filter((i) => i.place === "external");
                  const sum = (xs: PalaceItem[]) => xs.reduce((n, i) => n + (i.people ?? 1), 0);
                  const row = (it: PalaceItem) => {
                    const content = (
                      <>
                        <span aria-hidden>{it.place === "external" ? "📍" : TONE[it.type].icon}</span>
                        <span className="font-medium">{it.label}</span>
                        {it.time && <span className="text-xs opacity-80">{it.time}</span>}
                        {it.detail && <span className="text-xs opacity-80">· {it.detail}</span>}
                      </>
                    );
                    const cls = `flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg px-2.5 py-1.5 text-sm ${TONE[it.type].chip}`;
                    return <li key={it.key}>{it.href ? <Link href={it.href} className={cls}>{content}</Link> : <div className={cls}>{content}</div>}</li>;
                  };
                  return (
                    <>
                      {stays.length > 0 && (
                        <p className="mb-2 text-xs text-muted" data-testid="in-town">
                          {sum(stays)} {sum(stays) === 1 ? "friend" : "friends"} in town
                          {nearby.length > 0 && ` · ${sum(inHouse)} at the Palace${houseMax != null ? ` (house max ${houseMax})` : ""}`}
                          {nearby.length === 0 && houseMax != null && ` (house max ${houseMax})`}
                        </p>
                      )}
                      {others.length > 0 && <ul className="mb-2 space-y-1.5">{others.map(row)}</ul>}
                      {inHouse.length > 0 && (
                        <div className="mb-2" data-testid="group-house">
                          <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">At the Palace</h4>
                          <ul className="space-y-1.5">{inHouse.map(row)}</ul>
                        </div>
                      )}
                      {nearby.length > 0 && (
                        <div data-testid="group-nearby">
                          <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Nearby</h4>
                          <ul className="space-y-1.5">{nearby.map(row)}</ul>
                        </div>
                      )}
                    </>
                  );
                })()}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

