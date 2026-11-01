import { AvailabilityCalendar } from "@/components/AvailabilityCalendar";
import { PalaceCalendar, shiftMonth } from "@/components/PalaceCalendar";
import { requireUserPage } from "@/lib/authz";
import { stayDays } from "@/lib/availability";
import { ensureSettings } from "@/lib/data";
import { loadGuestAvailability } from "@/lib/portal-data";
import { loadPalaceInput, monthRange } from "@/lib/palace-data";
import { dayKey } from "@/lib/time";
import { buildVisitorView } from "@/lib/visitor";

export const metadata = { title: "Calendar · Game Palace" };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Availability grid + the privacy-filtered Palace calendar (buildVisitorView). */
export default async function GuestCalendar({ searchParams }: { searchParams: Promise<{ m?: string; view?: string }> }) {
  const user = await requireUserPage();
  const sp = await searchParams;
  const tz = (await ensureSettings()).timezone;
  const today = dayKey(new Date(), tz);
  const month = sp.m && /^\d{4}-\d{2}$/.test(sp.m) ? sp.m : today.slice(0, 7);
  const av = await loadGuestAvailability({ id: user.id, role: user.role, name: user.name }, month);
  const staying: Record<string, string[]> = {};
  for (const s of av.around) for (const d of stayDays(s.arriveAt, s.departAt, tz)) if (d.startsWith(month)) (staying[d] ??= []).push(s.names);
  const { input, games } = await loadPalaceInput(monthRange(month, tz));
  const data = buildVisitorView({ ...input, games });
  const [y, m] = month.split("-").map(Number);
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-walnut sm:text-3xl">Calendar</h1>
        <p className="mt-0.5 text-sm text-muted">See when the house has room, then tap your dates to ask for a stay.</p>
      </div>
      <section aria-label="Availability" className="card p-4">
        <AvailabilityCalendar monthLabel={`${MONTHS[m - 1]} ${y}`} prevHref={`/welcome/calendar?m=${shiftMonth(month, -1)}`} nextHref={`/welcome/calendar?m=${shiftMonth(month, 1)}`} days={av.days} staying={staying} today={today} />
      </section>
      <section aria-label="What's planned">
        <h2 className="mb-3 text-xl font-semibold text-walnut">What&apos;s planned</h2>
        <PalaceCalendar items={data.items} month={month} view={sp.view === "agenda" ? "agenda" : "month"} today={today} basePath="/welcome/calendar" />
      </section>
    </div>
  );
}
