import { deleteMyAppletData, regenerateCalendarToken, saveProfile } from "@/app/actions/portal";
import { ActionForm, ConfirmButton, Submit } from "@/components/client";
import { Check, Field, Section } from "@/components/ui";
import { getCurrentUser, getPreview, requireUserPage } from "@/lib/authz";
import { appUrl } from "@/lib/email";
import { CATEGORY_LABEL, type NotifyCategory } from "@/lib/notify";
import { loadProfile } from "@/lib/portal-data";
import { loadMyPoints } from "@/lib/gpp-data";
import { ensureSettings } from "@/lib/data";
import { fmt } from "@/lib/time";
import { usageFor } from "@/lib/applets/data";
import { appletsFor } from "@/lib/applets/registry";
import { fmtBytes } from "@/lib/applets/format";

export const metadata = { title: "Profile · Game Palace" };

const GUEST_CATS: NotifyCategory[] = ["decisions", "comments", "reminders", "polls"];
const ADMIN_CATS: NotifyCategory[] = ["requests", "digest", "alerts", "members"];

export default async function Profile() {
  const user = await requireUserPage();
  const p = await loadProfile({ id: user.id, role: user.role, name: user.name });
  if (!p) return null;
  const u = p.user;
  const realAdmin = (await getCurrentUser())?.role === "admin" && !(await getPreview());
  const cats = realAdmin ? [...GUEST_CATS, ...ADMIN_CATS] : GUEST_CATS;
  const pts = await loadMyPoints(user.id);
  const tz = (await ensureSettings()).timezone;
  // Tool data is private: nothing about it is shown while an admin previews someone.
  const previewing = !!(await getPreview());
  const toolUse = previewing ? null : await usageFor(user.id);
  const myTools = appletsFor(user.role === "admin" ? "admin" : "visitor");
  const feed = `${appUrl()}/api/calendar/me/${u.calendarToken}`;
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold text-walnut sm:text-3xl">Profile</h1>
      {pts && (
        <Section title="Game Palace Points">
          <p id="points" className="text-2xl font-bold text-brand" data-testid="my-gpp">Game Palace Points: {pts.balance} GPP</p>
          {pts.history.length > 0 && (
            <ul className="mt-2 divide-y divide-line text-sm" data-testid="my-gpp-history">
              {pts.history.map((h) => <li key={h.id} className="flex justify-between gap-3 py-1.5"><span className="text-muted">{fmt(h.createdAt, tz, "MMM d")} · {h.kind}{h.note ? ` · ${h.note}` : ""}</span><span className={h.delta < 0 ? "text-danger" : "text-moss"}>{h.delta > 0 ? "+" : ""}{h.delta}</span></li>)}
            </ul>
          )}
        </Section>
      )}
      <ActionForm action={saveProfile} className="space-y-5" data-testid="profile-form">
        <Section title="About you">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name"><input className="input" name="name" defaultValue={u.name} required maxLength={80} /></Field>
            <Field label="Phone"><input className="input" name="phone" type="tel" defaultValue={u.phone ?? ""} /></Field>
            <Field label="Dietary notes"><input className="input" name="dietaryNotes" defaultValue={u.dietaryNotes ?? ""} /></Field>
            <Field label="Preferred room">
              <select className="input" name="preferredRoomId" defaultValue={u.preferredRoomId ?? ""}>
                <option value="">No preference</option>
                {p.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </Field>
          </div>
          <div className="mt-3 space-y-1">
            <Check name="petAllergy" label="I'm allergic to pets" defaultChecked={u.petAllergy} />
            <Check name="hasDog" label="I have a dog" defaultChecked={u.hasDog} />
          </div>
          <Field label="Dog details (name, size, quirks)" className="mt-3"><input className="input" name="dogNotes" defaultValue={u.dogNotes ?? ""} /></Field>
          <p className="mt-3 text-sm text-muted">Partner: {p.partner ?? "none linked"}. {p.partner ? "" : "Ask the hosts to link you."} Partners are managed by the hosts.</p>
        </Section>
        <Section title="Email me about">
          <p className="mb-2 text-xs text-muted">You always get these in the app. Untick to stop the emails.</p>
          <div className="space-y-1">
            {cats.map((c) => <input key={`h${c}`} type="hidden" name={`shown_${c}`} value="1" />)}
            {cats.map((c) => <Check key={c} name={`notify_${c}`} label={CATEGORY_LABEL[c]} defaultChecked={u.notifyPrefs[c] !== false} />)}
          </div>
        </Section>
        <Section title="My calendar feed">
          <Check name="calendarIncludePublicEvents" label="Include all public Palace events (not only the ones I RSVP to)" defaultChecked={u.calendarIncludePublicEvents} />
        </Section>
        <Submit pendingText="Saving…">Save profile</Submit>
      </ActionForm>
      {toolUse && myTools.length > 0 && (
        <Section title="My tool data">
          <p className="text-sm text-muted">What you save in a tool is private to you. Nobody else, including the hosts, can read it.</p>
          <ul className="mt-2 divide-y divide-line" data-testid="tool-data">
            {myTools.map((a) => {
              const u = toolUse.get(a.id);
              return (
                <li key={a.id} className="flex flex-wrap items-center gap-2 py-2" data-testid={`tool-data-${a.id}`}>
                  <span className="min-w-0 flex-1 text-sm"><b>{a.icon} {a.name}</b><span className="block text-muted">{u ? `${fmtBytes(u.bytes)} · updated ${u.updatedAt ? fmt(u.updatedAt, tz, "MMM d, h:mm a") : "—"}` : "Nothing saved"}</span></span>
                  {u && <a className="btn btn-sm" href={`/api/applets/${a.id}/export`} download data-testid="tool-export">Export</a>}
                  {u && <form action={deleteMyAppletData}><input type="hidden" name="appletId" value={a.id} /><ConfirmButton message={`Delete everything you saved in ${a.name}? This can't be undone.`}>Delete all</ConfirmButton></form>}
                </li>
              );
            })}
          </ul>
        </Section>
      )}
      <Section title="Your personal calendar link">
        <p className="text-sm text-muted">Subscribe in Google Calendar or Apple Calendar to see your stays and the events you RSVP to. Keep this link private.</p>
        <input readOnly className="input mt-2 font-mono text-xs" value={feed} aria-label="Calendar feed URL" data-testid="feed-url" />
        <form action={regenerateCalendarToken} className="mt-2">
          <ConfirmButton message="Make a new link? The old one will stop working." className="btn btn-sm">Make a new link</ConfirmButton>
        </form>
      </Section>
    </div>
  );
}
