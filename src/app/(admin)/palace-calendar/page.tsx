import { requireAdminPage } from "@/lib/authz";
import { PageHeader } from "@/components/ui";
import { PalaceCalendar } from "@/components/PalaceCalendar";
import { loadPalaceInput, monthRange } from "@/lib/palace-data";
import { occHref } from "@/lib/occurrences";
import { buildPalaceItems } from "@/lib/palace";
import { dayKey } from "@/lib/time";
import { ensureSettings } from "@/lib/data";

export default async function PalaceCalendarPage({ searchParams }: { searchParams: Promise<{ view?: string; m?: string }> }) {
  await requireAdminPage();
  const sp = await searchParams;
  const tz = (await ensureSettings()).timezone;
  const today = dayKey(new Date(), tz);
  const month = sp.m && /^\d{4}-\d{2}$/.test(sp.m) ? sp.m : today.slice(0, 7);
  const { input } = await loadPalaceInput(monthRange(month, tz));
  const view = sp.view === "agenda" ? "agenda" : "month";
  const items = buildPalaceItems({ ...input, hrefs: { stay: (id) => `/stays/${id}`, event: (id, o) => (o ? occHref("/events", id, o) : "/events"), game: (id) => `/library?game=${id}` } });
  return (
    <>
      <PageHeader title="Palace calendar" subtitle="What's planned each day. Private stays are never shown here — this is the view visitors see." />
      <PalaceCalendar items={items} month={month} view={view} today={today} basePath="/palace-calendar" houseMax={(await ensureSettings()).maxOccupancy} />
    </>
  );
}
