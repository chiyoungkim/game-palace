import Link from "next/link";
import { bulkApprove, decideChangeRequest, decideEventProposal, decideGameRequestInbox, decideStayRequest } from "@/app/actions/requests";
import { getDb, schema } from "@/db";
import { ActionForm, Submit } from "@/components/client";
import { InboxDecision } from "@/components/InboxDecision";
import { CommentThread } from "@/components/StayParts";
import { Badge, Empty, PageHeader, Section, Warnings } from "@/components/ui";
import { requireAdminPage } from "@/lib/authz";
import { likesLines } from "@/lib/favorites-data";
import { guestRowsOf, guestUserIds } from "@/lib/stay-guests";
import { StayGuestsEditor } from "@/components/StayGuestsEditor";
import { guestLabel, loadHouse, partySizeOf } from "@/lib/data";
import { fmtRange, fmtShort, nights } from "@/lib/format";
import { warningsForRequest } from "@/lib/gamewarn";
import { changeWarnings, elsewhereWarnings, stayWarnings } from "@/lib/inbox";
import { loadThread } from "@/lib/portal-data";
import { loadProposedPolls } from "@/lib/polls-data";
import { decidePollProposal } from "@/app/actions/polls";
import { describeChange } from "@/lib/requests";
import { ScrollToFocus } from "@/components/ScrollToFocus";

export const metadata = { title: "Requests · Game Palace" };

