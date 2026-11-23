import Link from "next/link";
import { SettingsTabs } from "@/components/SettingsTabs";
import { and, desc, eq } from "drizzle-orm";
import { disconnectGoogleCalendar, setCalendarChores, shareGoogleCalendar, syncCalendarNow } from "@/app/actions/calendar";
import { ActionForm, ConfirmButton, Submit } from "@/components/client";
import { Check, PageHeader, Section } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireAdminPage } from "@/lib/authz";
import { ensureSettings } from "@/lib/data";
import { calendarSyncConfigured, getConnection } from "@/lib/gcal-sync";
import { appUrl } from "@/lib/auth";
import { fmt } from "@/lib/time";

export const metadata = { title: "Google Calendar · Game Palace" };
export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  config: "Google sign-in keys or APP_ENCRYPTION_KEY aren't set on the server yet. See the README (\"Google Calendar sync\").",
  denied: "Google said no (the permission screen was cancelled). Nothing was connected.",
  bad_state: "That sign-in link expired or didn't match. Please press Connect again.",
  exchange_failed: "Google didn't accept the sign-in. Check the redirect URI in the Google Cloud project, then try again.",
  no_refresh: "Google didn't give the app long-lived access. Remove the app at myaccount.google.com/permissions and connect again.",
  scope: "The calendar permission wasn't ticked on Google's screen. Connect again and leave the calendar box ticked.",
};

