import Link from "next/link";
import { notFound } from "next/navigation";
import { withdrawChange, withdrawRequest } from "@/app/actions/portal";
import { ConfirmButton } from "@/components/client";
import { Markdown } from "@/components/Markdown";
import { RequestForm } from "@/components/RequestForm";
import { GoingLine, RsvpButtons } from "@/components/Rsvp";
import { ChangeForm, CommentThread } from "@/components/StayParts";
import { Badge, Section } from "@/components/ui";
import { requireUserPage } from "@/lib/authz";
import { SplitButton } from "@/components/SplitButton";
import { stayLink } from "@/lib/integration/split-data";
import { fmtRange, fmtShort } from "@/lib/format";
import { loadRequestForm, loadStayDetail } from "@/lib/portal-data";
import { toInputValue } from "@/lib/time";

export const metadata = { title: "Stay · Game Palace" };

export default async function StayPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ edit?: string }> }) {
  const user = await requireUserPage();
  const { id } = await params;
  const sp = await searchParams;
  const viewer = { id: user.id, role: user.role, name: user.name };
  const sid = Number(id);
  if (!Number.isInteger(sid)) notFound();
  const d = await loadStayDetail(viewer, sid, new Date());
  if (!d) notFound();
  const { stay: s, tz, raw } = d;
  const pending = s.status === "requested";
  const form = pending && d.isRequester && sp.edit ? await loadRequestForm(viewer, new Date()) : null;
  return (
    <div className="space-y-5">
      <Link href="/my-stays" className="text-sm text-brand hover:underline">← My stays</Link>
      <div>
        <h1 className="text-2xl font-semibold text-walnut sm:text-3xl">{fmtRange(s.arriveAt, s.departAt, tz)}</h1>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          {pending && <Badge tone="pending">waiting for approval</Badge>}
          {s.status === "approved" && !s.cancelled && <Badge tone="approved">approved</Badge>}
          {s.cancelled && <Badge tone="cancelled">cancelled</Badge>}
          {s.declined && <Badge tone="declined">declined</Badge>}
          <Badge tone={s.visibility}>{s.visibility === "public" ? "visible to friends" : "hosts only"}</Badge>
        </div>
        {s.status === "approved" && !s.cancelled && <div className="mt-2"><SplitButton href={await stayLink(user, s.id)} /></div>}
      </div>

      {form ? (
        <Section title="Edit your request">
          <RequestForm
            edit
            data={form}
            initial={{
              id: s.id,
              arriveAt: toInputValue(raw.arriveAt, tz),
              departAt: toInputValue(raw.departAt, tz),
              withPartner: raw.withPartner,
              extraUserIds: raw.extraUserIds,
              extraNames: raw.extraNames,
              placeMode: raw.staysElsewhere ? "elsewhere" : raw.preferredRoomId ? "room" : "palace",
              preferredRoomId: raw.preferredRoomId,
              elsewhereLabel: raw.elsewhereLabel ?? "",
              elsewhereAddress: raw.elsewhereAddress ?? "",
              bringingDog: raw.bringingDog,
              dogCount: raw.dogCount,
              pickupNeeded: raw.pickupNeeded,
              pickupDetails: raw.pickupDetails ?? "",
              earlyCheckin: raw.earlyCheckin,
              lateCheckout: raw.lateCheckout,
              dietaryNotes: raw.dietaryNotes ?? "",
              plusOneNotes: raw.plusOneNotes ?? "",
              event: raw.eventId ? `${raw.eventId}${raw.eventOccurrenceStart ? "@" + raw.eventOccurrenceStart.toISOString() : ""}` : "",
              visibility: s.visibility === "private" ? "private" : "public",
              guestNotes: raw.guestNotes ?? "",
            }}
          />
        </Section>
      ) : (
        <Section title="The plan">
          <dl className="space-y-1.5 text-sm">
            <div><dt className="inline font-medium">Where: </dt><dd className="inline">{s.external ? "📍 " : "🏠 "}{s.place}</dd></div>
            {s.withPartner && <div><dt className="inline font-medium">With: </dt><dd className="inline">{s.withPartner}</dd></div>}
            {raw.bringingDog && <div><dt className="inline font-medium">Dog: </dt><dd className="inline">{raw.dogCount || 1}</dd></div>}
            {raw.pickupNeeded && <div><dt className="inline font-medium">Pickup: </dt><dd className="inline">{raw.pickupDetails ?? "requested"}</dd></div>}
            {raw.earlyCheckin && <div>Early check-in requested</div>}
            {raw.lateCheckout && <div>Late checkout requested</div>}
            {raw.guestNotes && <div><dt className="inline font-medium">Your note: </dt><dd className="inline">{raw.guestNotes}</dd></div>}
          </dl>
          {s.details && (
            <dl className="mt-3 space-y-1 rounded-lg bg-[#f3eadb] p-3 text-sm" data-testid="stay-details">
              {s.details.address && <div><dt className="inline font-medium">Address: </dt><dd className="inline">{s.details.address}{s.details.mapsUrl && <> · <a className="link" href={s.details.mapsUrl} target="_blank" rel="noreferrer">Open in Google Maps</a></>}</dd></div>}
              {s.details.hostContact && <div><dt className="inline font-medium">Host contact: </dt><dd className="inline">{s.details.hostContact}</dd></div>}
              {s.details.link && <div><dt className="inline font-medium">Listing: </dt><dd className="inline"><a className="link" href={s.details.link} target="_blank" rel="noreferrer">{s.details.link}</a></dd></div>}
            </dl>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {pending && d.isRequester && <Link className="btn btn-sm" href={`/my-stays/${s.id}?edit=1`}>Edit request</Link>}
            {pending && d.isRequester && (
              <form action={withdrawRequest}>
                <input type="hidden" name="id" value={s.id} />
                <ConfirmButton message="Withdraw this request?">Withdraw</ConfirmButton>
              </form>
            )}
            {s.status === "approved" && !s.cancelled && (
              <>
                <a className="btn btn-sm" href={`/api/stays/${s.id}/ics`}>Add to calendar (.ics)</a>
                <a className="btn btn-sm" href={d.googleLink} target="_blank" rel="noreferrer">Google Calendar</a>
              </>
            )}
          </div>
        </Section>
      )}

      {s.pendingChange && (
        <Section title="Change waiting for the hosts">
          <p className="text-sm" data-testid="pending-change">{s.pendingChange.summary}{d.changeNote ? ` · “${d.changeNote}”` : ""}</p>
          <form action={withdrawChange} className="mt-2">
            <input type="hidden" name="id" value={s.pendingChange.id} />
            <ConfirmButton message="Withdraw this change request?">Withdraw change</ConfirmButton>
          </form>
        </Section>
      )}
      {s.status === "approved" && !s.cancelled && !s.pendingChange && (
        <ChangeFormLoader stayId={s.id} arriveAt={toInputValue(raw.arriveAt, tz)} departAt={toInputValue(raw.departAt, tz)} />
      )}

      {s.status === "approved" && d.around.length > 0 && (
        <Section title="Who else is around">
          <ul className="space-y-1 text-sm" data-testid="around">
            {d.around.map((a, i) => <li key={i}><b>{a.names}</b> <span className="text-muted">· {a.external ? `📍 ${a.place}` : "🏠 At the Palace"} · {fmtRange(a.arriveAt, a.departAt, tz)}</span></li>)}
          </ul>
        </Section>
      )}

      {d.events.length > 0 && (
        <Section title="Events during your stay">
          <ul className="space-y-4">
            {d.events.map((e) => (
              <li key={`${e.eventId}${e.occ}`} className="space-y-2">
                <Link className="font-semibold text-walnut hover:underline" href={`/welcome/events/${e.eventId}?o=${encodeURIComponent(e.occ)}`}>{e.title}</Link>
                <p className="text-sm text-muted">{fmtShort(e.startAt, tz)}</p>
                <RsvpButtons ev={e} />
                <GoingLine ev={e} />
              </li>
            ))}
          </ul>
        </Section>
      )}

      {d.games.length > 0 && (
        <Section title="Your game requests">
          <ul className="space-y-1 text-sm">{d.games.map((g) => <li key={g.id}>🎲 {g.game}{g.forDate ? ` · ${g.forDate}` : ""} <Badge tone={g.status} /></li>)}</ul>
        </Section>
      )}

      {d.guide.length > 0 && (
        <Section title="House guide" actions={<Link className="link text-sm" href="/guide">Open full guide</Link>}>
          <div className="space-y-4" data-testid="stay-guide">
            {d.guide.map((g) => <div key={g.id}><h3 className="font-semibold text-walnut">{g.title}</h3><Markdown source={g.body} /></div>)}
          </div>
        </Section>
      )}

      <Section>
        <CommentThread subjectType="stay" subjectId={s.id} items={d.thread.map((c) => ({ id: c.id, author: c.author, mine: c.mine, fromHost: c.fromHost, body: c.body, when: fmtShort(c.createdAt, tz) }))} />
      </Section>
    </div>
  );
}

async function ChangeFormLoader({ stayId, arriveAt, departAt }: { stayId: number; arriveAt: string; departAt: string }) {
  const user = await requireUserPage();
  const data = await loadRequestForm({ id: user.id, role: user.role, name: user.name }, new Date());
  return <ChangeForm stayId={stayId} arriveAt={arriveAt} departAt={departAt} rooms={data.rooms.map((r) => ({ id: r.id, name: r.name }))} canChooseRoom={data.canChooseRoom} />;
}
