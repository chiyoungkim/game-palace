import { requireAdminPage } from "@/lib/authz";
import { SplitButton } from "@/components/SplitButton";
import { stayLink } from "@/lib/integration/split-data";
import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { approveStay, assignRoom, cancelStay, declineStay, reopenStay } from "@/app/actions/stays";
import { ActionForm, ConfirmButton, Submit } from "@/components/client";
import { Badge, Check, Hidden, LinkButton, PageHeader, Section, Warnings } from "@/components/ui";
import { likesLines } from "@/lib/favorites-data";
import { guestLabel, loadHouse, ruleContext, toStayLike } from "@/lib/data";
import { fmtDay, fmtRange, fmtShort, nights } from "@/lib/format";
import { checkStay, hasBlock } from "@/lib/rules";
import { StayGuestsEditor } from "@/components/StayGuestsEditor";
import { guestNamesOf, guestRowsOf, guestUserIds } from "@/lib/stay-guests";

export default async function StayDetail({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireAdminPage();
  const { id } = await params;
  const stayId = Number(id);
  if (!Number.isInteger(stayId)) notFound();
  const house = await loadHouse();
  const stay = house.stays.find((s) => s.id === stayId);
  if (!stay) notFound();
  const tz = house.settings.timezone;
  const db = await getDb();
  const tasks = await db.select().from(schema.cleaningTasks).where(eq(schema.cleaningTasks.stayId, stay.id));
  const requests = await db.select().from(schema.gameRequests).where(eq(schema.gameRequests.stayId, stay.id));
  const games = await db.select().from(schema.games);

  const warnings = checkStay(toStayLike(stay, house.userById, house.roomById), ruleContext(house, stay));
  const blocked = hasBlock(warnings);
  const guest = house.userById.get(stay.guestId);
  const memberUsers = guestUserIds(stay).map((id) => house.userById.get(id)).filter((u): u is NonNullable<typeof u> => !!u);
  const party = guestRowsOf(stay);
  const room = stay.roomId ? house.roomById.get(stay.roomId) : null;
  const event = stay.eventId ? house.events.find((e) => e.id === stay.eventId) : null;
  const canDecide = stay.status === "requested" || stay.status === "approved";

  const rows: [string, React.ReactNode][] = [
    ["When", fmtRange(stay.arriveAt, stay.departAt, tz) + ` (${nights(stay.arriveAt, stay.departAt)} nights)`],
    ["Room", room ? `${room.name}${room.bedDescription ? ` — ${room.bedDescription}` : ""}` : "Unassigned"],
    ["Party", <span key="party" data-testid="stay-party">{party.length} {party.length === 1 ? "person" : "people"}: {guestNamesOf(stay, house.userById).join(", ")}</span>],
    ["Dog", stay.bringingDog ? `${stay.dogCount} dog${stay.dogCount === 1 ? "" : "s"}${guest?.dogNotes ? ` — ${guest.dogNotes}` : ""}` : "No"],
    ["Pet allergy", memberUsers.some((u) => u.petAllergy) ? "Yes" : "No"],
    ["Early check-in / late checkout", `${stay.earlyCheckin ? "Early" : "—"} / ${stay.lateCheckout ? "Late" : "—"}`],
    ["Pickup", stay.pickupNeeded ? (stay.pickupDetails ?? "Needed") : "No"],
    ["Dietary", stay.dietaryNotes],
    ["Plus-one", stay.plusOneNotes],
    ["Guest notes", stay.guestNotes],
    ["Host notes", stay.hostNotes],
    ["Event", event ? <Link key="e" className="link" href={stay.eventOccurrenceStart ? `/events/${event.id}?o=${encodeURIComponent(stay.eventOccurrenceStart.toISOString())}` : `/events/${event.id}`}>{event.title}{stay.eventOccurrenceStart ? ` · ${fmtDay(stay.eventOccurrenceStart, house.settings.timezone)}` : ""}</Link> : null],
  ];

  const likes = [...(await likesLines(memberUsers.map((u) => ({ id: u.id, name: u.name }))) ).values()];
  return (
    <>
      <PageHeader
        title={guestLabel(stay, house.userById)}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={stay.status} />
            <Badge tone={stay.visibility} />
            <span>{fmtShort(stay.arriveAt, tz)} → {fmtShort(stay.departAt, tz)}</span>
          </span>
        }
        actions={<span className="flex flex-wrap gap-2"><SplitButton href={stay.status === "approved" ? await stayLink(me, stay.id) : null} /><LinkButton href={`/stays/${stay.id}/edit`}>Edit</LinkButton></span>}
      />
      <div className="grid gap-4 lg:grid-cols-5">
        <div className="space-y-4 lg:col-span-3">
          {likes.length > 0 && (
            <div className="rounded-xl border border-plum/40 bg-plum/5 px-4 py-3 text-sm" data-testid="likes-line">
              <p className="mb-1 text-xs font-semibold text-plum">🔒 Admin only</p>
              {likes.map((l) => <p key={l}>🛒 {l}</p>)}
            </div>
          )}
          <Section title="Details">
            <StayGuestsEditor stayId={stay.id} members={house.users.filter((u) => !u.disabled).map((u) => ({ id: u.id, name: u.name }))} userIds={guestUserIds(stay)} names={party.filter((g) => g.userId == null).map((g) => g.guestName ?? "")} primaryId={stay.guestId} />
            <dl className="divide-y divide-line text-sm">
              {rows.filter(([, v]) => v).map(([k, v]) => (
                <div key={k} className="grid grid-cols-3 gap-3 py-2">
                  <dt className="font-medium text-muted">{k}</dt>
                  <dd className="col-span-2">{v}</dd>
                </div>
              ))}
            </dl>
          </Section>
          <Section title="Cleaning tasks">
            {tasks.length === 0 ? (
              <p className="text-sm text-muted">Cleaning tasks are created once the stay is approved with a room.</p>
            ) : (
              <ul className="divide-y divide-line text-sm" data-testid="stay-tasks">
                {tasks.map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-2 py-2">
                    <span>{t.title}</span>
                    <span className="flex items-center gap-2 text-muted">
                      {t.urgent && <Badge tone="urgent">urgent</Badge>}
                      <Badge tone={t.status} />
                      {fmtShort(t.dueAt, tz)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          {requests.length > 0 && (
            <Section title="Game requests">
              <ul className="divide-y divide-line text-sm">
                {requests.map((r) => (
                  <li key={r.id} className="flex justify-between py-2">
                    <span>{games.find((g) => g.id === r.gameId)?.name} ({r.kind})</span>
                    <Badge tone={r.status} />
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </div>

        <div className="space-y-4 lg:col-span-2">
          <Section title="Warnings">
            {warnings.length === 0 ? (
              <p className="text-sm text-moss" data-testid="no-warnings">No warnings — looks good.</p>
            ) : (
              <Warnings warnings={warnings} />
            )}
            <p className="mt-3 text-xs text-muted">Checked against approved stays, host availability and house limits.</p>
          </Section>

          <Section title="Decision">
            {!room && (
              <form action={assignRoom} className="mb-4 flex gap-2">
                <Hidden name="id" value={stay.id} />
                <select name="roomId" className="input" defaultValue="" aria-label="Assign room">
                  <option value="">Assign a room…</option>
                  {house.rooms.filter((r) => r.active).map((r) => (
                    <option key={r.id} value={r.id}>{r.name}</option>
                  ))}
                </select>
                <button className="btn">Assign</button>
              </form>
            )}
            {stay.status === "requested" && (
              <ActionForm action={approveStay} className="space-y-3">
                <Hidden name="id" value={stay.id} />
                {!blocked && warnings.length > 0 && <Check name="override" label="Approve anyway — I've reviewed the warnings" />}
                {blocked && <p className="text-sm text-danger">A blocking conflict must be fixed before this can be approved.</p>}
                {!blocked && (
                  <div className="flex flex-wrap gap-2">
                    <Submit className="btn btn-primary" pendingText="Approving…">
                      {warnings.length > 0 ? "Approve with warnings" : "Approve"}
                    </Submit>
                  </div>
                )}
              </ActionForm>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              {stay.status === "requested" && (
                <form action={declineStay}>
                  <Hidden name="id" value={stay.id} />
                  <ConfirmButton message="Decline this request?">Decline</ConfirmButton>
                </form>
              )}
              {canDecide && (
                <form action={cancelStay}>
                  <Hidden name="id" value={stay.id} />
                  <ConfirmButton message="Cancel this stay? Its to-do cleaning tasks will be removed.">Cancel stay</ConfirmButton>
                </form>
              )}
              {(stay.status === "declined" || stay.status === "cancelled") && (
                <form action={reopenStay}>
                  <Hidden name="id" value={stay.id} />
                  <button className="btn btn-sm">Reopen as requested</button>
                </form>
              )}
            </div>
            {stay.status === "approved" && <p className="mt-3 text-sm text-moss">Approved{stay.decidedAt ? ` on ${fmtShort(stay.decidedAt, tz)}` : ""}.</p>}
          </Section>
        </div>
      </div>
    </>
  );
}