export default async function RequestsInbox({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const focus = (await searchParams).id ?? "";
  const admin = await requireAdminPage();
  const viewer = { id: admin.id, role: admin.role, name: admin.name };
  const house = await loadHouse();
  const tz = house.settings.timezone;
  const db = await getDb();
  const [changes, gameReqs, games, proposals] = await Promise.all([
    db.select().from(schema.stayChangeRequests),
    db.select().from(schema.gameRequests),
    db.select().from(schema.games),
    db.select().from(schema.events),
  ]);
  const requested = house.stays.filter((s) => s.status === "requested");
  const pendingChanges = changes.filter((c) => c.status === "pending");
  const pendingGames = gameReqs.filter((g) => g.status === "pending");
  const eventProps = proposals.filter((e) => e.status === "proposed");
  const pollProps = await loadProposedPolls();
  const total = requested.length + pendingChanges.length + pendingGames.length + eventProps.length + pollProps.length;
  const rooms = house.rooms.filter((r) => r.active).map((r) => ({ id: r.id, name: r.kind === "external" ? r.locationLabel || r.name : r.name, external: r.kind === "external" }));
  const gameById = new Map(games.map((g) => [g.id, g]));
  const roomName = (id: number) => house.roomById.get(id)?.name ?? "room";
  const bulkable: string[] = [];
  const likeLine = await likesLines(requested.flatMap((s) => guestUserIds(s)).map((id) => ({ id, name: house.userById.get(id)?.name ?? "" })));

  const stayCards = await Promise.all(
    requested.map(async (s) => {
      const roomId = s.roomId ?? s.preferredRoomId ?? null;
      const warnings = roomId ? stayWarnings(house, s, roomId) : s.staysElsewhere ? elsewhereWarnings(house, s) : stayWarnings(house, s, null);
      const thread = (await loadThread(viewer, "stay", s.id)) ?? [];
      return { s, roomId, warnings, thread };
    }),
  );
  const changeCards = await Promise.all(
    pendingChanges.map(async (c) => {
      const stay = house.stays.find((s) => s.id === c.stayId);
      const warnings = stay ? changeWarnings(house, stay, c) : [];
      const thread = (await loadThread(viewer, "change", c.id)) ?? [];
      return { c, stay, warnings, thread };
    }),
  );
  const gameCards = await Promise.all(pendingGames.map(async (g) => ({ g, warnings: await warningsForRequest(g.id), thread: (await loadThread(viewer, "game", g.id)) ?? [] })));
  const eventCards = await Promise.all(eventProps.map(async (e) => ({ e, thread: (await loadThread(viewer, "event", e.id)) ?? [] })));
  const th = (t: Awaited<ReturnType<typeof loadThread>>) => (t ?? []).map((x) => ({ id: x.id, author: x.author, mine: x.mine, fromHost: x.fromHost, body: x.body, when: fmtShort(x.createdAt, tz) }));

  for (const x of stayCards) if (x.warnings.length === 0 && x.roomId) bulkable.push(`stay:${x.s.id}`);
  for (const x of changeCards) if (x.warnings.length === 0) bulkable.push(`change:${x.c.id}`);
  for (const x of gameCards) if (x.warnings.length === 0) bulkable.push(`game:${x.g.id}`);
  for (const x of eventCards) bulkable.push(`event:${x.e.id}`);

  const Box = ({ k, warned }: { k: string; warned: boolean }) =>
    warned ? <span className="text-xs text-muted" title="Has warnings: review individually">review</span> : <input type="checkbox" name="keys" value={k} form="bulk" className="size-5 accent-brand" aria-label="Select for bulk approve" data-testid="bulk-check" />;

  return (
    <>
      <ScrollToFocus id={focus} />
      <PageHeader title="Requests" subtitle={total === 0 ? "Nothing waiting." : `${total} waiting for you`} />
      {total === 0 && <Empty>Inbox zero. New stay requests, changes, game requests and event proposals show up here.</Empty>}
      {bulkable.length > 1 && (
        <ActionForm id="bulk" action={bulkApprove} className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-card p-3">
          <span className="text-sm text-muted">Tick the clean ones (no warnings) and approve them together.</span>
          <Submit className="btn btn-sm" pendingText="Approving…">Approve selected</Submit>
        </ActionForm>
      )}
      <div className="space-y-6">
        {stayCards.length > 0 && (
          <Section title={`Stay requests (${stayCards.length})`}>
            <ul className="space-y-4" data-testid="stay-requests">
              {stayCards.map(({ s, roomId, warnings, thread }) => (
                <li key={s.id} id="stay-{s.id}" className={`rounded-xl border p-3 sm:p-4 ${focus === `stay-${s.id}` ? "border-brand ring-2 ring-brand/40" : "border-line"}`} data-testid="request-card" data-kind="stay" data-focused={focus === `stay-${s.id}` ? "1" : undefined}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-walnut">{guestLabel(s, house.userById)} <span className="font-normal text-muted">· {partySizeOf(s)} {partySizeOf(s) === 1 ? "person" : "people"}</span></p>
                      <p className="text-sm">{fmtRange(s.arriveAt, s.departAt, tz)} · {nights(s.arriveAt, s.departAt)} night{nights(s.arriveAt, s.departAt) === 1 ? "" : "s"}</p>
                    </div>
                    <Box k={`stay:${s.id}`} warned={warnings.length > 0 || !roomId} />
                  </div>
                  <ul className="mt-2 flex flex-wrap gap-1.5 text-xs">
                    <li><Badge tone={s.visibility} /></li>
                    {s.bringingDog && <li><span className="badge bg-sky/15 text-sky">🐕 {Math.max(s.dogCount, 1)}</span></li>}
                    {s.pickupNeeded && <li><span className="badge bg-muted/15 text-muted">pickup: {s.pickupDetails ?? "yes"}</span></li>}
                    {s.earlyCheckin && <li><span className="badge bg-muted/15 text-muted">early check-in</span></li>}
                    {s.lateCheckout && <li><span className="badge bg-muted/15 text-muted">late checkout</span></li>}
                    {s.preferredRoomId && <li><span className="badge bg-moss/15 text-moss">prefers {roomName(s.preferredRoomId)}</span></li>}
                    {s.staysElsewhere && <li><span className="badge bg-plum/15 text-plum">📍 elsewhere: {s.elsewhereLabel}{s.elsewhereAddress ? ` (${s.elsewhereAddress})` : ""}</span></li>}
                    {s.eventId && <li><span className="badge bg-plum/15 text-plum">for an event</span></li>}
                  </ul>
                  {guestUserIds(s).map((uid) => likeLine.get(uid) && <p key={uid} className="mt-2 text-sm text-plum" data-testid="likes-line">🔒 🛒 {likeLine.get(uid)}</p>)}
                  {(s.guestNotes || s.dietaryNotes || s.plusOneNotes) && (
                    <p className="mt-2 text-sm text-muted">{[s.guestNotes && `“${s.guestNotes}”`, s.dietaryNotes && `Diet: ${s.dietaryNotes}`, s.plusOneNotes && `+1: ${s.plusOneNotes}`].filter(Boolean).join(" · ")}</p>
                  )}
                  <Warnings warnings={warnings} className="mt-2" />
                  <StayGuestsEditor stayId={s.id} members={house.users.filter((u) => !u.disabled).map((u) => ({ id: u.id, name: u.name }))} userIds={guestUserIds(s)} names={guestRowsOf(s).filter((g) => g.userId == null).map((g) => g.guestName ?? "")} primaryId={s.guestId} />
                  <InboxDecision action={decideStayRequest} id={s.id} rooms={rooms} defaultRoomId={roomId} elsewhere={s.staysElsewhere && !roomId ? s.elsewhereLabel : null} hasWarnings={warnings.length > 0} approveValue="approved" />
                  <div className="mt-3"><CommentThread subjectType="stay" subjectId={s.id} items={th(thread)} title="Conversation" /></div>
                  <p className="mt-2 text-right text-xs"><Link className="link" href={`/stays/${s.id}`}>Open full stay</Link></p>
                </li>
              ))}
            </ul>
          </Section>
        )}

        {changeCards.length > 0 && (
          <Section title={`Change requests (${changeCards.length})`}>
            <ul className="space-y-4" data-testid="change-requests">
              {changeCards.map(({ c, stay, warnings, thread }) => (
                <li key={c.id} id="change-{c.id}" className={`rounded-xl border p-3 sm:p-4 ${focus === `change-${c.id}` ? "border-brand ring-2 ring-brand/40" : "border-line"}`} data-testid="request-card" data-kind="change" data-focused={focus === `change-${c.id}` ? "1" : undefined}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-walnut">{stay ? guestLabel(stay, house.userById) : "Guest"}</p>
                      <p className="text-sm text-muted">Now: {stay ? fmtRange(stay.arriveAt, stay.departAt, tz) : "?"}</p>
                      <p className="text-sm">{describeChange(c, (d) => fmtShort(d, tz), roomName)}</p>
                      {c.note && <p className="text-sm text-muted">“{c.note}”</p>}
                    </div>
                    <Box k={`change:${c.id}`} warned={warnings.length > 0} />
                  </div>
                  <Warnings warnings={warnings} className="mt-2" />
                  <InboxDecision action={decideChangeRequest} id={c.id} hasWarnings={warnings.length > 0} approveValue="approved" />
                  <div className="mt-3"><CommentThread subjectType="change" subjectId={c.id} items={th(thread)} title="Conversation" /></div>
                </li>
              ))}
            </ul>
          </Section>
        )}

        {gameCards.length > 0 && (
          <Section title={`Game requests (${gameCards.length})`}>
            <ul className="space-y-4" data-testid="game-requests">
              {gameCards.map(({ g, warnings, thread }) => (
                <li key={g.id} id="game-{g.id}" className={`rounded-xl border p-3 sm:p-4 ${focus === `game-${g.id}` ? "border-brand ring-2 ring-brand/40" : "border-line"}`} data-testid="request-card" data-kind="game" data-focused={focus === `game-${g.id}` ? "1" : undefined}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-walnut">🎲 {gameById.get(g.gameId)?.name ?? "Game"}</p>
                      {g.expansionIds.length > 0 && <p className="text-sm text-muted" data-testid="with-expansions">with {g.expansionIds.map((id) => gameById.get(id)?.name ?? "expansion").join(", ")}</p>}
                      <p className="text-sm text-muted">{house.userById.get(g.requestedById)?.name ?? "Someone"} · {g.kind === "reserve" ? `reserve for ${g.forDate}` : "suggested as an activity"}{g.note ? ` · “${g.note}”` : ""}</p>
                    </div>
                    <Box k={`game:${g.id}`} warned={warnings.length > 0} />
                  </div>
                  <Warnings warnings={warnings} className="mt-2" />
                  <InboxDecision action={decideGameRequestInbox} id={g.id} hasWarnings={warnings.length > 0} approveValue="approved" />
                  <div className="mt-3"><CommentThread subjectType="game" subjectId={g.id} items={th(thread)} title="Conversation" /></div>
                </li>
              ))}
            </ul>
          </Section>
        )}

        {eventCards.length > 0 && (
          <Section title={`Event proposals (${eventCards.length})`}>
            <ul className="space-y-4" data-testid="event-proposals">
              {eventCards.map(({ e, thread }) => (
                <li key={e.id} id="event-{e.id}" className={`rounded-xl border p-3 sm:p-4 ${focus === `event-${e.id}` ? "border-brand ring-2 ring-brand/40" : "border-line"}`} data-testid="request-card" data-kind="event" data-focused={focus === `event-${e.id}` ? "1" : undefined}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-walnut">🎉 {e.title}</p>
                      <p className="text-sm text-muted">{e.proposedById ? house.userById.get(e.proposedById)?.name : "Someone"} · {fmtRange(e.startAt, e.endAt, tz)}{e.expectedHeadcount ? ` · about ${e.expectedHeadcount} people` : ""}</p>
                      {e.description && <p className="text-sm">{e.description}</p>}
                    </div>
                    <Box k={`event:${e.id}`} warned={false} />
                  </div>
                  <InboxDecision action={decideEventProposal} id={e.id} hasWarnings={false} approveValue="confirmed" approveLabel="Confirm event" />
                  <div className="mt-3"><CommentThread subjectType="event" subjectId={e.id} items={th(thread)} title="Conversation" /></div>
                  <p className="mt-2 text-right text-xs"><Link className="link" href={`/events/${e.id}`}>Open event</Link></p>
                </li>
              ))}
            </ul>
          </Section>
        )}

        {pollProps.length > 0 && (
          <Section title={`Poll suggestions (${pollProps.length})`}>
            <ul className="space-y-4" data-testid="poll-proposals">
              {pollProps.map((p) => (
                <li key={p.id} id="poll-{p.id}" className={`rounded-xl border p-3 sm:p-4 ${focus === `poll-${p.id}` ? "border-brand ring-2 ring-brand/40" : "border-line"}`} data-testid="request-card" data-kind="poll" data-focused={focus === `poll-${p.id}` ? "1" : undefined}>
                  <p className="font-semibold text-walnut">🗳 {p.title}</p>
                  <p className="text-sm text-muted">{p.proposer} · {p.kind === "dates" ? "pick a date" : "pick from options"}</p>
                  {p.description && <p className="text-sm">{p.description}</p>}
                  <ul className="mt-1 list-disc pl-5 text-sm">{p.options.map((o) => <li key={o.id}>{o.startAt && o.endAt ? fmtRange(o.startAt, o.endAt, tz) : o.label}</li>)}</ul>
                  <InboxDecision action={decidePollProposal} id={p.id} hasWarnings={false} approveValue="approved" approveLabel="Open for voting" />
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>
    </>
  );
}
