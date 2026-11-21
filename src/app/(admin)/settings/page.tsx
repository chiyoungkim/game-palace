import { requireAdminPage } from "@/lib/authz";
import { headers } from "next/headers";
import { setIncludeChoresInCalendar } from "@/app/actions/chores";
import { setBggWeeklyRefresh } from "@/app/actions/bgg-refresh";
import { saveChecklistSettings } from "@/app/actions/chores";
import { saveGppSettings } from "@/app/actions/gpp";
import { rewardsText } from "@/lib/gpp";
import { RESET_CHECKLIST, SPACE_TURNOVER_CHECKLIST, TURNOVER_CHECKLIST } from "@/lib/rules/cleaning";
import { regenerateIcsToken, regenerateJoinCode, saveSettings, saveSignupMode } from "@/app/actions/house";
import { CopyText } from "@/components/CopyText";
import { SIGNUP_LABEL, SIGNUP_MODES, isSignupMode } from "@/lib/signup";
import { appUrl } from "@/lib/auth";
import { ActionForm, ConfirmButton, Submit } from "@/components/client";
import Link from "next/link";
import { SettingsTabs } from "@/components/SettingsTabs";
import { Check, Field, PageHeader, Section, StorageStatus } from "@/components/ui";
import { storageStatus } from "@/lib/blob-token";
import { probeBlobAccess } from "@/lib/blob-store";
import { ensureSettings } from "@/lib/data";
import { desc } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { fmt } from "@/lib/time";
import { aggregateCounts } from "@/lib/applets/data";
import { APPLETS } from "@/lib/applets/registry";
import { fmtBytes } from "@/lib/applets/format";

export default async function SettingsPage() {
  await requireAdminPage();
  const s = await ensureSettings();
  const db = await getDb();
  const [previews, allUsers] = await Promise.all([db.select().from(schema.previewLog).orderBy(desc(schema.previewLog.startedAt)).limit(20), db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users)]);
  const toolCounts = new Map((await aggregateCounts()).map((r) => [r.appletId, r]));
  const uname = new Map(allUsers.map((u) => [u.id, u.name]));
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const url = `${proto}://${host}/api/calendar/${s.icsToken}`;
  return (
    <div className="max-w-5xl">
      <PageHeader title="Settings" />
      <SettingsTabs current="general" />
      <StorageStatus {...storageStatus(process.env, await probeBlobAccess())} />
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
            <Check name="autoCompleteChores" label="Auto-complete chores when every checklist item is ticked" defaultChecked={s.autoCompleteChores} />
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
        <Section title="Who can sign in">
          <form action={saveSignupMode} className="space-y-2" data-testid="signup-settings">
            {SIGNUP_MODES.map((m) => (
              <label key={m} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-line p-3">
                <input type="radio" name="signupMode" value={m} defaultChecked={(isSignupMode(s.signupMode) ? s.signupMode : "invite_only") === m} className="mt-1 size-4 accent-brand" />
                <span><span className="block text-sm font-semibold text-walnut">{SIGNUP_LABEL[m].title}{m === "invite_only" ? " (current default)" : ""}</span><span className="block text-xs text-muted">{SIGNUP_LABEL[m].help}</span></span>
              </label>
            ))}
            <p className="text-xs text-muted">People who sign themselves up are always guests (never admins), and you get a notification for each one. You can pause anyone from the People page.</p>
            <button className="btn btn-sm btn-primary">Save</button>
          </form>
          {s.signupMode === "join_link" && s.joinCode && (
            <div className="mt-4 space-y-2" data-testid="join-link">
              <label className="label" htmlFor="join-url">Join link</label>
              <input id="join-url" readOnly className="input font-mono text-xs" value={`${appUrl()}/login?join=${s.joinCode}`} data-testid="join-url" />
              <div className="flex flex-wrap items-center gap-2">
                <CopyText text={`${appUrl()}/login?join=${s.joinCode}`} label="Copy link" />
                <form action={regenerateJoinCode}><ConfirmButton message="Make a new join link? The old one stops working straight away (people who already joined keep their accounts).">Regenerate</ConfirmButton></form>
              </div>
            </div>
          )}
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
        <Section title="Game Palace Points (GPP)">
          <p className="mb-2 text-sm text-muted">Turn points on for a person under People. Changing the mode affects future completions only; the ledger is never rewritten.</p>
          <ActionForm action={saveGppSettings} className="space-y-3" data-testid="gpp-settings">
            <Field label="How points are earned">
              <select name="pointsMode" className="input" defaultValue={s.pointsMode === "per_chore" ? "per_chore" : "per_item"} data-testid="gpp-mode">
                <option value="per_item">Per checklist item (a chore with no checklist counts as one item)</option>
                <option value="per_chore">Per chore (each chore or cleaning task is worth its points)</option>
              </select>
            </Field>
            <Field label="Default points"><input name="defaultPoints" type="number" min={0} max={10000} className="input" defaultValue={s.defaultPoints} required /></Field>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {([["kindTurnover", "Guest turnover", "turnover"], ["kindPreArrival", "Pre-arrival reset", "pre_arrival_reset"], ["kindPostEvent", "Post-event", "post_event"], ["kindLaundry", "Guest laundry", "laundry"], ["kindRestock", "Restock", "restock"]] as const).map(([name, label, key]) => (
                <Field key={name} label={`${label} (GPP)`}><input name={name} type="number" min={0} max={10000} className="input" defaultValue={s.gppCleaningPoints?.[key] ?? ""} placeholder={String(s.defaultPoints)} /></Field>
              ))}
            </div>
            <Check name="allowNegative" label="Allow balances to go below zero" defaultChecked={s.gppAllowNegative} />
            <Field label="Rewards (one per line: name — cost)" hint="They pre-fill the Spend dialog."><textarea name="rewards" rows={4} className="input" defaultValue={rewardsText(s.gppRewards ?? [])} placeholder="Pick next game night game — 100" data-testid="gpp-rewards" /></Field>
            <Submit>Save points settings</Submit>
          </ActionForm>
        </Section>
        <Section title="Guest-portal previews">
          <p className="mb-2 text-sm text-muted">Who previewed the guest portal as whom (read-only). The 20 most recent.</p>
          {previews.length === 0 ? <p className="text-sm text-muted">No previews yet.</p> : (
            <ul className="divide-y divide-line text-sm" data-testid="preview-log">
              {previews.map((p) => <li key={p.id} className="py-1.5">{p.adminId ? uname.get(p.adminId) ?? "An admin" : "An admin"} previewed as {p.targetUserId ? uname.get(p.targetUserId) ?? "someone" : "someone"} <span className="text-muted">· {fmt(p.startedAt, s.timezone, "MMM d, h:mm a")}</span></li>)}
            </ul>
          )}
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
        <Section title="Tools">
          <p className="mb-2 text-sm text-muted">Totals only. What people save in a tool is private to them: hosts cannot open it and it is left out of backups.</p>
          <ul className="divide-y divide-line text-sm" data-testid="tool-aggregate">
            {APPLETS.map((a) => {
              const c = toolCounts.get(a.id);
              return <li key={a.id} className="flex justify-between gap-3 py-1.5" data-testid={`tool-agg-${a.id}`}><span>{a.icon} {a.name}</span><span className="text-muted">{c ? `${c.people} ${c.people === 1 ? "person" : "people"} · ${c.items} saved ${c.items === 1 ? "item" : "items"} · ${fmtBytes(c.bytes)}` : "no one has used it yet"}</span></li>;
            })}
          </ul>
        </Section>
      </div>
    </div>
  );
}
