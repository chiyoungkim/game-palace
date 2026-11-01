import { requireAdminPage } from "@/lib/authz";
import { headers } from "next/headers";
import { setIncludeChoresInCalendar } from "@/app/actions/chores";
import { setBggWeeklyRefresh } from "@/app/actions/bgg-refresh";
import { saveChecklistSettings } from "@/app/actions/chores";
import { RESET_CHECKLIST, SPACE_TURNOVER_CHECKLIST, TURNOVER_CHECKLIST } from "@/lib/rules/cleaning";
import { regenerateIcsToken, saveSettings } from "@/app/actions/house";
import { ActionForm, ConfirmButton, Submit } from "@/components/client";
import Link from "next/link";
import { Check, Field, PageHeader, Section } from "@/components/ui";
import { ensureSettings } from "@/lib/data";

export default async function SettingsPage() {
  await requireAdminPage();
  const s = await ensureSettings();
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const url = `${proto}://${host}/api/calendar/${s.icsToken}`;
  return (
    <div className="max-w-5xl">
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
            <fieldset className="space-y-2 rounded-lg border border-line p-3">
              <legend className="px-1 text-sm font-semibold text-walnut">Guest requests</legend>
              <Check name="guestsCanChooseRoom" label="Guests can choose a preferred room" defaultChecked={s.guestsCanChooseRoom} />
              <div className="grid grid-cols-2 gap-3">
                <Field label="Max request length (nights)"><input type="number" min={1} name="maxRequestNights" className="input" defaultValue={s.maxRequestNights} /></Field>
                <Field label="Requests up to (days ahead)" hint="183 is about 6 months."><input type="number" min={1} name="maxRequestAheadDays" className="input" defaultValue={s.maxRequestAheadDays} /></Field>
              </div>
            </fieldset>
            <fieldset className="space-y-1 rounded-lg border border-line p-3">
              <legend className="px-1 text-sm font-semibold text-walnut">Email me about</legend>
              <p className="text-xs text-muted">Everything always shows in the app. Email needs RESEND_API_KEY and EMAIL_FROM (see README). <Link className="link" href="/house-guide">Edit the house guide</Link></p>
              <Check name="adminEmailRequests" label="New requests (stays, changes, games, event proposals)" defaultChecked={s.adminEmailRequests} />
              <Check name="adminEmailComments" label="Messages from guests" defaultChecked={s.adminEmailComments} />
              <Check name="adminEmailDigest" label="Daily digest (pending, arrivals, chores)" defaultChecked={s.adminEmailDigest} />
            </fieldset>
            <Submit>Save settings</Submit>
          </ActionForm>
        </Section>
        <Section title="Health and backups">
          <ul className="space-y-2 text-sm">
            <li><Link className="link" href="/settings/errors">Errors</Link> <span className="text-muted">: what went wrong inside the app</span></li>
            <li><Link className="link" href="/settings/backups">Backups</Link> <span className="text-muted">: encrypted daily copies of your data</span></li>
            <li><Link className="link" href="/settings/calendar">Google Calendar</Link> <span className="text-muted">: two-way sync with a &quot;Game Palace&quot; calendar</span></li>
          </ul>
        </Section>
        <Section title="Turnover checklists">
          <p className="mb-2 text-sm text-muted">Used for new cleaning tasks. A guest room can override the turnover list on the Rooms page. Tasks already generated keep the checklist they were created with.</p>
          <ActionForm action={saveChecklistSettings} className="space-y-3">
            <Field label="Guest room turnover (one per line)"><textarea name="turnover" rows={7} className="input" defaultValue={(s.turnoverChecklist ?? TURNOVER_CHECKLIST).join("\n")} data-testid="cl-turnover" /></Field>
            <Field label="Linked space turnover, e.g. the bathroom (one per line)"><textarea name="space" rows={6} className="input" defaultValue={(s.spaceTurnoverChecklist ?? SPACE_TURNOVER_CHECKLIST).join("\n")} /></Field>
            <Field label="Pre-arrival reset (one per line)"><textarea name="preArrival" rows={4} className="input" defaultValue={(s.preArrivalChecklist ?? RESET_CHECKLIST).join("\n")} /></Field>
            <Submit>Save checklists</Submit>
          </ActionForm>
        </Section>
        <Section title="BoardGameGeek">
          <p className="mb-2 text-sm text-muted">
            Refresh from BGG (on the Game library page) updates games you have linked to BoardGameGeek. Turn this on to also do it automatically in the background.
          </p>
          <form action={setBggWeeklyRefresh} className="flex flex-wrap items-center gap-3">
            <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" name="weekly" defaultChecked={s.bggWeeklyRefresh} className="size-4 accent-brand" data-testid="bgg-weekly" /> Weekly automatic BGG refresh
            </label>
            <button className="btn btn-sm">Save</button>
          </form>
          <p className="mt-2 text-xs text-muted">Off by default. When on, the daily job refreshes about a seventh of your synced games each day, so each one is updated weekly. Needs BGG_API_TOKEN.</p>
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
    </div>
  );
}