export default async function CalendarSyncPage({ searchParams }: { searchParams: Promise<{ connected?: string; error?: string }> }) {
  await requireAdminPage();
  const sp = await searchParams;
  const s = await ensureSettings();
  const tz = s.timezone;
  const db = await getDb();
  const conn = await getConnection();
  const [log, pending, admins] = await Promise.all([
    db.select().from(schema.calendarSyncLog).orderBy(desc(schema.calendarSyncLog.id)).limit(30),
    db.select().from(schema.calendarOutbox).where(eq(schema.calendarOutbox.status, "pending")),
    db.select().from(schema.users).where(and(eq(schema.users.role, "admin"), eq(schema.users.disabled, false))),
  ]);
  const configured = calendarSyncConfigured();
  const shareable = admins.filter((a) => a.email && a.email.toLowerCase() !== (conn?.googleEmail ?? "").toLowerCase() && !conn?.sharedWith.includes(a.email.toLowerCase()));
  const https = /^https:\/\//i.test(appUrl());
  return (
    <div className="max-w-5xl">
      <PageHeader title="Google Calendar" subtitle={<>Two-way sync with a calendar called &quot;Game Palace&quot;. <Link className="link" href="/settings">Back to settings</Link></>} />
      <SettingsTabs current="calendar" />
      {sp.connected && <p role="status" className="mb-4 rounded-xl border border-moss/30 bg-moss/10 px-4 py-3 text-sm text-moss" data-testid="connected-ok">Connected. The first sync is running; refresh in a moment.</p>}
      {sp.error && <p role="alert" className="mb-4 rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger" data-testid="connect-error">{ERRORS[sp.error] ?? "Something went wrong connecting to Google."}</p>}
      {!configured && (
        <div className="mb-4 rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger" role="alert" data-testid="not-configured">
          Not set up on the server yet: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and APP_ENCRYPTION_KEY are all needed. See the README (&quot;Google Calendar sync&quot;).
        </div>
      )}
      {!conn ? (
        <Section title="Connect">
          <p className="mb-3 text-sm">
            This creates a separate calendar named <b>Game Palace</b> in your Google account. The app can only see and change that one calendar, not the rest of your Google Calendar.
            Stays, events, away blocks and (optionally) chores appear there, and edits you make to events there come back into the app.
          </p>
          <p className="mb-3 text-xs text-muted">Google will show an &quot;unverified app&quot; screen the first time. That is expected for a private app: choose <b>Advanced</b>, then <b>Go to Game Palace (unsafe)</b>, and tick the calendar permission.</p>
          {configured ? <a className="btn btn-primary" href="/api/google-calendar/connect" data-testid="connect">Connect Google Calendar</a> : <button className="btn" disabled>Connect Google Calendar</button>}
        </Section>
      ) : (
        <>
          <Section title="Status">
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2" data-testid="cal-status">
              <div><dt className="text-xs text-muted">Connected account</dt><dd data-testid="cal-account">{conn.googleEmail ?? "Google account"}</dd></div>
              <div><dt className="text-xs text-muted">Last sync</dt><dd data-testid="cal-last">{conn.lastSyncAt ? `${fmt(conn.lastSyncAt, tz, "MMM d, h:mm a")} (${conn.lastSyncOk ? "ok" : "failed"})` : "Not yet"}</dd></div>
              <div><dt className="text-xs text-muted">Waiting to send</dt><dd data-testid="cal-pending">{pending.length ? `${pending.length} queued change${pending.length === 1 ? "" : "s"}` : "Nothing"}</dd></div>
              <div>
                <dt className="text-xs text-muted">Instant updates from Google</dt>
                <dd data-testid="cal-watch">{conn.channelExpiresAt ? `On, renews by ${fmt(conn.channelExpiresAt, tz, "MMM d")}` : https ? "Not active yet (starts with the next sync)" : "Off (needs the https site address); the daily sync and Sync now still work"}</dd>
              </div>
            </dl>
            {conn.needsReconnect && <p role="alert" className="mt-3 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger" data-testid="needs-reconnect">Google stopped accepting the saved sign-in. Disconnect and connect again.</p>}
            {conn.lastError && !conn.needsReconnect && <p role="alert" className="mt-3 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger" data-testid="cal-error">Last problem: {conn.lastError} <Link className="link" href="/settings/errors">See errors</Link></p>}
            <ActionForm action={syncCalendarNow} className="mt-4 flex flex-wrap items-center gap-3" data-testid="sync-form">
              <Submit pendingText="Syncing...">Sync now</Submit>
            </ActionForm>
          </Section>
          <Section title="What shows up in Google">
            <ul className="mb-3 list-disc space-y-1 pl-5 text-sm">
              <li>Approved stays, as &quot;🛏 Alex · Library Loft&quot;. Stays are controlled by the app: if one is edited or deleted in Google it is put back and you get a notice.</li>
              <li>Confirmed events, each date separately, from 30 days ago to 180 days ahead. Moving or deleting one in Google changes it in the app.</li>
              <li>Away and not-hosting blocks. Moving or deleting them in Google changes the app.</li>
              <li>New events you add to the Game Palace calendar in Google are brought in (admins only). A title starting &quot;Away&quot; or &quot;✈&quot; becomes an away block; &quot;Not hosting&quot; becomes a not-hosting block.</li>
            </ul>
            <ActionForm action={setCalendarChores} className="flex flex-wrap items-center gap-4" data-testid="chores-form">
              <Check name="includeChores" label="Also show chores as all-day items (deleting one in Google skips that time)" defaultChecked={conn.includeChores} />
              <Submit className="btn btn-sm">Save</Submit>
            </ActionForm>
          </Section>
          <Section title="Share with another admin">
            {conn.sharedWith.length > 0 && <p className="mb-2 text-sm" data-testid="shared-with">Shared with: {conn.sharedWith.join(", ")}</p>}
            {shareable.length === 0 ? <p className="text-sm text-muted">No other admins with an email to share with.</p> : (
              <ActionForm action={shareGoogleCalendar} className="flex flex-wrap items-end gap-3" data-testid="share-form">
                <label className="text-sm">
                  <span className="mb-1 block text-xs text-muted">Admin</span>
                  <select name="email" className="input">{shareable.map((a) => <option key={a.id} value={a.email ?? ""}>{a.name} ({a.email})</option>)}</select>
                </label>
                <Submit className="btn btn-sm">Share (can make changes)</Submit>
              </ActionForm>
            )}
          </Section>
          <Section title="Disconnect">
            <ActionForm action={disconnectGoogleCalendar} className="flex flex-wrap items-center gap-3" data-testid="disconnect-form">
              <ConfirmButton message="Disconnect Google Calendar? Access is revoked and the saved sign-in is deleted.">Disconnect</ConfirmButton>
              <span className="text-xs text-muted">Revokes the app&apos;s access and deletes the saved sign-in. The calendar stays in Google.</span>
            </ActionForm>
          </Section>
          <Section title={`Recent sync activity`}>
            {log.length === 0 ? <p className="text-sm text-muted">Nothing yet.</p> : (
              <ul className="divide-y divide-line text-sm" data-testid="sync-log">
                {log.map((l) => (
                  <li key={l.id} className="flex flex-wrap gap-x-3 gap-y-0.5 py-2" data-ok={l.ok}>
                    <span className="text-xs text-muted">{fmt(l.at, tz, "MMM d, h:mm a")}</span>
                    <span className={`rounded px-1.5 text-xs font-semibold uppercase ${l.ok ? "bg-muted/15 text-muted" : "bg-danger/10 text-danger"}`}>{l.direction === "pull" ? "from Google" : l.direction === "push" ? "to Google" : "system"}</span>
                    <span className="font-medium">{l.action}</span>
                    {l.httpStatus && <span className="rounded bg-danger/10 px-1.5 text-xs font-semibold text-danger" data-testid="log-code">{l.httpStatus}{l.reason ? ` ${l.reason}` : ""}</span>}
                    {l.detail && <span className="basis-full text-xs text-muted">{l.detail}</span>}
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      )}
    </div>
  );
}
