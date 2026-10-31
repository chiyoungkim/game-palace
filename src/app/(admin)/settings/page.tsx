import { requireAdminPage } from "@/lib/authz";
import { headers } from "next/headers";
import { setIncludeChoresInCalendar } from "@/app/actions/chores";
import { regenerateIcsToken, saveSettings } from "@/app/actions/house";
import { ActionForm, ConfirmButton, Submit } from "@/components/client";
import { Field, PageHeader, Section } from "@/components/ui";
import { ensureSettings } from "@/lib/data";

export default async function SettingsPage() {
  await requireAdminPage();
  const s = await ensureSettings();
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const url = `${proto}://${host}/api/calendar/${s.icsToken}`;
  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="House">
          <ActionForm action={saveSettings} className="space-y-3">
            <Field label="House name"><input name="houseName" className="input" required defaultValue={s.houseName} /></Field>
            <Field label="Timezone" hint="IANA name. All times are stored in UTC and shown in this zone."><input name="timezone" className="input" required defaultValue={s.timezone} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Max occupancy"><input type="number" min={1} name="maxOccupancy" className="input" defaultValue={s.maxOccupancy} /></Field>
              <Field label="Max dogs"><input type="number" min={0} name="maxDogs" className="input" defaultValue={s.maxDogs} /></Field>
              <Field label="Turnover buffer (hours)"><input type="number" min={0} name="turnoverBufferHours" className="input" defaultValue={s.turnoverBufferHours} /></Field>
              <Field label="Empty-room reset (days)"><input type="number" min={1} name="emptyRoomResetDays" className="input" defaultValue={s.emptyRoomResetDays} /></Field>
            </div>
            <Submit>Save settings</Submit>
          </ActionForm>
        </Section>
        <Section title="Calendar feed (ICS)">
          <p className="mb-2 text-sm text-muted">
            Subscribe in Google Calendar via “Other calendars → From URL”. It lists approved stays, confirmed events, away blocks and open cleaning tasks.
            Treat this URL like a password.
          </p>
          <input readOnly className="input font-mono text-xs" value={url} aria-label="ICS feed URL" data-testid="ics-url" />
          <form action={setIncludeChoresInCalendar} className="mt-3 flex flex-wrap items-center gap-3">
            <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" name="include" defaultChecked={s.includeChoresInCalendar} className="size-4 accent-brand" /> Include chores due in the next 60 days (all-day, 🧹)
            </label>
            <button className="btn btn-sm">Save</button>
          </form>
          <form action={regenerateIcsToken} className="mt-3">
            <ConfirmButton message="Generate a new feed URL? The old one will stop working.">Regenerate URL</ConfirmButton>
          </form>
        </Section>
      </div>
    </>
  );
}
